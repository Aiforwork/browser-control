import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { TOOL_NAMES } from "../../lib/protocol.js";
import { shippedFiles } from "../../scripts/release.mjs";

const checker = () => import("../../scripts/check-tool-registry.mjs");

test("runtime registry checker verifies actual registered protocol handlers", async () => {
  const { checkToolRegistry } = await checker();
  const report = checkToolRegistry();
  assert.equal(report.ok, true);
  assert.equal(report.toolCount, TOOL_NAMES.length);
  assert.equal(report.toolCount, 100);
  assert.deepEqual(report.missing, []);
  assert.deepEqual(report.extra, []);
  assert.deepEqual(report.invalid, []);
});

test("runtime registry checker rejects an orphaned perf_trace registration", async () => {
  const { checkToolRegistry } = await checker();
  let registered = false;
  const report = checkToolRegistry({ register(...args) {
    registerTools(...args);
    registered = TOOLS.has("perf_trace");
    TOOLS.delete("perf_trace");
  } });
  assert.equal(registered, true);
  assert.equal(report.ok, false);
  assert.deepEqual(report.missing, ["perf_trace"]);
  assert.equal(report.toolCount, 99);
  assert.deepEqual(report.extra, []);
});

test("runtime registry checker rejects undeclared and non-callable handlers", async () => {
  const { checkToolRegistry } = await checker();
  const report = checkToolRegistry({ register(...args) {
    registerTools(...args);
    TOOLS.set("fixture_orphan", () => {});
    TOOLS.set("snapshot", null);
  } });
  assert.equal(report.ok, false);
  assert.deepEqual(report.extra, ["fixture_orphan"]);
  assert.deepEqual(report.invalid, ["snapshot"]);
});

test("release packaging refuses a missing imported MCP runtime component", () => {
  const root = mkdtempSync(join(tmpdir(), "oc-release-import-"));
  try {
    for (const path of ["lib", "icons", "mcp/src"]) mkdirSync(join(root, path), { recursive: true });
    writeFileSync(join(root, "mcp/package.json"), "{}\n");
    writeFileSync(join(root, "mcp/package-lock.json"), "{}\n");
    writeFileSync(join(root, "mcp/src/index.js"), 'import "./perf-insights-controller.js";\n');
    assert.throws(() => shippedFiles(root), /MCP runtime dependency/);
    writeFileSync(join(root, "mcp/src/perf-insights-controller.js"), 'const entry = new URL("../perf-insights.mjs", import.meta.url);\n');
    assert.throws(() => shippedFiles(root), /MCP runtime dependency/);
    writeFileSync(join(root, "mcp/perf-insights.mjs"), 'import { spawn } from "node:child_process";\n');
    const names = shippedFiles(root);
    assert.ok(names.includes("mcp/src/perf-insights-controller.js"));
    assert.ok(names.includes("mcp/perf-insights.mjs"));
    assert.equal(names.some(name => name.includes("node_modules")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("release packaging requires MCP dependency metadata when its entry ships", () => {
  const root = mkdtempSync(join(tmpdir(), "oc-release-metadata-"));
  try {
    for (const path of ["lib", "icons", "mcp/src"]) mkdirSync(join(root, path), { recursive: true });
    writeFileSync(join(root, "mcp/src/index.js"), "export {};\n");
    assert.throws(() => shippedFiles(root), /MCP dependency metadata/);
    writeFileSync(join(root, "mcp/package.json"), "{}\n");
    assert.throws(() => shippedFiles(root), /MCP dependency metadata/);
    writeFileSync(join(root, "mcp/package-lock.json"), "{}\n");
    const names = shippedFiles(root);
    assert.ok(names.includes("mcp/package.json"));
    assert.ok(names.includes("mcp/package-lock.json"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
