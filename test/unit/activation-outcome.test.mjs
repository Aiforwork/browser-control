import test from "node:test";
import assert from "node:assert/strict";
import { registerTabsActivate } from "../../lib/tools/tabs.js";
import { registerTools, TOOLS } from "../../lib/tools.js";

test("tabs_activate reads back tab and window state instead of trusting update acknowledgements", async () => {
  const previous = globalThis.chrome;
  const calls = [];
  let tab = { id: 1, windowId: 7, active: false };
  let win = { id: 7, focused: false };
  globalThis.chrome = {
    tabs: {
      get: async (id) => ({ ...tab, id }),
      update: async (id, patch) => { calls.push(["tab.update", id, patch]); tab = { ...tab, ...patch }; return {}; },
    },
    windows: {
      update: async (id, patch) => { calls.push(["window.update", id, patch]); win = { ...win, ...patch }; return {}; },
      get: async (id) => { calls.push(["window.get", id]); return { ...win, id }; },
    },
  };
  try {
    const TOOLS = new Map();
    registerTabsActivate({ TOOLS, o: async () => 1, O: async () => ({ ...tab }), bool: (v) => Boolean(v), _b: () => ({ preventFocusSteal: false }) });
    const result = await TOOLS.get("tabs_activate")({ tabId: 1 });
    assert.equal(result.data.tabId, 1);
    assert.equal(result.data.windowId, 7);
    assert.equal(result.data.observed.tabActive, true);
    assert.equal(result.data.observed.windowFocused, true);
    assert.equal(result.data.status, "verified");
    assert.ok(calls.some(([name]) => name === "window.get"), "verify actual window focus after update");
  } finally {
    globalThis.chrome = previous;
  }
});

test("tabs_activate does not focus a stale window after the tab moves", async () => {
  const previous = globalThis.chrome;
  const focused = [];
  let reads = 0;
  globalThis.chrome = {
    tabs: {
      get: async (id) => ({ id, windowId: ++reads === 1 ? 7 : 8, active: true }),
      update: async (id, patch) => ({ id, ...patch }),
    },
    windows: {
      update: async (id, patch) => { focused.push([id, patch]); return { id, focused: true }; },
      get: async (id) => ({ id, focused: false }),
    },
  };
  try {
    const TOOLS = new Map();
    registerTabsActivate({ TOOLS, o: async () => 1, O: async () => ({ id: 1, windowId: 7 }), bool: Boolean, _b: () => ({ preventFocusSteal: false }) });
    const result = await TOOLS.get("tabs_activate")({ tabId: 1 });
    assert.deepEqual(focused, [], "a window that no longer owns the target tab must not be focused");
    assert.equal(result.data.status, "partial");
    assert.equal(result.data.observed.windowId, 8);
  } finally {
    globalThis.chrome = previous;
  }
});

test("tabs_activate reports rejected tab and window updates as partial observed outcomes", async () => {
  const previous = globalThis.chrome;
  let tabActive = false;
  let windowUpdateCalls = 0;
  globalThis.chrome = {
    tabs: {
      get: async id => ({ id, windowId: 7, active: tabActive }),
      update: async () => { throw new Error("tab update rejected"); },
    },
    windows: {
      update: async () => { windowUpdateCalls++; throw new Error("window update rejected"); },
      get: async id => ({ id, focused: false }),
    },
  };
  try {
    const failedTabTools = new Map();
    registerTabsActivate({ TOOLS: failedTabTools, o: async () => 1, O: async () => ({ id: 1, windowId: 7 }), bool: Boolean, _b: () => ({ preventFocusSteal: false }) });
    const failedTab = await failedTabTools.get("tabs_activate")({ tabId: 1 });
    assert.equal(failedTab.data.status, "partial");
    assert.equal(failedTab.data.focusOutcome, "tab_update_failed");
    assert.equal(failedTab.data.observed.tabActive, false);
    assert.equal(windowUpdateCalls, 0, "do not focus a window after tab activation fails");

    tabActive = true;
    const failedWindowTools = new Map();
    globalThis.chrome.tabs.update = async (_id, patch) => { tabActive = patch.active; return {}; };
    registerTabsActivate({ TOOLS: failedWindowTools, o: async () => 1, O: async () => ({ id: 1, windowId: 7 }), bool: Boolean, _b: () => ({ preventFocusSteal: false }) });
    const failedWindow = await failedWindowTools.get("tabs_activate")({ tabId: 1 });
    assert.equal(failedWindow.data.observed.tabActive, true);
    assert.equal(failedWindow.data.observed.windowFocused, false);
    assert.equal(failedWindow.data.status, "partial");
    assert.equal(failedWindow.data.focusOutcome, "update_failed");
    assert.equal(failedWindow.data.windowUpdateFailed, true);
  } finally {
    globalThis.chrome = previous;
  }
});

test("tabs_activate returns unknown if tab readback fails after Chrome accepted the update", async () => {
  const previous = globalThis.chrome;
  globalThis.chrome = {
    tabs: { get: async () => { throw new Error("readback unavailable"); }, update: async () => ({}) },
    windows: { get: async () => { throw new Error("window readback unavailable"); }, update: async () => ({}) },
  };
  try {
    const TOOLS = new Map();
    registerTabsActivate({ TOOLS, o: async () => 1, O: async () => ({ id: 1, windowId: 7 }), bool: Boolean, _b: () => ({ preventFocusSteal: false }) });
    const result = await TOOLS.get("tabs_activate")({ tabId: 1 });
    assert.equal(result.data.status, "unknown");
    assert.equal(result.data.observed.tabActive, null);
    assert.equal(result.data.observed.windowFocused, null);
    assert.equal(result.data.focusOutcome, "unknown");
  } finally { globalThis.chrome = previous; }
});

test("activate_window reports observed focus rather than the requested value", async () => {
  const previous = globalThis.chrome;
  let reads = 0;
  globalThis.chrome = {
    tabs: { get: async (id) => ({ id, windowId: 9, active: true }) },
    windows: {
      update: async (id, patch) => ({ id, ...patch, focused: false }),
      get: async (id) => { reads++; return { id, focused: reads === 1 }; },
    },
    storage: { local: { get: async () => ({}), set: async () => {} } },
  };
  try {
    const cdp = { sessions: new Map(), send: async () => ({ result: { value: "visible" } }) };
    registerTools({}, cdp, { getConfig: () => ({ preventFocusSteal: false, focusPolicy: "allow" }) });
    const result = await TOOLS.get("activate_window")({ tabId: 5 });
    assert.equal(reads, 2);
    assert.equal(result.data.applied.focused, false, "the API response must not be rewritten to the requested value");
    assert.equal(result.data.observed.focused, false);
    assert.equal(result.data.status, "partial");
  } finally {
    globalThis.chrome = previous;
  }
});
