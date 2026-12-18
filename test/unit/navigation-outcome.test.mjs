import test from "node:test";
import assert from "node:assert/strict";
import { registerNavigateReload } from "../../lib/tools/navigation.js";

test("tabs_open preserves a missing local-file navigation failure", async () => {
  const previous = globalThis.chrome;
  globalThis.chrome = {
    extension: { isAllowedFileSchemeAccess: async () => true },
    tabs: { create: async () => ({ id: 12, windowId: 3 }) },
  };
  try {
    const TOOLS = new Map();
    const { registerTabsOpen } = await import("../../lib/tools/navigation.js");
    registerTabsOpen({
      TOOLS,
      j: (url) => String(url),
      N: (args) => args.__clientId ?? "c1",
      _b: () => ({ reuseExistingTab: false, preventFocusSteal: false, agentWindowIsolation: false }),
      focusAllowed: () => true,
      bool: (value, fallback = false) => value === undefined ? fallback : Boolean(value),
      _N: new Map(),
      _T: /never-match/,
      leases: { assertOwnerMayDispatch() {} },
      M: { pageEpoch: () => 0, send: async () => ({}), ensureAttached: async () => {} },
      store: { invalidateTab() {} },
      waitForNavigation: async () => ({ failed: true, failureCode: "net::ERR_FILE_NOT_FOUND", failureReason: "file_missing", waitedMs: 12 }),
      num: (value, fallback) => Number(value ?? fallback),
      O: async (id) => ({ id, url: "chrome-error://chromewebdata/", title: "File not found" }),
      v: (value) => String(value),
    });
    const result = await TOOLS.get("tabs_open")({ url: "file:///D:/missing.html", tabId: 12, active: false });
    assert.equal(result.data.failed, true);
    assert.equal(result.data.failureCode, "net::ERR_FILE_NOT_FOUND");
    assert.match(result.text, /failed: net::ERR_FILE_NOT_FOUND/);
  } finally { globalThis.chrome = previous; }
});

test("tabs_open preserves a missing local-file navigation failure when reusing a tab", async () => {
  const previous = globalThis.chrome;
  globalThis.chrome = {
    extension: { isAllowedFileSchemeAccess: async () => true },
    tabs: {
      get: async (id) => ({ id, url: "https://old.test/", pinned: false }),
      update: async (id, patch) => ({ id, ...patch }),
    },
  };
  try {
    const TOOLS = new Map();
    const { registerTabsOpen } = await import("../../lib/tools/navigation.js");
    registerTabsOpen({
      TOOLS,
      j: (url) => String(url),
      N: (args) => args.__clientId ?? "c1",
      _b: () => ({ reuseExistingTab: true, preventFocusSteal: false, agentWindowIsolation: false }),
      focusAllowed: () => true,
      bool: (value, fallback = false) => value === undefined ? fallback : Boolean(value),
      _N: new Map(),
      _T: /never-match/,
      leases: { assertOwnerMayDispatch() {} },
      M: { pageEpoch: () => 0, send: async () => ({}), ensureAttached: async () => {} },
      store: { invalidateTab() {} },
      waitForNavigation: async () => ({ failed: true, failureCode: "net::ERR_FILE_NOT_FOUND", failureReason: "file_missing", waitedMs: 12 }),
      num: (value, fallback) => Number(value ?? fallback),
      O: async (id) => ({ id, url: "chrome-error://chromewebdata/", title: "File not found" }),
      v: (value) => String(value),
    });
    const result = await TOOLS.get("tabs_open")({ url: "file:///D:/missing.html", tabId: 12, active: false });
    assert.equal(result.data.reused, true);
    assert.equal(result.data.failed, true);
    assert.equal(result.data.failureCode, "net::ERR_FILE_NOT_FOUND");
    assert.match(result.text, /failed: net::ERR_FILE_NOT_FOUND/);
  } finally { globalThis.chrome = previous; }
});

test("navigate_reload does not report success when Chrome shows its connection error page", async () => {
  const TOOLS = new Map();
  let reloadIssued = false;
  const M = {
    async ensureAttached() {},
    pageEpoch: () => reloadIssued ? 1 : 0,
    async send(_id, method) {
      if (method === "Page.reload") { reloadIssued = true; return {}; }
      if (method === "Runtime.evaluate") {
        return { result: { value: { readyState: "complete", url: "chrome-error://chromewebdata/", title: "This site can’t be reached", visibility: "visible" } } };
      }
      return {};
    },
  };
  registerNavigateReload({
    TOOLS,
    o: async () => 7,
    M,
    store: { invalidateTab() {} },
    O: async () => ({ id: 7, url: reloadIssued ? "chrome-error://chromewebdata/" : "http://127.0.0.1:5197/", title: reloadIssued ? "This site can’t be reached" : "App" }),
    waitForNavigation: (await import("../../lib/wait.js")).waitForNavigation,
    num: (value, fallback) => Number(value ?? fallback),
  });
  const result = await TOOLS.get("navigate_reload")({ tabId: 7, timeoutMs: 200 });
  assert.match(result.text, /failed: CONNECTION_ERROR_PAGE/);
  assert.equal(result.data.reloaded, true, "the reload command itself was accepted");
  assert.equal(result.data.failed, true);
  assert.equal(result.data.loaded, false);
  assert.equal(result.data.failureCode, "CONNECTION_ERROR_PAGE");
  assert.equal(result.data.url, "chrome-error://chromewebdata/");
});
