import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  WORKFLOW_MAX_STEPS,
  buildWorkflowScenario,
  isSensitiveHint,
  validateScenario,
} from "../../lib/workflow.js";
import { redactArgs } from "../../lib/trace.js";

function entry(seq, tool, args, extra = {}) {
  return {
    seq,
    at: new Date(0).toISOString(),
    tool,
    clientId: "a",
    tabId: 1,
    args,
    ok: true,
    ms: 1,
    code: null,
    result: null,
    ...extra,
  };
}

/** Trace that `trace.record` would actually produce: text/value/fields are dropped. */
const formTrace = [
  entry(1, "navigate", { url: "https://app.test/login", waitUntil: "load" }),
  entry(2, "set_value", { selector: "#email", value: "[dropped]" }),
  entry(3, "set_value", { selector: "#password", value: "[dropped]" }),
  entry(4, "click", { selector: "#login", waitActionable: true, actionabilityPolicy: "fast" }),
  entry(5, "assert", { selector: "#status", assertState: "text", text: "[dropped]" }),
];

test("workflow export maps a recorded form and never copies password payloads", () => {
  const out = buildWorkflowScenario(formTrace, { name: "login-flow", now: 0 });
  assert.deepEqual(out.valid, []);
  assert.equal(out.scenario.name, "login-flow");
  assert.equal(out.scenario.url, "https://app.test/login");
  assert.equal(out.urlFrom, 1);
  assert.deepEqual(
    out.scenario.steps.map((s) => s.tool),
    ["set_value", "set_value", "click"],
  );
  const [email, password, submit] = out.scenario.steps;
  assert.equal(email.args.selector, "#email");
  assert.equal(email.needsInput, true);
  assert.equal(email.inputKey, "value");
  assert.equal(email.args.value, undefined);
  assert.equal(password.args.selector, "#password");
  assert.equal(password.needsInput, true);
  assert.equal(password.sensitive, true);
  assert.equal(password.args.value, undefined);
  assert.equal(submit.args.selector, "#login");
  assert.equal(submit.args.waitActionable, true);
  assert.equal(submit.args.actionabilityPolicy, "fast");
  assert.equal(out.needsInput, 2);
  assert.equal(out.sensitive, 1);
  const json = JSON.stringify(out);
  for (const leaked of ["hunter2", "secret-value", "[dropped]"]) {
    assert.equal(json.includes(leaked), false, leaked);
  }
  // text assert bi trace drop -> goi y, khong tu bia step assert.
  assert.equal(out.recommendations.length, 1);
  assert.equal(out.recommendations[0].tool, "assert");
  assert.equal(out.recommendations[0].args.selector, "#status");
  assert.equal(out.recommendations[0].args.text, undefined);
  assert.deepEqual(out.recommendations[0].needsInput, ["text"]);
  assert.equal(out.scenario.steps.some((s) => s.tool === "assert"), false);
});

test("exported scenario validates against the runner schema via a temp file", () => {
  const trace = [
    entry(1, "navigate", { url: "https://app.test/login" }),
    entry(2, "set_value", { selector: "#email", value: "[dropped]" }),
    entry(3, "click", { selector: "#login" }),
    entry(4, "assert", { selector: "#status", assertState: "visible", timeoutMs: 2000 }),
  ];
  const out = buildWorkflowScenario(trace, { name: "schema-check" });
  assert.deepEqual(validateScenario(out.scenario), []);
  assert.equal(out.scenario.steps.at(-1).tool, "assert");
  assert.equal(out.scenario.steps.at(-1).args.assertState, "visible");

  const dir = mkdtempSync(join(tmpdir(), "workflow-"));
  const file = join(dir, "recorded.json");
  writeFileSync(file, `${JSON.stringify(out.scenario, null, 2)}\n`);
  const parsed = JSON.parse(readFileSync(file, "utf8"));
  assert.deepEqual(validateScenario(parsed), []);
  assert.ok(Array.isArray(parsed.steps));
  for (const step of parsed.steps) {
    assert.equal(typeof step.tool, "string");
    assert.equal(typeof step.args, "object");
  }
  assert.equal(readFileSync(file, "utf8").includes("[dropped]"), false);
});

test("empty trace is an explicit E_BAD_ARGS error", () => {
  assert.throws(() => buildWorkflowScenario([]), (e) => e.code === "E_BAD_ARGS");
  assert.throws(() => buildWorkflowScenario(null), (e) => e.code === "E_BAD_ARGS");
  assert.throws(
    () => buildWorkflowScenario([entry(1, "snapshot", {})]),
    (e) => e.code === "E_BAD_ARGS" && e.details.skipped.length === 1,
  );
});

test("workflow export respects the 50-step bound and keeps the newest steps", () => {
  const many = Array.from({ length: WORKFLOW_MAX_STEPS + 12 }, (_, i) =>
    entry(i + 1, "click", { selector: `#row-${i}` }),
  );
  const out = buildWorkflowScenario(many);
  assert.equal(out.steps, WORKFLOW_MAX_STEPS);
  assert.equal(out.total, WORKFLOW_MAX_STEPS + 12);
  assert.equal(out.trimmed, 12);
  assert.equal(out.scenario.steps.length, WORKFLOW_MAX_STEPS);
  assert.equal(out.scenario.steps[0].sourceSeq, 13);
  assert.equal(out.scenario.steps.at(-1).sourceSeq, 62);
  assert.match(out.warnings.join("\n"), /maxSteps/);
  assert.deepEqual(validateScenario(out.scenario), []);
});

test("workflow export bounds the serialized size", () => {
  const long = "x".repeat(300);
  const trace = Array.from({ length: 12 }, (_, i) => entry(i + 1, "click", { selector: `#${long}-${i}` }));
  const out = buildWorkflowScenario(trace, { maxChars: 1200 });
  assert.ok(JSON.stringify(out.scenario).length <= 1200);
  assert.ok(out.scenario.steps.length >= 1);
  assert.match(out.warnings.join("\n"), /vuot/);
});

test("ref-only actions become unmapped entries with role/name hints", () => {
  const trace = [
    entry(1, "click", { ref: "e12", healRole: "button", healName: "Save" }),
    entry(2, "click", { selector: "#save" }),
  ];
  const out = buildWorkflowScenario(trace);
  assert.equal(out.scenario.steps.length, 1);
  assert.equal(out.scenario.steps[0].args.selector, "#save");
  assert.equal(out.unmapped.length, 1);
  assert.equal(out.unmapped[0].seq, 1);
  assert.equal(out.unmapped[0].role, "button");
  assert.equal(out.unmapped[0].name, "Save");
  assert.match(out.unmapped[0].reason, /no selector/);
});

test("fill_form keeps only safe fields and marks the rest needsInput", () => {
  const trace = [
    entry(1, "fill_form", {
      fields: [
        { selector: "#email", value: "agent@test.dev" },
        { selector: "#password", value: "[dropped]" },
      ],
    }),
  ];
  const out = buildWorkflowScenario(trace);
  const step = out.scenario.steps[0];
  assert.equal(step.tool, "fill_form");
  assert.equal(step.args.fields[0].selector, "#email");
  assert.equal(step.args.fields[0].value, "agent@test.dev");
  assert.equal(step.args.fields[1].value, undefined);
  assert.equal(step.needsInput, true);
  assert.equal(JSON.stringify(out.scenario).includes("[dropped]"), false);

  const fullyDropped = buildWorkflowScenario([entry(1, "fill_form", { fields: "[dropped]" })]);
  assert.equal(fullyDropped.scenario.steps[0].args.fields, undefined);
  assert.equal(fullyDropped.scenario.steps[0].needsInput, true);
  assert.equal(fullyDropped.scenario.steps[0].inputKey, "fields");
});

test("assertions are copied only when their payload survived", () => {
  const trace = [
    entry(1, "click", { selector: "#load" }),
    entry(2, "assert", { selector: "#status", assertState: "count", expectedCount: 2 }),
    entry(3, "assert", { selector: "#status", assertState: "text", text: "welcome" }),
    entry(4, "assert", { kind: "url", urlPattern: "^https://app\\.test/done$" }),
  ];
  const out = buildWorkflowScenario(trace);
  assert.deepEqual(
    out.scenario.steps.map((s) => s.tool),
    ["click", "assert", "assert", "assert"],
  );
  assert.equal(out.scenario.steps[1].args.expectedCount, 2);
  assert.equal(out.scenario.steps[2].args.text, "welcome");
  assert.equal(out.scenario.steps[3].args.urlPattern, "^https://app\\.test/done$");
  assert.equal(out.recommendations.length, 0);
});

test("B-4: assert attrValue is a payload and never leaves through workflow export", () => {
  const trace = [
    entry(1, "click", { selector: "#pay" }),
    entry(2, "assert", { selector: "#hidden-token", assertState: "attribute", attribute: "value", attrValue: "4111111111111111" }),
    entry(3, "assert", { selector: "#csrf", assertState: "attribute", attribute: "content", attrValue: "csrf-9f8e7d6c5b4a" }),
  ];
  const out = buildWorkflowScenario(trace);
  assert.deepEqual(out.scenario.steps.map((s) => s.tool), ["click"]);
  assert.equal(out.unmapped.length, 2);
  for (const un of out.unmapped) {
    assert.equal(un.needsInput.includes("attrValue"), true);
    assert.equal(un.recommendation.args.attrValue, undefined);
  }
  assert.equal(out.unmapped[0].recommendation.args.attribute, "value", "attribute name is not a secret");
  const json = JSON.stringify(out);
  for (const secret of ["4111111111111111", "csrf-9f8e7d6c5b4a"]) {
    assert.equal(json.includes(secret), false, secret);
  }
});

test("B-4: trace never records assert attrValue", () => {
  const out = redactArgs({ selector: "#csrf", attribute: "content", attrValue: "csrf-secret" });
  assert.equal(out.attrValue, "[dropped]");
  assert.equal(JSON.stringify(out).includes("csrf-secret"), false);
});

test("failed and unrelated trace entries are skipped, sensitive hints detected", () => {
  const trace = [
    entry(1, "snapshot", { maxNodes: 100 }),
    entry(2, "click", { selector: "#go" }, { ok: false, code: "E_STALE_REF" }),
    entry(3, "press_key", { key: "Enter" }),
  ];
  const out = buildWorkflowScenario(trace);
  assert.deepEqual(
    out.scenario.steps.map((s) => s.tool),
    ["press_key"],
  );
  assert.equal(out.skipped.length, 2);
  assert.equal(isSensitiveHint("#password"), true);
  assert.equal(isSensitiveHint("input[name=cc-number]"), true);
  assert.equal(isSensitiveHint("#email"), false);
  assert.equal(isSensitiveHint("button Save"), false);
});
