import test from "node:test";
import assert from "node:assert/strict";
import { buildCapabilities, capabilityFor } from "../../lib/capabilities.js";
import { TOOL_NAMES } from "../../lib/protocol.js";

test("capability manifest counts risks and exposes per-action metadata", () => {
  const doc = buildCapabilities({
    version: "2.13.0",
    toolNames: ["snapshot", "click", "downloads", "tabs_close", "capabilities"],
  });
  assert.equal(doc.toolCount, 5);
  assert.equal(doc.riskCounts.read, 2);
  assert.equal(doc.riskCounts.write, 2);
  assert.equal(doc.riskCounts.destructive, 1);
  const downloads = doc.tools.find((t) => t.name === "downloads");
  assert.equal(downloads.actions.list.readOnly, true);
  assert.equal(downloads.actions.erase.destructive, true);
  assert.equal(downloads.actions.erase.requiresConfirm, true);
  assert.equal(downloads.actions.start.risk, "write");
});

test("unknown tools default to write, never read-only", () => {
  const c = capabilityFor("new_mutating_tool");
  assert.equal(c.risk, "write");
  assert.equal(c.readOnly, false);
  assert.equal(c.destructive, false);
});

test("tabs_lease exposes read-only list but write lease/unlease", () => {
  const c = capabilityFor("tabs_lease");
  assert.equal(c.actions.list.readOnly, true);
  assert.equal(c.actions.lease.risk, "write");
  assert.equal(c.actions.unlease.risk, "write");
});

test("session_export is a sensitive, confirm-gated read; session_import is confirm-gated write", () => {
  const exp = capabilityFor("session_export");
  assert.equal(exp.risk, "write");
  assert.equal(exp.readOnly, false);
  assert.equal(exp.sensitive, true);
  assert.equal(exp.requiresConfirm, true);

  const imp = capabilityFor("session_import");
  assert.equal(imp.risk, "write");
  assert.equal(imp.readOnly, false);
  assert.equal(imp.destructive, false);
  assert.equal(imp.requiresConfirm, true);
});

test("every protocol tool has distinct metadata", () => {
  const doc = buildCapabilities({ version: "2.13.0", toolNames: TOOL_NAMES });
  assert.equal(doc.toolCount, TOOL_NAMES.length);
  assert.equal(new Set(doc.tools.map((t) => t.name)).size, TOOL_NAMES.length);
  assert.ok(doc.tools.some((t) => t.name === "capabilities" && t.readOnly));
});

test("trace workflow export is advertised as read-only", () => {
  const c = capabilityFor("trace");
  assert.equal(c.actions.workflow_export.risk, "read");
  assert.equal(c.actions.workflow_export.readOnly, true);
  assert.equal(c.actions.workflow_export.requiresConfirm, false);
});
