// test/integration/tiktok-follow-tool.test.mjs
//
// Chung minh `tiktok_follow` di qua registry THAT (registerTools) chu khong chi
// la module le: tab guard, policy lease, error shape va payload data. TikTok
// that duoc mo phong bang FakeCdp de test deterministic (khong goi mang).

import test from "node:test";
import assert from "node:assert/strict";

import { createChromeMock, FakeCdp } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";
import { followButtonSelector } from "../../lib/tiktok.js";

/** Fake TikTok: Page.navigate + Runtime.evaluate cho 2 probe cua lib/tiktok.js. */
function createTikTokFake({ following = [], loggedOut = false } = {}) {
  const state = {
    url: "https://www.tiktok.com/@si.pro84",
    following: new Set(following.map((u) => u.toLowerCase())),
    clicks: [],
    loggedOut,
  };
  const cdp = new FakeCdp((_tabId, method, params) => {
    if (method === "Page.navigate") {
      state.url = params.url;
      return {};
    }
    if (method === "Network.getCookies") {
      return {
        cookies: state.loggedOut
          ? [{ name: "guest_mode_flag", value: "1", httpOnly: false }]
          : [
              { name: "sessionid", value: "abc", httpOnly: true },
              { name: "sid_tt", value: "abc", httpOnly: true },
              { name: "uid_tt", value: "def", httpOnly: true },
            ],
      };
    }
    if (method !== "Runtime.evaluate") return {};
    const expr = String(params.expression ?? "");
    const currentUser = /@([A-Za-z0-9._]+)/.exec(state.url)?.[1]?.toLowerCase() ?? "";

    if (expr.includes("getBoundingClientRect()") && expr.includes("aria-disabled")) {
      return {
        result: {
          value: JSON.stringify({
            ok: true,
            x: 100,
            y: 100,
            inView: false,
            before: state.following.has(currentUser) ? `Following ${currentUser}` : `Follow ${currentUser}`,
          }),
        },
      };
    }
    if (expr.includes(".click()") && !expr.includes("getBoundingClientRect")) {
      state.clicks.push(currentUser);
      if (state.following.has(currentUser)) state.following.delete(currentUser);
      else state.following.add(currentUser);
      return { result: { value: JSON.stringify({ ok: true, before: "" }) } };
    }
    if (expr.includes("guest_mode_flag") && expr.includes("sessionCookies")) {
      return {
        result: {
          value: JSON.stringify({
            guest: state.loggedOut,
            sessionCookies: state.loggedOut ? [] : ["sessionid"],
            loggedIn: !state.loggedOut,
            hasLoginCta: state.loggedOut,
          }),
        },
      };
    }
    if (expr.includes("passport/web/account/info")) {
      return {
        result: {
          value: JSON.stringify({ username: state.loggedOut ? null : "si.pro84", userId: state.loggedOut ? null : "123" }),
        },
      };
    }
    if (expr.includes("following-count") && expr.includes("return el ?")) {
      return { result: { value: JSON.stringify(String(state.following.size)) } };
    }
    if (expr.includes("pathUser")) {
      const want = JSON.parse(/const want = (".*?")/.exec(expr)?.[1] ?? '""').toLowerCase();
      const isFollowing = state.following.has(currentUser);
      const value = JSON.stringify({
        url: state.url,
        pathUser: currentUser,
        onProfile: currentUser === want,
        buttonFound: true,
        label: `${isFollowing ? "Following" : "Follow"} ${currentUser}`,
        text: isFollowing ? "Following" : "Follow",
        followingCount: String(state.following.size),
        serverRelation: isFollowing ? 1 : 0,
        looksLoggedOut: state.loggedOut,
      });
      return { result: { value } };
    }
    return { result: { value: JSON.stringify(null) } };
  });
  return { cdp, state };
}

function makeWorld(tiktokOptions) {
  createChromeMock({
    tabs: [
      { id: 1, title: "TikTok", url: "https://www.tiktok.com/@si.pro84", active: true, windowId: 10 },
    ],
  });
  const fake = createTikTokFake(tiktokOptions);
  registerTools({}, fake.cdp, { store: new SnapshotStore(), getConfig: () => ({}) });
  return fake;
}

test("tiktok_follow is registered and reachable from the registry", () => {
  makeWorld();
  const tool = TOOLS.get("tiktok_follow");
  assert.ok(tool, "tiktok_follow is registered in TOOLS");
});

test("tiktok_follow dryRun returns plans through the real registry, no clicks", async () => {
  const { state } = makeWorld();
  const tool = TOOLS.get("tiktok_follow");
  const out = await tool({
    tabId: 1,
    follow: ["@mrbeast", "@tiktok"],
    unfollow: ["@someone"],
    dryRun: true,
  });
  assert.equal(out.data.dryRun, true);
  assert.equal(out.data.total, 3);
  assert.equal(out.data.done, 0);
  assert.deepEqual(state.clicks, []);
  assert.match(out.text, /DRY-RUN/);
  assert.match(out.text, /PLAN follow @mrbeast/);
});

test("tiktok_follow follows then unfollows two accounts through the registry", async () => {
  const { state } = makeWorld({ following: ["mrbeast", "tiktok"] });
  const tool = TOOLS.get("tiktok_follow");

  const followed = await tool({ tabId: 1, follow: ["@nasa", "@si.pro84"], timeoutMs: 1000 });
  assert.equal(followed.data.done, 2);
  assert.equal(followed.data.failed, 0);
  assert.ok(state.following.has("nasa"));
  assert.ok(state.following.has("si.pro84"));

  const unfollowed = await tool({ tabId: 1, unfollow: ["@mrbeast", "@tiktok"], timeoutMs: 1000 });
  assert.equal(unfollowed.data.done, 2);
  assert.equal(state.following.has("mrbeast"), false);
  assert.equal(state.following.has("tiktok"), false);
});

test("tiktok_follow refuses guest mode before touching a profile", async () => {
  const { state } = makeWorld({ loggedOut: true });
  const tool = TOOLS.get("tiktok_follow");
  await assert.rejects(
    () => tool({ tabId: 1, follow: ["@mrbeast"], timeoutMs: 500 }),
    (e) => e.code === "E_POLICY_DENIED",
  );
  assert.deepEqual(state.clicks, []);
});

test("tiktok_follow rejects a non-TikTok tab before touching the page", async () => {
  createChromeMock({
    tabs: [{ id: 7, title: "Example", url: "https://example.com/", active: true, windowId: 10 }],
  });
  const fake = createTikTokFake();
  registerTools({}, fake.cdp, { store: new SnapshotStore(), getConfig: () => ({}) });
  const tool = TOOLS.get("tiktok_follow");
  await assert.rejects(
    () => tool({ tabId: 7, follow: ["@mrbeast"] }),
    (e) => e.code === "E_BAD_ARGS" && /TikTok/.test(e.message),
  );
  assert.deepEqual(fake.state.clicks, []);
});

test("tiktok_follow selector is the profile header toggle, never a suggestion button", () => {
  assert.match(followButtonSelector(), /aria-haspopup="dialog"/);
});
