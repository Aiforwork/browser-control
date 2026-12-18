// Classify a JS exception raised *inside the page*.
//
// A page exception is not an extension bug. Reporting it as E_INTERNAL with the
// generic "goi snapshot hoac audit diagnostics" hint sends the agent into a loop
// that can never succeed: `TypeError: Failed to fetch` comes from CORS/DNS/TLS
// at the target server, which snapshot/audit cannot change (see the CORS entry
// in docs/ERRORS.md and README "Loi co ma").
//
// Root cause and recovery text live in lib/errors.js so there is one source of
// truth; this module only maps the CDP shape to a code plus diagnosable details.
import { E, ToolError } from "./errors.js";

/** Fetch failed at the network/CORS layer (the browser hides the real reason). */
const NETWORK_RE =
  /failed to fetch|networkerror|network request failed|load failed|err_failed|err_cors|cors|blocked by cors policy|cross-origin|preflight/i;
/** Protected page: evaluate itself is refused by the browser. */
const BLOCKED_RE = /cannot access a chrome|chrome:\/\/|edge:\/\//i;
/** Console lines that explain a blocked request (DevTools logs CORS here). */
const RELATED_RE = /cors|access-control|failed to load resource|net::err_|blocked by|refused to connect/i;

function clip(v, max = 400) {
  const s = String(v ?? "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}

/**
 * CDP omits `exceptionDetails.url` for most Runtime.evaluate exceptions, so the
 * throwing frame only exists in the stack text. Prefer a named frame over the
 * `<anonymous>` evaluate wrapper, which is the least useful place to look.
 */
function frameSource(stack, fallbackUrl) {
  const field = clip(fallbackUrl ?? "", 300);
  if (field && !field.startsWith("<anonymous>")) return field;
  const frames = String(stack ?? "").match(/(?:https?|chrome-extension):\/\/[^\s)]+/g) ?? [];
  return clip(frames.find((u) => !/\/<anonymous>$/.test(u)) ?? frames[0] ?? field, 300) || null;
}

/** Turn a CDP `exceptionDetails` object into a plain, JSON-safe record. */
export function pageErrorDetails(exceptionDetails = {}, { expression = "", tabId = null } = {}) {
  const ex = exceptionDetails?.exception ?? {};
  const raw = String(ex.description ?? ex.unserializableValue ?? ex.value ?? exceptionDetails?.text ?? "JS exception");
  const summary = raw.split("\n")[0].trim() || "JS exception";
  // Prefer a real class name; fall back to the "NameError:" prefix of the text.
  const name = String(ex.className || "").trim() || /^([A-Za-z_$][\w$]*Error)\b/.exec(summary)?.[1] || "Error";
  const message = summary.startsWith(`${name}:`) ? summary.slice(name.length + 1).trim() : summary;
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) + 1 : null);
  // Key order matters: lib/last-error.js keeps only the first 8 keys for the
  // popup banner, so the diagnosable fields must come before `summary`/`stack`.
  return {
    name,
    message,
    source: frameSource(raw, exceptionDetails?.url),
    line: num(exceptionDetails?.lineNumber),
    column: num(exceptionDetails?.columnNumber),
    pageUrl: null,
    relatedConsole: null,
    tabId: Number.isFinite(Number(tabId)) ? Number(tabId) : null,
    summary,
    stack: clip(raw.includes("\n") ? raw.slice(raw.indexOf("\n") + 1) : "", 1200) || null,
    expression: clip(expression, 240) || null,
  };
}

/** Console lines that explain why a request failed, newest-last. */
export function relatedNetworkConsole(entries = [], { limit = 3 } = {}) {
  const out = [];
  for (let i = entries.length - 1; i >= 0 && out.length < limit; i--) {
    const text = clip(entries[i]?.text ?? "", 300);
    if (text && RELATED_RE.test(text)) out.push({ level: clip(entries[i]?.level ?? "", 16) || "error", text });
  }
  return out.reverse();
}

/**
 * Best-effort tab URL for the error details. A missing chrome API or a closed
 * tab must never replace the real diagnosis, so this always resolves to a value
 * (`null` on failure) instead of throwing.
 */
export async function pageUrlFor(tabId) {
  try {
    const tab = await globalThis.chrome?.tabs?.get?.(Number(tabId));
    return clip(tab?.url ?? "", 300) || null;
  } catch {
    return null;
  }
}

/** Map a parsed page error to a code. why/hint come from lib/errors.js. */
export function classifyPageError(d = {}) {
  const probe = `${d.name ?? ""} ${d.message ?? ""} ${d.source ?? ""}`;
  if (BLOCKED_RE.test(probe)) return E.BLOCKED_PAGE;
  if (NETWORK_RE.test(probe)) return E.NETWORK_BLOCKED;
  if (/^SyntaxError$/.test(d.name ?? "")) return E.BAD_ARGS;
  return E.PAGE_ERROR;
}

/**
 * Build the ToolError for a page exception.
 * `console` (recent entries) and `pageUrl` make a network failure diagnosable.
 */
export function pageToolError(exceptionDetails, ctx = {}) {
  const details = pageErrorDetails(exceptionDetails, ctx);
  const code = classifyPageError(details);
  details.pageUrl = clip(ctx.pageUrl ?? "", 300) || null;
  if (code === E.NETWORK_BLOCKED) {
    const related = relatedNetworkConsole(Array.isArray(ctx.console) ? ctx.console : []);
    if (related.length) details.relatedConsole = related.map((r) => r.text);
  } else {
    delete details.relatedConsole;
  }
  // Only the malformed-expression case needs wording the shared table lacks.
  const hint = code === E.BAD_ARGS ? "Sua `expression`: gui mot bieu thuc hop le, hoac boc trong (()=>{ ... })()." : undefined;
  return new ToolError(code, `Trang nem loi: ${details.summary}`, { hint, details });
}

export const __test = { NETWORK_RE, BLOCKED_RE };
