import { createHash } from "node:crypto";

export const E_BAD_ARGS = "E_OBS_BAD_ARGS";

const STATIC_BAD_ARGS_MESSAGE = "Observation argument is invalid.";

function badArgs() {
  const error = new Error(STATIC_BAD_ARGS_MESSAGE);
  error.code = E_BAD_ARGS;
  return error;
}

export function isRecord(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

const encoder = new TextEncoder();

export function utf8Bytes(value) {
  return encoder.encode(String(value)).length;
}

export function sha256Hex(value) {
  return createHash("sha256").update(String(value), "utf8").digest("hex");
}

export function boundedString(value, _label, limit) {
  if (typeof value !== "string") throw badArgs();
  if (value.length > limit) throw badArgs();
  return value;
}

export function positiveInteger(value, _label, fallback, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(parsed)) throw badArgs();
  if (parsed < min || parsed > max) throw badArgs();
  return parsed;
}

export function truncateCodePoints(value, limit) {
  const text = String(value);
  if (limit <= 0) return "";
  const points = Array.from(text);
  if (points.length <= limit) return text;
  return points.slice(0, limit).join("");
}

const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;

const TOKEN_PATTERNS = [
  /sk[_-](?:live|test)[_-][A-Za-z0-9_-]{8,}/g,
  /sk-[A-Za-z0-9_-]{12,}/g,
  /gh[pousr]_[A-Za-z0-9_]{8,}/g,
  /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,
];

const ASSIGNMENT = /\b(token|secret|password|passwd|api[-_]?key|authorization|session)\s*[:=]\s*["']?[^\s,;"')]+/gi;

const SENSITIVE_SEGMENT = /^(?:token|secret|password|passwd|api[-_]?key|authorization|session)$/i;
const ASSIGNMENT_SEGMENT = /(?:token|secret|password|passwd|api[-_]?key|authorization|session)\s*[:=]/i;

function redactTokens(value) {
  let text = String(value);
  for (const pattern of TOKEN_PATTERNS) text = text.replace(pattern, "[REDACTED]");
  return text;
}

export function redactText(value, maximum = 8192) {
  let text = redactTokens(String(value ?? ""));
  text = text.replace(ASSIGNMENT, "$1=[REDACTED]");
  text = text.replace(CONTROL_CHARS, "\uFFFD");
  return truncateCodePoints(text, maximum);
}

function decodeRepeatedly(segment) {
  let decoded = segment;
  for (let i = 0; i < 3; i += 1) {
    let next;
    try {
      next = decodeURIComponent(decoded);
    } catch {
      break;
    }
    if (next === decoded) break;
    decoded = next;
  }
  return decoded;
}

function redactPathname(pathname) {
  let redactNext = false;
  return pathname
    .split("/")
    .map((segment) => {
      if (segment === "") return segment;
      const decoded = decodeRepeatedly(segment);
      if (redactNext) {
        redactNext = false;
        return "[REDACTED]";
      }
      if (SENSITIVE_SEGMENT.test(decoded)) {
        redactNext = true;
        return segment;
      }
      if (ASSIGNMENT_SEGMENT.test(decoded)) return "[REDACTED]";
      if (redactTokens(decoded) !== decoded) return "[REDACTED]";
      if (/%[0-9a-f]{2}/i.test(decoded)) return "[REDACTED]";
      return segment;
    })
    .join("/");
}

export function redactUrl(value) {
  let url;
  try {
    url = new URL(String(value).slice(0, 4096));
  } catch {
    return "[url omitted]";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "[url omitted]";
  if (url.username !== "" || url.password !== "") {
    url.username = "";
    url.password = "";
  }
  const pathname = redactPathname(url.pathname);
  const search = url.search
    .split("&")
    .map((pair, index) => {
      if (pair === "") return pair;
      const lead = index === 0 && pair.startsWith("?") ? "?" : "";
      const raw = lead === "?" ? pair.slice(1) : pair;
      if (raw === "") return lead;
      const eq = raw.indexOf("=");
      const name = eq === -1 ? raw : raw.slice(0, eq);
      const decodedName = decodeRepeatedly(name);
      const decodedPair = decodeRepeatedly(raw);
      const nameIsSensitiveKey = SENSITIVE_SEGMENT.test(decodedName);
      const nameIsTokenShaped = redactTokens(decodedName) !== decodedName;
      const redact = nameIsSensitiveKey
        || ASSIGNMENT_SEGMENT.test(decodedPair)
        || redactTokens(decodedPair) !== decodedPair;
      if (redact === false) return `${lead}${raw}`;
      if (eq === -1) return `${lead}[REDACTED]`;
      if (nameIsSensitiveKey) return `${lead}${name}=[REDACTED]`;
      if (nameIsTokenShaped) return `${lead}[REDACTED]=[REDACTED]`;
      return `${lead}${name}=[REDACTED]`;
    })
    .join("&");
  return truncateCodePoints(redactTokens(`${url.origin}${pathname}${search}`), 512);
}

export function canonicalOrigin(value) {
  if (typeof value !== "string") return null;
  if (value.length === 0 || value.length > 2048) return null;
  if (value.includes("*")) return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username !== "" || url.password !== "") return null;
  if (url.hostname === "") return null;
  return url.origin;
}
