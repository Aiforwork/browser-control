import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

// Token-shaped fixture is generated per run so the authorizer error below still
// carries a realistic secret to prove redaction, without a literal in the repo.
const AUTH_FIXTURE_TOKEN = `sk-live-${randomBytes(12).toString("hex")}`;

const { createObservationService } = await import("../src/obs-owner.mjs");
const { OBS_ERRORS, REJECTED_CALLER_KEYS: REJECTED_OWNER_KEYS } = await import("../src/obs-contract.mjs");

const allowAll = () => ({ allowed: true, reason: null });

const mint = (svc) => svc.mintCapability();

test("service exposes mintCapability and no raw owner getter", () => {
  const svc = createObservationService({ authorize: allowAll });
  assert.equal(typeof svc.mintCapability, "function", "mintCapability must exist");
  assert.equal(typeof svc.ownerHandleForTest, "undefined", "raw owner getter must be gone");
  assert.equal(Object.prototype.hasOwnProperty.call(svc, "ownerHandleForTest"), false);
  const keys = Object.keys(svc);
  assert.equal(keys.some((k) => /owner/i.test(k)), false, `no owner-named export, got ${keys.join(",")}`);
});

test("each service instance mints a distinct opaque capability", () => {
  const a = createObservationService({ authorize: allowAll });
  const b = createObservationService({ authorize: allowAll });
  const capA = mint(a).capability;
  const capB = mint(b).capability;
  assert.equal(typeof capA, "string");
  assert.equal(capA.length >= 32, true);
  assert.equal(capA === capB, false);
  assert.equal(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(capA), false);
});

test("mintCapability result carries only ok and capability", () => {
  const svc = createObservationService({ authorize: allowAll });
  const minted = mint(svc);
  assert.equal(minted.ok, true);
  assert.equal(minted.capability.length <= 512, true);
  assert.equal(Object.keys(minted).sort().join(","), "capability,ok");
});

test("capability never appears on the public descriptor", () => {
  const svc = createObservationService({ authorize: allowAll });
  const cap = mint(svc).capability;
  const descriptor = svc.publicDescriptor();
  assert.equal(typeof descriptor, "object");
  assert.equal(Object.keys(descriptor).length > 0, true, "descriptor must not be empty");
  assert.equal(JSON.stringify(descriptor).includes(cap), false);
  assert.equal(Object.isFrozen(descriptor), true);
});

test("repeated mint returns the same per-service capability while allowed", () => {
  const svc = createObservationService({ authorize: allowAll });
  const first = mint(svc).capability;
  const second = mint(svc).capability;
  const third = mint(svc).capability;
  assert.equal(first, second, "no one-shot consumption");
  assert.equal(third, first);
});

test("caller-supplied owner material is rejected before any work", () => {
  assert.equal(REJECTED_OWNER_KEYS.length > 0, true, "rejection list must not be empty");
  const svc = createObservationService({ authorize: allowAll });
  const cap = mint(svc).capability;
  for (const key of REJECTED_OWNER_KEYS) {
    for (const value of ["x", cap]) {
      const r = svc.guard({ [key]: value });
      assert.equal(r.ok, false);
      assert.equal(r.error.code, "E_OBS_BAD_ARGS");
    }
  }
});

test("a foreign capability is indistinguishable from unknown", () => {
  const a = createObservationService({ authorize: allowAll });
  const b = createObservationService({ authorize: allowAll });
  const foreign = mint(a).capability;
  const r = b.verify(foreign);
  assert.equal(r.ok, false);
  assert.equal(r.error.code, "E_OBS_UNAVAILABLE");
  assert.equal(r.error.message, OBS_ERRORS.E_OBS_UNAVAILABLE);
  const unknown = b.verify("0".repeat(64));
  assert.deepEqual(unknown.error, r.error);
});

test("own capability verifies; malformed capabilities fail identically", () => {
  const svc = createObservationService({ authorize: allowAll });
  assert.equal(svc.verify(mint(svc).capability).ok, true);
  const reference = svc.verify("not-a-capability");
  for (const bad of ["", null, undefined, 42, {}, []]) {
    const r = svc.verify(bad);
    assert.equal(r.ok, false);
    assert.equal(r.error.code, "E_OBS_UNAVAILABLE");
    assert.deepEqual(r.error, reference.error);
  }
});

test("authorization is checked on every access, not cached", () => {
  let allowed = true;
  let checks = 0;
  const svc = createObservationService({
    authorize: () => {
      checks += 1;
      return { allowed, reason: allowed ? null : "revoked" };
    },
  });
  const cap = mint(svc).capability;
  const before = checks;
  assert.equal(svc.read(cap).ok, true);
  assert.equal(svc.read(cap).ok, true);
  allowed = false;
  const denied = svc.read(cap);
  assert.equal(denied.ok, false);
  assert.equal(denied.error.code, "E_OBS_UNAVAILABLE");
  assert.equal(checks - before >= 3, true);
});

test("read re-checks current auth after issuance and observes recovery", () => {
  let allowed = true;
  const svc = createObservationService({ authorize: () => ({ allowed }) });
  const cap = mint(svc).capability;
  assert.equal(svc.read(cap).ok, true);
  allowed = false;
  assert.equal(svc.read(cap).ok, false);
  allowed = true;
  assert.equal(svc.read(cap).ok, true);
});

test("a throwing authorizer fails closed with the same static error", () => {
  let mode = "allow";
  const svc = createObservationService({
    authorize: () => {
      if (mode === "throw") throw new Error(`boom with secret ${AUTH_FIXTURE_TOKEN}`);
      return { allowed: true };
    },
  });
  const cap = mint(svc).capability;
  mode = "throw";
  for (const r of [svc.read(cap), svc.mintCapability()]) {
    assert.equal(r.ok, false);
    assert.equal(r.error.code, "E_OBS_UNAVAILABLE");
    assert.equal(r.error.message, OBS_ERRORS.E_OBS_UNAVAILABLE);
    assert.equal(JSON.stringify(r).includes("sk-live"), false);
    assert.equal(JSON.stringify(r).includes(AUTH_FIXTURE_TOKEN), false);
  }
});

test("a service without an authorizer refuses instead of allowing", () => {
  const svc = createObservationService({});
  const r = svc.mintCapability();
  assert.equal(r.ok, false);
  assert.equal(r.error.code, "E_OBS_UNAVAILABLE");
  assert.equal(svc.read("anything").ok, false);
});

test("restart mints a new owner so old capabilities are not resumed", () => {
  const first = createObservationService({ authorize: allowAll });
  const oldCap = mint(first).capability;
  const restarted = createObservationService({ authorize: allowAll });
  const r = restarted.verify(oldCap);
  assert.equal(r.ok, false);
  assert.equal(r.error.code, "E_OBS_UNAVAILABLE");
  assert.notEqual(mint(restarted).capability, oldCap);
});

test("two services on the same browser/tab/label still keep separate owners", () => {
  const meta = { browserId: "b1", tabId: 7, clientLabel: "same" };
  const a = createObservationService({ authorize: allowAll, context: meta });
  const b = createObservationService({ authorize: allowAll, context: meta });
  const capA = mint(a).capability;
  const capB = mint(b).capability;
  assert.equal(a.verify(capB).ok, false);
  assert.equal(b.verify(capA).ok, false);
  assert.equal(capA === capB, false);
});

test("all unavailable responses are byte-identical across causes", () => {
  const a = createObservationService({ authorize: allowAll });
  const b = createObservationService({ authorize: allowAll });
  const foreign = mint(a).capability;
  const responses = [
    b.verify(foreign),
    b.read(foreign),
    b.verify(""),
    b.verify("not-a-capability"),
    b.verify(null),
    b.verify(42),
  ];
  const shapes = new Set(responses.map((r) => JSON.stringify(r)));
  assert.equal(shapes.size, 1, "unavailable must be indistinguishable");
});

test("mintCapability requires current authorization and respects closed state", () => {
  let allowed = true;
  const svc = createObservationService({ authorize: () => ({ allowed }) });
  assert.equal(svc.mintCapability().ok, true);
  allowed = false;
  const denied = svc.mintCapability();
  assert.equal(denied.ok, false);
  assert.equal(denied.error.code, "E_OBS_UNAVAILABLE");
  allowed = true;
  assert.equal(svc.mintCapability().ok, true, "auth recovery observed after issuance");
  svc.revoke();
  const afterRevoke = svc.mintCapability();
  assert.equal(afterRevoke.ok, false);
  assert.equal(afterRevoke.error.code, "E_OBS_UNAVAILABLE");
});

test("D2: second revoke is idempotent while authorization still allows", () => {
  const svc = createObservationService({ authorize: allowAll });
  const first = svc.revoke();
  assert.equal(first.ok, true);
  assert.equal(first.revoked, 1);
  assert.equal(first.scope, "owner");
  const second = svc.revoke();
  assert.equal(second.ok, true);
  assert.equal(second.revoked, 0);
  assert.equal(second.scope, "owner");
});

test("D2: reads stay denied after revoke even though revoke is idempotent", () => {
  const svc = createObservationService({ authorize: allowAll });
  const cap = mint(svc).capability;
  svc.revoke();
  const denied = svc.read(cap);
  assert.equal(denied.ok, false);
  assert.equal(denied.error.code, "E_OBS_UNAVAILABLE");
  assert.equal(svc.verify(cap).ok, false);
});

test("D2: revoke after authorization is withdrawn returns identical unavailable", () => {
  let allowed = true;
  const svc = createObservationService({ authorize: () => ({ allowed }) });
  assert.equal(svc.revoke().ok, true);
  allowed = false;
  const denied = svc.revoke();
  assert.equal(denied.ok, false);
  assert.equal(denied.error.code, "E_OBS_UNAVAILABLE");
  assert.equal(denied.error.message, OBS_ERRORS.E_OBS_UNAVAILABLE);
});

test("D2: revoke with throwing authorizer fails closed with same error", () => {
  let mode = "allow";
  const svc = createObservationService({
    authorize: () => {
      if (mode === "throw") throw new Error(`boom ${AUTH_FIXTURE_TOKEN}`);
      return { allowed: true };
    },
  });
  assert.equal(svc.revoke().ok, true);
  mode = "throw";
  const denied = svc.revoke();
  assert.equal(denied.ok, false);
  assert.equal(denied.error.code, "E_OBS_UNAVAILABLE");
  assert.equal(JSON.stringify(denied).includes("sk-live"), false);
  assert.equal(JSON.stringify(denied).includes(AUTH_FIXTURE_TOKEN), false);
});

test("D2: revoke without an authorizer refuses", () => {
  const svc = createObservationService({});
  const r = svc.revoke();
  assert.equal(r.ok, false);
  assert.equal(r.error.code, "E_OBS_UNAVAILABLE");
});
