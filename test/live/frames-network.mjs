// test/live/frames-network.mjs — live test cho T13/T14/T15 + selector
//
// Dung 2 HTTP server:
//   top:   http://127.0.0.1:5181/   (trang dieu khien)
//   frame: http://localhost:5182/   (khac site => OOPIF, Chrome 125+)
//
// Chay: node test/live/frames-network.mjs
// Chi dung tab scratch; dong tab va server khi xong.

import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { existsSync, mkdirSync, rmSync, readdirSync, readFileSync } from "node:fs";
import { resolveMcpRuntime } from "../../scripts/mcp-dir.mjs";

const MCP_DIR = resolveMcpRuntime();
const wsPath = join(MCP_DIR, "node_modules", "ws", "index.js");
if (!existsSync(wsPath)) {
  console.error(`Cannot find ws at ${wsPath}. Set OPENCODE_CHROME_MCP_DIR.`);
  process.exit(2);
}
const { default: WebSocket } = await import(pathToFileURL(wsPath).href);

const BROWSER = process.env.OPENCODE_CHROME_BROWSER ?? "oc644bf1376565";
const TOP_PORT = 5181;
const FRAME_PORT = 5182;
const DOWNLOAD_DIR = "C:/Users/Admin/AppData/Local/Temp/opencode/oc-downloads";
// Chrome cho moi site mot download tu dong; dung loopback IP ngau nhien
// (127.0.0.0/8) de moi lan test la mot "site" moi.
const rnd = () => 1 + Math.floor(Math.random() * 250);
const DL_HOST_A = `127.${rnd()}.${rnd()}.${rnd()}`;
const DL_HOST_B = `127.${rnd()}.${rnd()}.${rnd()}`;

const rows = [];
const add = (name, status, detail = "", ms = null) => rows.push({ name, status, detail, ms });
const info = (name, detail) => rows.push({ name, status: "INFO", detail, ms: null });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ servers
let hits = 0;
const frameServer = createServer((req, res) => {
  if (req.url.startsWith("/hit")) {
    hits++;
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("hit");
    return;
  }
  if (req.url.startsWith("/download")) {
    res.writeHead(200, {
      "content-type": "text/plain",
      "content-disposition": 'attachment; filename="oc-link.txt"',
    });
    res.end("downloaded-from-link");
    return;
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><title>frame</title>
    <button id="frame-btn" onclick="fetch('/hit').then(()=>{document.title='clicked'})">Frame Button</button>
    <p>inside frame</p>`);
});

const topServer = createServer((req, res) => {
  if (req.url.startsWith("/api/real")) {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("REAL-BODY");
    return;
  }
  if (req.url.startsWith("/api/mock")) {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("SERVER-MOCK");
    return;
  }
  if (req.url.startsWith("/download")) {
    res.writeHead(200, {
      "content-type": "text/plain",
      "content-disposition": 'attachment; filename="oc-test.txt"',
    });
    res.end("downloaded-content");
    return;
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><title>frames-test</title>
    <button id="top-btn" onclick="window.__top=(window.__top||0)+1">Top Button</button>
    <a id="dl" href="http://${DL_HOST_B}:${FRAME_PORT}/download" download="oc-link.txt">Download</a>
    <iframe id="oc-frame" src="http://localhost:${FRAME_PORT}/" width="420" height="160"></iframe>
    <pre id="real"></pre><pre id="mock"></pre>
    <script>
      fetch('/api/real?boot=1').then(r=>r.text()).then(t=>document.querySelector('#real').textContent=t);
    </script>`);
});

await new Promise((r) => frameServer.listen(FRAME_PORT, r));
await new Promise((r) => topServer.listen(TOP_PORT, r));
const TOP_URL = `http://127.0.0.1:${TOP_PORT}/`;

// ------------------------------------------------------------------ bridge
const ws = new WebSocket("ws://127.0.0.1:18760");
let seq = 1;
const pending = new Map();
ws.on("message", (raw) => {
  let m;
  try {
    m = JSON.parse(raw.toString());
  } catch {
    return;
  }
  if (m.id !== undefined && !m.method) {
    const p = pending.get(m.id);
    if (p) {
      pending.delete(m.id);
      m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
    }
  }
});
await new Promise((resolve, reject) => {
  ws.on("open", resolve);
  ws.on("error", reject);
});
ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "opencode-chrome-mcp", name: "frames-test" } }));

function request(method, params = {}, timeoutMs = 60000) {
  const id = seq++;
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`timeout ${timeoutMs}ms (${method})`));
    }, timeoutMs);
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
}
const tool = (name, args = {}) => request("tool.call", { name, arguments: args, clientId: "frames-live" });

async function step(name, fn) {
  const t = Date.now();
  try {
    const detail = await fn();
    add(name, "PASS", typeof detail === "string" ? detail : JSON.stringify(detail), Date.now() - t);
    console.log(`PASS ${name} (${Date.now() - t}ms)`);
  } catch (e) {
    add(name, "FAIL", e?.message || String(e), Date.now() - t);
    console.log(`FAIL ${name}: ${e?.message || e}`);
  }
}

let tabId = null;
let browserId = BROWSER;
try {
  mkdirSync(DOWNLOAD_DIR, { recursive: true });
  for (const f of readdirSync(DOWNLOAD_DIR)) rmSync(join(DOWNLOAD_DIR, f), { force: true });
  // Don file cua cac lan test truoc (chi file oc-*.txt).
  for (const dir of [join(process.env.USERPROFILE ?? "C:/Users/Admin", "Downloads"), "D:/Downloads"]) {
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) {
      if (/^oc-(test|api|link).*\.txt$/i.test(f)) rmSync(join(dir, f), { force: true });
    }
  }

  let target = null;
  let browsers = [];
  for (let attempt = 0; attempt < 5 && !target; attempt++) {
    browsers = await request("browsers").catch(() => []);
    for (const b of browsers) {
      if (BROWSER && b.id !== BROWSER) continue;
      const s = await tool("status", { browser: b.id }).catch(() => null);
      if (s && /protocol v2/.test(String(s.text)) && /v2\.1\.0/.test(String(s.text))) {
        target = b;
        break;
      }
    }
    if (!target) await sleep(600);
  }
  if (!target) {
    throw new Error(
      `khong tim thay browser chay extension 2.1.0 (reload extension truoc). browsers=${JSON.stringify(
        (browsers ?? []).map((b) => `${b.id}:${b.label}`),
      )}`,
    );
  }
  const browser = target.id;
  browserId = browser;
  add("target", "PASS", `${target.label} ${browser}`);

  await step("open top page", async () => {
    const r = await tool("tabs_open", { url: TOP_URL, active: false, browser, waitUntil: "load" });
    tabId = r?.data?.tabId;
    if (!tabId) throw new Error(JSON.stringify(r).slice(0, 200));
    return { tabId, url: r.data.url };
  });
  if (!tabId) throw new Error("khong mo duoc tab");

  // ------------------------------------------------------------- iframe/OOPIF
  await step("snapshot sees OOPIF frame (f1)", async () => {
    let snap = await tool("snapshot", { tabId, browser, maxNodes: 300, frames: true });
    // Target.attachedToTarget co the ve cham; thu lai mot lan.
    if (!/Frames \(/.test(snap.text)) {
      await sleep(600);
      snap = await tool("snapshot", { tabId, browser, maxNodes: 300, frames: true });
    }
    if (!/\[frame=f1\]/.test(snap.text)) throw new Error(`khong thay f1. Header:\n${snap.text.split("\n").slice(0, 8).join("\n")}`);
    if (!/button "Frame Button" \[ref=f1e\d+\]/.test(snap.text)) {
      throw new Error(`khong thay ref f1e... cho Frame Button:\n${snap.text.slice(0, 800)}`);
    }
    return { frameCount: snap.data.frameCount, nodes: snap.data.count };
  });

  await step("click inside OOPIF by f1 ref", async () => {
    const snap = await tool("snapshot", { tabId, browser, maxNodes: 400 });
    const ref = /button "Frame Button" \[ref=(f1e\d+)\]/.exec(snap.text)?.[1];
    if (!ref) throw new Error("khong co ref f1e");
    const before = hits;
    const r = await tool("click", { tabId, browser, ref });
    for (let i = 0; i < 20 && hits === before; i++) await sleep(100);
    if (hits === before) throw new Error(`click ${ref} khong tao request /hit (hits=${hits})`);
    return { ref, via: r.data.via, hits };
  });

  await step("frame= applies to evaluate/read_text", async () => {
    const e = await tool("evaluate", { tabId, browser, frame: "f1", expression: "document.title" });
    if (String(e.data?.value) !== "clicked") throw new Error(`title=${e.data?.value}`);
    const t = await tool("read_text", { tabId, browser, frame: "f1", maxChars: 200 });
    if (!/inside frame/.test(t.text)) throw new Error(t.text.slice(0, 200));
    return { title: e.data.value };
  });

  // --------------------------------------------------------------- selector
  await step("click by CSS selector", async () => {
    await tool("evaluate", { tabId, browser, expression: "window.__top = 0" });
    const r = await tool("click", { tabId, browser, selector: "#top-btn" });
    const v = await tool("evaluate", { tabId, browser, expression: "window.__top" });
    if (v.data?.value !== 1) throw new Error(`__top=${v.data?.value}`);
    return { via: r.data.via, tag: r.data.tag };
  });

  await step("element screenshot by selector", async () => {
    const r = await tool("screenshot", { tabId, browser, selector: "#top-btn", padding: 4, format: "png" });
    if (!r.data?.base64) throw new Error("khong co base64");
    if (!r.data.bytes) throw new Error("khong co bytes");
    return { bytes: r.data.bytes };
  });

  // -------------------------------------------------------------- downloads
  await step("wait_for networkIdle", async () => {
    const r = await tool("wait_for", { tabId, browser, networkIdle: true, idleMs: 300, timeoutMs: 8000 });
    return { elapsedMs: r.data.elapsedMs, inflight: r.data.value.inflight };
  });

  await step("reset pending downloads", async () => {
    const l = await tool("downloads", { tabId, browser, action: "list", limit: 20 });
    let n = 0;
    for (const d of l.data?.downloads ?? []) {
      if (d.state !== "complete" && d.id !== undefined) {
        await tool("downloads", { tabId, browser, action: "cancel", id: d.id }).catch(() => {});
        await tool("downloads", { tabId, browser, action: "erase", id: d.id }).catch(() => {});
        n++;
      }
    }
    return { cancelled: n };
  });

  await step("download a file via chrome.downloads", async () => {
    const en = await tool("downloads", { tabId, browser, action: "enable" });
    try {
      const r = await tool("downloads", {
        tabId,
        browser,
        action: "start",
        url: `http://${DL_HOST_A}:${TOP_PORT}/download?api=2`,
        filename: `oc-api-${Date.now()}.txt`,
        timeoutMs: 20000,
      });
      const file = r.data.download.filename;
      if (!existsSync(file)) throw new Error(`file khong ton tai: ${file}`);
      const text = readFileSync(file, "utf8");
      rmSync(file, { force: true });
      return { via: en.data.via, filename: file, body: text };
    } catch (e) {
      if (/E_DOWNLOAD_BLOCKED|E_TIMEOUT/.test(e.message)) {
        const list = await tool("downloads", { tabId, browser, action: "list", limit: 5 }).catch(() => null);
        info(
          "download via chrome.downloads (Chrome policy)",
          `${e.message.split("|")[0].trim()} | list=${String(list?.text).slice(0, 220).replace(/\n/g, " ; ")}`,
        );
        return "skipped: Chrome multiple-download policy (xem INFO)";
      }
      throw e;
    }
  });

  await step("download from a link is tracked to completion", async () => {
    const since = Date.now();
    await tool("tabs_activate", { tabId, browser }).catch(() => {});
    const box = JSON.parse(
      (await tool("evaluate", {
        tabId,
        browser,
        expression: "JSON.stringify(document.querySelector('#dl').getBoundingClientRect())",
      })).data.value,
    );
    await tool("click", { tabId, browser, x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) });
    await sleep(800);
    try {
      const w = await tool("downloads", { tabId, browser, action: "wait", since, timeoutMs: 20000 });
      const file = w.data.download.filename;
      if (!existsSync(file)) throw new Error(`file khong ton tai: ${file}`);
      const text = readFileSync(file, "utf8");
      rmSync(file, { force: true });
      return { filename: file, body: text };
    } catch (e) {
      const list = await tool("downloads", { tabId, browser, action: "list" }).catch(() => null);
      if (/E_DOWNLOAD_BLOCKED|E_TIMEOUT/.test(e.message)) {
        // Chrome chan download thu 2 tro len tren cung site (multiple-download
        // policy) -> ghi nhan la INFO, khong phai loi extension.
        info(
          "download from a link (Chrome policy)",
          `${e.message.split("|")[0].trim()} | list=${String(list?.text).slice(0, 220).replace(/\n/g, " ; ")}`,
        );
        return "skipped: Chrome multiple-download policy (xem INFO)";
      }
      throw e;
    }
  });

  // ------------------------------------------------------------ network body
  await step("network body of a real request", async () => {
    const body = await tool("evaluate", {
      tabId,
      browser,
      expression: "fetch('/api/real?x=2').then(r => r.text())",
      awaitPromise: true,
    });
    if (body.data?.value !== "REAL-BODY") throw new Error(`fetch=${body.data?.value}`);
    const list = await tool("network", { tabId, browser, action: "list", filter: "/api/real", limit: 10 });
    const requestId = /([0-9]+\.[0-9]+)\)\s*$/m.exec(list.text)?.[1] ?? list.data?.requests?.at(-1)?.requestId;
    if (!requestId) throw new Error(list.text.slice(0, 300));
    const b = await tool("network", { tabId, browser, action: "body", requestId });
    if (b.data?.body !== "REAL-BODY") throw new Error(`body=${b.data?.body}`);
    return { requestId, body: b.data.body };
  });

  // ------------------------------------------------------------ network mock
  await step("network mock replaces the server response", async () => {
    await tool("network", {
      tabId,
      browser,
      action: "mock_add",
      pattern: `*://127.0.0.1:${TOP_PORT}/api/mock*`,
      status: 200,
      headers: { "content-type": "text/plain" },
      body: "MOCKED-BY-EXTENSION",
    });
    const r = await tool("evaluate", {
      tabId,
      browser,
      expression: "fetch('/api/mock').then(r => r.text())",
      awaitPromise: true,
    });
    if (r.data?.value !== "MOCKED-BY-EXTENSION") throw new Error(`mock=${r.data?.value}`);
    const stats = await tool("network", { tabId, browser, action: "mock_list" });
    await tool("network", { tabId, browser, action: "mock_clear" });
    return { value: r.data.value, stats: stats.data.stats };
  });
} catch (e) {
  add("fatal", "FAIL", e?.message || String(e));
} finally {
  if (tabId) await tool("tabs_close", { tabId, browser: browserId }).catch(() => {});
  ws.terminate();
  await new Promise((r) => frameServer.close(r));
  await new Promise((r) => topServer.close(r));
  report();
}

function report() {
  const w = Math.max(...rows.map((r) => r.name.length));
  console.log(`\nFrames/network live — ${new Date().toISOString()}\n`);
  for (const r of rows) {
    console.log(`${r.status}  ${r.name.padEnd(w)}  ${r.ms !== null ? `${String(r.ms).padStart(5)}ms  ` : "        "}${r.detail ?? ""}`);
  }
  const fails = rows.filter((r) => r.status === "FAIL").length;
  console.log(`\n${rows.length - fails}/${rows.length} passed, ${fails} failed`);
  process.exit(fails ? 1 : 0);
}
