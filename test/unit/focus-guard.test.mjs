import test from "node:test";
import assert from "node:assert/strict";
import { scanSource, scanRepo, runSelfTest } from "../../scripts/focus-guard.mjs";
import { DEFAULTS, normalizeConfig } from "../../lib/config.js";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { ensureTabAwake } from "../../lib/captcha/challenge.mjs";

test("focus-guard: detects all 5 unguarded focus-stealing API patterns", () => {
  const cases = [
    {
      patternId: "windows.update(focused:true)",
      code: `async function a(winId) {\n  await chrome.windows.update(winId, { focused: true });\n}`,
    },
    {
      patternId: "windows.create(focused:true)",
      code: `async function b(url) {\n  await chrome.windows.create({ url, focused: true });\n}`,
    },
    {
      patternId: "Page.bringToFront",
      code: `async function c(M, id) {\n  await M.send(id, "Page.bringToFront", {});\n}`,
    },
    {
      patternId: "tabs.update(active:true)",
      code: `async function d(cmd) {\n  await chrome.tabs.update(Number(cmd.tabId), { active: true });\n}`,
    },
    {
      patternId: "tabs.highlight",
      code: `async function e(idx) {\n  await chrome.tabs.highlight({ tabs: [idx] });\n}`,
    },
  ];

  for (const c of cases) {
    const violations = scanSource(c.code, "lib/sample.js");
    assert.equal(violations.length, 1, `expected 1 violation for ${c.patternId}`);
    assert.equal(violations[0].patternId, c.patternId);
    assert.equal(violations[0].line, 2);
    assert.match(violations[0].formatted, /^lib\/sample\.js:2: /);
  }
});

test("focus-guard: detects tabs.update with spread ternary active:true", () => {
  const code = `export function registerTabsOpen({ TOOLS }) {\nTOOLS.set("tabs_open",async(args={})=>{await chrome.tabs.update(rId,{url:target,...(_Q?{active:true}:{})});});\n}`;
  const violations = scanSource(code, "lib/tools/navigation.js");
  assert.equal(violations.length, 1);
  assert.equal(violations[0].patternId, "tabs.update(active:true)");
  assert.equal(violations[0].line, 2);
});

test("focus-guard: ignores focus API mentions inside comments", () => {
  const code = [
    "// It never calls chrome.windows.update({focused:true}) or Page.bringToFront.",
    "/* Also not chrome.tabs.update(id, { active: true }) */",
    "export function safeHelper() {",
    "  return true;",
    "}",
  ].join("\n");
  const violations = scanSource(code, "lib/captcha/challenge.mjs");
  assert.equal(violations.length, 0);
});

test("focus-guard: rejects opt-in comment without preventFocusSteal reference", () => {
  const code = [
    "async function missingPolicyRef(winId) {",
    "  // focus-optin: caller asked to focus window",
    "  await chrome.windows.update(winId, { focused: true });",
    "}",
  ].join("\n");
  const violations = scanSource(code, "lib/tools/tabs.js");
  assert.equal(violations.length, 1);
});

test("focus-guard: rejects preventFocusSteal check without focus-optin comment", () => {
  const code = [
    "async function missingOptInComment(winId, cfg) {",
    "  if (cfg.preventFocusSteal !== true) {",
    "    await chrome.windows.update(winId, { focused: true });",
    "  }",
    "}",
  ].join("\n");
  const violations = scanSource(code, "lib/tools/tabs.js");
  assert.equal(violations.length, 1);
});

test("focus-guard: allows call when enclosing function has both focus-optin and preventFocusSteal", () => {
  const code = [
    "async function validFocusCall(winId, cfg, args) {",
    "  // focus-optin: explicit focusWindow when preventFocusSteal permits",
    "  if (cfg.preventFocusSteal !== true || args.focusWindow === true) {",
    "    await chrome.windows.update(winId, { focused: true });",
    "  }",
    "}",
  ].join("\n");
  const violations = scanSource(code, "lib/tools/tabs.js");
  assert.equal(violations.length, 0);
});

test("focus-guard: scopes single-line functions independently in packed files like lib/tools.js", () => {
  const packed = `export function registerTools(rpc,M,{getConfig:_b=()=>({})}={}){async function P(tabId,{focusWindow:_P=false}={}){/* focus-optin: P() gates Page.bringToFront via focusAllowed(preventFocusSteal) */if(!focusAllowed({focusWindow:_P},_b()))return{activated:false};await M.send(tabId,"Page.bringToFront",{});}async function S(args){await M.send(1,"Page.bringToFront",{});}}`;
  const violations = scanSource(packed, "lib/tools.js");
  assert.equal(violations.length, 1, "P() is guarded, but unguarded sibling S() on same line must fail");
  assert.match(violations[0].snippet, /async function S\(args\)/);

  const bothGuarded = `export function registerTools(rpc,M,{getConfig:_b=()=>({})}={}){async function P(tabId,{focusWindow:_P=false}={}){/* focus-optin: P() gates Page.bringToFront via focusAllowed(preventFocusSteal) */if(!focusAllowed({focusWindow:_P},_b()))return{activated:false};await M.send(tabId,"Page.bringToFront",{});}async function S(args){/* focus-optin: screenshot bringToFront gated by focusAllowed(preventFocusSteal) */const can=focusAllowed(args,_b());await M.send(1,can?"Page.bringToFront":"Emulation.setFocusEmulationEnabled",{});}}`;
  assert.equal(scanSource(bothGuarded, "lib/tools.js").length, 0);
});

test("focus-guard: built-in --self-test suite passes", () => {
  assert.equal(runSelfTest(), true);
});

test("focus-guard: scanRepo() across the real repository reports 0 violations", () => {
  const { filesScanned, violations } = scanRepo();
  assert.ok(filesScanned > 0, "expected scanRepo() to scan repository files");
  assert.deepEqual(violations, []);
});

test("focus-guard: SSOT focusAllowed helper enforces preventFocusSteal policy", () => {
  const focusAllowed = normalizeConfig.focusAllowed;
  assert.equal(typeof focusAllowed, "function", "normalizeConfig.focusAllowed must be a function");
  assert.equal(DEFAULTS.focusAllowed, focusAllowed, "DEFAULTS.focusAllowed must alias normalizeConfig.focusAllowed");

  // Default / preventFocusSteal: true blocks implicit focus
  assert.equal(focusAllowed({}), false);
  assert.equal(focusAllowed({}, { preventFocusSteal: true }), false);
  assert.equal(focusAllowed({ focusWindow: false, bringToFront: false }, { preventFocusSteal: true }), false);

  // Explicit opt-in flags allow focus even when preventFocusSteal: true
  assert.equal(focusAllowed({ focusWindow: true }, { preventFocusSteal: true }), true);
  assert.equal(focusAllowed({ bringToFront: true }, { preventFocusSteal: true }), true);

  // When preventFocusSteal: false, focus is allowed
  assert.equal(focusAllowed({}, { preventFocusSteal: false }), true);
});

test("focus-guard: runtime tabs_open gates active tab creation behind focusWindow when preventFocusSteal is true", async () => {
  const prevChrome = globalThis.chrome;
  const createdTabs = [];
  globalThis.chrome = {
    tabs: {
      create: async (opts) => {
        createdTabs.push(opts);
        return { id: 100 + createdTabs.length, url: opts.url, active: opts.active, windowId: 1 };
      },
      get: async (id) => ({ id, url: "https://example.com/", title: "Example", windowId: 1, pinned: false }),
      query: async () => [],
    },
    storage: { local: { get: async () => ({}), set: async () => {} } },
  };
  try {
    const fakeCdp = {
      sessions: new Map(),
      pageEpoch: () => 0,
      send: async () => {
        throw new Error("skip wait");
      },
    };
    registerTools({}, fakeCdp, {
      getConfig: () => ({ preventFocusSteal: true, reuseExistingTab: false }),
    });
    const tabsOpen = TOOLS.get("tabs_open");

    await tabsOpen({ url: "https://example.com", active: true, timeoutMs: 20 });
    assert.equal(createdTabs.length, 1);
    assert.equal(createdTabs[0].active, false, "active:true without focusWindow:true must open in background");

    await tabsOpen({ url: "https://example.com", active: true, focusWindow: true, timeoutMs: 20 });
    assert.equal(createdTabs.length, 2);
    assert.equal(createdTabs[1].active, true, "active:true with focusWindow:true must open active");
  } finally {
    globalThis.chrome = prevChrome;
  }
});

test("focus-guard: runtime tabs_activate does not focus OS window unless focusWindow:true when preventFocusSteal is true", async () => {
  const prevChrome = globalThis.chrome;
  const tabUpdates = [];
  const winUpdates = [];
  globalThis.chrome = {
    tabs: {
      get: async (id) => ({ id: Number(id), url: "https://example.com/", title: "Example", windowId: 9, pinned: false }),
      update: async (id, props) => {
        tabUpdates.push({ id, props });
        return { id, ...props };
      },
    },
    windows: {
      update: async (winId, props) => {
        winUpdates.push({ winId, props });
        return { id: winId, ...props };
      },
    },
    storage: { local: { get: async () => ({}), set: async () => {} } },
  };
  try {
    const fakeCdp = { sessions: new Map(), send: async () => ({}) };
    registerTools({}, fakeCdp, {
      getConfig: () => ({ preventFocusSteal: true }),
    });
    const tabsActivate = TOOLS.get("tabs_activate");

    await tabsActivate({ tabId: 42 });
    assert.equal(tabUpdates.length, 1);
    assert.deepEqual(tabUpdates[0], { id: 42, props: { active: true } });
    assert.equal(winUpdates.length, 0, "windows.update must not be called without focusWindow:true");

    await tabsActivate({ tabId: 42, focusWindow: true });
    assert.equal(winUpdates.length, 1, "windows.update must be called when focusWindow:true");
    assert.deepEqual(winUpdates[0], { winId: 9, props: { focused: true } });
  } finally {
    globalThis.chrome = prevChrome;
  }
});

test("focus-guard Phase 2: detects unguarded Target.activateTarget pattern", () => {
  const code = `async function activateViaTarget(M, id) {\n  await M.send(id, "Target.activateTarget", { targetId: "t1" });\n}`;
  const violations = scanSource(code, "lib/sample-target.js");
  assert.equal(violations.length, 1);
  assert.equal(violations[0].patternId, "Target.activateTarget");
  assert.equal(violations[0].line, 2);
});

test("focus-guard Phase 2 & 3: 3-tier focusPolicy (strict / smart / allow) and agentWindowIsolation in config", () => {
  const focusAllowed = normalizeConfig.focusAllowed;
  const smartCfg = normalizeConfig({ preventFocusSteal: true });
  assert.equal(smartCfg.focusPolicy, "smart");
  assert.equal(smartCfg.agentWindowIsolation, false);

  const strictCfg = normalizeConfig({ preventFocusSteal: true, focusPolicy: "strict", agentWindowIsolation: true });
  assert.equal(strictCfg.focusPolicy, "strict");
  assert.equal(strictCfg.preventFocusSteal, true);
  assert.equal(strictCfg.agentWindowIsolation, true);

  // In strict mode, even focusWindow:true or bringToFront:true is blocked unless forceFocus:true
  assert.equal(focusAllowed({ focusWindow: true }, strictCfg), false);
  assert.equal(focusAllowed({ bringToFront: true }, strictCfg), false);
  assert.equal(focusAllowed({ forceFocus: true }, strictCfg), true);

  const allowCfg = normalizeConfig({ focusPolicy: "allow" });
  assert.equal(allowCfg.focusPolicy, "allow");
  assert.equal(allowCfg.preventFocusSteal, false);
  assert.equal(focusAllowed({}, allowCfg), true);
});

test("focus-guard Phase 2: Central CDP Firewall intercepts Page.bringToFront, Target.activateTarget, and Target.createTarget", async () => {
  const prevChrome = globalThis.chrome;
  globalThis.chrome = {
    tabs: {
      get: async (id) => ({ id: Number(id), url: "https://example.com/", title: "Example", windowId: 1, pinned: false }),
    },
    storage: { local: { get: async () => ({}), set: async () => {} } },
  };
  try {
    const rawCdpSent = [];
    const fakeCdp = {
      sessions: new Map(),
      send: async (tabId, method, params = {}) => {
        rawCdpSent.push({ tabId, method, params });
        return { ok: true };
      },
    };
    registerTools({}, fakeCdp, {
      getConfig: () => ({ preventFocusSteal: true, focusPolicy: "smart", allowRawCdp: true }),
    });
    const cdpRaw = TOOLS.get("cdp_raw");

    // 1. Page.bringToFront via cdp_raw without opt-in is intercepted and converted to focus emulation
    await cdpRaw({ tabId: 10, method: "Page.bringToFront", params: {} });
    assert.equal(
      rawCdpSent.some((c) => c.method === "Page.bringToFront"),
      false,
      "Page.bringToFront must be blocked by CDP firewall when preventFocusSteal is true",
    );
    assert.equal(
      rawCdpSent.some((c) => c.method === "Emulation.setFocusEmulationEnabled"),
      true,
      "CDP firewall must substitute Emulation.setFocusEmulationEnabled",
    );

    // 2. Target.activateTarget via cdp_raw without opt-in is intercepted
    rawCdpSent.length = 0;
    await cdpRaw({ tabId: 10, method: "Target.activateTarget", params: { targetId: "abc" } });
    assert.equal(
      rawCdpSent.some((c) => c.method === "Target.activateTarget"),
      false,
      "Target.activateTarget must be blocked by CDP firewall when preventFocusSteal is true",
    );

    // 3. Target.createTarget automatically injects background:true when preventFocusSteal is true
    rawCdpSent.length = 0;
    await cdpRaw({ tabId: 10, method: "Target.createTarget", params: { url: "https://example.com/bg" } });
    const createCall = rawCdpSent.find((c) => c.method === "Target.createTarget");
    assert.ok(createCall, "Target.createTarget should be forwarded with background:true");
    assert.equal(createCall.params.background, true);
  } finally {
    globalThis.chrome = prevChrome;
  }
});

test("focus-guard Phase 2: ensureTabAwake prevents intra-window tab hijack when user window is currently focused", async () => {
  const prevChrome = globalThis.chrome;
  const tabUpdates = [];
  globalThis.chrome = {
    tabs: {
      get: async (id) => ({ id: Number(id), active: false, windowId: 55 }),
      update: async (id, props) => {
        tabUpdates.push({ id, props });
        return { id, ...props };
      },
    },
    windows: {
      get: async (winId) => ({ id: winId, focused: true }),
    },
  };
  try {
    const cdpSent = [];
    const fakeCdp = {
      send: async (id, method, params) => {
        cdpSent.push({ id, method, params });
        return {};
      },
    };
    await ensureTabAwake(fakeCdp, 77, { sleep: async () => {} });
    assert.equal(
      tabUpdates.length,
      0,
      "ensureTabAwake must not switch active tab inside a window the user is actively focused on",
    );
    assert.ok(cdpSent.some((c) => c.method === "Emulation.setFocusEmulationEnabled"));
    assert.ok(cdpSent.some((c) => c.method === "Page.setWebLifecycleState"));
  } finally {
    globalThis.chrome = prevChrome;
  }
});

test("focus-guard Phase 2: resize_window sets focused:false and activate_window respects strict focusPolicy", async () => {
  const prevChrome = globalThis.chrome;
  const winUpdates = [];
  globalThis.chrome = {
    tabs: {
      get: async (id) => ({ id: Number(id), url: "https://example.com/", title: "Example", windowId: 12, pinned: false }),
    },
    windows: {
      update: async (winId, props) => {
        winUpdates.push({ winId, props });
        return { id: winId, width: props.width ?? 800, height: props.height ?? 600, state: props.state ?? "normal", focused: Boolean(props.focused) };
      },
    },
    storage: { local: { get: async () => ({}), set: async () => {} } },
  };
  try {
    let currentPolicy = "strict";
    const fakeCdp = {
      sessions: new Map(),
      send: async () => ({ result: { value: "visible" } }),
    };
    registerTools({}, fakeCdp, {
      getConfig: () => ({ preventFocusSteal: true, focusPolicy: currentPolicy }),
    });
    const resizeWindow = TOOLS.get("resize_window");
    const activateWindow = TOOLS.get("activate_window");

    await resizeWindow({ tabId: 5, width: 900, height: 700 });
    assert.equal(winUpdates.length, 1);
    assert.equal(winUpdates[0].props.focused, false, "resize_window must pass focused:false when focusAllowed is false");

    winUpdates.length = 0;
    const strictAct = await activateWindow({ tabId: 5 });
    assert.equal(winUpdates.length, 0, "activate_window in strict mode must not call windows.update({focused:true})");
    assert.equal(strictAct.data.applied.emulated, true);

    currentPolicy = "smart";
    const smartAct = await activateWindow({ tabId: 5 });
    assert.equal(winUpdates.length, 1, "activate_window in smart mode focuses window when explicitly called");
    assert.equal(smartAct.data.applied.focused, true);
  } finally {
    globalThis.chrome = prevChrome;
  }
});

test("focus-guard Phase 3: Dedicated Agent Shadow Window (agentWindowIsolation) creates/reuses unfocused agent window", async () => {
  const prevChrome = globalThis.chrome;
  const createdWindows = [];
  const createdTabs = [];
  globalThis.chrome = {
    tabs: {
      create: async (opts) => {
        createdTabs.push(opts);
        return { id: 200 + createdTabs.length, url: opts.url, active: opts.active, windowId: opts.windowId ?? 1 };
      },
      get: async (id) => ({ id: Number(id), url: "https://example.com/", title: "Isolated", windowId: 88, pinned: false }),
      query: async () => [],
    },
    windows: {
      create: async (opts) => {
        createdWindows.push(opts);
        return { id: 88, focused: false, tabs: [{ id: 201, url: opts.url, active: true, windowId: 88 }] };
      },
      get: async (winId) => ({ id: winId, focused: false }),
    },
    storage: { local: { get: async () => ({}), set: async () => {} } },
  };
  try {
    const fakeCdp = {
      sessions: new Map(),
      pageEpoch: () => 0,
      send: async () => {
        throw new Error("skip wait");
      },
    };
    registerTools({}, fakeCdp, {
      getConfig: () => ({ preventFocusSteal: true, focusPolicy: "smart", reuseExistingTab: false, agentWindowIsolation: true }),
    });
    const tabsOpen = TOOLS.get("tabs_open");

    const first = await tabsOpen({ url: "https://example.com/agent-1", timeoutMs: 20 });
    assert.equal(createdWindows.length, 1, "first tabs_open with agentWindowIsolation creates an unfocused agent window");
    assert.equal(createdWindows[0].focused, false);
    assert.equal(first.data.tabId, 201);
    assert.equal(first.data.isolatedWindowId, 88);

    const second = await tabsOpen({ url: "https://example.com/agent-2", timeoutMs: 20 });
    assert.equal(createdWindows.length, 1, "second tabs_open reuses the existing unfocused agent window");
    assert.equal(createdTabs.length, 1);
    assert.equal(createdTabs[0].windowId, 88);
    assert.equal(second.data.isolatedWindowId, 88);
  } finally {
    globalThis.chrome = prevChrome;
  }
});


