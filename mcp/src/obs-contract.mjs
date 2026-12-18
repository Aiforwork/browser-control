export const OBS_ERRORS = Object.freeze({
  E_OBS_BAD_ARGS: "Observation argument is invalid.",
  E_OBS_UNAVAILABLE: "Observation is unavailable.",
  E_OBS_QUOTA: "Observation quota exceeded.",
  E_OUTPUT_TOO_SMALL: "Increase maxChars.",
});

export const MINTED_ACTIONS = Object.freeze(["crawl", "observe", "observe_read", "observe_revoke"]);

export const REJECTED_CALLER_KEYS = Object.freeze(["owner", "ownerSession", "ownerId", "ownerHandle"]);

export const READ_ONLY_EXTRACTORS = Object.freeze(["snapshot", "read_text", "structured_query", "find"]);

export const OBS_ANNOTATIONS = Object.freeze({
  observe: Object.freeze({
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  }),
  observe_read: Object.freeze({
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  }),
  observe_revoke: Object.freeze({
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  }),
  crawl: Object.freeze({
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true,
  }),
});

const MAX_CHARS = Object.freeze({ default: 8192, min: 1024, max: 32768 });

const OBSERVATION_ID_INPUT = Object.freeze({
  type: "string",
  required: true,
  maxLength: 128,
});

const CURSOR_INPUT = Object.freeze({
  type: "string",
  required: false,
  maxLength: 4096,
});

// Two independent axes are declared per action and must not be conflated:
//   `proposed: true`  - the *shape* (input/output) is a frozen contract proposal.
//                       It says nothing about runtime availability and stays true
//                       for every action here, wired or not.
//   `ready`           - the *runtime availability* claim. Only `crawl` declares
//                       it, and it is what the crawl controller gates on.
// An action can therefore be `proposed` and simultaneously advertised and
// callable; readiness is never inferred from `proposed`.
export const ACTION_SPECS = Object.freeze({
  observe: Object.freeze({
    proposed: true,
    input: Object.freeze({
      tabId: Object.freeze({ type: "integer", required: false, min: 0 }),
      extractor: Object.freeze({ type: "enum", required: false, values: READ_ONLY_EXTRACTORS }),
      mode: Object.freeze({ type: "string", required: false, maxLength: 64 }),
      selector: Object.freeze({ type: "string", required: false, maxLength: 2048 }),
      maxChars: Object.freeze({ type: "integer", ...MAX_CHARS }),
    }),
    output: Object.freeze({
      observationId: Object.freeze({ type: "string" }),
      observedAt: Object.freeze({ type: "string" }),
      extractor: Object.freeze({ type: "string" }),
      usedChars: Object.freeze({ type: "integer" }),
      truncated: Object.freeze({ type: "boolean" }),
      totalChars: Object.freeze({ type: "integer" }),
    }),
  }),
  observe_read: Object.freeze({
    proposed: true,
    input: Object.freeze({
      observationId: OBSERVATION_ID_INPUT,
      cursor: CURSOR_INPUT,
      maxChars: Object.freeze({ type: "integer", ...MAX_CHARS }),
    }),
    output: Object.freeze({
      observationId: Object.freeze({ type: "string" }),
      historical: Object.freeze({ type: "boolean", const: true }),
      untrusted: Object.freeze({ type: "boolean", const: true }),
      currentState: Object.freeze({ type: "literal:unknown" }),
      liveActionRefs: Object.freeze({ type: "array", maxItems: 0 }),
      text: Object.freeze({ type: "string" }),
      usedChars: Object.freeze({ type: "integer" }),
      complete: Object.freeze({ type: "boolean" }),
      progress: Object.freeze({ type: "object" }),
      cursor: Object.freeze({ type: "string", nullable: true }),
      observedAt: Object.freeze({ type: "string" }),
    }),
  }),
  observe_revoke: Object.freeze({
    proposed: true,
    input: Object.freeze({
      observationId: Object.freeze({ type: "string", required: false, maxLength: 128 }),
      tabId: Object.freeze({ type: "integer", required: false, min: 0 }),
      browserId: Object.freeze({ type: "string", required: false, maxLength: 128 }),
    }),
    output: Object.freeze({
      revoked: Object.freeze({ type: "integer" }),
      scope: Object.freeze({ type: "enum", values: Object.freeze(["observation", "tab", "owner"]) }),
    }),
  }),
  crawl: Object.freeze({
    proposed: true,
    // Promoted after packaged root guard acceptance (P1-P7 PASS on the clean
    // artifact, exact tab/root-child frame trees, zero denied endpoints).
    // Public end-to-end crawl quality is still measured separately.
    ready: true,
    input: Object.freeze({
      seeds: Object.freeze({ type: "array", maxItems: 16 }),
      allowedOrigins: Object.freeze({ type: "array", maxItems: 16 }),
      pagesPerRun: Object.freeze({ type: "integer", default: 10, min: 1, max: 50 }),
      depth: Object.freeze({ type: "integer", default: 1, min: 0, max: 3 }),
      timeBudgetMs: Object.freeze({ type: "integer", default: 60000, min: 1000, max: 300000 }),
      bytesBudget: Object.freeze({ type: "integer", default: 2097152, min: 65536, max: 16777216 }),
      ratePerSec: Object.freeze({ type: "integer", default: 1, min: 1, max: 5 }),
      concurrency: Object.freeze({ type: "integer", default: 1, min: 1, max: 3 }),
      maxChars: Object.freeze({ type: "integer", ...MAX_CHARS }),
      crawlId: Object.freeze({ type: "string", required: false, maxLength: 64 }),
    }),
    output: Object.freeze({
      pages: Object.freeze({ type: "array" }),
      skipped: Object.freeze({ type: "array" }),
      budgetUsed: Object.freeze({ type: "object" }),
      complete: Object.freeze({ type: "boolean" }),
      cleanup: Object.freeze({ type: "enum", values: Object.freeze(["closed", "quarantined"]) }),
      guard: Object.freeze({ type: "object" }),
    }),
  }),
  crawl_cancel: Object.freeze({
    proposed: true,
    input: Object.freeze({
      crawlId: Object.freeze({ type: "string", required: true, maxLength: 64 }),
    }),
    output: Object.freeze({
      cancelled: Object.freeze({ type: "boolean" }),
    }),
  }),
});

function badArgs() {
  const error = new Error(OBS_ERRORS.E_OBS_BAD_ARGS);
  error.code = "E_OBS_BAD_ARGS";
  return error;
}

export function assertNoCallerOwner(args) {
  if (args === undefined || args === null) return;
  if (typeof args !== "object" || Array.isArray(args)) throw badArgs();
  for (const key of REJECTED_CALLER_KEYS) {
    if (Object.prototype.hasOwnProperty.call(args, key)) throw badArgs();
  }
}

export function getActionSpec(name) {
  if (typeof name !== "string") return null;
  if (!Object.prototype.hasOwnProperty.call(ACTION_SPECS, name)) return null;
  return ACTION_SPECS[name];
}

export function proposeAction(name, args) {
  const spec = getActionSpec(name);
  if (spec === null) return null;
  try {
    assertNoCallerOwner(args);
  } catch (error) {
    return { ok: false, error: { code: error.code, message: OBS_ERRORS.E_OBS_BAD_ARGS } };
  }
  return { ok: true, action: name, proposed: true, annotations: OBS_ANNOTATIONS[name] };
}
