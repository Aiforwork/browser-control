// test/unit/session.test.mjs — T49 export/import + redaction
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";
import {
  cookieCdpParams,
  cookieMatchesOrigin,
  filterCookies,
  parseHttpOrigin,
  validateSessionData,
  MAX_LOCAL_KEYS,
} from "../../lib/session.js";
import { ToolTrace, redactArgs } from "../../lib/trace.js";

const TAB_ORIGIN = "https://app.allowed.test";
const COOKIES = [
  {
    name: "sid",
    value: "SECRET-SID",
    domain: ".allowed.test",
    path: "/",
    expires: 1893456000,
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
  },
  {
    name: "other",
    value: "OTHER-SECRET",
    domain: ".evil.test",
    path: "/",
    expires: 1893456000,
    httpOnly: false,
    secure: true,
    sameSite: "Lax",
  },
];

function makeWorld({ cookies = COOKIES, local = { auth: "LS-SECRET" }, onSetCookie } = {}) {
  const mock = createChromeMock({
    tabs: [{ id: 1, title: "App", url: `${TAB_ORIGIN}/dashboard`, active: true, windowId: 10 }],
  });
  const cdp = new FakeCdp((tabId, method, params) => {
    if (method === "Network.getAllCookies") return { cookies };
    if (method === "Network.setCookie") return onSetCookie ? onSetCookie(params) : { success: true };
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      if (expr.includes("localStorage.length")) {
        return {
          result: {
            value: {
              origin: TAB_ORIGIN,
              items: local,
              keys: Object.keys(local).length,
              bytes: 32,
              truncatedKeys: false,
              truncatedBytes: false,
            },
          },
        };
      }
      if (expr.includes("localStorage.setItem")) {
        return { result: { value: { ok: true, written: Object.keys(local).length } } };
      }
      return { result: { value: null } };
    }
    return {};
  });
  registerTools({}, cdp, { store: new SnapshotStore(), getConfig: () => ({}) });
  return { mock, cdp };
}

const call = (name, args) => TOOLS.get(name)(args);

test("origin helpers never accept chrome://, devtools:// or about:", () => {
  assert.equal(parseHttpOrigin("https://app.allowed.test/path"), TAB_ORIGIN);
  assert.equal(parseHttpOrigin("http://app.allowed.test:8080"), "http://app.allowed.test:8080");
  for (const bad of ["chrome://settings", "devtools://devtools/bundled/x", "about:blank", "file:///tmp/a", "not a url"]) {
    assert.equal(parseHttpOrigin(bad), null, bad);
  }
});

test("cookie filtering matches host and subdomain, not unrelated origins", () => {
  const sid = COOKIES[0];
  assert.equal(cookieMatchesOrigin(sid, TAB_ORIGIN), true);
  assert.equal(cookieMatchesOrigin(sid, "https://allowed.test"), true);
  assert.equal(cookieMatchesOrigin(sid, "https://evil.test"), false);
  assert.deepEqual(filterCookies(COOKIES, [TAB_ORIGIN]).map((c) => c.name), ["sid"]);
});

test("import narrows a parent-domain cookie to the origin host", () => {
  const params = cookieCdpParams(
    { name: "sid", value: "X", domain: ".allowed.test", path: "/", secure: true, httpOnly: true },
    [TAB_ORIGIN],
  );
  assert.equal(params.domain, "app.allowed.test", "must not set a cookie for sibling domains");
  assert.equal(params.secure, true);
  assert.equal(params.httpOnly, true);
});

test("export filters cookies by origins, counts only, and never leaks values in text", async () => {
  const { cdp } = makeWorld();
  const res = await call("session_export", {
    tabId: 1,
    origins: [TAB_ORIGIN, "chrome://settings"],
  });
  assert.equal(res.data.version, 1);
  assert.deepEqual(res.data.origins, [TAB_ORIGIN]);
  assert.deepEqual(res.data.ignoredOrigins, ["chrome://settings"]);
  assert.deepEqual(res.data.cookies.map((c) => c.name), ["sid"]);
  assert.equal(res.data.cookies[0].value, "SECRET-SID");
  assert.equal(res.data.cookieCount, 1);
  assert.match(res.text, /1\/2 cookie/);
  assert.match(res.text, /Bo qua 1 origin khong phai http/);
  assert.equal(res.text.includes("SECRET-SID"), false, "text must not contain cookie values");
  assert.equal(res.text.includes("OTHER-SECRET"), false);
  assert.equal(cdp.callsOf("Network.getAllCookies").length, 1);
});

test("export refuses non-http origins instead of silently including them", async () => {
  makeWorld();
  await assert.rejects(
    () => call("session_export", { tabId: 1, origins: ["chrome://settings"] }),
    (e) => e.code === "E_BAD_ARGS",
  );
});

test("includeLocalStorage defaults off and is bounded when on", async () => {
  const { cdp } = makeWorld();
  const off = await call("session_export", { tabId: 1, origins: [TAB_ORIGIN] });
  assert.deepEqual(off.data.localStorage, {});
  assert.equal(cdp.calls.filter((c) => c.method === "Runtime.evaluate").length, 0);

  const on = await call("session_export", { tabId: 1, origins: [TAB_ORIGIN], includeLocalStorage: true });
  assert.deepEqual(on.data.localStorage, { [TAB_ORIGIN]: { auth: "LS-SECRET" } });
  assert.equal(on.data.localStorageKeys, 1);
  assert.equal(on.text.includes("LS-SECRET"), false, "text must not contain localStorage values");

  const expr = cdp.callsOf("Runtime.evaluate")[0].params.expression;
  assert.match(expr, new RegExp(`i >= ${MAX_LOCAL_KEYS}`));
  assert.match(expr, /200 \* 1024|204800/);
});

test("session_import without confirm is E_CONFIRM_REQUIRED and writes nothing", async () => {
  const { cdp } = makeWorld();
  const data = {
    version: 1,
    origins: [TAB_ORIGIN],
    cookies: [{ name: "sid", value: "NEW", domain: ".allowed.test", path: "/" }],
    localStorage: { [TAB_ORIGIN]: { auth: "NEW-LS" } },
  };
  for (const confirm of [undefined, false, "true", 1]) {
    await assert.rejects(
      () => call("session_import", { tabId: 1, data, confirm }),
      (e) => e.code === "E_CONFIRM_REQUIRED",
    );
  }
  assert.equal(cdp.calls.length, 0, "no CDP call before confirm");
});

test("session_import validates the whole payload before any CDP write", async () => {
  const { cdp } = makeWorld();
  const badVersion = await call("session_import", {
    tabId: 1,
    confirm: true,
    data: { version: 2, origins: [TAB_ORIGIN], cookies: [] },
  }).catch((e) => e);
  assert.equal(badVersion.code, "E_BAD_ARGS");

  const outsideScope = await call("session_import", {
    tabId: 1,
    confirm: true,
    data: {
      version: 1,
      origins: [TAB_ORIGIN],
      cookies: [{ name: "sid", value: "X", domain: ".evil.test", path: "/" }],
    },
  }).catch((e) => e);
  assert.equal(outsideScope.code, "E_BAD_ARGS");
  assert.match(outsideScope.message, /khong thuoc origins/);

  const badSameSite = await call("session_import", {
    tabId: 1,
    confirm: true,
    data: {
      version: 1,
      origins: [TAB_ORIGIN],
      cookies: [{ name: "sid", value: "X", domain: ".allowed.test", path: "/", sameSite: "weird" }],
    },
  }).catch((e) => e);
  assert.equal(badSameSite.code, "E_BAD_ARGS");
  assert.equal(cdp.calls.length, 0, "validation must happen before Network.enable/setCookie");
});

test("confirmed import writes cookies and the tab-origin localStorage, reporting counts only", async () => {
  const { cdp, mock } = makeWorld({ local: { auth: "LS-SECRET", theme: "dark" } });
  const data = {
    version: 1,
    origins: [TAB_ORIGIN],
    cookies: [
      {
        name: "sid",
        value: "IMPORT-SID",
        domain: ".allowed.test",
        path: "/",
        expires: 1893456000,
        httpOnly: true,
        secure: true,
        sameSite: "Lax",
      },
      { name: "pref", value: "dark", domain: "app.allowed.test", path: "/" },
    ],
    localStorage: { [TAB_ORIGIN]: { auth: "LS-SECRET", theme: "dark" } },
  };
  const res = await call("session_import", { tabId: 1, data, confirm: true });
  assert.equal(res.data.appliedCookies, 2);
  assert.equal(res.data.appliedLocalStorage, 2);
  assert.equal(res.data.targetOrigin, TAB_ORIGIN);

  const sets = cdp.callsOf("Network.setCookie").map((c) => c.params);
  assert.equal(sets.length, 2);
  assert.equal(sets[0].name, "sid");
  assert.equal(sets[0].value, "IMPORT-SID");
  assert.equal(sets[0].domain, "app.allowed.test", "parent-domain cookie is narrowed to the origin host");
  assert.equal(sets[0].sameSite, "Lax");
  assert.equal(sets[1].secure, false);

  const write = cdp.callsOf("Runtime.evaluate").find((c) => String(c.params.expression).includes("localStorage.setItem"));
  assert.ok(write, "localStorage write must run");
  assert.match(write.params.expression, /LS-SECRET/);

  assert.match(res.text, /2\/2 cookie/);
  assert.equal(res.text.includes("IMPORT-SID"), false);
  assert.equal(res.text.includes("LS-SECRET"), false);
  assert.equal(mock.callsOf("tabs.update").length, 0);
});

test("import stops on the first CDP error with a clear ToolError and no values", async () => {
  let n = 0;
  const { cdp } = makeWorld({
    onSetCookie: () => {
      n++;
      if (n === 2) throw new Error("cookie rejected by browser");
      return { success: true };
    },
  });
  const err = await call("session_import", {
    tabId: 1,
    confirm: true,
    data: {
      version: 1,
      origins: [TAB_ORIGIN],
      cookies: [
        { name: "a", value: "VALUE-A", domain: ".allowed.test", path: "/" },
        { name: "b", value: "VALUE-B", domain: ".allowed.test", path: "/" },
        { name: "c", value: "VALUE-C", domain: ".allowed.test", path: "/" },
      ],
      localStorage: { [TAB_ORIGIN]: { auth: "NOT-WRITTEN" } },
    },
  }).catch((e) => e);
  assert.ok(err.code);
  assert.equal(err.details.reason, "cookie_failed");
  assert.equal(err.details.appliedCookies, 1);
  assert.equal(err.details.totalCookies, 3);
  assert.equal(cdp.callsOf("Network.setCookie").length, 2, "must stop before the third cookie");
  assert.equal(cdp.callsOf("Runtime.evaluate").length, 0, "localStorage is not written after a cookie error");
  const raw = JSON.stringify(err);
  for (const secret of ["VALUE-A", "VALUE-B", "VALUE-C", "NOT-WRITTEN"]) assert.equal(raw.includes(secret), false, secret);
});

test("validateSessionData rejects out-of-scope localStorage and oversized values", () => {
  const base = { version: 1, origins: [TAB_ORIGIN], cookies: [] };
  assert.throws(() => validateSessionData({ ...base, localStorage: { "https://other.test": { a: "b" } } }), /khong nam trong origins/);
  const many = Object.fromEntries(Array.from({ length: MAX_LOCAL_KEYS + 1 }, (_, i) => [`k${i}`, "v"]));
  assert.throws(() => validateSessionData({ ...base, localStorage: { [TAB_ORIGIN]: many } }), /vuot 200 key/);
  assert.throws(() => validateSessionData({ ...base, cookies: [{ name: "a", value: "b", domain: ".allowed.test", path: "no-slash" }] }), /bat dau bang/);
});

test("trace drops session payloads, blocks replay and keeps only counts", () => {
  const t = new ToolTrace();
  t.record({
    tool: "session_import",
    clientId: "a",
    tabId: 1,
    args: {
      confirm: true,
      data: {
        origins: [TAB_ORIGIN],
        cookies: [{ name: "sid", value: "TRACE-COOKIE-SECRET" }],
        localStorage: { [TAB_ORIGIN]: { auth: "TRACE-LS-SECRET" } },
      },
    },
    result: { data: { appliedCookies: 1, appliedLocalStorage: 1, cookies: [{ value: "TRACE-RESULT-SECRET" }] } },
    ms: 1,
  });
  t.record({
    tool: "session_export",
    clientId: "a",
    tabId: 1,
    args: { origins: [TAB_ORIGIN], includeLocalStorage: true },
    result: { data: { cookieCount: 1, localStorageKeys: 1, cookies: [{ value: "TRACE-EXPORT-SECRET" }] } },
    ms: 1,
  });
  const dump = JSON.stringify(t.dump({ clientId: "a" }));
  for (const secret of ["TRACE-COOKIE-SECRET", "TRACE-LS-SECRET", "TRACE-RESULT-SECRET", "TRACE-EXPORT-SECRET"]) {
    assert.equal(dump.includes(secret), false, secret);
  }
  const plan = t.plan({ clientId: "a" });
  assert.equal(plan.steps[0].replayable, false, "import must not be replayed");
  assert.equal(plan.steps[0].destructive, true);
  assert.equal(plan.steps[1].destructive, false, "export is read-only");
  assert.equal(plan.steps[1].replayable, false);

  const args = redactArgs({ confirm: true, data: { cookies: [{ value: "RAW-SECRET" }] } });
  assert.equal(args.data, "[dropped]");
  assert.equal(JSON.stringify(args).includes("RAW-SECRET"), false);
});

test("session tools keep the six Chrome permissions and no host permissions", () => {
  const manifest = JSON.parse(readFileSync(new URL("../../manifest.json", import.meta.url), "utf8"));
  assert.deepEqual(manifest.permissions, ["debugger", "tabs", "storage", "alarms", "downloads", "contentSettings"]);
  assert.equal(manifest.permissions.includes("cookies"), false);
  assert.equal(manifest.host_permissions, undefined);
  assert.equal(JSON.stringify(manifest).includes("<all_urls>"), false);
});
