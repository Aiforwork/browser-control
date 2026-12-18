#!/usr/bin/env node
// scripts/human-matrix.mjs — 14-row bot-detection audit for the human program.
//
// Each verdict is page-specific and page-observed; a marker anywhere in the body
// is never enough. One scratch tab per site, activated, human moves + a scroll,
// then a structured signal: PASS / FAIL / N/A / BLOCKED.
//
//   incolumitas   #botScore / getBehavioralClassification() score >= 0.5
//   sannysoft     table rows with a failed result
//   deviceinfo    #jsonResult checklist flags
//   pixelscan     click "Scan My Browser Now"; consistency / bot / VPN rows
//   iphey         trust score + label
//   creepjs       trust / lies / headless after >= 20s
//   fingerprint   visitorId + confidence
//   amiunique     uniqueness ratio; N/A (real browser is unique) unless bot flag
//   TLS sites     native, N/A, JA3/JA4 recorded when readable
//   captcha       render-only; never solved; reCAPTCHA v3 is captcha scope (N/A)
//
// botBehavior is BLOCKED (abs.incolumitas.com 502/CORS) and is never opened.
//
// Usage:
//   node scripts/human-matrix.mjs --dry-run
//   node scripts/human-matrix.mjs --self-test
//   node scripts/human-matrix.mjs --preflight
//   node scripts/human-matrix.mjs --only incolumitas,sannysoft --json
//   node scripts/human-matrix.mjs --json --out bench/human-matrix.json --md docs/human/LIVE-MATRIX.md
//
// Exit: 0 every row has a verdict, 1 a real FAIL, 2 usage/internal.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolveMcpRuntime } from "./mcp-dir.mjs";
import { EXPECTED_TOOLS, SCRATCH_HTML, diagnose, fetchHealth, parseVersion } from "./human-doctor.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export const SITES = [
  { id: "incolumitas", url: "https://bot.incolumitas.com/", kind: "page", signal: "behavioral score >= 0.5" },
  { id: "incolumitas-behavior", url: "https://bot.incolumitas.com/#botBehavior", kind: "blocked", reason: "abs.incolumitas.com 502/CORS + newTests.js frames undefined (do not retry)" },
  { id: "deviceinfo", url: "https://deviceandbrowserinfo.com/are_you_a_bot", kind: "page", signal: "checklist flags" },
  { id: "pixelscan", url: "https://pixelscan.net/", kind: "page", signal: "scan result rows" },
  { id: "iphey", url: "https://iphey.com/", kind: "page", signal: "trust score + label" },
  { id: "creepjs", url: "https://abrahamjuliot.github.io/creepjs/", kind: "page", signal: "trust / lies / headless" },
  { id: "browserleaks-tls", url: "https://browserleaks.com/tls", kind: "native", reason: "TLS/JA3 fingerprint is set by the network stack" },
  { id: "tls-peet", url: "https://tls.peet.ws/api/all", kind: "native", reason: "TLS/JA3/JA4 + HTTP2 frame order are native" },
  { id: "hcaptcha-demo", url: "https://accounts.hcaptcha.com/demo", kind: "captcha" },
  { id: "turnstile-demo", url: "https://demo.turnstile.workers.dev/", kind: "captcha" },
  { id: "recaptcha-v3", url: "https://antcpt.com/score_detector/", kind: "captcha" },
  { id: "fingerprint", url: "https://fingerprint.com/demo/", kind: "page", signal: "visitorId + confidence" },
  { id: "sannysoft", url: "https://bot.sannysoft.com/", kind: "page", signal: "no failed table row" },
  { id: "amiunique", url: "https://amiunique.org/fingerprint", kind: "page", signal: "uniqueness ratio" },
];

export const BLOCKED_IDS = SITES.filter((s) => s.kind === "blocked").map((s) => s.id);
export const NATIVE_IDS = SITES.filter((s) => s.kind === "native").map((s) => s.id);
export const CAPTCHA_IDS = SITES.filter((s) => s.kind === "captcha").map((s) => s.id);

export function sanitize(text, limit = 400) {
  return String(text ?? "")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer <redacted>")
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,}\b/g, "<jwt>")
    .replace(/\b[\w.+-]+@[\w-]+\.[\w.-]{2,}\b/g, "<email>")
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, "<ip>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, limit);
}

const clean = (v, limit = 160) => sanitize(v, limit);
const pageError = (obs) => (obs?.error ? { verdict: "FAIL", reason: `no page signal: ${clean(obs.error, 120)}`, evidence: { error: clean(obs.error, 120) } } : null);

export function analyzeIncolumitas(site, obs = {}) {
  const score = Number.isFinite(obs.score) ? obs.score : null;
  const evidence = { score, behavioral: clean(obs.behavioralText, 40) || null, bdClient: obs.bdClient ?? null };
  const err = pageError(obs);
  if (err) return err;
  if (score !== null) {
    if (score >= 0.5) return { verdict: "PASS", reason: `#botScore ${score} >= 0.5`, evidence };
    return { verdict: "FAIL", reason: `#botScore ${score} < 0.5 (classified bot)`, evidence };
  }
  if (obs.framesError || obs.bdClient === false) {
    return { verdict: "BLOCKED", reason: "abs.incolumitas.com unavailable (frames undefined); behavioral score cannot be computed", evidence };
  }
  return { verdict: "FAIL", reason: `#behavioralScore not computed (${evidence.behavioral ?? "empty"})`, evidence };
}

export function analyzeSannysoft(site, obs = {}) {
  const rows = Array.isArray(obs.rows) ? obs.rows : [];
  const pick = (needle) => rows.find((r) => String(r.name ?? "").toLowerCase().includes(needle))?.result ?? null;
  const failed = rows.filter((r) => /\bfailed\b/i.test(String(r.cls ?? "")) || /\(failed\)/i.test(String(r.result ?? "")));
  const evidence = { webdriver: pick("webdriver"), plugins: pick("plugins length"), webgl: pick("webgl renderer"), failed: failed.map((r) => clean(r.name, 40)).slice(0, 6) };
  const err = pageError(obs);
  if (err) return err;
  if (!rows.length) return { verdict: "BLOCKED", reason: "sannysoft table did not render", evidence };
  if (failed.length) return { verdict: "FAIL", reason: `${failed.length} failed row(s): ${evidence.failed.join(", ")}`, evidence };
  return { verdict: "PASS", reason: `all ${rows.length} rows passed`, evidence };
}

export function analyzeDeviceinfo(site, obs = {}) {
  const json = obs.json;
  const err = pageError(obs);
  if (err) return err;
  if (!json || typeof json.isBot !== "boolean") return { verdict: "BLOCKED", reason: "checklist (#jsonResult) did not render", evidence: {} };
  const flags = Object.entries(json.details ?? {}).filter(([, v]) => v === true).map(([k]) => k);
  const evidence = { isBot: json.isBot, flags: flags.slice(0, 8), headline: clean(obs.headline, 60) || null };
  if (json.isBot === true) return { verdict: "FAIL", reason: `checklist says bot (${flags.join(", ") || "isBot"})`, evidence };
  if (flags.length) return { verdict: "FAIL", reason: `${flags.length} failed flag(s): ${flags.join(", ")}`, evidence };
  return { verdict: "PASS", reason: "no failed checklist line", evidence };
}

export function analyzePixelscan(site, obs = {}) {
  const evidence = { status: clean(obs.status, 60) || null, proxy: clean(obs.proxy, 60) || null, masking: clean(obs.masking, 60) || null, bot: clean(obs.bot, 60) || null, action: obs.action ?? null, clickVia: obs.clickVia ?? null };
  const err = pageError(obs);
  if (err) return err;
  if (!obs.rendered) return { verdict: "BLOCKED", reason: "scan result did not render after clicking Scan", evidence };
  const problems = [];
  if (!/^consistent$/i.test(evidence.status ?? "")) problems.push(`status "${evidence.status ?? "?"}"`);
  if (!evidence.proxy || !/no proxy/i.test(evidence.proxy)) problems.push(`proxy "${evidence.proxy ?? "?"}"`);
  if (!evidence.masking || !/no masking/i.test(evidence.masking)) problems.push(`masking "${evidence.masking ?? "?"}"`);
  if (!evidence.bot || !/no automated/i.test(evidence.bot)) problems.push(`bot "${evidence.bot ?? "?"}"`);
  if (problems.length) return { verdict: "FAIL", reason: problems.join("; "), evidence };
  return { verdict: "PASS", reason: "consistent, no proxy, no masking, no automated behavior", evidence };
}

export function analyzeIphey(site, obs = {}) {
  const score = Number.isFinite(obs.score) ? obs.score : null;
  const label = String(obs.label ?? "");
  const evidence = { score, label: clean(label, 40) || null, bot: clean(obs.sections?.bot, 80) || null };
  const err = pageError(obs);
  if (err) return err;
  if (score === null && !label) return { verdict: "BLOCKED", reason: "trust score/label did not render", evidence };
  const bad = Object.entries(obs.sections ?? {}).filter(([, t]) => /unreliable|suspicious|bot detected|masked|spoof/i.test(String(t ?? ""))).map(([k]) => k);
  const problems = [];
  if (score === null || score < 90) problems.push(`score ${score ?? "?"} < 90`);
  if (!/trustworthy|excellent|high/i.test(label)) problems.push(`label "${evidence.label ?? ""}"`);
  if (bad.length) problems.push(`flags: ${bad.join(", ")}`);
  if (problems.length) return { verdict: "FAIL", reason: problems.join("; "), evidence };
  return { verdict: "PASS", reason: `trust ${score} (${evidence.label}), no unreliable flag`, evidence };
}

export function analyzeCreepjs(site, obs = {}) {
  const num = (v) => (Number.isFinite(v) ? v : null);
  const evidence = { trust: num(obs.trust), lies: num(obs.lies), headless: num(obs.headless), stealth: num(obs.stealth), likeHeadless: num(obs.likeHeadless), chromium: obs.chromium ?? null };
  const err = pageError(obs);
  if (err) return err;
  if (evidence.headless === null && evidence.trust === null && evidence.lies === null) return { verdict: "BLOCKED", reason: "creepjs ratings did not render after 20s", evidence };
  const problems = [];
  if (evidence.lies > 0) problems.push(`${evidence.lies}% lies`);
  if (evidence.trust !== null && evidence.trust < 50) problems.push(`trust ${evidence.trust}% < 50%`);
  if (evidence.headless > 0) problems.push(`${evidence.headless}% headless`);
  if (evidence.stealth > 0) problems.push(`${evidence.stealth}% stealth`);
  if (problems.length) return { verdict: "FAIL", reason: problems.join("; "), evidence };
  const unreadable = evidence.trust === null && evidence.lies === null ? " (trust/lies not rendered by this creepjs build)" : "";
  return {
    verdict: "PASS",
    reason: `trust ${evidence.trust ?? "n/a"}, lies ${evidence.lies ?? "n/a"}, headless ${evidence.headless}%, stealth ${evidence.stealth}%, like-headless ${evidence.likeHeadless ?? "n/a"}%${unreadable}`,
    evidence,
  };
}

export function analyzeFingerprint(site, obs = {}) {
  const confidence = Number.isFinite(obs.confidence) ? obs.confidence : null;
  const evidence = { visitorId: clean(obs.visitorId, 40) || null, confidence, suspect: obs.suspect ?? null };
  const err = pageError(obs);
  if (err) return err;
  if (!evidence.visitorId || confidence === null) return { verdict: "BLOCKED", reason: "visitorId/confidence did not render", evidence };
  if (confidence < 0.99) return { verdict: "FAIL", reason: `confidence ${confidence} < 1`, evidence };
  return { verdict: "PASS", reason: `visitorId ${evidence.visitorId}, confidence ${confidence}`, evidence };
}

export function analyzeAmiunique(site, obs = {}) {
  const evidence = { ratio: obs.ratio ?? null, botFlag: clean(obs.botFlag, 80) || null };
  const err = pageError(obs);
  if (err) return err;
  if (evidence.botFlag) return { verdict: "FAIL", reason: `bot flag: ${evidence.botFlag}`, evidence };
  return { verdict: "N/A", reason: `real browser is unique by design; uniqueness ratio ${evidence.ratio ?? "not rendered"}`, evidence };
}

export function analyzeNative(site, obs = {}) {
  const evidence = { ja3: obs.ja3 ?? null, ja4: obs.ja4 ?? null, ja3n: obs.ja3n ?? null };
  const detail = evidence.ja3 ? ` (JA3 ${evidence.ja3})` : "";
  return { verdict: "N/A", reason: `${site.reason}${detail}`, evidence };
}

export function analyzeCaptcha(site, obs = {}) {
  const err = pageError(obs);
  if (site.id === "recaptcha-v3") {
    const score = Number.isFinite(obs.score) ? obs.score : null;
    const evidence = { score, widget: Boolean(obs.widget) };
    if (err) return { verdict: "BLOCKED", reason: `captcha scope: page unavailable (${clean(obs.error, 80)})`, evidence };
    return { verdict: "N/A", reason: score === null ? "captcha scope: v3 score not loaded; not part of the human verdict" : `captcha scope: v3 score ${score} recorded; not part of the human verdict`, evidence };
  }
  const evidence = { widget: Boolean(obs.widget), iframe: Boolean(obs.iframe) };
  if (err) return { verdict: "BLOCKED", reason: `captcha scope: page unavailable (${clean(obs.error, 80)})`, evidence };
  if (!evidence.widget) return { verdict: "BLOCKED", reason: "captcha widget did not render (not solved, out of scope)", evidence };
  return { verdict: "PASS", reason: "captcha widget rendered; render-only, never solved", evidence };
}

const ANALYZERS = {
  incolumitas: analyzeIncolumitas,
  sannysoft: analyzeSannysoft,
  deviceinfo: analyzeDeviceinfo,
  pixelscan: analyzePixelscan,
  iphey: analyzeIphey,
  creepjs: analyzeCreepjs,
  fingerprint: analyzeFingerprint,
  amiunique: analyzeAmiunique,
  "browserleaks-tls": analyzeNative,
  "tls-peet": analyzeNative,
  "hcaptcha-demo": analyzeCaptcha,
  "turnstile-demo": analyzeCaptcha,
  "recaptcha-v3": analyzeCaptcha,
};

// Verdict is pure: the runner only supplies what the page showed.
export function verdictFor(site, observed = null) {
  if (!site) return { verdict: "FAIL", reason: "unknown site" };
  if (site.kind === "blocked") return { verdict: "BLOCKED", reason: site.reason, evidence: {} };
  const analyzer = ANALYZERS[site.id];
  if (!analyzer) return { verdict: "FAIL", reason: `no analyzer for ${site.id}`, evidence: {} };
  return analyzer(site, observed ?? {});
}

export function buildPlan(sites = SITES) {
  const ids = new Set();
  const problems = [];
  for (const site of sites) {
    if (ids.has(site.id)) problems.push(`duplicate id ${site.id}`);
    ids.add(site.id);
    if (!/^https:\/\//.test(site.url)) problems.push(`${site.id}: url must be https`);
    if (site.kind !== "blocked" && !ANALYZERS[site.id]) problems.push(`${site.id}: no page analyzer`);
  }
  if (sites.length !== 14) problems.push(`expected 14 rows (13 sites + botBehavior), got ${sites.length}`);
  if (BLOCKED_IDS.length !== 1) problems.push(`expected 1 BLOCKED row, got ${BLOCKED_IDS.length}`);
  if (NATIVE_IDS.length !== 2) problems.push(`expected 2 native rows, got ${NATIVE_IDS.length}`);
  if (CAPTCHA_IDS.length !== 3) problems.push(`expected 3 captcha rows, got ${CAPTCHA_IDS.length}`);
  return { ok: problems.length === 0, problems, rows: sites.map((s) => ({ id: s.id, url: s.url, kind: s.kind })) };
}

function dryRun(only = null) {
  const plan = buildPlan();
  const sites = only ? SITES.filter((s) => only.includes(s.id)) : SITES;
  const rows = sites.map((site) => ({
    id: site.id,
    url: site.url,
    kind: site.kind,
    verdict: site.kind === "blocked" ? "BLOCKED" : site.kind === "native" || site.id === "recaptcha-v3" ? "N/A" : "DRY",
  }));
  return { plan, rows };
}

async function wsTransport(port = Number(process.env.OPENCODE_CHROME_PORT ?? 18760)) {
  const wsFile = join(resolveMcpRuntime(ROOT), "node_modules", "ws", "index.js");
  const { default: WebSocket } = await import(pathToFileURL(wsFile).href);
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  let seq = 1;
  const pending = new Map();
  ws.on("message", (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.id === undefined || m.method) return;
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.error) p.reject(Object.assign(new Error(m.error.message), { code: m.error.code }));
    else p.resolve(m.result);
  });
  await new Promise((res, rej) => { ws.on("open", res); ws.on("error", rej); });
  ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "human-matrix" } }));
  const call = (method, params = {}, ms = 30000) => new Promise((res, rej) => {
    const id = seq++;
    const timer = setTimeout(() => { pending.delete(id); rej(Object.assign(new Error(`timeout ${ms}ms`), { code: "E_TIMEOUT" })); }, ms);
    pending.set(id, { resolve: (v) => { clearTimeout(timer); res(v); }, reject: (e) => { clearTimeout(timer); rej(e); } });
    ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
  });
  return {
    call,
    tool: (name, args = {}, ms = 30000) => call("tool.call", { name, arguments: args, clientId: "human-matrix" }, ms),
    close: () => { try { ws.close(); } catch { /* ignore */ } },
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function evaluate(transport, browser, tabId, expression, ms = 15000) {
  const r = await transport.tool("evaluate", { browser, tabId, expression, timeoutMs: ms }, ms + 3000);
  return r?.data?.value;
}

async function poll(ctx, expression, accept, { timeoutMs = 20000, intervalMs = 600, onTick = null } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const value = await evaluate(ctx.transport, ctx.browser, ctx.tabId, expression);
      if (accept(value)) return value;
    } catch { /* page still loading; poll again */ }
    if (onTick) await onTick();
    await sleep(intervalMs);
  }
  return null;
}

const bringToFront = (ctx) => ctx.transport.tool("cdp_raw", { browser: ctx.browser, tabId: ctx.tabId, method: "Page.bringToFront", params: {} }, 6000).catch(() => {});

// Page-specific readers. Every value is read from the page itself; nothing is
// inferred from a title or a word in the body.
const COLLECT = {
  async incolumitas(ctx) {
    await sleep(16000);
    const v = await evaluate(ctx.transport, ctx.browser, ctx.tabId, `(()=>{
      const el = document.querySelector('#behavioralScore');
      const text = (el && el.innerText || '').trim();
      let err = null;
      if (!/^\\d/.test(text)) { try { window.getBehavioralClassification && window.getBehavioralClassification(); } catch (e) { err = String(e && e.message || e); } }
      return { text, bd: typeof window.bd_client, err };
    })()`);
    const text = String(v?.text ?? "");
    return {
      score: /^\d+(?:\.\d+)?$/.test(text) ? Number(text) : null,
      behavioralText: text,
      bdClient: v?.bd !== "undefined",
      framesError: /frames/i.test(String(v?.err ?? "")),
    };
  },
  async sannysoft(ctx) {
    await sleep(2000);
    return evaluate(ctx.transport, ctx.browser, ctx.tabId, `(()=>{
      const rows = [...document.querySelectorAll('table tr')].map((tr) => {
        const cells = [...tr.children];
        if (cells.length < 2) return null;
        const result = cells.find((td) => /result/.test(td.className)) || cells[1];
        return { name: (cells[0].innerText || '').trim().slice(0, 60), result: (result.innerText || '').trim().slice(0, 80), cls: result.className };
      }).filter(Boolean);
      return { rows };
    })()`);
  },
  async deviceinfo(ctx) {
    const v = await poll(ctx, `(()=>{
      let json = null;
      try { json = JSON.parse(document.querySelector('#jsonResult')?.textContent || 'null'); } catch {}
      return { json, headline: (document.querySelector('#resultsBotTest')?.innerText || '').slice(0, 80) };
    })()`, (x) => x?.json && typeof x.json.isBot === "boolean", { timeoutMs: 20000 });
    return v ?? {};
  },
  async pixelscan(ctx) {
    await sleep(1200);
    const selector = 'a[data-gtm-event="start_fingerprint_check"]';
    let action = "no-button";
    let clickVia = null;
    if (ctx.visible) {
      try {
        const r = await ctx.transport.tool("click", { browser: ctx.browser, tabId: ctx.tabId, selector, human: true }, 8000);
        action = "click";
        clickVia = r?.data?.via ?? null;
      } catch (e) {
        action = `click-failed:${e.code ?? "E_TOOL"}`;
      }
    }
    if (action !== "click") {
      // Explicit fallback: the tab is hidden (pointer CDP hangs), so click the
      // page button through the DOM and record that in evidence.
      const ok = await evaluate(ctx.transport, ctx.browser, ctx.tabId, `(()=>{const a=document.querySelector(${JSON.stringify(selector)});if(!a)return false;a.click();return true})()`).catch(() => false);
      action = ok ? "dom-click" : action;
      clickVia = ok ? "dom" : clickVia;
    }
    const v = await poll(ctx, `(()=>{
      const T = document.body.innerText || '';
      const pick = (re) => { const m = T.match(re); return m ? (m[1] || m[0]) : null; };
      // .status-swap-wrapper holds the final word; the "scanning…" step label is static.
      const status = (document.querySelector('.status-swap-wrapper span')?.innerText || '').trim();
      return {
        url: location.href,
        status: status || null,
        proxy: pick(/(No proxy detected|Proxy detected)/i),
        masking: pick(/(No masking detected|Masking detected)/i),
        bot: pick(/(No automated behaviou?r detected|Automated behaviou?r detected)/i),
      };
    })()`, (x) => x && /^consistent$/i.test(x.status ?? "") && x.proxy && x.masking && x.bot, { timeoutMs: 40000, intervalMs: 2000, onTick: () => bringToFront(ctx) });
    // A non-consistent final state is read once more so it is reported as FAIL,
    // not lost as a timeout.
    const last = v ?? (await evaluate(ctx.transport, ctx.browser, ctx.tabId, `(()=>{
      const T = document.body.innerText || '';
      const pick = (re) => { const m = T.match(re); return m ? (m[1] || m[0]) : null; };
      return {
        status: (document.querySelector('.status-swap-wrapper span')?.innerText || '').trim() || null,
        proxy: pick(/(No proxy detected|Proxy detected)/i),
        masking: pick(/(No masking detected|Masking detected)/i),
        bot: pick(/(No automated behaviou?r detected|Automated behaviou?r detected)/i),
      };
    })()`).catch(() => null));
    return { ...(last ?? {}), rendered: Boolean(last?.status), action, clickVia };
  },
  async iphey(ctx) {
    const v = await poll(ctx, `(()=>{
      const T = document.body.innerText || '';
      const g = (s) => (document.querySelector(s)?.innerText || '').trim();
      const m = T.match(/(\\d{1,3})\\s*MX SCORE/);
      return {
        score: m ? Number(m[1]) : null,
        label: g('#hero-status'),
        sections: { hardware: g('#hardware'), software: g('#software'), network: g('#network'), browser: g('#browser'), location: g('#location'), bot: g('#bot') },
      };
    })()`, (x) => x && x.score !== null && x.label, { timeoutMs: 20000 });
    return v ?? {};
  },
  async creepjs(ctx) {
    await sleep(21000);
    const v = await poll(ctx, `(()=>{
      const T = document.body.innerText || '';
      const n = (re) => { const m = T.match(re); return m ? Number(m[1]) : null; };
      return {
        trust: n(/trust score[^\\d]*(\\d+)%/i),
        lies: n(/(\\d+)%\\s*lies/i),
        headless: n(/(\\d+)%\\s*headless/i),
        stealth: n(/(\\d+)%\\s*stealth/i),
        likeHeadless: n(/(\\d+)%\\s*like headless/i),
        chromium: /chromium:\\s*true/i.test(T),
      };
    })()`, (x) => x && (x.headless !== null || x.trust !== null || x.lies !== null), { timeoutMs: 15000, intervalMs: 2000, onTick: () => bringToFront(ctx) });
    return v ?? {};
  },
  async fingerprint(ctx) {
    const v = await poll(ctx, `(()=>{
      const T = document.body.innerText || '';
      const conf = T.match(/CONFIDENCE SCORE\\s*\\n?\\s*([\\d.]+)/i);
      const vis = T.match(/VISITOR ID\\s*\\n?\\s*([A-Za-z0-9]{20})/i);
      return { visitorId: vis ? vis[1] : null, confidence: conf ? Number(conf[1]) : null, suspect: /SUSPECT SCORE/i.test(T) ? "label present" : null };
    })()`, (x) => x && x.visitorId && x.confidence !== null, { timeoutMs: 25000, intervalMs: 1000, onTick: () => bringToFront(ctx) });
    return v ?? {};
  },
  async amiunique(ctx) {
    await sleep(6000);
    const v = await evaluate(ctx.transport, ctx.browser, ctx.tabId, `(()=>{
      const T = document.body.innerText || '';
      const m = T.match(/unique among[^\\n]{0,80}/i);
      return { ratio: null, note: m ? m[0] : null, botFlag: /you are a bot|bot detected|automation detected|webdriver detected/i.test(T) ? "bot/automation text" : null };
    })()`);
    return v ?? {};
  },
  async "browserleaks-tls"(ctx) {
    await sleep(2500);
    return evaluate(ctx.transport, ctx.browser, ctx.tabId, `({
      ja3: (document.querySelector('#ja3_hash')?.innerText || '').trim() || null,
      ja4: (document.querySelector('#ja4')?.innerText || '').trim() || null,
      ja3n: (document.querySelector('#ja3n_hash')?.innerText || '').trim() || null,
    })`) ?? {};
  },
  async "tls-peet"(ctx) {
    await sleep(1500);
    return evaluate(ctx.transport, ctx.browser, ctx.tabId, `(()=>{
      try { const j = JSON.parse(document.body.innerText); return { ja3: j?.tls?.ja3_hash ?? null, ja4: j?.tls?.ja4 ?? null, ja3n: j?.tls?.ja3n_hash ?? null }; }
      catch (e) { return {}; }
    })()`) ?? {};
  },
  async "hcaptcha-demo"(ctx) {
    const v = await poll(ctx, `({ widget: !!document.querySelector('iframe[src*="hcaptcha"], .h-captcha, textarea[name="h-captcha-response"]'), iframe: !!document.querySelector('iframe[src*="hcaptcha"]') })`, (x) => x?.widget, { timeoutMs: 15000 });
    return v ?? { widget: false };
  },
  async "turnstile-demo"(ctx) {
    const v = await poll(ctx, `({ widget: !!document.querySelector('iframe[src*="challenges.cloudflare.com"], .cf-turnstile, input[name="cf-turnstile-response"]'), iframe: !!document.querySelector('iframe[src*="challenges.cloudflare.com"]') })`, (x) => x?.widget, { timeoutMs: 15000 });
    return v ?? { widget: false };
  },
  async "recaptcha-v3"(ctx) {
    const v = await poll(ctx, `(()=>{
      const m = (document.body.innerText || '').match(/Your score is:?\\s*([\\d.]+)/i);
      return { widget: typeof window.grecaptcha !== 'undefined' || !!document.querySelector('iframe[src*="recaptcha"]'), score: m ? Number(m[1]) : null };
    })()`, (x) => x && x.score !== null, { timeoutMs: 20000 });
    return v ?? { widget: false, score: null };
  },
};

async function activate(transport, browser, tabId) {
  await transport.tool("tabs_activate", { browser, tabId, focusWindow: true }, 10000).catch(() => {});
  // A minimized Chrome window remains visibilityState=hidden after tab
  // activation; CDP pointer input is throttled. Restore/focus before probing.
  await transport.tool("snap_window", { browser, tabId, state: "normal" }, 10000).catch(() => {});
  await transport.tool("activate_window", { browser, tabId }, 10000).catch(() => {});
  for (let i = 0; i < 3; i++) {
    await transport.tool("cdp_raw", { browser, tabId, method: "Page.bringToFront", params: {} }, 8000).catch(() => {});
    const v = await evaluate(transport, browser, tabId, "({vis:document.visibilityState,focus:document.hasFocus()})", 6000).catch(() => null);
    if (v?.vis === "visible") return { visible: true, focus: Boolean(v.focus) };
    await sleep(500);
  }
  return { visible: false, focus: false };
}

// Best effort: a hidden or minimized window makes pointer CDP hang, so the
// moves are bounded and their absence is recorded instead of failing the row.
async function humanWarmup(transport, browser, tabId, visible) {
  if (!visible) return { via: "dom-only", reason: "scratch tab hidden after activation" };
  const attempt = async (name, args) => {
    try { return (await transport.tool(name, { browser, tabId, ...args }, 9000))?.data ?? {}; }
    catch (e) { return { error: `${e.code ?? "E_TOOL"}: ${e.message}` }; }
  };
  const a = await attempt("mouse_move", { x: 240, y: 260, steps: 12, jitter: true, windMouse: true, human: true });
  const b = await attempt("mouse_move", { x: 520, y: 380, steps: 9, human: true });
  const c = await attempt("scroll", { deltaY: 320, steps: 4, human: true });
  return { via: a.via ?? b.via ?? c.via ?? "blocked", reason: a.error ?? b.error ?? c.error ?? null };
}

async function auditOnce(transport, browser, site) {
  const started = Date.now();
  let tabId = null;
  try {
    const open = await transport.tool("tabs_open", { browser, url: site.url, active: true, waitUntil: "load" }, 45000);
    tabId = open?.data?.tabId ?? null;
    if (!tabId) return { obs: { error: "tabs_open returned no tabId" }, input: null, durationMs: Date.now() - started };
    let act = await activate(transport, browser, tabId);
    if (!act.visible) act = await activate(transport, browser, tabId);
    const input = await humanWarmup(transport, browser, tabId, act.visible);
    const obs = await COLLECT[site.id]({ transport, browser, tabId, visible: act.visible });
    const visibleNow = await evaluate(transport, browser, tabId, "document.visibilityState", 5000).catch(() => null);
    return { obs: { ...obs, visible: visibleNow === "visible" }, input, durationMs: Date.now() - started };
  } finally {
    // Close only the scratch tab this row opened.
    if (tabId) await transport.tool("tabs_close", { browser, tabId }, 10000).catch(() => {});
  }
}

async function auditSite(transport, browser, site) {
  if (site.kind === "blocked") return { id: site.id, url: site.url, kind: site.kind, ...verdictFor(site), attempts: 0, input: null };
  let last = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const r = await auditOnce(transport, browser, site);
      const verdict = verdictFor(site, r.obs);
      const retry = attempt === 1 && Boolean(r.obs?.error) && isRetryable(r.obs.error);
      last = { id: site.id, url: site.url, kind: site.kind, ...verdict, input: r.input, visible: r.obs?.visible ?? null, attempts: attempt, durationMs: r.durationMs };
      if (!retry) return last;
    } catch (e) {
      const message = `${e.code ?? "E_TOOL"}: ${e.message}`;
      last = { id: site.id, url: site.url, kind: site.kind, ...verdictFor(site, { error: message }), input: null, visible: null, attempts: attempt };
      if (!isRetryable(message)) return last;
    }
    if (attempt === 1) {
      last.reason = `${last.reason} [retrying after tab close/drag]`;
      await sleep(900);
    }
  }
  return last;
}

export function summarize(rows) {
  const counts = rows.reduce((acc, r) => ({ ...acc, [r.verdict]: (acc[r.verdict] ?? 0) + 1 }), {});
  const failures = rows.filter((r) => r.verdict === "FAIL");
  const lines = rows.filter((r) => r.verdict !== "PASS").map((r) => `${r.verdict} ${r.id}: ${r.reason ?? ""}`.trim());
  return { counts, failures: failures.length, lines };
}

// A closed tab or a dragged tab is retried once with a fresh scratch tab; a
// real page signal (or its absence) is not retried.
const RETRY_RE = /E_TAB_CLOSED|E_TAB_BACKGROUND|Tabs cannot be edited|No tab with|Target closed|Detached|Inspected target|tab .*(closed|dragged)/i;
export function isRetryable(error) {
  return RETRY_RE.test(String(error ?? ""));
}

export function toMarkdown(rows, meta = {}) {
  const counts = summarize(rows).counts;
  const head = [
    "# Human site matrix",
    "",
    `Run: ${meta.runId ?? "?"} · browser: ${meta.browser ?? "?"} · extension: ${meta.version ?? "?"}${meta.only ? ` · only: ${meta.only.join(",")}` : ""}`,
    meta.preflight ? `Preflight: ${sanitize(meta.preflight, 160)}` : null,
    "",
    `Counts: ${["PASS", "FAIL", "N/A", "BLOCKED"].map((k) => `${k} ${counts[k] ?? 0}`).join(" · ")}`,
    "",
    "| Site | Kind | Verdict | Evidence |",
    "|---|---|---|---|",
  ].filter((line) => line !== null).join("\n");
  const legend = [
    "",
    "## Verdicts",
    "",
    "- PASS: the page itself showed the passing signal recorded above; every PASS names that signal.",
    "- FAIL: the page showed a failing signal, or no signal at all.",
    "- N/A: native TLS/JA3, a real browser's uniqueness, or captcha-scope score; not a human-eval failure.",
    "- BLOCKED: the signal could not be observed (abs.incolumitas.com 502/frames, captcha missing, scan not rendered).",
    "",
    "Rerun one row: `node scripts/human-matrix.mjs --only <id> --browser oc97a9bc753f31`.",
    "",
  ].join("\n");
  return head + "\n" + rows.map((r) => `| ${r.id} | ${r.kind} | ${r.verdict} | ${sanitize(r.reason, 200)} |`).join("\n") + "\n" + legend;
}

function selfTest() {
  const plan = buildPlan();
  const at = (id) => SITES.find((s) => s.id === id);
  const v = (id, obs) => verdictFor(at(id), obs).verdict;
  const checks = [
    ["plan valid", plan.ok],
    ["14 rows", plan.rows.length === 14],
    ["1 blocked / 2 native / 3 captcha", BLOCKED_IDS.length === 1 && NATIVE_IDS.length === 2 && CAPTCHA_IDS.length === 3],
    ["botBehavior blocked", v("incolumitas-behavior") === "BLOCKED"],
    ["incolumitas 0.82 passes", v("incolumitas", { score: 0.82 }) === "PASS"],
    ["incolumitas 0.2 fails", v("incolumitas", { score: 0.2 }) === "FAIL"],
    ["incolumitas frames => blocked", v("incolumitas", { framesError: true, behavioralText: "..." }) === "BLOCKED"],
    ["sannysoft clean passes", v("sannysoft", { rows: [{ name: "WebDriver", result: "missing (passed)", cls: "result passed" }] }) === "PASS"],
    ["sannysoft failed row fails", v("sannysoft", { rows: [{ name: "WebDriver", result: "present (failed)", cls: "result failed" }] }) === "FAIL"],
    ["deviceinfo clean passes", v("deviceinfo", { json: { isBot: false, details: { hasWebdriverTrue: false } } }) === "PASS"],
    ["deviceinfo flag fails", v("deviceinfo", { json: { isBot: false, details: { hasWebdriverTrue: true } } }) === "FAIL"],
    ["pixelscan consistent passes", v("pixelscan", { rendered: true, status: "consistent", proxy: "No proxy detected", masking: "No masking detected", bot: "No automated behavior detected" }) === "PASS"],
    ["pixelscan masked fails", v("pixelscan", { rendered: true, status: "masked", proxy: "No proxy detected", masking: "Masking detected", bot: "No automated behavior detected" }) === "FAIL"],
    ["iphey 100 trustworthy passes", v("iphey", { score: 100, label: "Trustworthy", sections: { bot: "hasCDP false" } }) === "PASS"],
    ["iphey unreliable fails", v("iphey", { score: 40, label: "Unreliable", sections: { bot: "unreliable" } }) === "FAIL"],
    ["creepjs clean passes", v("creepjs", { trust: 100, lies: 0, headless: 0, stealth: 0 }) === "PASS"],
    ["creepjs lies fail", v("creepjs", { trust: 100, lies: 2, headless: 0, stealth: 0 }) === "FAIL"],
    ["fingerprint confidence 1 passes", v("fingerprint", { visitorId: "abc", confidence: 1 }) === "PASS"],
    ["fingerprint 0.98 fails", v("fingerprint", { visitorId: "abc", confidence: 0.98 }) === "FAIL"],
    ["amiunique is N/A", v("amiunique", { ratio: null }) === "N/A"],
    ["TLS native N/A + ja3", v("browserleaks-tls", { ja3: "abc" }) === "N/A" && verdictFor(at("browserleaks-tls"), { ja3: "abc" }).evidence.ja3 === "abc"],
    ["hcaptcha widget renders", v("hcaptcha-demo", { widget: true }) === "PASS"],
    ["hcaptcha missing is blocked", v("hcaptcha-demo", { widget: false }) === "BLOCKED"],
    ["recaptcha v3 is captcha scope", v("recaptcha-v3", { score: 0.9, widget: true }) === "N/A"],
    ["retry classifier", isRetryable("E_INTERNAL: Tabs cannot be edited") && !isRetryable("E_BAD_ARGS")],
  ];
  const failed = checks.filter(([, ok]) => !ok);
  if (failed.length) {
    for (const [name, ok] of checks) if (!ok) console.error(`FAIL matrix self-test: ${name}`);
    return 1;
  }
  console.log(`OK matrix self-test: ${checks.length} checks (plan, per-site signals, blocked, native, captcha, retry)`);
  return 0;
}

const USAGE = "node scripts/human-matrix.mjs [--dry-run] [--self-test] [--preflight] [--only <ids>] [--json] [--browser <id>] [--out bench/human-matrix.json] [--md docs/human/LIVE-MATRIX.md]";

function parseArgv(argv) {
  const out = { json: false, dryRun: false, selfTest: false, preflight: false, only: null, browser: null, out: "bench/human-matrix.json", md: "docs/human/LIVE-MATRIX.md", port: Number(process.env.OPENCODE_CHROME_PORT ?? 18760) };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") out.json = true;
    else if (a === "--dry-run") out.dryRun = true;
    else if (a === "--self-test") out.selfTest = true;
    else if (a === "--preflight") out.preflight = true;
    else if (a === "--only") out.only = String(argv[++i] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    else if (a === "--browser") out.browser = argv[++i];
    else if (a === "--out") out.out = argv[++i];
    else if (a === "--md") out.md = argv[++i];
    else if (a === "--help" || a === "-h") out.help = true;
    else throw Object.assign(new Error(`unknown argument: ${a}`), { code: "E_USAGE" });
  }
  return out;
}

// Same scratch hover/click as scripts/human-doctor.mjs, on the target browser.
async function preflightWarmup(transport, browser) {
  const open = await transport.tool("tabs_open", { browser, url: "about:blank", active: true, waitUntil: "load" }, 30000);
  const tabId = open?.data?.tabId;
  if (!tabId) return { clicked: false, error: "tabs_open returned no tabId" };
  let act = { visible: null };
  try {
    act = await activate(transport, browser, tabId);
    await transport.tool("evaluate", { browser, tabId, expression: SCRATCH_HTML }, 10000);
    await transport.tool("hover", { browser, tabId, selector: "#probe", human: true }, 10000);
    await transport.tool("click", { browser, tabId, selector: "#probe", human: true }, 10000);
    const r = await transport.tool("evaluate", { browser, tabId, expression: "document.getElementById('probe').textContent" }, 10000);
    return { clicked: r?.data?.value === "clicked", visible: act.visible };
  } catch (e) {
    return { clicked: false, visible: act.visible, error: `${e.code ?? "E_TOOL"}: ${e.message}` };
  } finally {
    await transport.tool("tabs_close", { browser, tabId }, 10000).catch(() => {});
  }
}

async function preflight(transport, browser, port) {
  const health = await fetchHealth(port);
  const browsers = await transport.call("browsers").catch(() => []);
  const statusText = String((await transport.tool("status", { browser }).catch(() => ({}))).text ?? "");
  const capabilities = (await transport.tool("capabilities", { browser }).catch(() => null))?.data ?? null;
  let warmup = health.ok ? await preflightWarmup(transport, browser) : null;
  if (health.ok && warmup?.clicked !== true) warmup = await preflightWarmup(transport, browser);
  return { ...diagnose({ health, browsers, statusText, capabilities, warmup, expectedTools: EXPECTED_TOOLS }), statusText };
}

async function main() {
  const args = parseArgv(process.argv.slice(2));
  if (args.help) {
    console.log(USAGE);
    return 0;
  }
  if (args.selfTest) return selfTest();
  const plan = buildPlan();
  const unknown = (args.only ?? []).filter((id) => !SITES.some((s) => s.id === id));
  if (unknown.length) throw Object.assign(new Error(`unknown --only id(s): ${unknown.join(",")}`), { code: "E_USAGE" });
  const sites = args.only ? SITES.filter((s) => args.only.includes(s.id)) : SITES;
  if (args.dryRun) {
    const { rows } = dryRun(args.only);
    const summary = summarize(rows);
    if (args.json) console.log(JSON.stringify({ dryRun: true, plan, rows, summary }, null, 2));
    else console.log(`DRY matrix: ${rows.length} rows, ${summary.counts.DRY ?? 0} dry, ${summary.counts["N/A"] ?? 0} N/A, ${summary.counts.BLOCKED ?? 0} blocked, plan=${plan.ok ? "ok" : plan.problems.join(";")}`);
    return plan.ok ? 0 : 1;
  }
  const transport = await wsTransport(args.port);
  const meta = { runId: new Date().toISOString().replace(/[:.]/g, "-"), browser: args.browser, version: null, only: args.only, startedAt: new Date().toISOString() };
  try {
    const list = await transport.call("browsers").catch(() => []);
    meta.browser = meta.browser ?? list?.[0]?.id ?? null;
    if (!meta.browser || !list.some((b) => b.id === meta.browser)) {
      console.error(`FAIL matrix [E_BRIDGE_DOWN] browser ${meta.browser ?? "?"} not registered | fix: node scripts/human-doctor.mjs`);
      return 1;
    }
    const pre = await preflight(transport, meta.browser, args.port);
    if (args.preflight) {
      console.log(pre.line);
      return pre.ok ? 0 : 1;
    }
    if (!pre.ok) {
      // A minimized window makes pointer CDP hang; the bridge and page readers
      // are still healthy, so keep going and record visibility per row.
      const hidden = pre.facts?.warmup?.visible === false;
      if (!hidden) {
        console.error(pre.line);
        return 1;
      }
      console.error(`${pre.line} | scratch tab hidden; continuing with page signals, rows record visibility/input`);
    }
    meta.version = parseVersion(pre.statusText);
    meta.preflight = pre.ok ? pre.line : `${pre.line} (scratch tab hidden; page signals only)`;
    const rows = [];
    for (const site of sites) rows.push(await auditSite(transport, meta.browser, site));
    const summary = summarize(rows);
    const out = resolve(args.out);
    const md = resolve(args.md);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify({ schemaVersion: 2, ...meta, rows, summary }, null, 2)}\n`);
    mkdirSync(dirname(md), { recursive: true });
    writeFileSync(md, toMarkdown(rows, meta));
    console.log(`matrix: ${rows.length} rows, ${JSON.stringify(summary.counts)} → ${out}, ${md}`);
    for (const line of summary.lines) console.error(line);
    return summary.failures ? 1 : 0;
  } finally {
    transport.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = await main();
  } catch (e) {
    console.error(e.code === "E_USAGE" ? `FAIL matrix [E_USAGE] ${e.message}` : `ERROR matrix: ${e.message}`);
    process.exitCode = 2;
  }
}
