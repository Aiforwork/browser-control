import { OBS_ERRORS } from "./obs-contract.mjs";

const KEY = "E_OBS_BAD_ARGS";
const UNAVAILABLE = "E_OBS_UNAVAILABLE";
const TOO_SMALL = "E_OUTPUT_TOO_SMALL";

const ARG_KEYS = new Set(["obsId", "cursor", "maxChars"]);
const READ_EXTRACTORS = new Set(["snapshot", "read_text", "structured_query", "find"]);

const DEFAULT_MAX_CHARS = 8192;
const MIN_MAX_CHARS = 1024;
const MAX_MAX_CHARS = 32768;

const OBS_ID = /^o1\.[A-Za-z0-9_-]{22}$/;

function badArgsError() {
  const error = new Error(OBS_ERRORS.E_OBS_BAD_ARGS);
  error.code = KEY;
  return error;
}

function fail(code) {
  return Object.freeze({ ok: false, error: Object.freeze({ code, message: OBS_ERRORS[code] }) });
}

function isHigh(code) {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLow(code) {
  return code >= 0xdc00 && code <= 0xdfff;
}

function splitsSurrogate(text, offset) {
  if (offset <= 0 || offset >= text.length) return false;
  const prev = text.charCodeAt(offset - 1);
  const next = text.charCodeAt(offset);
  return isHigh(prev) && isLow(next);
}

function validateArgs(args) {
  if (!args || typeof args !== "object" || Array.isArray(args)) return null;
  const keys = Object.keys(args);
  for (const key of keys) if (!ARG_KEYS.has(key)) return null;
  const hasId = Object.prototype.hasOwnProperty.call(args, "obsId");
  const hasCursor = Object.prototype.hasOwnProperty.call(args, "cursor");
  if (hasId === hasCursor) return null;
  if (hasId && (typeof args.obsId !== "string" || OBS_ID.test(args.obsId) === false)) return null;
  if (hasCursor && typeof args.cursor !== "string") return null;

  let maxChars = DEFAULT_MAX_CHARS;
  if (Object.prototype.hasOwnProperty.call(args, "maxChars")) {
    const value = args.maxChars;
    if (typeof value !== "number" || !Number.isSafeInteger(value)) return null;
    if (value < MIN_MAX_CHARS || value > MAX_MAX_CHARS) return null;
    maxChars = value;
  }
  return { obsId: hasId ? args.obsId : null, cursor: hasCursor ? args.cursor : null, maxChars };
}

function metadataOf(record) {
  return {
    obsId: record.obsId,
    observedAt: record.observedAt,
    extractor: record.extractor,
    mode: record.mode ?? null,
    url: record.url ?? null,
    origin: record.origin ?? null,
    title: record.title ?? null,
    tabId: record.tabId ?? null,
  };
}

function buildSuccess(meta, text, offset, totalChars, nextCursor) {
  const nextOffset = offset + text.length;
  const complete = nextOffset === totalChars;
  const payload = {
    ok: true,
    obsId: meta.obsId,
    observedAt: meta.observedAt,
    extractor: meta.extractor,
    mode: meta.mode,
    url: meta.url,
    origin: meta.origin,
    title: meta.title,
    tabId: meta.tabId,
    historical: true,
    untrusted: true,
    currentState: "unknown",
    liveActionRefs: Object.freeze([]),
    text,
    offset,
    nextOffset,
    totalChars,
    truncated: !complete,
    complete,
    progress: nextOffset > offset,
    nextCursor: complete ? null : nextCursor,
    usedChars: 0,
  };
  return payload;
}

function sameOffsetShape(payload, text) {
  const clone = { ...payload, text };
  return clone;
}

function measure(payload) {
  const withCount = { ...payload, usedChars: 0 };
  let guess = JSON.stringify(withCount).length;
  for (let i = 0; i < 6; i += 1) {
    const candidate = JSON.stringify({ ...payload, usedChars: guess }).length;
    if (candidate === guess) return guess;
    guess = candidate;
  }
  return guess;
}

function fitPage({ meta, fullText, offset, maxChars, makeCursor }) {
  const totalChars = fullText.length;
  const remaining = fullText.slice(offset);

  if (remaining.length === 0) {
    const payload = buildSuccess(meta, "", offset, totalChars, null);
    const used = measure(payload);
    if (used > maxChars) return { ok: false, code: TOO_SMALL };
    return { ok: true, payload: { ...payload, usedChars: used } };
  }

  const wholeComplete = buildSuccess(meta, remaining, offset, totalChars, null);
  const wholeUsed = measure(wholeComplete);
  if (wholeUsed <= maxChars) {
    return { ok: true, payload: { ...wholeComplete, usedChars: wholeUsed } };
  }

  const lengths = [];
  for (let len = 1; len < remaining.length; len += 1) {
    if (splitsSurrogate(fullText, offset + len)) continue;
    lengths.push(len);
  }
  if (lengths.length === 0) return { ok: false, code: TOO_SMALL };

  const cache = new Map();

  function attempt(len) {
    if (cache.has(len)) return cache.get(len);
    const nextOffset = offset + len;
    const cursor = makeCursor(nextOffset);
    let outcome;
    if (cursor === null) outcome = { ok: false, code: UNAVAILABLE };
    else if (typeof cursor !== "string") outcome = { ok: false, code: KEY };
    else {
      const payload = buildSuccess(meta, remaining.slice(0, len), offset, totalChars, cursor);
      const used = measure(payload);
      outcome = used <= maxChars
        ? { ok: true, payload: { ...payload, usedChars: used } }
        : { ok: false, code: TOO_SMALL };
    }
    cache.set(len, outcome);
    return outcome;
  }

  let lo = 0;
  let hi = lengths.length - 1;
  let bestIdx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const result = attempt(lengths[mid]);
    if (result.ok === true) {
      bestIdx = mid;
      lo = mid + 1;
    } else if (result.code === UNAVAILABLE || result.code === KEY) {
      return { ok: false, code: result.code };
    } else {
      hi = mid - 1;
    }
  }

  if (bestIdx < 0) {
    const smallest = attempt(lengths[0]);
    if (smallest.ok === true) return { ok: true, payload: smallest.payload };
    if (smallest.code === UNAVAILABLE || smallest.code === KEY) return { ok: false, code: smallest.code };
    return { ok: false, code: TOO_SMALL };
  }

  const chosen = attempt(lengths[bestIdx]);
  if (chosen.ok !== true) return { ok: false, code: chosen.code };
  if (chosen.payload.nextOffset === offset) return { ok: false, code: TOO_SMALL };
  return { ok: true, payload: chosen.payload };
}

export function createObservationView({ store } = {}) {
  if (!store || typeof store !== "object" || typeof store.get !== "function" || typeof store.cursorFor !== "function") {
    throw badArgsError();
  }
  if (typeof store.resolveCursor !== "function") throw badArgsError();

  function makeCursor(obsId, nextOffset) {
    let result;
    try {
      result = store.cursorFor(obsId, nextOffset);
    } catch {
      return null;
    }
    if (!result || result.ok !== true) return null;
    if (typeof result.cursor !== "string") return null;
    return result.cursor;
  }

  function read(args) {
    const parsed = validateArgs(args);
    if (parsed === null) return fail(KEY);

    let obsId = parsed.obsId;
    let offset = 0;

    if (parsed.cursor !== null) {
      let resolved;
      try {
        resolved = store.resolveCursor(parsed.cursor);
      } catch {
        return fail(KEY);
      }
      if (!resolved || typeof resolved !== "object") return fail(KEY);
      if (resolved.ok !== true) {
        const code = resolved.error && resolved.error.code;
        if (code === KEY) return fail(KEY);
        return fail(UNAVAILABLE);
      }
      if (typeof resolved.obsId !== "string" || typeof resolved.offset !== "number") return fail(KEY);
      obsId = resolved.obsId;
      offset = resolved.offset;
    }

    let got;
    try {
      got = store.get(obsId);
    } catch {
      return fail(UNAVAILABLE);
    }
    if (!got || typeof got !== "object") return fail(UNAVAILABLE);
    if (got.ok !== true) {
      const code = got.error && got.error.code;
      if (code === KEY) return fail(KEY);
      return fail(UNAVAILABLE);
    }
    const record = got.record;
    if (!record || typeof record !== "object") return fail(UNAVAILABLE);
    if (typeof record.text !== "string") return fail(UNAVAILABLE);
    if (READ_EXTRACTORS.has(record.extractor) === false) return fail(UNAVAILABLE);

    const fullText = record.text;
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > fullText.length) return fail(KEY);
    if (splitsSurrogate(fullText, offset)) return fail(KEY);

    const meta = metadataOf(record);
    const fitted = fitPage({
      meta,
      fullText,
      offset,
      maxChars: parsed.maxChars,
      makeCursor: (nextOffset) => makeCursor(obsId, nextOffset),
    });
    if (fitted.ok !== true) return fail(fitted.code);

    return Object.freeze(fitted.payload);
  }

  return Object.freeze({ read });
}
