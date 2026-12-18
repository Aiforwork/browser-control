// test/live/m02-m03.mjs - live evidence for M02 perception + M03 human/stealth.
//
// This exercises the shipped runtime paths on a real Chrome tab:
// - snapshot + refs + stale-ref refusal
// - actionability on a hidden target
// - cross-origin iframe / OOPIF frame ref + click
// - Set-of-Mark annotation
// - human mouse click + human typing
// - stealth v2 navigator.webdriver masking
// - TOTP generation/fill
//
// It does not claim to solve a live CAPTCHA; that requires a sandbox challenge.
// The deterministic CAPTCHA/Turnstile logic is covered by the unit/self-test.

import { createServer } from "node:http";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { resolveMcpRuntime } from "../../scripts/mcp-dir.mjs";
import { isSupportedExtensionStatus, compareExtensionStatus } from "./version.mjs";

const APP_PORT = 5196;
const INNER_PORT = 5197;
const APP_URL = `http://127.0.0.1:${APP_PORT}/`;
const INNER_URL = `http://localhost:${INNER_PORT}/frame`;

const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>M02 M03 live</title>
<style>
  body { margin: 0; font: 16px sans-serif; padding: 24px; }
  #ok { width: 120px; height: 40px; }
  #hidden { display: none; }
  #coverWrap { position: relative; width: 160px; height: 44px; margin: 8px 0; }
  #covered { position: absolute; inset: 0; width: 160px; height: 44px; }
  #cover { position: absolute; inset: 0; z-index: 2; background: rgba(255,255,255,.96); color: #333; font: 12px sans-serif; display: grid; place-items: center; }
  #name, #otp { display: block; margin: 8px 0; padding: 6px; width: 220px; }
  iframe { width: 360px; height: 110px; border: 1px solid #888; margin-top: 12px; }
</style></head>
<body>
  <h1>M02 / M03 live</h1>
  <button id="ok" onclick="document.getElementById('out').textContent='clicked'">OK</button>
  <div id="out">idle</div>
  <button id="hidden">Hidden target</button>
  <div id="coverWrap"><button id="covered" onclick="document.getElementById('out').textContent='covered-clicked'">Covered target</button><div id="cover">overlay blocks all 5 points</div></div>
  <input id="name" aria-label="Name">
  <input id="otp" aria-label="One time code" maxlength="6">
  <iframe id="cross" src="${INNER_URL}" title="cross origin frame"></iframe>
</body></html>`;

const inner = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Inner</title></head>
<body><button id="innerGo" onclick="document.getElementById('innerOut').textContent='inner-clicked'">InnerGo</button>
<div id="innerOut">inner-idle</div></body></html>`;

const servers = [];
function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve());
  });
}
servers.push(createServer((_req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(page);
}));
servers.push(createServer((_req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(inner);
}));
await listen(servers[0], APP_PORT);
await listen(servers[1], INNER_PORT);

const MCP_DIR = resolveMcpRuntime();
const { default: WebSocket } = await import(pathToFileURL(join(MCP_DIR, "node_modules", "ws", "index.js")).href);
const ws = new WebSocket("ws://127.0.0.1:18760");
let seq = 1;
const pending = new Map();
ws.on("message", (raw) => {
  const m = JSON.parse(raw.toString());
  if (m.id !== undefined && !m.method) {
    const p = pending.get(m.id);
    if (p) {
      pending.delete(m.id);
      m.error ? p.reject(Object.assign(new Error(m.error.message), { code: m.error.code })) : p.resolve(m.result);
    }
  }
});
await new Promise((resolve, reject) => {
  ws.on("open", resolve);
  ws.on("error", reject);
});
ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "m02-m03-live" } }));

const call = (method, params = {}, ms = 60000) =>
  new Promise((resolve, reject) => {
    const id = seq++;
    const t = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`timeout ${ms}ms`));
    }, ms);
    pending.set(id, {
      resolve: (v) => { clearTimeout(t); resolve(v); },
      reject: (e) => { clearTimeout(t); reject(e); },
    });
    ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
  });
const tool = (name, args = {}, ms = 60000) => call("tool.call", { name, arguments: args, clientId: "m02-m03-live" }, ms);

const rows = [];
const step = async (name, fn) => {
  const t = Date.now();
  try {
    const detail = await fn();
    rows.push({ name, ok: true });
    console.log(`PASS ${name} (${Date.now() - t}ms) ${JSON.stringify(detail).slice(0, 220)}`);
  } catch (e) {
    rows.push({ name, ok: false, error: e.message });
    console.log(`FAIL ${name}: ${e.message}`);
  }
};

let tabId = null;
let browser = null;
try {
  const browsers = await call("browsers");
  const candidates = [];
  for (const b of browsers) {
    if (process.env.OPENCODE_CHROME_BROWSER && b.id !== process.env.OPENCODE_CHROME_BROWSER) continue;
    const s = await tool("status", { browser: b.id }, 4000).catch(() => null);
    if (s && isSupportedExtensionStatus(String(s.text))) {
      const tabs = Number(/Tabs:\s*(\d+)/.exec(String(s.text))?.[1] ?? 0);
      candidates.push({ id: b.id, text: String(s.text), tabs });
    }
  }
  candidates.sort((a, b) => compareExtensionStatus(a.text, b.text) || b.tabs - a.tabs);
  browser = candidates[0]?.id ?? null;
  if (!browser) throw new Error("No browser with extension v2.13+; reload the extension first");

  await step("open local M02/M03 page", async () => {
    const r = await tool("tabs_open", { url: APP_URL, active: false, browser, waitUntil: "load", timeoutMs: 20000 });
    tabId = r.data.tabId;
    return { tabId };
  });

  let snap;
  await step("snapshot with boxes + frames", async () => {
    snap = await tool("snapshot", { tabId, browser, maxNodes: 300, frames: true, includeBoxes: true });
    if (!/button "OK" \[ref=e\d+\]/.test(snap.text)) throw new Error("OK ref missing from snapshot");
    if (!snap.data.frames?.length) throw new Error("cross-origin frame not discovered");
    return { generation: snap.data.generation, frames: snap.data.frames.map((f) => f.alias) };
  });

  await step("Set-of-Mark annotation", async () => {
    const r = await tool("screenshot", { tabId, browser, annotate: true, format: "jpeg", quality: 50 });
    if (!(r.data.annotatedCount > 0)) throw new Error(`annotatedCount=${r.data.annotatedCount}`);
    return { annotatedCount: r.data.annotatedCount };
  });

  await step("stale ref is refused after navigation", async () => {
    const ref = /button "OK" \[ref=(e\d+)\]/.exec(snap.text)?.[1];
    if (!ref) throw new Error("no old ref");
    await tool("navigate", { tabId, browser, url: `${APP_URL}?v=2`, waitUntil: "load" });
    try {
      await tool("click", { tabId, browser, ref });
      throw new Error("old ref unexpectedly clicked");
    } catch (e) {
      if (!/E_STALE_REF|E_REF_NOT_FOUND|E_NEED_SNAPSHOT/.test(e.message)) throw e;
      return { ref, refused: e.code ?? e.message.slice(0, 80) };
    }
  });

  await step("5-point occlusion refuses a fully covered target", async () => {
    try {
      const r = await tool("click", { tabId, browser, selector: "#covered" }, 5000);
      if (r.data && r.data.clicked !== false) throw new Error("covered target unexpectedly clicked");
      return { refused: true };
    } catch (e) {
      if (/unexpectedly clicked/.test(e.message)) throw e;
      if (!/E_NOT_INTERACTIVE/.test(e.message)) throw e;
      if (!/occluded/.test(e.message)) throw e;
      return { refused: e.code ?? e.message.slice(0, 100), reason: "occluded" };
    }
  });

  await step("hidden target is not actionable", async () => {
    try {
      const r = await tool("click", {
        tabId, browser, selector: "#hidden", waitActionable: true,
        actionabilityPolicy: "fast", actionableTimeoutMs: 500, actionableStableMs: 60,
      }, 5000);
      if (r.data && r.data.clicked !== false) throw new Error("hidden target unexpectedly clicked");
      return { refused: true };
    } catch (e) {
      if (/unexpectedly clicked/.test(e.message)) throw e;
      return { refused: e.code ?? e.message.slice(0, 80) };
    }
  });

  await step("OOPIF frame ref click", async () => {
    await new Promise((r) => setTimeout(r, 300));
    const found = await tool("find", { tabId, browser, text: "InnerGo", role: "button", frames: true });
    const match = found.data.matches?.find((m) => m.name === "InnerGo") ?? found.data.matches?.[0];
    if (!match?.ref || !match?.frame) {
      throw new Error(`inner match missing: ${JSON.stringify(found.data.matches ?? [])}`);
    }
    await tool("click", { tabId, browser, ref: match.ref, frame: match.frame });
    const out = await tool("evaluate", {
      tabId, browser, frame: match.frame,
      expression: "document.getElementById('innerOut')?.textContent ?? ''",
    });
    if (out.data.value !== "inner-clicked") throw new Error(`innerOut=${JSON.stringify(out.data.value)}`);
    return { frame: match.frame, innerRef: match.ref, innerOut: out.data.value };
  });

  await step("human click", async () => {
    const s = await tool("snapshot", { tabId, browser, maxNodes: 200, frames: false });
    const ref = /button "OK" \[ref=(e\d+)\]/.exec(s.text)?.[1];
    if (!ref) throw new Error("OK ref missing");
    const r = await tool("click", { tabId, browser, ref, human: true });
    const out = await tool("evaluate", { tabId, browser, expression: "document.getElementById('out')?.textContent ?? ''" });
    if (out.data.value !== "clicked") throw new Error(`out=${JSON.stringify(out.data.value)}`);
    if (r.data?.human?.windMouse !== true) throw new Error(`WindMouse not active: ${JSON.stringify(r.data?.human)}`);
    return { ref, points: r.data.human.points, windMouse: r.data.human.windMouse, out: out.data.value };
  });

  await step("human typing", async () => {
    const r = await tool("type", { tabId, browser, selector: "#name", text: "M03 live", human: true });
    const out = await tool("evaluate", { tabId, browser, expression: "document.getElementById('name')?.value ?? ''" });
    if (out.data.value !== "M03 live") throw new Error(`name=${JSON.stringify(out.data.value)}`);
    if (r.data?.via !== "human_keys") throw new Error(`typing via=${r.data?.via}`);
    if (!(r.data?.human?.keys > 0)) throw new Error(`typing schedule missing: ${JSON.stringify(r.data?.human)}`);
    if (r.data.human.profile !== "realistic" || r.data.human.rollover !== true) {
      throw new Error(`typing v2 not active: ${JSON.stringify(r.data.human)}`);
    }
    return { typed: out.data.value, human: r.data.human };
  });

  await step("snapshot diff exposes Merkle region summary", async () => {
    await tool("snapshot", { tabId, browser, maxNodes: 200, frames: false, force: true });
    await tool("evaluate", { tabId, browser, expression: "document.getElementById('ok').textContent='OK changed'" });
    const s = await tool("snapshot", { tabId, browser, maxNodes: 200, frames: false, diff: true, force: true });
    if (s.data.mode !== "diff") throw new Error(`snapshot mode=${s.data.mode}`);
    if (!s.data.merkle) throw new Error("snapshot data.merkle missing");
    if (!/Merkle:/.test(s.text)) throw new Error("Merkle summary line missing from snapshot text");
    if (!(s.data.merkle.stats.changed > 0)) throw new Error(`Merkle did not see the AX change: ${JSON.stringify(s.data.merkle.stats)}`);
    return { mode: s.data.mode, merkleMode: s.data.merkle.mode, stats: s.data.merkle.stats };
  });

  await step("stealth v2 masks webdriver", async () => {
    const on = await tool("emulate", { tabId, browser, action: "stealth" });
    const wd = await tool("evaluate", { tabId, browser, expression: "navigator.webdriver" });
    await tool("emulate", { tabId, browser, action: "stealth_reset" }).catch(() => {});
    if (wd.data.value !== false) throw new Error(`navigator.webdriver=${JSON.stringify(wd.data.value)}`);
    return { enabled: on.data?.enabled ?? true, webdriver: wd.data.value };
  });

  await step("TOTP generation and fill", async () => {
    const gen = await tool("emulate", { tabId, browser, action: "totp", secret: "JBSWY3DPEHPK3PXP" });
    if (!/^\d{6}$/.test(String(gen.data?.code ?? ""))) throw new Error(`code=${gen.data?.code}`);
    await tool("type", { tabId, browser, selector: "#otp", totpSecret: "JBSWY3DPEHPK3PXP", otp: true });
    const out = await tool("evaluate", { tabId, browser, expression: "document.getElementById('otp')?.value ?? ''" });
    if (!/^\d{6}$/.test(String(out.data.value ?? ""))) throw new Error(`filled=${JSON.stringify(out.data.value)}`);
    return { generated: gen.data.code, filled: out.data.value };
  });
} finally {
  if (tabId) await tool("tabs_close", { tabId, browser }).catch(() => {});
  for (const s of servers) s.close();
  ws.close();
}

const failed = rows.filter((r) => !r.ok);
console.log(`\n${rows.length - failed.length}/${rows.length} M02/M03 live steps passed, ${failed.length} failed`);
if (failed.length) {
  for (const f of failed) console.error(`- ${f.name}: ${f.error}`);
  process.exitCode = 1;
}
