// test/unit/captcha-governance.test.mjs — backend lane guard (P0).
//
// These tests pin the enforcement rules, not the prompt text: a lane must not
// be able to commit a forbidden path, a foreign test, a secret, or an
// oversized change set just because the agent believes it is allowed.
//
// No git, no network, no Chrome: evaluateChange() is pure.

import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluateChange,
  findLane,
  inferLane,
  loadPolicy,
  matchGlob,
  normalizePath,
  parseUnifiedDiff,
  formatViolation,
} from "../../scripts/agent-policy.mjs";

const policy = loadPolicy();
const file = (path, addedLines = ["// change"]) => ({ path, addedLines });
const check = (lane, files, fromEnv = true) => evaluateChange({ policy, lane, files, fromEnv });
const codes = (result) => result.violations.map((v) => v.code);

test("governance: manifest defines 4 lanes, limits and a global denylist", () => {
  assert.deepEqual(policy.lanes.map((l) => l.id).sort(), ["captcha-platform", "captcha-research", "captcha-runtime", "integrator"]);
  assert.equal(policy.limits.maxFilesPerCommit, 3);
  assert.equal(policy.limits.maxLinesPerCommit, 300);
  assert.ok(policy.global_deny.includes("lib/tools.js"));
  assert.ok(policy.global_deny.includes("package.json"));
  for (const id of ["captcha-platform", "captcha-runtime"]) assert.ok(findLane(policy, id), `${id} missing`);
});

test("governance: forbidden file is rejected with a single actionable line", () => {
  const result = check("captcha-platform", [file("lib/tools.js")]);
  assert.equal(result.ok, false);
  assert.ok(codes(result).includes("E_PATH_FORBIDDEN"));
  const line = formatViolation(result.violations[0]);
  assert.match(line, /^FAIL guard \[E_PATH_FORBIDDEN\] lib\/tools\.js: .+ \| fix: .+$/);
  assert.equal(line.split("\n").length, 1, "default failure output must stay one line");
});

test("governance: lane-allowed file is accepted", () => {
  const result = check("captcha-platform", [file("scripts/captcha-diag.mjs")]);
  assert.deepEqual(codes(result), []);
  assert.equal(result.ok, true);
  assert.equal(result.fileCount, 1);
});

test("governance: path outside the lane is rejected", () => {
  const result = check("captcha-platform", [file("lib/captcha/challenge.mjs")]);
  assert.equal(result.ok, false);
  assert.ok(codes(result).includes("E_PATH_FORBIDDEN") || codes(result).includes("E_PATH_NOT_ALLOWED"));
});

test("governance: runtime cannot edit the platform tests", () => {
  const result = check("captcha-runtime", [file("test/unit/captcha-governance.test.mjs")]);
  assert.equal(result.ok, false);
  assert.deepEqual(codes(result), ["E_TEST_OWNED"]);
  assert.match(result.violations[0].message, /owned by captcha-platform/);
});

test("governance: platform cannot edit the runtime test", () => {
  const result = check("captcha-platform", [file("test/unit/captcha-2captcha.test.mjs")]);
  assert.deepEqual(codes(result), ["E_TEST_OWNED"]);
});

test("governance: unregistered test file is rejected", () => {
  const result = check("captcha-platform", [file("test/unit/captcha-new.test.mjs")]);
  assert.deepEqual(codes(result), ["E_TEST_NO_OWNER"]);
});

test("governance: secret-looking added line is rejected", () => {
  const fakeKey = ["AKIA", "IOSFODNN7EXAMPLE"].join("");
  const result = check("captcha-platform", [file("scripts/captcha-eval.mjs", [`const k = "${fakeKey}";`])]);
  assert.deepEqual(codes(result), ["E_SECRET_IN_DIFF"]);
  assert.match(result.violations[0].message, /SECRET_/);
});

test("governance: placeholder and env reads are not treated as secrets", () => {
  const result = check("captcha-platform", [
    file("scripts/captcha-eval.mjs", [
      'const key = process.env.TWOCAPTCHA_API_KEY;',
      'const masked = "****";',
      'const hint = "";',
    ]),
  ]);
  assert.deepEqual(codes(result), []);
});

test("governance: clean diff is accepted and counted", () => {
  const result = check("captcha-platform", [file("docs/captcha/EVAL.md", ["# Eval", "run it"])]);
  assert.equal(result.ok, true);
  assert.equal(result.lineCount, 2);
});

test("governance: commit budget rejects 4 files and 301 lines", () => {
  const many = ["a", "b", "c", "d"].map((n) => file(`docs/captcha/${n}.md`));
  assert.ok(codes(check("captcha-platform", many)).includes("E_MAX_FILES"));
  const long = [file("docs/captcha/EVAL.md", Array.from({ length: 301 }, (_, i) => `line ${i}`))];
  assert.ok(codes(check("captcha-platform", long)).includes("E_MAX_LINES"));
});

test("governance: integrator bypass requires an explicit AGENT_LANE", () => {
  assert.ok(codes(check("integrator", [file("lib/os-matrix.mjs")], false)).includes("E_INTEGRATOR_ENV"));
  const allowed = check("integrator", [file("lib/os-matrix.mjs")], true);
  assert.deepEqual(codes(allowed), [], "explicit integrator may touch a shared file");
  assert.deepEqual(codes(check("integrator", [file("lib/tools.js")], true)), ["E_PATH_FORBIDDEN"], "frozen lib/tools.js stays denied even for integrator");
});

test("governance: unknown lane fails closed", () => {
  const result = check("captcha-ghost", [file("docs/captcha/EVAL.md")]);
  assert.deepEqual(codes(result), ["E_LANE_UNKNOWN"]);
});

test("governance: lane inference follows the branch name", () => {
  assert.equal(inferLane(policy, "feat/captcha-platform"), "captcha-platform");
  assert.equal(inferLane(policy, "captcha-runtime"), "captcha-runtime");
  assert.equal(inferLane(policy, "main"), null);
});

test("governance: glob rules", () => {
  assert.equal(matchGlob("lib/**", "lib/captcha/x.mjs"), true);
  assert.equal(matchGlob("lib/**", "libs/x.mjs"), false);
  assert.equal(matchGlob("**/*.pem", "certs/a.pem"), true);
  assert.equal(matchGlob("agents/captcha/**", "agents/captcha/lanes.json"), true);
  assert.equal(normalizePath(".\\agents\\captcha\\lanes.json"), "agents/captcha/lanes.json");
});

test("governance: unified diff parser extracts added lines only", () => {
  const parsed = parseUnifiedDiff(
    ["diff --git a/x.mjs b/x.mjs", "--- a/x.mjs", "+++ b/x.mjs", "@@ -1,0 +1,2 @@", "+one", "+two", "-gone"].join("\n"),
  );
  assert.deepEqual(parsed.get("x.mjs"), ["one", "two"]);
});
