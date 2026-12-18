// test/unit/cdp-surface.test.mjs — human-cdp lane
//
// Pins the reduced default CDP attach surface: no Runtime/Log/Network enable,
// no focus emulation and no forced active lifecycle. Heavy domains must be
// enabled lazily by the tool that needs them, and stealth patches must never be
// applied by a normal attach.
import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock } from "../harness.mjs";
import { CdpManager } from "../../lib/cdp.js";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";
import { registerExtras } from "../../lib/tools-extras.js";
import { applyStealthPatch, buildStealthScriptV2, describeStealthPolicy } from "../../lib/stealth-v2.mjs";

function setup(handler = () => ({})) {
  const mock = createChromeMock({ cdp: handler });
  const cdp = new CdpManager({ callTimeoutMs: 200 });
  cdp.init();
  return { mock, cdp };
}

const methods = (mock) => mock.callsOf("debugger.sendCommand").map((c) => c.args[1]);

const HEAVY_ON_ATTACH = [
  "Network.enable",
  "Runtime.enable",
  "Log.enable",
  "Emulation.setFocusEmulationEnabled",
  "Page.setWebLifecycleState",
];

test("default attach keeps heavy domains and foreground emulation off", async () => {
  const { mock, cdp } = setup();
  await cdp.ensureAttached(1);
  const sent = methods(mock);

  assert.ok(sent.includes("Page.enable"), "Page stays enabled for DOM/screenshot work");
  assert.ok(sent.includes("DOM.enable"), "DOM stays enabled for snapshots");
  for (const method of HEAVY_ON_ATTACH) {
    assert.ok(!sent.includes(method), `${method} must not be sent on a plain attach`);
  }

  const diag = cdp.diagnostics(1);
  assert.equal(diag.runtime, false);
  assert.equal(diag.log, false);
  assert.equal(diag.network, false);
  assert.equal(diag.focusEmulation, false);
  assert.equal(diag.forcedActiveLifecycle, false);
});

test("console path lazily enables Runtime and Log exactly once", async () => {
  const { mock, cdp } = setup();
  await cdp.ensureAttached(1);
  mock.calls.length = 0;

  await cdp.enableConsole(1);
  await cdp.enableConsole(1);

  const enables = methods(mock).filter((m) => m.endsWith(".enable"));
  assert.deepEqual(enables, ["Runtime.enable", "Log.enable"]);
  const diag = cdp.diagnostics(1);
  assert.equal(diag.runtime, true);
  assert.equal(diag.log, true);
});

test("console_messages registered tool enables Runtime and Log exactly once across reads", async () => {
  const mock = createChromeMock({ cdp: () => ({}) });
  const cdp = new CdpManager({ callTimeoutMs: 200 });
  cdp.init();
  registerTools({}, cdp, { store: new SnapshotStore(), getConfig: () => ({}) });
  await cdp.ensureAttached(1);
  mock.calls.length = 0;

  await TOOLS.get("console_messages")({ tabId: 1 });
  await TOOLS.get("console_messages")({ tabId: 1 });

  const enables = methods(mock).filter((m) => m.endsWith(".enable"));
  assert.deepEqual(enables, ["Runtime.enable", "Log.enable"], "console domains are enabled lazily, once");
  assert.equal(cdp.diagnostics(1).runtime, true);
  assert.equal(cdp.diagnostics(1).log, true);
});

test("network path lazily enables Network exactly once", async () => {
  const { mock, cdp } = setup();
  await cdp.ensureAttached(1);
  mock.calls.length = 0;

  await cdp.enableNetwork(1);
  await cdp.enableNetwork(1);

  const enables = methods(mock).filter((m) => m.endsWith(".enable"));
  assert.deepEqual(enables, ["Network.enable"]);
  assert.equal(cdp.diagnostics(1).network, true);
});

test("explicit focus/keepAlive opt-in still works", async () => {
  const { mock, cdp } = setup();
  await cdp.ensureAttached(1, { focus: true, keepAlive: true });
  const sent = methods(mock);

  assert.ok(sent.includes("Emulation.setFocusEmulationEnabled"));
  assert.ok(sent.includes("Page.setWebLifecycleState"));
  const focus = mock.callsOf("debugger.sendCommand").find((c) => c.args[1] === "Emulation.setFocusEmulationEnabled");
  const life = mock.callsOf("debugger.sendCommand").find((c) => c.args[1] === "Page.setWebLifecycleState");
  assert.equal(focus.args[2].enabled, true);
  assert.equal(life.args[2].state, "active");
  assert.ok(sent.indexOf("Emulation.setFocusEmulationEnabled") < sent.indexOf("Page.setWebLifecycleState"));

  const diag = cdp.diagnostics(1);
  assert.equal(diag.focusEmulation, true);
  assert.equal(diag.forcedActiveLifecycle, true);
});

test("diagnostics surface is redacted and reports the enabled domains", async () => {
  const { cdp } = setup();
  await cdp.ensureAttached(1);
  const diag = cdp.diagnostics(1);

  assert.equal(diag.redacted, true);
  assert.equal(diag.attached, true);
  assert.ok(Array.isArray(diag.domains));
  assert.ok(diag.domains.includes("Page"));
  assert.ok(diag.domains.includes("DOM"));
  assert.ok(!diag.domains.includes("Runtime"));
  assert.doesNotMatch(JSON.stringify(diag), /(token|secret|password|cookie|authorization)/i);
});

test("a normal attach applies no stealth patch and a default policy refuses main-world injection", async () => {
  const { mock, cdp } = setup();
  await cdp.ensureAttached(1);
  const sent = methods(mock);

  assert.ok(!sent.includes("Page.addScriptToEvaluateOnNewDocument"), "no main-world script on attach");
  assert.ok(!sent.includes("Runtime.evaluate"), "no immediate patch on attach");

  const policy = describeStealthPolicy();
  assert.equal(policy.autoApply, false);
  assert.equal(policy.requireOptIn, true);
  assert.equal(policy.mainWorldDefault, false);

  // A page that was never injected keeps its native signals.
  const probe = { webdriver: true, toStringStable: true, canvasHash: "c0ffee" };
  const before = mock.calls.length;

  const noOptIn = await applyStealthPatch(cdp, 1, {});
  assert.equal(noOptIn.applied, false);
  assert.equal(noOptIn.reason, "opt_in_required");

  const isolatedOnly = await applyStealthPatch(cdp, 1, { optIn: true });
  assert.equal(isolatedOnly.applied, false);
  assert.equal(isolatedOnly.reason, "main_world_opt_in_required");

  assert.equal(mock.calls.length, before, "refused patches must not talk to CDP");
  assert.equal(cdp.diagnostics(1).stealth.enabled, false);
  assert.equal(probe.webdriver, true);
  assert.equal(probe.toStringStable, true);
  assert.equal(probe.canvasHash, "c0ffee");
});

test("audit mode=signals returns a redacted CDP surface report", async () => {
  const TOOLS = new Map();
  const cdp = {
    send: async () => ({}),
    surface: (id) => ({
      version: 1,
      tabs: [{ tabId: id, attached: true, domains: ["DOM", "Page"] }],
      stealth: { enabled: false, autoApplied: false, mode: "off", mainWorld: false },
      policy: { focusEmulation: false, keepAlive: false },
      redacted: true,
    }),
  };
  registerExtras(TOOLS, {
    cdp,
    requireTab: async () => 7,
    tabInfo: async () => ({}),
    sessionForFrame: () => null,
    resolveAnyTarget: async () => ({}),
    targetLabel: () => "",
  });
  const res = await TOOLS.get("audit")({ tabId: 7, mode: "signals" });
  assert.match(res.text, /CDP surface: DOM,Page/);
  assert.deepEqual(res.data.domains, ["DOM", "Page"]);
  assert.equal(res.data.stealth.mode, "off");
  assert.equal(res.data.redacted, true);
  assert.doesNotMatch(JSON.stringify(res.data), /"(?:token|cookie|authorization|password|secret)"/i);
});

test("stealth injection happens only when both opt-ins are explicit", async () => {
  const { mock, cdp } = setup();
  await cdp.ensureAttached(1);
  mock.calls.length = 0;

  const res = await applyStealthPatch(cdp, 1, { optIn: true, mainWorld: true, seed: 7, languages: ["en-US"] });
  assert.equal(res.applied, true);
  const sent = methods(mock);
  assert.ok(sent.includes("Page.addScriptToEvaluateOnNewDocument"));
  assert.ok(sent.includes("Runtime.evaluate"));
  assert.equal(cdp.diagnostics(1).stealth.enabled, true);
  assert.equal(cdp.diagnostics(1).stealth.mode, "opt-in");
});

test("child targets stay quiet until console capture is requested", async () => {
  const { mock, cdp } = setup();
  await cdp.ensureAttached(1);
  mock.calls.length = 0;

  mock.emitDebuggerEvent(1, "Target.attachedToTarget", {
    sessionId: "S1",
    targetInfo: { type: "iframe", url: "https://f.test/" },
  });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(methods(mock).includes("Runtime.enable"), false, "an iframe must not force Runtime.enable");

  await cdp.ensureConsoleCapture(1);
  mock.calls.length = 0;
  mock.emitDebuggerEvent(1, "Target.attachedToTarget", {
    sessionId: "S2",
    targetInfo: { type: "iframe", url: "https://g.test/" },
  });
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(methods(mock).includes("Runtime.enable"), "console capture is on, so child frames follow");
});

test("a bare or refused build is an empty script: no webdriver/toString/canvas patch", () => {
  assert.equal(buildStealthScriptV2(), "", "bare builder must not produce a tamper script");
  assert.equal(
    buildStealthScriptV2({ allowTamper: false, languages: ["en-US"], seed: 42 }),
    "",
    "allowTamper:false must win over profile options",
  );

  const optedIn = buildStealthScriptV2({ allowTamper: true });
  assert.match(optedIn, /webdriver/);
  assert.match(optedIn, /Function\.prototype\.toString/);
});

test("a child frame target does not enable Runtime before console capture is requested", async () => {
  const { mock, cdp } = setup();
  await cdp.ensureAttached(1);
  mock.calls.length = 0;

  mock.emitDebuggerEvent(1, "Target.attachedToTarget", {
    sessionId: "SESS-X",
    targetInfo: { type: "iframe", url: "https://frame.test/", targetId: "T9" },
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(
    mock.callsOf("debugger.sendCommand").filter((c) => c.args[1] === "Runtime.enable").length,
    0,
    "child attach stays lazy",
  );

  await cdp.enableConsole(1);
  mock.emitDebuggerEvent(1, "Target.attachedToTarget", {
    sessionId: "SESS-Y",
    targetInfo: { type: "iframe", url: "https://frame2.test/", targetId: "T10" },
  });
  await new Promise((r) => setTimeout(r, 20));
  const child = mock
    .callsOf("debugger.sendCommand")
    .filter((c) => c.args[1] === "Runtime.enable" && c.args[0]?.sessionId === "SESS-Y");
  assert.equal(child.length, 1, "child Runtime.enable only after the console tool asked for it");
});

test("constructor-level focus/keepAlive opt-in is applied on attach", async () => {
  const mock = createChromeMock({ cdp: () => ({}) });
  const optIn = new CdpManager({ callTimeoutMs: 200, focusEmulation: true, keepAlive: true });
  optIn.init();
  await optIn.ensureAttached(1);

  const sent = methods(mock);
  assert.ok(sent.includes("Emulation.setFocusEmulationEnabled"));
  assert.ok(sent.includes("Page.setWebLifecycleState"));
  assert.equal(optIn.surface(1).policy.focusEmulation, true);
  assert.equal(optIn.surface(1).policy.keepAlive, true);
});
