#!/usr/bin/env node
// scripts/browser-smoke.mjs — prove the real Chrome control path works.
//
// Opens a scratch tab through the OpenCode Browser Control bridge, writes and
// reads the DOM over CDP, then closes the tab. No third-party page, no captcha,
// no secret. This is the "drive Chrome like a person would" check that runs
// before a live eval so a bridge/extension problem is not blamed on the solver.
//
// Usage:
//   node scripts/browser-smoke.mjs
//   node scripts/browser-smoke.mjs --browser oc10f7a8bbd2b8 --json
//   node scripts/browser-smoke.mjs --self-test
//
// Exit: 0 = every step passed; 1 = failed; 2 = internal error.

import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { resolveMcpRuntime } from "./mcp-dir.mjs";

const WS_URL = process.env.OPENCODE_CHROME_WS || "ws://127.0.0.1:18760";
const CLIENT = "captcha-browser-smoke";
const OPEN_CANDIDATES = [
  "about:blank",
  "data:text/html,<title>captcha-smoke</title><h1 id=s>ok</h1>",
];

export function parseStatusTabs(text) {
  const m = /Tabs:\s*(\d+)/.exec(String(text ?? ""));
  return m ? Number(m[1]) : null;
}

export function statusUsable(text) {
  const body = String(text ?? "");
  return body.length > 0 && !/error|not connected|unknown browser/i.test(body);
}

export async function connectBridge() {
  const { default: WebSocket } = await import(pathToFileURL(join(resolveMcpRuntime(), "node_modules", "ws", "index.js")).href);
  const ws = new WebSocket(WS_URL);
  let seq = 1;
  const pending = new Map();
  ws.on("message", (raw) => {
    const m = JSON.parse(raw.toString());
    const p = m.id !== undefined && !m.method ? pending.get(m.id) : null;
    if (!p) return;
    pending.delete(m.id);
    m.error ? p.reject(Object.assign(new Error(m.error.message), { code: m.error.code })) : p.resolve(m.result);
  });
  await new Promise((resolve, reject) => {
    ws.on("open", resolve);
    ws.on("error", reject);
  });
  ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: CLIENT } }));
  const call = (method, params = {}, ms = 30000) =>
    new Promise((resolve, reject) => {
      const id = seq++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(Object.assign(new Error(`timeout ${ms}ms: ${method}`), { code: "E_TIMEOUT" }));
      }, ms);
      pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    });
  return { ws, call, tool: (name, args = {}, ms = 30000) => call("tool.call", { name, arguments: args, clientId: CLIENT }, ms) };
}

function pickBrowser(browsers, pinned) {
  const list = Array.isArray(browsers) ? browsers : [];
  if (pinned) return list.find((b) => b.id === pinned) ?? null;
  return list[0] ?? null;
}

export async function runSmoke({ pinned = process.env.OPENCODE_CHROME_BROWSER || null, tool, call } = {}) {
  const steps = [];
  let tabId = null;
  const step = async (name, fn) => {
    const started = Date.now();
    try {
      const value = await fn();
      steps.push({ name, ok: true, ms: Date.now() - started, value: value === undefined ? null : value });
      return value;
    } catch (e) {
      steps.push({ name, ok: false, ms: Date.now() - started, error: `${e.code ? `${e.code}: ` : ""}${String(e.message).slice(0, 200)}` });
      throw e;
    }
  };
  try {
    const browsers = await step("browsers", () => call("browsers"));
    const browser = pickBrowser(browsers, pinned);
    if (!browser) throw Object.assign(new Error(pinned ? `pinned browser ${pinned} not connected` : "no browser connected"), { code: "E_NO_BROWSER" });
    await step("status", async () => {
      const s = await tool("status", { browser: browser.id }, 10000);
      const text = String(s?.text ?? "");
      if (!statusUsable(text)) throw Object.assign(new Error(`unusable status: ${text.slice(0, 120)}`), { code: "E_BAD_STATUS" });
      return { tabs: parseStatusTabs(text) };
    });
    let opened = null;
    for (const url of OPEN_CANDIDATES) {
      try {
        opened = await step(`tabs_open ${url.slice(0, 24)}`, () => tool("tabs_open", { url, active: false, newTab: true, browser: browser.id, waitUntil: "load", timeoutMs: 15000 }, 30000));
        break;
      } catch {
        // Try the next candidate; the last failure is reported below.
      }
    }
    if (!opened) throw Object.assign(new Error("no scratch URL accepted (about:blank, data:)"), { code: "E_SMOKE_OPEN" });
    tabId = opened.data?.tabId ?? null;
    if (!tabId) throw Object.assign(new Error("tabs_open returned no tabId"), { code: "E_NO_TAB" });
    await step("evaluate write", async () => {
      const r = await tool("evaluate", {
        tabId,
        browser: browser.id,
        // about:blank has no <body>; fall back to documentElement so the same
        // expression works on both scratch candidates.
        expression: `(() => { const body = document.body || document.documentElement; document.title = "captcha-smoke"; body.replaceChildren(); const h = document.createElement("h1"); h.id = "s"; h.textContent = "ok"; body.appendChild(h); return "written"; })()`,
      });
      const value = r?.data?.value ?? r?.data?.result ?? r?.result ?? null;
      if (value !== "written") throw Object.assign(new Error(`write returned ${JSON.stringify(value)}`), { code: "E_SMOKE_WRITE" });
      return value;
    });
    const read = await step("evaluate assert", async () => {
      const r = await tool("evaluate", { tabId, browser: browser.id, expression: "document.querySelector('#s')?.textContent ?? null" });
      const value = r?.data?.value ?? r?.data?.result ?? r?.result ?? null;
      if (value !== "ok") throw Object.assign(new Error(`expected ok, got ${JSON.stringify(value)}`), { code: "E_ASSERT" });
      return value;
    });
    await step("tabs_close", async () => {
      await tool("tabs_close", { tabId, browser: browser.id }, 15000);
      tabId = null;
      return true;
    });
    return { ok: true, browser: browser.id, read, steps };
  } catch (e) {
    return { ok: false, browser: pinned, error: `${e.code ? `${e.code}: ` : ""}${e.message}`, steps };
  } finally {
    if (tabId) await tool("tabs_close", { tabId, browser: pinned }, 10000).catch(() => {});
  }
}

function selfTest() {
  const checks = [];
  const check = (name, fn) => {
    try {
      fn();
      checks.push(name);
    } catch (e) {
      console.error(`FAIL smoke self-test: ${name}: ${e.message}`);
      process.exitCode = 1;
    }
  };
  const ok = (cond, msg) => {
    if (!cond) throw new Error(msg);
  };
  check("status tab count parses", () => ok(parseStatusTabs("Browser: oc1\nTabs: 7") === 7, "tabs lost"));
  check("error status is unusable", () => ok(!statusUsable("Error: not connected"), "error status accepted"));
  check("pinned browser wins", () => ok(pickBrowser([{ id: "a" }, { id: "b" }], "b")?.id === "b", "pin lost"));
  check("missing pinned browser returns null", () => ok(pickBrowser([{ id: "a" }], "z") === null, "missing pin accepted"));
  check("scratch candidates stay local", () => ok(OPEN_CANDIDATES.every((u) => /^(about:|data:)/.test(u)), "external URL in smoke"));
  if (process.exitCode) return;
  console.log(`OK smoke self-test: ${checks.length} checks (tabs, status, pin, local scratch)`);
}

async function main() {
  const argv = process.argv.slice(2);
  const args = { browser: process.env.OPENCODE_CHROME_BROWSER || null, selfTest: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--browser") args.browser = argv[++i];
    else if (a === "--self-test") args.selfTest = true;
    else if (a === "--help" || a === "-h") {
      console.log("node scripts/browser-smoke.mjs [--browser <id>] [--self-test]");
      return 0;
    } else throw new Error(`unknown argument: ${a}`);
  }
  if (args.selfTest) {
    selfTest();
    return process.exitCode ? 1 : 0;
  }
  const bridge = await connectBridge();
  try {
    const result = await runSmoke({ pinned: args.browser, tool: bridge.tool, call: bridge.call });
    console.log(JSON.stringify(result, null, 2));
    return result.ok ? 0 : 1;
  } finally {
    bridge.ws.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => { process.exitCode = code; }).catch((e) => {
    console.error(JSON.stringify({ ok: false, error: `${e.code ? `${e.code}: ` : ""}${e.message}` }));
    process.exitCode = 1;
  });
}
