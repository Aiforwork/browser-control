import test from "node:test";
import assert from "node:assert/strict";

import { createExtractionCache } from "../src/extraction-cache.mjs";
import { createObservationService } from "../src/obs-owner.mjs";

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

function createSealedProvider({ envelope = baseEnvelope() } = {}) {
  const state = {
    current: { ...envelope },
    sealed: new Set(),
    calls: 0,
    gates: [],
    onCall: null,
  };

  const provider = {
    state,
    mint(target = state.current) {
      const token = `pf.${state.sealed.size + 1}.${Math.random().toString(36).slice(2, 8)}`;
      state.sealed.add(token);
      state.tokens = state.tokens ?? new Map();
      state.tokens.set(token, { ...target });
      return token;
    },
    verify(proof, context) {
      state.calls += 1;
      assert.ok(context && typeof context.signal === "object", "verify receives a signal");
      if (state.onCall) {
        const gated = state.onCall(proof, state.calls, context);
        if (gated) return gated;
      }
      const bound = state.tokens ? state.tokens.get(proof) : null;
      if (!bound) return Promise.resolve({ ok: false });
      if (JSON.stringify(bound) !== JSON.stringify(state.current)) return Promise.resolve({ ok: false });
      return Promise.resolve({ ok: true, envelope: { ...state.current } });
    },
  };
  return provider;
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function build({ provider = createSealedProvider(), extract, limits, authorize, clock } = {}) {
  const owner = createObservationService({ authorize: authorize ?? (() => ({ allowed: true })) });
  const calls = [];
  const base = extract ?? (async () => ({ text: "lifecycle text" }));
  const cache = createExtractionCache({
    owner,
    eligibility: provider,
    extract: async (snapshot, context) => {
      calls.push({ snapshot, context });
      return base(snapshot, context);
    },
    extractorVersions: { read_text: 1 },
    clock,
    limits,
  });
  return { owner, provider, cache, calls };
}

function req(provider, options = {}) {
  return { proof: provider.mint(), extractor: "read_text", options };
}

test("L1: auth withdrawal during the final verify returns no text and stores nothing", async () => {
  let allowed = true;
  const provider = createSealedProvider();
  const h = build({ provider, authorize: () => ({ allowed }) });

  const first = await h.cache.readThrough(req(provider));
  assert.equal(first.stored, true, "positive control: the cache works while authorized");
  assert.equal(h.cache.stats().entries, 1);

  provider.state.onCall = (token, calls) => {
    if (calls === 3) {
      allowed = false;
    }
    return null;
  };

  const out = await h.cache.readThrough(req(provider, { k: "second" }));
  assert.equal(out.ok, false);
  assert.equal(out.error.code, UNAVAILABLE);
  assert.equal(out.text, undefined, "no text may cross an auth fence");
  assert.equal(h.cache.stats().entries, 1, "the earlier entry is untouched and nothing new was inserted");
  assert.equal(h.cache.stats().authDenied > 0, true);
});

test("L2: revoke while the final verify is pending cannot repopulate the cache", async () => {
  const provider = createSealedProvider();
  const gate = deferred();
  const h = build({ provider });

  provider.state.onCall = (token, calls) => {
    if (calls === 2) return gate.promise;
    return null;
  };

  const pending = h.cache.readThrough(req(provider));
  await new Promise((resolve) => setTimeout(resolve, 10));
  h.cache.revoke();
  gate.resolve({ ok: true, envelope: { ...provider.state.current } });

  const out = await pending;
  assert.equal(out.ok, false);
  assert.equal(out.error.code, UNAVAILABLE, "a revoked flight must not return text");
  assert.equal(out.text, undefined);
  assert.equal(h.cache.stats().entries, 0, "the revoked flight did not repopulate");
  assert.equal(h.cache.stats().flightsActive, 0, "the flight is released when the chain settles");
});

test("L3: close while the final verify is pending denies text and later calls", async () => {
  const provider = createSealedProvider();
  const gate = deferred();
  const h = build({ provider });

  provider.state.onCall = (token, calls) => (calls === 2 ? gate.promise : null);

  const pending = h.cache.readThrough(req(provider));
  await new Promise((resolve) => setTimeout(resolve, 10));
  h.cache.close();
  gate.resolve({ ok: true, envelope: { ...provider.state.current } });

  const out = await pending;
  assert.equal(out.ok, false);
  assert.equal(out.error.code, UNAVAILABLE);
  assert.equal(out.text, undefined);
  assert.equal(h.cache.stats().closed, true);
  assert.equal(h.cache.stats().entries, 0);

  const after = await h.cache.readThrough(req(provider));
  assert.equal(after.ok, false);
  assert.equal(after.error.code, UNAVAILABLE);
  assert.equal(after.text, undefined, "close never returns data");
});

test("L4: a deadline during the final verify yields a timeout with no insert", async () => {
  const provider = createSealedProvider();
  const h = build({ provider, limits: { deadlineMs: 100 } });

  provider.state.onCall = (token, calls) => (calls === 2 ? new Promise(() => {}) : null);

  const out = await h.cache.readThrough(req(provider));
  assert.equal(out.ok, false);
  assert.equal(out.error.code, UNAVAILABLE);
  assert.equal(out.text, undefined);
  assert.equal(h.cache.stats().timeouts, 1);
  assert.equal(h.cache.stats().entries, 0);
});

test("U: a permanently hung extract holds its slot and later calls are refused", async () => {
  const provider = createSealedProvider();
  const hang = new Promise(() => {});
  const h = build({
    provider,
    limits: { deadlineMs: 100, maxPendingFlights: 1 },
    extract: async () => hang,
  });

  const first = await h.cache.readThrough(req(provider, { a: 1 }));
  assert.equal(first.ok, false, "the first call times out");
  assert.equal(first.error.code, UNAVAILABLE);
  assert.equal(h.cache.stats().timeouts, 1);
  assert.equal(h.cache.stats().flightsActive, 1, "a timed-out flight still occupies its slot");

  const second = await h.cache.readThrough(req(provider, { b: 2 }));
  assert.equal(second.ok, false);
  assert.equal(second.error.code, UNAVAILABLE);
  assert.equal(h.cache.stats().flightsRejected, 1, "no queue: the call is refused outright");
  assert.equal(h.cache.stats().flightsActive, 1, "the hung flight is still counted");
});

test("U2: a settled flight releases its slot and clears its timer", async () => {
  const provider = createSealedProvider();
  const h = build({ provider, limits: { maxPendingFlights: 1 } });

  const first = await h.cache.readThrough(req(provider, { a: 1 }));
  assert.equal(first.ok, true, "positive control: a normal call succeeds");
  assert.equal(h.cache.stats().flightsActive, 0, "a settled flight releases its slot immediately");

  const second = await h.cache.readThrough(req(provider, { b: 2 }));
  assert.equal(second.ok, true, "the slot was reusable, so no timer or slot leaked");

  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(h.cache.stats().flightsActive, 0, "no stray flight survives terminal settlement");
  assert.equal(h.cache.stats().timeouts, 0, "a cleared timer never fires");
});

test("N1: a hung flight that later settles cannot insert or return late success", async () => {
  const provider = createSealedProvider();
  const gate = deferred();
  const h = build({
    provider,
    limits: { deadlineMs: 100, maxPendingFlights: 2 },
    extract: async () => gate.promise,
  });

  const pending = h.cache.readThrough(req(provider, { a: 1 }));
  const timedOut = await pending;
  assert.equal(timedOut.ok, false, "the client deadline settled the call");
  assert.equal(timedOut.error.code, UNAVAILABLE);

  gate.resolve({ text: "late text" });
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.equal(h.cache.stats().entries, 0, "a late completion never inserts");
  assert.equal(h.cache.stats().flightsActive, 0, "the late chain released its slot on settle");

  const next = await h.cache.readThrough(req(provider, { a: 1 }));
  assert.equal(next.ok, true, "the instance is still usable");
  assert.equal(next.hit, false, "and no late entry was visible");
});

test("M2: a superseded envelope fails even when the proof stays authentic", async () => {
  const provider = createSealedProvider();
  const gate = deferred();
  const h = build({ provider });

  provider.state.onCall = (token, calls) => (calls === 2 ? gate.promise : null);

  const pending = h.cache.readThrough(req(provider));
  await new Promise((resolve) => setTimeout(resolve, 10));
  provider.state.current = baseEnvelope({ docGen: 9, domGen: 9 });
  gate.resolve({ ok: true, envelope: { ...provider.state.current } });

  const out = await pending;
  assert.equal(out.ok, false);
  assert.equal(out.error.code, UNAVAILABLE, "a changed current envelope invalidates the flight");
  assert.equal(out.text, undefined);
  assert.equal(h.cache.stats().entries, 0);
});

test("M3: a superseded envelope never overwrites an earlier capture", async () => {
  const provider = createSealedProvider();
  const h = build({ provider });

  const first = await h.cache.readThrough(req(provider, { k: "one" }));
  assert.equal(first.stored, true, "positive control");
  const before = h.cache.stats().entries;
  const bytesBefore = h.cache.stats().bytes;

  const gate = deferred();
  provider.state.onCall = (token, calls) => (calls === 3 ? gate.promise : null);
  const pending = h.cache.readThrough(req(provider, { k: "two" }));
  await new Promise((resolve) => setTimeout(resolve, 10));
  provider.state.current = baseEnvelope({ loaderKey: "loader-moved" });
  gate.resolve({ ok: true, envelope: { ...provider.state.current } });

  const out = await pending;
  assert.equal(out.ok, false);
  assert.equal(h.cache.stats().entries, before, "the existing entry is preserved");
  assert.equal(h.cache.stats().bytes, bytesBefore, "and accounting is unchanged");
});

test("D1: a timed-out flight never mutates reason counters into false success", async () => {
  const provider = createSealedProvider();
  const h = build({
    provider,
    limits: { deadlineMs: 100 },
    extract: async () => new Promise(() => {}),
  });

  const out = await h.cache.readThrough(req(provider));
  assert.equal(out.ok, false);
  const stats = h.cache.stats();
  assert.equal(stats.hits, 0);
  assert.equal(stats.stored, 0);
  assert.equal(stats.entries, 0);
  assert.equal(stats.timeouts, 1, "the failure is counted as a timeout, not a miss");
});

test("D2: counters saturate as safe integers", async () => {
  const provider = createSealedProvider();
  const h = build({ provider });
  for (let i = 0; i < 5; i += 1) {
    const out = await h.cache.readThrough(req(provider, { i }));
    assert.equal(out.ok, true);
  }
  const stats = h.cache.stats();
  for (const [name, value] of Object.entries(stats)) {
    if (typeof value !== "number") continue;
    assert.equal(Number.isSafeInteger(value), true, `${name} is a safe integer`);
    assert.equal(value >= 0, true, `${name} is non-negative`);
  }
  assert.equal(Number.isFinite(stats.bytes), true);
});

test("D3: a clock rollback is a bounded source failure, never a stale hit", async () => {
  let now = 5000;
  const provider = createSealedProvider();
  const h = build({ provider, clock: () => now });

  const first = await h.cache.readThrough(req(provider, { k: "rollback" }));
  assert.equal(first.stored, true, "positive control");
  const live = await h.cache.readThrough(req(provider, { k: "rollback" }));
  assert.equal(live.hit, true, "positive control: the entry is live at t=5000");

  now = 4000;
  const rolled = await h.cache.readThrough(req(provider, { k: "rollback" }));
  assert.equal(rolled.ok, true, "a backward clock still serves a safe read");
  assert.equal(rolled.hit, true, "an entry with a later exp is still valid under a smaller now");
  assert.equal(Number.isSafeInteger(h.cache.stats().bytes), true);

  now = Number.NaN;
  const broken = await h.cache.readThrough(req(provider, { k: "rollback" }));
  assert.equal(broken.ok, false);
  assert.equal(broken.error.code, UNAVAILABLE, "an invalid clock is a static source failure");
});

test("T2: entry TTL expiry at the exact boundary is a miss, not a hit", async () => {
  let now = 1000;
  const provider = createSealedProvider();
  const h = build({ provider, clock: () => now, limits: { ttlMs: 100 } });

  now = 1000;
  assert.equal(h.owner ? true : true, true);
  const t0 = await h.cache.readThrough(req(provider, { k: "ttl" }));
  assert.equal(t0.stored, true, "positive control: stored at t=1000");
  const at = await h.cache.readThrough(req(provider, { k: "ttl" }));
  assert.equal(at.hit, true, "positive control: live one call later at the same instant");

  now = 1099;
  const justBefore = await h.cache.readThrough(req(provider, { k: "ttl" }));
  assert.equal(justBefore.hit, true, "now < exp is a hit");

  now = 1100;
  const equality = await h.cache.readThrough(req(provider, { k: "ttl" }));
  assert.equal(equality.hit, false, "now >= exp is expired, strict at equality");
  assert.equal(equality.reason, "expired");
  assert.equal(h.cache.stats().missesByReason.expired, 1);
});

test("T3: the provider exp bound caps the entry expiry", async () => {
  let now = 1000;
  const provider = createSealedProvider();
  provider.state.current = { ...baseEnvelope(), exp: 1050 };
  const h = build({ provider, clock: () => now, limits: { ttlMs: 900000 } });

  const stored = await h.cache.readThrough(req(provider, { k: "bound" }));
  assert.equal(stored.stored, true, "positive control: stored under a provider exp bound");
  assert.equal(h.cache.stats().entries, 1);

  now = 1049;
  assert.equal((await h.cache.readThrough(req(provider, { k: "bound" }))).hit, true, "inside the bound");

  now = 1050;
  const bound = await h.cache.readThrough(req(provider, { k: "bound" }));
  assert.equal(bound.hit, false, "the provider exp bound ends the entry lifetime even though ttlMs is huge");
  assert.equal(
    bound.reason,
    "proof_unavailable",
    "at the exact bound the proof itself is expired, so the miss is uncacheable rather than an entry hit",
  );
  assert.equal(bound.fresh, false);
  assert.equal(h.cache.stats().missesByReason.expired, 0, "no expired-entry label was invented here");
});

test("F1: revoke clears entries and keeps the instance usable", async () => {
  const provider = createSealedProvider();
  const h = build({ provider });

  assert.equal((await h.cache.readThrough(req(provider, { k: "a" }))).stored, true, "positive control");
  const revoked = h.cache.revoke();
  assert.equal(revoked.ok, true);
  assert.equal(revoked.scope, "owner");
  assert.equal(revoked.revoked, 1);
  assert.equal(h.cache.stats().entries, 0);
  assert.equal(h.cache.stats().families, 0);
  assert.equal(h.cache.stats().bytes, 0);

  const again = await h.cache.readThrough(req(provider, { k: "a" }));
  assert.equal(again.hit, false, "revoke dropped the entry");
  assert.equal(again.stored, true, "and the instance still works");
});

test("F2: close is terminal and idempotent", async () => {
  const provider = createSealedProvider();
  const h = build({ provider });
  assert.equal((await h.cache.readThrough(req(provider))).stored, true, "positive control");

  assert.equal(h.cache.close().ok, true);
  assert.equal(h.cache.close().ok, true, "a second close is harmless");
  assert.equal(h.cache.stats().closed, true);
  assert.equal(h.cache.stats().entries, 0);
  assert.equal(h.cache.stats().bytes, 0);

  const after = await h.cache.readThrough(req(provider));
  assert.equal(after.error.code, UNAVAILABLE);
  assert.equal(after.text, undefined);
});

test("F3: revoke during a gated first verify does not admit the flight", async () => {
  const provider = createSealedProvider();
  const gate = deferred();
  const h = build({ provider });

  provider.state.onCall = (token, calls) => (calls === 1 ? gate.promise : null);
  const pending = h.cache.readThrough(req(provider));
  await new Promise((resolve) => setTimeout(resolve, 10));
  h.cache.revoke();
  gate.resolve({ ok: true, envelope: { ...provider.state.current } });

  const out = await pending;
  assert.equal(out.ok, false);
  assert.equal(out.error.code, UNAVAILABLE);
  assert.equal(h.cache.stats().entries, 0);
});

test("F4: a hit path re-checks auth before returning text", async () => {
  let allowed = true;
  const provider = createSealedProvider();
  const h = build({ provider, authorize: () => ({ allowed }) });

  assert.equal((await h.cache.readThrough(req(provider))).stored, true, "positive control: cached");
  allowed = false;
  const out = await h.cache.readThrough(req(provider));
  assert.equal(out.ok, false);
  assert.equal(out.error.code, UNAVAILABLE, "a withdrawn owner gets no cached text");
  assert.equal(out.text, undefined);
});

test("F5: an unauthorized owner causes zero callbacks", async () => {
  const provider = createSealedProvider();
  let extracts = 0;
  const h = build({
    provider,
    authorize: () => ({ allowed: false }),
    extract: async () => {
      extracts += 1;
      return { text: "never" };
    },
  });

  const out = await h.cache.readThrough(req(provider));
  assert.equal(out.ok, false);
  assert.equal(out.error.code, UNAVAILABLE);
  assert.equal(provider.state.calls, 0, "no verify before authority is established");
  assert.equal(extracts, 0, "no extract without authority");
  assert.equal(h.cache.stats().authDenied > 0, true);
});

test("F6: owner verification is per operation, not cached across calls", async () => {
  let checks = 0;
  const provider = createSealedProvider();
  const h = build({
    provider,
    authorize: () => {
      checks += 1;
      return { allowed: true };
    },
  });

  const before = checks;
  const first = await h.cache.readThrough(req(provider, { k: "per-op" }));
  assert.equal(first.stored, true, "positive control");
  const afterFirst = checks;
  assert.equal(afterFirst > before, true, "the first call consulted the authorizer");

  const second = await h.cache.readThrough(req(provider, { k: "per-op" }));
  assert.equal(second.hit, true, "positive control: cached");
  assert.equal(checks > afterFirst, true, "a hit still re-checks authority");
});

test("U4: the pending cap refuses without calling verify or extract", async () => {
  const provider = createSealedProvider();
  let extracts = 0;
  const h = build({
    provider,
    limits: { deadlineMs: 100, maxPendingFlights: 1 },
    extract: async () => {
      extracts += 1;
      return new Promise(() => {});
    },
  });

  const hung = await h.cache.readThrough(req(provider, { a: 1 }));
  assert.equal(hung.ok, false, "the first call timed out");
  assert.equal(extracts, 1);
  const verifyAtCap = provider.state.calls;

  const refused = await h.cache.readThrough(req(provider, { b: 2 }));
  assert.equal(refused.ok, false);
  assert.equal(refused.error.code, UNAVAILABLE);
  assert.equal(h.cache.stats().flightsRejected, 1);
  assert.equal(provider.state.calls, verifyAtCap, "a refused call runs no verify");
  assert.equal(extracts, 1, "a refused call runs no extract");
});

test("U5: a timeout during the first verify never reaches extraction", async () => {
  const provider = createSealedProvider();
  let extracts = 0;
  const h = build({
    provider,
    limits: { deadlineMs: 100 },
    extract: async () => {
      extracts += 1;
      return { text: "should not run" };
    },
  });
  provider.state.onCall = () => new Promise(() => {});

  const out = await h.cache.readThrough(req(provider));
  assert.equal(out.ok, false);
  assert.equal(out.error.code, UNAVAILABLE);
  assert.equal(extracts, 0, "an unsettled first verify blocks extraction");
  assert.equal(h.cache.stats().timeouts, 1);
  assert.equal(h.cache.stats().entries, 0);
});

test("F7: close zeroes accounting and never exposes retained text", async () => {
  const provider = createSealedProvider();
  const h = build({ provider });
  assert.equal((await h.cache.readThrough(req(provider))).stored, true, "positive control");
  assert.equal(h.cache.stats().bytes > 0, true);

  h.cache.close();
  const stats = h.cache.stats();
  assert.equal(stats.bytes, 0, "retained accounting is dropped on close");
  assert.equal(stats.entries, 0);
  assert.equal(stats.families, 0);
  assert.equal(stats.flightsActive, 0);
});

function microtaskWatch(predicate, action) {
  return new Promise((resolve) => {
    const tick = () => {
      let hit = false;
      try {
        hit = predicate();
      } catch {
        hit = false;
      }
      if (hit) {
        action();
        resolve(true);
        return;
      }
      queueMicrotask(tick);
    };
    queueMicrotask(tick);
  });
}

test("R1: revoke at the outer boundary cannot return text", async () => {
  const provider = createSealedProvider();
  const h = build({ provider, limits: { deadlineMs: 5000 } });

  const pending = h.cache.readThrough(req(provider, { k: "r1" }));
  const sawInsert = await microtaskWatch(() => h.cache.stats().stored >= 1, () => h.cache.revoke());
  assert.equal(sawInsert, true, "fixture: the insert really happened before revoke");
  const out = await pending;

  assert.equal(out.ok, false, "a revoked pending call must not return success");
  assert.equal(out.error.code, UNAVAILABLE);
  assert.equal(out.text, undefined, "no text may cross the outer boundary");
  assert.equal(h.cache.stats().entries, 0);
});

test("R1b: close at the outer boundary cannot return text", async () => {
  const provider = createSealedProvider();
  const h = build({ provider, limits: { deadlineMs: 5000 } });

  const pending = h.cache.readThrough(req(provider, { k: "r1b" }));
  await microtaskWatch(() => h.cache.stats().stored >= 1, () => h.cache.close());
  const out = await pending;

  assert.equal(out.ok, false);
  assert.equal(out.error.code, UNAVAILABLE);
  assert.equal(out.text, undefined);
});

test("R1c: a hit pending at the outer boundary re-checks auth", async () => {
  let allowed = true;
  const provider = createSealedProvider();
  const h = build({ provider, authorize: () => ({ allowed }), limits: { deadlineMs: 5000 } });
  assert.equal((await h.cache.readThrough(req(provider, { k: "r1c" }))).stored, true, "positive control");

  const pending = h.cache.readThrough(req(provider, { k: "r1c" }));
  await microtaskWatch(() => h.cache.stats().hits >= 1, () => {
    allowed = false;
  });
  const out = await pending;
  assert.equal(out.ok, false, "a withdrawn owner must not receive cached text");
  assert.equal(out.text, undefined);
});

test("R1d: an unknown-proof fallback is not exempt from the outer fence", async () => {
  const provider = createSealedProvider();
  const h = build({ provider, limits: { deadlineMs: 5000 } });

  const pending = h.cache.readThrough({ proof: "pf.unknown.r1d", extractor: "read_text", options: {} });
  await microtaskWatch(() => h.cache.stats().storeSkipped >= 1, () => h.cache.revoke());
  const out = await pending;

  assert.equal(out.ok, false, "an uncacheable fallback is still fenced");
  assert.equal(out.error.code, UNAVAILABLE);
  assert.equal(out.text, undefined, "revoked fallback must return no text");
});

test("R1e: a valid uncached fallback still succeeds when nothing is revoked", async () => {
  const provider = createSealedProvider();
  const h = build({ provider });
  const out = await h.cache.readThrough({ proof: "pf.unknown.r1e", extractor: "read_text", options: {} });
  assert.equal(out.ok, true, "positive control: the uncacheable fallback still returns text");
  assert.equal(out.text, "lifecycle text");
  assert.equal(out.fresh, false);
  assert.equal(out.stored, false);
});

test("R4: an evicted result fails closed instead of claiming stored:true", async () => {
  const provider = createSealedProvider();
  const h = build({
    provider,
    limits: { maxEntries: 1, deadlineMs: 5000 },
    extract: async (snapshot) => ({ text: snapshot.options.q }),
  });

  const a = h.cache.readThrough({ proof: provider.mint(), extractor: "read_text", options: { q: "A" } });
  await Promise.resolve();
  const b = h.cache.readThrough({ proof: provider.mint(), extractor: "read_text", options: { q: "B" } });
  const [outA, outB] = await Promise.all([a, b]);

  assert.equal(h.cache.stats().stored, 2, "fixture control: both insertions really happened");
  assert.equal(h.cache.stats().evicted, 1, "fixture control: capacity 1 forced one eviction");
  assert.equal(h.cache.stats().entries, 1);

  const claims = [outA, outB].filter((out) => out.ok === true && out.stored === true);
  assert.equal(claims.length, 1, "at most one result may still claim storage at this boundary");

  const rejected = [outA, outB].filter((out) => out.ok === false);
  assert.equal(rejected.length, 1, "the evicted result fails closed instead of lying");
  assert.equal(rejected[0].error.code, UNAVAILABLE);
  assert.equal(rejected[0].text, undefined, "a fail-closed outcome carries no text");

  const survivor = claims[0];
  const probe = await h.cache.readThrough({
    proof: provider.mint(),
    extractor: "read_text",
    options: { q: survivor.text },
  });
  assert.equal(probe.hit, true, "the stored:true claim is still retained");
  assert.equal(probe.text, survivor.text, "and it is the same retained text");
});

test("R4b: concurrent requests both succeed when capacity permits", async () => {
  const provider = createSealedProvider();
  const h = build({
    provider,
    limits: { maxEntries: 4, deadlineMs: 5000 },
    extract: async (snapshot) => ({ text: snapshot.options.q }),
  });

  const [outA, outB] = await Promise.all([
    h.cache.readThrough({ proof: provider.mint(), extractor: "read_text", options: { q: "A" } }),
    h.cache.readThrough({ proof: provider.mint(), extractor: "read_text", options: { q: "B" } }),
  ]);
  assert.equal(outA.ok, true, "positive control: A succeeds");
  assert.equal(outB.ok, true, "positive control: B succeeds");
  assert.equal(outA.stored, true);
  assert.equal(outB.stored, true);
  const hitA = await h.cache.readThrough({ proof: provider.mint(), extractor: "read_text", options: { q: "A" } });
  assert.equal(hitA.hit, true, "A is still retained");
  assert.equal(hitA.text, "A");
  const hitB = await h.cache.readThrough({ proof: provider.mint(), extractor: "read_text", options: { q: "B" } });
  assert.equal(hitB.hit, true, "B is still retained");
  assert.equal(hitB.text, "B");
  assert.equal(h.cache.stats().evicted, 0, "capacity 4 never evicted anything");
});

test("R2: byte pressure evicts family metadata too, so admissions recover", async () => {
  const provider = createSealedProvider();
  const h = build({
    provider,
    limits: {
      maxBytes: 900,
      maxEntries: 64,
      maxFamilies: 64,
      maxEntryBytes: 65536,
      deadlineMs: 5000,
    },
    extract: async (snapshot) => ({ text: `t${snapshot.options.n}` }),
  });

  const outcomes = [];
  for (let i = 0; i < 12; i += 1) {
    const out = await h.cache.readThrough({
      proof: provider.mint(),
      extractor: "read_text",
      options: { n: i },
    });
    assert.equal(out.ok, true, `call ${i} is a valid request, never an error`);
    outcomes.push(out);
    const stats = h.cache.stats();
    assert.equal(stats.bytes <= 900, true, `bytes stay inside the cap after call ${i}`);
  }

  const admitted = outcomes.filter((out) => out.stored === true);
  assert.equal(admitted.length > 4, true, "positive control: many admissions, not just the first few");
  assert.equal(
    outcomes.slice(-4).some((out) => out.stored === true),
    true,
    "late calls still admit: family metadata did not permanently crowd out payload",
  );
  const last = outcomes[outcomes.length - 1];
  assert.equal(last.stored, true, "the final admission really stored, so byte pressure never permanently blocks");
  assert.equal(h.cache.stats().bytes <= 900, true);
});

test("R2b: a failed admission never evicts existing valid state", async () => {
  const provider = createSealedProvider();
  const h = build({
    provider,
    limits: {
      maxBytes: 2000,
      maxEntries: 4,
      maxFamilies: 64,
      maxEntryBytes: 120,
      deadlineMs: 5000,
    },
    extract: async (snapshot) =>
      snapshot.options.tooBig === true ? { text: "z".repeat(400) } : { text: "ok" },
  });

  assert.equal((await h.cache.readThrough({ proof: provider.mint(), extractor: "read_text", options: { n: 1 } })).stored, true, "positive control");
  assert.equal((await h.cache.readThrough({ proof: provider.mint(), extractor: "read_text", options: { n: 2 } })).stored, true, "positive control");
  const before = h.cache.stats();

  const rejected = await h.cache.readThrough({
    proof: provider.mint(),
    extractor: "read_text",
    options: { n: 3, tooBig: true },
  });
  assert.equal(rejected.ok, true);
  assert.equal(rejected.stored, false);
  assert.equal(rejected.reason, "quota");

  const after = h.cache.stats();
  assert.equal(after.entries, before.entries, "no existing entry was evicted by the failed admission");
  assert.equal(after.families, before.families, "no existing family was evicted either");
  assert.equal(after.evicted, before.evicted, "the failed admission counted no eviction");

  const hit1 = await h.cache.readThrough({ proof: provider.mint(), extractor: "read_text", options: { n: 1 } });
  assert.equal(hit1.hit, true, "the earlier entry survived");
  assert.equal(hit1.text, "ok");
});

function runFamilySequence({ hitBeforeThird, probeN, envelopeAtProbe }) {
  const provider = createSealedProvider();
  const h = build({
    provider,
    limits: { maxFamilies: 2, maxEntries: 8, maxBytes: 200000, deadlineMs: 5000 },
    extract: async (snapshot) => ({ text: `t${snapshot.options.n}` }),
  });

  const step = async (n) => {
    const out = await h.cache.readThrough({ proof: provider.mint(), extractor: "read_text", options: { n } });
    assert.equal(out.ok, true, `step n=${n} is a valid call`);
    return out;
  };

  return (async () => {
    assert.equal((await step(1)).stored, true, "control: family 1 inserted");
    assert.equal((await step(2)).stored, true, "control: family 2 inserted");
    assert.equal(h.cache.stats().families, 2);
    if (hitBeforeThird) {
      const hit = await step(1);
      assert.equal(hit.hit, true, "control: the refreshing hit really happened");
    }
    assert.equal((await step(3)).stored, true, "control: family 3 forces the count cap");
    assert.equal(h.cache.stats().families, 2, "the family count cap always holds");

    provider.state.current = envelopeAtProbe;
    const probe = await h.cache.readThrough({ proof: provider.mint(), extractor: "read_text", options: { n: probeN } });
    assert.equal(probe.hit, false, "the probe target is not a live entry");
    return { probe, families: h.cache.stats().families };
  })();
}

test("R3: a hit refreshes its family recency, so the untouched family is evicted", async () => {
  const withHit = await runFamilySequence({
    hitBeforeThird: true,
    probeN: 2,
    envelopeAtProbe: baseEnvelope({ docGen: 7 }),
  });
  assert.equal(
    withHit.probe.reason,
    "absent",
    "family 2 was the LRU victim once the hit refreshed family 1, so it has no provenance left",
  );

  const withHitOnA = await runFamilySequence({
    hitBeforeThird: true,
    probeN: 1,
    envelopeAtProbe: baseEnvelope({ docGen: 7 }),
  });
  assert.equal(
    withHitOnA.probe.reason,
    "document_changed",
    "family 1 survived because its own hit refreshed it, and it still carries provenance",
  );
});

test("R3b: without the hit, order alone evicts the first family", async () => {
  const noHit = await runFamilySequence({
    hitBeforeThird: false,
    probeN: 1,
    envelopeAtProbe: baseEnvelope({ docGen: 7 }),
  });
  assert.equal(noHit.probe.reason, "absent", "the oldest family is gone without any refreshing hit");

  const noHitB = await runFamilySequence({
    hitBeforeThird: false,
    probeN: 2,
    envelopeAtProbe: baseEnvelope({ docGen: 7 }),
  });
  assert.equal(
    noHitB.probe.reason,
    "document_changed",
    "the untouched-but-newer family keeps its provenance",
  );
});

test("R4b: concurrent requests both succeed when capacity permits", async () => {
  const provider = createSealedProvider();
  const h = build({ provider, limits: { maxEntries: 4, deadlineMs: 5000 } });

  const [outA, outB] = await Promise.all([
    h.cache.readThrough({ proof: provider.mint(), extractor: "read_text", options: { q: "A" } }),
    h.cache.readThrough({ proof: provider.mint(), extractor: "read_text", options: { q: "B" } }),
  ]);
  assert.equal(outA.ok, true, "positive control: A succeeds");
  assert.equal(outB.ok, true, "positive control: B succeeds");
  assert.equal(outA.stored, true);
  assert.equal(outB.stored, true);
  const hitA = await h.cache.readThrough({ proof: provider.mint(), extractor: "read_text", options: { q: "A" } });
  assert.equal(hitA.hit, true, "A is still retained");
  const hitB = await h.cache.readThrough({ proof: provider.mint(), extractor: "read_text", options: { q: "B" } });
  assert.equal(hitB.hit, true, "B is still retained");
});

test("R5: a fresh outcome must respect the provider exp bound at the outer boundary", async () => {
  let now = 1000;
  const provider = createSealedProvider();
  provider.state.current = { ...baseEnvelope(), exp: 1005 };
  const h = build({ provider, clock: () => now, limits: { deadlineMs: 5000 } });

  const pending = h.cache.readThrough(req(provider, { k: "r5" }));
  await microtaskWatch(() => h.cache.stats().stored >= 1, () => {
    now = 1005;
  });
  const out = await pending;

  assert.equal(out.ok, false, "an expired fresh outcome must not be returned as success");
  assert.equal(out.error.code, UNAVAILABLE);
  assert.equal(out.text, undefined);
});

test("R5b: a hit whose entry expired exactly at the boundary is not returned", async () => {
  let now = 1000;
  const provider = createSealedProvider();
  const h = build({ provider, clock: () => now, limits: { ttlMs: 100, deadlineMs: 5000 } });
  assert.equal((await h.cache.readThrough(req(provider, { k: "r5b" }))).stored, true, "positive control");

  const pending = h.cache.readThrough(req(provider, { k: "r5b" }));
  await microtaskWatch(() => h.cache.stats().hits >= 1, () => {
    now = 1100;
  });
  const out = await pending;
  assert.equal(out.ok, false, "an entry that expired before the outer return is not success");
  assert.equal(out.text, undefined);
});

test("R5c: a fresh quota skip is also bounded by provider exp", async () => {
  let now = 1000;
  const provider = createSealedProvider();
  provider.state.current = { ...baseEnvelope(), exp: 1005 };
  const h = build({
    provider,
    clock: () => now,
    limits: { maxEntryBytes: 8, deadlineMs: 5000 },
  });

  const pending = h.cache.readThrough(req(provider, { k: "r5c" }));
  await microtaskWatch(() => h.cache.stats().storeSkipped >= 1, () => {
    now = 1005;
  });
  const out = await pending;
  assert.equal(out.ok, false, "a fresh quota skip cannot outlive the provider bound");
  assert.equal(out.text, undefined);
});

test("R6: a hit is bounded by BOTH entry lifetime and the current call proof exp", async () => {
  let now = 1000;
  const provider = createSealedProvider();
  provider.state.current = { ...baseEnvelope(), exp: 100000 };
  const h = build({
    provider,
    clock: () => now,
    limits: { ttlMs: 60000, deadlineMs: 5000 },
    extract: async () => ({ text: "seed-text" }),
  });

  const seed = await h.cache.readThrough(req(provider, { k: "r6" }));
  assert.equal(seed.ok, true);
  assert.equal(seed.stored, true, "positive control: a long-lived seed entry was admitted");
  assert.equal(h.cache.stats().entries, 1);

  now = 1400;
  provider.state.current = { ...baseEnvelope(), exp: 1500 };
  const pending = h.cache.readThrough(req(provider, { k: "r6" }));
  const sawHit = await microtaskWatch(() => h.cache.stats().hits >= 1, () => {
    now = 1600;
  });
  assert.equal(sawHit, true, "fixture control: the read really took the hit path before returning");

  const out = await pending;
  assert.equal(out.ok, false, "a hit cannot outlive the current call's proof exp");
  assert.equal(out.error.code, UNAVAILABLE);
  assert.equal(out.text, undefined, "no text after the current proof expired");
  assert.equal(out.fresh, undefined);
  assert.equal(out.stored, undefined);
});

test("R6b: a hit inside the shorter proof exp still succeeds", async () => {
  let now = 1000;
  const provider = createSealedProvider();
  provider.state.current = { ...baseEnvelope(), exp: 100000 };
  const h = build({
    provider,
    clock: () => now,
    limits: { ttlMs: 60000, deadlineMs: 5000 },
    extract: async () => ({ text: "seed-text" }),
  });
  assert.equal((await h.cache.readThrough(req(provider, { k: "r6b" }))).stored, true, "positive control: seeded");

  now = 1400;
  provider.state.current = { ...baseEnvelope(), exp: 1500 };
  const out = await h.cache.readThrough(req(provider, { k: "r6b" }));
  assert.equal(out.ok, true, "inside both bounds the hit is served");
  assert.equal(out.hit, true);
  assert.equal(out.text, "seed-text");
  assert.equal(out.fresh, true);
  assert.equal(out.stored, true);
});

test("R6c: the shorter proof exp boundary is strict at equality", async () => {
  let now = 1000;
  const provider = createSealedProvider();
  provider.state.current = { ...baseEnvelope(), exp: 100000 };
  const h = build({
    provider,
    clock: () => now,
    limits: { ttlMs: 60000, deadlineMs: 5000 },
    extract: async () => ({ text: "fresh-extract-text" }),
  });
  assert.equal((await h.cache.readThrough(req(provider, { k: "r6c" }))).stored, true, "positive control: seeded");

  now = 1499;
  provider.state.current = { ...baseEnvelope(), exp: 1500 };
  const before = await h.cache.readThrough(req(provider, { k: "r6c" }));
  assert.equal(before.hit, true, "one tick before equality is still a hit");

  now = 1500;
  const equality = await h.cache.readThrough(req(provider, { k: "r6c" }));
  assert.equal(equality.hit, false, "now >= proof exp is expired, strict at equality");
  assert.equal(equality.fresh, false, "an expired-proof call is never fresh");
  assert.equal(equality.stored, false, "and it caches nothing");
  assert.equal(equality.reason, "proof_unavailable", "the expired proof degrades to the uncacheable branch");
  assert.equal(equality.text, "fresh-extract-text", "the returned text is a new uncached extraction, not the entry");
});

test("R6g: a hit blocked by the current proof exp never leaks the retained entry text", async () => {
  let now = 1400;
  const provider = createSealedProvider();
  provider.state.current = { ...baseEnvelope(), exp: 100000 };
  const h = build({
    provider,
    clock: () => now,
    limits: { ttlMs: 60000, deadlineMs: 5000 },
    extract: async () => ({ text: "seed-text" }),
  });
  assert.equal((await h.cache.readThrough(req(provider, { k: "r6g" }))).stored, true, "positive control: seeded");
  assert.equal(h.cache.stats().entries, 1);

  provider.state.current = { ...baseEnvelope(), exp: 1500 };
  const pending = h.cache.readThrough(req(provider, { k: "r6g" }));
  const sawHit = await microtaskWatch(() => h.cache.stats().hits >= 1, () => {
    now = 1600;
  });
  assert.equal(sawHit, true, "fixture control: the hit path was taken");

  const out = await pending;
  assert.equal(out.ok, false, "the retained entry text must not be handed out after the proof expires");
  assert.equal(out.error.code, UNAVAILABLE);
  assert.equal(out.text, undefined);
  assert.equal(h.cache.stats().staleAfterAwait > 0, true, "the boundary rejection is counted");
});

test("R6d: a longer proof exp does not renew the entry lifetime", async () => {
  let now = 1000;
  const provider = createSealedProvider();
  provider.state.current = { ...baseEnvelope(), exp: 1500 };
  const h = build({
    provider,
    clock: () => now,
    limits: { ttlMs: 60000, deadlineMs: 5000 },
    extract: async () => ({ text: "seed-text" }),
  });
  assert.equal((await h.cache.readThrough(req(provider, { k: "r6d" }))).stored, true, "positive control: seeded under exp 1500");

  now = 1600;
  provider.state.current = { ...baseEnvelope(), exp: 100000 };
  const out = await h.cache.readThrough(req(provider, { k: "r6d" }));
  assert.equal(out.hit, false, "the retained entry lifetime is still 61000-capped by its own insert, not renewed");

  const shortEntry = await h.cache.readThrough({ proof: "pf.absent.r6d", extractor: "read_text", options: { k: "r6d" } });
  assert.equal(shortEntry.fresh, false, "an absent proof cannot renew anything either");
});

test("R6e: proof exp absent leaves only the entry lifetime in force", async () => {
  let now = 1000;
  const provider = createSealedProvider();
  provider.state.current = { ...baseEnvelope() };
  const h = build({
    provider,
    clock: () => now,
    limits: { ttlMs: 60000, deadlineMs: 5000 },
    extract: async () => ({ text: "seed-text" }),
  });
  assert.equal((await h.cache.readThrough(req(provider, { k: "r6e" }))).stored, true, "positive control: seeded without exp");

  now = 2000;
  const stillLive = await h.cache.readThrough(req(provider, { k: "r6e" }));
  assert.equal(stillLive.hit, true, "no proof exp means no extra proof bound");

  now = 61000;
  const expired = await h.cache.readThrough(req(provider, { k: "r6e" }));
  assert.equal(expired.hit, false, "the entry TTL still bounds the result");
  assert.equal(expired.reason, "expired");
});

test("R6f: external exp null stays invalid, never treated as absent", async () => {
  const provider = createSealedProvider();
  provider.state.current = { ...baseEnvelope(), exp: null };
  const h = build({ provider });
  const out = await h.cache.readThrough({ proof: provider.mint(), extractor: "read_text", options: {} });
  assert.equal(out.ok, false, "an explicit null exp is malformed, not an absent sentinel");
  assert.equal(out.error.code, UNAVAILABLE);
  assert.equal(h.cache.stats().providerMalformed, 1);
  assert.equal(h.cache.stats().entries, 0);
});

