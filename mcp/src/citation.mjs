import { OBS_ERRORS, getActionSpec } from "./obs-contract.mjs";

const BAD = "E_OBS_BAD_ARGS";
const UNAVAILABLE = "E_OBS_UNAVAILABLE";
const TOO_SMALL = "E_OUTPUT_TOO_SMALL";

const ARG_KEYS = ["obsId", "spans", "maxChars"];
const SPAN_KEYS = ["start", "end"];
const MAX_SPANS = 8;
const OBS_ID = /^o1\.[A-Za-z0-9_-]{22}$/;

function badArgError() {
  const error = new Error(OBS_ERRORS.E_OBS_BAD_ARGS);
  error.code = BAD;
  return error;
}

function fail(code) {
  return Object.freeze({
    ok: false,
    error: Object.freeze({ code, message: OBS_ERRORS[code] }),
  });
}

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function ownStringKeys(value) {
  return Object.getOwnPropertyNames(value);
}

function hasOnlyKeys(value, allowed) {
  const keys = ownStringKeys(value);
  for (const key of keys) if (allowed.includes(key) === false) return false;
  if (Object.getOwnPropertySymbols(value).length > 0) return false;
  return true;
}

function hasRequiredOwn(value, required) {
  for (const key of required) {
    if (Object.prototype.hasOwnProperty.call(value, key) === false) return false;
  }
  return true;
}

function hasExactKeys(value, required) {
  if (hasOnlyKeys(value, required) === false) return false;
  for (const key of required) if (Object.prototype.hasOwnProperty.call(value, key) === false) return false;
  return true;
}

function readMaxChars(args) {
  const spec = getActionSpec("observe_read");
  const bounds = spec.input.maxChars;
  if (Object.prototype.hasOwnProperty.call(args, "maxChars") === false) return bounds.default;
  const value = args.maxChars;
  if (typeof value !== "number" || Number.isSafeInteger(value) === false) return null;
  if (value < bounds.min || value > bounds.max) return null;
  return value;
}

function readSpans(raw) {
  if (Array.isArray(raw) === false) return null;
  if (raw.length < 1 || raw.length > MAX_SPANS) return null;
  const names = Object.getOwnPropertyNames(raw);
  if (Object.getOwnPropertySymbols(raw).length > 0) return null;
  for (const key of names) {
    if (key === "length") continue;
    if (String(Number(key)) !== key) return null;
    const index = Number(key);
    if (Number.isSafeInteger(index) === false || index < 0 || index >= raw.length) return null;
  }
  const indices = names.filter((key) => key !== "length");
  if (indices.length !== raw.length) return null;
  for (let i = 0; i < raw.length; i += 1) {
    if (Object.prototype.hasOwnProperty.call(raw, i) === false) return null;
  }
  const spans = [];
  for (let i = 0; i < raw.length; i += 1) {
    const row = raw[i];
    if (isPlainObject(row) === false) return null;
    if (hasExactKeys(row, SPAN_KEYS) === false) return null;
    const start = row.start;
    const end = row.end;
    if (typeof start !== "number" || Number.isSafeInteger(start) === false) return null;
    if (typeof end !== "number" || Number.isSafeInteger(end) === false) return null;
    if (start < 0 || end < 0) return null;
    if (start >= end) return null;
    spans.push({ start, end });
  }
  return spans;
}

function validateArgs(args) {
  if (isPlainObject(args) === false) return null;
  if (hasOnlyKeys(args, ARG_KEYS) === false) return null;
  if (hasRequiredOwn(args, ["obsId", "spans"]) === false) return null;
  const obsId = args.obsId;
  if (typeof obsId !== "string" || OBS_ID.test(obsId) === false) return null;
  const spans = readSpans(args.spans);
  if (spans === null) return null;
  const maxChars = readMaxChars(args);
  if (maxChars === null) return null;
  return { obsId, spans, maxChars };
}

function isHigh(code) {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLow(code) {
  return code >= 0xdc00 && code <= 0xdfff;
}

function splitsSurrogate(text, offset) {
  if (offset <= 0 || offset >= text.length) return false;
  return isHigh(text.charCodeAt(offset - 1)) && isLow(text.charCodeAt(offset));
}

function buildPayload(record, spans) {
  const text = record.text;
  const citations = [];
  for (let i = 0; i < spans.length; i += 1) {
    const span = spans[i];
    const quote = text.slice(span.start, span.end);
    citations.push(
      Object.freeze({
        index: i,
        start: span.start,
        end: span.end,
        quote,
        quoteChars: quote.length,
      }),
    );
  }
  return {
    ok: true,
    obsId: record.obsId,
    historical: true,
    untrusted: true,
    currentState: "unknown",
    liveActionRefs: Object.freeze([]),
    urlObserved: record.url ?? null,
    originObserved: record.origin ?? null,
    observedAt: record.observedAt,
    extractor: record.extractor,
    citations: Object.freeze(citations),
    usedChars: 0,
  };
}

function measure(payload) {
  let guess = JSON.stringify({ ...payload, usedChars: 0 }).length;
  for (let i = 0; i < 8; i += 1) {
    const candidate = JSON.stringify({ ...payload, usedChars: guess }).length;
    if (candidate === guess) return guess;
    guess = candidate;
  }
  return guess;
}

export function createCitationReader({ store } = {}) {
  if (store === null || typeof store !== "object") throw badArgError();
  if (typeof store.get !== "function") throw badArgError();

  function cite(args) {
    let parsed;
    try {
      parsed = validateArgs(args);
    } catch {
      return fail(BAD);
    }
    if (parsed === null) return fail(BAD);

    let got;
    try {
      got = store.get(parsed.obsId);
    } catch {
      return fail(UNAVAILABLE);
    }
    if (got === null || typeof got !== "object") return fail(UNAVAILABLE);
    if (got.ok !== true) return fail(UNAVAILABLE);
    const record = got.record;
    if (record === null || typeof record !== "object") return fail(UNAVAILABLE);
    const text = record.text;
    if (typeof text !== "string") return fail(UNAVAILABLE);

    for (const span of parsed.spans) {
      if (span.end > text.length) return fail(BAD);
      if (splitsSurrogate(text, span.start)) return fail(BAD);
      if (splitsSurrogate(text, span.end)) return fail(BAD);
    }

    const payload = buildPayload(record, parsed.spans);
    const used = measure(payload);
    if (used > parsed.maxChars) return fail(TOO_SMALL);
    if (used !== JSON.stringify({ ...payload, usedChars: used }).length) return fail(TOO_SMALL);

    return Object.freeze({ ...payload, usedChars: used });
  }

  return Object.freeze({ cite });
}
