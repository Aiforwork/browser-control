import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkCommand,
  evaluateChange,
  findSecret,
  formatViolation,
  gatherChanges,
  inferLane,
  isGitWorkTree,
  loadPolicy,
  matchGlob,
  normalizePath,
  parseUnifiedDiff,
  testOwners,
} from "../../scripts/program-guard.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/program-guard.mjs", import.meta.url));
const policy = loadPolicy();
const file = (path, lines = ["+// ok"]) => ({ path, addedLines: lines });
const run = (lane, files, fromEnv = true) => evaluateChange({ policy, lane, files, fromEnv });

test("E2: a directory without .git yields no changes instead of a git exit-2", () => {
  const dir = mkdtempSync(join(tmpdir(), "guard-gitless-"));
  try {
    assert.equal(isGitWorkTree(dir), false, "temp dir is not a work tree");
    assert.deepEqual(gatherChanges({ root: dir, mode: "staged" }), []);
    assert.deepEqual(gatherChanges({ root: dir, mode: "worktree" }), []);
    assert.deepEqual(gatherChanges({ root: dir, mode: "base", base: "HEAD" }), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("E2: the repo itself is still detected as a work tree", (t) => {
  // A zip/`git archive` checkout has no .git; skip rather than lie about it.
  if (!isGitWorkTree()) return t.skip("not a git work tree (zip/archive checkout)");
  assert.equal(isGitWorkTree(), true);
});

test("glob matching is path-aware", () => {
  assert.equal(normalizePath(".\\lib\\human\\pointer.mjs"), "lib/human/pointer.mjs");
  assert.equal(matchGlob("lib/**", "lib/human/pointer.mjs"), true);
  assert.equal(matchGlob("test/*.mjs", "test/a.mjs"), true);
  assert.equal(matchGlob("test/*.mjs", "test/nested/a.mjs"), false);
  assert.equal(matchGlob("skills/**", "skills/human-interaction-e2e/SKILL.md"), true);
  assert.equal(matchGlob("**", "anything/at/all"), true);
});

test("lane allowlist accepts human-eval files", () => {
  for (const path of ["test/live/human-interaction.mjs", "scripts/human-eval.mjs", "test/unit/fail-lines.test.mjs", "docs/human/EVAL.md"]) {
    const r = run("human-eval", [file(path)]);
    assert.equal(r.ok, true, `${path}: ${r.violations.map((v) => v.code).join(",")}`);
  }
});

test("global denylist and foreign ownership still block", () => {
  assert.ok(run("human-pointer", [file("lib/tools.js")]).violations.some((v) => v.code === "E_PATH_FORBIDDEN"));
  assert.ok(run("human-scroll", [file("test/unit/human-pointer.test.mjs")]).violations.some((v) => v.code === "E_TEST_OWNED"));
  assert.ok(run("human-scroll", [file("test/unit/unregistered.test.mjs")]).violations.some((v) => v.code === "E_TEST_NO_OWNER"));
  assert.ok(run("human-scroll", [file("lib/human/pointer.mjs")]).violations.some((v) => v.code === "E_PATH_NOT_ALLOWED"));
});

test("commit limits and integrator consent", () => {
  const four = ["a", "b", "c", "d"].map((n) => file(`docs/human/${n}.md`));
  assert.ok(run("human-research", four).violations.some((v) => v.code === "E_MAX_FILES"));
  const big = [file("docs/human/RESEARCH.md", Array.from({ length: 301 }, (_, i) => `+${i}`))];
  assert.ok(run("human-research", big).violations.some((v) => v.code === "E_MAX_LINES"));
  assert.ok(run("integrator", [file("mcp/src/index.js")], false).violations.some((v) => v.code === "E_INTEGRATOR_ENV"));
  assert.equal(run("integrator", [file("mcp/src/index.js")], true).ok, true);
});

test("900-line fixture yields exactly one secret violation", () => {
  const lines = Array.from({ length: 900 }, (_, i) => `+// token rotation is documented on line ${i + 1}`);
  const fakeKey = ["abcdefghijklmnop", "1234"].join("");
  lines[449] = `+const apiKey = "${fakeKey}";`;
  const r = run("integrator", [file("docs/human/RESEARCH.md", lines)], true);
  assert.equal(r.ok, false);
  assert.equal(r.violations.length, 1, JSON.stringify(r.violations));
  assert.equal(r.violations[0].code, "E_SECRET_IN_DIFF");
  assert.equal(r.lineCount, 900);
  assert.equal(findSecret("const tokenPresent = true;"), null);
  assert.match(formatViolation(r.violations[0]), /^FAIL guard \[E_SECRET_IN_DIFF\]/);
  assert.equal(formatViolation(r.violations[0]).includes("\n"), false);
});

test("command policy denies broad or destructive commands", () => {
  for (const command of ["npm test", "git push origin main", "git commit -m x --no-verify", "git reset --hard", "npx something"]) {
    assert.equal(checkCommand({ policy, lane: "human-eval", command }).ok, false, command);
  }
  for (const command of ["node scripts/human-eval.mjs --self-test", "node --test test/unit/fail-lines.test.mjs", "node test/live/human-interaction.mjs --target all"]) {
    assert.equal(checkCommand({ policy, lane: "human-eval", command }).ok, true, command);
  }
});

test("unified diff parser keeps only added lines per file", () => {
  const diff = [
    "diff --git a/a.mjs b/a.mjs",
    "--- a/a.mjs",
    "+++ b/a.mjs",
    "@@ -0,0 +1,2 @@",
    "+one",
    "+two",
    "diff --git a/b.mjs b/b.mjs",
    "--- a/b.mjs",
    "+++ /dev/null",
    "-gone",
  ].join("\n");
  const parsed = parseUnifiedDiff(diff);
  assert.deepEqual(parsed.get("a.mjs"), ["one", "two"]);
  assert.equal(parsed.has("b.mjs"), false);
});

test("branch name infers the lane", () => {
  assert.equal(inferLane(policy, "feat/human-eval"), "human-eval");
  assert.equal(inferLane(policy, "feat/human-pointer-2"), "human-pointer");
  assert.equal(inferLane(policy, "feature/none"), null);
});

test("worker lanes cannot touch frozen or foreign paths", () => {
  for (const lane of ["human-guard", "human-runtime", "human-mcp", "human-live"]) {
    assert.ok(run(lane, [file("lib/captcha/solver.js")]).violations.some((v) => v.code === "E_PATH_FORBIDDEN"), lane);
    assert.ok(run(lane, [file("../opencode-chrome-extension/lib/tools.js")]).violations.some((v) => v.code === "E_PATH_OUTSIDE_REPO"), lane);
  }
  assert.ok(run("human-guard", [file("lib/human/pointer.mjs")]).violations.some((v) => v.code === "E_PATH_FORBIDDEN"));
});

test("test ownership can be shared with the maintaining lane", () => {
  assert.equal(run("human-runtime", [file("test/unit/human-pointer.test.mjs")]).ok, true);
  assert.ok(run("human-guard", [file("test/unit/human-pointer.test.mjs")]).violations.some((v) => v.code === "E_TEST_OWNED"));
});

test("test ownership accepts a string or an array", () => {
  const path = "test/unit/human-pointer.test.mjs";
  const evalWith = (p, lane) => evaluateChange({ policy: p, lane, files: [file(path)], fromEnv: false });
  const stringPolicy = { ...policy, test_ownership: { [path]: "human-pointer" } };
  assert.equal(evalWith(stringPolicy, "human-pointer").ok, true);
  assert.ok(evalWith(stringPolicy, "human-runtime").violations.some((v) => v.code === "E_TEST_OWNED"));
  const arrayPolicy = { ...policy, test_ownership: { [path]: ["human-pointer", "human-runtime"] } };
  for (const lane of ["human-pointer", "human-runtime"]) assert.equal(evalWith(arrayPolicy, lane).ok, true, lane);
  assert.ok(evalWith(arrayPolicy, "human-guard").violations.some((v) => v.code === "E_TEST_OWNED"));
});

test("lane limits come from the lane entry", () => {
  const five = Array.from({ length: 5 }, (_, i) => file(`docs/human/reports/s${i}.md`, ["+x"]));
  assert.equal(run("human-live", five).ok, true);
  assert.ok(run("human-live", [...five, file("docs/human/reports/s5.md")]).violations.some((v) => v.code === "E_MAX_FILES"));
});

test("CLI refuses a relabelled lane and a bare integrator", () => {
  const env = { ...process.env, AGENT_LANE: "human-guard" };
  const mismatch = spawnSync(process.execPath, [SCRIPT, "--lane", "human-runtime", "--staged"], { encoding: "utf8", env });
  assert.equal(mismatch.status, 1);
  assert.match(mismatch.stderr, /E_LANE_MISMATCH/);
  const bare = spawnSync(process.execPath, [SCRIPT, "--lane", "integrator", "--staged"], { encoding: "utf8", env: { ...process.env, AGENT_LANE: "" } });
  assert.equal(bare.status, 1);
  assert.match(bare.stderr, /E_INTEGRATOR_ENV/);
});

test("test ownership accepts a string or an array", () => {
  const path = "test/unit/human-pointer.test.mjs";
  const evalWith = (p, lane) => evaluateChange({ policy: p, lane, files: [file(path)], fromEnv: false });
  const stringPolicy = { ...policy, test_ownership: { ...policy.test_ownership, [path]: "human-pointer" } };
  assert.equal(evalWith(stringPolicy, "human-pointer").ok, true);
  assert.ok(evalWith(stringPolicy, "human-runtime").violations.some((v) => v.code === "E_TEST_OWNED"));
  const arrayPolicy = { ...policy, test_ownership: { ...policy.test_ownership, [path]: ["human-pointer", "human-runtime"] } };
  assert.equal(evalWith(arrayPolicy, "human-pointer").ok, true);
  assert.equal(evalWith(arrayPolicy, "human-runtime").ok, true);
  assert.ok(evalWith(arrayPolicy, "human-guard").violations.some((v) => v.code === "E_TEST_OWNED"));
  assert.deepEqual(testOwners(arrayPolicy, path), ["human-pointer", "human-runtime"]);
});

test("guard self-test passes", () => {
  const r = spawnSync(process.execPath, [SCRIPT, "--self-test"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^OK guard self-test: \d+ checks/);
});
