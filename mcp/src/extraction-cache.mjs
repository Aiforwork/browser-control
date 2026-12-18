import { OBS_ERRORS, READ_ONLY_EXTRACTORS } from "./obs-contract.mjs";
import { redactText, sha256Hex, utf8Bytes } from "./obs-primitives.mjs";

const BAD = "E_OBS_BAD_ARGS";
const UNAVAILABLE = "E_OBS_UNAVAILABLE";

const HARD_TEXT_BYTES = 262144;
const MAX_OPTION_BYTES = 8192;
const MAX_OPTION_DEPTH = 4;
const MIN_PROOF_BYTES = 1;
const MAX_PROOF_BYTES = 8192;

const MISS_LABELS = Object.freeze([
  "absent",
  "expired",
  "identity_changed",
  "attach_changed",
  "document_changed",
  "dom_changed",
  "subtree_changed",
  "url_changed",
  "proof_unavailable",
  "quota",
]);

const ENVELOPE_KEYS = Object.freeze([
  "v",
  "tabKey",
  "loaderKey",
  "sessionKey",
  "attachGen",
  "docGen",
  "domGen",
  "subtreeGen",
  "urlKey",
]);

const GENERATION_KEYS = Object.freeze(["attachGen", "docGen", "domGen", "subtreeGen"]);

const LIMIT_DEFAULTS = Object.freeze({
  maxEntries: 32,
  maxFamilies: 64,
  maxBytes: 524288,
  maxEntryBytes: 65536,
  ttlMs: 60000,
  maxTtlMs: 900000,
  deadlineMs: 2000,
  maxPendingFlights: 4,
});

const LIMIT_BOUNDS = Object.freeze({
  maxEntries: Object.freeze([1, 256]),
  maxFamilies: Object.freeze([1, 256]),
  maxBytes: Object.freeze([1, 2097152]),
  maxEntryBytes: Object.freeze([1, 262144]),
  ttlMs: Object.freeze([1, 900000]),
  maxTtlMs: Object.freeze([1, 900000]),
  deadlineMs: Object.freeze([100, 30000]),
  maxPendingFlights: Object.freeze([1, 16]),
});

const SURROGATE_ALONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/;

const DEADLINE = Symbol("extraction-cache-deadline");

function badArgError() {
  const error = new Error(OBS_ERRORS[BAD]);
  error.code = BAD;
  return error;
}

function invalidExtractResult() {
  const error = new Error("invalid extract result");
  error.code = "E_CACHE_EXTRACT_INVALID";
  return error;
}

function fail(code) {
  return Object.freeze({
    ok: false,
    error: Object.freeze({ code, message: OBS_ERRORS[code] }),
  });
}

function hitPayload(text) {
  return Object.freeze({ ok: true, hit: true, fresh: true, reason: null, text, stored: true });
}

function missPayload(text, stored, reason, fresh) {
  return Object.freeze({ ok: true, hit: false, fresh, reason, text, stored });
}

function isPlainRecord(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function saturate(value, by) {
  const next = value + by;
  return next > Number.MAX_SAFE_INTEGER ? Number.MAX_SAFE_INTEGER : next;
}

function canonicalJson(value) {
  if (value === null) return "null";
  const type = typeof value;
  if (type === "boolean") return value ? "true" : "false";
  if (type === "number") return JSON.stringify(value === 0 ? 0 : value);
  if (type === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
}

function describeOwnData(value) {
  if (Object.getOwnPropertySymbols(value).length > 0) return null;
  const names = Object.getOwnPropertyNames(value);
  const descriptors = new Map();
  for (const name of names) {
    const descriptor = Object.getOwnPropertyDescriptor(value, name);
    if (!descriptor) return null;
    if (typeof descriptor.get === "function" || typeof descriptor.set === "function") return null;
    descriptors.set(name, descriptor);
  }
  return { names, descriptors };
}

function walkOption(value, depth, seen) {
  if (value === null) return null;
  const type = typeof value;
  if (type === "string") {
    if (SURROGATE_ALONE.test(value)) throw badArgError();
    return value;
  }
  if (type === "number") {
    if (!Number.isFinite(value)) throw badArgError();
    if (Math.abs(value) > Number.MAX_SAFE_INTEGER) throw badArgError();
    return value === 0 ? 0 : value;
  }
  if (type === "boolean") return value;
  if (type !== "object") throw badArgError();
  if (depth > MAX_OPTION_DEPTH) throw badArgError();
  if (seen.has(value)) throw badArgError();

  seen.add(value);
  try {
    if (Array.isArray(value)) {
      const own = describeOwnData(value);
      if (own === null) throw badArgError();
      const length = value.length;
      if (!Number.isSafeInteger(length) || length < 0) throw badArgError();
      const out = [];
      for (const name of own.names) {
        if (name === "length") continue;
        const index = Number(name);
        if (String(index) !== name) throw badArgError();
        if (!Number.isSafeInteger(index) || index < 0 || index >= length) throw badArgError();
      }
      if (own.names.length !== length + 1) throw badArgError();
      for (let index = 0; index < length; index += 1) {
        const descriptor = own.descriptors.get(String(index));
        if (!descriptor) throw badArgError();
        out.push(walkOption(descriptor.value, depth + 1, seen));
      }
      return Object.freeze(out);
    }

    if (!isPlainRecord(value)) throw badArgError();
    const own = describeOwnData(value);
    if (own === null) throw badArgError();
    const out = Object.create(null);
    for (const name of own.names) {
      const descriptor = own.descriptors.get(name);
      if (descriptor.enumerable !== true) throw badArgError();
      if (descriptor.value === undefined) throw badArgError();
      if (typeof descriptor.value === "function") throw badArgError();
      out[name] = walkOption(descriptor.value, depth + 1, seen);
    }
    return Object.freeze(out);
  } finally {
    seen.delete(value);
  }
}

function validateOptions(raw) {
  const copy = walkOption(raw, 1, new Set());
  const encoded = canonicalJson(copy);
  if (utf8Bytes(encoded) > MAX_OPTION_BYTES) throw badArgError();
  return copy;
}

function validateRequest(raw) {
  if (!isPlainRecord(raw)) return null;
  const own = describeOwnData(raw);
  if (own === null) return null;
  if (own.names.length !== 3) return null;
  const parsed = { proof: null, extractor: null, options: undefined, hasOptions: false };
  for (const name of own.names) {
    if (name !== "proof" && name !== "extractor" && name !== "options") return null;
    const descriptor = own.descriptors.get(name);
    if (descriptor.enumerable !== true) return null;
    const value = descriptor.value;
    if (name === "proof") {
      if (typeof value !== "string") return null;
      const bytes = utf8Bytes(value);
      if (bytes < MIN_PROOF_BYTES || bytes > MAX_PROOF_BYTES) return null;
      if (SURROGATE_ALONE.test(value)) return null;
      parsed.proof = value;
    } else if (name === "extractor") {
      if (typeof value !== "string") return null;
      if (!READ_ONLY_EXTRACTORS.includes(value)) return null;
      parsed.extractor = value;
    } else {
      parsed.options = value;
      parsed.hasOptions = true;
    }
  }
  if (parsed.proof === null || parsed.extractor === null || parsed.hasOptions === false) return null;

  const options = validateOptions(parsed.options);
  const snapshot = Object.freeze({ extractor: parsed.extractor, options });
  return {
    proof: parsed.proof,
    extractor: parsed.extractor,
    snapshot,
    optionsDigest: sha256Hex(canonicalJson(options)),
  };
}

function validateLimits(raw) {
  const out = { ...LIMIT_DEFAULTS };
  if (raw === undefined || raw === null) return Object.freeze(out);
  if (!isPlainRecord(raw)) throw badArgError();
  const own = describeOwnData(raw);
  if (own === null) throw badArgError();
  for (const name of own.names) {
    if (!Object.prototype.hasOwnProperty.call(LIMIT_BOUNDS, name)) throw badArgError();
    const descriptor = own.descriptors.get(name);
    if (descriptor.enumerable !== true) throw badArgError();
    const value = descriptor.value;
    if (typeof value !== "number" || !Number.isSafeInteger(value)) throw badArgError();
    const bounds = LIMIT_BOUNDS[name];
    if (value < bounds[0] || value > bounds[1]) throw badArgError();
    out[name] = value;
  }
  if (out.ttlMs > out.maxTtlMs) throw badArgError();
  return Object.freeze(out);
}

function validateVersions(raw) {
  const out = Object.create(null);
  if (raw === undefined || raw === null) return Object.freeze(out);
  if (!isPlainRecord(raw)) throw badArgError();
  const own = describeOwnData(raw);
  if (own === null) throw badArgError();
  for (const name of own.names) {
    if (!READ_ONLY_EXTRACTORS.includes(name)) throw badArgError();
    const descriptor = own.descriptors.get(name);
    if (descriptor.enumerable !== true) throw badArgError();
    const value = descriptor.value;
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) throw badArgError();
    out[name] = value;
  }
  return Object.freeze(out);
}

function normalizeEnvelope(raw) {
  if (!isPlainRecord(raw)) return null;
  const own = describeOwnData(raw);
  if (own === null) return null;
  for (const name of own.names) {
    if (name !== "exp" && !ENVELOPE_KEYS.includes(name)) return null;
  }
  for (const name of ENVELOPE_KEYS) {
    if (!own.descriptors.has(name)) return null;
    if (own.descriptors.get(name).enumerable !== true) return null;
  }
  if (own.descriptors.has("exp") && own.descriptors.get("exp").enumerable !== true) return null;

  const value = (name) => own.descriptors.get(name).value;

  if (value("v") !== 1) return null;
  for (const name of ["tabKey", "loaderKey", "sessionKey"]) {
    const text = value(name);
    if (typeof text !== "string") return null;
    if (SURROGATE_ALONE.test(text)) return null;
    const bytes = utf8Bytes(text);
    if (bytes < 1 || bytes > 256) return null;
  }
  const url = value("urlKey");
  if (typeof url !== "string") return null;
  if (SURROGATE_ALONE.test(url)) return null;
  const urlBytes = utf8Bytes(url);
  if (urlBytes < 1 || urlBytes > 2048) return null;
  for (const name of GENERATION_KEYS) {
    const generation = value(name);
    if (typeof generation !== "number" || !Number.isSafeInteger(generation) || generation < 0) return null;
  }

  let exp = null;
  if (own.descriptors.has("exp")) {
    const bound = value("exp");
    if (typeof bound !== "number" || !Number.isFinite(bound)) return null;
    if (!Number.isSafeInteger(bound) || bound < 0) return null;
    exp = bound;
  }

  return Object.freeze({
    v: 1,
    tabKey: value("tabKey"),
    loaderKey: value("loaderKey"),
    sessionKey: value("sessionKey"),
    attachGen: value("attachGen"),
    docGen: value("docGen"),
    domGen: value("domGen"),
    subtreeGen: value("subtreeGen"),
    urlKey: value("urlKey"),
    exp,
  });
}

function sameEnvelope(left, right) {
  return (
    left.tabKey === right.tabKey
    && left.loaderKey === right.loaderKey
    && left.sessionKey === right.sessionKey
    && left.attachGen === right.attachGen
    && left.docGen === right.docGen
    && left.domGen === right.domGen
    && left.subtreeGen === right.subtreeGen
    && left.urlKey === right.urlKey
    && left.exp === right.exp
  );
}

function normalizeExtractResult(raw) {
  if (!isPlainRecord(raw)) throw invalidExtractResult();
  const own = describeOwnData(raw);
  if (own === null) throw invalidExtractResult();
  if (own.names.length !== 1 || own.names[0] !== "text") throw invalidExtractResult();
  const descriptor = own.descriptors.get("text");
  const text = descriptor.value;
  if (typeof text !== "string") throw invalidExtractResult();
  if (SURROGATE_ALONE.test(text)) throw invalidExtractResult();
  if (utf8Bytes(text) > HARD_TEXT_BYTES) throw invalidExtractResult();
  const retained = redactText(text, Number.POSITIVE_INFINITY);
  if (typeof retained !== "string") throw invalidExtractResult();
  if (utf8Bytes(retained) > HARD_TEXT_BYTES) throw invalidExtractResult();
  return retained;
}

export function createExtractionCache({
  owner,
  eligibility,
  extract,
  extractorVersions,
  clock,
  limits,
} = {}) {
  if (!owner || typeof owner !== "object") throw badArgError();
  if (typeof owner.mintCapability !== "function") throw badArgError();
  if (typeof owner.verify !== "function") throw badArgError();
  if (!eligibility || typeof eligibility !== "object") throw badArgError();
  if (typeof eligibility.verify !== "function") throw badArgError();
  if (typeof extract !== "function") throw badArgError();

  const cfg = validateLimits(limits);
  const versions = validateVersions(extractorVersions);
  const clockFn = clock === undefined || clock === null ? Date.now : clock;
  if (typeof clockFn !== "function") throw badArgError();

  const entries = new Map();
  const families = new Map();
  const flights = new Set();
  const counters = {
    hits: 0,
    misses: 0,
    stored: 0,
    storeSkipped: 0,
    extractFailed: 0,
    extractInvalid: 0,
    providerMalformed: 0,
    providerUnavailable: 0,
    timeouts: 0,
    staleAfterAwait: 0,
    authDenied: 0,
    flightsRejected: 0,
    evicted: 0,
  };
  const missesByReason = Object.create(null);
  for (const label of MISS_LABELS) missesByReason[label] = 0;

  let gen = 0;
  let closed = false;
  let capability = null;

  function bump(name) {
    counters[name] = saturate(counters[name], 1);
  }

  function bumpReason(label) {
    if (!Object.prototype.hasOwnProperty.call(missesByReason, label)) return;
    missesByReason[label] = saturate(missesByReason[label], 1);
  }

  function readClock() {
    let value;
    try {
      value = clockFn();
    } catch {
      throw badArgError();
    }
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw badArgError();
    if (!Number.isSafeInteger(value)) throw badArgError();
    if (!Number.isFinite(new Date(value).getTime())) throw badArgError();
    if (!Number.isSafeInteger(value + cfg.ttlMs)) throw badArgError();
    if (!Number.isSafeInteger(value + cfg.deadlineMs)) throw badArgError();
    if (!Number.isSafeInteger(value + cfg.maxTtlMs)) throw badArgError();
    return value;
  }

  function authenticate() {
    if (closed) return false;
    try {
      if (capability === null) {
        const minted = owner.mintCapability();
        if (!minted || minted.ok !== true) return false;
        if (typeof minted.capability !== "string") return false;
        capability = minted.capability;
      }
      const verdict = owner.verify(capability);
      return Boolean(verdict && verdict.ok === true);
    } catch {
      return false;
    }
  }

  function entryBytes(entry) {
    return utf8Bytes(JSON.stringify({ key: entry.key, text: entry.text, exp: entry.exp }));
  }

  function familyBytes(family) {
    return utf8Bytes(JSON.stringify({ base: family.base, sig: family.sig }));
  }

  function totalBytes() {
    let bytes = 0;
    for (const entry of entries.values()) bytes += entryBytes(entry);
    for (const family of families.values()) bytes += familyBytes(family);
    return bytes;
  }

  function computeKey(parsed, version, envelope) {
    return sha256Hex(
      canonicalJson({
        v: 1,
        x: parsed.extractor,
        xv: version,
        o: parsed.optionsDigest,
        t: envelope.tabKey,
        l: envelope.loaderKey,
        s: envelope.sessionKey,
        a: envelope.attachGen,
        d: envelope.docGen,
        m: envelope.domGen,
        g: envelope.subtreeGen,
        u: envelope.urlKey,
      }),
    );
  }

  function computeFamily(parsed, version, tabKey) {
    return sha256Hex(
      canonicalJson({
        v: 1,
        x: parsed.extractor,
        xv: version,
        o: parsed.optionsDigest,
        t: tabKey,
      }),
    );
  }

  function signatureOf(envelope) {
    return Object.freeze([
      envelope.loaderKey,
      envelope.sessionKey,
      envelope.attachGen,
      envelope.docGen,
      envelope.domGen,
      envelope.subtreeGen,
      envelope.urlKey,
    ]);
  }

  function classify(familyHash, signature) {
    const family = families.get(familyHash);
    if (!family) return "absent";
    const previous = family.sig;
    if (previous[0] !== signature[0]) return "identity_changed";
    if (previous[1] !== signature[1]) return "identity_changed";
    if (previous[2] !== signature[2]) return "attach_changed";
    if (previous[3] !== signature[3]) return "document_changed";
    if (previous[4] !== signature[4]) return "dom_changed";
    if (previous[5] !== signature[5]) return "subtree_changed";
    if (previous[6] !== signature[6]) return "url_changed";
    return "absent";
  }

  function insertEntry(key, familyHash, text, exp, signature) {
    if (utf8Bytes(text) > cfg.maxEntryBytes) return false;
    const candidate = Object.freeze({ key, text, exp });
    const candidateBytes = entryBytes(candidate);
    if (candidateBytes > cfg.maxBytes) return false;

    const simEntries = new Map(entries);
    const simFamilies = new Map(families);
    simEntries.delete(key);
    simFamilies.delete(familyHash);
    simEntries.set(key, candidate);
    simFamilies.set(familyHash, Object.freeze({ base: familyHash, sig: signature }));

    const simBytes = () => {
      let bytes = 0;
      for (const entry of simEntries.values()) bytes += entryBytes(entry);
      for (const family of simFamilies.values()) bytes += familyBytes(family);
      return bytes;
    };

    const evictEntry = () => {
      for (const id of simEntries.keys()) {
        if (id === key) continue;
        simEntries.delete(id);
        return true;
      }
      return false;
    };

    const evictFamily = () => {
      for (const id of simFamilies.keys()) {
        if (id === familyHash) continue;
        simFamilies.delete(id);
        return true;
      }
      return false;
    };

    let evicted = 0;

    while (simEntries.size > cfg.maxEntries) {
      if (!evictEntry()) return false;
      evicted += 1;
    }
    while (simFamilies.size > cfg.maxFamilies) {
      if (!evictFamily()) return false;
    }
    while (simBytes() > cfg.maxBytes) {
      if (evictEntry()) {
        evicted += 1;
        continue;
      }
      if (evictFamily()) continue;
      return false;
    }

    if (simEntries.size > cfg.maxEntries) return false;
    if (simFamilies.size > cfg.maxFamilies) return false;
    if (simBytes() > cfg.maxBytes) return false;

    entries.clear();
    for (const [id, entry] of simEntries) entries.set(id, entry);
    families.clear();
    for (const [id, family] of simFamilies) families.set(id, family);
    counters.evicted = saturate(counters.evicted, evicted);
    return true;
  }

  function retainedGuard(key, entry, proofExp) {
    return () => {
      if (entries.get(key) !== entry) return false;
      const at = readClock();
      if (at >= entry.exp) return false;
      if (proofExp !== null && at >= proofExp) return false;
      return true;
    };
  }

  function freshBoundGuard(exp) {
    return () => readClock() < exp;
  }

  function fence(flight) {    if (closed) {
      bump("staleAfterAwait");
      return false;
    }
    if (flight.gen !== gen) {
      bump("staleAfterAwait");
      return false;
    }
    if (!authenticate()) {
      bump("authDenied");
      return false;
    }
    if (flight.dead) {
      bump("staleAfterAwait");
      return false;
    }
    const at = readClock();
    if (!(at < flight.deadlineAt)) {
      bump("staleAfterAwait");
      return false;
    }
    return true;
  }

  function armDeadline(flight) {
    return new Promise((resolve) => {
      flight.timer = setTimeout(() => {
        flight.timer = null;
        flight.dead = true;
        try {
          flight.controller.abort();
        } catch {
          /* abort is best effort */
        }
        resolve(DEADLINE);
      }, cfg.deadlineMs);
    });
  }

  function clearFlightTimer(flight) {
    if (flight.timer !== null) {
      clearTimeout(flight.timer);
      flight.timer = null;
    }
  }

  function releaseFlight(flight) {
    flights.delete(flight);
  }

  async function executeFlight(flight, parsed, version) {
    const cacheableVersion = typeof version === "number";
    let cacheable = cacheableVersion;
    let reason = cacheableVersion ? null : "absent";
    let envelope = null;

    let verdict;
    try {
      verdict = await eligibility.verify(parsed.proof, { signal: flight.controller.signal });
    } catch {
      bump("providerMalformed");
      return fail(UNAVAILABLE);
    }
    if (!isPlainRecord(verdict) || typeof verdict.ok !== "boolean") {
      bump("providerMalformed");
      return fail(UNAVAILABLE);
    }
    if (verdict.ok === false) {
      cacheable = false;
      if (cacheableVersion) reason = "proof_unavailable";
      bump("providerUnavailable");
    } else {
      const ownVerdict = describeOwnData(verdict);
      if (ownVerdict === null || !ownVerdict.descriptors.has("envelope")) {
        bump("providerMalformed");
        return fail(UNAVAILABLE);
      }
      const candidate = normalizeEnvelope(ownVerdict.descriptors.get("envelope").value);
      if (candidate === null) {
        bump("providerMalformed");
        return fail(UNAVAILABLE);
      }
      if (candidate.exp !== null && readClock() >= candidate.exp) {
        cacheable = false;
        if (cacheableVersion) reason = "proof_unavailable";
        bump("providerUnavailable");
      } else {
        envelope = candidate;
      }
    }

    if (!fence(flight)) return fail(UNAVAILABLE);

    let key = null;
    let familyHash = null;
    let signature = null;
    let expiredHit = false;

    if (cacheable && envelope !== null) {
      signature = signatureOf(envelope);
      key = computeKey(parsed, version, envelope);
      familyHash = computeFamily(parsed, version, envelope.tabKey);
      const entry = entries.get(key);
      if (entry) {
        if (readClock() < entry.exp) {
          if (!fence(flight)) return fail(UNAVAILABLE);
          entries.delete(key);
          entries.set(key, entry);
          if (families.has(familyHash)) {
            const family = families.get(familyHash);
            families.delete(familyHash);
            families.set(familyHash, family);
          }
          bump("hits");
          return { payload: hitPayload(entry.text), guard: retainedGuard(key, entry, envelope.exp) };
        }
        entries.delete(key);
        expiredHit = true;
      }
    }

    let raw;
    try {
      raw = await extract(parsed.snapshot, { signal: flight.controller.signal });
    } catch {
      bump("extractFailed");
      return fail(UNAVAILABLE);
    }

    if (!fence(flight)) return fail(UNAVAILABLE);

    let fresh = false;
    if (cacheable && envelope !== null) {
      let confirmation;
      try {
        confirmation = await eligibility.verify(parsed.proof, { signal: flight.controller.signal });
      } catch {
        bump("providerMalformed");
        return fail(UNAVAILABLE);
      }
      if (!isPlainRecord(confirmation) || typeof confirmation.ok !== "boolean") {
        bump("providerMalformed");
        return fail(UNAVAILABLE);
      }
      if (confirmation.ok !== true) {
        bump("providerUnavailable");
        return fail(UNAVAILABLE);
      }
      const ownConfirmation = describeOwnData(confirmation);
      if (ownConfirmation === null || !ownConfirmation.descriptors.has("envelope")) {
        bump("providerMalformed");
        return fail(UNAVAILABLE);
      }
      const confirmed = normalizeEnvelope(ownConfirmation.descriptors.get("envelope").value);
      if (confirmed === null) {
        bump("providerMalformed");
        return fail(UNAVAILABLE);
      }
      if (!sameEnvelope(envelope, confirmed)) {
        bump("staleAfterAwait");
        return fail(UNAVAILABLE);
      }
      if (confirmed.exp !== null && readClock() >= confirmed.exp) {
        bump("providerUnavailable");
        return fail(UNAVAILABLE);
      }
      fresh = true;
    }

    if (!fence(flight)) return fail(UNAVAILABLE);

    let text;
    try {
      text = normalizeExtractResult(raw);
    } catch {
      bump("extractInvalid");
      return fail(UNAVAILABLE);
    }

    if (fresh && key !== null) {
      const at = readClock();
      let exp = at + cfg.ttlMs;
      if (envelope.exp !== null) exp = Math.min(exp, envelope.exp);
      if (!Number.isSafeInteger(exp)) return fail(UNAVAILABLE);
      bump("misses");
      const label = expiredHit ? "expired" : classify(familyHash, signature);
      if (insertEntry(key, familyHash, text, exp, signature)) {
        bump("stored");
        bumpReason(label);
        const retained = entries.get(key);
        return {
          payload: missPayload(text, true, label, true),
          guard: retained ? retainedGuard(key, retained, envelope.exp) : freshBoundGuard(exp),
        };
      }
      bump("storeSkipped");
      bumpReason("quota");
      return { payload: missPayload(text, false, "quota", true), guard: freshBoundGuard(exp) };
    }

    bump("misses");
    bump("storeSkipped");
    const label = reason !== null ? reason : expiredHit ? "expired" : classify(familyHash, signature);
    bumpReason(label);
    return { payload: missPayload(text, false, label, false), guard: null };
  }

  async function runFlight(flight, parsed, version) {
    try {
      const outcome = await executeFlight(flight, parsed, version);
      if (outcome && typeof outcome === "object" && "payload" in outcome) return outcome;
      return { payload: outcome, guard: null };
    } catch {
      return { payload: fail(UNAVAILABLE), guard: null };
    } finally {
      clearFlightTimer(flight);
      releaseFlight(flight);
    }
  }

  async function readThrough(request) {
    let parsed;
    try {
      parsed = validateRequest(request);
    } catch {
      return fail(BAD);
    }
    if (parsed === null) return fail(BAD);

    const version = versions[parsed.extractor];
    const knownVersion = typeof version === "number";

    if (!authenticate()) {
      bump("authDenied");
      return fail(UNAVAILABLE);
    }

    let at;
    try {
      at = readClock();
    } catch {
      return fail(UNAVAILABLE);
    }

    if (flights.size >= cfg.maxPendingFlights) {
      bump("flightsRejected");
      return fail(UNAVAILABLE);
    }

    const flight = {
      gen,
      dead: false,
      deadlineAt: at + cfg.deadlineMs,
      controller: new AbortController(),
      timer: null,
    };
    flights.add(flight);

    const deadline = armDeadline(flight);
    const work = runFlight(flight, parsed, knownVersion ? version : undefined);
    const settled = await Promise.race([work, deadline]);
    if (settled === DEADLINE) {
      bump("timeouts");
      return fail(UNAVAILABLE);
    }

    const outcome = settled && typeof settled === "object" && "payload" in settled ? settled : { payload: settled, guard: null };

    let fenced = false;
    try {
      fenced = fence(flight);
    } catch {
      bump("staleAfterAwait");
      return fail(UNAVAILABLE);
    }
    if (!fenced) return fail(UNAVAILABLE);

    if (!outcome.payload || typeof outcome.payload !== "object" || typeof outcome.payload.ok !== "boolean") {
      bump("staleAfterAwait");
      return fail(UNAVAILABLE);
    }

    if (outcome.guard !== null && outcome.payload.ok === true) {
      let retained = false;
      try {
        retained = outcome.guard();
      } catch {
        return fail(UNAVAILABLE);
      }
      if (!retained) {
        bump("staleAfterAwait");
        return fail(UNAVAILABLE);
      }
    }
    return outcome.payload;
  }

  function revoke() {
    const revoked = entries.size;
    gen += 1;
    for (const flight of flights) {
      flight.dead = true;
      try {
        flight.controller.abort();
      } catch {
        /* abort is best effort */
      }
    }
    entries.clear();
    families.clear();
    return { ok: true, revoked, scope: "owner" };
  }

  function close() {
    gen += 1;
    closed = true;
    for (const flight of flights) {
      flight.dead = true;
      try {
        flight.controller.abort();
      } catch {
        /* abort is best effort */
      }
    }
    entries.clear();
    families.clear();
    capability = null;
    return { ok: true };
  }

  function stats() {
    const reason = Object.create(null);
    for (const label of MISS_LABELS) reason[label] = missesByReason[label];
    return Object.freeze({
      entries: entries.size,
      families: families.size,
      bytes: totalBytes(),
      hits: counters.hits,
      misses: counters.misses,
      stored: counters.stored,
      storeSkipped: counters.storeSkipped,
      extractFailed: counters.extractFailed,
      extractInvalid: counters.extractInvalid,
      providerMalformed: counters.providerMalformed,
      providerUnavailable: counters.providerUnavailable,
      timeouts: counters.timeouts,
      staleAfterAwait: counters.staleAfterAwait,
      authDenied: counters.authDenied,
      flightsRejected: counters.flightsRejected,
      flightsActive: flights.size,
      evicted: counters.evicted,
      closed,
      limits: Object.freeze({ ...cfg }),
      missesByReason: Object.freeze(reason),
    });
  }

  return Object.freeze({ readThrough, revoke, close, stats });
}
