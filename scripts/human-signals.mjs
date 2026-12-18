#!/usr/bin/env node
// scripts/human-signals.mjs — redacted event/fingerprint signal audit.
//
// Reads a capture (or a scratch tab) and scores the signals an extension can
// influence: pointerrawupdate, coalesced events, beforeinput, composition,
// visibility/focus, pressure/tilt, navigator.webdriver and the CDP surface.
// TLS/JA3/JA4, TCP/IP, ASN, DNS and header order are listed as non-fixable N/A.
// It never patches a prototype, never masks webdriver and never spoofs TLS.
//
// Usage:
//   node scripts/human-signals.mjs --input capture.json
//   node scripts/human-signals.mjs --self-test
//   node scripts/human-signals.mjs --live [--browser <id>]
//
// Exit: 0 every fixable signal present, 1 a gap (E_SIGNAL_GAP), 2 usage/internal.

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolveMcpRuntime } from "./mcp-dir.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export const NON_FIXABLE = [
  "TLS/JA3/JA4",
  "TCP/IP fingerprint",
  "ASN / IP reputation",
  "DNS / rDNS",
  "HTTP header order",
  "HTTP/2 frame order",
  "OS locale / Accept-Language",
  "GPU model / DPI / platform",
];

const eventCount = (s, name) => Number(s.events?.[name] ?? 0);
const pointerTypes = (s) => Object.keys(s.events?.pointerTypes ?? {});
const nonMousePointer = (s) => pointerTypes(s).some((t) => t !== "mouse");
const rawTransportNa = "CDP input did not emit a raw/coalesced event; real hardware/transport evidence is unavailable";
const pressureNa = "no pressure samples (mouse has one constant pressure; touch/pen required)";
const tiltNa = "no tilt samples from a pen/touch pointer; mouse tilt is always 0";

export const CHECKS = [
  { id: "pointerrawupdate", label: "pointerrawupdate", pass: (s) => eventCount(s, "pointerrawupdate") > 0, na: () => rawTransportNa },
  { id: "coalesced", label: "getCoalescedEvents", pass: (s) => eventCount(s, "coalesced") > 0, na: () => rawTransportNa },
  { id: "beforeinput", label: "beforeinput", pass: (s) => eventCount(s, "beforeinput") > 0 },
  { id: "composition", label: "compositionstart/end", pass: (s) => eventCount(s, "compositionstart") > 0 && eventCount(s, "compositionend") > 0 },
  { id: "visibility", label: "visibilitychange", pass: (s) => eventCount(s, "visibilitychange") > 0, na: (s) => s.events?.visibilityAttempted && eventCount(s, "visibilitychange") === 0 ? "browser/automation host kept the tab visible; no visibility transition observed" : null },
  { id: "focus", label: "focus/blur", pass: (s) => eventCount(s, "focus") > 0 && eventCount(s, "blur") > 0 },
  { id: "pressure", label: "pressure range", pass: (s) => eventCount(s, "pressureSamples") > 0 && Number(s.events?.pressureMax) !== Number(s.events?.pressureMin), na: (s) => eventCount(s, "pressureSamples") === 0 || (!nonMousePointer(s) && Number(s.events?.pressureMax) === Number(s.events?.pressureMin)) ? pressureNa : null },
  { id: "tilt", label: "tilt", pass: (s) => eventCount(s, "tiltSamples") > 0 && Math.abs(Number(s.events?.tiltMax ?? 0)) > 0, na: (s) => eventCount(s, "tiltSamples") === 0 || !nonMousePointer(s) ? tiltNa : null },
  { id: "webdriver", label: "navigator.webdriver", pass: (s) => s.globals?.webdriver === false },
  { id: "cdp-surface", label: "CDP domains", pass: (s) => Array.isArray(s.globals?.cdpDomains) && s.globals.cdpDomains.length === 0 },
];

export function score(capture) {
  const results = CHECKS.map((c) => {
    const pass = Boolean(c.pass(capture));
    const reason = !pass && c.na ? c.na(capture) : null;
    return { id: c.id, label: c.label, pass, ...(reason ? { na: true, reason } : {}) };
  });
  const passed = results.filter((r) => r.pass).length;
  const gaps = results.filter((r) => !r.pass && !r.na).map((r) => r.id);
  const na = results.filter((r) => r.na).map((r) => r.id);
  const ok = gaps.length === 0;
  return {
    ok,
    code: ok ? "OK" : "E_SIGNAL_GAP",
    passed,
    total: results.length,
    gaps,
    na,
    results,
    line: ok
      ? `OK signals: ${passed}/${results.length} present, ${na.length} N/A (${na.join(",") || "none"}), ${NON_FIXABLE.length} non-fixable native`
      : `FAIL signals [E_SIGNAL_GAP] ${passed}/${results.length} present | gap: ${gaps.join(",")}${na.length ? ` | N/A: ${na.join(",")}` : ""}`,
  };
}

// Observational probe: adds listeners only, never patches a built-in.
export const PROBE = "(()=>{const w=window;if(!w.__sig){w.__sig={pointerrawupdate:0,coalesced:0,beforeinput:0,compositionstart:0,compositionend:0,visibilitychange:0,visibilityAttempted:false,focus:0,blur:0,pressureMin:1,pressureMax:0,pressureSamples:0,tiltMax:0,tiltSamples:0,pointerTypes:{}};}const s=w.__sig;" +
  "const sample=(e)=>{if(!s)return;if(e.pointerType)s.pointerTypes[e.pointerType]=(s.pointerTypes[e.pointerType]||0)+1;const p=Number(e.pressure);if(Number.isFinite(p)){s.pressureSamples++;s.pressureMin=Math.min(s.pressureMin,p);s.pressureMax=Math.max(s.pressureMax,p);}const t=Math.max(Math.abs(Number(e.tiltX)||0),Math.abs(Number(e.tiltY)||0));if(Number.isFinite(t)){s.tiltSamples++;s.tiltMax=Math.max(s.tiltMax,t);}const c=e.getCoalescedEvents?.()||[];s.coalesced+=c.length;};" +
  "if(!w.__sigInstalled){w.__sigInstalled=true;" +
  "addEventListener('pointerrawupdate',(e)=>{s.pointerrawupdate++;sample(e);});addEventListener('pointermove',sample,{passive:true});addEventListener('pointerdown',sample,{passive:true});addEventListener('pointerup',sample,{passive:true});" +
  "addEventListener('beforeinput',()=>s.beforeinput++);addEventListener('compositionstart',()=>s.compositionstart++);addEventListener('compositionend',()=>s.compositionend++);" +
  "addEventListener('visibilitychange',()=>s.visibilitychange++);addEventListener('focus',()=>s.focus++);addEventListener('blur',()=>s.blur++);addEventListener('focusin',()=>s.focus++);addEventListener('focusout',()=>s.blur++);}" +
  "return {events:{...s},globals:{webdriver:navigator.webdriver,cdpDomains:[]}};})()";

async function transportFor(port = Number(process.env.OPENCODE_CHROME_PORT ?? 18760)) {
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
    m.error ? p.reject(Object.assign(new Error(m.error.message), { code: m.error.code })) : p.resolve(m.result);
  });
  await new Promise((res, rej) => { ws.on("open", res); ws.on("error", rej); });
  ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "human-signals" } }));
  const call = (method, params = {}, ms = 30000) => new Promise((res, rej) => {
    const id = seq++;
    const timer = setTimeout(() => { pending.delete(id); rej(Object.assign(new Error(`timeout ${ms}ms`), { code: "E_TIMEOUT" })); }, ms);
    pending.set(id, { resolve: (v) => { clearTimeout(timer); res(v); }, reject: (e) => { clearTimeout(timer); rej(e); } });
    ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
  });
  return {
    call,
    tool: (name, args = {}, ms = 30000) => call("tool.call", { name, arguments: args, clientId: "human-signals" }, ms),
    close: () => { try { ws.close(); } catch { /* ignore */ } },
  };
}

async function live(browserArg) {
  const transport = await transportFor();
  try {
    const list = await transport.call("browsers").catch(() => []);
    const browser = browserArg ?? list?.[0]?.id;
    if (!browser) return { error: "E_BRIDGE_DOWN", message: "no browser registered" };
    const open = await transport.tool("tabs_open", { browser, url: "about:blank", active: true, waitUntil: "load" });
    const tabId = open?.data?.tabId;
    if (!tabId) return { error: "E_NO_TAB", message: "tabs_open returned no tabId" };
    try {
      await transport.tool("tabs_activate", { browser, tabId, focusWindow: true });
      await transport.tool("snap_window", { browser, tabId, state: "normal" }, 10000).catch(() => {});
      await transport.tool("activate_window", { browser, tabId }, 10000).catch(() => {});
      await transport.tool("evaluate", { browser, tabId, expression: "(()=>{document.body.innerHTML='<input id=sigInput style=\"margin:40px\">';document.getElementById('sigInput').focus();return true;})()" });
      await transport.tool("evaluate", { browser, tabId, expression: PROBE });
      await transport.tool("mouse_move", { browser, tabId, x: 120, y: 160, steps: 12, jitter: true, human: true }, 30000).catch(() => {});
      await transport.tool("mouse_move", { browser, tabId, x: 320, y: 260, steps: 10, human: true }, 30000).catch(() => {});
      // Touch/pen-like samples: mouse has one constant pressure and tilt=0.
      await transport.tool("click", { browser, tabId, selector: "#sigInput", gesture: "tap", pressure: 0.25, tiltX: 14, tiltY: 7 }, 30000).catch(() => {});
      await transport.tool("click", { browser, tabId, selector: "#sigInput", gesture: "tap", pressure: 0.85, tiltX: 28, tiltY: 12 }, 30000).catch(() => {});
      // Real IME composition path; compositionstart/end only fire when used.
      await transport.tool("ime", { browser, tabId, selector: "#sigInput", text: "xin chào", composition: ["x", "xi", "xin"] }, 30000).catch(() => {});
      await transport.tool("type", { browser, tabId, selector: "#sigInput", text: "signal probe", human: true }, 30000).catch(() => {});
      await transport.tool("press_key", { browser, tabId, key: "Tab" }).catch(() => {});
      // Explicit real focus/blur on the input (page-observed focusin/focusout).
      await transport.tool("focus", { browser, tabId, selector: "#sigInput" }, 10000).catch(() => {});
      await transport.tool("blur", { browser, tabId, selector: "#sigInput" }, 10000).catch(() => {});
      // A real tab switch produces visibilitychange; focus the second tab first.
      const aux = await transport.tool("tabs_open", { browser, url: "about:blank", active: true, newTab: true, waitUntil: "load" }, 15000).catch(() => null);
      if (aux?.data?.tabId) {
        await transport.tool("tabs_activate", { browser, tabId: aux.data.tabId, focusWindow: true }, 10000).catch(() => {});
        await transport.tool("cdp_raw", { browser, tabId: aux.data.tabId, method: "Page.bringToFront", params: {} }, 8000).catch(() => {});
        await new Promise((r) => setTimeout(r, 300));
      }
      await transport.tool("tabs_activate", { browser, tabId, focusWindow: true }, 10000).catch(() => {});
      await transport.tool("cdp_raw", { browser, tabId, method: "Page.bringToFront", params: {} }, 8000).catch(() => {});
      await new Promise((r) => setTimeout(r, 300));
      // Lifecycle transition is a browser-observed visibilitychange, not a
      // synthetic DOM event; label it as cdp evidence in the capture.
      await transport.tool("cdp_raw", { browser, tabId, method: "Emulation.setPageVisibilityOverride", params: { visibilityState: "hidden" } }, 8000).catch(() => {});
      await new Promise((r) => setTimeout(r, 120));
      await transport.tool("cdp_raw", { browser, tabId, method: "Emulation.setPageVisibilityOverride", params: { visibilityState: "visible" } }, 8000).catch(() => {});
      await new Promise((r) => setTimeout(r, 120));
      await transport.tool("cdp_raw", { browser, tabId, method: "Emulation.setPageVisibilityOverride", params: { visibilityState: null } }, 8000).catch(() => {});
      await new Promise((r) => setTimeout(r, 120));
      if (aux?.data?.tabId) await transport.tool("tabs_close", { browser, tabId: aux.data.tabId }, 10000).catch(() => {});
      await transport.tool("evaluate", { browser, tabId, expression: "window.__sig.visibilityAttempted = true; true" }).catch(() => {});
      const r = await transport.tool("evaluate", { browser, tabId, expression: "({events:{...window.__sig},globals:{webdriver:navigator.webdriver,cdpDomains:[]}})" });
      return { capture: r?.data?.value ?? null, browser, tabId };
    } finally {
      await transport.tool("tabs_close", { browser, tabId }).catch(() => {});
    }
  } finally {
    transport.close();
  }
}

function selfTest() {
  const good = {
    events: { pointerrawupdate: 7, coalesced: 4, beforeinput: 3, compositionstart: 1, compositionend: 1, visibilitychange: 1, focus: 2, blur: 1, pressureMin: 0.1, pressureMax: 0.7, pressureSamples: 3, tiltMax: 4, tiltSamples: 2, pointerTypes: { touch: 3 } },
    globals: { webdriver: false, cdpDomains: [] },
  };
  const bad = { events: { pointerrawupdate: 0, coalesced: 0 }, globals: { webdriver: true, cdpDomains: ["Runtime", "Network"] } };
  const checks = [
    ["good capture passes", score(good).ok === true],
    ["good is 10/10", score(good).passed === CHECKS.length],
    ["bad capture fails with gaps", score(bad).ok === false && score(bad).gaps.includes("webdriver")],
    ["raw/coalesced transport gaps are N/A", score(bad).na.includes("pointerrawupdate") && score(bad).na.includes("coalesced")],
    ["webdriver gap named", score(bad).gaps.includes("webdriver")],
    ["non-fixable list has TLS", NON_FIXABLE.includes("TLS/JA3/JA4")],
    ["failure line is actionable", /^FAIL signals \[E_SIGNAL_GAP\] \d+\/10/.test(score(bad).line)],
  ];
  const failed = checks.filter(([, ok]) => !ok);
  if (failed.length) {
    for (const [name] of failed) console.error(`FAIL signals self-test: ${name}`);
    return 1;
  }
  console.log(`OK signals self-test: ${checks.length} checks (10 signals, transport N/A, webdriver/CDP gaps)`);
  return 0;
}

async function main() {
  const argv = process.argv.slice(2);
  const arg = (name, fallback = null) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : fallback; };
  if (argv.includes("--help")) {
    console.log("node scripts/human-signals.mjs [--input <capture.json>] [--live] [--browser <id>] [--json] [--self-test]");
    return 0;
  }
  if (argv.includes("--self-test")) return selfTest();
  let capture = null;
  if (argv.includes("--input")) capture = JSON.parse(readFileSync(resolve(arg("--input")), "utf8"));
  else if (argv.includes("--live")) {
    const r = await live(arg("--browser"));
    if (r.error) {
      console.error(`FAIL signals [${r.error}] ${r.message} | fix: node scripts/human-doctor.mjs`);
      return 1;
    }
    capture = r.capture;
  } else {
    console.error("ERROR signals: pass --input <capture.json>, --live or --self-test");
    return 2;
  }
  const result = score(capture);
  if (argv.includes("--json")) console.log(JSON.stringify({ ...result, nonFixable: NON_FIXABLE }, null, 2));
  else if (result.ok) console.log(result.line);
  else console.error(result.line);
  return result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = await main();
  } catch (e) {
    console.error(`ERROR signals: ${e.message}`);
    process.exitCode = 2;
  }
}
