// test/unit/popup.test.mjs — static contract cho popup control center + helper thuan.
//
// Phan static bao ve CSP MV3: khong inline script, khong inline handler, tab nao
// cung co panel + aria. Phan helper kiem tra dinh dang lease/baseline/last error
// ma khong can browser.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  baselineRows,
  filterToolsCatalog,
  filterTraceEntries,
  formatAuthBotSummary,
  formatLastError,
  formatLease,
  formatPerfSummary,
  formatPolicySimulation,
  formatQuota,
  formatRemaining,
  formatReplayPlan,
  formatStealthFingerprintSummary,
  formatStorageOtpSummary,
  formatTraceRow,
  leaseRows,
  splitLines,
  summarizeBaselines,
} from "../../lib/popup-helpers.js";
import { LastErrorStore, clipText } from "../../lib/last-error.js";
import { buildCapabilities } from "../../lib/capabilities.js";
import { TOOL_NAMES } from "../../lib/protocol.js";
import { contrastRatio } from "../../lib/a11y.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const html = readFileSync(join(ROOT, "popup.html"), "utf8");
const popupJs = readFileSync(join(ROOT, "popup.js"), "utf8");
const popupCss = readFileSync(join(ROOT, "popup.css"), "utf8");

const TABS = ["status", "policy", "trace", "tools", "baselines", "leases"];

// ------------------------------------------------------------------ static
test("popup has six tab buttons wired to six tabpanels", () => {
  assert.match(html, /role="tablist"/);
  for (const name of TABS) {
    assert.match(html, new RegExp(`id="tab-${name}"`), `missing tab-${name}`);
    assert.match(
      html,
      new RegExp(`id="tab-${name}"[\\s\\S]*?role="tab"`),
      `tab-${name} is not role=tab`,
    );
    assert.match(
      html,
      new RegExp(`id="tab-${name}"[\\s\\S]*?aria-controls="panel-${name}"`),
      `tab-${name} does not control panel-${name}`,
    );
    assert.match(html, new RegExp(`id="panel-${name}"[^>]*role="tabpanel"`), `panel-${name} is not a tabpanel`);
    assert.match(
      html,
      new RegExp(`id="panel-${name}"[^>]*aria-labelledby="tab-${name}"`),
      `panel-${name} is not labelled by tab-${name}`,
    );
  }
  const selected = html.match(/aria-selected="true"/g) ?? [];
  assert.equal(selected.length, 1, "only the active tab may be aria-selected");
  assert.match(html, /id="tab-status"[\s\S]*?aria-selected="true"/);
});

test("status is the visible panel; every other panel starts hidden", () => {
  assert.doesNotMatch(html, /id="panel-status"[^>]*hidden/);
  for (const name of TABS.filter((t) => t !== "status")) {
    assert.match(html, new RegExp(`id="panel-${name}"[^>]*hidden`), `${name} panel must start hidden`);
  }
});

test("MCP dashboard stays primary and Chat AI configuration lives in Settings", () => {
  assert.match(html, /id="tab-status"[\s\S]*?aria-selected="true"/);
  assert.match(html, /id="open-ai-chat"/);
  assert.match(html, /id="open-settings"[^>]*aria-haspopup="dialog"/);
  assert.doesNotMatch(html, /id="ai-chat-studio"/);

  const dialogIdStart = html.indexOf('id="ai-settings-dialog"');
  const dialogStart = html.lastIndexOf("<dialog", dialogIdStart);
  const chatRootEnd = html.indexOf("</aside>", html.indexOf('id="chatgpt-sidepanel-shell"'));
  const dashboardStart = html.indexOf('id="dev-control-center"');
  assert.ok(dialogStart > chatRootEnd && dialogStart < dashboardStart, "Settings dialog must be outside both hidden views");
  const dialog = html.slice(dialogStart, dashboardStart);
  assert.match(dialog, /<dialog[^>]*aria-labelledby="ai-settings-title"/);
  for (const id of ["ai-settings-title", "ai-auth-badge", "ai-provider-select", "ai-model-select", "ai-api-key", "ai-save-key", "ai-oauth-link", "ai-settings-close"]) {
    assert.ok(dialog.includes(`id="${id}"`), `Settings dialog missing ${id}`);
  }
  assert.match(popupJs, /ai-settings-dialog[\s\S]*?showModal\(\)/);
  assert.match(popupJs, /ai-settings-close[\s\S]*?\.close\(\)/);

  assert.match(html, /id="sp-chat-input"/);
  assert.match(html, /id="sp-live-messages"[^>]*role="log"/);
  assert.match(html, /id="ai-chat-stop"/);
  assert.match(html, /id="ai-chat-clear"/);
  assert.match(html, /id="ai-chat-msg"[^>]*role="status"/);
  assert.doesNotMatch(html, /id="sp-mic-btn"/);
  assert.doesNotMatch(html, /id="sp-api-key-input"|id="sp-save-key-btn"|id="sp-oauth-btn"/);
  assert.match(popupJs, /Nhập yêu cầu trước khi gửi/);
  assert.doesNotMatch(popupJs, /void submitAiChat\("\/read Đọc hiểu và tóm tắt trang web hiện tại"/);
});

test("sidepanel fallback route activates the Chat AI view", () => {
  assert.match(popupJs, /if \(isSidePanel\) \{[^}]*dataset\.view = "sidepanel";[^}]*dataset\.uiMode = "chat";/);
  assert.match(popupCss, /html:not\(\[data-ui-mode="chat"\]\) \.sp-shell\s*\{\s*display:\s*none;/);
  assert.match(popupCss, /html\[data-ui-mode="chat"\] \.dev-control-center\s*\{\s*display:\s*none;/);
});

test("unimplemented temporary chat cannot promise to avoid local history", () => {
  assert.match(html, /id="sp-temp-chat-btn"[^>]*disabled/);
  assert.match(html, /id="sp-preset-temp"[^>]*disabled/);
  assert.doesNotMatch(html + popupJs, /không lưu lịch sử|không lưu vào bộ nhớ lịch sử|Không lưu nhật ký prompt/i);
  assert.match(html, /Chat AI vẫn lưu lịch sử/);
});

test("popup loads one external module and has no inline script body", () => {
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.equal(scripts.length, 1, "popup should load exactly one script");
  const [, attrs, body] = scripts[0];
  assert.match(attrs, /\bsrc="popup\.js"/);
  assert.match(attrs, /\btype="module"/);
  assert.equal(body.trim(), "", "inline script body is forbidden by CSP");
  assert.doesNotMatch(html, /<script\b[^>]*\bsrc="[^"]+"[^>]*>[^<]/i);
});

test("popup has no inline event handlers or javascript: URLs", () => {
  // \son...= chi bat attribute handler (onclick, onchange, ...), khong bat aria-*.
  const inlineHandlers = html.match(/\son[a-z]+\s*=/gi) ?? [];
  assert.deepEqual(inlineHandlers, [], `inline handlers found: ${inlineHandlers.join(", ")}`);
  assert.doesNotMatch(html, /javascript:/i);
  assert.doesNotMatch(html, /<style\b/i);
});

test("popup reads optional form controls through a null-safe value boundary", () => {
  assert.match(popupJs, /const valueOf = \(id\) => String\(\$\(id\)\?\.value \?\? \"\"\)/);
  assert.doesNotMatch(popupJs, /\$\("[^\"]+"\)\.value\.trim\(\)/);
});

test("every element id used by popup.js exists in popup.html", () => {
  const ids = new Set([...popupJs.matchAll(/\$\(\s*"([A-Za-z0-9_-]+)"\s*\)/g)].map((m) => m[1]));
  assert.ok(ids.size > 20, "popup.js should reference many ids");
  const missing = [...ids].filter((id) => !new RegExp(`id="${id}"`).test(html));
  assert.deepEqual(missing, [], `ids missing from popup.html: ${missing.join(", ")}`);
});

test("popup keeps the tab pattern keyboard accessible", () => {
  assert.match(popupJs, /setAttribute\(\s*"aria-selected"/);
  for (const key of ["ArrowRight", "ArrowLeft", "Home", "End"]) {
    assert.ok(popupJs.includes(key), `keyboard handler missing ${key}`);
  }
  assert.match(popupCss, /:focus-visible/);
  assert.match(popupCss, /width:\s*390px/);
});

// ----------------------------------------------------------------- helpers
test("splitLines trims and drops empty entries", () => {
  assert.deepEqual(splitLines(" a \n b, ,c\n\n"), ["a", "b", "c"]);
  assert.deepEqual(splitLines(""), []);
  assert.deepEqual(splitLines(null), []);
});

test("formatRemaining renders lease TTL", () => {
  assert.equal(formatRemaining(0), "hết hạn");
  assert.equal(formatRemaining(-5), "hết hạn");
  assert.equal(formatRemaining(500), "500ms");
  assert.equal(formatRemaining(1500), "2s");
  assert.equal(formatRemaining(65_000), "1m 05s");
  assert.equal(formatRemaining(3_600_000), "1h 00m");
});

test("formatLease recomputes remaining from expiresAt", () => {
  const now = Date.parse("2026-01-01T00:00:00.000Z");
  const lease = { tabId: 7, clientId: "c-agent", expiresAt: now + 61_000, remainingMs: 999_999 };
  const row = formatLease(lease, now);
  assert.equal(row.tabId, 7);
  assert.equal(row.owner, "c-agent");
  assert.equal(row.remaining, "1m 01s");
  assert.equal(row.label, "Tab 7 · c-agent");
  assert.equal(formatLease({ tabId: 7, clientId: "x" }, now).remaining, "hết hạn");
});

test("leaseRows sorts by tab id", () => {
  const now = 1_000;
  const rows = leaseRows(
    [
      { tabId: 9, clientId: "b", expiresAt: now + 1_000 },
      { tabId: 2, clientId: "a", expiresAt: now + 2_000 },
    ],
    now,
  );
  assert.deepEqual(rows.map((r) => r.tabId), [2, 9]);
});

test("baselineRows sorts and renders sizes without image bytes", () => {
  const rows = baselineRows([
    { tabId: 2, clientId: "b", name: "z", width: 10, height: 20, at: "2026-01-01T00:00:00.000Z" },
    { tabId: 1, clientId: "a", name: "b", width: 3, height: 4, at: "2026-01-01T00:00:00.000Z" },
    { tabId: 1, clientId: "a", name: "a", width: 1, height: 2, at: "2026-01-01T00:00:00.000Z" },
  ]);
  assert.deepEqual(rows.map((r) => `${r.tabId}:${r.name}`), ["1:a", "1:b", "2:z"]);
  assert.equal(rows[0].size, "1×2");
  assert.equal(rows[0].key, "a:1:a");
});

test("summarizeBaselines groups counts per tab", () => {
  const summary = summarizeBaselines([
    { tabId: 1, name: "a" },
    { tabId: 1, name: "b" },
    { tabId: 2, name: "c" },
  ]);
  assert.equal(summary.count, 3);
  assert.equal(summary.tabs, 2);
  assert.deepEqual(summary.groups, [
    { tabId: 1, count: 2, names: ["a", "b"] },
    { tabId: 2, count: 1, names: ["c"] },
  ]);
  assert.deepEqual(summarizeBaselines(null), { count: 0, tabs: 0, groups: [] });
});

test("formatLastError exposes title/detail/hint for the status panel", () => {
  assert.deepEqual(formatLastError(null), { visible: false, title: "", detail: "", hint: "", at: "" });
  const view = formatLastError({
    at: "2026-01-01T00:00:00.000Z",
    source: "rpc",
    tool: "click",
    code: "E_STALE_REF",
    message: "Ref e1 da cu.",
    hint: "Goi snapshot.",
  });
  assert.equal(view.visible, true);
  assert.equal(view.title, "E_STALE_REF · rpc");
  assert.equal(view.detail, "click: Ref e1 da cu.");
  assert.equal(view.hint, "Goi snapshot.");
});

// -------------------------------------------------------------- last error
test("LastErrorStore clips message/hint and keeps a single entry", () => {
  const store = new LastErrorStore({ now: () => 0, maxMessage: 20, maxHint: 10 });
  const long = "x".repeat(200);
  store.set({ code: "E_BAD_ARGS", message: long, hint: long }, { source: "rpc", tool: "navigate" });
  const entry = store.get();
  assert.equal(entry.at, "1970-01-01T00:00:00.000Z");
  assert.equal(entry.code, "E_BAD_ARGS");
  assert.equal(entry.tool, "navigate");
  assert.equal(entry.message.length, 20);
  assert.ok(entry.message.endsWith("…"));
  assert.equal(entry.hint.length, 10);
  store.set(new Error("sau"));
  assert.equal(store.get().code, null, "second error replaces the first");
  assert.equal(store.seen, 2);
});

test("LastErrorStore get is a copy and clear resets it", () => {
  const store = new LastErrorStore();
  store.set("bridge down", { source: "socket", code: "E_BRIDGE_DOWN" });
  const copy = store.get();
  copy.message = "mutated";
  assert.equal(store.get().message, "bridge down");
  assert.equal(store.clear(), true);
  assert.equal(store.get(), null);
  assert.equal(store.clear(), false);
});

test("clipText normalizes whitespace", () => {
  assert.equal(clipText("  a\n\t b  "), "a b");
  assert.equal(clipText(null), "");
  assert.equal(clipText("abcdef", 4), "abc…");
});

test("clipText redacts bearer tokens and key=value secrets", () => {
  const out = clipText("failed token=SECRET-123 Bearer abc.def-456 password=hunter2 ok");
  assert.equal(out.includes("SECRET-123"), false);
  assert.equal(out.includes("abc.def-456"), false);
  assert.equal(out.includes("hunter2"), false);
  assert.match(out, /token=\[redacted\]/);
  assert.match(out, /Bearer \[redacted\]/);
  assert.match(out, /password=\[redacted\]/);
});

// --------------------------------------------------------------- V3 helpers
test("V3 static contract: theme toggle, dashboard view, and dual-theme CSS tokens", () => {
  assert.match(html, /id="theme-toggle"/);
  assert.match(html, /id="open-dashboard"/);
  assert.match(popupCss, /:root\[data-theme="light"\]/);
  assert.match(popupCss, /html\[data-view="dashboard"\]/);
});

test("formatTraceRow normalizes latency tiers, retry state, and error codes", () => {
  const fast = formatTraceRow({ seq: 4, tool: "snapshot", clientId: "c1", tabId: 2, ok: true, ms: 45 });
  assert.equal(fast.seq, 4);
  assert.equal(fast.latencyTier, "fast");
  assert.equal(fast.badgeText, "OK");
  assert.equal(fast.badgeKind, "ok");
  assert.equal(fast.retried, false);
  assert.equal(fast.summary, "snapshot #2 (45ms)");

  const med = formatTraceRow({
    seq: 5,
    tool: "click",
    tabId: 3,
    ok: true,
    ms: 400,
    result: { retryAttempts: 1, retried: true },
  });
  assert.equal(med.latencyTier, "medium");
  assert.equal(med.retried, true);
  assert.equal(med.attempts, 2);

  const slowErr = formatTraceRow({
    seq: 6,
    tool: "click",
    tabId: 3,
    ok: false,
    ms: 1850,
    code: "E_STALE_REF",
    attempts: 2,
    hint: "Goi snapshot",
  });
  assert.equal(slowErr.latencyTier, "slow");
  assert.equal(slowErr.badgeText, "E_STALE_REF");
  assert.equal(slowErr.badgeKind, "bad");
  assert.equal(slowErr.retried, true);
});

test("filterTraceEntries filters by query and status in reverse chronological order", () => {
  const entries = [
    { seq: 1, tool: "snapshot", clientId: "ide-1", tabId: 1, ok: true, ms: 30 },
    { seq: 2, tool: "click", clientId: "ide-1", tabId: 1, ok: false, code: "E_STALE_REF", ms: 120 },
    { seq: 3, tool: "click", clientId: "ide-2", tabId: 2, ok: true, ms: 210, attempts: 2 },
  ];
  const all = filterTraceEntries(entries);
  assert.deepEqual(all.map((r) => r.seq), [3, 2, 1]);

  const errs = filterTraceEntries(entries, { status: "error" });
  assert.deepEqual(errs.map((r) => r.seq), [2]);

  const retried = filterTraceEntries(entries, { status: "retried" });
  assert.deepEqual(retried.map((r) => r.seq), [3]);

  const byQuery = filterTraceEntries(entries, { query: "stale_ref" });
  assert.deepEqual(byQuery.map((r) => r.seq), [2]);
});

test("formatQuota computes KB label and warning tiers", () => {
  const ok = formatQuota(512 * 1024, 8 * 1024 * 1024);
  assert.equal(ok.tier, "ok");
  assert.equal(ok.label, "512 KB / 8192 KB (6.3%)");

  const warn = formatQuota(5.5 * 1024 * 1024, 8 * 1024 * 1024);
  assert.equal(warn.tier, "warn");

  const danger = formatQuota(7.5 * 1024 * 1024, 8 * 1024 * 1024);
  assert.equal(danger.tier, "danger");
});

test("filterToolsCatalog filters 47 built-in tools by query and risk", () => {
  const { tools } = buildCapabilities({ version: "2.3.0", toolNames: TOOL_NAMES });
  assert.equal(tools.length, TOOL_NAMES.length);

  const readOnly = filterToolsCatalog(tools, { risk: "read" });
  assert.ok(readOnly.length > 0 && readOnly.every((t) => t.risk === "read"));

  const destructive = filterToolsCatalog(tools, { risk: "destructive" });
  assert.ok(destructive.some((t) => t.name === "cdp_raw"));

  const confirm = filterToolsCatalog(tools, { risk: "confirm" });
  assert.ok(confirm.some((t) => t.name === "webmcp_call"));

  const bySubAction = filterToolsCatalog(tools, { query: "mock_add" });
  assert.deepEqual(bySubAction.map((t) => t.name), ["network"]);
});

test("formatReplayPlan renders readable dry-run steps", () => {
  assert.match(formatReplayPlan(null), /Chưa có bước nào/);
  const text = formatReplayPlan({
    count: 2,
    total: 2,
    replayable: 1,
    blocked: 1,
    destructive: 1,
    needsInput: 0,
    steps: [
      { seq: 1, tool: "click", tabId: 1, replayable: true, destructive: true, notes: ["can xac nhan lai"] },
      { seq: 2, tool: "evaluate", tabId: 1, replayable: false, destructive: true, notes: ["khong duoc replay"] },
    ],
  });
  assert.match(text, /Dry-Run Replay \(2\/2 bước\)/);
  assert.match(text, /#1 \[DESTRUCTIVE\] click #1 — can xac nhan lai/);
  assert.match(text, /#2 \[BLOCKED\] evaluate #1 — khong duoc replay/);
});

test("V3 accessibility contract: top-level h1 and WCAG AA >= 4.5:1 token contrast in dark and light themes", () => {
  assert.match(html, /<h1>OpenCode Browser Control<\/h1>/);
  const darkBlock = /:root,\s*:root\[data-theme="dark"\]\s*\{([\s\S]*?)\}/.exec(popupCss)?.[1] ?? "";
  const lightBlock = /:root\[data-theme="light"\]\s*\{([\s\S]*?)\}/.exec(popupCss)?.[1] ?? "";
  const parseVars = (block) =>
    Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*([^;]+);/gi)].map((m) => [m[1], m[2].trim()]));

  const dark = parseVars(darkBlock);
  const light = parseVars(lightBlock);
  const fgKeys = ["text", "muted", "accent", "accent-2", "info", "purple", "danger", "danger-2", "warn"];
  for (const key of fgKeys) {
    const dRatio = contrastRatio(dark[key], dark.panel);
    assert.ok(dRatio >= 4.5, `dark --${key} (${dark[key]}) on --panel (${dark.panel}) ratio ${dRatio} < 4.5`);
    const lRatio = contrastRatio(light[key], light.panel);
    assert.ok(lRatio >= 4.5, `light --${key} (${light[key]}) on --panel (${light.panel}) ratio ${lRatio} < 4.5`);
  }
});

test("formatPolicySimulation formats ALLOW, CONFIRM_REQUIRED, and DENY verdicts", () => {
  const allow = formatPolicySimulation({
    allowed: true,
    action: "click",
    origin: "https://app.company.com",
    message: "Được phép thực thi.",
  });
  assert.equal(allow.badgeText, "ALLOW");
  assert.equal(allow.kind, "ok");
  assert.match(allow.summary, /ALLOW: click @ https:\/\/app\.company\.com/);

  const confirm = formatPolicySimulation({
    allowed: false,
    code: "E_CONFIRM_REQUIRED",
    reason: "confirm_required",
    action: "webmcp_call:delete_all",
    requiresConfirm: true,
    message: "Cần confirm:true",
  });
  assert.equal(confirm.badgeText, "CONFIRM_REQUIRED");
  assert.equal(confirm.kind, "warn");
  assert.match(confirm.summary, /CONFIRM_REQUIRED/);

  const deny = formatPolicySimulation({
    allowed: false,
    code: "E_POLICY_DENIED",
    reason: "action_denied",
    action: "upload_file",
    message: "Bị chặn bởi denied.",
  });
  assert.equal(deny.badgeText, "DENY (E_POLICY_DENIED)");
  assert.equal(deny.kind, "bad");
  assert.match(deny.summary, /DENY \(E_POLICY_DENIED\)/);
});

test("T78, B-17, T90 & T96: formatPerfSummary, formatAuthBotSummary, formatStorageOtpSummary, formatStealthFingerprintSummary, #inspect-perf/#inspect-auth/#inspect-storage/#inspect-stealth, and #dismiss-error", () => {
  assert.match(html, /id="inspect-perf"/);
  assert.match(html, /id="inspect-auth"/);
  assert.match(html, /id="inspect-storage"/);
  assert.match(html, /id="inspect-stealth"/);
  assert.match(html, /id="dismiss-error"/);
  assert.match(popupJs, /\$\("inspect-perf"\)/);
  assert.match(popupJs, /\$\("inspect-auth"\)/);
  assert.match(popupJs, /\$\("inspect-storage"\)/);
  assert.match(popupJs, /\$\("inspect-stealth"\)/);
  assert.match(popupJs, /\$\("dismiss-error"\)/);

  const perfText = formatPerfSummary({
    result: {
      score: 94,
      vitals: { ttfbMs: 42, fcpMs: 180, lcpMs: 310, cls: 0.01 },
      metrics: { Nodes: 420, JSHeapUsedSize: 12 * 1048576 },
      violations: [{ metric: "maxFcpMs" }],
    },
  });
  assert.match(perfText, /Performance Score: 94\/100/);
  assert.match(perfText, /TTFB=42ms · FCP=180ms · LCP=310ms · CLS=0\.01/);
  assert.match(perfText, /DOM Nodes=420 · JS Heap=12 MB/);
  assert.match(perfText, /Vi phạm budget \(1\): maxFcpMs/);

  const authText = formatAuthBotSummary({
    result: {
      auth: { state: "mfa_totp", provider: "github", oauthPopups: [{ id: 7 }] },
      bot: {
        blocked: true,
        vendors: ["cloudflare-turnstile"],
        sitekey: "1x00000000000000000000AA",
        isTestKey: true,
        tokenPresent: false,
        recommendedAction: "solve_challenge",
      },
    },
  });
  assert.match(authText, /Auth State: mfa_totp \(provider: github, OAuth popups: 1\)/);
  assert.match(authText, /Bot \/ Challenge: blocked=true · vendor=cloudflare-turnstile/);
  assert.match(authText, /Sitekey: 1x00000000000000000000AA \(testKey=true, token=false\)/);
  assert.match(authText, /Action: solve_challenge/);

  const storageText = formatStorageOtpSummary({
    result: {
      storage: {
        localStorage: { count: 4, bytes: 512 },
        sessionStorage: { count: 2, bytes: 128 },
        indexedDB: [{ name: "app-db", version: 1 }],
        serviceWorkers: [{ scope: "https://a.test/" }],
        caches: ["v1-static"],
      },
      otp: {
        bestCode: "482910",
        codes: [{ code: "482910", score: 10 }],
        magicLinks: ["https://a.test/verify?token=abc"],
      },
    },
  });
  assert.match(storageText, /Web Storage: local=4 keys \(512 B\) · session=2 keys \(128 B\)/);
  assert.match(storageText, /PWA & DB: IndexedDB=1 · ServiceWorkers=1 · Caches=1/);
  assert.doesNotMatch(storageText, /2FA \/ OTP:/);

  const stealthText = formatStealthFingerprintSummary({
    result: {
      fingerprint: {
        trustScore: 98,
        stealthActive: true,
        webdriver: false,
        pluginsCount: 5,
        languages: ["en-US", "vi-VN"],
        webglRenderer: "ANGLE (NVIDIA RTX)",
      },
      bot: {
        blocked: false,
        archetype: "coordinates",
        provider: "geetest",
      },
    },
  });
  assert.match(stealthText, /Stealth & Trust: score=98\/100 · stealth=true · webdriver=false/);
  assert.match(stealthText, /Fingerprint: plugins=5 · langs=en-US,vi-VN · webgl=ANGLE \(NVIDIA RTX\)/);
  assert.match(stealthText, /Challenge \/ Archetype: blocked=false · archetype=coordinates · provider=geetest/);
});




