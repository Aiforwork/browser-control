import test from "node:test";
import assert from "node:assert/strict";

import {
  followButtonSelector,
  formatTikTokBatchText,
  normalizeUsername,
  normalizeUsernames,
  parseFollowState,
  runTikTokBatch,
} from "../../lib/tiktok.js";

// ---------------------------------------------------------------- pure helpers

test("normalizeUsername accepts @handle, bare handle, profile URL and rejects junk", () => {
  assert.equal(normalizeUsername("@si.pro84"), "si.pro84");
  assert.equal(normalizeUsername("  si.pro84  "), "si.pro84");
  assert.equal(normalizeUsername("https://www.tiktok.com/@mrbeast?lang=en"), "mrbeast");
  assert.equal(normalizeUsername("https://www.tiktok.com/@mrbeast/video/123"), "mrbeast");
  assert.equal(normalizeUsername("https://example.com/@mrbeast"), null);
  assert.equal(normalizeUsername("has space"), null);
  assert.equal(normalizeUsername(""), null);
  assert.equal(normalizeUsername(null), null);
  assert.equal(normalizeUsername("a".repeat(25)), null);
});

test("normalizeUsernames dedupes case-insensitively, keeps order, reports invalid input", () => {
  const r = normalizeUsernames(["@MrBeast", "@mrbeast", "khong hop le!", "@si.pro84", ""]);
  assert.deepEqual(r.usernames, ["MrBeast", "si.pro84"]);
  assert.deepEqual(r.invalid, ["khong hop le!"]);
});

test("parseFollowState distinguishes following, not_following and unknown", () => {
  assert.equal(parseFollowState("Following TikTok"), "following");
  assert.equal(parseFollowState("following"), "following");
  assert.equal(parseFollowState("Follow TikTok"), "not_following");
  assert.equal(parseFollowState("Follow"), "not_following");
  assert.equal(parseFollowState(""), "unknown");
  assert.equal(parseFollowState("Message"), "unknown");
  // "Following" must not be mistaken for "Follow" prefix match.
  assert.notEqual(parseFollowState("Following someone"), "not_following");
});

test("followButtonSelector targets only the profile header toggle", () => {
  assert.match(followButtonSelector(), /aria-haspopup="dialog"/);
  assert.match(followButtonSelector(), /data-e2e="follow-button"/);
});

// -------------------------------------------------- fake CDP for batch behaviour

/**
 * Fake CDP that models TikTok's real profile page, including the trap that
 * caused a false "done" in the first live run:
 *  - aria-label flips OPTIMISTICALLY (immediately after click)
 *  - the server relation only changes when the write actually lands
 *  - `relation` is the only ground truth (from the rehydration blob)
 */
function createTikTokCdp({ initiallyFollowing = [], loggedOut = false, rejectWrites = false, relationUnavailable = false } = {}) {
  const state = {
    url: "https://www.tiktok.com/@si.pro84",
    following: new Set(initiallyFollowing.map((u) => u.toLowerCase())),
    clicks: [],
    navigations: [],
    loggedOut,
    rejectWrites,
    relationUnavailable,
    followingCount: initiallyFollowing.length,
  };

  const evalExpression = (expression) => {
    // 0) click probe (box measurement) — must be checked before the click itself
    if (/getBoundingClientRect\(\)/.test(expression) && /aria-disabled/.test(expression)) {
      const m = /@([A-Za-z0-9._]+)/.exec(state.url);
      const user = m ? m[1].toLowerCase() : "";
      return JSON.stringify({
        ok: true,
        x: 100,
        y: 100,
        inView: false, // force the DOM fallback path in unit tests
        before: state.following.has(user) ? `Following ${user}` : `Follow ${user}`,
      });
    }
    // 1) click expression
    if (/\.click\(\)/.test(expression) && !/getBoundingClientRect/.test(expression)) {
      const m = /@([A-Za-z0-9._]+)/.exec(state.url);
      const user = m ? m[1].toLowerCase() : "";
      if (!user) return JSON.stringify({ ok: false, reason: "not_found" });
      const before = state.following.has(user) ? `Following ${user}` : `Follow ${user}`;
      state.clicks.push(user);
      if (!state.rejectWrites) {
        if (state.following.has(user)) {
          state.following.delete(user);
          state.followingCount -= 1;
        } else {
          state.following.add(user);
          state.followingCount += 1;
        }
      }
      return JSON.stringify({ ok: true, before });
    }
    // 2) account info API (identity confirmation)
    if (/passport\/web\/account\/info/.test(expression)) {
      return JSON.stringify({
        username: state.loggedOut ? null : "si.pro84",
        userId: state.loggedOut ? null : "123",
      });
    }
    // 3) own following count
    if (/following-count/.test(expression) && /return el \?/.test(expression)) {
      return JSON.stringify(String(state.followingCount));
    }
    // 4) profile state probe
    if (/pathUser/.test(expression)) {
      const want = JSON.parse(/const want = (".*?")/.exec(expression)?.[1] ?? '""').toLowerCase();
      const m = /^\/@([^/?#]+)/.exec(new URL(state.url).pathname);
      const pathUser = m ? m[1].toLowerCase() : null;
      const isFollowing = state.following.has(pathUser);
      return JSON.stringify({
        url: state.url,
        pathUser,
        onProfile: pathUser === want,
        title: pathUser,
        handle: pathUser,
        buttonFound: true,
        label: `${isFollowing ? "Following" : "Follow"} ${pathUser}`,
        text: isFollowing ? "Following" : "Follow",
        disabled: false,
        followingCount: String(state.followingCount),
        followersCount: "10",
        serverRelation: state.relationUnavailable ? null : isFollowing ? 1 : 0,
        looksLoggedOut: state.loggedOut,
      });
    }
    return JSON.stringify(null);
  };

  return {
    state,
    async ensureAttached() {},
    async send(_tabId, method, params) {
      if (method === "Page.navigate") {
        state.url = params.url;
        state.navigations.push(params.url);
        return {};
      }
      if (method === "Network.getCookies") {
        // Session cookies are HttpOnly, so only CDP can see them — model that.
        const cookies = state.loggedOut
          ? [{ name: "guest_mode_flag", value: "1", httpOnly: false }]
          : [
              { name: "sessionid", value: "abc", httpOnly: true },
              { name: "sid_tt", value: "abc", httpOnly: true },
              { name: "uid_tt", value: "def", httpOnly: true },
            ];
        return { cookies };
      }
      if (method === "Runtime.evaluate") {
        return { result: { value: evalExpression(params.expression) } };
      }
      return {};
    },
  };
}

const TAB_INFO = { id: 42, url: "https://www.tiktok.com/@si.pro84", title: "TikTok" };

test("runTikTokBatch follows two accounts and verifies each by aria-label", async () => {
  const cdp = createTikTokCdp();
  const report = await runTikTokBatch(cdp, 42, TAB_INFO, {
    follow: ["@MrBeast", "@si.pro84"],
    timeoutMs: 2000,
    verifyTimeoutMs: 2000,
    pollMs: 100,
  });
  assert.equal(report.total, 2);
  assert.equal(report.done, 2);
  assert.equal(report.failed, 0);
  assert.deepEqual(cdp.state.clicks.sort(), ["mrbeast", "si.pro84"]);
  assert.ok(report.results.every((r) => r.action === "follow" && r.result === "done"));
});

test("runTikTokBatch unfollows two accounts and never toggles the wrong way", async () => {
  const cdp = createTikTokCdp({ initiallyFollowing: ["mrbeast", "si.pro84"] });
  const report = await runTikTokBatch(cdp, 42, TAB_INFO, {
    unfollow: ["@mrbeast", "@si.pro84"],
    ownUsername: "si.pro84",
    timeoutMs: 2000,
    verifyTimeoutMs: 2000,
    pollMs: 100,
  });
  assert.equal(report.done, 2);
  assert.equal(cdp.state.following.size, 0);
  assert.equal(report.followingCountAfter, "0");
});

test("follow skips an account that is already followed (no wasted toggle)", async () => {
  const cdp = createTikTokCdp({ initiallyFollowing: ["mrbeast"] });
  const report = await runTikTokBatch(cdp, 42, TAB_INFO, {
    follow: ["@mrbeast"],
    timeoutMs: 2000,
    verifyTimeoutMs: 2000,
    pollMs: 100,
  });
  assert.equal(report.skipped, 1);
  assert.equal(report.done, 0);
  assert.deepEqual(cdp.state.clicks, []);
});

test("unfollow skips an account that is not followed", async () => {
  const cdp = createTikTokCdp();
  const report = await runTikTokBatch(cdp, 42, TAB_INFO, {
    unfollow: ["@mrbeast"],
    timeoutMs: 2000,
    verifyTimeoutMs: 2000,
    pollMs: 100,
  });
  assert.equal(report.skipped, 1);
  assert.equal(report.results[0].reason, "not_following");
  assert.deepEqual(cdp.state.clicks, []);
});

test("dryRun plans every action without clicking or navigating", async () => {
  const cdp = createTikTokCdp();
  const report = await runTikTokBatch(cdp, 42, TAB_INFO, {
    follow: ["@a1"],
    unfollow: ["@b1"],
    dryRun: true,
  });
  assert.equal(report.dryRun, true);
  assert.equal(report.results.length, 2);
  assert.ok(report.results.every((r) => r.result === "planned"));
  assert.deepEqual(cdp.state.clicks, []);
  assert.deepEqual(cdp.state.navigations, []);
});

test("guest-mode TikTok is refused before any click, not reported as done", async () => {
  const cdp = createTikTokCdp({ loggedOut: true });
  await assert.rejects(
    () =>
      runTikTokBatch(cdp, 42, TAB_INFO, {
        follow: ["@mrbeast"],
        timeoutMs: 500,
        verifyTimeoutMs: 500,
        pollMs: 100,
      }),
    (e) => e.code === "E_POLICY_DENIED" && /Chua dang nhap/i.test(e.message),
  );
  assert.deepEqual(cdp.state.clicks, [], "never click when the session is guest");
});

test("a follow the server does not persist is reported as E_ASSERTION_FAILED, never done", async () => {
  // Regression for the real 2026-11-06 live failure: the aria-label flips but
  // TikTok keeps relation=0, so the old label-only check claimed success.
  const cdp = createTikTokCdp({ rejectWrites: true });
  const report = await runTikTokBatch(cdp, 42, TAB_INFO, {
    follow: ["@mrbeast"],
    timeoutMs: 400,
    verifyTimeoutMs: 400,
    pollMs: 100,
  });
  assert.equal(report.done, 0, "must not report done when the server did not persist");
  assert.equal(report.failed, 1);
  assert.equal(report.results[0].code, "E_ASSERTION_FAILED");
});

test("a profile without the rehydration blob fails closed instead of guessing", async () => {
  const cdp = createTikTokCdp({ relationUnavailable: true });
  const report = await runTikTokBatch(cdp, 42, TAB_INFO, {
    follow: ["@mrbeast"],
    timeoutMs: 400,
    verifyTimeoutMs: 400,
    pollMs: 100,
  });
  assert.equal(report.done, 0);
  assert.equal(report.failed, 1);
  assert.deepEqual(cdp.state.clicks, [], "unknown relation must never click the toggle");
});

test("non-TikTok tab is rejected before any click", async () => {
  const cdp = createTikTokCdp();
  await assert.rejects(
    () => runTikTokBatch(cdp, 42, { id: 42, url: "https://example.com/" }, { follow: ["@a"] }),
    (e) => e.code === "E_BAD_ARGS",
  );
  assert.deepEqual(cdp.state.clicks, []);
});

test("invalid-only input is rejected with details, no navigation", async () => {
  const cdp = createTikTokCdp();
  await assert.rejects(
    () => runTikTokBatch(cdp, 42, TAB_INFO, { follow: ["khong hop le!"] }),
    (e) => e.code === "E_BAD_ARGS" && e.details.invalid.length === 1,
  );
  assert.deepEqual(cdp.state.navigations, []);
});

test("batch refuses more actions than the per-call cap", async () => {
  const cdp = createTikTokCdp();
  const many = Array.from({ length: 51 }, (_, i) => `@user${i}`);
  await assert.rejects(
    () => runTikTokBatch(cdp, 42, TAB_INFO, { follow: many }),
    (e) => e.code === "E_BAD_ARGS" && /50/.test(e.message),
  );
});

test("formatTikTokBatchText renders a readable report with failures", () => {
  const text = formatTikTokBatchText({
    dryRun: false,
    total: 3,
    done: 1,
    skipped: 1,
    failed: 1,
    invalid: ["bad name"],
    followingCountBefore: "0",
    followingCountAfter: "1",
    results: [
      { username: "a", action: "follow", result: "done" },
      { username: "b", action: "follow", result: "skipped", reason: "already_following" },
      { username: "c", action: "unfollow", result: "failed", code: "E_TIMEOUT", message: "het gio" },
    ],
  });
  assert.match(text, /done 1, skipped 1, failed 1/);
  assert.match(text, /OK  follow @a/);
  assert.match(text, /SKIP follow @b \(already_following\)/);
  assert.match(text, /FAIL unfollow @c \[E_TIMEOUT\] het gio/);
  assert.match(text, /Following count: 0 -> 1/);
});
