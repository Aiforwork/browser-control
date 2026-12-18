import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const { createObservationView } = await import("../src/observation-view.mjs");
const { createObservationStore } = await import("../src/observation-store.mjs");
const { createObservationService } = await import("../src/obs-owner.mjs");
const { OBS_ERRORS } = await import("../src/obs-contract.mjs");

const allowAll = () => ({ allowed: true });
const BAD = "E_OBS_BAD_ARGS";
const UNAVAILABLE = "E_OBS_UNAVAILABLE";
const TOO_SMALL = "E_OUTPUT_TOO_SMALL";

const SUCCESS_FIELDS = [
  "ok", "obsId", "observedAt", "extractor", "mode", "url", "origin", "title", "tabId",
  "historical", "untrusted", "currentState", "liveActionRefs", "text", "offset",
  "nextOffset", "totalChars", "truncated", "complete", "progress", "nextCursor", "usedChars",
];

function rig(opts = {}) {
  let now = opts.now ?? 1_000_000;
  const owner = createObservationService({ authorize: opts.authorize ?? allowAll });
  const store = createObservationStore({ owner, clock: () => now, ...(opts.store ? { limits: opts.store } : {}) });
  const view = createObservationView({ store });
  const setNow = (v) => {
    now = v;
  };
  const advance = (ms) => {
    now += ms;
  };
  return { owner, store, view, setNow, advance };
}

function putText(store, text, extra = {}) {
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

test("view returns the exact success whitelist and nothing else", () => {
  const { store, view } = rig();
  const obsId = putText(store, "hello");
  const r = view.read({ obsId });
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(r).sort(), [...SUCCESS_FIELDS].sort());
  assert.equal(r.historical, true);
  assert.equal(r.untrusted, true);
  assert.equal(r.currentState, "unknown");
  assert.deepEqual(r.liveActionRefs, []);
  assert.equal(r.obsId, obsId);
  assert.equal(r.text, "hello");
  assert.equal(r.offset, 0);
  assert.equal(r.nextOffset, 5);
  assert.equal(r.totalChars, 5);
  assert.equal(r.complete, true);
  assert.equal(r.truncated, false);
  assert.equal(r.progress, true);
  assert.equal(r.nextCursor, null);
});

test("usedChars equals serialized length exactly and never exceeds maxChars", () => {
  const { store, view } = rig();
  const obsId = putText(store, "x".repeat(4000));
  for (const maxChars of [1024, 4096, 8192, 32768]) {
    const r = view.read({ obsId, maxChars });
    assert.equal(r.ok, true, "maxChars " + maxChars);
    assert.equal(r.usedChars, JSON.stringify(r).length);
    assert.equal(r.usedChars <= maxChars, true);
  }
});

test("default maxChars is 8192", () => {
  const { store, view } = rig();
  const obsId = putText(store, "y".repeat(20000));
  const r = view.read({ obsId });
  assert.equal(r.ok, true);
  assert.equal(r.usedChars <= 8192, true);
  assert.equal(r.truncated, true);
  assert.equal(r.complete, false);
  assert.equal(typeof r.nextCursor, "string");
});

test("reconstructs long text across pages without loss or duplication", () => {
  const { store, view } = rig();
  const original = Array.from({ length: 900 }, (_, i) => String.fromCharCode(97 + (i % 26))).join("");
  const obsId = putText(store, original);
  let acc = "";
  let cursor = undefined;
  let guard = 0;
  for (;;) {
    const r = cursor === undefined ? view.read({ obsId, maxChars: 1024 }) : view.read({ cursor, maxChars: 1024 });
    assert.equal(r.ok, true);
    assert.equal(r.usedChars, JSON.stringify(r).length);
    acc += r.text;
    if (r.complete) break;
    cursor = r.nextCursor;
    guard += 1;
    if (guard > 100) assert.fail("pagination did not terminate");
  }
  assert.equal(acc, original);
});

test("escaped quotes, backslashes and emoji survive paging", () => {
  const { store, view } = rig();
  const original = 'quote " back \\ slash \u{1F600} \u{1F1FB}\u{1F1F3} tail';
  const obsId = putText(store, original);
  let acc = "";
  let cursor = undefined;
  for (;;) {
    const r = cursor === undefined ? view.read({ obsId, maxChars: 1024 }) : view.read({ cursor, maxChars: 1024 });
    assert.equal(r.ok, true);
    acc += r.text;
    if (r.complete) break;
    cursor = r.nextCursor;
  }
  assert.equal(acc, original);
});

test("whole JSON budget including metadata: metadata-heavy fails E_OUTPUT_TOO_SMALL", () => {
  const { store, view } = rig();
  const obsId = putText(store, "z".repeat(2000), { title: "T".repeat(512) });
  const r = view.read({ obsId, maxChars: 1024 });
  assert.equal(r.ok, false);
  assert.equal(r.error.code, TOO_SMALL);
  assert.equal(r.error.message, OBS_ERRORS.E_OUTPUT_TOO_SMALL);
  assert.equal(r.text, undefined, "no partial text on failure");
  assert.equal(r.nextCursor, undefined, "no cursor on failure");
  assert.equal(JSON.stringify(r).length <= 1024, true);
});

test("maxChars bounds reject coercion, bools, NaN, Infinity, out of range", () => {
  const { store, view } = rig();
  const obsId = putText(store, "abc");
  for (const bad of [1023, 32769, 0, -1, 1.5, "8192", true, null, NaN, Infinity]) {
    const r = view.read({ obsId, maxChars: bad });
    assert.equal(r.ok, false, "maxChars " + String(bad));
    assert.equal(r.error.code, BAD);
  }
});

test("exactly one of obsId or cursor required; unknown keys rejected", () => {
  const { store, view } = rig();
  const obsId = putText(store, "abc");
  const cur = store.cursorFor(obsId, 0);
  assert.equal(cur.ok, true);
  const cases = [
    {},
    { obsId, cursor: cur.cursor },
    { obsId, owner: "x" },
    { obsId, browser: "b" },
    { obsId, tabId: 1 },
    { obsId, action: "click" },
    { obsId, ref: "e1" },
    { obsId, options: {} },
    { obsId: 42 },
    { cursor: 42 },
    { obsId, maxChars: 8192, extra: 1 },
  ];
  for (const args of cases) {
    const r = view.read(args);
    assert.equal(r.ok, false, JSON.stringify(args));
    assert.equal(r.error.code, BAD);
  }
});

test("tampered MAC is BAD_ARGS", () => {
  const { store, view } = rig();
  const obsId = putText(store, "abcdef");
  const cur = store.cursorFor(obsId, 2).cursor;
  const [body, mac] = cur.split(".");
  const tampered = `${body}.${(mac[0] === "A" ? "B" : "A") + mac.slice(1)}`;
  const bad = view.read({ cursor: tampered });
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, BAD);
});

test("cross-store cursor is BAD_ARGS (MAC); unknown id is static UNAVAILABLE", () => {
  const { store, view } = rig();
  putText(store, "abcdef");
  const other = rig();
  const foreignId = putText(other.store, "foreign");
  const foreignCur = other.store.cursorFor(foreignId, 0).cursor;
  const foreign = view.read({ cursor: foreignCur });
  assert.equal(foreign.error.code, BAD, "foreign MAC fails before lookup");

  const unknownA = view.read({ obsId: "o1." + "a".repeat(22) });
  const unknownB = view.read({ obsId: "o1." + "b".repeat(22) });
  assert.equal(unknownA.error.code, UNAVAILABLE);
  assert.deepEqual(unknownA, unknownB, "unknown handles are indistinguishable");

  const malformedId = view.read({ obsId: "" });
  assert.equal(malformedId.error.code, BAD);
});

test("TTL expiry makes later pages unavailable, no partial text", () => {
  const { store, view, advance } = rig({ store: { ttlMs: 1000 } });
  const obsId = putText(store, "q".repeat(3000));
  const first = view.read({ obsId, maxChars: 1024 });
  assert.equal(first.ok, true);
  assert.equal(first.complete, false);
  advance(1000);
  const second = view.read({ cursor: first.nextCursor, maxChars: 1024 });
  assert.equal(second.ok, false);
  assert.equal(second.error.code, UNAVAILABLE);
  assert.equal(second.text, undefined);
});

test("revoke between pages makes cursor unavailable", () => {
  const { store, view } = rig();
  const obsId = putText(store, "r".repeat(3000));
  const first = view.read({ obsId, maxChars: 1024 });
  assert.equal(first.ok, true);
  store.revoke(obsId);
  const second = view.read({ cursor: first.nextCursor, maxChars: 1024 });
  assert.equal(second.ok, false);
  assert.equal(second.error.code, UNAVAILABLE);
});

test("withdrawn authorization between pages is unavailable and creates no partial text", () => {
  let allowed = true;
  const rigged = rig({ authorize: () => ({ allowed }) });
  const obsId = putText(rigged.store, "s".repeat(3000));
  const first = rigged.view.read({ obsId, maxChars: 1024 });
  assert.equal(first.ok, true);
  allowed = false;
  const second = rigged.view.read({ cursor: first.nextCursor, maxChars: 1024 });
  assert.equal(second.ok, false);
  assert.equal(second.error.code, UNAVAILABLE);
  assert.equal(second.text, undefined);
});

test("no browser adapter is needed; unknown injected keys are rejected separately", () => {
  let calls = 0;
  const poison = () => {
    calls += 1;
    throw new Error("browser must not be touched");
  };
  const poisoned = {
    requireTab: poison,
    get: poison,
    assertAccess: poison,
    cdp: poison,
    send: poison,
  };
  const owner = createObservationService({ authorize: allowAll });
  const store = createObservationStore({ owner });
  const view = createObservationView({ store });
  const obsId = store.put({
    extractor: "read_text",
    mode: "text",
    url: "https://example.test/p",
    title: "T",
    tabId: 999,
    text: "historical payload",
  }).obsId;
  const r = view.read({ obsId, ...poisoned });
  assert.equal(r.ok, false);
  assert.equal(r.error.code, BAD, "unknown injected keys must be rejected, not called");
  assert.equal(calls, 0);
  const ok = view.read({ obsId });
  assert.equal(ok.ok, true);
  assert.equal(ok.text, "historical payload");
  assert.equal(calls, 0);
});

test("empty text yields complete true, progress false, no cursor", () => {
  const { store, view } = rig();
  const obsId = putText(store, "");
  const r = view.read({ obsId });
  assert.equal(r.ok, true);
  assert.equal(r.text, "");
  assert.equal(r.totalChars, 0);
  assert.equal(r.nextOffset, 0);
  assert.equal(r.complete, true);
  assert.equal(r.progress, false);
  assert.equal(r.nextCursor, null);
});

test("terminal EOF with empty content on a cursor read is allowed", () => {
  const { store, view } = rig();
  const obsId = putText(store, "abcdef");
  const cur = store.cursorFor(obsId, 6);
  assert.equal(cur.ok, true);
  const r = view.read({ cursor: cur.cursor });
  assert.equal(r.ok, true);
  assert.equal(r.text, "");
  assert.equal(r.offset, 6);
  assert.equal(r.nextOffset, 6);
  assert.equal(r.complete, true);
  assert.equal(r.progress, false);
});

test("cursor mid-surrogate is rejected with BAD_ARGS even with valid MAC", () => {
  const { store, view } = rig();
  const text = "a\u{1F600}b";
  const obsId = putText(store, text);
  const mid = "a".length + 1;
  const cur = store.cursorFor(obsId, mid);
  assert.equal(cur.ok, true, "store allows the offset");
  const r = view.read({ cursor: cur.cursor });
  assert.equal(r.ok, false);
  assert.equal(r.error.code, BAD);
});

test("output contains no owner, capability, blobId or private identity", () => {
  const { store, view, owner } = rig();
  const capability = owner.mintCapability().capability;
  const obsId = putText(store, "secrecy probe");
  const r = view.read({ obsId });
  const json = JSON.stringify(r);
  assert.equal(json.includes(capability), false);
  assert.equal(json.includes("blobId"), false);
  assert.equal(json.includes("ownerSession"), false);
  assert.equal(/contentId/i.test(json), false);
});

test("success object and liveActionRefs are immutable copies", () => {
  const { store, view } = rig();
  const obsId = putText(store, "immutable");
  const r = view.read({ obsId });
  assert.equal(Object.isFrozen(r), true);
  assert.equal(Object.isFrozen(r.liveActionRefs), true);
  try {
    r.text = "tampered";
  } catch {
    /* frozen */
  }
  assert.equal(r.text, "immutable");
  assert.equal(view.read({ obsId }).text, "immutable");
});

test("metadata nulls surface as null, not undefined keys", () => {
  const owner = createObservationService({ authorize: allowAll });
  const store = createObservationStore({ owner });
  const view = createObservationView({ store });
  const obsId = store.put({ extractor: "snapshot", text: "no metadata" }).obsId;
  const r = view.read({ obsId });
  assert.equal(r.ok, true);
  assert.equal(r.mode, null);
  assert.equal(r.url, null);
  assert.equal(r.origin, null);
  assert.equal(r.title, null);
  assert.equal(r.tabId, null);
  assert.equal(Object.prototype.hasOwnProperty.call(r, "mode"), true);
});

test("view rejects a non-trusted store object", () => {
  assert.throws(() => createObservationView({ store: null }), (e) => e.code === BAD);
  assert.throws(() => createObservationView({ store: {} }), (e) => e.code === BAD);
  assert.throws(() => createObservationView({ store: { get: 1 } }), (e) => e.code === BAD);
  assert.throws(() => createObservationView({}), (e) => e.code === BAD);
});

test("reflected input never appears in error messages", () => {
  const { store, view } = rig();
  const marker = "MARKER-" + randomBytes(6).toString("hex");
  const r = view.read({ [marker]: 1 });
  assert.equal(r.ok, false);
  assert.equal(JSON.stringify(r).includes(marker), false);
});

test("one whole code point must fit; metadata plus one code point too large fails", () => {
  const { store, view } = rig();
  const obsId = putText(store, "a", { title: "T".repeat(400) });
  const r = view.read({ obsId, maxChars: 1024 });
  assert.equal(r.ok, true, "control: 400-char title still fits 1024");
  const big = putText(store, "a", { title: "T".repeat(512), url: "https://example.test/" + "p".repeat(900) });
  const small = view.read({ obsId: big, maxChars: 1024 });
  assert.equal(small.ok, false);
  assert.equal(small.error.code, TOO_SMALL);
  assert.equal(JSON.stringify(small).length <= 1024, true);
});

test("every success page advances or terminates", () => {
  const { store, view } = rig();
  const obsId = putText(store, "u".repeat(5000));
  let cursor = undefined;
  let prevOffset = -1;
  for (let i = 0; i < 50; i += 1) {
    const r = cursor === undefined ? view.read({ obsId, maxChars: 1024 }) : view.read({ cursor, maxChars: 1024 });
    assert.equal(r.ok, true);
    assert.equal(r.nextOffset > prevOffset, true, "must advance");
    assert.equal(r.usedChars <= 1024, true);
    prevOffset = r.nextOffset;
    if (r.complete) {
      assert.equal(r.progress, r.nextOffset > r.offset);
      return;
    }
    cursor = r.nextCursor;
  }
  assert.fail("pagination did not terminate");
});
test("REPRO: single emoji fits as complete at maxChars 8192", () => {
  const { store, view } = rig();
  const emoji = String.fromCodePoint(128512);
  const obsId = putText(store, emoji);
  const r = view.read({ obsId });
  assert.equal(r.ok, true, "single emoji must not fail budget");
  assert.equal(r.text, emoji);
  assert.equal(r.complete, true);
  assert.equal(r.nextCursor, null);
  assert.equal(r.usedChars, JSON.stringify(r).length);
});

test("REPRO: two and three emoji paginate without half-surrogate", () => {
  const { store, view } = rig();
  for (const n of [2, 3]) {
    const original = String.fromCodePoint(128512).repeat(n);
    const obsId = putText(store, original);
    let acc = "";
    let cursor = undefined;
    for (let i = 0; i < 10; i += 1) {
      const r = cursor === undefined ? view.read({ obsId }) : view.read({ cursor });
      assert.equal(r.ok, true, "emoji x" + n + " page " + i);
      acc += r.text;
      assert.equal(r.usedChars, JSON.stringify(r).length);
      if (r.complete) break;
      cursor = r.nextCursor;
    }
    assert.equal(acc, original, "emoji x" + n + " reconstructs");
  }
});

test("REPRO: leading ascii then emoji paginates", () => {
  const { store, view } = rig();
  const original = "a" + String.fromCodePoint(128512);
  const obsId = putText(store, original);
  let acc = "";
  let cursor = undefined;
  for (let i = 0; i < 10; i += 1) {
    const r = cursor === undefined ? view.read({ obsId }) : view.read({ cursor });
    assert.equal(r.ok, true, "page " + i);
    acc += r.text;
    if (r.complete) break;
    cursor = r.nextCursor;
  }
  assert.equal(acc, original);
});

test("REPRO: long URL that fits whole JSON at 32768 must also fit at 1024", () => {
  const { store, view } = rig();
  const url = "https://e.test/" + "x".repeat(507);
  const obsId = putText(store, "ab", { url });
  const big = view.read({ obsId, maxChars: 32768 });
  assert.equal(big.ok, true);
  assert.equal(big.complete, true);
  assert.equal(big.usedChars <= 1024, true, "complete payload must fit in 1024");
  const small = view.read({ obsId, maxChars: 1024 });
  assert.equal(small.ok, true, "same complete payload must succeed at 1024");
  assert.equal(small.complete, true);
  assert.equal(small.text, "ab");
});

test("REPRO: emoji-only multi page reconstruct with terminal tail", () => {
  const { store, view } = rig();
  const original = String.fromCodePoint(128512).repeat(400) + "tail";
  const obsId = putText(store, original);
  let acc = "";
  let cursor = undefined;
  let prev = -1;
  let pages = 0;
  let firstTruncated = null;
  let last = null;
  for (let i = 0; i < 400; i += 1) {
    const r = cursor === undefined ? view.read({ obsId, maxChars: 1024 }) : view.read({ cursor, maxChars: 1024 });
    assert.equal(r.ok, true, "page " + i);
    assert.equal(r.nextOffset > prev, true, "must advance");
    assert.equal(r.offset, prev === -1 ? 0 : prev, "offset matches previous nextOffset");
    assert.equal(r.progress, true);
    assert.equal(r.usedChars, JSON.stringify(r).length);
    assert.equal(r.usedChars <= 1024, true);
    assert.equal(r.text.length > 0 || r.complete, true, "no empty non-EOF page");
    const chars = Array.from(r.text);
    assert.equal(chars.some((ch) => ch.length === 1 && ch.charCodeAt(0) >= 0xd800 && ch.charCodeAt(0) <= 0xdfff), false, "no lone surrogate");
    if (pages === 0) firstTruncated = r.truncated;
    acc += r.text;
    pages += 1;
    prev = r.nextOffset;
    last = r;
    if (r.complete) break;
    cursor = r.nextCursor;
  }
  assert.equal(pages >= 2, true, "400 emoji must need multiple pages");
  assert.equal(firstTruncated, true, "first page is truncated");
  assert.equal(last.complete, true, "last page is complete");
  assert.equal(acc, original, "exact reconstruction");
});

test("COVERAGE: real retained text with quote/backslash/newline/tab/C0 and emoji forces multi page", () => {
  const { store, view } = rig();
  const raw = 'q"\u005c' + "\n\t" + "\u0001" + "\u001F" + String.fromCodePoint(128512).repeat(400) + "end";
  const put = store.put({ extractor: "read_text", mode: "text", url: "https://example.test/p", title: "T", tabId: 7, text: raw });
  assert.equal(put.ok, true, "initial put must succeed");
  const retained = store.get(put.obsId).record.text;
  assert.equal(retained.length > 0, true);
  let acc = "";
  let cursor = undefined;
  let pages = 0;
  let firstTruncated = null;
  let last = null;
  for (let i = 0; i < 200; i += 1) {
    const r = cursor === undefined ? view.read({ obsId: put.obsId, maxChars: 1024 }) : view.read({ cursor, maxChars: 1024 });
    assert.equal(r.ok, true, "page " + i);
    assert.equal(r.usedChars, JSON.stringify(r).length);
    assert.equal(r.usedChars <= 1024, true);
    if (pages === 0) firstTruncated = r.truncated;
    acc += r.text;
    pages += 1;
    last = r;
    if (r.complete) break;
    cursor = r.nextCursor;
  }
  assert.equal(pages >= 2, true, "must force at least two pages");
  assert.equal(firstTruncated, true, "first page truncated");
  assert.equal(last.complete, true, "final complete");
  assert.equal(acc, retained, "reconstructs exactly the retained text");
});

test("COVERAGE: eviction between pages makes old cursor unavailable", () => {
  let now = 1_000_000;
  const owner = createObservationService({ authorize: allowAll });
  const store = createObservationStore({ owner, clock: () => now, limits: { maxObservations: 2 } });
  const view = createObservationView({ store });
  const obsId = putText(store, "e".repeat(3000));
  const first = view.read({ obsId, maxChars: 1024 });
  assert.equal(first.ok, true);
  assert.equal(first.complete, false);
  now += 1;
  putText(store, "f".repeat(10));
  now += 1;
  putText(store, "g".repeat(10));
  now += 1;
  putText(store, "h".repeat(10));
  assert.equal(store.get(obsId).ok, false, "fixture: original evicted");
  const after = view.read({ cursor: first.nextCursor, maxChars: 1024 });
  assert.equal(after.ok, false);
  assert.equal(after.error.code, UNAVAILABLE);
  assert.equal(after.text, undefined);
});

test("fresh-instance cursor is rejected by a distinct MAC (no restart claim)", () => {
  const first = rig();
  const obsId = putText(first.store, "restart me");
  const cur = first.store.cursorFor(obsId, 0).cursor;
  const second = rig();
  const r = second.view.read({ cursor: cur });
  assert.equal(r.ok, false);
  assert.equal(r.error.code, BAD, "different store key rejects MAC");
});

test("COVERAGE: no browser adapter needed; nonexistent tab metadata is historical", () => {
  const { store, view } = rig();
  const obsId = putText(store, "tab independent");
  const r = view.read({ obsId });
  assert.equal(r.ok, true);
  assert.equal(r.tabId, 7);
  assert.equal(r.historical, true);
  assert.equal(r.currentState, "unknown");
});
