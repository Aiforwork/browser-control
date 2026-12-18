import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { OBS_ERRORS, READ_ONLY_EXTRACTORS } from "./obs-contract.mjs";
import { redactText } from "./obs-primitives.mjs";
import { createCursorCodec } from "./observation-cursor.mjs";

const HARD = Object.freeze({
  maxObservations: 64,
  maxBlobs: 64,
  maxTotalBytes: 2097152,
  maxEntryBytes: 262144,
  maxTombs: 64,
  ttlMin: 1,
  ttlMax: 900000,
});

const LIMIT_KEYS = new Set([
  "maxObservations",
  "maxBlobs",
  "maxTotalBytes",
  "maxEntryBytes",
  "maxTombs",
  "ttlMs",
  "maxTtlMs",
]);

const INPUT_KEYS = new Set(["extractor", "mode", "url", "title", "tabId", "text"]);
const OBS_ID = /^o1\.[A-Za-z0-9_-]{22}$/;

const C0_C1 = /[\u0000-\u001F\u007F-\u009F]/;
const SURROGATE_ALONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/;

const TOKEN_PATTERNS = [
  /sk[_-](?:live|test)[_-][A-Za-z0-9_-]{8,}/g,
  /sk-[A-Za-z0-9_-]{12,}/g,
  /gh[pousr]_[A-Za-z0-9_]{8,}/g,
  /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,
];

const SENSITIVE_KEY = /^(?:token|secret|password|passwd|api[-_]?key|authorization|session|cookie|credential|bearer|auth)$/i;
const ASSIGNMENT = /(?:token|secret|password|passwd|api[-_]?key|authorization|session|cookie|credential|bearer|auth)\s*[:=]/i;

function badArgs() {
  return { ok: false, error: { code: "E_OBS_BAD_ARGS", message: OBS_ERRORS.E_OBS_BAD_ARGS } };
}

function quota() {
  return { ok: false, error: { code: "E_OBS_QUOTA", message: OBS_ERRORS.E_OBS_QUOTA } };
}

function unavailable() {
  return { ok: false, error: { code: "E_OBS_UNAVAILABLE", message: OBS_ERRORS.E_OBS_UNAVAILABLE } };
}

function badArgError() {
  const error = new Error(OBS_ERRORS.E_OBS_BAD_ARGS);
  error.code = "E_OBS_BAD_ARGS";
  return error;
}

function utf8(value) {
  return Buffer.byteLength(String(value), "utf8");
}

const RESIDUAL_ESCAPE = /%[0-9a-f]{2}/i;

function decodeRounds(segment) {
  let decoded = segment;
  for (let i = 0; i < 3; i += 1) {
    let next;
    try {
      next = decodeURIComponent(decoded);
    } catch {
      return null;
    }
    if (next === decoded) return { value: decoded, rounds: i };
    decoded = next;
  }
  if (RESIDUAL_ESCAPE.test(decoded)) return null;
  return { value: decoded, rounds: 3 };
}

function looksSecret(value) {
  for (const pattern of TOKEN_PATTERNS) {
    pattern.lastIndex = 0;
    if (pattern.test(value)) return true;
  }
  return ASSIGNMENT.test(value);
}

function validateUrl(raw) {
  if (typeof raw !== "string") return null;
  if (raw.length < 1 || raw.length > 4096) return null;
  if (C0_C1.test(raw)) return null;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (parsed.username !== "" || parsed.password !== "") return null;
  if (parsed.hostname === "") return null;

  const parts = [parsed.pathname, parsed.search, parsed.hash];
  for (const part of parts) {
    if (part === "") continue;
    const decodedPart = decodeRounds(part);
    if (decodedPart === null) return null;
    if (C0_C1.test(decodedPart.value)) return null;
    if (looksSecret(decodedPart.value)) return null;
  }

  const segments = parsed.pathname.split("/").filter((s) => s !== "");
  for (let i = 0; i < segments.length; i += 1) {
    const seg = decodeRounds(segments[i]);
    if (seg === null) return null;
    if (SENSITIVE_KEY.test(seg.value)) {
      if (i + 1 < segments.length) return null;
    }
    if (looksSecret(seg.value)) return null;
  }

  for (const pair of parsed.search.replace(/^\?/, "").split("&")) {
    if (pair === "") continue;
    const eq = pair.indexOf("=");
    const name = eq === -1 ? pair : pair.slice(0, eq);
    const value = eq === -1 ? "" : pair.slice(eq + 1);
    const dName = decodeRounds(name);
    const dValue = decodeRounds(value);
    if (dName === null || dValue === null) return null;
    const nameSecret = SENSITIVE_KEY.test(dName.value) || looksSecret(dName.value);
    const valueSecret = eq !== -1 && looksSecret(dValue.value);
    if (nameSecret && (eq === -1 || dValue.value !== "")) return null;
    if (valueSecret) return null;
  }

  return { origin: parsed.origin };
}

function validateLimits(raw) {
  const base = {
    maxObservations: HARD.maxObservations,
    maxBlobs: HARD.maxBlobs,
    maxTotalBytes: HARD.maxTotalBytes,
    maxEntryBytes: HARD.maxEntryBytes,
    maxTombs: HARD.maxTombs,
    ttlMs: 300000,
    maxTtlMs: HARD.ttlMax,
  };
  if (raw === undefined || raw === null) return base;
  if (typeof raw !== "object" || Array.isArray(raw)) throw badArgError();
  for (const key of Object.keys(raw)) if (!LIMIT_KEYS.has(key)) throw badArgError();

  const pick = (key, hardMax, min) => {
    if (raw[key] === undefined) return base[key];
    const value = raw[key];
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > hardMax) {
      throw badArgError();
    }
    return value;
  };

  const out = {
    maxObservations: pick("maxObservations", HARD.maxObservations, 1),
    maxBlobs: pick("maxBlobs", HARD.maxBlobs, 1),
    maxTotalBytes: pick("maxTotalBytes", HARD.maxTotalBytes, 1),
    maxEntryBytes: pick("maxEntryBytes", HARD.maxEntryBytes, 1),
    maxTombs: pick("maxTombs", HARD.maxTombs, 0),
    ttlMs: pick("ttlMs", HARD.ttlMax, HARD.ttlMin),
    maxTtlMs: pick("maxTtlMs", HARD.ttlMax, HARD.ttlMin),
  };
  if (out.ttlMs > out.maxTtlMs) throw badArgError();
  return out;
}

export function createObservationStore({ owner, clock = () => Date.now(), limits } = {}) {
  if (!owner || typeof owner !== "object") throw badArgError();
  if (typeof owner.mintCapability !== "function") throw badArgError();
  if (typeof owner.verify !== "function") throw badArgError();

  const cfg = validateLimits(limits);
  const entries = new Map();
  const blobs = new Map();
  const tombs = new Map();
  const blobRefs = new Map();
  let capability = null;
  let closed = false;
  const counters = { evicted: 0 };

  const now = () => {
    let value;
    try {
      value = clock();
    } catch {
      throw badArgError();
    }
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw badArgError();
    if (!Number.isSafeInteger(value)) throw badArgError();
    if (!Number.isFinite(new Date(value).getTime())) throw badArgError();
    if (!Number.isSafeInteger(value + cfg.ttlMs)) throw badArgError();
    return value;
  };

  function authenticate() {
    if (closed) return false;
    try {
      if (capability === null) {
        const minted = owner.mintCapability();
        if (!minted || minted.ok !== true) return false;
        const token = minted.capability;
        if (typeof token !== "string") return false;
        capability = token;
      }
      const verdict = owner.verify(capability);
      return Boolean(verdict && verdict.ok === true);
    } catch {
      return false;
    }
  }

  function entryJson(entry) {
    return utf8(JSON.stringify(entry));
  }

  function blobJson(id) {
    const blob = blobs.get(id);
    return utf8(JSON.stringify({ id: blob.id, text: blob.text, bytes: blob.bytes }));
  }

  function tombJson(tomb) {
    return utf8(JSON.stringify(tomb));
  }

  function totals() {
    let bytes = 0;
    for (const entry of entries.values()) bytes += entryJson(entry);
    for (const id of blobs.keys()) bytes += blobJson(id);
    for (const tomb of tombs.values()) bytes += tombJson(tomb);
    return bytes;
  }

  function safeId(value) {
    return typeof value === "string" && OBS_ID.test(value);
  }

  function dropEntry(obsId, entry, simulate) {
    simulate.entries.delete(obsId);
    const refs = (simulate.refs.get(entry.blobId) ?? 1) - 1;
    if (refs <= 0) {
      simulate.refs.delete(entry.blobId);
      simulate.blobs.delete(entry.blobId);
    } else {
      simulate.refs.set(entry.blobId, refs);
    }
  }

  function trimTombs(simulate, cap) {
    while (simulate.tombs.size > cap) {
      let oldestId = null;
      let oldestExp = Infinity;
      for (const [id, tomb] of simulate.tombs) {
        if (tomb.exp < oldestExp) {
          oldestExp = tomb.exp;
          oldestId = id;
        }
      }
      if (oldestId === null) break;
      simulate.tombs.delete(oldestId);
    }
  }

  function snapshotState() {
    return { entries: new Map(entries), blobs: new Map(blobs), refs: new Map(blobRefs), tombs: new Map(tombs) };
  }

  function markRecent(obsId) {
    const entry = entries.get(obsId);
    if (!entry) return;
    entries.delete(obsId);
    entries.set(obsId, entry);
  }

  function commitState(simulate) {
    entries.clear();
    for (const [id, v] of simulate.entries) entries.set(id, v);
    blobs.clear();
    for (const [id, v] of simulate.blobs) blobs.set(id, v);
    blobRefs.clear();
    for (const [id, v] of simulate.refs) blobRefs.set(id, v);
    tombs.clear();
    for (const [id, v] of simulate.tombs) tombs.set(id, v);
  }

  function simulateTotals(simulate) {
    let bytes = 0;
    for (const entry of simulate.entries.values()) bytes += utf8(JSON.stringify(entry));
    for (const id of simulate.blobs.keys()) {
      const blob = simulate.blobs.get(id);
      bytes += utf8(JSON.stringify({ id: blob.id, text: blob.text, bytes: blob.bytes }));
    }
    for (const tomb of simulate.tombs.values()) bytes += utf8(JSON.stringify(tomb));
    return bytes;
  }

  function liveEntry(obsId, at) {
    if (!safeId(obsId)) return null;
    const entry = entries.get(obsId);
    if (!entry) return null;
    if (at >= entry.exp) return null;
    return entry;
  }

  function purgeAuthorized() {
    const at = now();
    const simulate = snapshotState();
    let changed = false;
    for (const [id, entry] of [...simulate.entries]) {
      if (at >= entry.exp) {
        dropEntry(id, entry, simulate);
        changed = true;
      }
    }
    for (const [id, tomb] of [...simulate.tombs]) {
      if (at >= tomb.exp) {
        simulate.tombs.delete(id);
        changed = true;
      }
    }
    trimTombs(simulate, cfg.maxTombs);
    if (changed) commitState(simulate);
    return at;
  }

  function cloneRecord(entry) {
    const blob = blobs.get(entry.blobId);
    return Object.freeze({
      obsId: entry.id,
      observedAt: entry.ts,
      extractor: entry.ext,
      mode: entry.mode,
      url: entry.url,
      origin: entry.origin,
      title: entry.title,
      tabId: entry.tabId,
      text: blob.text,
      textChars: entry.chars,
      textBytes: entry.bytes,
    });
  }



  function validateInput(input) {
    if (!input || typeof input !== "object" || Array.isArray(input)) return null;
    for (const key of Object.keys(input)) if (!INPUT_KEYS.has(key)) return null;
    if (!READ_ONLY_EXTRACTORS.includes(input.extractor)) return null;
    if (typeof input.text !== "string") return null;
    if (SURROGATE_ALONE.test(input.text)) return null;
    if (input.mode !== undefined && (typeof input.mode !== "string" || input.mode.length > 64)) return null;
    if (input.title !== undefined && (typeof input.title !== "string" || input.title.length > 512)) return null;

    let tabId = null;
    if (input.tabId !== undefined) {
      const value = typeof input.tabId === "string" ? Number(input.tabId) : input.tabId;
      if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) return null;
      tabId = value;
    }

    let url = null;
    let origin = null;
    if (input.url !== undefined) {
      const verdict = validateUrl(input.url);
      if (verdict === null) return null;
      url = input.url;
      origin = verdict.origin;
    }
    return { extractor: input.extractor, mode: input.mode ?? null, title: input.title ?? null, tabId, url, origin };
  }

  function put(input, options = null) {
    if (!authenticate()) return unavailable();
    const meta = validateInput(input);
    if (meta === null) return badArgs();

    // Trusted internal admission mode (crawl). Never reachable from a public
    // tool argument or the bridge: only an in-process caller passes options.
    let noEvict = false;
    let maxAddedBytes = Number.POSITIVE_INFINITY;
    if (options !== null && options !== undefined) {
      if (typeof options !== "object" || Array.isArray(options)) return badArgs();
      for (const key of Object.keys(options)) {
        if (key !== "evict" && key !== "maxAddedBytes") return badArgs();
      }
      if (options.evict === false) noEvict = true;
      else if (options.evict !== undefined && options.evict !== true) return badArgs();
      if (options.maxAddedBytes !== undefined) {
        const bound = options.maxAddedBytes;
        if (typeof bound !== "number" || !Number.isSafeInteger(bound) || bound < 0) return badArgs();
        maxAddedBytes = bound;
      }
    }

    const rawBytes = utf8(input.text);
    if (rawBytes > cfg.maxEntryBytes) return quota();

    const retained = redactText(input.text, Number.POSITIVE_INFINITY);
    const retainedBytes = utf8(retained);
    if (retainedBytes > cfg.maxEntryBytes) return quota();

    const title = meta.title === null ? null : redactText(meta.title, 512);
    let at;
    try {
      at = now();
    } catch {
      return badArgs();
    }
    const obsId = `o1.${randomBytes(16).toString("base64url")}`;
    const blobId = createHash("sha256").update(retained, "utf8").digest("hex");

    const entry = {
      id: obsId,
      ts: new Date(at).toISOString(),
      ext: meta.extractor,
      mode: meta.mode,
      origin: meta.origin,
      url: meta.url,
      title,
      tabId: meta.tabId,
      chars: retained.length,
      bytes: retainedBytes,
      blobId,
      exp: at + cfg.ttlMs,
    };

    const entryBytes = entryJson(entry);
    const blobBytes = utf8(JSON.stringify({ id: blobId, text: retained, bytes: retainedBytes }));
    const entryCost = entryBytes + blobBytes;

    if (entryCost > cfg.maxEntryBytes || entryCost > cfg.maxTotalBytes) return quota();

    const simulatedEntries = new Map(entries);
    const simulatedBlobs = new Map(blobs);
    const simulatedRefs = new Map(blobRefs);
    const simulatedTombs = new Map(tombs);

    for (const [id, existing] of [...simulatedEntries]) {
      if (at >= existing.exp) {
        dropEntry(id, existing, { entries: simulatedEntries, blobs: simulatedBlobs, refs: simulatedRefs });
      }
    }
    for (const [id, tomb] of [...simulatedTombs]) if (at >= tomb.exp) simulatedTombs.delete(id);
    trimTombs({ tombs: simulatedTombs }, cfg.maxTombs);

    const totalsOf = () => {
      let bytes = 0;
      for (const e of simulatedEntries.values()) bytes += utf8(JSON.stringify(e));
      for (const id of simulatedBlobs.keys()) {
        const blob = simulatedBlobs.get(id);
        bytes += utf8(JSON.stringify({ id: blob.id, text: blob.text, bytes: blob.bytes }));
      }
      for (const t of simulatedTombs.values()) bytes += utf8(JSON.stringify(t));
      return bytes;
    };

    let evictions = 0;

    // In no-evict mode the run budget is checked against the exact cost this
    // admission would add *after* the same expiry purge normal put performs.
    // It is decided before any eviction or commit, so a refusal mutates nothing.
    if (noEvict) {
      const addedNow = totalsOf() + entryBytes + (simulatedBlobs.has(blobId) ? 0 : blobBytes);
      const wouldEvict = simulatedEntries.size + 1 > cfg.maxObservations;
      const blobCount = simulatedBlobs.has(blobId) ? simulatedBlobs.size : simulatedBlobs.size + 1;
      const overBytes = addedNow > cfg.maxTotalBytes;
      const overEntry = entryCost > cfg.maxEntryBytes;
      const runCost = entryBytes + (simulatedBlobs.has(blobId) ? 0 : blobBytes);
      const overRunBudget = runCost > maxAddedBytes;
      if (wouldEvict || blobCount > cfg.maxBlobs || overBytes || overEntry || overRunBudget) return quota();
      commitState({ entries: simulatedEntries, blobs: simulatedBlobs, refs: simulatedRefs, tombs: simulatedTombs });
      tombs.clear();
      for (const [id, value] of simulatedTombs) tombs.set(id, value);
      entries.set(obsId, entry);
      if (!blobs.has(blobId)) {
        blobs.set(blobId, { id: blobId, text: retained, bytes: retainedBytes });
        blobRefs.set(blobId, 1);
      } else {
        blobRefs.set(blobId, (blobRefs.get(blobId) ?? 0) + 1);
      }
      return { ok: true, obsId, observedAt: entry.ts, bytes: runCost };
    }

    const oldestFirst = () => {
      const id = simulatedEntries.keys().next();
      return id.done ? null : simulatedEntries.get(id.value);
    };

    const evictOne = () => {
      const victim = oldestFirst();
      if (!victim) return false;
      dropEntry(victim.id, victim, { entries: simulatedEntries, blobs: simulatedBlobs, refs: simulatedRefs });
      simulatedTombs.set(victim.id, { id: victim.id, exp: victim.exp });
      trimTombs({ tombs: simulatedTombs }, cfg.maxTombs);
      evictions += 1;
      return true;
    };

    while (simulatedEntries.size + 1 > cfg.maxObservations) {
      if (!evictOne()) return quota();
    }

    for (;;) {
      const blobCount = simulatedBlobs.has(blobId) ? simulatedBlobs.size : simulatedBlobs.size + 1;
      const totalBytes = totalsOf() + entryBytes + (simulatedBlobs.has(blobId) ? 0 : blobBytes);
      if (blobCount <= cfg.maxBlobs && totalBytes <= cfg.maxTotalBytes) break;
      if (!evictOne()) return quota();
    }

    commitState({ entries: simulatedEntries, blobs: simulatedBlobs, refs: simulatedRefs, tombs: simulatedTombs });

    tombs.clear();
    for (const [id, value] of simulatedTombs) tombs.set(id, value);

    entries.set(obsId, entry);
    if (!blobs.has(blobId)) {
      blobs.set(blobId, { id: blobId, text: retained, bytes: retainedBytes });
      blobRefs.set(blobId, 1);
    } else {
      blobRefs.set(blobId, (blobRefs.get(blobId) ?? 0) + 1);
    }
    counters.evicted += evictions;

    return { ok: true, obsId, observedAt: entry.ts };
  }

  function get(obsId) {
    if (!authenticate()) return unavailable();
    let at;
    try {
      at = purgeAuthorized();
    } catch {
      return badArgs();
    }
    const entry = liveEntry(obsId, at);
    if (!entry) return unavailable();
    markRecent(obsId);
    return { ok: true, record: cloneRecord(entry) };
  }

  function revoke(obsId) {
    if (!authenticate()) return unavailable();
    try {
      purgeAuthorized();
    } catch {
      return badArgs();
    }
    if (!safeId(obsId)) return { ok: true, revoked: 0, scope: "observation" };
    const entry = entries.get(obsId);
    if (!entry) return { ok: true, revoked: 0, scope: "observation" };
    entries.delete(obsId);
    const refs = (blobRefs.get(entry.blobId) ?? 1) - 1;
    if (refs <= 0) {
      blobRefs.delete(entry.blobId);
      blobs.delete(entry.blobId);
    } else {
      blobRefs.set(entry.blobId, refs);
    }
    tombs.set(obsId, { id: obsId, exp: entry.exp });
    trimTombs({ tombs }, cfg.maxTombs);
    return { ok: true, revoked: 1, scope: "observation" };
  }

  function revokeAll() {
    if (!authenticate()) return unavailable();
    const count = entries.size;
    entries.clear();
    blobs.clear();
    blobRefs.clear();
    return { ok: true, revoked: count, scope: "owner" };
  }

  const codecKey = randomBytes(32);

  function cursorFor(obsId, offset) {
    if (!authenticate()) return unavailable();
    let at;
    try {
      at = purgeAuthorized();
    } catch {
      return badArgs();
    }
    const entry = liveEntry(obsId, at);
    if (!entry) return unavailable();
    if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0) return badArgs();
    if (offset > entry.chars) return badArgs();
    let cursor;
    try {
      const codec = createCursorCodec({ key: codecKey });
      cursor = codec.encode({ v: 1, o: obsId, f: offset });
    } catch {
      return badArgs();
    }
    markRecent(obsId);
    return { ok: true, cursor };
  }

  function resolveCursor(token) {
    if (!authenticate()) return unavailable();
    let payload;
    try {
      const codec = createCursorCodec({ key: codecKey });
      payload = codec.decode(token);
    } catch {
      return badArgs();
    }
    let at;
    try {
      at = purgeAuthorized();
    } catch {
      return badArgs();
    }
    const entry = liveEntry(payload.o, at);
    if (!entry) return unavailable();
    if (payload.f > entry.chars) return badArgs();
    markRecent(payload.o);
    return { ok: true, obsId: payload.o, offset: payload.f };
  }

  function close() {
    closed = true;
    entries.clear();
    blobs.clear();
    blobRefs.clear();
    tombs.clear();
    capability = null;
    codecKey.fill(0);
    return { ok: true };
  }

  function stats() {
    return Object.freeze({
      observations: entries.size,
      blobs: blobs.size,
      tombs: tombs.size,
      bytes: closed ? 0 : totals(),
      evicted: counters.evicted,
      closed,
      limits: Object.freeze({ ...cfg }),
    });
  }

  return Object.freeze({
    put,
    get,
    revoke,
    revokeAll,
    cursorFor,
    resolveCursor,
    close,
    stats,
  });
}
