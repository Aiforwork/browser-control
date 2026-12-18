import test from "node:test";
import assert from "node:assert/strict";

const {
  MINTED_ACTIONS,
  REJECTED_CALLER_KEYS,
  READ_ONLY_EXTRACTORS,
  OBS_ANNOTATIONS,
  OBS_ERRORS,
  ACTION_SPECS,
  getActionSpec,
  proposeAction,
  assertNoCallerOwner,
} = await import("../src/obs-contract.mjs");

test("contract is data-only and declares four proposed actions", () => {
  assert.deepEqual([...MINTED_ACTIONS].sort(), ["crawl", "observe", "observe_read", "observe_revoke"]);
  for (const name of MINTED_ACTIONS) {
    const spec = getActionSpec(name);
    // `proposed` marks the frozen *shape* proposal, not runtime availability.
    // It stays true even for a wired, readiness-promoted action.
    assert.equal(spec.proposed, true, `${name} shape must stay a frozen proposal`);
    assert.equal(typeof spec.input, "object");
    assert.equal(typeof spec.output, "object");
  }
  // Readiness is a separate axis: no action may leave it implicit other than
  // `crawl`, and no action may be advertised as ready through `proposed`.
  for (const name of Object.keys(ACTION_SPECS)) {
    if (name === "crawl") continue;
    assert.equal(Object.prototype.hasOwnProperty.call(ACTION_SPECS[name], "ready"), false,
      `${name} must not carry a readiness flag it does not own`);
  }
});

test("unknown action returns null rather than throwing", () => {
  assert.equal(getActionSpec("observe_write"), null);
  assert.equal(getActionSpec(""), null);
  assert.equal(getActionSpec(undefined), null);
  assert.equal(proposeAction("nope"), null);
});

test("proposeAction rejects any caller-supplied owner material", () => {
  assert.equal(REJECTED_CALLER_KEYS.length > 0, true, "rejection list must not be empty");
  for (const key of REJECTED_CALLER_KEYS) {
    const result = proposeAction("observe_read", { [key]: "x" });
    assert.equal(result.ok, false);
    assert.equal(result.error.code, "E_OBS_BAD_ARGS");
    assert.equal(result.error.message.includes(String(key)), false, "error must not echo the key");
  }
  assert.equal(proposeAction("observe_read", {}).ok, true);
  assert.equal(proposeAction("observe_read", undefined).ok, true);
});

test("assertNoCallerOwner throws static non-enumerating error", () => {
  assert.throws(
    () => assertNoCallerOwner({ ownerSession: "abc" }),
    (e) => e.code === "E_OBS_BAD_ARGS" && e.message === OBS_ERRORS.E_OBS_BAD_ARGS,
  );
  assert.throws(
    () => assertNoCallerOwner({ owner: "abc" }),
    (e) => e.code === "E_OBS_BAD_ARGS" && !e.message.includes("owner"),
  );
  assert.doesNotThrow(() => assertNoCallerOwner({}));
});

test("crawl is not read-only; revoke is not read-only but idempotent", () => {
  assert.equal(OBS_ANNOTATIONS.crawl.readOnlyHint, false);
  assert.equal(OBS_ANNOTATIONS.observe_revoke.readOnlyHint, false);
  assert.equal(OBS_ANNOTATIONS.observe_revoke.idempotentHint, true);
  assert.equal(OBS_ANNOTATIONS.observe.readOnlyHint, true);
  assert.equal(OBS_ANNOTATIONS.observe_read.readOnlyHint, true);
  assert.equal(OBS_ANNOTATIONS.crawl.destructiveHint, false);
  assert.equal(OBS_ANNOTATIONS.observe.destructiveHint, false);
});

test("read-only extractor allowlist excludes generic evaluate and any write path", () => {
  for (const forbidden of ["evaluate", "cdp_raw", "click", "type", "set_value", "submit", "navigate"]) {
    assert.equal(READ_ONLY_EXTRACTORS.includes(forbidden), false, `${forbidden} must not be allowed`);
  }
  for (const allowed of ["snapshot", "read_text", "structured_query", "find"]) {
    assert.equal(READ_ONLY_EXTRACTORS.includes(allowed), true, `${allowed} must be allowed`);
  }
  assert.equal(Object.isFrozen(READ_ONLY_EXTRACTORS), true);
  assert.equal(Object.isFrozen(MINTED_ACTIONS), true);
});

test("error table is static, has no interpolation placeholders", () => {
  for (const [code, message] of Object.entries(OBS_ERRORS)) {
    assert.match(code, /^E_(?:OBS_)?[A-Z_]+$/, `unexpected code shape: ${code}`);
    assert.equal(typeof message, "string");
    assert.equal(message.includes("${"), false);
    assert.equal(message.length > 0, true);
  }
  assert.equal(OBS_ERRORS.E_OBS_UNAVAILABLE, "Observation is unavailable.");
});

test("input specs bound maxChars and forbid owner fields", () => {
  const read = getActionSpec("observe_read");
  assert.equal(read.input.maxChars.default, 8192);
  assert.equal(read.input.maxChars.min, 1024);
  assert.equal(read.input.maxChars.max, 32768);
  for (const name of MINTED_ACTIONS) {
    const spec = getActionSpec(name);
    for (const key of REJECTED_CALLER_KEYS) {
      assert.equal(Object.prototype.hasOwnProperty.call(spec.input, key), false, `${name} must not accept ${key}`);
    }
  }
});

test("B3: E_OUTPUT_TOO_SMALL is the frozen planned code; legacy E_OBS_ key is absent", () => {
  assert.equal(OBS_ERRORS.E_OUTPUT_TOO_SMALL, "Increase maxChars.");
  assert.equal(Object.prototype.hasOwnProperty.call(OBS_ERRORS, "E_OBS_OUTPUT_TOO_SMALL"), false);
  assert.equal(Object.keys(OBS_ERRORS).includes("E_OBS_OUTPUT_TOO_SMALL"), false);
  for (const [code, message] of Object.entries(OBS_ERRORS)) {
    assert.match(code, /^E_[A-Z_]+$/);
    assert.equal(typeof message, "string");
    assert.equal(message.length > 0, true);
    assert.equal(message.includes("${"), false);
  }
});

test("crawl readiness is an explicit boolean and cancel is not gated by it", () => {
  // Promotion is a deliberate contract value, not an implicit default: the
  // consumers read `ready === true`. Keep it a real boolean so a typo cannot
  // silently open the public path.
  assert.equal(typeof ACTION_SPECS.crawl.ready, "boolean");
  assert.equal(ACTION_SPECS.crawl.ready, true);
  // The withdrawn not-ready reason must not linger as a contradictory field.
  assert.equal(Object.prototype.hasOwnProperty.call(ACTION_SPECS.crawl, "notReadyReason"), false);
  // `crawl_cancel` is owner-scoped lifecycle control: it carries no readiness
  // flag of its own and must never be gated by the crawl run gate.
  assert.equal(Object.prototype.hasOwnProperty.call(ACTION_SPECS.crawl_cancel, "ready"), false);
  assert.equal(ACTION_SPECS.crawl_cancel.input.crawlId.required, true);
});

test("output shape declares provenance and untrusted markers", () => {
  const read = getActionSpec("observe_read");
  for (const field of ["observationId", "historical", "untrusted", "currentState", "liveActionRefs", "usedChars", "complete"]) {
    assert.equal(Object.prototype.hasOwnProperty.call(read.output, field), true, `observe_read.output missing ${field}`);
  }
  assert.equal(ACTION_SPECS.observe_read.output.historical.const, true);
  assert.equal(ACTION_SPECS.observe_read.output.currentState.type, "literal:unknown");
  assert.equal(ACTION_SPECS.observe_read.output.untrusted.const, true);
});
