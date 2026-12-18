// G6/NX05: local file URL boundary
// tabs_open, navigate, and cdp_raw (Page.navigate / Target.createTarget)
// validate target URLs through j(url) in tools-core.js.
// only valid local file:/// URLs are accepted; ambiguous authorities and control characters are still rejected.
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join } from "node:path";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const { j } = await import(pathToFileURL(join(ROOT, "lib/tools-core.js")).href);
const { registerCdpRaw } = await import(pathToFileURL(join(ROOT, "lib/tools/inspect.js")).href);
const { E, ToolError } = await import(pathToFileURL(join(ROOT, "lib/errors.js")).href);

test("j(url): accepts normalized local file URLs",()=>{assert.equal(j("file:///D:/local%20folder/%E2%9C%93.html#section"),"file:///D:/local%20folder/%E2%9C%93.html#section");assert.equal(j("file:///C:/local%20folder/page.html"),"file:///C:/local%20folder/page.html");});

test("j(url): accepts FILE casing and rejects ambiguous, remote, and authority-bearing file URLs", () => {
  for (const bad of ["file:/etc/passwd", "file:relative/path", "file://server/share/index.html", "file://user@host/path", "file:///D:/a%2Fb.html", "filesystem:http://a.test/temporary/x"]) {
    assert.throws(
      () => j(bad),
      (err) => err?.code === "E_BAD_ARGS",
      `${bad} must throw E_BAD_ARGS`,
    );
  }
  assert.equal(j("FILE:///C:/Windows/System32/hosts"),"file:///C:/Windows/System32/hosts");
  assert.equal(j("  file:///D:/local%20folder/page.html  "),"file:///D:/local%20folder/page.html");
});

test("j(url): rejects UNC-style paths, malformed escapes, and percent-encoded controls", () => {
  for (const bad of [
    "file:////server/share/page.html",
    "file:///D:/local/a%00b.html",
    "file:///D:/local/a%1fb.html",
    "file:///D:/local/a%7fb.html",
    "file:///D:/local/a%zz.html",
    "file:///D:/local/a%.html",
  ]) {
    assert.throws(() => j(bad), (err) => err?.code === "E_BAD_ARGS", `${bad} must throw E_BAD_ARGS`);
  }
});

test("j(url): rejects URLs with ASCII control characters", () => {
  for (const bad of ["fi\tle:///etc/passwd", "https://example.com/\nbad", "file:///a\x00b"]) {
    assert.throws(
      () => j(bad),
      (err) => err?.code === "E_BAD_ARGS",
      `control char URL ${JSON.stringify(bad)} must throw E_BAD_ARGS`,
    );
  }
});

test("j(url): allows https:// URLs", () => {
  const result = j("https://example.com/path");
  assert.equal(result, "https://example.com/path");
});

test("j(url): allows http:// URLs", () => {
  const result = j("http://localhost:3000");
  assert.equal(result, "http://localhost:3000");
});

test("j(url): allows about:blank", () => {
  const result = j("about:blank");
  assert.equal(result, "about:blank");
});

test("j(url): prepends https:// for bare domains", () => {
  const result = j("example.com");
  assert.equal(result, "https://example.com");
});

test("j(url): rejects empty string", () => {
  assert.throws(() => j(""), /Can url/, "empty string must throw");
});

// Navigation tools use j(url) internally, so the guard applies to both
// tabs_open and navigate. We verify by importing and exercising the navigation
// registration with a stub context, confirming the error propagates.
test("registerTabsOpen: rejects file authorities before any browser operation", async () => {
  // This test verifies the guard is wired into the navigation layer.
  // We build a minimal stub TOOLS map and call tabs_open with a file:// URL.
  const { registerTabsOpen } = await import(
    pathToFileURL(join(ROOT, "lib/tools/navigation.js")).href
  );
  const TOOLS = new Map();
  registerTabsOpen({
    TOOLS,
    j,
    N: () => "client1",
    _b: () => null,
    bool: (v, def) => (v === undefined ? def : Boolean(v)),
    _N: new Map(),
    _T: /^$/,
    leases: { assertAccess: () => {} },
    M: { send: async () => null, pageEpoch: () => 0 },
    store: { invalidateTab: () => {} },
    waitForNavigation: async () => ({}),
    num: (v, def) => (typeof v === "number" ? v : def),
    O: async (id) => ({ id, url: "about:blank", title: "" }),
    v: (u) => u,
  });
  const tabsOpen = TOOLS.get("tabs_open");
  assert.ok(tabsOpen, "tabs_open must be registered");
  await assert.rejects(
    () => tabsOpen({ url: "file://server/share/page.html" }),
    (err) => {
      assert.match(String(err.message ?? err), /URL file/i, "UNC file authority must be rejected");
      return true;
    },
    "tabs_open with file:// URL must throw",
  );
  const previousChrome = globalThis.chrome;
  globalThis.chrome = { extension: { isAllowedFileSchemeAccess: async () => false }, runtime: { id: "test-extension" } };
  await assert.rejects(
    () => tabsOpen({ url: "file:///D:/local/page.html", reuse: false }),
    (err) => err?.code === "E_UNSUPPORTED" && err?.details?.reason === "file_access_disabled" && /chrome:\/\/extensions/.test(err?.details?.settingsUrl ?? ""),
  );
  let created = null;
  globalThis.chrome = { extension: { isAllowedFileSchemeAccess: async () => true }, runtime: { id: "test-extension" }, tabs: { create: async (args) => { created = args; return { id: 9, url: args.url, windowId: 1 }; } } };
  await tabsOpen({ url: "file:///D:/local/page.html", reuse: false, active: false });
  assert.equal(created.url, "file:///D:/local/page.html");
  assert.equal(created.active, false, "background file opening does not request an active tab");
  globalThis.chrome = previousChrome;
});

test("registerNavigateTools: rejects UNC file URLs before any browser operation", async () => {
  const { registerNavigateTools } = await import(
    pathToFileURL(join(ROOT, "lib/tools/navigation.js")).href
  );
  const TOOLS = new Map();
  registerNavigateTools({
    TOOLS,
    j,
    o: async () => 1,
    M: {
      ensureAttached: async () => {},
      send: async () => null,
      pageEpoch: () => 0,
    },
    bool: (v, def) => (v === undefined ? def : Boolean(v)),
    store: { invalidateTab: () => {} },
    waitForNavigation: async () => ({}),
    num: (v, def) => (typeof v === "number" ? v : def),
    O: async (id) => ({ id, url: "about:blank", title: "" }),
  });
  const navigate = TOOLS.get("navigate");
  assert.ok(navigate, "navigate must be registered");
  await assert.rejects(
    () => navigate({ url: "file://server/share/page.html" }),
    (err) => err?.code === "E_BAD_ARGS" && /URL file/i.test(String(err.message)),
    "navigate with file:// URL must throw E_BAD_ARGS",
  );
  const previousChrome = globalThis.chrome;
  globalThis.chrome = { extension: { isAllowedFileSchemeAccess: async () => false }, runtime: { id: "test-extension" } };
  await assert.rejects(
    () => navigate({ url: "file:///D:/local/page.html", tabId: 1 }),
    (err) => err?.code === "E_UNSUPPORTED" && err?.details?.reason === "file_access_disabled",
  );
  let updated = null;
  globalThis.chrome = { extension: { isAllowedFileSchemeAccess: async () => true }, runtime: { id: "test-extension" }, tabs: { update: async (id, args) => { updated = { id, ...args }; return updated; } } };
  await navigate({ url: "file:///D:/local/page.html", tabId: 1 });
  assert.equal(updated.url, "file:///D:/local/page.html");
  globalThis.chrome = previousChrome;
});

test("registerCdpRaw: rejects UNC file targets but allows local file targets", async () => {
  const TOOLS = new Map();
  let cdpSent = 0;
  let sentParams = null;
  registerCdpRaw({
    TOOLS,
    o: async () => 1,
    te: (c, m, o) => new ToolError(c, m, o),
    E,
    _b: () => ({ allowRawCdp: true }),
    M: {
      send: async (_id, _method, params) => {
        cdpSent += 1;
        sentParams = params;
        return { result: {} };
      },
    },
    num: (v, def) => (typeof v === "number" ? v : def),
    jsonBrief: (v) => JSON.stringify(v),
  });
  const cdpRaw = TOOLS.get("cdp_raw");
  assert.ok(cdpRaw, "cdp_raw must be registered");
  const previousChrome = globalThis.chrome;
  globalThis.chrome = { extension: { isAllowedFileSchemeAccess: async () => { globalThis.chrome.extension.isAllowedFileSchemeAccess.mockCalls += 1; return false; } }, runtime: { id: "test-extension" } };
  globalThis.chrome.extension.isAllowedFileSchemeAccess.mockCalls = 0;

  for (const method of ["Page.navigate", "Target.createTarget"]) {
    await assert.rejects(
      () => cdpRaw({ method, params: { url: "file://server/share/page.html" } }),
      (err) => err?.code === "E_BAD_ARGS" && /URL file/i.test(String(err.message)),
      `cdp_raw ${method} with a remote file authority must throw E_BAD_ARGS`,
    );
  }
  assert.equal(cdpSent, 0, "no CDP command may be sent for rejected file:// URLs");

  await assert.rejects(
    () => cdpRaw({ method: "Page.navigate", params: { url: " file:///D:/local/page.html " } }),
    (err) => err?.code === "E_UNSUPPORTED" && err?.details?.reason === "file_access_disabled",
  );
  assert.equal(globalThis.chrome.extension.isAllowedFileSchemeAccess.mockCalls, 1, "whitespace file URL must be normalized before permission probing");
  assert.equal(cdpSent, 0, "permission denial must happen before CDP dispatch");

  globalThis.chrome = { extension: {} };
  await assert.rejects(
    () => cdpRaw({ method: "Page.navigate", params: { url: "file:///D:/local/page.html" } }),
    (err) => err?.code === "E_UNSUPPORTED" && err?.details?.reason === "file_access_state_unknown",
  );
  assert.equal(cdpSent, 0, "missing permission API must fail closed");
  globalThis.chrome = { extension: { isAllowedFileSchemeAccess: async () => { throw new Error("permission state unavailable"); } } };
  await assert.rejects(
    () => cdpRaw({ method: "Page.navigate", params: { url: "file:///D:/local/page.html" } }),
    (err) => err?.code === "E_UNSUPPORTED" && err?.details?.reason === "file_access_state_unknown",
  );
  assert.equal(cdpSent, 0, "rejected permission query must fail closed");

  globalThis.chrome = { extension: { isAllowedFileSchemeAccess: async () => true }, runtime: { id: "test-extension" } };
  await cdpRaw({ method: "Page.navigate", params: { url: " https://example.com/path " } });
  assert.equal(sentParams.url, "https://example.com/path", "cdp_raw dispatches the normalized HTTP URL");
  await cdpRaw({ method: "Page.navigate", params: { url: " file:///D:/local/page.html " } });
  assert.equal(sentParams.url, "file:///D:/local/page.html", "cdp_raw dispatches the canonical local file URL");
  assert.equal(cdpSent, 2, "only the HTTP and explicitly permitted local targets reach CDP");
  globalThis.chrome = previousChrome;
});
