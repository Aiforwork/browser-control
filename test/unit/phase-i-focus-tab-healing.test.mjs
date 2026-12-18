import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createChromeMock, FakeCdp, axTree } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { DEFAULTS, normalizeConfig } from "../../lib/config.js";
import { SnapshotStore } from "../../lib/refs.js";
import { TabLeases } from "../../lib/leases.js";
import { trace } from "../../lib/trace.js";

const TREE = axTree([
  { role: "RootWebArea" },
  { role: "main", parent: 0 },
  { role: "button", name: "Submit Order", parent: 1 },
  { role: "textbox", name: "Email", parent: 1 },
]);

test("B-18: Zero window/tab focus stealing when preventFocusSteal is enabled", async () => {
  assert.equal(DEFAULTS.preventFocusSteal, true);
  assert.equal(DEFAULTS.reuseExistingTab, true);
  const norm = normalizeConfig({ bridgeUrl: "ws://127.0.0.1:18760" });
  assert.equal(norm.preventFocusSteal, true);
  assert.equal(norm.reuseExistingTab, true);

  const mock = createChromeMock({
    tabs: [
      { id: 1, title: "Zalo Chat", url: "https://chat.zalo.me/", active: true, windowId: 10 },
      { id: 2, title: "Work App", url: "https://app.example.com/form", active: false, windowId: 10 },
    ],
  });

  const cdp = new FakeCdp((tabId, method, params) => {
    if (method === "Accessibility.getFullAXTree") return TREE;
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      if (expr === "document.visibilityState") return { result: { value: "hidden" } };
      if (expr.includes("scrollX")) return { result: { value: { x: 0, y: 0 } } };
      if (expr.includes("innerWidth")) return { result: { value: { w: 1280, h: 800 } } };
      return { result: { value: [] } };
    }
    if (method === "DOM.resolveNode") return { object: { objectId: `obj:${params.backendNodeId}` } };
    if (method === "Runtime.callFunctionOn") {
      const decl = String(params.functionDeclaration ?? "");
      if (decl.includes("getBoundingClientRect")) {
        return { result: { value: { x: 20, y: 30, w: 100, h: 32, cx: 70, cy: 46 } } };
      }
      if (decl.includes("el.innerText")) {
        return { result: { value: { tag: "BUTTON", type: null, text: "Submit Order", disabled: false, value: null } } };
      }
      return { result: { value: { ok: true, tag: "BUTTON", text: "Submit Order" } } };
    }
    if (method === "Page.captureScreenshot") {
      return { data: Buffer.from("fake-jpeg").toString("base64") };
    }
    return {};
  });

  registerTools(null, cdp, {
    store: new SnapshotStore(),
    leases: new TabLeases(),
    getConfig: () => ({ ...DEFAULTS }),
  });

  const call = (name, args = {}) => TOOLS.get(name)({ __clientId: "agent-1", ...args });
  await call("snapshot", { tabId: 2 });

  // 1) press_key on background tab uses focus emulation without Page.bringToFront
  const pk = await call("press_key", { tabId: 2, key: "Enter" });
  assert.equal(pk.data.activated, false);
  assert.equal(cdp.callsOf("Page.bringToFront").length, 0, "press_key must not call Page.bringToFront");
  assert.ok(cdp.callsOf("Emulation.setFocusEmulationEnabled").length >= 1);

  // 2) screenshot on background tab with ref/annotate does not call Page.bringToFront
  await call("screenshot", { tabId: 2, ref: "e1002", redactSensitive: false });
  assert.equal(cdp.callsOf("Page.bringToFront").length, 0, "screenshot must not call Page.bringToFront");

  // 3) click with autoScreenshot does not call Page.bringToFront
  const clk = await call("click", { tabId: 2, ref: "e1002", autoScreenshot: true });
  assert.ok(clk.data.screenshot?.base64);
  assert.equal(cdp.callsOf("Page.bringToFront").length, 0, "autoScreenshot must not call Page.bringToFront");

  // 4) tabs_activate does not steal OS window focus unless focusWindow=true
  await call("tabs_activate", { tabId: 2 });
  assert.equal(mock.callsOf("windows.update").length, 0, "tabs_activate must not focus OS window by default");
});

test("B-19: Smart tab reuse & client working tab binding without touching protected tabs", async () => {
  const mock = createChromeMock({
    tabs: [
      { id: 1, title: "Zalo", url: "https://chat.zalo.me/", active: true, windowId: 10 },
      { id: 2, title: "New Tab", url: "chrome://newtab/", active: false, windowId: 10 },
    ],
  });

  const cdp = new FakeCdp((tabId, method) => {
    if (method === "Accessibility.getFullAXTree") return TREE;
    if (method === "Runtime.evaluate") {
      return { result: { value: { url: "https://target.example.com/dashboard", readyState: "complete" } } };
    }
    return {};
  });

  registerTools(null, cdp, {
    store: new SnapshotStore(),
    leases: new TabLeases(),
    getConfig: () => ({ ...DEFAULTS }),
  });

  const call = (name, args = {}) => TOOLS.get(name)({ __clientId: "agent-reuse", ...args });

  // 1) tabs_open reuses tab 2 (chrome://newtab/) instead of creating tab 3, and keeps active=false
  const opened = await call("tabs_open", { url: "https://target.example.com/dashboard", waitUntil: "none" });
  assert.equal(opened.data.tabId, 2);
  assert.equal(opened.data.reused, true);
  assert.equal(mock.callsOf("tabs.create").length, 0, "must reuse existing blank tab instead of tabs.create");

  // 2) Subsequent snapshot without tabId uses bound working tab 2, NOT active Zalo tab 1!
  const snap = await call("snapshot", {});
  assert.equal(snap.data.tabId, 2, "must use client's bound working tab 2 instead of active Zalo tab 1");

  // 3) Second tabs_open from the same client reuses its bound working tab 2
  const opened2 = await call("tabs_open", { url: "https://target.example.com/settings", waitUntil: "none" });
  assert.equal(opened2.data.tabId, 2);
  assert.equal(opened2.data.reused, true);
  assert.equal(mock.callsOf("tabs.create").length, 0);

  // 4) Explicit newTab: true creates a new tab in background (active: false)
  const openedNew = await call("tabs_open", { url: "https://target.example.com/new", newTab: true, waitUntil: "none" });
  assert.equal(openedNew.data.reused, false);
  assert.equal(mock.callsOf("tabs.create").length, 1);
  assert.equal(mock.callsOf("tabs.create")[0].args[0].active, false);
});

test("T107: Self-healing selector engine heals broken CSS selectors on click and type", async () => {
  createChromeMock({
    tabs: [{ id: 1, title: "Checkout", url: "https://shop.example.com/checkout", active: true, windowId: 10 }],
  });

  const cdp = new FakeCdp((tabId, method, params) => {
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      if (expr.includes('document.querySelector("#old-submit-order")')) {
        return { result: { subtype: "null" } };
      }
      if (expr.includes('document.querySelector("#submit-order-v2")')) {
        return { result: { objectId: "obj:healed-202" } };
      }
      if (expr.includes("healedTo:")) {
        return { result: { value: { healedTo: "#submit-order-v2", confidence: 0.91 } } };
      }
      if (expr === "document.visibilityState") return { result: { value: "visible" } };
      return { result: { value: [] } };
    }
    if (method === "DOM.describeNode") {
      return { node: { backendNodeId: 202, nodeName: "BUTTON" } };
    }
    if (method === "DOM.resolveNode") {
      return { object: { objectId: `obj:${params.backendNodeId}` } };
    }
    if (method === "Runtime.callFunctionOn") {
      const decl = String(params.functionDeclaration ?? "");
      if (decl.includes("getBoundingClientRect")) {
        return { result: { value: { x: 50, y: 60, w: 120, h: 36, cx: 110, cy: 78 } } };
      }
      if (decl.includes("elementFromPoint")) return { result: { value: { hit: true } } };
      if (decl.includes("el.innerText")) {
        return { result: { value: { tag: "BUTTON", type: null, text: "Submit Order", disabled: false, value: null } } };
      }
      return { result: { value: { ok: true, tag: "BUTTON", text: "Submit Order" } } };
    }
    return {};
  });

  registerTools(null, cdp, {
    store: new SnapshotStore(),
    leases: new TabLeases(),
    getConfig: () => ({ ...DEFAULTS }),
  });

  const call = (name, args = {}) => TOOLS.get(name)({ __clientId: "agent-heal", ...args });
  const res = await call("click", { tabId: 1, selector: "#old-submit-order", heal: true });
  assert.equal(res.data.healed?.from, "#old-submit-order");
  assert.equal(res.data.healed?.to, "#submit-order-v2");
  assert.equal(res.data.healed?.confidence, 0.91);
});

test("T108: Challenge inspect_params and post-action delta diagnostics (audit mode=delta)", async () => {
  createChromeMock({
    tabs: [{ id: 1, title: "Verify", url: "https://example.com/verify", active: true, windowId: 10 }],
  });

  const cdp = new FakeCdp((tabId, method, params) => {
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      if (expr.includes("___grecaptcha_cfg")) {
        return {
          result: {
            value: {
              provider: "cloudflare",
              sitekey: "0x4AAAAAAABkMYinukE_rf",
              pageUrl: "https://example.com/verify",
              dataAction: "login",
              cdata: "cd-123",
              callbackPaths: ["onTurnstileSuccess"],
              iframes: ["https://challenges.cloudflare.com/cdn-cgi/challenge-platform"],
              hasResponseField: true,
              tokenPresent: false,
            },
          },
        };
      }
      if (expr.includes("brokenImages")) {
        return {
          result: {
            value: {
              url: "https://example.com/verify",
              title: "Verify",
              readyState: "complete",
              brokenImages: [],
              ariaInvalidCount: 0,
              disabledSubmitCount: 0,
              emptyLinksCount: 0,
              viewport: { width: 1280, height: 800 },
            },
          },
        };
      }
      return { result: { value: { mode: "bot_detection", blocked: true, provider: "cloudflare", sitekey: "0x4AAAAAAABkMYinukE_rf" } } };
    }
    return {};
  });

  registerTools(null, cdp, {
    store: new SnapshotStore(),
    leases: new TabLeases(),
    getConfig: () => ({ ...DEFAULTS }),
  });

  const call = (name, args = {}) => TOOLS.get(name)({ __clientId: "agent-diag", ...args });

  const paramsRes = await call("click", { tabId: 1, action: "inspect_params" });
  assert.equal(paramsRes.data.action, "inspect_params");
  assert.equal(paramsRes.data.provider, "cloudflare");
  assert.equal(paramsRes.data.sitekey, "0x4AAAAAAABkMYinukE_rf");
  assert.equal(paramsRes.data.dataAction, "login");
  assert.equal(paramsRes.data.hasResponseField, true);

  // Baseline diagnostics (healthy = 100)
  const baseDiag = await call("audit", { tabId: 1, mode: "diagnostics" });
  assert.equal(baseDiag.data.healthScore, 100);
  assert.equal(baseDiag.data.delta.hadBaseline, false);

  // Inject console error and failed network request, then run mode="delta"
  cdp.pushConsole(1, "error", "Uncaught TypeError: Cannot read properties of null");
  cdp.pushRequest(1, { requestId: "r1", method: "POST", url: "https://example.com/api/Order", status: 502 });

  const deltaDiag = await call("audit", { tabId: 1, mode: "delta" });
  assert.equal(deltaDiag.data.mode, "delta");
  assert.equal(deltaDiag.data.delta.hadBaseline, true);
  assert.equal(deltaDiag.data.delta.baselineScore, 100);
  assert.ok(deltaDiag.data.delta.scoreDelta < 0);
  assert.equal(deltaDiag.data.delta.regressed, true);
  assert.equal(deltaDiag.data.delta.newConsoleErrors.length, 1);
  assert.equal(deltaDiag.data.delta.newFailedRequests.length, 1);
});

test("T109: trace export_workflow and export_playwright + MCP schema sync", async () => {
  createChromeMock({
    tabs: [{ id: 1, title: "App", url: "https://example.com/", active: true, windowId: 10 }],
  });
  const cdp = new FakeCdp(() => ({}));
  registerTools(null, cdp, {
    store: new SnapshotStore(),
    leases: new TabLeases(),
    getConfig: () => ({ ...DEFAULTS }),
  });

  trace.clear({ all: true });
  const e1 = trace.record({ clientId: "c-exp", tool: "navigate", args: { url: "https://example.com/login" }, ok: true, ms: 50, tabId: 1 });
  const e2 = trace.record({ clientId: "c-exp", tool: "type", args: { selector: "#email", text: "user@example.com", submit: true }, ok: true, ms: 30, tabId: 1 });
  const e3 = trace.record({ clientId: "c-exp", tool: "click", args: { selector: "#login-btn" }, ok: true, ms: 20, tabId: 1 });
  const e4 = trace.record({ clientId: "c-exp", tool: "assert", args: { kind: "ui", selector: "#welcome", text: "Hello" }, ok: true, ms: 10, tabId: 1 });

  const wfRes = await TOOLS.get("trace")({
    __clientId: "c-exp",
    action: "export_workflow",
    name: "login-smoke",
    inputs: { [e2.seq]: "user@example.com" },
  });
  assert.equal(wfRes.data.format, "workflow");
  assert.equal(wfRes.data.name, "login-smoke");
  assert.equal(wfRes.data.version, 1);
  assert.equal(wfRes.data.stepCount, 4);

  const pwRes = await TOOLS.get("trace")({
    __clientId: "c-exp",
    action: "export_playwright",
    name: "login e2e",
    inputs: { [e2.seq]: "user@example.com", [e4.seq]: "Hello" },
  });
  assert.equal(pwRes.data.format, "playwright");
  assert.equal(pwRes.data.stepCount, 4);
  assert.match(pwRes.data.code, /import \{ test, expect \} from '@playwright\/test'/);
  assert.match(pwRes.data.code, /page\.goto\("https:\/\/example\.com\/login"\)/);
  assert.match(pwRes.data.code, /page\.locator\("#email"\)\.fill\("user@example\.com"\)/);
  assert.match(pwRes.data.code, /page\.locator\("#login-btn"\)\.click\(\)/);
  assert.match(pwRes.data.code, /expect\(page\.locator\("#welcome"\)\)\.toContainText\("Hello"\)/);

  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const mcpSrc = readFileSync(resolve(root, "mcp/src/index.js"), "utf8");
  for (const token of ["reuse:", "newTab:", "focusWindow:", "bringToFront:", "heal:", '"inspect_params"', '"delta"', "trace_export_workflow:", "trace_export_playwright:"]) {
    assert.ok(mcpSrc.includes(token), `mcp/src/index.js missing ${token}`);
  }
});
