// test/unit/policy.test.mjs — pure policy engine (no chrome mock needed)

import test from "node:test";
import assert from "node:assert/strict";
import { E } from "../../lib/errors.js";
import {
  POLICY_DEFAULTS,
  actionMatches,
  actionsFor,
  checkPolicy,
  globMatch,
  normalizeOrigin,
  normalizePolicy,
  originAllowed,
  targetOrigins,
  urlOrigin,
} from "../../lib/policy.js";

test("normalizePolicy canonicalizes origins, keeps globs, and accepts the legacy deny alias", () => {
  const policy = normalizePolicy({
    allowedOrigins: ["app.company.com", "https://app.company.com/path", "https://*.corp.test", "*"],
    deny: ["navigate:*", "upload_file", "downloads.start"],
    requireConfirm: ["cdp_raw", "click:submit"],
  });
  assert.deepEqual(policy.allowedOrigins, ["https://app.company.com", "https://*.corp.test"]);
  assert.deepEqual(policy.denied, ["navigate:*", "upload_file", "downloads.start"]);
  assert.deepEqual(policy.requireConfirm, ["cdp_raw", "click:submit"]);
});

test("normalizePolicy rejects malformed entries instead of silently accepting them", () => {
  assert.throws(() => normalizePolicy({ allowedOrigins: ["://bad host"] }), /allowedOrigins/);
  assert.throws(() => normalizePolicy({ denied: ["navigate; rm -rf"] }), /action glob/);
  assert.throws(() => normalizePolicy({ requireConfirm: ["x".repeat(200)] }), /action glob/);
});

test("normalizePolicy defaults to allow-all with no actions", () => {
  assert.deepEqual(normalizePolicy({}), { ...POLICY_DEFAULTS, allowedOrigins: [], denied: [], requireConfirm: [] });
});

test("origin normalization accepts bare hosts, strips paths, and supports wildcards", () => {
  assert.equal(normalizeOrigin("https://app.company.com/login?x=1"), "https://app.company.com");
  assert.equal(normalizeOrigin("app.company.com"), "https://app.company.com");
  assert.equal(normalizeOrigin("https://*.company.com"), "https://*.company.com");
  assert.equal(normalizeOrigin("about:blank"), "about:blank");
  assert.equal(normalizeOrigin(""), null);
  assert.equal(urlOrigin("localhost:3000/a"), "https://localhost:3000");
});

test("empty allowedOrigins means allow all; wildcard subdomains work", () => {
  assert.equal(originAllowed("https://evil.test", []), true);
  assert.equal(originAllowed("https://app.company.com", ["https://app.company.com"]), true);
  assert.equal(originAllowed("https://evil.test", ["https://app.company.com"]), false);
  assert.equal(originAllowed("https://a.company.com", ["https://*.company.com"]), true);
  assert.equal(originAllowed("https://company.com", ["https://*.company.com"]), false);
});

test("action globs treat . and : alike, and base names cover child actions", () => {
  assert.equal(actionMatches("downloads.start", "downloads:start"), true);
  assert.equal(actionMatches("downloads", "downloads:start"), true);
  assert.equal(actionMatches("downloads:*", "downloads:start"), true);
  assert.equal(actionMatches("d*:start", "downloads:start"), true);
  assert.equal(actionMatches("click:submit", "click"), false);
  assert.equal(actionMatches("navigate", "navigate_back"), false);
  assert.equal(globMatch("https://*.company.com", "https://a.company.com"), true);
});

test("actionsFor derives action labels, click:submit, and cdp_raw equivalents", () => {
  assert.deepEqual(actionsFor("downloads", { action: "start" }), ["downloads", "downloads:start"]);
  assert.deepEqual(actionsFor("click", { submit: true }), ["click", "click:submit"]);
  assert.equal(actionsFor("click", {}).includes("click:submit"), false);
  assert.ok(actionsFor("click", { selector: "#submit-order" }).includes("click:submit"));
  const raw = actionsFor("cdp_raw", { method: "Page.navigate" });
  assert.ok(raw.includes("cdp_raw"));
  assert.ok(raw.includes("cdp_raw:Page.navigate"));
  assert.ok(raw.includes("navigate"));
});

test("read tools on an already-open local file still require the exact file allowlist", () => {
  const tabUrl = "file:///D:/private/notes.html";
  assert.deepEqual(targetOrigins("snapshot", {}, { tabUrl }), ["file://"]);
  assert.deepEqual(targetOrigins("read_text", {}, { tabUrl }), ["file://"]);
  assert.deepEqual(targetOrigins("evaluate", {}, { tabUrl }), ["file://"]);
  const denied = checkPolicy({ allowedOrigins: [], denied: [], requireConfirm: [] }, {
    tool: "snapshot", args: {}, tabUrl,
  });
  assert.equal(denied.ok, false);
  assert.equal(denied.details.origin, "file://");
  const allowed = checkPolicy({ allowedOrigins: ["file://"], denied: [], requireConfirm: [] }, {
    tool: "snapshot", args: {}, tabUrl,
  });
  assert.equal(allowed.ok, true);
});

test("explicit navigation checks its destination without requiring source-file permission", () => {
  const source = "file:///D:/private/source.html";
  assert.deepEqual(targetOrigins("navigate", { url: "https://allowed.test/next" }, { tabUrl: source }), ["https://allowed.test"]);
  assert.deepEqual(targetOrigins("navigate_back", { tabId: 3 }, { tabUrl: "https://start.test/", historyTargetUrl: source }), ["file://"]);
  assert.deepEqual(targetOrigins("navigate_forward", { tabId: 3 }, { tabUrl: "https://start.test/", historyTargetUrl: source }), ["file://"]);
  assert.deepEqual(targetOrigins("navigate", { url: "back", tabId: 3 }, { tabUrl: "https://start.test/", historyTargetUrl: source }), ["file://"]);
  const deniedHistory = checkPolicy({ ...POLICY_DEFAULTS, allowedOrigins: ["https://start.test"] }, {
    tool: "navigate_back", args: { tabId: 3 }, tabUrl: "https://start.test/", historyTargetUrl: source,
  });
  assert.equal(deniedHistory.ok, false, "the history destination, not just the current page, must pass the allowlist");
  assert.equal(deniedHistory.details.origin, "file://");
  const unknownHistory = checkPolicy({ ...POLICY_DEFAULTS, allowedOrigins: ["https://start.test"] }, {
    tool: "navigate_back", args: { tabId: 3 }, tabUrl: "https://start.test/",
  });
  assert.equal(unknownHistory.ok, false, "an unavailable history destination must fail closed when an allowlist is active");
  assert.equal(unknownHistory.details.origin, null);
  assert.deepEqual(targetOrigins("cdp_raw", { method: "Page.navigateToHistoryEntry", params: { entryId: 8 } }, {
    tabUrl: "https://start.test/", historyTargetUrl: source,
  }), ["file://"]);
  const deniedRawHistory = checkPolicy({ ...POLICY_DEFAULTS, allowedOrigins: ["https://start.test"] }, {
    tool: "cdp_raw", args: { method: "Page.navigateToHistoryEntry", params: { entryId: 8 } },
    tabUrl: "https://start.test/", historyTargetUrl: source,
  });
  assert.equal(deniedRawHistory.ok, false);
  assert.equal(deniedRawHistory.details.origin, "file://");
});
test("targetOrigins covers navigate, tabs_open, downloads, and cdp_raw Page.navigate", () => {
  assert.deepEqual(targetOrigins("navigate", { url: "https://allowed.test/x" }), ["https://allowed.test"]);
  assert.deepEqual(targetOrigins("tabs_open", { url: "allowed.test" }), ["https://allowed.test"]);
  assert.deepEqual(targetOrigins("downloads", { action: "start", url: "https://files.test/a.zip" }), [
    "https://files.test",
  ]);
  assert.deepEqual(targetOrigins("cdp_raw", { method: "Page.navigate", params: { url: "https://evil.test" } }), [
    "https://evil.test",
  ]);
  assert.deepEqual(targetOrigins("click", { url: "https://ignored.test" }), []);
});

test("a detail glob such as downloads.start gates start but not list", () => {
  const policy = { allowedOrigins: [], denied: ["downloads.start"], requireConfirm: [] };
  const start = checkPolicy(policy, { tool: "downloads", args: { action: "start" } });
  assert.equal(start.code, E.POLICY_DENIED);
  const list = checkPolicy(policy, { tool: "downloads", args: { action: "list" } });
  assert.equal(list.ok, true);
});

test("allowlist denies a missing/unknown origin; empty allowlist allows it", () => {
  assert.equal(originAllowed(null, []), true);
  assert.equal(originAllowed("", []), true);
  assert.equal(originAllowed(null, ["https://allowed.test"]), false);
  assert.equal(originAllowed("", ["https://allowed.test"]), false);
});

test("unparseable navigate target is E_POLICY_DENIED when the allowlist is active", () => {
  const policy = { allowedOrigins: ["https://allowed.test"], denied: [], requireConfirm: [] };
  const decision = checkPolicy(policy, { tool: "navigate", args: { url: "http://[::1" } });
  assert.equal(decision.code, E.POLICY_DENIED);
  assert.equal(decision.reason, "origin_not_allowed");
  assert.equal(decision.details.origin, null);
  assert.deepEqual(targetOrigins("navigate", { url: "http://[::1" }), [null]);

  // With no allowlist the policy is allow-all; the tool validates the URL itself.
  const open = checkPolicy(
    { allowedOrigins: [], denied: [], requireConfirm: [] },
    { tool: "navigate", args: { url: "http://[::1" } },
  );
  assert.equal(open.ok, true);
});

test("checkPolicy denies an origin outside allowedOrigins", () => {
  const decision = checkPolicy(
    { allowedOrigins: ["https://allowed.test"], denied: [], requireConfirm: [] },
    { tool: "navigate", args: { url: "https://evil.test/" } },
  );
  assert.equal(decision.ok, false);
  assert.equal(decision.code, E.POLICY_DENIED);
  assert.equal(decision.reason, "origin_not_allowed");
  assert.equal(decision.details.origin, "https://evil.test");
});

test("checkPolicy denies actions and lets requireConfirm pass only with confirm:true", () => {
  const denied = checkPolicy(
    { allowedOrigins: [], denied: ["upload_file"], requireConfirm: [] },
    { tool: "upload_file", args: { files: ["C:/x.pdf"] } },
  );
  assert.equal(denied.code, E.POLICY_DENIED);
  assert.equal(denied.details.action, "upload_file");

  const policy = { allowedOrigins: [], denied: [], requireConfirm: ["downloads"] };
  const confirm = checkPolicy(policy, { tool: "downloads", args: { action: "start", url: "https://files.test/a" } });
  assert.equal(confirm.ok, false);
  assert.equal(confirm.code, E.CONFIRM_REQUIRED);
  assert.equal(confirm.details.action, "downloads");

  const confirmed = checkPolicy(policy, {
    tool: "downloads",
    args: { action: "start", confirm: true },
  });
  assert.equal(confirmed.ok, true);
  // Chi boolean true moi tinh; chuoi "true" khong duoc coi la xac nhan.
  const stringConfirm = checkPolicy(policy, { tool: "downloads", args: { action: "start", confirm: "true" } });
  assert.equal(stringConfirm.code, E.CONFIRM_REQUIRED);
});

test("deny wins over requireConfirm for the same action", () => {
  const decision = checkPolicy(
    { allowedOrigins: [], denied: ["cdp_raw"], requireConfirm: ["cdp_raw"] },
    { tool: "cdp_raw", args: { method: "Page.navigate" } },
  );
  assert.equal(decision.code, E.POLICY_DENIED);
});

test("cdp_raw Page.navigate inherits navigate deny/confirm and origin policy", () => {
  const deniedNavigate = checkPolicy(
    { allowedOrigins: [], denied: ["navigate"], requireConfirm: [] },
    { tool: "cdp_raw", args: { method: "Page.navigate", params: { url: "https://allowed.test" } } },
  );
  assert.equal(deniedNavigate.code, E.POLICY_DENIED);
  assert.equal(deniedNavigate.details.action, "navigate");

  const confirmNavigate = checkPolicy(
    { allowedOrigins: [], denied: [], requireConfirm: ["navigate"] },
    { tool: "cdp_raw", args: { method: "Page.navigate", params: { url: "https://allowed.test" } } },
  );
  assert.equal(confirmNavigate.code, E.CONFIRM_REQUIRED);

  const origin = checkPolicy(
    { allowedOrigins: ["https://allowed.test"], denied: [], requireConfirm: [] },
    { tool: "cdp_raw", args: { method: "Page.navigate", params: { url: "https://evil.test" } } },
  );
  assert.equal(origin.code, E.POLICY_DENIED);
  assert.equal(origin.reason, "origin_not_allowed");
});

test("B-8: cdp_raw cookie/evaluate/response-body methods inherit their tool actions", () => {
  const setCookie = actionsFor("cdp_raw", { method: "Network.setCookie" });
  assert.ok(setCookie.includes("cookies:set"));
  assert.ok(setCookie.includes("session_import"));

  const getAll = actionsFor("cdp_raw", { method: "Network.getAllCookies" });
  assert.ok(getAll.includes("session_export"));
  assert.ok(getAll.includes("cookies:get"));

  const evaluate = actionsFor("cdp_raw", { method: "Runtime.evaluate" });
  assert.ok(evaluate.includes("evaluate"));
  assert.ok(actionsFor("cdp_raw", { method: "Runtime.callFunctionOn" }).includes("evaluate"));
  assert.ok(actionsFor("cdp_raw", { method: "Network.setCookies" }).includes("cookies:set"));
  assert.ok(actionsFor("cdp_raw", { method: "Storage.setCookies" }).includes("session_import"));
  assert.ok(actionsFor("cdp_raw", { method: "Storage.clearCookies" }).includes("cookies:delete"));

  const body = actionsFor("cdp_raw", { method: "Network.getResponseBody" });
  assert.ok(body.includes("network:body"));

  const denyCookies = checkPolicy(
    { allowedOrigins: [], denied: ["cookies"], requireConfirm: [] },
    { tool: "cdp_raw", args: { method: "Network.setCookie", params: { domain: "evil.test" } } },
  );
  assert.equal(denyCookies.code, E.POLICY_DENIED);
  assert.equal(denyCookies.details.action, "cookies:set");

  const denyEvaluate = checkPolicy(
    { allowedOrigins: [], denied: ["evaluate"], requireConfirm: [] },
    { tool: "cdp_raw", args: { method: "Runtime.evaluate", params: { expression: "1" } } },
  );
  assert.equal(denyEvaluate.code, E.POLICY_DENIED);

  const denyExport = checkPolicy(
    { allowedOrigins: [], denied: ["session_export"], requireConfirm: [] },
    { tool: "cdp_raw", args: { method: "Network.getAllCookies", params: {} } },
  );
  assert.equal(denyExport.code, E.POLICY_DENIED);
});

test("B-8: cdp_raw cookie writes require confirm by default and respect allowedOrigins", () => {
  const pending = checkPolicy(
    { allowedOrigins: [], denied: [], requireConfirm: [] },
    { tool: "cdp_raw", args: { method: "Network.setCookie", params: { domain: "app.test", name: "sid", value: "x" } } },
  );
  assert.equal(pending.code, E.CONFIRM_REQUIRED);
  assert.equal(pending.details.action, "cookies:set");

  const denied = checkPolicy(
    { allowedOrigins: ["https://app.allowed.test"], denied: [], requireConfirm: [] },
    { tool: "cdp_raw", args: { method: "Network.setCookie", params: { url: "https://evil.test/", name: "sid" } } },
  );
  assert.equal(denied.code, E.POLICY_DENIED);
  assert.equal(denied.reason, "origin_not_allowed");

  const allowed = checkPolicy(
    { allowedOrigins: ["https://app.allowed.test"], denied: [], requireConfirm: [] },
    { tool: "cdp_raw", args: { method: "Network.setCookie", params: { url: "https://app.allowed.test/", name: "sid" }, confirm: true } },
  );
  assert.equal(allowed.ok, true);
});

test("B-7: redactSensitive:false adds screenshot:unredacted (screenshot, visual, raw CDP)", () => {
  assert.ok(actionsFor("screenshot", { redactSensitive: false }).includes("screenshot:unredacted"));
  assert.equal(actionsFor("screenshot", {}).includes("screenshot:unredacted"), false);
  assert.equal(actionsFor("screenshot", { redactSensitive: "false" }).includes("screenshot:unredacted"), false);
  const visual = actionsFor("visual_diff", { redactSensitive: false });
  assert.ok(visual.includes("visual_diff:unredacted"));
  assert.ok(visual.includes("screenshot:unredacted"));
  assert.ok(actionsFor("cdp_raw", { method: "Page.captureScreenshot" }).includes("screenshot:unredacted"));

  const denied = checkPolicy(
    { allowedOrigins: [], denied: ["screenshot:unredacted"], requireConfirm: [] },
    { tool: "screenshot", args: { redactSensitive: false } },
  );
  assert.equal(denied.code, E.POLICY_DENIED);
  const stillSafe = checkPolicy(
    { allowedOrigins: [], denied: ["screenshot:unredacted"], requireConfirm: [] },
    { tool: "screenshot", args: {} },
  );
  assert.equal(stillSafe.ok, true);

  const confirm = checkPolicy(
    { allowedOrigins: [], denied: [], requireConfirm: ["screenshot:unredacted"] },
    { tool: "screenshot", args: { redactSensitive: false } },
  );
  assert.equal(confirm.code, E.CONFIRM_REQUIRED);
});

test("B-3: cookies maps url/domain/tab origin and writes require confirm by default", () => {
  assert.deepEqual(targetOrigins("cookies", { action: "set", url: "https://app.test/x" }), ["https://app.test"]);
  assert.deepEqual(targetOrigins("cookies", { action: "set", domain: ".app.test", path: "/x" }), ["https://app.test"]);
  assert.deepEqual(targetOrigins("cookies", { action: "get" }, { tabUrl: "https://tab.test/a" }), ["https://tab.test"]);

  const denied = checkPolicy(
    { allowedOrigins: ["https://app.allowed.test"], denied: [], requireConfirm: [] },
    { tool: "cookies", args: { action: "set", domain: "evil.test", name: "sid", value: "x" }, tabUrl: "https://app.allowed.test/" },
  );
  assert.equal(denied.code, E.POLICY_DENIED);
  assert.equal(denied.reason, "origin_not_allowed");

  const pendingSet = checkPolicy(
    { allowedOrigins: [], denied: [], requireConfirm: [] },
    { tool: "cookies", args: { action: "set", domain: "app.test", name: "sid", value: "x" } },
  );
  assert.equal(pendingSet.code, E.CONFIRM_REQUIRED);
  assert.equal(pendingSet.details.action, "cookies:set");

  const pendingDelete = checkPolicy(
    { allowedOrigins: [], denied: [], requireConfirm: [] },
    { tool: "cookies", args: { action: "delete", domain: "app.test", name: "sid" } },
  );
  assert.equal(pendingDelete.code, E.CONFIRM_REQUIRED);
  assert.equal(pendingDelete.details.action, "cookies:delete");

  // url allowed + domain evil: handler uu tien domain, nen policy phai thay ca hai.
  const mixed = checkPolicy(
    { allowedOrigins: ["https://app.allowed.test"], denied: [], requireConfirm: [] },
    {
      tool: "cookies",
      args: { action: "set", url: "https://app.allowed.test/", domain: "evil.test", name: "sid", value: "x", confirm: true },
    },
  );
  assert.equal(mixed.code, E.POLICY_DENIED);
  assert.equal(mixed.details.origin, "https://evil.test");

  // get khong bi confirm gate; van chi doc khi origin hop le.
  const get = checkPolicy(
    { allowedOrigins: [], denied: [], requireConfirm: [] },
    { tool: "cookies", args: { action: "get" }, tabUrl: "https://tab.test/" },
  );
  assert.equal(get.ok, true);

  const getDenied = checkPolicy(
    { allowedOrigins: ["https://app.allowed.test"], denied: [], requireConfirm: [] },
    { tool: "cookies", args: { action: "get" }, tabUrl: "https://evil.test/" },
  );
  assert.equal(getDenied.code, E.POLICY_DENIED);
});

test("B-1: session_export without origins checks the tab origin", () => {
  const denied = checkPolicy(
    { allowedOrigins: ["https://app.allowed.test"], denied: [], requireConfirm: [] },
    { tool: "session_export", args: { tabId: 1 }, tabUrl: "https://evil.test/inbox" },
  );
  assert.equal(denied.code, E.POLICY_DENIED);
  assert.equal(denied.reason, "origin_not_allowed");
  assert.equal(denied.details.origin, "https://evil.test");

  const allowed = checkPolicy(
    { allowedOrigins: ["https://app.allowed.test"], denied: [], requireConfirm: [] },
    { tool: "session_export", args: { tabId: 1, confirm: true }, tabUrl: "https://app.allowed.test/dashboard" },
  );
  assert.equal(allowed.ok, true);
  assert.deepEqual(allowed.origins, ["https://app.allowed.test"]);

  // Co tabUrl null (tab khong doc duoc) cung fail closed.
  const unknown = checkPolicy(
    { allowedOrigins: ["https://app.allowed.test"], denied: [], requireConfirm: [] },
    { tool: "session_export", args: { tabId: 1 }, tabUrl: null },
  );
  assert.equal(unknown.code, E.POLICY_DENIED);
});

test("B-5: a broken allowlist fails closed for origin checks, empty stays allow-all", () => {
  const broken = { allowedOrigins: [], denied: [], requireConfirm: [], broken: true };
  const denied = checkPolicy(broken, { tool: "navigate", args: { url: "https://evil.test/x" } });
  assert.equal(denied.code, E.POLICY_DENIED);
  assert.equal(denied.reason, "allowlist_broken");
  assert.deepEqual(denied.details.allowedOrigins, []);

  // Tool khong co origin dich van chay (giong corrupted-policy test cu).
  assert.equal(checkPolicy(broken, { tool: "snapshot", args: { tabId: 1 } }).ok, true);

  const empty = { allowedOrigins: [], denied: [], requireConfirm: [] };
  assert.equal(checkPolicy(empty, { tool: "navigate", args: { url: "https://evil.test/x" } }).ok, true);
});

test("B-3: cookies get without url/tab context fails closed under an allowlist", () => {
  const getUnknown = checkPolicy(
    { allowedOrigins: ["https://app.allowed.test"], denied: [], requireConfirm: [] },
    { tool: "cookies", args: { action: "get" } },
  );
  assert.equal(getUnknown.code, E.POLICY_DENIED);
  assert.equal(getUnknown.reason, "origin_not_allowed");
});
