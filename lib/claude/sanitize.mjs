// Unicode prompt-injection sanitizer + JS secret scrubber (T7.3).
// ============================================================================
// 1. UNICODE PROMPT INJECTION SANITIZER & JS SECRET SCRUBBER (Claude Parity)
// ============================================================================

const INVISIBLE_CTRL_RE = /[\u034F\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u061C\u115F\u1160\u180E\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\u2066-\u2069\u3164\uFEFF\uFFA0]/g;
const INVISIBLE_IGNORABLE_RE = /[\u2800\p{Default_Ignorable_Code_Point}]/gu;

export function sanitizePromptInjectionText(input) {
  const raw = String(input ?? "");
  if (!raw) return { text: "", sanitizedCount: 0, hadInvisibleChars: false };
  let count = 0;
  const step1 = raw.replace(INVISIBLE_CTRL_RE, () => {
    count++;
    return "\uFFFD";
  });
  const step2 = step1.replace(INVISIBLE_IGNORABLE_RE, () => {
    count++;
    return "\uFFFD";
  });
  const lines = step2.split("\n").filter((line) => {
    const stripped = line.replace(/\uFFFD/g, "").trim();
    return stripped.length > 0 || line.length === 0;
  });
  return {
    text: lines.join("\n"),
    sanitizedCount: count,
    hadInvisibleChars: count > 0,
  };
}

const SENSITIVE_KEY_RE = /password|passwd|token|secret|api[_-]?key|auth|credential|private[_-]?key|access[_-]?key|bearer|oauth|session|client[_-]?secret/i;
const COOKIE_KEY_RE = /^cookies?$/i;
const JWT_VALUE_RE = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g;
const HEX_SECRET_RE = /^[a-f0-9]{32,}$/i;

export function sanitizeJsOutput(value, depth = 0) {
  if (depth > 5) return "[Truncated: Max depth]";
  if (value === null || value === undefined) return value;
  if (typeof value === "boolean" || typeof value === "number") return value;
  if (typeof value === "string") {
    if (JWT_VALUE_RE.test(value.trim())) return value.replace(JWT_VALUE_RE, "[REDACTED_JWT]");
    if (HEX_SECRET_RE.test(value.trim())) return "[REDACTED_HEX_SECRET]";
    if (value.includes("=") && (value.includes(";") || value.includes("&")) && /(?:token|session|auth|sid|jwt|secret|password)=/i.test(value)) {
      return "[BLOCKED: Cookie/query string data]";
    }
    const { text } = sanitizePromptInjectionText(value);
    return text.length > 1000 ? `${text.slice(0, 1000)}...` : text;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 100).map((item) => sanitizeJsOutput(item, depth + 1));
  }
  if (typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (COOKIE_KEY_RE.test(k)) {
        out[k] = "[BLOCKED: Cookie access]";
      } else if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = "[REDACTED_BY_GUARD]";
      } else {
        out[k] = sanitizeJsOutput(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}