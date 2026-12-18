// test/unit/release.test.mjs — T59: version/count/permission guard
//
// Unit cho phan thuan tuy cua scripts/release.mjs: parse version, doc changelog,
// dem tool, va moi truong hop drift phai fail. Baseline lay tu repo that, sau do
// mutate tung truong de chung minh guard bat dung thu pham.

import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  REQUIRED_PERMISSIONS,
  ROOT,
  buildRelease,
  changelogEntry,
  changelogTestCount,
  changelogVersions,
  compareVersions,
  countTools,
  loadModel,
  parseSemver,
  readmeToolClaims,
  readmeVersionClaim,
  zipNameFor,
} from "../../scripts/release.mjs";
import { validateRelease } from "../../scripts/release-guard.mjs";

const readme = readFileSync(join(ROOT, "README.md"), "utf8");
const version = changelogVersions(readme)[0];
const claim = changelogTestCount(changelogEntry(readme, version));

/** Model hop le: actual test count = claim cua changelog. */
function baseline() {
  const model = loadModel({ root: ROOT, testCount: claim });
  assert.deepEqual(validateRelease(model), [], "repo baseline must be a valid release");
  return model;
}

const codes = (problems) => problems.map((p) => p.code);

// ------------------------------------------------------------------ version

test("parseSemver accepts x.y.z and rejects everything else", () => {
  assert.deepEqual(parseSemver("2.15.0"), { raw: "2.15.0", major: 2, minor: 15, patch: 0 });
  for (const bad of ["2.15", "v2.15.0", "2.15.0-beta", "", null, undefined, "2.15.0.1"]) {
    assert.equal(parseSemver(bad), null, `should reject ${String(bad)}`);
  }
});

test("compareVersions orders semver and refuses invalid input", () => {
  assert.equal(compareVersions("2.15.0", "2.15.0"), 0);
  assert.equal(compareVersions("2.15.0", "2.16.0"), -1);
  assert.equal(compareVersions("2.16.0", "2.15.9"), 1);
  assert.equal(compareVersions("2.15.0", "nope"), null);
});

test("zipNameFor pins the release artifact name to the version", () => {
  assert.equal(zipNameFor("2.15.0"), "opencode-browser-control-v2.15.0.zip");
});

test("changelog versions are newest first and intro version is parsed", () => {
  const fixture = ["# x", "**v2.15.0** adds", "## Changelog", "### 2.15.0", "- a", "### 2.14.0", "- b"].join("\n");
  assert.deepEqual(changelogVersions(fixture), ["2.15.0", "2.14.0"]);
  assert.equal(readmeVersionClaim(fixture), "2.15.0");
  assert.equal(changelogTestCount(changelogEntry(fixture, "2.15.0")), null);
});

test("changelogEntry is bounded to one version and reads the test claim", () => {
  const fixture = ["## Changelog", "### 2.15.0", "- **427 test**, 47 tools", "### 2.14.0", "- **251 test**"].join("\n");
  const entry = changelogEntry(fixture, "2.15.0");
  assert.match(entry, /427 test/);
  assert.doesNotMatch(entry, /251/);
  assert.equal(changelogTestCount(entry), 427);
  assert.equal(changelogTestCount(changelogEntry(fixture, "2.14.0")), 251);
});

// -------------------------------------------------------------------- counts

test("countTools counts registrations and flags duplicates", () => {
  const sources = {
    "lib/a.js": 'TOOLS.set("alpha", {});\nTOOLS.set("beta", {});',
    "lib/b.js": 'registry.set("gamma", {});',
    "lib/c.js": "const x = 1; // helper module, no tool registration here",
  };
  const r = countTools(sources);
  assert.equal(r.count, 3);
  assert.deepEqual(r.names, ["alpha", "beta", "gamma"]);
  assert.equal(r.duplicates, 0);
  assert.equal(countTools({ "lib/d.js": 'TOOLS.set("alpha",1);TOOLS.set("alpha",2);' }).duplicates, 1);
});

test("readmeToolClaims reads only the current release claims", () => {
  const doc = [
    "# x",
    "**v2.40.0** adds 51 tools",
    "**v2.39.18** had 47 tools",
    "## Changelog",
    "### 2.40.0",
    "- 51 tools, 659 tests",
    "### 2.39.18",
    "- 47 tools, 637 tests",
  ].join("\n");
  assert.deepEqual(readmeToolClaims(doc), [51, 51]);
  assert.deepEqual(readmeToolClaims("no claim here"), []);
});

// ------------------------------------------------------------ valid baseline

test("baseline repo model passes every release guard", () => {
  const model = baseline();
  assert.ok(model.toolCount >= 47);
  assert.equal(model.manifest.version, model.pkg.version);
  assert.deepEqual([...model.manifest.permissions].sort(), [...REQUIRED_PERMISSIONS].sort());
  assert.equal(model.shippedFiles.filter((f) => f.startsWith("dist/")).length, 0);
});

// --------------------------------------------------------------- negative set

test("wrong package version fails version agreement", () => {
  const model = baseline();
  const problems = validateRelease({ ...model, pkg: { ...model.pkg, version: "2.14.9" } });
  assert.ok(codes(problems).includes("version"), "expected version drift");
  assert.match(problems.find((p) => p.code === "version").message, /package\.json/);
});

test("wrong changelog top version fails even when package.json agrees", () => {
  const model = baseline();
  const stale = model.readme.replace(
    `### ${model.manifest.version}`,
    "### 0.0.1",
  );
  const problems = validateRelease({ ...model, readme: stale });
  assert.ok(codes(problems).includes("version"));
});

test("wrong README tool count fails", () => {
  const model = baseline();
  const wrong = model.readme.replace(/(\d+)\s+tools?/i, "999 tools");
  assert.notEqual(wrong, model.readme, "fixture must actually change the README");
  const problems = validateRelease({ ...model, readme: wrong });
  assert.ok(codes(problems).includes("tool-count"));
  assert.match(problems.find((p) => p.code === "tool-count").message, /999/);
});

test("stale test count in changelog fails", () => {
  const model = baseline();
  const problems = validateRelease({ ...model, testCount: model.testCount + 1 });
  assert.ok(codes(problems).includes("test-count"));
  assert.match(problems.find((p) => p.code === "test-count").message, /claims \d+ tests; suite has \d+/);
});

test("missing test count in changelog fails", () => {
  const model = baseline();
  const stripped = model.readme.replace(/\*\*\d+ tests?\*\*/gi, "");
  assert.notEqual(stripped, model.readme);
  const problems = validateRelease({ ...model, readme: stripped });
  assert.ok(codes(problems).includes("test-count"));
});

test("a seventh permission fails least privilege", () => {
  const model = baseline();
  const problems = validateRelease({
    ...model,
    manifest: { ...model.manifest, permissions: [...model.manifest.permissions, "scripting"] },
  });
  assert.ok(codes(problems).includes("permissions"));
  assert.match(problems.find((p) => p.code === "permissions").message, /scripting/);
});

test("<all_urls> host permission fails the release", () => {
  const model = baseline();
  const manifest = {
    ...model.manifest,
    permissions: [...model.manifest.permissions],
    host_permissions: ["<all_urls>"],
  };
  const problems = validateRelease({ ...model, manifest, manifestText: JSON.stringify(manifest) });
  assert.ok(codes(problems).includes("permissions"));
  assert.match(
    problems.filter((p) => p.code === "permissions").map((p) => p.message).join("\n"),
    /<all_urls>/,
  );
});

test("dist/ and key material inside the shipped list fail", () => {
  const model = baseline();
  const problems = validateRelease({
    ...model,
    shippedFiles: [...model.shippedFiles, "dist/opencode-browser-control-v2.15.0.zip", "release.pem"],
  });
  const shipped = problems.filter((p) => p.code === "shipped-files").map((p) => p.message);
  assert.equal(shipped.length, 2);
  assert.ok(codes(problems).includes("signature"));
});

test("only the explicit runtime user guides are exempt from the docs ban", () => {
  const model = loadModel({ root: ROOT, testCount: claim });
  const shippedProblems = (files) =>
    validateRelease({ ...model, shippedFiles: files }).filter((p) => p.code === "shipped-files");

  const docs = model.shippedFiles.filter((f) => f.startsWith("docs/"));
  assert.deepEqual(docs, ["docs/MCP-CONNECT.md", "docs/OBSERVATION.md", "docs/PERF-TRACE.md"], "release ships exactly the explicit runtime guides");
  assert.deepEqual(shippedProblems(model.shippedFiles), [], "the explicit runtime guides must be allowed");

  const rejected = [
    "docs/PLAN-BROWSER-UPGRADES.md",
    "docs/release/extension-release.md",
    "docs/OTHER.md",
    "docs/MCP-CONNECT.md.bak",
    "docs/OBSERVATION.md.bak",
    "test/unit/release.test.mjs",
    "dist/opencode-browser-control-v2.15.0.zip",
    "node_modules/left-pad/index.js",
  ];
  for (const name of rejected) {
    const problems = shippedProblems([...model.shippedFiles, name]);
    assert.deepEqual(
      problems.map((p) => p.message),
      [`forbidden file in package: ${name}`],
      `${name} must be rejected by the guard`,
    );
  }
});

test("a credential in a shipped file fails", () => {
  const model = baseline();
  const problems = validateRelease({
    ...model,
    code: { ...model.code, "lib/util.js": 'const token = "sk-abcdefghijklmnopqrstuvwxyz012345";' },
  });
  assert.ok(codes(problems).includes("secrets"));
});

test("release model scans shipped .mjs modules and rejects credentials there", () => {
  const model = baseline();
  assert.ok(model.code["lib/stealth-v2.mjs"], "runtime .mjs must be included in the secret scan");
  const problems = validateRelease({
    ...model,
    code: { ...model.code, "lib/example.mjs": 'const token = "sk-abcdefghijklmnopqrstuvwxyz012345";' },
  });
  assert.ok(codes(problems).includes("secrets"));
});

test("README release section must say unsigned and document verify", () => {
  const model = baseline();
  const withoutUnsigned = model.readme.replace(/unsigned/gi, "clean");
  assert.notEqual(withoutUnsigned, model.readme);
  const problems = validateRelease({ ...model, readme: withoutUnsigned });
  assert.ok(codes(problems).includes("unsigned"));

  const noVerify = model.readme.replace(/npm run release:verify/g, "npm run something");
  assert.ok(codes(validateRelease({ ...model, readme: noVerify })).includes("unsigned"));
});

test("release docs must not tag or publish", () => {
  const model = baseline();
  const problems = validateRelease({
    ...model,
    releasesDoc: `${model.releasesDoc}\n\ngit tag next\n`,
  });
  assert.ok(codes(problems).includes("unsigned"));
  assert.match(problems.find((p) => p.code === "unsigned").message, /tag/);
});

test("missing release docs fail", () => {
  const model = baseline();
  assert.ok(codes(validateRelease({ ...model, releasesDoc: "" })).includes("unsigned"));
});

test("buildRelease writes nothing when the guard reports drift", () => {
  const outDir = mkdtempSync(join(tmpdir(), "occ-guard-"));
  try {
    const result = buildRelease({
      root: ROOT,
      outDir,
      testCount: claim,
      validate: () => [{ code: "version", message: "simulated drift" }],
    });
    assert.equal(result.ok, false);
    assert.equal(result.problems[0].code, "version");
    assert.equal(existsSync(join(outDir, "release-manifest.json")), false);
    assert.equal(existsSync(join(outDir, zipNameFor(version))), false);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});
