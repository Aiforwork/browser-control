import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { OBS_ERRORS } from "./obs-contract.mjs";

const E_OBS_BAD_ARGS = "E_OBS_BAD_ARGS";
const REJECTED_KEYS = ["owner", "ownerSession", "ownerId", "ownerHandle"];
const CAPABILITY_BYTES = 32;
const CAPABILITY_PREFIX = "oc1";

function unavailable() {
  return { ok: false, error: { code: "E_OBS_UNAVAILABLE", message: OBS_ERRORS.E_OBS_UNAVAILABLE } };
}

function badArgs() {
  return { ok: false, error: { code: E_OBS_BAD_ARGS, message: OBS_ERRORS.E_OBS_BAD_ARGS } };
}

function safeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  if (a.length !== b.length || a.length === 0) return false;
  return timingSafeEqual(a, b);
}

export function createObservationService({ authorize, context } = {}) {
  const ownerSession = randomBytes(CAPABILITY_BYTES).toString("hex");
  const capabilityKey = randomBytes(CAPABILITY_BYTES);
  const capability = `${CAPABILITY_PREFIX}.${createHmac("sha256", capabilityKey)
    .update(ownerSession, "utf8")
    .digest("base64url")}`;
  const frozenContext = Object.freeze({ ...(context && typeof context === "object" ? context : {}) });
  let closed = false;

  function currentDecision() {
    if (typeof authorize !== "function") return false;
    let decision;
    try {
      decision = authorize({ context: frozenContext });
    } catch {
      return false;
    }
    if (decision === true) return true;
    return Boolean(decision && typeof decision === "object" && decision.allowed === true);
  }

  function evaluateAccess() {
    if (closed) return false;
    return currentDecision();
  }

  function matchesCapability(value) {
    if (typeof value !== "string") return false;
    if (value.length !== capability.length) return false;
    return safeEqual(value, capability);
  }

  function guard(args) {
    if (args === undefined || args === null) return { ok: true };
    if (typeof args !== "object" || Array.isArray(args)) return badArgs();
    for (const key of REJECTED_KEYS) {
      if (Object.prototype.hasOwnProperty.call(args, key)) return badArgs();
    }
    return { ok: true };
  }

  function mintCapability() {
    if (!evaluateAccess()) return unavailable();
    return { ok: true, capability };
  }

  function verify(token) {
    if (!matchesCapability(token)) return unavailable();
    if (!evaluateAccess()) return unavailable();
    return { ok: true };
  }

  function read(token) {
    return verify(token);
  }

  function revoke() {
    if (!currentDecision()) return unavailable();
    const alreadyRevoked = closed;
    closed = true;
    return { ok: true, revoked: alreadyRevoked ? 0 : 1, scope: "owner" };
  }

  function close() {
    closed = true;
  }

  function publicDescriptor() {
    return Object.freeze({
      service: "observation",
      version: 1,
      scoped: true,
      perSession: true,
      ramOnly: true,
      state: closed ? "closed" : "open",
    });
  }

  return Object.freeze({
    guard,
    mintCapability,
    verify,
    read,
    revoke,
    close,
    publicDescriptor,
  });
}
