// test/live/codex-parity.mjs — Live Chrome verification for T72 (OpenAI Codex @Chrome parity)
//
// Chay: node test/live/codex-parity.mjs
// Yeu cau: Chrome dang chay extension (>= v2.17) + bridge ws://127.0.0.1:18760.

import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createServer } from "node:http";
import { resolveMcpRuntime } from "../../scripts/mcp-dir.mjs";
import { isSupportedExtensionStatus, compareExtensionStatus } from "./version.mjs";

const HTML = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Codex Parity Fixture</title>
<link rel="stylesheet" href="/style.css">
</head>
<body>
  <button id="hold-btn" data-testid="cta-hold" aria-label="Hold Action">Hold Me</button>
  <input id="hold-input" type="text" aria-label="Key Hold Input" value="" />
  <input id="sel-input" type="text" aria-label="Selection Input" value="hello world" />
  <img id="hero-img" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" alt="Tiny Pixel" />
  <svg id="inline-icon" viewBox="0 0 16 16" width="16" height="16"><circle cx="8" cy="8" r="6" /></svg>
  <div id="bot-slot"></div>
  <script src="/app.js"></script>
</body></html>`;

const CSS = `
  * { box-sizing: border-box; }
  body { margin: 0; font: 14px sans-serif; padding: 20px; }
  #hold-btn {
    position: fixed;
    left: 20px;
    top: 20px;
    width: 140px;
    height: 44px;
  }
  #hold-input {
    position: fixed;
    left: 180px;
    top: 20px;
    width: 160px;
    height: 36px;
  }
  #sel-input {
    position: fixed;
    left: 20px;
    top: 80px;
    width: 240px;
    height: 36px;
  }
`;

const JS = `
  window.__mouseDownAt = 0;
  window.__mouseHoldDelta = 0;
  window.__keyDownAt = 0;
  window.__keyHoldDelta = 0;
  const btn = document.getElementById('hold-btn');
  btn.addEventListener('mousedown', () => { window.__mouseDownAt = performance.now(); });
  btn.addEventListener('mouseup', () => {
    if (window.__mouseDownAt > 0) window.__mouseHoldDelta = Math.round(performance.now() - window.__mouseDownAt);
  });
  const inp = document.getElementById('hold-input');
  inp.addEventListener('keydown', () => { if (!window.__keyDownAt) window.__keyDownAt = performance.now(); });
  inp.addEventListener('keyup', () => {
    if (window.__keyDownAt > 0) window.__keyHoldDelta = Math.round(performance.now() - window.__keyDownAt);
  });
`;

const server = createServer((req, res) => {
  const u = req.url || "/";
  if (u === "/style.css") {
    res.writeHead(200, { "content-type": "text/css; charset=utf-8", "cache-control": "no-store", connection: "close" });
    res.end(CSS);
    return;
  }
  if (u === "/app.js") {
    res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store", connection: "close" });
    res.end(JS);
    return;
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", connection: "close" });
  res.end(HTML);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const APP_PORT = server.address().port;
const APP_URL = `http://127.0.0.1:${APP_PORT}/`;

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
      if (m.error) {
        const err = new Error(m.error.message || "RPC error");
        err.code = m.error.data?.code ?? null;
        err.hint = m.error.data?.hint ?? null;
        p.reject(err);
      } else {
        p.resolve(m.result);
      }
    }
  }
});
await new Promise((r) => {
  ws.on("open", r);
  ws.on("error", (e) => {
    console.error("bridge error", e.message);
    process.exit(1);
  });
});
ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "codex-parity-live" } }));

const call = (method, params = {}, ms = 60000) =>
  new Promise((resolve, reject) => {
    const id = seq++;
    const t = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`timeout ${ms}ms`));
    }, ms);
    pending.set(id, {
      resolve: (v) => {
        clearTimeout(t);
        resolve(v);
      },
      reject: (e) => {
        clearTimeout(t);
        reject(e);
      },
    });
    ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
  });
const tool = (name, args = {}, ms = 60000) => call("tool.call", { name, arguments: args, clientId: "codex-parity-live" }, ms);

const rows = [];
const step = async (name, fn) => {
  const t = Date.now();
  try {
    const detail = await fn();
    rows.push({ name, ok: true, ms: Date.now() - t, detail });
    console.log(`PASS ${name} (${Date.now() - t}ms) ${JSON.stringify(detail).slice(0, 220)}`);
  } catch (e) {
    rows.push({ name, ok: false, ms: Date.now() - t, error: e.message });
    console.log(`FAIL ${name}: ${e.message}`);
  }
};

const browsers = await call("browsers");
let browser = null;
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
if (!browser) {
  console.error("Khong thay browser chay extension v2.17+. Reload extension truoc.");
  server.close();
  process.exit(1);
}
const status = await tool("status", { browser });
console.log("browser", browser, "|", String(status.text).split("\n")[0]);

let tabA = null;
let tabB = null;

try {
  await step("tabs_lease_claim_mark_cleanup", async () => {
    const rA = await tool("tabs_open", { url: APP_URL, active: true, browser, waitUntil: "load", timeoutMs: 20000 });
    tabA = rA.data.tabId;
    const rB = await tool("tabs_open", { url: `${APP_URL}?scratch=1`, active: false, browser, waitUntil: "load", timeoutMs: 20000 });
    tabB = rB.data.tabId;

    let mismatchCode = null;
    try {
      await tool("tabs_lease", {
        action: "claim",
        tabId: tabA,
        expectedUrl: "https://wrong.invalid",
        browser,
      });
    } catch (e) {
      mismatchCode = e.code || (/E_[A-Z_]+/.exec(e.message)?.[0] ?? null);
    }
    if (mismatchCode !== "E_BAD_ARGS") {
      throw new Error(`expected E_BAD_ARGS on expectedUrl mismatch, got: ${mismatchCode}`);
    }

    const claimed = await tool("tabs_lease", {
      action: "claim",
      tabId: tabA,
      expectedUrl: "127.0.0.1",
      expectedTitle: "Codex Parity Fixture",
      mark: "deliverable",
      browser,
    });
    if (claimed?.data?.mark !== "deliverable") {
      throw new Error(`expected mark=deliverable on claimed tab, got: ${JSON.stringify(claimed?.data)}`);
    }

    const markedB = await tool("tabs_lease", {
      action: "mark",
      tabId: tabB,
      mark: "ephemeral",
      browser,
    });
    if (markedB?.data?.mark !== "ephemeral") {
      throw new Error(`expected mark=ephemeral on scratch tab, got: ${JSON.stringify(markedB?.data)}`);
    }

    const cleaned = await tool("tabs_lease", {
      action: "cleanup",
      browser,
    });
    const closed = cleaned?.data?.closed ?? [];
    const kept = cleaned?.data?.kept ?? [];
    if (!closed.includes(tabB) || !kept.includes(tabA)) {
      throw new Error(`expected cleanup to close tabB (${tabB}) and keep tabA (${tabA}), got: ${JSON.stringify(cleaned?.data)}`);
    }
    tabB = null;
    return { tabA, mismatchCode, closed, kept };
  });

  await step("held_click_and_held_key", async () => {
    await tool("snapshot", { tabId: tabA, browser, mode: "interactive" });
    const clickRes = await tool("click", {
      tabId: tabA,
      browser,
      selector: "#hold-btn",
      holdMs: 120,
    });
    if ((clickRes?.data?.heldMs ?? 0) < 100) {
      throw new Error(`expected click heldMs >= 100, got: ${JSON.stringify(clickRes?.data)}`);
    }

    await tool("click", { tabId: tabA, browser, selector: "#hold-input" });
    const keyRes = await tool("press_key", {
      tabId: tabA,
      browser,
      key: "a",
      holdMs: 100,
    });
    if ((keyRes?.data?.heldMs ?? 0) < 90) {
      throw new Error(`expected press_key heldMs >= 90, got: ${JSON.stringify(keyRes?.data)}`);
    }

    const deltas = (
      await tool("evaluate", {
        tabId: tabA,
        browser,
        expression: "({ mouseHoldDelta: window.__mouseHoldDelta, keyHoldDelta: window.__keyHoldDelta })",
      })
    )?.data?.value;
    if ((deltas?.mouseHoldDelta ?? 0) < 80 || (deltas?.keyHoldDelta ?? 0) < 70) {
      throw new Error(`expected DOM measured hold deltas >= 80/70ms, got: ${JSON.stringify(deltas)}`);
    }
    return { clickHeldMs: clickRes.data.heldMs, keyHeldMs: keyRes.data.heldMs, domDeltas: deltas };
  });

  await step("select_text_substring_in_input", async () => {
    const selRes = await tool("type", {
      tabId: tabA,
      browser,
      selector: "#sel-input",
      selectText: { text: "world", selectionType: "select" },
    });
    if (selRes?.data?.selected !== true || selRes?.data?.start !== 6 || selRes?.data?.end !== 11) {
      throw new Error(`expected selectText start=6 end=11, got: ${JSON.stringify(selRes?.data)}`);
    }
    const domSel = (
      await tool("evaluate", {
        tabId: tabA,
        browser,
        expression: "(() => { const el = document.getElementById('sel-input'); return { start: el.selectionStart, end: el.selectionEnd }; })()",
      })
    )?.data?.value;
    if (domSel?.start !== 6 || domSel?.end !== 11) {
      throw new Error(`expected DOM selectionStart=6 selectionEnd=11, got: ${JSON.stringify(domSel)}`);
    }
    return { selected: selRes.data.selected, start: domSel.start, end: domSel.end };
  });

  await step("audit_assets_and_bot_detection", async () => {
    const assetsRes = await tool("audit", { tabId: tabA, browser, mode: "assets" });
    const summary = assetsRes?.data?.summary ?? {};
    if (!(summary.totalCount > 0) || !(summary.inlineSvgCount >= 1)) {
      throw new Error(`expected totalCount > 0 and inlineSvgCount >= 1, got: ${JSON.stringify(summary)}`);
    }

    const cleanBot = await tool("audit", { tabId: tabA, browser, mode: "bot_detection" });
    if (cleanBot?.data?.blocked !== false) {
      throw new Error(`expected blocked=false on clean fixture, got: ${JSON.stringify(cleanBot?.data)}`);
    }

    await tool("evaluate", {
      tabId: tabA,
      browser,
      expression: "(() => { const d = document.getElementById('bot-slot'); d.className = 'cf-turnstile'; d.textContent = 'Verify you are human'; })()",
    });
    const blockedBot = await tool("audit", { tabId: tabA, browser, mode: "bot_detection" });
    if (blockedBot?.data?.blocked !== true || blockedBot?.data?.provider !== "cloudflare") {
      throw new Error(`expected blocked=true provider=cloudflare after challenge injection, got: ${JSON.stringify(blockedBot?.data)}`);
    }
    return {
      totalAssets: summary.totalCount,
      inlineSvgs: summary.inlineSvgCount,
      cleanBlocked: cleanBot.data.blocked,
      challengeBlocked: blockedBot.data.blocked,
      provider: blockedBot.data.provider,
      reason: blockedBot.data.reason,
    };
  });

  await step("element_info_by_ref_and_coordinates", async () => {
    const bySelector = await tool("read_text", {
      tabId: tabA,
      browser,
      selector: "#hold-btn",
      elementInfo: true,
    });
    if (bySelector?.data?.tagName !== "button" || bySelector?.data?.id !== "hold-btn" || bySelector?.data?.testId !== "cta-hold") {
      throw new Error(`unexpected read_text elementInfo: ${JSON.stringify(bySelector?.data)}`);
    }

    const byPoint = await tool("assert", {
      tabId: tabA,
      browser,
      kind: "element_info",
      x: 60,
      y: 40,
    });
    if (byPoint?.data?.pass !== true || byPoint?.data?.tagName !== "button" || byPoint?.data?.id !== "hold-btn") {
      throw new Error(`unexpected assert element_info at (60, 40): ${JSON.stringify(byPoint?.data)}`);
    }
    return {
      bySelector: { tagName: bySelector.data.tagName, id: bySelector.data.id, selector: bySelector.data.selector },
      byPoint: { pass: byPoint.data.pass, tagName: byPoint.data.tagName, id: byPoint.data.id, box: byPoint.data.box },
    };
  });
} finally {
  await tool("release", { browser }).catch(() => {});
  if (tabB) await tool("tabs_close", { tabId: tabB, browser }).catch(() => {});
  if (tabA) await tool("tabs_close", { tabId: tabA, browser }).catch(() => {});
  ws.terminate();
  server.closeAllConnections?.();
  await new Promise((r) => server.close(r));
  const fails = rows.filter((r) => !r.ok).length;
  console.log(`\n${rows.length - fails}/${rows.length} passed, ${fails} failed`);
  process.exit(fails ? 1 : 0);
}
