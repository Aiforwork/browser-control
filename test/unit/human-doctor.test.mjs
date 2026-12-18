import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { CORE_TOOLS, EXPECTED_TOOLS, diagnose, parseToolCount, parseVersion } from "../../scripts/human-doctor.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/human-doctor.mjs", import.meta.url));
const tools = CORE_TOOLS.map((name) => ({ name }));

function healthy(over = {}) {
  return {
    health: { ok: true, mode: "server", extensions: 1, clients: 1, uptime: 5 },
    browsers: [{ id: "b1" }],
    statusText: "OpenCode v2.79.1 · Tabs: 2",
    capabilities: { toolCount: EXPECTED_TOOLS, tools },
    warmup: { clicked: true },
    ...over,
  };
}

test("healthy bridge passes with one line", () => {
  const r = diagnose(healthy());
  assert.equal(r.ok, true, r.line);
  assert.equal(r.code, "OK");
  assert.match(r.line, /^OK doctor: bridge=server ext=v2\.79\.1 tools=96/);
  assert.equal(r.line.includes("\n"), false);
});

test("each unhealthy fact maps to one E_* code", () => {
  const cases = [
    [healthy({ health: { ok: false, error: "ECONNREFUSED" } }), "E_BRIDGE_DOWN"],
    [healthy({ health: { ok: true, mode: "server", extensions: 0, clients: 0 } }), "E_EXTENSION_STALE"],
    [healthy({ browsers: [] }), "E_EXTENSION_STALE"],
    [healthy({ capabilities: { toolCount: 70, tools } }), "E_EXTENSION_STALE"],
    [healthy({ capabilities: { toolCount: EXPECTED_TOOLS, tools: tools.filter((t) => t.name !== "click") } }), "E_SCHEMA_DRIFT"],
    [healthy({ warmup: { clicked: false } }), "E_WARMUP_FAILED"],
  ];
  for (const [facts, code] of cases) {
    const r = diagnose(facts);
    assert.equal(r.ok, false, code);
    assert.equal(r.code, code);
    assert.match(r.line, new RegExp(`^FAIL doctor \\[${code}\\]`));
  }
});

test("version and tool count parsing", () => {
  assert.equal(parseVersion("OpenCode v2.41.0 · Tabs: 3"), "v2.41.0");
  assert.equal(parseVersion("no version here"), null);
  assert.equal(parseToolCount("Tools: 79"), 79);
  assert.equal(parseToolCount("nothing"), null);
});

test("CLI self-test and offline mode exit 0", () => {
  const self = spawnSync(process.execPath, [SCRIPT, "--self-test"], { encoding: "utf8" });
  assert.equal(self.status, 0, self.stderr);
  assert.match(self.stdout, /^OK doctor self-test: \d+ checks/);
  const offline = spawnSync(process.execPath, [SCRIPT, "--offline", "--json"], { encoding: "utf8" });
  assert.equal(offline.status, 0, offline.stderr);
  const parsed = JSON.parse(offline.stdout);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.expectedTools, EXPECTED_TOOLS);
});
