import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const { createObservationStore } = await import("../src/observation-store.mjs");
const { createObservationService } = await import("../src/obs-owner.mjs");
const { OBS_ERRORS, READ_ONLY_EXTRACTORS } = await import("../src/obs-contract.mjs");

const STATIC_UNAVAILABLE = OBS_ERRORS.E_OBS_UNAVAILABLE;
const allowAll = () => ({ allowed: true });

const secretText = () => `token ${randomBytes(12).toString("hex")} body`;

function build(overrides = {}, ownerOpts = {}) {
  const owner = createObservationService({ authorize: allowAll, ...ownerOpts });
  const store = createObservationStore({ owner, ...overrides });
  return { owner, store };
}

const baseInput = (text = "hello world") => ({
  extractor: "read_text",
  mode: "text",
  url: "https://example.test/path?b=2&a=1#frag",
  title: "Example",
  tabId: 7,
  text,
});

test("put returns an opaque o1-prefixed 25 char obsId", () => {
  const { store } = build();
  const r = store.put(baseInput());
  assert.equal(r.ok, true);
  assert.equal(typeof r.obsId, "string");
  assert.equal(r.obsId.length, 25);
  assert.equal(r.obsId.startsWith("o1."), true);
  assert.match(r.obsId.slice(3), /^[A-Za-z0-9_-]{22}$/);
  assert.equal(typeof r.observedAt, "string");
  assert.equal(Number.isNaN(Date.parse(r.observedAt)), false);
});

test("observedAt is store-owned ISO and never takes caller time", () => {
  let now = 1_700_000_000_000;
  const owner = createObservationService({ authorize: allowAll });
  const store = createObservationStore({ owner, clock: () => now });
  const a = store.put(baseInput("one"));
  now += 1000;
  const b = store.put(baseInput("two"));
  assert.notEqual(a.observedAt, b.observedAt);
  assert.equal(a.observedAt, new Date(1_700_000_000_000).toISOString());
  assert.equal(b.observedAt, new Date(1_700_000_001_000).toISOString());
});

test("equal content at equal clock yields two distinct immutable ids", () => {
  const owner = createObservationService({ authorize: allowAll });
  const store = createObservationStore({ owner, clock: () => 1_700_000_000_000 });
  const a = store.put(baseInput("same text"));
  const b = store.put(baseInput("same text"));
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);
  assert.notEqual(a.obsId, b.obsId);
  assert.equal(a.observedAt, b.observedAt);
  const first = store.get(a.obsId);
  const second = store.get(b.obsId);
  assert.equal(first.record.text, second.record.text);
  assert.equal(first.record.obsId, a.obsId);
  assert.equal(second.record.obsId, b.obsId);
});

test("get returns a frozen clone with the exact public field set", () => {
  const { store } = build();
  const { obsId } = store.put(baseInput("clone me"));
  const r = store.get(obsId);
  assert.equal(r.ok, true);
  const rec = r.record;
  assert.deepEqual(Object.keys(rec).sort(), [
    "extractor", "mode", "obsId", "observedAt", "origin", "tabId", "text", "textBytes", "textChars", "title", "url",
  ]);
  assert.equal(Object.isFrozen(rec), true);
  assert.equal(rec.text, "clone me");
  assert.equal(rec.textChars, "clone me".length);
  assert.equal(rec.textBytes, Buffer.byteLength("clone me", "utf8"));
  assert.equal(JSON.stringify(rec).includes("blobId"), false);
  assert.equal(JSON.stringify(rec).includes("capability"), false);
});

test("mutating a returned record does not affect the store", () => {
  const { store } = build();
  const { obsId } = store.put(baseInput("original"));
  const r = store.get(obsId);
  try {
    r.record.text = "tampered";
  } catch {
    /* frozen */
  }
  assert.equal(store.get(obsId).record.text, "original");
});

test("unknown, malformed and foreign ids are byte-identical unavailable", () => {
  const a = build();
  const b = build();
  const foreign = a.store.put(baseInput()).obsId;
  const responses = [
    b.store.get(foreign),
    b.store.get("o1.aaaaaaaaaaaaaaaaaaaaaa"),
    b.store.get(""),
    b.store.get(null),
    b.store.get(undefined),
    b.store.get(42),
    b.store.get({}),
  ];
  for (const r of responses) {
    assert.equal(r.ok, false);
    assert.equal(r.error.code, "E_OBS_UNAVAILABLE");
    assert.equal(r.error.message, STATIC_UNAVAILABLE);
  }
  assert.equal(new Set(responses.map((r) => JSON.stringify(r))).size, 1);
});

test("input allowlist rejects extra keys before any mutation", () => {
  const { store } = build();
  const bad = [
    { ...baseInput(), action: "click" },
    { ...baseInput(), arguments: {} },
    { ...baseInput(), ref: "e1" },
    { ...baseInput(), refs: [] },
    { ...baseInput(), generation: 1 },
    { ...baseInput(), backendNodeId: 1 },
    { ...baseInput(), entries: [] },
    { ...baseInput(), liveActionRefs: [] },
    { ...baseInput(), owner: "x" },
    { ...baseInput(), ownerSession: "x" },
    { ...baseInput(), capability: "x" },
    { ...baseInput(), contentId: "x" },
    { ...baseInput(), obsId: "o1.aaaaaaaaaaaaaaaaaaaaaa" },
    { ...baseInput(), observedAt: "2020-01-01T00:00:00.000Z" },
    { ...baseInput(), expiresAt: 1 },
    { ...baseInput(), ttlMs: 1 },
  ];
  for (const input of bad) {
    const r = store.put(input);
    assert.equal(r.ok, false);
    assert.equal(r.error.code, "E_OBS_BAD_ARGS");
  }
  assert.equal(store.stats().observations, 0);
});

test("extractor must be a read-only allowlist member", () => {
  const { store } = build();
  for (const ext of ["evaluate", "cdp_raw", "click", "type", "submit", "navigate", "unknown"]) {
    const r = store.put({ ...baseInput(), extractor: ext });
    assert.equal(r.ok, false);
    assert.equal(r.error.code, "E_OBS_BAD_ARGS");
  }
  for (const ext of READ_ONLY_EXTRACTORS) {
    assert.equal(store.put({ ...baseInput(), extractor: ext }).ok, true);
  }
});

test("rejects non-string text, lone surrogates and unpaired UTF-16", () => {
  const { store } = build();
  assert.equal(store.put({ ...baseInput(), text: 42 }).ok, false);
  assert.equal(store.put({ ...baseInput(), text: null }).ok, false);
  assert.equal(store.put({ ...baseInput(), text: "\uD800" }).error.code, "E_OBS_BAD_ARGS");
  assert.equal(store.put({ ...baseInput(), text: "good\uDC00bad" }).error.code, "E_OBS_BAD_ARGS");
  assert.equal(store.put({ ...baseInput(), text: "ok \u{1F600} ok" }).ok, true);
});

test("text longer than 8192 is retained losslessly", () => {
  const { store } = build();
  const long = "x".repeat(20000);
  const r = store.put(baseInput(long));
  assert.equal(r.ok, true);
  const rec = store.get(r.obsId).record;
  assert.equal(rec.text.length, 20000);
  assert.equal(rec.textChars, 20000);
  assert.equal(rec.textBytes, 20000);
});

test("metadata bounds enforced", () => {
  const { store } = build();
  assert.equal(store.put({ ...baseInput(), mode: "m".repeat(65) }).error.code, "E_OBS_BAD_ARGS");
  assert.equal(store.put({ ...baseInput(), title: "t".repeat(513) }).error.code, "E_OBS_BAD_ARGS");
  assert.equal(store.put({ ...baseInput(), tabId: 0 }).error.code, "E_OBS_BAD_ARGS");
  assert.equal(store.put({ ...baseInput(), tabId: -1 }).error.code, "E_OBS_BAD_ARGS");
  assert.equal(store.put({ ...baseInput(), tabId: 1.5 }).error.code, "E_OBS_BAD_ARGS");
  assert.equal(store.put({ ...baseInput(), tabId: "7" }).ok, true);
});

test("secret URL is rejected before retention", () => {
  const { store } = build();
  const cases = [
    "https://example.test/p?token=abc123",
    "https://example.test/p?%74oken=abc123",
    "https://example.test/p?api_key=zzz",
    "https://example.test/path?%73k%2Dlive%2Dabcdefghijklmnop",
    "https://example.test/path?%73k%2Dlive%2Dabcdefghijklmnop=x",
    "https://example.test/token/abc123/x",
    "https://user:pass@example.test/p",
    "https://example.test/p?q=%252573k%25252Dlive%25252Dabcdefghijklmnop",
  ];
  for (const url of cases) {
    const r = store.put({ ...baseInput(), url });
    assert.equal(r.ok, false, `must reject ${url}`);
    assert.equal(r.error.code, "E_OBS_BAD_ARGS");
  }
  assert.equal(store.stats().observations, 0);
});

test("benign URL is preserved verbatim including order, fragment, host spelling", () => {
  const { store } = build();
  const url = "https://Example.TEST:443/path?b=2&a=1#frag";
  const r = store.put({ ...baseInput(), url });
  assert.equal(r.ok, true);
  const rec = store.get(r.obsId).record;
  assert.equal(rec.url, url);
  assert.equal(rec.origin, "https://example.test");
});

test("rejects non-http, C0/C1 control and malformed escape URLs", () => {
  const { store } = build();
  const bad = [
    "file:///C:/x",
    "javascript:alert(1)",
    "https://example.test/a\u0000b",
    "https://example.test/a\u0085b",
    "https://example.test/p?x=%zz",
    "https://example.test/p?x=%E0%A4%A",
    "not a url",
    "",
  ];
  for (const url of bad) {
    assert.equal(store.put({ ...baseInput(), url }).ok, false, `must reject ${JSON.stringify(url)}`);
  }
});

test("title is redacted as bounded metadata", () => {
  const { store } = build();
  const secret = `sk-live-${randomBytes(12).toString("hex")}`;
  const r = store.put({ ...baseInput(), title: `Report ${secret}` });
  assert.equal(r.ok, true);
  const rec = store.get(r.obsId).record;
  assert.equal(rec.title.includes(secret), false);
  assert.equal(rec.title.includes("[REDACTED]"), true);
  assert.equal(rec.title.length <= 512, true);
});

test("stored text is redacted; raw secret never cached", () => {
  const { store } = build();
  const secret = `sk-live-${randomBytes(16).toString("hex")}`;
  const r = store.put(baseInput(`key=${secret} rest`));
  assert.equal(r.ok, true);
  const rec = store.get(r.obsId).record;
  assert.equal(rec.text.includes(secret), false);
  assert.equal(JSON.stringify(store.stats()).includes(secret), false);
});

test("revoke removes one observation and is not distinguishable when repeated", () => {
  const { store } = build();
  const a = store.put(baseInput("a")).obsId;
  const first = store.revoke(a);
  assert.equal(first.ok, true);
  assert.equal(first.revoked, 1);
  assert.equal(first.scope, "observation");
  const second = store.revoke(a);
  assert.equal(second.ok, true);
  assert.equal(second.revoked, 0);
  assert.equal(store.get(a).error.code, "E_OBS_UNAVAILABLE");
});

test("revokeAll clears own store only", () => {
  const a = build();
  const b = build();
  const aid = a.store.put(baseInput("a")).obsId;
  const bid = b.store.put(baseInput("b")).obsId;
  const r = a.store.revokeAll();
  assert.equal(r.ok, true);
  assert.equal(r.revoked, 1);
  assert.equal(r.scope, "owner");
  assert.equal(a.store.get(aid).ok, false);
  assert.equal(b.store.get(bid).ok, true);
});

test("TTL boundary: live strictly before exp, expired at equality", () => {
  let now = 1_000_000;
  const owner = createObservationService({ authorize: allowAll });
  const store = createObservationStore({ owner, clock: () => now, limits: { ttlMs: 1000 } });
  const { obsId } = store.put(baseInput("ttl"));
  now = 1_000_999;
  assert.equal(store.get(obsId).ok, true);
  now = 1_001_000;
  assert.equal(store.get(obsId).ok, false);
  assert.equal(store.get(obsId).error.code, "E_OBS_UNAVAILABLE");
});

test("quota: 64 observations accepted, eviction keeps store at cap", () => {
  let now = 1_000_000;
  const owner = createObservationService({ authorize: allowAll });
  const store = createObservationStore({ owner, clock: () => now });
  const ids = [];
  for (let i = 0; i < 64; i += 1) {
    ids.push(store.put(baseInput(`n${i}`)).obsId);
    now += 1;
  }
  assert.equal(store.stats().observations, 64);
  const extra = store.put(baseInput("n64"));
  assert.equal(extra.ok, true);
  assert.equal(store.stats().observations, 64);
  assert.equal(store.get(ids[0]).ok, false, "least recently used evicted");
  assert.equal(store.get(extra.obsId).ok, true);
  assert.equal(store.stats().evicted > 0, true);
});

test("single entry larger than maxEntryBytes is quota failure, store unchanged", () => {
  const owner = createObservationService({ authorize: allowAll });
  const store = createObservationStore({ owner, limits: { maxEntryBytes: 512 } });
  const before = store.stats();
  const r = store.put(baseInput("z".repeat(4096)));
  assert.equal(r.ok, false);
  assert.equal(r.error.code, "E_OBS_QUOTA");
  assert.deepEqual(store.stats(), before);
});

test("constructor limits may reduce but never exceed hard maxima", () => {
  const owner = createObservationService({ authorize: allowAll });
  assert.equal(createObservationStore({ owner, limits: { maxObservations: 32 } }).stats().limits.maxObservations, 32);
  assert.equal(createObservationStore({ owner, limits: { maxObservations: 64 } }).stats().limits.maxObservations, 64);
  assert.throws(() => createObservationStore({ owner, limits: { maxObservations: 65 } }), (e) => e.code === "E_OBS_BAD_ARGS");
  assert.throws(() => createObservationStore({ owner, limits: { maxObservations: true } }), (e) => e.code === "E_OBS_BAD_ARGS");
  assert.throws(() => createObservationStore({ owner, limits: { ttlMs: 0 } }), (e) => e.code === "E_OBS_BAD_ARGS");
  assert.throws(() => createObservationStore({ owner, limits: { ttlMs: 900001 } }), (e) => e.code === "E_OBS_BAD_ARGS");
  assert.throws(() => createObservationStore({ owner, limits: { nope: 1 } }), (e) => e.code === "E_OBS_BAD_ARGS");
});

test("owner must be a trusted service object, not a string", () => {
  assert.throws(() => createObservationStore({ owner: "cap" }), (e) => e.code === "E_OBS_BAD_ARGS");
  assert.throws(() => createObservationStore({ owner: { mintCapability: 1 } }), (e) => e.code === "E_OBS_BAD_ARGS");
});

test("denied owner still yields a store whose ops fail static", () => {
  let allowed = false;
  const owner = createObservationService({ authorize: () => ({ allowed }) });
  const store = createObservationStore({ owner });
  const r = store.put(baseInput());
  assert.equal(r.ok, false);
  assert.equal(r.error.code, "E_OBS_UNAVAILABLE");
  allowed = true;
  assert.equal(store.put(baseInput()).ok, true);
  allowed = false;
  assert.equal(store.get(store.stats().observations > 0 ? "o1.aaaaaaaaaaaaaaaaaaaaaa" : "").ok, false);
});

test("auth deny -> grant -> withdraw is honored on every op", () => {
  let allowed = true;
  const owner = createObservationService({ authorize: () => ({ allowed }) });
  const store = createObservationStore({ owner });
  const { obsId } = store.put(baseInput("auth"));
  assert.equal(store.get(obsId).ok, true);
  allowed = false;
  assert.equal(store.get(obsId).error.code, "E_OBS_UNAVAILABLE");
  allowed = true;
  assert.equal(store.get(obsId).ok, true);
});

test("owner.revoke denies further store operations", () => {
  const { owner, store } = build();
  const { obsId } = store.put(baseInput("revoked by owner"));
  assert.equal(store.get(obsId).ok, true);
  owner.revoke();
  assert.equal(store.get(obsId).error.code, "E_OBS_UNAVAILABLE");
  assert.equal(store.put(baseInput("after")).error.code, "E_OBS_UNAVAILABLE");
});

test("throwing authorize fails closed", () => {
  let boom = false;
  const owner = createObservationService({
    authorize: () => {
      if (boom) throw new Error(`leak sk-live-${randomBytes(8).toString("hex")}`);
      return { allowed: true };
    },
  });
  const store = createObservationStore({ owner });
  const { obsId } = store.put(baseInput("x"));
  boom = true;
  const r = store.get(obsId);
  assert.equal(r.ok, false);
  assert.equal(r.error.code, "E_OBS_UNAVAILABLE");
  assert.equal(JSON.stringify(r).includes("sk-live"), false);
});

test("close clears own state and makes ops static-unavailable", () => {
  const a = build();
  const b = build();
  const aid = a.store.put(baseInput("a")).obsId;
  const bid = b.store.put(baseInput("b")).obsId;
  assert.deepEqual(a.store.close(), { ok: true });
  assert.equal(a.store.get(aid).error.code, "E_OBS_UNAVAILABLE");
  assert.equal(b.store.get(bid).ok, true);
});

test("stats is bounded and never exposes ids, text, keys or capability", () => {
  const { store, owner } = build();
  const cap = owner.mintCapability().capability;
  const { obsId } = store.put(baseInput("stats probe"));
  const s = store.stats();
  const json = JSON.stringify(s);
  assert.equal(json.includes(obsId), false);
  assert.equal(json.includes("stats probe"), false);
  assert.equal(json.includes(cap), false);
  assert.equal(Object.isFrozen(s), true);
  assert.equal(typeof s.observations, "number");
  assert.equal(typeof s.blobs, "number");
  assert.equal(typeof s.bytes, "number");
  assert.equal(typeof s.evicted, "number");
  assert.equal(typeof s.tombs, "number");
  assert.equal(typeof s.limits, "object");
});

test("unicode and JSON-escaped metadata counts toward quota by UTF-8 bytes", () => {
  const owner = createObservationService({ authorize: allowAll });
  const store = createObservationStore({ owner, limits: { maxTotalBytes: 4096 } });
  const r = store.put({
    ...baseInput("unicode \u{1F600} nội dung"),
    title: 'quote " backslash \\ tab\t',
  });
  assert.equal(r.ok, true);
  const rec = store.get(r.obsId).record;
  assert.equal(rec.textBytes, Buffer.byteLength(rec.text, "utf8"));
  assert.equal(store.stats().bytes > 0, true);
});

test("lru eviction removes unexpired oldest first and keeps newest", () => {
  let now = 1_000_000;
  const owner = createObservationService({ authorize: allowAll });
  const store = createObservationStore({ owner, clock: () => now, limits: { maxObservations: 3 } });
  const a = store.put(baseInput("a")).obsId;
  now += 10;
  const b = store.put(baseInput("b")).obsId;
  now += 10;
  const c = store.put(baseInput("c")).obsId;
  now += 10;
  const d = store.put(baseInput("d")).obsId;
  assert.equal(store.get(a).ok, false, "a evicted as least recently used");
  assert.equal(store.get(b).ok, true);
  assert.equal(store.get(c).ok, true);
  assert.equal(store.get(d).ok, true);
});

test("expired entries are purged before lru eviction", () => {
  let now = 1_000_000;
  const owner = createObservationService({ authorize: allowAll });
  const store = createObservationStore({ owner, clock: () => now, limits: { maxObservations: 2, ttlMs: 1000 } });
  const old = store.put(baseInput("old")).obsId;
  now += 1001;
  const fresh = store.put(baseInput("fresh")).obsId;
  const newer = store.put(baseInput("newer")).obsId;
  assert.equal(store.get(old).ok, false);
  assert.equal(store.get(fresh).ok, true);
  assert.equal(store.get(newer).ok, true);
});

test("B1: deep-encoded residual escapes are rejected in every component", () => {
  const { store } = build();
  const deep = [
    "https://example.test/p?%25252574oken=sample",
    "https://example.test/p?%25252574oken=",
    "https://example.test/%25252574oken/sample",
    "https://example.test/p#%25252574oken",
    "https://example.test/p?a=%25252574oken",
    "https://example.test/p?%2525256b%25252565%25252579=sample",
  ];
  for (const url of deep) {
    const r = store.put({ ...baseInput(), url });
    assert.equal(r.ok, false, "must reject residual encoding: " + url);
    assert.equal(r.error.code, "E_OBS_BAD_ARGS");
  }
  assert.equal(store.stats().observations, 0);
});

test("B1: benign URLs with ordinary percent escapes still accepted verbatim", () => {
  const { store } = build();
  const url = "https://example.test/a%20b/c?q=hello%20world&z=1#frag";
  const r = store.put({ ...baseInput(), url });
  assert.equal(r.ok, true);
  assert.equal(store.get(r.obsId).record.url, url);
});

test("B2: true LRU evicts least recently accessed, not earliest expiry", () => {
  let now = 1_000_000;
  const owner = createObservationService({ authorize: allowAll });
  const store = createObservationStore({ owner, clock: () => now, limits: { maxObservations: 3 } });
  const a = store.put(baseInput("a")).obsId;
  now += 1;
  store.put(baseInput("b"));
  now += 1;
  assert.equal(store.get(a).ok, true);
  now += 1;
  store.put(baseInput("c"));
  now += 1;
  store.put(baseInput("d"));
  assert.equal(store.get(a).ok, true, "a was touched most recently before c/d");
  assert.equal(store.stats().evicted >= 1, true);
});

test("B2: failed lookups do not refresh recency", () => {
  let now = 2_000_000;
  const owner = createObservationService({ authorize: allowAll });
  const store = createObservationStore({ owner, clock: () => now, limits: { maxObservations: 2 } });
  const a = store.put(baseInput("a")).obsId;
  now += 1;
  const b = store.put(baseInput("b")).obsId;
  now += 1;
  assert.equal(store.get("o1.zzzzzzzzzzzzzzzzzzzzzz").ok, false);
  now += 1;
  store.put(baseInput("c"));
  assert.equal(store.get(a).ok, false, "a still least recently used");
  assert.equal(store.get(b).ok, true);
});

test("B3: tombstone count bounded on put path", () => {
  const owner = createObservationService({ authorize: allowAll });
  const store = createObservationStore({ owner, limits: { maxObservations: 1, maxTombs: 2 } });
  for (let i = 0; i < 8; i += 1) store.put(baseInput("n" + i));
  assert.equal(store.stats().tombs <= 2, true, "tombs must stay within maxTombs");
  assert.equal(store.stats().observations, 1);
});

test("B3: tombstone count bounded on revoke path", () => {
  const owner = createObservationService({ authorize: allowAll });
  const store = createObservationStore({ owner, limits: { maxTombs: 2 } });
  const ids = [];
  for (let i = 0; i < 8; i += 1) ids.push(store.put(baseInput("r" + i)).obsId);
  for (const id of ids) store.revoke(id);
  assert.equal(store.stats().tombs <= 2, true, "revoke must also trim tombs");
});

test("B4: expired payload purged on authorized get, refcount and blob freed", () => {
  let now = 3_000_000;
  const owner = createObservationService({ authorize: allowAll });
  const store = createObservationStore({ owner, clock: () => now, limits: { ttlMs: 1 } });
  const { obsId } = store.put(baseInput("expire me"));
  assert.equal(store.stats().observations, 1);
  assert.equal(store.stats().blobs, 1);
  now += 1;
  assert.equal(store.get(obsId).ok, false);
  assert.equal(store.stats().observations, 0, "entry purged");
  assert.equal(store.stats().blobs, 0, "unreferenced blob freed");
  assert.equal(store.stats().bytes, 0);
});

test("B4: rejected put leaves expired payload and stats untouched", () => {
  let now = 4_000_000;
  const owner = createObservationService({ authorize: allowAll });
  const store = createObservationStore({ owner, clock: () => now, limits: { ttlMs: 1, maxEntryBytes: 4096 } });
  const initial = store.put(baseInput("keep me"));
  assert.equal(initial.ok, true, "initial put must really retain an entry");
  assert.equal(typeof initial.obsId, "string");
  const retained = store.stats();
  assert.equal(retained.observations, 1, "one live observation before expiry");
  assert.equal(retained.bytes > 0, true, "retained bytes are non-zero before expiry");

  now += 1; // expire the entry WITHOUT calling get, so purge has not run yet

  const rejected = store.put(baseInput("z".repeat(8192)));
  assert.equal(rejected.ok, false);
  assert.equal(rejected.error.code, "E_OBS_QUOTA");
  const after = store.stats();
  assert.deepEqual(after, retained, "failed put must not purge or mutate retained state");
  assert.equal(after.observations, 1, "expired entry is still retained, purge did not run");
  assert.equal(after.bytes > 0, true, "expired payload still counted after failed put");

  assert.equal(store.get(initial.obsId).ok, false, "expired for reads");
  assert.equal(store.stats().observations, 0, "authorized get purges");
  assert.equal(store.stats().bytes, 0, "purged payload released");
});

test("B4: rejected args do not purge expired state", () => {
  let now = 5_000_000;
  const owner = createObservationService({ authorize: allowAll });
  const store = createObservationStore({ owner, clock: () => now, limits: { ttlMs: 1 } });
  const initial = store.put(baseInput("keep"));
  assert.equal(initial.ok, true, "initial put must really retain an entry");
  const retained = store.stats();
  assert.equal(retained.observations, 1);
  assert.equal(retained.bytes > 0, true);
  now += 1;
  const before = store.stats();
  assert.deepEqual(before, retained, "expiry alone does not purge before a get");
  assert.equal(store.put({ ...baseInput(), action: "click" }).ok, false);
  assert.deepEqual(store.stats(), before);
  assert.equal(store.stats().observations, 1, "still retained after rejected args");
});

test("C1: throwing owner.mintCapability fails closed static", () => {
  const throwingOwner = {
    mintCapability() {
      throw new Error("leak sk-live-" + randomBytes(8).toString("hex"));
    },
    verify() {
      return { ok: true };
    },
  };
  const store = createObservationStore({ owner: throwingOwner });
  const r = store.put(baseInput("x"));
  assert.equal(r.ok, false);
  assert.equal(r.error.code, "E_OBS_UNAVAILABLE");
  assert.equal(JSON.stringify(r).includes("sk-live"), false);
});

test("C1: throwing verify fails closed static", () => {
  let throwNow = false;
  const owner = createObservationService({ authorize: allowAll });
  const wrapped = {
    mintCapability: () => owner.mintCapability(),
    verify: (token) => {
      if (throwNow) throw new Error("boom");
      return owner.verify(token);
    },
  };
  const store = createObservationStore({ owner: wrapped });
  const { obsId } = store.put(baseInput("ok"));
  throwNow = true;
  const r = store.get(obsId);
  assert.equal(r.ok, false);
  assert.equal(r.error.code, "E_OBS_UNAVAILABLE");
});

test("C2: invalid clock fails static without RangeError", () => {
  for (const bad of [NaN, Infinity, -1, 1e100, Number.MAX_VALUE]) {
    const owner = createObservationService({ authorize: allowAll });
    const store = createObservationStore({ owner, clock: () => bad });
    const r = store.put(baseInput("clock"));
    assert.equal(r.ok, false, "must reject clock " + bad);
    assert.equal(r.error.code, "E_OBS_BAD_ARGS");
    assert.equal(r.error.message, OBS_ERRORS.E_OBS_BAD_ARGS);
  }
});

test("C2: throwing clock fails static", () => {
  const owner = createObservationService({ authorize: allowAll });
  const store = createObservationStore({ owner, clock: () => { throw new Error("clock boom"); } });
  const r = store.put(baseInput("clock"));
  assert.equal(r.ok, false);
  assert.equal(r.error.code, "E_OBS_BAD_ARGS");
});

test("C2: valid TTL range still preserved", () => {
  const owner = createObservationService({ authorize: allowAll });
  for (const ttl of [1, 300000, 900000]) {
    const s = createObservationStore({ owner, limits: { ttlMs: ttl } });
    assert.equal(s.stats().limits.ttlMs, ttl);
  }
});

test("C3: close is idempotent and does not affect other stores", () => {
  const a = build();
  const b = build();
  const bid = b.store.put(baseInput("b")).obsId;
  assert.deepEqual(a.store.close(), { ok: true });
  assert.deepEqual(a.store.close(), { ok: true });
  assert.equal(b.store.get(bid).ok, true);
  const cur = b.store.cursorFor(bid, 0);
  assert.equal(cur.ok, true);
});

test("LRU1: failed cursorFor must not refresh recency", () => {
  let now = 1_000_000;
  const owner = createObservationService({ authorize: allowAll });
  const store = createObservationStore({ owner, clock: () => now, limits: { maxObservations: 2 } });
  const a = store.put(baseInput("a")).obsId;
  now += 1;
  const b = store.put(baseInput("b")).obsId;
  now += 1;
  assert.equal(store.cursorFor(a, -1).error.code, "E_OBS_BAD_ARGS");
  now += 1;
  store.put(baseInput("c"));
  assert.equal(store.get(a).ok, false, "A must be evicted: failed cursor is not a touch");
  assert.equal(store.get(b).ok, true);
});

test("LRU1: failed cursorFor variants never refresh", () => {
  for (const bad of [-1, 999, 1.5, "0", null, undefined, NaN]) {
    let now = 2_000_000;
    const owner = createObservationService({ authorize: allowAll });
    const store = createObservationStore({ owner, clock: () => now, limits: { maxObservations: 2 } });
    const a = store.put(baseInput("a")).obsId;
    now += 1;
    store.put(baseInput("b"));
    now += 1;
    const r = store.cursorFor(a, bad);
    assert.equal(r.ok, false, "must reject offset " + String(bad));
    now += 1;
    store.put(baseInput("c"));
    assert.equal(store.get(a).ok, false, "A evicted for offset " + String(bad));
  }
});

test("LRU1: successful cursorFor and resolveCursor do refresh", () => {
  let now = 3_000_000;
  const owner = createObservationService({ authorize: allowAll });
  const store = createObservationStore({ owner, clock: () => now, limits: { maxObservations: 2 } });
  const a = store.put(baseInput("abcdef")).obsId;
  now += 1;
  const b = store.put(baseInput("b")).obsId;
  now += 1;
  const cur = store.cursorFor(a, 2);
  assert.equal(cur.ok, true);
  now += 1;
  store.put(baseInput("c"));
  assert.equal(store.get(a).ok, true, "A refreshed by successful cursorFor");
  assert.equal(store.get(b).ok, false, "B evicted");

  // Independent resolveCursor scenario on a fresh store with a fixed clock.
  // Order matters: putA -> cursorFor(A) -> putB -> resolveCursor(A) -> putC.
  // B is inserted AFTER the cursor is created, so resolveCursor must itself
  // refresh A; a no-op resolve would leave A oldest and evict it.
  const fixed = 3_500_000;
  const owner2 = createObservationService({ authorize: allowAll });
  const store2 = createObservationStore({ owner: owner2, clock: () => fixed, limits: { maxObservations: 2 } });
  const a2 = store2.put(baseInput("abcdef")).obsId;
  const cur2 = store2.cursorFor(a2, 1);
  assert.equal(cur2.ok, true, "cursorFor succeeds before B exists");
  const b2 = store2.put(baseInput("b")).obsId;
  const resolved = store2.resolveCursor(cur2.cursor);
  assert.equal(resolved.ok, true, "cursor must resolve");
  assert.equal(resolved.obsId, a2, "resolve returns the bound observation");
  assert.equal(resolved.offset, 1, "resolve returns the bound offset");
  store2.put(baseInput("c"));
  assert.equal(store2.get(a2).ok, true, "A kept: resolveCursor was the latest operation");
  assert.equal(store2.get(b2).ok, false, "B evicted at fixed clock");
});

test("LRU2: same-clock successful order decides, not lexical id", () => {
  const owner = createObservationService({ authorize: allowAll });
  const store = createObservationStore({ owner, clock: () => 4_000_000, limits: { maxObservations: 2 } });
  const x = store.put(baseInput("x")).obsId;
  const y = store.put(baseInput("y")).obsId;
  const recent = [x, y].sort()[0];
  assert.equal(store.get(recent).ok, true);
  store.put(baseInput("z"));
  assert.equal(store.get(recent).ok, true, "most recently read survives at fixed clock");
});

test("LRU2: clock rollback does not corrupt ordering", () => {
  let now = 5_000_000;
  const owner = createObservationService({ authorize: allowAll });
  const store = createObservationStore({ owner, clock: () => now, limits: { maxObservations: 2 } });
  const a = store.put(baseInput("a")).obsId;
  now = 5_000_100;
  const b = store.put(baseInput("b")).obsId;
  assert.equal(store.get(b).ok, true, "B is live before the rollback");

  // Roll back well inside both TTLs: A expires at 5_300_000, B at 5_300_100.
  // Only A is read after the rollback, so B keeps its original later timestamp
  // (5_000_100). A timestamp-ordered implementation would then treat A as older
  // and evict it; a Map-order implementation correctly evicts B.
  now = 4_900_000;
  assert.equal(store.get(a).ok, true, "A stays live on a rolled-back clock");

  now = 4_900_100;
  store.put(baseInput("c"));
  assert.equal(store.get(a).ok, true, "A touched last, survives rollback");
  assert.equal(store.get(b).ok, false, "B is least recently used, evicted while still unexpired");
});

test("LRU3: bounded retained state after churn", () => {
  let now = 6_000_000;
  const owner = createObservationService({ authorize: allowAll });
  const store = createObservationStore({ owner, clock: () => now, limits: { ttlMs: 1, maxObservations: 2 } });
  for (let i = 0; i < 6; i += 1) {
    store.put(baseInput("p" + i));
    now += 1;
  }
  for (let i = 0; i < 20; i += 1) {
    store.get("o1." + "a".repeat(22));
    now += 1;
  }
  const before = store.stats();
  assert.equal(before.observations <= 2, true);
  for (let i = 0; i < 40; i += 1) {
    store.put(baseInput("q" + i));
    now += 1;
  }
  const after = store.stats();
  assert.equal(after.observations <= 2, true, "bounded after churn");
  assert.equal(after.blobs <= 2, true);
  assert.equal(after.tombs <= 64, true);
});

// ---------------------------------------------------------------- non-evicting admission (NX05B)
// Crawl admission must never evict a prior valid entry and must never mutate on
// refusal. Normal put keeps today's eviction behaviour and return shape.

test("put with evict:false refuses instead of evicting a prior entry", () => {
  let now = 2_000_000;
  const owner = createObservationService({ authorize: allowAll });
  const store = createObservationStore({ owner, clock: () => now, limits: { maxObservations: 2 } });
  const first = store.put(baseInput("keep-a"));
  assert.equal(first.ok, true);
  now += 1;
  const second = store.put(baseInput("keep-b"));
  assert.equal(second.ok, true);
  const before = store.stats();
  now += 1;
  const refused = store.put(baseInput("would-evict"), { evict: false });
  assert.equal(refused.ok, false);
  assert.equal(refused.error.code, "E_OBS_QUOTA");
  assert.equal(Object.keys(refused.error).sort().join(","), "code,message", "refusal shape is the existing quota object");
  assert.deepEqual(store.stats(), before, "no entry, blob, tomb or counter mutation on refusal");
  assert.equal(store.get(first.obsId).ok, true, "prior entry still readable");
  assert.equal(store.get(second.obsId).ok, true);
});

test("normal put still evicts and its return object keeps no extra bytes key", () => {
  let now = 2_100_000;
  const owner = createObservationService({ authorize: allowAll });
  const store = createObservationStore({ owner, clock: () => now, limits: { maxObservations: 2 } });
  const a = store.put(baseInput("a"));
  now += 1;
  store.put(baseInput("b"));
  now += 1;
  const c = store.put(baseInput("c"));
  assert.equal(c.ok, true);
  assert.deepEqual(Object.keys(c).sort(), ["obsId", "observedAt", "ok"]);
  assert.equal(store.stats().observations, 2);
  assert.equal(store.get(a.obsId).ok, false, "normal put keeps evicting oldest");
});

test("put with evict:false returns exact added bytes and exact total accounting", () => {
  const owner = createObservationService({ authorize: allowAll });
  const store = createObservationStore({ owner });
  const before = store.stats().bytes;
  const r = store.put(baseInput("measured cost"), { evict: false });
  assert.equal(r.ok, true);
  assert.equal(typeof r.bytes, "number");
  assert.equal(Number.isSafeInteger(r.bytes) && r.bytes > 0, true);
  const after = store.stats().bytes;
  assert.equal(after - before, r.bytes, "reported bytes equal the real store byte delta");
});

test("put with evict:false and maxAddedBytes refuses atomically when the run budget is too small", () => {
  const owner = createObservationService({ authorize: allowAll });
  const store = createObservationStore({ owner });
  const before = store.stats();
  const refused = store.put(baseInput("too big for this run"), { evict: false, maxAddedBytes: 8 });
  assert.equal(refused.ok, false);
  assert.equal(refused.error.code, "E_OBS_QUOTA");
  assert.deepEqual(store.stats(), before);
  const ok = store.put(baseInput("fits"), { evict: false, maxAddedBytes: 4096 });
  assert.equal(ok.ok, true);
  assert.equal(ok.bytes <= 4096, true);
});

test("put with evict:false never evicts even when bytes pressure would normally evict", () => {
  const owner = createObservationService({ authorize: allowAll });
  const store = createObservationStore({ owner, limits: { maxTotalBytes: 4096, maxEntryBytes: 2048 } });
  const a = store.put(baseInput("x".repeat(600)));
  assert.equal(a.ok, true);
  const b = store.put(baseInput("y".repeat(600)));
  assert.equal(b.ok, true);
  const before = store.stats();
  let refusedSeen = false;
  for (let i = 0; i < 12; i += 1) {
    const r = store.put(baseInput("z".repeat(600) + i), { evict: false });
    if (!r.ok) {
      refusedSeen = true;
      assert.equal(r.error.code, "E_OBS_QUOTA");
      break;
    }
  }
  assert.equal(refusedSeen, true, "bounded store must refuse rather than evict");
  assert.equal(store.get(a.obsId).ok, true, "earliest entry was never evicted by admission");
  assert.equal(store.get(b.obsId).ok, true);
  assert.equal(store.stats().evicted, before.evicted, "no eviction counter movement");
});
