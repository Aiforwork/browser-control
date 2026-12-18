import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createChromeMock, FakeCdp } from "../test/harness.mjs";
import { registerTools, TOOLS } from "../lib/tools.js";
import { TOOL_NAMES } from "../lib/protocol.js";
import { SnapshotStore } from "../lib/refs.js";

export function checkToolRegistry({ register = registerTools } = {}) {
  createChromeMock({ tabs: [{ id: 1, title: "Registry contract", url: "https://contract.invalid/", active: true, windowId: 1 }] });
  TOOLS.clear();
  register({}, new FakeCdp(() => ({})), { store: new SnapshotStore(), getConfig: () => ({}) });
  const names = [...TOOLS.keys()];
  const declared = new Set(TOOL_NAMES);
  const missing = TOOL_NAMES.filter(name => !TOOLS.has(name));
  const extra = names.filter(name => !declared.has(name));
  const invalid = names.filter(name => typeof TOOLS.get(name) !== "function");
  return {
    ok: missing.length === 0 && extra.length === 0 && invalid.length === 0 && declared.size === TOOL_NAMES.length,
    toolCount: names.length,
    names,
    missing,
    extra,
    invalid,
  };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const report = checkToolRegistry();
    process.stdout.write(JSON.stringify(report) + "\n");
    process.exitCode = report.ok ? 0 : 1;
  } catch {
    process.stdout.write(JSON.stringify({ ok: false, error: "Runtime tool registry could not be checked." }) + "\n");
    process.exitCode = 1;
  }
}
