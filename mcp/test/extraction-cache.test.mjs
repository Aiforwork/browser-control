import test from "node:test";
import assert from "node:assert/strict";

import { createExtractionCache } from "../src/extraction-cache.mjs";
import { createObservationService } from "../src/obs-owner.mjs";

const BAD = "E_OBS_BAD_ARGS";
const UNAVAILABLE = "E_OBS_UNAVAILABLE";

function baseEnvelope(overrides = {}) {
  return {
    v: 1,
    tabKey: "tab-1",
    loaderKey: "loader-1",
    sessionKey: "session-1",
    attachGen: 1,
    docGen: 1,
    domGen: 1,
    subtreeGen: 1,
    urlKey: "https://example.test/page",
    ...overrides,
  };
}

let tokenSeq = 0;

function createProvider(initial = baseEnvelope()) {
  const state = {
    current: { ...initial },
    sealed: new Map(),
    calls: 0,
    threshold: null,
    holdAt: null,
    reached: null,
    release: null,
    mode: "normal",
  };

  function decide(proof) {
    if (state.mode === "throw") throw new Error("provider exploded token=SECRET-TOKEN");
    if (state.mode === "malformed") return { ok: true, envelope: { v: 1 } };
    if (state.mode === "refuseAll") return { ok: false };
    const sealed = state.sealed.get(proof);
    if (!sealed) return { ok: false };
    if (JSON.stringify(sealed) !== JSON.stringify(state.current)) return { ok: false };
    return { ok: true, envelope: { ...state.current } };
  }

  const provider = {
    state,
    mint(envelope = state.current) {
      const token = `pf.${++tokenSeq}.${Math.random().toString(36).slice(2, 8)}`;
      state.sealed.set(token, { ...envelope });
      return token;
    },
    current(envelope) {
      state.current = { ...envelope };
    },
    verify(proof, context) {
      state.calls += 1;
      if (!context || typeof context.signal !== "object") throw new Error("verify needs a signal");
      if (state.holdAt !== null && state.calls === state.holdAt) {
        if (state.reached) state.reached();
        return new Promise((resolve) => {
          state.release = (value) => {
            state.release = null;
            resolve(value === undefined ? decide(proof) : value);
          };
        });
      }
      return Promise.resolve(decide(proof));
    },
  };
  return provider;
}

function createBoundExtract({ text = "captured text", onCall = null } = {}) {
  const calls = [];
  async function extract(snapshot, context) {
    calls.push({ snapshot, context });
    if (onCall) {
      const custom = await onCall(snapshot, context, calls.length);
      if (custom !== undefined) return custom;
    }
    return { text: typeof text === "function" ? text(calls.length) : text };
  }
  return { extract, calls };
}

const NO_VERSIONS = Symbol("no-versions-map");

function harness({
  provider = createProvider(),
  extract,
  limits,
  extractorVersions = NO_VERSIONS,
  clock,
  authorize,
} = {}) {
  const owner = createObservationService({
    authorize: authorize ?? (() => ({ allowed: true })),
  });
  const calls = [];
  const base = extract === undefined ? createBoundExtract().extract : extract;
  const bound = async (snapshot, context) => {
    calls.push({ snapshot, context });
    return base(snapshot, context);
  };
  const versions = extractorVersions === NO_VERSIONS ? { read_text: 1 } : extractorVersions;
  const cache = createExtractionCache({
    owner,
    eligibility: provider,
    extract: bound,
    extractorVersions: versions,
    clock,
    limits,
  });
  return { owner, provider, cache, extractCalls: calls };
}

function request(provider, overrides = {}) {
  const { proof = provider.mint(), extractor = "read_text", options = {} } = overrides;
  return { proof, extractor, options };
}

test("A: a second identical call is a hit and does not extract again", async () => {
  const h = harness();
  const first = await h.cache.readThrough(request(h.provider, { options: { selector: "#a" } }));
  assert.equal(first.ok, true);
  assert.equal(first.hit, false, "positive control: first call is a miss");
  assert.equal(first.stored, true, "positive control: first call was admitted");
  assert.equal(first.fresh, true);
  assert.equal(h.extractCalls.length, 1);

  const second = await h.cache.readThrough(request(h.provider, { options: { selector: "#a" } }));
  assert.equal(second.ok, true);
  assert.equal(second.hit, true, "falsifying: identical fresh inputs must hit");
  assert.equal(second.text, first.text);
  assert.equal(second.stored, true);
  assert.equal(h.extractCalls.length, 1, "hit must not run the extractor again");
  assert.equal(h.cache.stats().hits, 1);
});

test("A2: option key order does not change the key", async () => {
  const h = harness();
  const one = await h.cache.readThrough(request(h.provider, { options: { a: 1, b: 2 } }));
  assert.equal(one.stored, true, "positive control");
  const two = await h.cache.readThrough(request(h.provider, { options: { b: 2, a: 1 } }));
  assert.equal(two.hit, true, "reordered own keys canonicalise to the same key");
  assert.equal(h.extractCalls.length, 1);
});

test("B: unknown proof is a sanitized uncacheable miss and never caches", async () => {
  const h = harness();
  const unknown = await h.cache.readThrough({ proof: "pf.unknown.token", extractor: "read_text", options: {} });
  assert.equal(unknown.ok, true);
  assert.equal(unknown.hit, false);
  assert.equal(unknown.fresh, false, "uncacheable fallback is never marked fresh");
  assert.equal(unknown.stored, false);
  assert.equal(unknown.reason, "proof_unavailable");
  assert.equal(unknown.text, "captured text");
  assert.equal(h.extractCalls.length, 1);
  assert.equal(h.provider.state.calls, 1, "the uncacheable branch never runs a final verify");

  const again = await h.cache.readThrough({ proof: "pf.unknown.token", extractor: "read_text", options: {} });
  assert.equal(again.hit, false, "nothing was cached for an unknown proof");
  assert.equal(again.stored, false);
  assert.equal(h.extractCalls.length, 2);
  assert.equal(h.cache.stats().entries, 0);
  assert.equal(h.provider.state.calls, 2, "still one verify per call, never two");
});

test("C: a later valid proof never upgrades an earlier uncached result", async () => {
  const h = harness();
  const unknown = await h.cache.readThrough({ proof: "pf.not.yet", extractor: "read_text", options: {} });
  assert.equal(unknown.fresh, false, "positive control: uncacheable");
  assert.equal(h.cache.stats().entries, 0);

  h.provider.current(baseEnvelope());
  const valid = h.provider.mint();
  const after = await h.cache.readThrough({ proof: valid, extractor: "read_text", options: {} });
  assert.equal(after.hit, false, "no entry was created by the uncacheable call");
  assert.equal(after.stored, true, "the valid call caches normally");
  assert.equal(h.extractCalls.length, 2);
});

test("D: same URL with a new loader misses with identity_changed", async () => {
  const h = harness();
  const first = await h.cache.readThrough(request(h.provider));
  assert.equal(first.hit, false, "positive control: miss");
  assert.equal(first.stored, true, "positive control: cached under loader-1");
  assert.equal(h.cache.stats().entries, 1);

  h.provider.current(baseEnvelope({ loaderKey: "loader-2" }));
  const next = h.provider.mint();
  const second = await h.cache.readThrough({ proof: next, extractor: "read_text", options: {} });
  assert.equal(second.hit, false);
  assert.equal(second.reason, "identity_changed");
  assert.equal(h.cache.stats().missesByReason.identity_changed, 1);
});

test("D2: session change is also identity_changed", async () => {
  const h = harness();
  assert.equal((await h.cache.readThrough(request(h.provider))).stored, true, "positive control");
  h.provider.current(baseEnvelope({ sessionKey: "session-2" }));
  const second = await h.cache.readThrough({ proof: h.provider.mint(), extractor: "read_text", options: {} });
  assert.equal(second.reason, "identity_changed");
});

test("E: a child aggregate change misses with subtree_changed", async () => {
  const h = harness();
  assert.equal((await h.cache.readThrough(request(h.provider))).stored, true, "positive control");
  h.provider.current(baseEnvelope({ subtreeGen: 2 }));
  const second = await h.cache.readThrough({ proof: h.provider.mint(), extractor: "read_text", options: {} });
  assert.equal(second.hit, false);
  assert.equal(second.reason, "subtree_changed");
});

test("F: a soft URL change misses with url_changed", async () => {
  const h = harness();
  assert.equal((await h.cache.readThrough(request(h.provider))).stored, true, "positive control");
  h.provider.current(baseEnvelope({ urlKey: "https://example.test/page#frag" }));
  const second = await h.cache.readThrough({ proof: h.provider.mint(), extractor: "read_text", options: {} });
  assert.equal(second.reason, "url_changed");
});

test("G: attach, document and DOM generations each have their own label", async () => {
  const h = harness();
  assert.equal((await h.cache.readThrough(request(h.provider))).stored, true, "positive control");

  h.provider.current(baseEnvelope({ attachGen: 2 }));
  const attach = await h.cache.readThrough({ proof: h.provider.mint(), extractor: "read_text", options: {} });
  assert.equal(attach.reason, "attach_changed");

  h.provider.current(baseEnvelope({ attachGen: 2, docGen: 2 }));
  const doc = await h.cache.readThrough({ proof: h.provider.mint(), extractor: "read_text", options: {} });
  assert.equal(doc.reason, "document_changed");

  h.provider.current(baseEnvelope({ attachGen: 2, docGen: 2, domGen: 2 }));
  const dom = await h.cache.readThrough({ proof: h.provider.mint(), extractor: "read_text", options: {} });
  assert.equal(dom.reason, "dom_changed", "document and DOM generations are distinct labels");

  assert.deepEqual(Object.keys(h.cache.stats().missesByReason).sort(), [
    "absent",
    "attach_changed",
    "document_changed",
    "dom_changed",
    "expired",
    "identity_changed",
    "proof_unavailable",
    "quota",
    "subtree_changed",
    "url_changed",
  ]);
});

test("H: a different extractor never cross-hits", async () => {
  const h = harness();
  const text = await h.cache.readThrough(request(h.provider, { extractor: "read_text" }));
  assert.equal(text.stored, true, "positive control");
  const found = await h.cache.readThrough(request(h.provider, { extractor: "find" }));
  assert.equal(found.hit, false, "find must not reuse read_text text");
  assert.equal(found.reason, "absent");
  assert.equal(h.extractCalls.length, 2);
});

test("I: a changed option value misses while equal options hit", async () => {
  const h = harness();
  assert.equal((await h.cache.readThrough(request(h.provider, { options: { q: "one" } }))).stored, true, "control");
  const same = await h.cache.readThrough(request(h.provider, { options: { q: "one" } }));
  assert.equal(same.hit, true, "positive control: equal options hit");
  const changed = await h.cache.readThrough(request(h.provider, { options: { q: "two" } }));
  assert.equal(changed.hit, false);
  assert.equal(changed.reason, "absent");
});

test("J: plain-object option shape is strict", async () => {
  const h = harness();
  assert.equal((await h.cache.readThrough(request(h.provider, { options: { a: 1 } }))).stored, true, "control");

  const rejects = [
    { a: undefined },
    { a: () => 1 },
    { a: Symbol("s") },
    { a: [1, , 3] },
    { a: new Date(0) },
    { a: new Map() },
    Object.defineProperty({}, "hidden", { value: 1, enumerable: false }),
  ];
  for (const options of rejects) {
    const out = await h.cache.readThrough({ proof: h.provider.mint(), extractor: "read_text", options });
    assert.equal(out.ok, false, `must reject ${String(Object.keys(options))}`);
    assert.equal(out.error.code, BAD);
  }
  const before = h.extractCalls.length;
  const accessor = {};
  Object.defineProperty(accessor, "a", { enumerable: true, get() { return 1; } });
  const out = await h.cache.readThrough({ proof: h.provider.mint(), extractor: "read_text", options: accessor });
  assert.equal(out.error.code, BAD);
  assert.equal(h.extractCalls.length, before, "no callback runs for an invalid request");
});

test("J2: a legal non-enumerable array index inside options is accepted", async () => {
  const h = harness();
  const row = [1];
  Object.defineProperty(row, "1", { value: 2, enumerable: false, configurable: true, writable: true });
  const out = await h.cache.readThrough({
    proof: h.provider.mint(),
    extractor: "read_text",
    options: { rows: row },
  });
  assert.equal(out.ok, true, "dense array with a hidden index is legal");
  assert.equal(out.stored, true);
});

test("J3: array holes and own extra keys are rejected", async () => {
  const h = harness();
  const withExtra = [1, 2];
  withExtra.extra = true;
  const sparse = [1];
  sparse[2] = 3;
  const negative = [1];
  Object.defineProperty(negative, "-1", { value: 0, enumerable: true, configurable: true });
  const fractional = [1];
  Object.defineProperty(fractional, "1.5", { value: 0, enumerable: true, configurable: true });
  for (const value of [withExtra, sparse, negative, fractional]) {
    const out = await h.cache.readThrough({
      proof: h.provider.mint(),
      extractor: "read_text",
      options: { rows: value },
    });
    assert.equal(out.error.code, BAD);
  }
});

test("J5: a proxy that throws while reading is a static BAD_ARGS with no callback", async () => {
  const h = harness();
  const hostile = new Proxy(
    {},
    {
      ownKeys() {
        throw new Error("hostile ownKeys");
      },
    },
  );
  const out = await h.cache.readThrough({ proof: h.provider.mint(), extractor: "read_text", options: hostile });
  assert.equal(out.ok, false);
  assert.equal(out.error.code, BAD);
  assert.equal(h.extractCalls.length, 0);
  assert.equal(JSON.stringify(out).includes("hostile"), false, "the proxy message is never reflected");
});

test("J6: a null-prototype options object is accepted", async () => {
  const h = harness();
  const options = Object.create(null);
  options.selector = "#np";
  const out = await h.cache.readThrough({ proof: h.provider.mint(), extractor: "read_text", options });
  assert.equal(out.ok, true);
  assert.equal(out.stored, true);
});

test("J7: a self-referencing options value is rejected as a cycle", async () => {
  const h = harness();
  const options = { a: {} };
  options.a.self = options.a;
  const out = await h.cache.readThrough({ proof: h.provider.mint(), extractor: "read_text", options });
  assert.equal(out.error.code, BAD);
  assert.equal(h.extractCalls.length, 0);
});

test("J8: non-finite and unsafe numbers are rejected", async () => {
  const h = harness();
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, 2 ** 60]) {
    const out = await h.cache.readThrough({
      proof: h.provider.mint(),
      extractor: "read_text",
      options: { n: value },
    });
    assert.equal(out.error.code, BAD, `must reject number ${value}`);
  }
});

test("J4: option depth and byte budget are enforced", async () => {
  const h = harness();
  const deep = { a: { b: { c: { d: { e: 1 } } } } };
  const deepOut = await h.cache.readThrough({ proof: h.provider.mint(), extractor: "read_text", options: deep });
  assert.equal(deepOut.error.code, BAD, "depth 5 exceeds the bound");

  const wide = { blob: "x".repeat(9000) };
  const wideOut = await h.cache.readThrough({ proof: h.provider.mint(), extractor: "read_text", options: wide });
  assert.equal(wideOut.error.code, BAD, "canonical JSON over 8192 bytes");
});

test("K: validation runs before any callback", async () => {
  const h = harness();
  const out = await h.cache.readThrough({ proof: "pf.none", extractor: "evaluate", options: {} });
  assert.equal(out.ok, false);
  assert.equal(out.error.code, BAD);
  assert.equal(h.provider.state.calls, 0, "no verify for an invalid extractor");
  assert.equal(h.extractCalls.length, 0, "no extract for an invalid extractor");
});

test("K2: request shape is exact", async () => {
  const h = harness();
  const cases = [
    null,
    [],
    {},
    { proof: "p", extractor: "read_text" },
    { proof: "p", extractor: "read_text", options: {}, extra: 1 },
    { proof: 1, extractor: "read_text", options: {} },
    { proof: "p".repeat(8193), extractor: "read_text", options: {} },
    { proof: "", extractor: "read_text", options: {} },
  ];
  for (const value of cases) {
    const out = await h.cache.readThrough(value);
    assert.equal(out.ok, false);
    assert.equal(out.error.code, BAD);
  }
  const symbolKey = { proof: "p", extractor: "read_text", options: {} };
  symbolKey[Symbol("x")] = 1;
  assert.equal((await h.cache.readThrough(symbolKey)).error.code, BAD);
  assert.equal(h.provider.state.calls, 0);
  assert.equal(h.extractCalls.length, 0);
});

test("M: an envelope advanced mid-flight fails the final current-state check", async () => {
  const h = harness();
  h.provider.state.holdAt = 2;
  h.provider.state.reached = () => {
    h.provider.state.reached = null;
    h.provider.current(baseEnvelope({ loaderKey: "loader-moved" }));
    h.provider.state.release();
  };
  const out = await h.cache.readThrough(request(h.provider));
  assert.equal(out.ok, false);
  assert.equal(out.error.code, UNAVAILABLE, "final verify must compare the current envelope");
  assert.equal(out.text, undefined);
  assert.equal(h.cache.stats().entries, 0, "no insert after a stale final verify");
});

test("O: exp absent, null, and equality behave exactly as specified", async () => {
  const withoutExp = harness();
  const plain = await withoutExp.cache.readThrough(request(withoutExp.provider));
  assert.equal(plain.stored, true, "positive control: absence of exp is legal");
  assert.equal(withoutExp.cache.stats().entries, 1);

  const withNull = harness();
  withNull.provider.current({ ...baseEnvelope(), exp: null });
  const nullOut = await withNull.cache.readThrough({ proof: withNull.provider.mint(), extractor: "read_text", options: {} });
  assert.equal(nullOut.ok, false, "explicit null exp is malformed");
  assert.equal(nullOut.error.code, UNAVAILABLE);

  const equality = harness({ clock: () => 500 });
  equality.provider.current({ ...baseEnvelope(), exp: 500 });
  const equalityOut = await equality.cache.readThrough({
    proof: equality.provider.mint(),
    extractor: "read_text",
    options: {},
  });
  assert.equal(equalityOut.hit, false, "expired proof degrades to an uncacheable miss");
  assert.equal(equalityOut.reason, "proof_unavailable");
  assert.equal(equalityOut.fresh, false);
});

test("P: a missing extractor version never caches", async () => {
  const h = harness({ extractorVersions: {} });
  const out = await h.cache.readThrough(request(h.provider));
  assert.equal(out.ok, true);
  assert.equal(out.hit, false);
  assert.equal(out.reason, "absent");
  assert.equal(out.stored, false);
  assert.equal(out.fresh, false);
  assert.equal(h.extractCalls.length, 1, "missing version still extracts under bound scope");
  assert.equal(h.cache.stats().entries, 0);
  const again = await h.cache.readThrough(request(h.provider));
  assert.equal(again.hit, false, "nothing was ever cached without a version");
  assert.equal(again.stored, false);
});

test("P2: no invented version default exists", async () => {
  const provider = createProvider();
  const owner = createObservationService({ authorize: () => ({ allowed: true }) });
  const cache = createExtractionCache({
    owner,
    eligibility: provider,
    extract: async () => ({ text: "t" }),
  });
  const out = await cache.readThrough({ proof: provider.mint(), extractor: "read_text", options: {} });
  assert.equal(out.ok, true);
  assert.equal(out.stored, false, "an absent version map must not default to 1");
  assert.equal(out.reason, "absent");
  assert.equal(out.fresh, false);
  assert.equal(out.hit, false);
  assert.equal(cache.stats().entries, 0);
});

test("P3: version rollback cannot resurrect old state", async () => {
  const v1a = harness({ extractorVersions: { read_text: 1 } });
  assert.equal((await v1a.cache.readThrough(request(v1a.provider))).stored, true, "positive control: v1 caches");

  const v2 = harness({ extractorVersions: { read_text: 2 } });
  assert.equal((await v2.cache.readThrough(request(v2.provider))).stored, true, "positive control: v2 caches");

  const v1b = harness({ extractorVersions: { read_text: 1 } });
  const out = await v1b.cache.readThrough(request(v1b.provider));
  assert.equal(out.hit, false, "a fresh instance at v1 cannot read another instance's entry");
  assert.equal(v1b.cache.stats().entries, 1);
  assert.equal(v2.cache.stats().entries, 1, "the v2 instance is untouched");
});

test("Q: extract receives only the frozen snapshot and the signal", async () => {
  const seen = [];
  const h = harness({
    extract: async (snapshot, context) => {
      seen.push({ snapshot, context });
      return { text: "bound" };
    },
  });
  const out = await h.cache.readThrough(request(h.provider, { options: { selector: "#x" } }));
  assert.equal(out.stored, true);
  assert.equal(seen.length, 1);
  assert.deepEqual(Object.keys(seen[0].snapshot), ["extractor", "options"]);
  assert.equal(seen[0].snapshot.extractor, "read_text");
  assert.deepEqual({ ...seen[0].snapshot.options }, { selector: "#x" });
  assert.equal(Object.isFrozen(seen[0].snapshot), true);
  assert.equal(Object.isFrozen(seen[0].snapshot.options), true);
  const serialized = JSON.stringify(seen[0].snapshot);
  assert.equal(serialized.includes("pf."), false, "the proof never reaches extract");
  assert.equal("envelope" in seen[0].snapshot, false);
  assert.equal("tabKey" in seen[0].snapshot, false);
  assert.equal(typeof seen[0].context.signal, "object");
});

test("R: raw options mutation cannot reach the in-flight frozen snapshot", async () => {
  const options = { selector: "#before" };
  let observedDuringCall = null;
  let observedAfterMutation = null;
  const h = harness({
    extract: async (snapshot) => {
      observedDuringCall = snapshot.options.selector;
      options.selector = "#mutated-mid-flight";
      await Promise.resolve();
      observedAfterMutation = snapshot.options.selector;
      return { text: `text:${snapshot.options.selector}` };
    },
  });

  const first = await h.cache.readThrough({ proof: h.provider.mint(), extractor: "read_text", options });
  assert.equal(observedDuringCall, "#before", "positive control: the snapshot carried the validated value");
  assert.equal(
    observedAfterMutation,
    "#before",
    "mutating the raw object mid-flight cannot change the frozen snapshot",
  );
  assert.equal(first.text, "text:#before", "the extraction used the validated snapshot, not the live object");
  assert.equal(Object.isFrozen(h.extractCalls[0].snapshot), true, "the snapshot handed to extract is frozen");
  assert.equal(Object.isFrozen(h.extractCalls[0].snapshot.options), true);

  const second = await h.cache.readThrough({ proof: h.provider.mint(), extractor: "read_text", options });
  assert.equal(second.text, "text:#mutated-mid-flight", "a later request is validated on its own current values");
  assert.equal(second.hit, false, "different canonical options are a different key, so no cross-hit");
});

test("S: LRU follows operation order at a fixed clock", async () => {
  const h = harness({ clock: () => 1000, limits: { maxEntries: 2 } });
  const a = await h.cache.readThrough(request(h.provider, { options: { k: "a" } }));
  const b = await h.cache.readThrough(request(h.provider, { options: { k: "b" } }));
  assert.equal(a.stored, true);
  assert.equal(b.stored, true, "positive control: two entries fit");

  const hitA = await h.cache.readThrough(request(h.provider, { options: { k: "a" } }));
  assert.equal(hitA.hit, true, "positive control: a is live before eviction");

  const c = await h.cache.readThrough(request(h.provider, { options: { k: "c" } }));
  assert.equal(c.stored, true, "third insert evicts one entry");
  assert.equal(h.cache.stats().entries, 2);
  assert.equal(h.cache.stats().evicted, 1);

  const afterA = await h.cache.readThrough(request(h.provider, { options: { k: "a" } }));
  assert.equal(afterA.hit, true, "the touched entry survived: LRU is operation order, not timestamps");

  const afterB = await h.cache.readThrough(request(h.provider, { options: { k: "b" } }));
  assert.equal(afterB.hit, false, "the untouched entry was the victim");
});

test("T: raw and retained text caps, and the cache entry cap", async () => {
  const small = harness({ limits: { maxEntryBytes: 200 } });
  const just = await small.cache.readThrough(request(small.provider));
  assert.equal(just.stored, true, "positive control: a small entry is admitted");

  const overCap = harness({
    extract: async () => ({ text: "y".repeat(600) }),
    limits: { maxEntryBytes: 200 },
  });
  const quota = await overCap.cache.readThrough(request(overCap.provider));
  assert.equal(quota.ok, true);
  assert.equal(quota.stored, false);
  assert.equal(quota.reason, "quota", "retained text over the entry cap is a quota skip, not an error");
  assert.equal(quota.fresh, true, "the extraction is still fresh and bounded");
  assert.equal(typeof quota.text, "string");
  assert.equal(quota.text.length, 600, "the whole bounded text is returned, not truncated");
  assert.equal(overCap.cache.stats().entries, 0);

  const rawCap = harness({
    extract: async () => ({ text: "x".repeat(262145) }),
  });
  const rawOut = await rawCap.cache.readThrough(request(rawCap.provider));
  assert.equal(rawOut.ok, false, "raw text over 262144 bytes is a static failure");
  assert.equal(rawOut.error.code, UNAVAILABLE);
  assert.equal(rawOut.text, undefined);
  assert.equal(rawCap.cache.stats().extractInvalid, 1);

  const retainedCap = harness({
    extract: async () => ({ text: "x".repeat(262144) }),
    limits: { maxEntryBytes: 262144 },
  });
  const retainedOut = await retainedCap.cache.readThrough(request(retainedCap.provider));
  assert.equal(retainedOut.ok, true, "exactly at the raw cap is allowed");
  assert.equal(retainedOut.text.length, 262144, "no truncation and no partial drop");
  assert.equal(
    retainedOut.stored,
    true,
    "at maxEntryBytes == the hard raw cap the entry cap can never reject, so it is admitted",
  );

  const belowCap = harness({
    extract: async () => ({ text: "x".repeat(262144) }),
    limits: { maxEntryBytes: 262143 },
  });
  const belowOut = await belowCap.cache.readThrough(request(belowCap.provider));
  assert.equal(belowOut.ok, true);
  assert.equal(belowOut.stored, false, "one byte under the retained text rejects the entry");
  assert.equal(belowOut.reason, "quota", "entry cap applies to retained text, not to entry JSON");
  assert.equal(belowOut.text.length, 262144, "the caller still receives the full bounded text");
});

test("U3: a lone surrogate in the extract result is rejected", async () => {
  const h = harness({ extract: async () => ({ text: "bad\uD800text" }) });
  const out = await h.cache.readThrough(request(h.provider));
  assert.equal(out.ok, false);
  assert.equal(out.error.code, UNAVAILABLE);
  assert.equal(h.cache.stats().extractInvalid, 1);
  assert.equal(h.cache.stats().entries, 0);
});

test("V: accounting covers entries plus family metadata", async () => {
  const h = harness({ clock: () => 1000, limits: { maxEntries: 1 } });
  const first = await h.cache.readThrough(request(h.provider, { options: { k: "a" } }));
  assert.equal(first.stored, true, "positive control");
  const one = h.cache.stats();
  assert.equal(one.entries, 1);
  assert.equal(one.families, 1);
  assert.equal(one.bytes > 0, true);
  assert.equal(one.bytes >= Buffer.byteLength(first.text, "utf8"), true, "entry bytes include the retained text");

  const second = await h.cache.readThrough(request(h.provider, { options: { k: "b" } }));
  assert.equal(second.stored, true);
  const two = h.cache.stats();
  assert.equal(two.entries, 1, "maxEntries is enforced");
  assert.equal(two.families, 2, "family metadata is retained and bounded separately");
  assert.equal(two.bytes > one.bytes, true, "the extra family is accounted, not hidden");
});

test("W: stats are bounded, frozen and leak nothing", async () => {
  const h = harness();
  const text = "TOP-SECRET-BODY-MARKER";
  const h2 = harness({ extract: async () => ({ text }) });
  const proof = h2.provider.mint();
  await h2.cache.readThrough({ proof, extractor: "read_text", options: { q: "LEAK-MARKER" } });

  const stats = h2.cache.stats();
  assert.equal(Object.isFrozen(stats), true);
  assert.equal(Object.isFrozen(stats.missesByReason), true);
  assert.equal(Object.isFrozen(stats.limits), true);
  const keys = Object.keys(stats).sort();
  assert.deepEqual(keys, [
    "authDenied",
    "bytes",
    "closed",
    "entries",
    "evicted",
    "extractFailed",
    "extractInvalid",
    "families",
    "flightsActive",
    "flightsRejected",
    "hits",
    "limits",
    "misses",
    "missesByReason",
    "providerMalformed",
    "providerUnavailable",
    "staleAfterAwait",
    "storeSkipped",
    "stored",
    "timeouts",
  ].sort());

  for (const name of keys) {
    const value = stats[name];
    if (typeof value === "number") {
      assert.equal(Number.isSafeInteger(value), true, `${name} must be a safe integer`);
      assert.equal(value >= 0, true);
    }
  }

  const serialized = JSON.stringify(stats);
  assert.equal(serialized.includes(text), false, "no retained text in stats");
  assert.equal(serialized.includes(proof), false, "no proof token in stats");
  assert.equal(serialized.includes("LEAK-MARKER"), false, "no option value in stats");
  assert.equal(serialized.includes("example.test"), false, "no URL in stats");

  for (let i = 0; i < 50; i += 1) {
    h.cache.readThrough({
      proof: h.provider.mint(baseEnvelope({ urlKey: `https://example.test/p${i}` })),
      extractor: "read_text",
      options: {},
    });
  }
  const fixed = h.cache.stats();
  assert.deepEqual(Object.keys(fixed).sort(), keys, "the stats shape does not grow with distinct URLs");
  assert.equal(Object.keys(fixed.missesByReason).length, 10);
});

test("X: constructor is strict about its dependencies", () => {
  const owner = createObservationService({ authorize: () => ({ allowed: true }) });
  const provider = createProvider();
  const extract = async () => ({ text: "t" });

  assert.throws(() => createExtractionCache({}), (error) => error.code === BAD);
  assert.throws(() => createExtractionCache({ owner, eligibility: provider }), (error) => error.code === BAD);
  assert.throws(() => createExtractionCache({ owner, extract }), (error) => error.code === BAD);
  assert.throws(
    () => createExtractionCache({ owner, eligibility: {}, extract }),
    (error) => error.code === BAD,
  );
  assert.throws(
    () => createExtractionCache({ owner, eligibility: provider, extract: "nope" }),
    (error) => error.code === BAD,
  );
  assert.throws(
    () => createExtractionCache({ owner, eligibility: provider, extract, limits: { maxEntries: 0 } }),
    (error) => error.code === BAD,
  );
  assert.throws(
    () => createExtractionCache({ owner, eligibility: provider, extract, limits: { ttlMs: 900001 } }),
    (error) => error.code === BAD,
  );
  assert.throws(
    () => createExtractionCache({ owner, eligibility: provider, extract, limits: { deadlineMs: 99 } }),
    (error) => error.code === BAD,
  );
  assert.throws(
    () => createExtractionCache({ owner, eligibility: provider, extract, extractorVersions: { bogus: 1 } }),
    (error) => error.code === BAD,
  );
  assert.throws(
    () => createExtractionCache({ owner, eligibility: provider, extract, extractorVersions: { read_text: 0 } }),
    (error) => error.code === BAD,
  );
});

test("X2: a defective clock is a source failure, not caller bad args", async () => {
  for (const value of [Number.NaN, -1, 1.5, Number.POSITIVE_INFINITY]) {
    const h = harness({ clock: () => value });
    const out = await h.cache.readThrough(request(h.provider));
    assert.equal(out.ok, false);
    assert.equal(out.error.code, UNAVAILABLE, `clock ${value} must be static UNAVAILABLE`);
  }
  const throwing = harness({
    clock: () => {
      throw new Error("clock boom");
    },
  });
  const out = await throwing.cache.readThrough(request(throwing.provider));
  assert.equal(out.error.code, UNAVAILABLE);
});

test("X3: a malformed provider result is a static source failure", async () => {
  const provider = createProvider();
  provider.state.mode = "malformed";
  const h = harness({ provider });
  const out = await h.cache.readThrough({ proof: "pf.x", extractor: "read_text", options: {} });
  assert.equal(out.ok, false);
  assert.equal(out.error.code, UNAVAILABLE, "provider shape is not the caller's fault");
  assert.equal(h.cache.stats().providerMalformed, 1);

  const throwing = createProvider();
  throwing.state.mode = "throw";
  const h2 = harness({ provider: throwing });
  const thrown = await h2.cache.readThrough({ proof: "pf.y", extractor: "read_text", options: {} });
  assert.equal(thrown.error.code, UNAVAILABLE);
  assert.equal(JSON.stringify(thrown).includes("SECRET-TOKEN"), false, "provider messages are never reflected");
});

test("X4: extractor failures are static and counted", async () => {
  const h = harness({
    extract: async () => {
      throw new Error("extract boom: sk-live-SECRETSECRET");
    },
  });
  const out = await h.cache.readThrough(request(h.provider));
  assert.equal(out.ok, false);
  assert.equal(out.error.code, UNAVAILABLE);
  assert.equal(h.cache.stats().extractFailed, 1);
  assert.equal(JSON.stringify(out).includes("SECRET"), false);
  assert.equal(JSON.stringify(out).includes("sk-live"), false);
});

test("X5: an invalid extract result shape is rejected", async () => {
  const cases = [null, "text", { text: 1 }, { text: "ok", extra: 1 }, {}];
  for (const value of cases) {
    const h = harness({ extract: async () => value });
    const out = await h.cache.readThrough(request(h.provider));
    assert.equal(out.ok, false, `must reject ${JSON.stringify(value)}`);
    assert.equal(out.error.code, UNAVAILABLE);
    assert.equal(h.cache.stats().entries, 0);
  }
});
