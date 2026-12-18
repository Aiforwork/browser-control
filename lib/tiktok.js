import { E, ToolError } from "./errors.js";
const TIKTOK_HOST_RE = /(^|\.)tiktok\.com$/i;
const USERNAME_RE = /^[A-Za-z0-9._]{1,24}$/;
const DEFAULT_TIMEOUT_MS = 15000;
const MAX_ACTIONS_PER_CALL = 50;
export function normalizeUsername(raw) {
const s = String(raw ?? "").trim();
if (!s) return null;
let candidate = s;
try {
if (/^https?:\/\//i.test(s)) {
const u = new URL(s);
if (!TIKTOK_HOST_RE.test(u.hostname)) return null;
const m = /^\/@([^/]+)/.exec(u.pathname);
candidate = m ? m[1] : "";
}
} catch {
return null;
}
candidate = candidate.replace(/^@+/, "").replace(/[?#].*$/, "").trim();
if (!candidate || !USERNAME_RE.test(candidate)) return null;
return candidate;
}
export function normalizeUsernames(list) {
const out = [];
const seen = new Set();
const invalid = [];
for (const item of Array.isArray(list) ? list : []) {
const name = normalizeUsername(item);
if (!name) {
if (String(item ?? "").trim()) invalid.push(String(item).trim());
continue;
}
const key = name.toLowerCase();
if (seen.has(key)) continue;
seen.add(key);
out.push(name);
}
return { usernames: out, invalid };
}
export function parseFollowState(label) {
const s = String(label ?? "").trim();
if (!s) return "unknown";
if (/^following\b/i.test(s)) return "following";
if (/^follow\b/i.test(s)) return "not_following";
return "unknown";
}
export function serverFollowState(state) {
const relation = state?.serverRelation;
if (relation === 1) return "following";
if (relation === 0) return "not_following";
return "unknown";
}
export async function readServerFollowState(cdp, tabId, username, options = {}) {
const url = `https://www.tiktok.com/@${encodeURIComponent(username)}`;
await send(cdp, tabId, "Page.navigate", { url }, options.sessionId ?? null);
const { state } = await waitForProfileState(
cdp,
tabId,
username,
(s) => Boolean(s?.onProfile) && s.buttonFound === true && s.serverRelation !== null && s.serverRelation !== undefined,
options,
);
return state;
}
export function followButtonSelector() {
return '[data-e2e="follow-button"][aria-haspopup="dialog"]';
}
export function profileStateExpression(username) {
const safe = JSON.stringify(String(username));
return `(() => {
const want = ${safe}.toLowerCase();
const pathMatch = /^\\/@([^/?#]+)/.exec(location.pathname || "");
const pathUser = pathMatch ? pathMatch[1].toLowerCase() : null;
const sub = document.querySelector('[data-e2e="user-subtitle"]');
const btn = document.querySelector(${JSON.stringify(followButtonSelector())});
const countEl = document.querySelector('[data-e2e="following-count"]');
const loginCue = /\\bLog in\\b|\\bSign up\\b/i.test(document.body ? document.body.innerText.slice(0, 4000) : "");
return JSON.stringify({
url: location.href,
pathUser,
onProfile: Boolean(pathUser) && (pathUser === want || pathUser === (sub ? sub.innerText.trim().toLowerCase() : want)),
handle: sub ? sub.innerText.trim() : null,
buttonFound: Boolean(btn),
label: btn ? (btn.getAttribute('aria-label') || '') : null,
text: btn ? (btn.innerText || '').trim() : null,
disabled: btn ? Boolean(btn.disabled) || btn.getAttribute('aria-disabled') === 'true' : null,
followingCount: countEl ? countEl.innerText.trim() : null,
serverRelation: readServerRelation(pathUser),
looksLoggedOut: loginCue
});
function readServerRelation(handle) {
try {
const el = document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__');
if (!el || !el.textContent) return null;
const root = JSON.parse(el.textContent);
const scope = root['__DEFAULT_SCOPE__'] ?? root;
const ud = scope['webapp.user-detail'];
const user = ud?.userInfo?.user;
if (!user) return null;
if (handle && String(user.uniqueId || '').toLowerCase() !== handle) return null;
return typeof user.relation === 'number' ? user.relation : null;
} catch (e) {
return null;
}
}
})()`;
}
export function ownFollowingCountExpression() {
return `(() => {
const el = document.querySelector('[data-e2e="following-count"]');
return el ? el.innerText.trim() : null;
})()`;
}
export async function readCookies(cdp, tabId, options = {}) {
const res = await send(
cdp,
tabId,
"Network.getCookies",
{ urls: ["https://www.tiktok.com/"] },
options.sessionId ?? null,
);
return Array.isArray(res?.cookies) ? res.cookies : [];
}
const SESSION_COOKIE_RE = /^(sessionid|sessionid_ss|sid_tt|sid_guard|uid_tt|uid_tt_ss|ssid_ucp_v1|sid_ucp_v1)$/i;
export function evaluateSession(cookies) {
const list = Array.isArray(cookies) ? cookies : [];
const names = list.map((c) => String(c?.name ?? ""));
const sessionCookies = names.filter((n) => SESSION_COOKIE_RE.test(n));
const hasSessionId = names.some((n) => /^sessionid(_ss)?$/i.test(n));
return {
total: list.length,
sessionCookies,
hasSessionId,
loggedIn: hasSessionId && sessionCookies.length >= 2,
};
}
export async function readLoggedInHandle(cdp, tabId, options = {}) {
const raw = await evalJson(
cdp,
tabId,
`(async () => {
try {
const r = await fetch('/passport/web/account/info/?aid=1988', { credentials: 'include' });
const j = await r.json();
const d = j.data || {};
return JSON.stringify({ username: d.username || null, userId: d.user_id_str || null });
} catch (e) { return JSON.stringify({ username: null, error: String(e) }); }
})()`,
options.sessionId ?? null,
).catch(() => null);
return raw && raw.username ? raw : null;
}
export async function assertLoggedIn(cdp, tabId, options = {}) {
const cookies = await readCookies(cdp, tabId, options).catch(() => null);
if (!cookies) {
throw new ToolError(E.INTERNAL, "Khong doc duoc cookie TikTok qua CDP", {
hint: "Kiem tra extension con quyen debugger tren tab nay roi chay lai.",
});
}
const session = evaluateSession(cookies);
if (!session.loggedIn) {
throw new ToolError(E.POLICY_DENIED, "Chua dang nhap TikTok that trong Chrome nay", {
details: session,
hint:
"Dang nhap tai tiktok.com bang chinh tai khoan cua ban, roi chay lai. " +
"Tool can cookie sessionid (HttpOnly) de thao tac that.",
});
}
const who = await readLoggedInHandle(cdp, tabId, options);
if (!who?.username) {
throw new ToolError(E.POLICY_DENIED, "Cookie co sessionid nhung TikTok tu choi xac nhan danh tinh", {
details: { ...session, api: who },
hint: "Phien co the da het han. Dang nhap lai tiktok.com roi chay lai.",
});
}
return { ...session, username: who.username, userId: who.userId };
}
async function send(cdp, tabId, method, params = {}, sessionId = null) {
if (typeof cdp?.ensureAttached === "function") await cdp.ensureAttached(tabId).catch(() => {});
return cdp.send(tabId, method, params, sessionId ? { sessionId } : {});
}
export async function readOwnFollowingCount(cdp, tabId, username, options = {}) {
if (!username) return null;
const url = `https://www.tiktok.com/@${encodeURIComponent(username)}`;
await send(cdp, tabId, "Page.navigate", { url }, options.sessionId ?? null);
const started = nowMs();
const timeoutMs = Math.max(2000, Number(options.ownTimeoutMs) || 12000);
for (;;) {
const value = await evalJson(cdp, tabId, ownFollowingCountExpression(), options.sessionId ?? null).catch(() => null);
if (value !== null && value !== undefined && value !== "") return value;
if (nowMs() - started >= timeoutMs) return null;
await sleepMs(250);
}
}
async function evalJson(cdp, tabId, expression, sessionId = null) {
const res = await send(cdp, tabId, "Runtime.evaluate", {
expression,
returnByValue: true,
awaitPromise: true,
}, sessionId);
const raw = res?.result?.value;
if (res?.exceptionDetails) {
throw new ToolError(E.INTERNAL, `Loi evaluate tren tab ${tabId}`, {
details: { description: res.exceptionDetails?.text ?? null },
hint: "Kiem tra lai trang (co the dang bi chan boi CSP hoac dialog).",
});
}
if (typeof raw !== "string") return raw;
try {
return JSON.parse(raw);
} catch {
return raw;
}
}
const nowMs = () => Date.now();
export async function waitForProfileState(cdp, tabId, username, predicate, options = {}) {
const timeoutMs = Math.max(1000, Number(options.timeoutMs) || DEFAULT_TIMEOUT_MS);
const pollMs = Math.max(100, Math.min(1000, Number(options.pollMs) || 250));
const started = nowMs();
let last = null;
for (;;) {
last = await evalJson(cdp, tabId, profileStateExpression(username), options.sessionId ?? null);
if (last && predicate(last)) return { ok: true, state: last, waitedMs: nowMs() - started };
if (nowMs() - started >= timeoutMs) {
throw new ToolError(E.TIMEOUT, `Trang thai profile @${username} khong dat dieu kien sau ${timeoutMs}ms`, {
details: { lastState: last, waitedMs: nowMs() - started },
hint: "Tang timeoutMs, kiem tra ket noi mang, hoac kiem tra nguoi dung da dang nhap TikTok.",
});
}
await sleepMs(pollMs);
}
}
function sleepMs(ms) {
return new Promise((resolve) => setTimeout(resolve, ms));
}
export async function openProfile(cdp, tabId, username, options = {}) {
const url = `https://www.tiktok.com/@${encodeURIComponent(username)}`;
await send(cdp, tabId, "Page.navigate", { url }, options.sessionId ?? null);
const { state } = await waitForProfileState(
cdp,
tabId,
username,
(s) => Boolean(s?.onProfile) && s.buttonFound === true,
options,
);
return { url, state };
}
export async function clickFollowButton(cdp, tabId, username, options = {}) {
const sessionId = options.sessionId ?? null;
const sel = JSON.stringify(followButtonSelector());
const probe = await evalJson(cdp, tabId, `(() => {
const btn = document.querySelector(${sel});
if (!btn) return JSON.stringify({ ok: false, reason: 'not_found' });
if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') return JSON.stringify({ ok: false, reason: 'disabled' });
const r = btn.getBoundingClientRect();
const x = Math.round(r.x + r.width / 2), y = Math.round(r.y + r.height / 2);
const inView = r.width > 0 && r.height > 0 && y > 0 && y < innerHeight && x > 0 && x < innerWidth;
return JSON.stringify({ ok: true, x, y, inView, before: btn.getAttribute('aria-label') || '' });
})()`, sessionId);
if (!probe?.ok) {
throw new ToolError(probe?.reason === "disabled" ? E.NOT_INTERACTIVE : E.REF_NOT_FOUND, `Khong click duoc nut follow cua @${username}`, {
details: { reason: probe?.reason ?? "unknown" },
hint: "Goi snapshot de xac nhan nut follow con ton tai tren trang profile.",
});
}
let via = "dom";
if (probe.inView && Number.isFinite(probe.x) && Number.isFinite(probe.y)) {
try {
const send2 = (type, params) => send(cdp, tabId, "Input.dispatchMouseEvent", { type, x: probe.x, y: probe.y, ...params }, sessionId);
await send2("mouseMoved", { button: "none", buttons: 0 });
await sleepMs(80);
await send2("mousePressed", { button: "left", buttons: 1, clickCount: 1 });
await sleepMs(60);
await send2("mouseReleased", { button: "left", buttons: 0, clickCount: 1 });
via = "cdp";
} catch {
via = "dom";
}
}
if (via === "dom") {
await evalJson(cdp, tabId, `(() => { const b = document.querySelector(${sel}); if (b) b.click(); return JSON.stringify({ ok: true }); })()`, sessionId);
}
return { before: probe.before, via };
}
async function toggleOne(cdp, tabId, username, want, options = {}) {
const unfollow = want === "not_following";
const nav = await openProfile(cdp, tabId, username, options);
if (nav.state.looksLoggedOut) {
throw new ToolError(E.POLICY_DENIED, "TikTok dang o trang thai chua dang nhap", {
hint: "Dang nhap TikTok that trong Chrome cua ban roi chay lai (khong dung guest mode).",
});
}
const before = serverFollowState(nav.state);
if (before === want) {
return {
username,
action: unfollow ? "unfollow" : "follow",
result: "skipped",
reason: unfollow ? "not_following" : "already_following",
label: nav.state.label,
};
}
if (before === "unknown") {
throw new ToolError(E.UNSUPPORTED, `Khong doc duoc relation cua @${username}`, {
details: { label: nav.state.label, serverRelation: nav.state.serverRelation ?? null },
hint: unfollow
? "Khong click: nut la toggle, click mu se follow nguoc lai."
: "TikTok doi cau truc __UNIVERSAL_DATA_FOR_REHYDRATION__. Goi snapshot tren tab do de kiem tra thu cong.",
});
}
const clicked = await clickFollowButton(cdp, tabId, username, options);
const state = await readServerFollowState(cdp, tabId, username, {
...options,
timeoutMs: options.verifyTimeoutMs ?? DEFAULT_TIMEOUT_MS,
});
if (serverFollowState(state) !== want) {
throw new ToolError(
E.ASSERTION_FAILED,
`TikTok khong luu ${unfollow ? "huy follow" : "follow"} @${username} (server van relation=${state.serverRelation})`,
{
details: { labelBefore: clicked.before, via: clicked.via, serverRelation: state.serverRelation, labelAfter: state.label },
hint: unfollow
? "Khong retry tu dong: nut la toggle, retry mu se follow nguoc. Kiem tra tab TikTok bang snapshot."
: "Da click that nhung TikTok khong doi relation tren server. Bang chung live 2026-11-06: voi tai khoan bi " +
"han che, ca follow lan like deu bi bo qua (API tra status_code:0 nhung danh sach Following va diggCount " +
"khong doi). Tool khong retry tu dong. Kiem tra: (1) tai khoan co bi TikTok han che khong, " +
"(2) thu follow tay tren chinh tab nay.",
},
);
}
return {
username,
action: unfollow ? "unfollow" : "follow",
result: "done",
labelBefore: clicked.before,
labelAfter: state.label,
serverRelation: state.serverRelation,
followingCount: state.followingCount ?? null,
};
}
export const followOne = (cdp, tabId, username, options) => toggleOne(cdp, tabId, username, "following", options);
export const unfollowOne = (cdp, tabId, username, options) => toggleOne(cdp, tabId, username, "not_following", options);
function assertTikTokTab(tabInfo) {
const url = String(tabInfo?.url ?? "");
let host = "";
try {
host = new URL(url).hostname;
} catch {
host = "";
}
if (!TIKTOK_HOST_RE.test(host)) {
throw new ToolError(E.BAD_ARGS, `Tab ${tabInfo?.id ?? "?"} khong phai TikTok (${url || "khong ro url"})`, {
hint: "Mo https://www.tiktok.com tren tab nay roi chay lai.",
});
}
}
export async function runTikTokBatch(cdp, tabId, tabInfo, options = {}, deps = {}) {
const info = tabInfo ?? (typeof deps.tabInfo === "function" ? await deps.tabInfo(tabId) : { id: tabId, url: "" });
assertTikTokTab(info);
const follow = normalizeUsernames(options.follow);
const unfollow = normalizeUsernames(options.unfollow);
const invalid = [...follow.invalid, ...unfollow.invalid];
if (!follow.usernames.length && !unfollow.usernames.length) {
throw new ToolError(E.BAD_ARGS, "Can it nhat 1 username hop le trong follow hoac unfollow", {
details: { invalid },
hint: "Vi du: follow: ['@user1','@user2'], unfollow: ['@user3','@user4'].",
});
}
const maxActions = Math.max(1, Math.min(MAX_ACTIONS_PER_CALL, Number(options.maxActions) || MAX_ACTIONS_PER_CALL));
const total = follow.usernames.length + unfollow.usernames.length;
if (total > maxActions) {
throw new ToolError(E.BAD_ARGS, `Vuot gioi han ${maxActions} hanh dong/1 lan goi (yeu cau ${total})`, {
hint: `Chia nho danh sach, toi da ${maxActions} username moi lan.`,
});
}
const opts = {
timeoutMs: Number(options.timeoutMs) || DEFAULT_TIMEOUT_MS,
verifyTimeoutMs: Number(options.verifyTimeoutMs) || Number(options.timeoutMs) || DEFAULT_TIMEOUT_MS,
};
const dryRun = options.dryRun === true;
const results = [];
if (dryRun) {
for (const username of follow.usernames) {
results.push({ username, action: "follow", result: "planned" });
}
for (const username of unfollow.usernames) {
results.push({ username, action: "unfollow", result: "planned" });
}
return {
dryRun: true,
total,
done: 0,
skipped: 0,
failed: 0,
invalid,
results,
followingCountBefore: null,
followingCountAfter: null,
};
}
await assertLoggedIn(cdp, tabId, opts);
const ownBefore = options.ownUsername
? await readOwnFollowingCount(cdp, tabId, options.ownUsername, opts).catch(() => null)
: null;
for (const username of follow.usernames) {
try {
results.push(await followOne(cdp, tabId, username, opts));
} catch (e) {
results.push({
username,
action: "follow",
result: "failed",
code: e?.code ?? E.INTERNAL,
message: e?.message ?? String(e),
hint: e?.hint ?? null,
});
}
}
for (const username of unfollow.usernames) {
try {
results.push(await unfollowOne(cdp, tabId, username, opts));
} catch (e) {
results.push({
username,
action: "unfollow",
result: "failed",
code: e?.code ?? E.INTERNAL,
message: e?.message ?? String(e),
hint: e?.hint ?? null,
});
}
}
const ownAfter = options.ownUsername
? await readOwnFollowingCount(cdp, tabId, options.ownUsername, opts).catch(() => null)
: null;
const done = results.filter((r) => r.result === "done").length;
const skipped = results.filter((r) => r.result === "skipped").length;
const failed = results.filter((r) => r.result === "failed").length;
return {
dryRun: false,
total,
done,
skipped,
failed,
invalid,
results,
followingCountBefore: ownBefore,
followingCountAfter: ownAfter,
};
}
export function formatTikTokBatchText(report) {
const lines = [];
lines.push(
`TikTok follow/unfollow${report.dryRun ? " (DRY-RUN)" : ""}: ${report.total} muc — done ${report.done}, skipped ${report.skipped}, failed ${report.failed}`,
);
for (const r of report.results) {
const tag = r.result === "done" ? "OK " : r.result === "skipped" ? "SKIP" : r.result === "planned" ? "PLAN" : "FAIL";
const detail = r.result === "failed" ? ` [${r.code}] ${r.message}` : r.reason ? ` (${r.reason})` : "";
lines.push(`  ${tag} ${r.action} @${r.username}${detail}`);
}
if (report.invalid?.length) lines.push(`  Bo qua khong hop le: ${report.invalid.join(", ")}`);
if (report.followingCountBefore !== null || report.followingCountAfter !== null) {
lines.push(`  Following count: ${report.followingCountBefore ?? "?"} -> ${report.followingCountAfter ?? "?"}`);
}
return lines.join("\n");
}
export function registerTikTokTools(TOOLS, deps) {
const { cdp, requireTab, tabInfo } = deps;
TOOLS.set("tiktok_follow", async (args = {}) => {
const tabId = await requireTab(args);
const info = await tabInfo(tabId);
const report = await runTikTokBatch(cdp, tabId, info, {
follow: args.follow,
unfollow: args.unfollow,
dryRun: args.dryRun,
timeoutMs: args.timeoutMs,
verifyTimeoutMs: args.verifyTimeoutMs,
maxActions: args.maxActions,
ownUsername: args.ownUsername ?? null,
sessionId: deps.sessionForFrame ? deps.sessionForFrame(tabId, args.frame) : null,
});
return {
text: formatTikTokBatchText(report),
data: { tabId, url: info.url, ...report },
};
});
}
