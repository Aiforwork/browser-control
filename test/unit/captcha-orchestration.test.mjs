import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { decidePath, loadPolicy } from "../../scripts/agent-policy.mjs";
import { guardToolCall, toRepoPath } from "../../scripts/lane-guard-core.mjs";
import { checkPlan, checkResearch, runPreflight, PLAN_FILE, RESEARCH_FILE } from "../../scripts/preflight.mjs";
import { SCHEMA, auditEvidence } from "../../scripts/evidence-audit.mjs";
import { laneCanRead, selectFiles } from "../../scripts/context-pack.mjs";
import { parseStatusTabs, statusUsable } from "../../scripts/browser-smoke.mjs";
import { scanLines } from "../../scripts/captcha-diag.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (p) => readFileSync(join(ROOT, p), "utf8");

const targets = ["recaptcha-v2", "xcaptcha-demo", "login-google-xcaptcha"];
const step = (target, name, extra = {}) => ({
  target,
  step: name,
  status: "pass",
  startedAt: "2026-10-31T00:00:00.000Z",
  durationMs: 15,
  evidence: { tokenMask: "abcd****" },
  error: null,
  ...extra,
});
const greenEvidence = () => ({
  schema: SCHEMA,
  mode: "live",
  browser: "oc10f7a8bbd2b8",
  durationMs: 500,
  summary: { pass: true, passed: 3 },
  targets: targets.map((id, i) => ({
    target: id,
    url: "https://example.com/demo",
    status: "pass",
    attempt: 1,
    steps: [step(id, "a"), step(id, "b")].map((s) => ({ ...s, startedAt: `2026-10-31T00:00:0${i}.000Z` })),
  })),
});

test("plan and research satisfy the product preflight", () => {
  const report = runPreflight({ root: ROOT, file: "test/live/captcha-demo-e2e.mjs" });
  assert.equal(report.ok, true, report.problems.join("; "));
  assert.equal(existsSync(join(ROOT, PLAN_FILE)), true);
  assert.equal(existsSync(join(ROOT, RESEARCH_FILE)), true);
  assert.equal(checkResearch(read(RESEARCH_FILE)).ok, true, checkResearch(read(RESEARCH_FILE)).problems.join("; "));
});

test("plan check rejects a missing section", () => {
  const partial = read(PLAN_FILE).replace(/^## Evidence[\s\S]*$/m, "");
  const report = checkPlan(partial);
  assert.equal(report.ok, false);
  assert.match(report.problems.join(" "), /Evidence/);
});

test("green evidence passes the audit", () => {
  const report = auditEvidence(greenEvidence(), { targets, pinned: "oc10f7a8bbd2b8" });
  assert.equal(report.ok, true, JSON.stringify(report.flags));
});

test("audit rejects unmeasured and unmasked steps", () => {
  const noMs = greenEvidence();
  delete noMs.targets[0].steps[0].durationMs;
  assert.ok(auditEvidence(noMs, { targets }).flags.some((f) => f.code === "E_STEP_NO_MS"));

  const token = greenEvidence();
  token.targets[1].steps[0].evidence = { token: ["real", "token", "value"].join("-") };
  assert.ok(auditEvidence(token, { targets }).flags.some((f) => f.code === "E_TOKEN_UNMASKED"));
});

test("audit pins the browser and the summary", () => {
  const wrong = greenEvidence();
  wrong.browser = "oc000";
  assert.ok(auditEvidence(wrong, { targets, pinned: "oc10f7a8bbd2b8" }).flags.some((f) => f.code === "E_BROWSER_MISMATCH"));

  const lying = greenEvidence();
  lying.summary.pass = false;
  assert.ok(auditEvidence(lying, { targets }).flags.some((f) => f.code === "E_SUMMARY"));
});

test("context pack selects lane files and refuses shared ones", () => {
  const policy = loadPolicy(ROOT);
  assert.equal(laneCanRead(policy, "captcha-platform", "test/live/captcha-demo-e2e.mjs").ok, true);
  assert.equal(laneCanRead(policy, "captcha-platform", "lib/tools.js").ok, false);
  const selection = selectFiles(policy, "captcha-platform", ["test/live/captcha-demo-e2e.mjs", "lib/tools.js"]);
  assert.deepEqual(selection.files, ["test/live/captcha-demo-e2e.mjs"]);
  assert.deepEqual(selection.refused.map((r) => r.path), ["lib/tools.js"]);
  assert.equal(decidePath({ policy, lane: "captcha-platform", path: "test/live/captcha-demo-e2e.mjs" }).ok, true);
});

test("smoke helpers read the bridge status", () => {
  assert.equal(parseStatusTabs("Browser: oc1\nTabs: 4"), 4);
  assert.equal(statusUsable("Browser: oc1\nTabs: 4"), true);
  assert.equal(statusUsable("Error: not connected"), false);
});

test("guard blocks the orchestrator from product code", () => {
  const policy = loadPolicy(ROOT);
  const r = guardToolCall({ policy, root: ROOT, tool: "edit", args: { filePath: "test/live/captcha-demo-e2e.mjs", newString: "x" } });
  assert.equal(r.ok, false);
  assert.equal(r.code, "E_ORCHESTRATOR_NO_CODE");
  assert.equal(guardToolCall({ policy, root: ROOT, tool: "edit", fromEnv: true, args: { filePath: "test/live/captcha-demo-e2e.mjs", newString: "x" } }).ok, true);
});

test("guard lets the harness agent edit the planned product file", () => {
  const policy = loadPolicy(ROOT);
  const r = guardToolCall({ policy, root: ROOT, tool: "edit", agent: "captcha-harness-engineer", args: { filePath: "test/live/captcha-demo-e2e.mjs", newString: "await settle();" } });
  assert.equal(r.ok, true, JSON.stringify(r));
});

test("guard keeps the verifier read-only", () => {
  const policy = loadPolicy(ROOT);
  const r = guardToolCall({ policy, root: ROOT, tool: "write", agent: "captcha-eval-verifier", args: { filePath: "agents/captcha/notes.md", content: "x" } });
  assert.equal(r.code, "E_AGENT_READ_ONLY");
});

test("guard refuses destructive commands and secrets everywhere", () => {
  const policy = loadPolicy(ROOT);
  assert.equal(guardToolCall({ policy, root: ROOT, tool: "bash", args: { command: "git push origin main" } }).code, "E_CMD_FORBIDDEN");
  assert.equal(guardToolCall({ policy, root: ROOT, tool: "bash", args: { command: "npm install" } }).code, "E_CMD_FORBIDDEN");
  const key = ["AKIA", "IOSFODNN7EXAMPLE"].join("");
  assert.equal(guardToolCall({ policy, root: ROOT, tool: "write", args: { filePath: "docs/notes.md", content: key } }).code, "E_SECRET_IN_DIFF");
});

test("absolute paths are normalized against the worktree root", () => {
  assert.equal(toRepoPath(ROOT, join(ROOT, "lib", "tools.js")), "lib/tools.js");
  const policy = loadPolicy(ROOT);
  const r = guardToolCall({ policy, root: ROOT, tool: "edit", args: { filePath: join(ROOT, "lib", "tools.js"), newString: "x" } });
  assert.equal(r.code, "E_ORCHESTRATOR_NO_CODE");
});

test("diagnostics keep only the failure lines", () => {
  const lines = Array.from({ length: 900 }, (_, i) => `line ${i}: ok`);
  lines[451] = "FAIL target-2 step=challenge_shot E_PANEL_CLOSED";
  const report = scanLines(lines);
  assert.equal(report.matched, 1);
  assert.ok(report.lines.map((l) => l.text).every((text) => /FAIL|E_/.test(text)));
});

test("captcha agents are generated with thinking max", () => {
  const registry = JSON.parse(read("agents/registry.json"));
  for (const id of ["captcha-harness-engineer", "captcha-eval-verifier"]) {
    const entry = registry.agents.find((a) => a.id === id);
    assert.ok(entry, `${id} missing from registry`);
    assert.equal(entry.model, "opencode/deepseek-v4.1-flash-free");
    assert.equal(entry.variant, "max");
    assert.equal(entry.reasoningEffort, "max");
    assert.ok(existsSync(join(ROOT, ".opencode", "agents", `${id}.md`)));
  }
});

test("Qoder captcha agents run DeepSeek-Flash at max effort", () => {
  for (const id of ["captcha-harness-engineer", "captcha-runtime-engineer", "captcha-eval-verifier"]) {
    const src = read(join(".qoder", "agents", `${id}.md`));
    const frontmatter = src.split("---")[1] ?? "";
    assert.match(frontmatter, /^model: DeepSeek-Flash$/m, `${id} model`);
    assert.match(frontmatter, /^effort: max$/m, `${id} effort`);
  }
});

test("Qoder hook maps agent_type to the captcha lane", () => {
  const hook = join(ROOT, ".qoder", "hooks", "lane-guard.mjs");
  const run = (agent_type, tool_name, tool_input) =>
    spawnSync(process.execPath, [hook], {
      input: JSON.stringify({ agent_type, tool_name, tool_input }),
      encoding: "utf8",
    });
  const lib = run("captcha-harness-engineer", "Edit", { file_path: "lib/tools.js" });
  assert.equal(lib.status, 2);
  assert.match(lib.stderr, /E_PATH_FORBIDDEN/);
  const verifier = run("captcha-eval-verifier", "Write", { file_path: "test/live/captcha-demo-e2e.mjs" });
  assert.equal(verifier.status, 2);
  assert.match(verifier.stderr, /E_AGENT_READ_ONLY/);
  const allowed = run("captcha-harness-engineer", "Edit", { file_path: "test/live/captcha-demo-e2e.mjs" });
  assert.equal(allowed.status, 0);
  const foreign = run("general-purpose", "Edit", { file_path: "test/live/captcha-demo-e2e.mjs" });
  assert.equal(foreign.status, 2);
  assert.match(foreign.stderr, /E_ORCHESTRATOR_NO_CODE/);
  const runtimeLib = run("captcha-runtime-engineer", "Edit", { file_path: "lib/captcha/challenge.mjs" });
  assert.equal(runtimeLib.status, 0);
  const runtimeHarness = run("captcha-runtime-engineer", "Edit", { file_path: "test/live/captcha-demo-e2e.mjs" });
  assert.equal(runtimeHarness.status, 2);
  assert.match(runtimeHarness.stderr, /E_PATH_FORBIDDEN|E_TEST_OWNED/);
});
