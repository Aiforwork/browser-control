import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";
import { TabLeases } from "../../lib/leases.js";

test("T111: background screenshot with fullPage: true starts and stops screencast without stealing focus", async () => {
  createChromeMock({
    tabs: [{ id: 1, title: "Bg", url: "https://example.com/", active: false, windowId: 10 }],
  });
  const cdp = new FakeCdp((_tabId, method, params) => {
    if (method === "Runtime.evaluate") {
      const expr = String(params?.expression ?? "");
      if (expr.includes("visibilityState")) return { result: { value: "hidden" } };
      return { result: { value: { count: 0 } } };
    }
    if (method === "Page.getLayoutMetrics") {
      return { cssContentSize: { width: 1280, height: 2400 } };
    }
    if (method === "Page.captureScreenshot") {
      return { data: Buffer.from("fake-fullpage-png").toString("base64") };
    }
    return {};
  });
  registerTools({}, cdp, {
    store: new SnapshotStore(),
    leases: new TabLeases(),
    getConfig: () => ({ preventFocusSteal: true }),
  });

  const res = await TOOLS.get("screenshot")({ tabId: 1, fullPage: true });
  assert.ok(res.data.base64.length > 0);
  assert.equal(cdp.callsOf("Emulation.setFocusEmulationEnabled").length, 1);
  assert.equal(cdp.callsOf("Page.startScreencast").length, 1);
  assert.equal(cdp.callsOf("Page.stopScreencast").length, 1);
  assert.equal(cdp.callsOf("Page.bringToFront").length, 0);
  const cap = cdp.callsOf("Page.captureScreenshot")[0];
  assert.equal(cap.params.captureBeyondViewport, true);
  assert.deepEqual(cap.params.clip, { x: 0, y: 0, width: 1280, height: 2400, scale: 1 });
});

test("T112: audit mode=ui_ux detects layout disorder and scores clean layout 100/100", async () => {
  createChromeMock({
    tabs: [{ id: 1, title: "UI", url: "https://example.com/ui", active: true, windowId: 10 }],
  });
  let probePayload = {
    horizontalOverflow: true,
    overflowElements: ["div.wide-banner"],
    clippedElements: ["button#save-btn"],
    overlappingControls: ["button#a vs button#b"],
    tinyTargets: ["button.icon-close"],
    inconsistentRowButtons: ["div.actions"],
    fontScaleCount: 8,
  };
  const cdp = new FakeCdp((_tabId, method) => {
    if (method === "Runtime.evaluate") {
      return { result: { value: probePayload } };
    }
    return {};
  });
  registerTools({}, cdp, {
    store: new SnapshotStore(),
    leases: new TabLeases(),
  });

  const disordered = await TOOLS.get("audit")({ tabId: 1, mode: "ui_ux" });
  assert.equal(disordered.data.mode, "ui_ux");
  // 100 - 25 (overflow) - 10 (clipped) - 15 (overlap) - 5 (tiny) - 10 (row) = 35
  assert.equal(disordered.data.uiUxScore, 35);
  assert.equal(disordered.data.status, "broken");
  assert.equal(disordered.data.summary.horizontalOverflow, true);
  assert.equal(disordered.data.summary.clippedCount, 1);
  assert.equal(disordered.data.summary.overlapCount, 1);
  assert.equal(disordered.data.summary.tinyTargetCount, 1);
  assert.equal(disordered.data.summary.inconsistentRowCount, 1);
  const codes = disordered.data.findings.map((f) => f.code);
  assert.ok(codes.includes("HORIZONTAL_OVERFLOW"));
  assert.ok(codes.includes("CLIPPED_ELEMENT"));
  assert.ok(codes.includes("OVERLAPPING_CONTROLS"));
  assert.ok(codes.includes("TINY_TARGET"));
  assert.ok(codes.includes("INCONSISTENT_BUTTON_HEIGHTS"));
  assert.ok(codes.includes("TYPOGRAPHY_SPRAWL"));

  probePayload = {
    horizontalOverflow: false,
    overflowElements: [],
    clippedElements: [],
    overlappingControls: [],
    tinyTargets: [],
    inconsistentRowButtons: [],
    fontScaleCount: 4,
  };
  const clean = await TOOLS.get("audit")({ tabId: 1, mode: "ui_ux" });
  assert.equal(clean.data.uiUxScore, 100);
  assert.equal(clean.data.status, "beautiful");
  assert.equal(clean.data.findings.length, 0);
  assert.match(clean.text, /UI\/UX Audit: 100\/100 \(beautiful\)/);
});

test("T113: tabs_lease cleanup_duplicates closes duplicate and blank background tabs while keeping active, pinned, and protected tabs", async () => {
  const mock = createChromeMock({
    tabs: [
      { id: 1, title: "Zalo", url: "https://chat.zalo.me/", active: false, pinned: false, windowId: 1 },
      { id: 2, title: "Pinned", url: "https://pinned.example.com/", active: false, pinned: true, windowId: 1 },
      { id: 3, title: "Active Work", url: "https://work.example.com/page", active: true, pinned: false, windowId: 1 },
      { id: 4, title: "Dup Work", url: "https://work.example.com/page", active: false, pinned: false, windowId: 1 },
      { id: 5, title: "Blank", url: "about:blank", active: false, pinned: false, windowId: 1 },
      { id: 6, title: "NewTab", url: "chrome://newtab/", active: false, pinned: false, windowId: 1 },
      { id: 7, title: "Unique Bg", url: "https://docs.example.com/", active: false, pinned: false, windowId: 1 },
      { id: 8, title: "Dup Bg", url: "https://docs.example.com/", active: false, pinned: false, windowId: 1 },
    ],
  });
  const cdp = new FakeCdp(() => ({}));
  const leases = new TabLeases();
  registerTools({}, cdp, {
    store: new SnapshotStore(),
    leases,
  });

  // Owner-scoped cleanup: only caller-owned leases make a tab eligible. The
  // caller is "default" (no __clientId), so lease exactly the tabs the
  // original assertions expect to close, then keep every existing expectation.
  await leases.ensureLoaded();
  for (const tabId of [4, 5, 6, 8]) leases.lease(tabId, "default", 60_000);

  const res = await TOOLS.get("tabs_lease")({ action: "cleanup_duplicates" });
  assert.deepEqual(res.data.closed, [4, 5, 6, 8]);
  assert.deepEqual(res.data.kept, [1, 2, 3, 7]);
  assert.equal(res.data.closedCount, 4);
  assert.equal(res.data.keptCount, 4);
  assert.equal(mock.callsOf("tabs.remove").length, 4);
});

test("T114: MCP schema exposes ui_ux audit mode and cleanup_duplicates tab action", () => {
  const mcpSrc = readFileSync(new URL("../../mcp/src/index.js", import.meta.url), "utf8");
  assert.match(mcpSrc, /"ui_ux"/);
  assert.match(mcpSrc, /cleanup_duplicates:\s*"tabs_lease"/);
});
