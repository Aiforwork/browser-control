import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const { createCitationReader } = await import("../src/citation.mjs");
const { createObservationStore } = await import("../src/observation-store.mjs");
const { createObservationService } = await import("../src/obs-owner.mjs");
const { OBS_ERRORS } = await import("../src/obs-contract.mjs");

const ALLOW = () => ({ allowed: true });
const BAD = "E_OBS_BAD_ARGS";
const UNAVAILABLE = "E_OBS_UNAVAILABLE";
const TOO_SMALL = "E_OUTPUT_TOO_SMALL";

const SUCCESS_KEYS = [
  "ok", "obsId", "historical", "untrusted", "currentState", "liveActionRefs",
  "urlObserved", "originObserved", "observedAt", "extractor", "citations", "usedChars",
];
const ROW_KEYS = ["index", "start", "end", "quote", "quoteChars"];
const EMOJI = String.fromCodePoint(128512);
const VN = "Tiếng Việt có dấu";

function rig(opts = {}) {
  let now = opts.now ?? 1_000_000;
  const owner = createObservationService({ authorize: opts.authorize ?? ALLOW });
  const store = createObservationStore({ owner, clock: () => now, ...(opts.store ? { limits: opts.store } : {}) });
  const reader = createCitationReader({ store });
  return { owner, store, reader, advance: (ms) => { now += ms; } };
}

function put(store, text, extra = {}) {
  const r = store.put({
    extractor: "read_text",
    mode: "text",
    url: "https://example.test/p",
    title: "T",
    tabId: 7,
    text,
    ...extra,
  });
  assert.equal(r.ok, true, "fixture put must succeed");
  return r.obsId;
}

function countingStore(store) {
  const wrapper = {
    calls: 0,
    get(obsId) {
      wrapper.calls += 1;
      return store.get(obsId);
    },
  };
  return wrapper;
}

test("success has exactly 12 keys and 5-key citation rows", () => {
  const { store, reader } = rig();
  const obsId = put(store, "abcdef");
  const r = reader.cite({ obsId, spans: [{ start: 1, end: 4 }] });
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(r).sort(), [...SUCCESS_KEYS].sort());
  assert.equal(r.historical, true);
  assert.equal(r.untrusted, true);
  assert.equal(r.currentState, "unknown");
  assert.deepEqual(r.liveActionRefs, []);
  assert.equal(r.obsId, obsId);
  assert.equal(r.urlObserved, "https://example.test/p");
  assert.equal(r.originObserved, "https://example.test");
  assert.equal(r.extractor, "read_text");
  assert.equal(r.citations.length, 1);
  const row = r.citations[0];
  assert.deepEqual(Object.keys(row).sort(), [...ROW_KEYS].sort());
  assert.equal(row.index, 0);
  assert.equal(row.start, 1);
  assert.equal(row.end, 4);
  assert.equal(row.quote, "bcd");
  assert.equal(row.quoteChars, 3);
});

test("intentionally absent fields: mode, title, tabId, text", () => {
  const { store, reader } = rig();
  const obsId = put(store, "abcdef", { title: "Secret Title" });
  const r = reader.cite({ obsId, spans: [{ start: 0, end: 1 }] });
  const json = JSON.stringify(r);
  assert.equal(Object.prototype.hasOwnProperty.call(r, "mode"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(r, "title"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(r, "tabId"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(r, "text"), false);
  assert.equal(json.includes("Secret Title"), false);
});

test("usedChars equals full JSON length including itself (fixed point)", () => {
  const { store, reader } = rig();
  const obsId = put(store, "x".repeat(200));
  for (const maxChars of [1024, 2048, 8192, 32768]) {
    const r = reader.cite({ obsId, spans: [{ start: 0, end: 50 }], maxChars });
    assert.equal(r.ok, true, "budget " + maxChars);
    assert.equal(r.usedChars, JSON.stringify(r).length);
    assert.equal(r.usedChars <= maxChars, true);
  }
});

test("ASCII, emoji and Vietnamese quotes are exact slices", () => {
  const { store, reader } = rig();
  const text = "abc" + EMOJI + VN + "xyz";
  const obsId = put(store, text);
  const retained = store.get(obsId).record.text;
  const spans = [
    { start: 0, end: 3 },
    { start: 3, end: 5 },
    { start: 5, end: 5 + VN.length },
    { start: text.length - 3, end: text.length },
  ];
  const r = reader.cite({ obsId, spans });
  assert.equal(r.ok, true);
  r.citations.forEach((row, i) => {
    assert.equal(row.index, i);
    assert.equal(row.quote, retained.slice(spans[i].start, spans[i].end));
    assert.equal(row.quoteChars, row.quote.length);
  });
  assert.equal(r.citations[1].quote, EMOJI);
});

test("requested order, duplicates and overlaps are preserved explicitly", () => {
  const { store, reader } = rig();
  const obsId = put(store, "0123456789");
  const spans = [
    { start: 5, end: 8 },
    { start: 0, end: 3 },
    { start: 5, end: 8 },
    { start: 2, end: 7 },
  ];
  const r = reader.cite({ obsId, spans });
  assert.equal(r.ok, true);
  assert.deepEqual(
    r.citations.map((c) => [c.index, c.start, c.end, c.quote]),
    [
      [0, 5, 8, "567"],
      [1, 0, 3, "012"],
      [2, 5, 8, "567"],
      [3, 2, 7, "23456"],
    ],
  );
});

test("both surrogate boundary ends are rejected separately", () => {
  const { store, reader } = rig();
  const text = "a" + EMOJI + "b";
  const obsId = put(store, text);
  const startSplit = reader.cite({ obsId, spans: [{ start: 2, end: 4 }] });
  assert.equal(startSplit.ok, false);
  assert.equal(startSplit.error.code, BAD, "start mid-pair");
  const endSplit = reader.cite({ obsId, spans: [{ start: 0, end: 2 }] });
  assert.equal(endSplit.ok, false);
  assert.equal(endSplit.error.code, BAD, "end mid-pair");
  const okPair = reader.cite({ obsId, spans: [{ start: 1, end: 3 }] });
  assert.equal(okPair.ok, true);
  assert.equal(okPair.citations[0].quote, EMOJI);
});

test("span shape validation: start=end, end>len, negative, fraction, unsafe", () => {
  const { store, reader } = rig();
  const obsId = put(store, "abcdef");
  const bad = [
    [{ start: 0, end: 0 }],
    [{ start: 2, end: 2 }],
    [{ start: 0, end: 7 }],
    [{ start: 6, end: 7 }],
    [{ start: -1, end: 2 }],
    [{ start: 1.5, end: 3 }],
    [{ start: 1, end: 2.5 }],
    [{ start: Number.MAX_SAFE_INTEGER + 1, end: 3 }],
    [{ start: 3, end: 1 }],
    [{ start: "1", end: 2 }],
    [{ start: 1 }],
    [{ end: 2 }],
    [{}],
  ];
  for (const spans of bad) {
    const r = reader.cite({ obsId, spans });
    assert.equal(r.ok, false, JSON.stringify(spans));
    assert.equal(r.error.code, BAD);
    assert.equal(r.quote, undefined);
    assert.equal(r.citations, undefined);
    assert.equal(r.usedChars, undefined);
  }
});

test("spans count bounds: 1 and 8 accepted, 0 and 9 rejected", () => {
  const { store, reader } = rig();
  const obsId = put(store, "abcdefghij");
  assert.equal(reader.cite({ obsId, spans: [{ start: 0, end: 1 }] }).ok, true);
  const eight = Array.from({ length: 8 }, (_, i) => ({ start: i, end: i + 1 }));
  assert.equal(reader.cite({ obsId, spans: eight }).ok, true);
  assert.equal(reader.cite({ obsId, spans: [] }).error.code, BAD);
  const nine = Array.from({ length: 9 }, (_, i) => ({ start: i, end: i + 1 }));
  assert.equal(reader.cite({ obsId, spans: nine }).error.code, BAD);
});

test("spans must be dense: holes, custom props, symbols rejected", () => {
  const { store, reader } = rig();
  const obsId = put(store, "abcdef");
  const holed = [{ start: 0, end: 1 }];
  holed[2] = { start: 2, end: 3 };
  const withExtra = [{ start: 0, end: 1 }];
  withExtra.foo = "bar";
  const withSymbol = [{ start: 0, end: 1 }];
  withSymbol[Symbol("s")] = 1;
  for (const spans of [holed, withExtra, withSymbol]) {
    const r = reader.cite({ obsId, spans });
    assert.equal(r.ok, false);
    assert.equal(r.error.code, BAD);
  }
});

test("extra / symbol / inherited / non-plain args are rejected", () => {
  const { store, reader } = rig();
  const obsId = put(store, "abcdef");
  const good = { obsId, spans: [{ start: 0, end: 1 }] };

  assert.equal(reader.cite({ ...good, extra: 1 }).error.code, BAD);
  assert.equal(reader.cite({ ...good, owner: "x" }).error.code, BAD);
  assert.equal(reader.cite({ ...good, cursor: "c" }).error.code, BAD);
  const withSymbol = { ...good };
  withSymbol[Symbol("k")] = 1;
  assert.equal(reader.cite(withSymbol).error.code, BAD);

  const inherited = Object.create(good);
  assert.equal(reader.cite(inherited).error.code, BAD);

  class Sub {
    constructor() {
      this.obsId = obsId;
      this.spans = [{ start: 0, end: 1 }];
    }
  }
  assert.equal(reader.cite(new Sub()).error.code, BAD);

  for (const bad of [null, undefined, 42, "str", true, [], [{ start: 0, end: 1 }]]) {
    const r = reader.cite(bad);
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.equal(r.error.code, BAD);
  }
});

test("getter that throws is static BAD_ARGS with no input reflection", () => {
  const { store, reader } = rig();
  const obsId = put(store, "abcdef");
  const marker = "MARKER-" + randomBytes(6).toString("hex");
  const args = {
    get obsId() {
      throw new Error(marker);
    },
    spans: [{ start: 0, end: 1 }],
  };
  const r = reader.cite(args);
  assert.equal(r.ok, false);
  assert.equal(r.error.code, BAD);
  assert.equal(JSON.stringify(r).includes(marker), false);
});

test("malformed obsId rejected BEFORE store.get", () => {
  const { store } = rig();
  const counting = countingStore(store);
  const reader = createCitationReader({ store: counting });
  for (const bad of ["", "o1.short", "o1." + "a".repeat(21), "o1." + "a".repeat(23), "x1." + "a".repeat(22), 42, null]) {
    const r = reader.cite({ obsId: bad, spans: [{ start: 0, end: 1 }] });
    assert.equal(r.ok, false);
    assert.equal(r.error.code, BAD);
  }
  assert.equal(counting.calls, 0, "no store.get for invalid args");
});

test("exactly one store.get per successful call", () => {
  const { store } = rig();
  const obsId = put(store, "abcdef");
  const counting = countingStore(store);
  const reader = createCitationReader({ store: counting });
  const r = reader.cite({ obsId, spans: [{ start: 0, end: 2 }, { start: 3, end: 5 }] });
  assert.equal(r.ok, true);
  assert.equal(counting.calls, 1);
});

test("unknown / foreign / expired / revoked are byte-identical UNAVAILABLE", () => {
  const { store, reader, advance } = rig({ store: { ttlMs: 1000 } });
  const obsId = put(store, "abcdef");
  const other = rig();
  const foreign = put(other.store, "foreign text");

  const unknownA = reader.cite({ obsId: "o1." + "a".repeat(22), spans: [{ start: 0, end: 1 }] });
  const unknownB = reader.cite({ obsId: "o1." + "b".repeat(22), spans: [{ start: 0, end: 1 }] });
  const foreignR = reader.cite({ obsId: foreign, spans: [{ start: 0, end: 1 }] });
  assert.equal(unknownA.error.code, UNAVAILABLE);
  assert.deepEqual(unknownA, unknownB);
  assert.deepEqual(unknownA, foreignR);

  const revokedId = put(store, "revoked text");
  store.revoke(revokedId);
  const revoked = reader.cite({ obsId: revokedId, spans: [{ start: 0, end: 1 }] });
  assert.deepEqual(revoked, unknownA);

  const expiredId = put(store, "expired text");
  advance(1000);
  const expired = reader.cite({ obsId: expiredId, spans: [{ start: 0, end: 1 }] });
  assert.deepEqual(expired, unknownA);
  assert.equal(obsId.length, 25);
});

test("auth withdrawn before cite yields UNAVAILABLE", () => {
  let allowed = true;
  const { store, reader } = rig({ authorize: () => ({ allowed }) });
  const obsId = put(store, "abcdef");
  allowed = false;
  const r = reader.cite({ obsId, spans: [{ start: 0, end: 1 }] });
  assert.equal(r.ok, false);
  assert.equal(r.error.code, UNAVAILABLE);
});

test("store.get throwing becomes static UNAVAILABLE", () => {
  const throwingStore = {
    get() {
      throw new Error("leak sk-live-" + randomBytes(6).toString("hex"));
    },
  };
  const reader = createCitationReader({ store: throwingStore });
  const obsId = "o1." + "a".repeat(22);
  const r = reader.cite({ obsId, spans: [{ start: 0, end: 1 }] });
  assert.equal(r.ok, false);
  assert.equal(r.error.code, UNAVAILABLE);
  assert.equal(JSON.stringify(r).includes("sk-live"), false);
});

test("maxChars default, min, max accepted; coercion rejected", () => {
  const { store, reader } = rig();
  const obsId = put(store, "abcdef");
  const spans = [{ start: 0, end: 3 }];
  for (const ok of [undefined, 1024, 8192, 32768]) {
    const r = reader.cite(ok === undefined ? { obsId, spans } : { obsId, spans, maxChars: ok });
    assert.equal(r.ok, true, "maxChars " + String(ok));
    assert.equal(r.usedChars === JSON.stringify(r).length, true);
  }
  for (const bad of [1023, 32769, 0, -1, 1.5, "8192", true, null, NaN, Infinity]) {
    const r = reader.cite({ obsId, spans, maxChars: bad });
    assert.equal(r.ok, false, "maxChars " + String(bad));
    assert.equal(r.error.code, BAD);
  }
});

test("budget failure returns no quotes, no citations, no usedChars", () => {
  const { store, reader } = rig();
  const obsId = put(store, "z".repeat(2000), { title: "T".repeat(512) });
  const r = reader.cite({ obsId, spans: [{ start: 0, end: 1500 }], maxChars: 1024 });
  assert.equal(r.ok, false);
  assert.equal(r.error.code, TOO_SMALL);
  assert.equal(r.error.message, OBS_ERRORS.E_OUTPUT_TOO_SMALL);
  assert.equal(r.quote, undefined);
  assert.equal(r.citations, undefined);
  assert.equal(r.usedChars, undefined);
  assert.equal(JSON.stringify(r).length <= 1024, true);
});

test("atomic 7-of-8: seven quotes fit, eight fail with no partial output", () => {
  const { store, reader } = rig();
  const quote = "q".repeat(140);
  const text = Array.from({ length: 8 }, () => quote).join("");
  const obsId = put(store, text);
  assert.equal(ok(store, obsId), true);

  const unit = (n) => Array.from({ length: n }, (_, i) => ({ start: i * 140, end: i * 140 + 140 }));
  const seven = unit(7);
  const eight = unit(8);

  const big = reader.cite({ obsId, spans: eight, maxChars: 32768 });
  assert.equal(big.ok, true, "8 spans fit at max budget");
  assert.equal(big.usedChars, JSON.stringify(big).length);
  assert.equal(big.usedChars > 1024, true, "fixture must exceed the minimum budget");

  const target = big.usedChars - 1;
  assert.equal(target >= 1024, true, "target must stay within the allowed minimum");

  const sevenAtBudget = reader.cite({ obsId, spans: seven, maxChars: target });
  assert.equal(sevenAtBudget.ok, true, "7 spans must fit at the 8-span-minus-1 budget");
  assert.equal(sevenAtBudget.citations.length, 7);
  assert.equal(sevenAtBudget.usedChars <= target, true);

  const eightAtBudget = reader.cite({ obsId, spans: eight, maxChars: target });
  assert.equal(eightAtBudget.ok, false, "8 spans must not partially fit");
  assert.equal(eightAtBudget.error.code, TOO_SMALL);
  assert.equal(eightAtBudget.citations, undefined);
  assert.equal(eightAtBudget.usedChars, undefined);
});

function ok(store, obsId) {
  return store.get(obsId).ok === true;
}

test("captured escaped quotes, backslash, newline, C0 and long URL measure exactly", () => {
  const { store, reader } = rig();
  const raw = 'q"\u005c' + "\n\t" + "\u0001" + EMOJI + "end";
  const longUrl = "https://example.test/" + "p".repeat(400);
  const obsId = put(store, raw, { url: longUrl });
  assert.equal(ok(store, obsId), true, "fixture put ok");
  const record = store.get(obsId).record;
  assert.equal(record.text.length > 0, true, "non-zero retained text");
  const spans = [{ start: 0, end: record.text.length }];
  const r = reader.cite({ obsId, spans, maxChars: 32768 });
  assert.equal(r.ok, true);
  assert.equal(r.citations[0].quote, record.text, "quote equals actual retained text");
  assert.equal(r.urlObserved, longUrl, "long URL preserved verbatim in metadata");
  assert.equal(r.usedChars, JSON.stringify(r).length);
});

test("null metadata surfaces as null, not undefined", () => {
  const owner = createObservationService({ authorize: ALLOW });
  const store = createObservationStore({ owner });
  const reader = createCitationReader({ store });
  const obsId = store.put({ extractor: "snapshot", text: "no metadata" }).obsId;
  const r = reader.cite({ obsId, spans: [{ start: 0, end: 2 }] });
  assert.equal(r.ok, true);
  assert.equal(r.urlObserved, null);
  assert.equal(r.originObserved, null);
  assert.equal(Object.prototype.hasOwnProperty.call(r, "urlObserved"), true);
  assert.equal(r.observedAt.length > 0, true);
});

test("output, citations array, rows and liveActionRefs are frozen", () => {
  const { store, reader } = rig();
  const obsId = put(store, "abcdef");
  const r = reader.cite({ obsId, spans: [{ start: 0, end: 2 }] });
  assert.equal(Object.isFrozen(r), true);
  assert.equal(Object.isFrozen(r.citations), true);
  assert.equal(Object.isFrozen(r.citations[0]), true);
  assert.equal(Object.isFrozen(r.liveActionRefs), true);
  try {
    r.citations[0].quote = "tampered";
  } catch {
    /* frozen */
  }
  assert.equal(r.citations[0].quote, "ab");
});

test("reader requires a store adapter with get()", () => {
  assert.throws(() => createCitationReader({ store: null }), (e) => e.code === BAD);
  assert.throws(() => createCitationReader({}), (e) => e.code === BAD);
  assert.throws(() => createCitationReader({ store: {} }), (e) => e.code === BAD);
  assert.throws(() => createCitationReader({ store: { get: 1 } }), (e) => e.code === BAD);
});

test("error envelope is exactly ok+error with static message and no reflection", () => {
  const { store, reader } = rig();
  const obsId = put(store, "abcdef");
  const marker = "REFLECT-" + randomBytes(6).toString("hex");
  const r = reader.cite({ obsId, spans: [{ start: 0, end: 1 }], [marker]: 1 });
  assert.equal(r.ok, false);
  assert.deepEqual(Object.keys(r).sort(), ["error", "ok"]);
  assert.deepEqual(Object.keys(r.error).sort(), ["code", "message"]);
  assert.equal(r.error.message, OBS_ERRORS[BAD]);
  assert.equal(JSON.stringify(r).includes(marker), false);
});

test("no quote or citation is produced from a different observation", () => {
  const { store, reader } = rig();
  const a = put(store, "AAAA");
  const b = put(store, "BBBB");
  const ra = reader.cite({ obsId: a, spans: [{ start: 0, end: 4 }] });
  const rb = reader.cite({ obsId: b, spans: [{ start: 0, end: 4 }] });
  assert.equal(ra.citations[0].quote, "AAAA");
  assert.equal(rb.citations[0].quote, "BBBB");
  assert.equal(ra.obsId, a);
  assert.equal(rb.obsId, b);
});
test("P1: non-enumerable extra own key on args is rejected", () => {
  const { store, reader } = rig();
  const obsId = put(store, "abcdef");
  const args = { obsId, spans: [{ start: 0, end: 1 }] };
  Object.defineProperty(args, "hidden", { value: 1, enumerable: false });
  const r = reader.cite(args);
  assert.equal(r.ok, false);
  assert.equal(r.error.code, BAD);
  assert.equal(r.citations, undefined);
});

test("P1: non-enumerable extra own key on span row is rejected", () => {
  const { store, reader } = rig();
  const obsId = put(store, "abcdef");
  const row = { start: 0, end: 1 };
  Object.defineProperty(row, "hidden", { value: 1, enumerable: false });
  const r = reader.cite({ obsId, spans: [row] });
  assert.equal(r.ok, false);
  assert.equal(r.error.code, BAD);
});

test("P1: non-enumerable extra own key on spans array is rejected", () => {
  const { store, reader } = rig();
  const obsId = put(store, "abcdef");
  const spans = [{ start: 0, end: 1 }];
  Object.defineProperty(spans, "hidden", { value: 1, enumerable: false });
  const r = reader.cite({ obsId, spans });
  assert.equal(r.ok, false);
  assert.equal(r.error.code, BAD);
});

test("P1: symbol keys still rejected at all three levels", () => {
  const { store, reader } = rig();
  const obsId = put(store, "abcdef");
  const sym = Symbol("s");
  const a = { obsId, spans: [{ start: 0, end: 1 }] };
  a[sym] = 1;
  assert.equal(reader.cite(a).error.code, BAD);
  const row = { start: 0, end: 1 };
  row[sym] = 1;
  assert.equal(reader.cite({ obsId, spans: [row] }).error.code, BAD);
  const arr = [{ start: 0, end: 1 }];
  arr[sym] = 1;
  assert.equal(reader.cite({ obsId, spans: arr }).error.code, BAD);
});

test("P1: plain array length is allowed and holes still rejected", () => {
  const { store, reader } = rig();
  const obsId = put(store, "abcdef");
  assert.equal(reader.cite({ obsId, spans: [{ start: 0, end: 1 }] }).ok, true, "length must be allowed");
  const holed = [{ start: 0, end: 1 }];
  holed[2] = { start: 2, end: 3 };
  assert.equal(reader.cite({ obsId, spans: holed }).error.code, BAD);
  const hiddenIndex = [{ start: 0, end: 1 }];
  Object.defineProperty(hiddenIndex, "1", {
    value: { start: 1, end: 2 },
    enumerable: false,
    configurable: true,
    writable: true,
  });
  const accepted = reader.cite({ obsId, spans: hiddenIndex });
  assert.equal(accepted.ok, true, "non-enumerable VALID index is still present and dense");
  assert.equal(accepted.citations.length, 2, "both spans cited");
  assert.equal(accepted.citations[0].quote, "a");
  assert.equal(accepted.citations[1].quote, "b");
  assert.equal(Object.isFrozen(accepted.citations), true);
  assert.equal(accepted.usedChars, JSON.stringify(accepted).length);
  const nonEnumExtra = [{ start: 0, end: 1 }];
  Object.defineProperty(nonEnumExtra, "extra", { value: 1, enumerable: false, configurable: true });
  assert.equal(reader.cite({ obsId, spans: nonEnumExtra }).error.code, BAD, "non-enumerable EXTRA key still rejected");
});

test("P1: optional maxChars absent still allowed", () => {
  const { store, reader } = rig();
  const obsId = put(store, "abcdef");
  const r = reader.cite({ obsId, spans: [{ start: 0, end: 2 }] });
  assert.equal(r.ok, true);
  assert.equal(r.usedChars, JSON.stringify(r).length);
});

test("P2: real store clock BAD_ARGS maps to UNAVAILABLE with no quote", () => {
  let now = 7_000_000;
  const owner = createObservationService({ authorize: ALLOW });
  const store = createObservationStore({ owner, clock: () => now });
  const reader = createCitationReader({ store });

  const putResult = store.put({ extractor: "read_text", mode: "text", url: "https://example.test/p", text: "abcdef" });
  assert.equal(putResult.ok, true, "fixture: real put ok with safe clock");
  const obsId = putResult.obsId;

  const spans = [{ start: 0, end: 3 }];
  assert.equal(reader.cite({ obsId, spans }).ok, true, "fixture: initial cite ok");

  now = NaN;
  const rawGet = store.get(obsId);
  assert.equal(rawGet.ok, false, "store must fail on NaN clock");
  assert.equal(rawGet.error.code, BAD, "real store reports BAD_ARGS for invalid clock");

  const viaReader = reader.cite({ obsId, spans });
  const unknown = reader.cite({ obsId: "o1." + "a".repeat(22), spans });
  assert.equal(viaReader.ok, false);
  assert.equal(viaReader.error.code, UNAVAILABLE, "valid args must surface UNAVAILABLE, never BAD_ARGS");
  assert.deepEqual(viaReader, unknown, "byte-identical to unknown");
  assert.equal(viaReader.quote, undefined);
  assert.equal(viaReader.citations, undefined);
  assert.equal(viaReader.usedChars, undefined);
});

test("P2: bad store result envelope is UNAVAILABLE, byte-identical to unknown", () => {
  const { store, reader } = rig();
  const obsId = put(store, "abcdef");
  const badEnvelopeStore = {
    get() {
      return { ok: false, error: { code: BAD, message: "whatever" } };
    },
  };
  const badReader = createCitationReader({ store: badEnvelopeStore });
  const bad = badReader.cite({ obsId, spans: [{ start: 0, end: 1 }] });
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, UNAVAILABLE);
  const unknown = reader.cite({ obsId: "o1." + "a".repeat(22), spans: [{ start: 0, end: 1 }] });
  assert.deepEqual(bad, unknown, "identical static envelope");
  assert.equal(bad.citations, undefined);
  assert.equal(bad.usedChars, undefined);
});

test("P3: inherited obsId alone does not satisfy the mandatory argument", () => {
  const { store, reader } = rig();
  const obsId = put(store, "abcdef");
  const own = Object.getOwnPropertyDescriptor(Object.prototype, "obsId");
  try {
    Object.defineProperty(Object.prototype, "obsId", {
      value: obsId,
      enumerable: false,
      configurable: true,
      writable: true,
    });
    const r = reader.cite({ spans: [{ start: 0, end: 1 }] });
    assert.equal(r.ok, false);
    assert.equal(r.error.code, BAD, "inherited obsId must not be accepted");
  } finally {
    if (own) Object.defineProperty(Object.prototype, "obsId", own);
    else delete Object.prototype.obsId;
  }
});

test("P3: inherited spans alone does not satisfy the mandatory argument", () => {
  const { store, reader } = rig();
  const obsId = put(store, "abcdef");
  const own = Object.getOwnPropertyDescriptor(Object.prototype, "spans");
  try {
    Object.defineProperty(Object.prototype, "spans", {
      value: [{ start: 0, end: 1 }],
      enumerable: false,
      configurable: true,
      writable: true,
    });
    const r = reader.cite({ obsId });
    assert.equal(r.ok, false);
    assert.equal(r.error.code, BAD, "inherited spans must not be accepted");
  } finally {
    if (own) Object.defineProperty(Object.prototype, "spans", own);
    else delete Object.prototype.spans;
  }
});

test("P3: prototype pollution does not leak across to a valid call", () => {
  const { store, reader } = rig();
  const obsId = put(store, "abcdef");
  const ownObs = Object.getOwnPropertyDescriptor(Object.prototype, "obsId");
  const ownSpans = Object.getOwnPropertyDescriptor(Object.prototype, "spans");
  try {
    Object.defineProperty(Object.prototype, "obsId", { value: "o1." + "z".repeat(22), enumerable: false, configurable: true, writable: true });
    Object.defineProperty(Object.prototype, "spans", { value: [{ start: 0, end: 1 }], enumerable: false, configurable: true, writable: true });
    const r = reader.cite({ obsId, spans: [{ start: 0, end: 2 }] });
    assert.equal(r.ok, true, "own args still win over polluted prototype");
    assert.equal(r.citations[0].quote, "ab");
  } finally {
    if (ownObs) Object.defineProperty(Object.prototype, "obsId", ownObs);
    else delete Object.prototype.obsId;
    if (ownSpans) Object.defineProperty(Object.prototype, "spans", ownSpans);
    else delete Object.prototype.spans;
  }
});

test("P3: legitimate null-prototype args object is accepted", () => {
  const { store, reader } = rig();
  const obsId = put(store, "abcdef");
  const args = Object.create(null);
  args.obsId = obsId;
  args.spans = [{ start: 0, end: 2 }];
  const r = reader.cite(args);
  assert.equal(r.ok, true, "null prototype must not be rejected");
  assert.equal(r.citations[0].quote, "ab");
});
test("eviction between capture and cite is byte-identical UNAVAILABLE with no quote", () => {
  let now = 8_000_000;
  const owner = createObservationService({ authorize: ALLOW });
  const store = createObservationStore({ owner, clock: () => now, limits: { maxObservations: 1 } });
  const reader = createCitationReader({ store });

  const original = store.put({ extractor: "read_text", mode: "text", url: "https://example.test/p", text: "original text" });
  assert.equal(original.ok, true, "fixture put original ok");
  now += 1;
  const replacement = store.put({ extractor: "read_text", mode: "text", url: "https://example.test/p", text: "replacement" });
  assert.equal(replacement.ok, true, "fixture put replacement ok");
  assert.equal(store.get(original.obsId).ok, false, "fixture: original evicted");

  const evicted = reader.cite({ obsId: original.obsId, spans: [{ start: 0, end: 4 }] });
  const unknown = reader.cite({ obsId: "o1." + "a".repeat(22), spans: [{ start: 0, end: 4 }] });
  assert.equal(evicted.ok, false);
  assert.equal(evicted.error.code, UNAVAILABLE);
  assert.deepEqual(evicted, unknown, "evicted must be byte-identical to unknown");
  assert.equal(evicted.quote, undefined);
  assert.equal(evicted.citations, undefined);
  assert.equal(evicted.usedChars, undefined);

  assert.equal(reader.cite({ obsId: replacement.obsId, spans: [{ start: 0, end: 4 }] }).ok, true);
});
