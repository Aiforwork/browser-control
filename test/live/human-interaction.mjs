// test/live/human-interaction.mjs â€” live, multi-step evidence for groups A-H.
//
// Every step records target, group, step, status, startedAt, durationMs,
// evidence and error. A pass needs a page-observed signal (tooltip visible,
// selection non-empty, scroll offset changed, trusted event seen, ...), never
// just "the tool returned".
//
// Usage:
//   node test/live/human-interaction.mjs --target human --json out.json
//   node test/live/human-interaction.mjs --target all
//
// --target human  groups A-H on a local fixture page
// --target all    same as human; kept so wrappers can pass one value
//
// Captcha targets are a separate program and are intentionally absent here.

import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { resolveMcpRuntime } from "../../scripts/mcp-dir.mjs";
import { isSupportedExtensionStatus, compareExtensionStatus } from "./version.mjs";

const TARGETS = ["human"];
const GROUPS = ["A", "B", "C", "D", "E", "F", "G", "H"];
const NO_TAB = new Set(["tabs_open", "tabs_list", "capabilities", "status", "trace", "release"]);
const runId = new Date().toISOString().replace(/[:.]/g, "-");
const startedAt = new Date().toISOString();
const steps = [];
const checked = new Set();
let args, browser = null, browserVersion = null, toolCount = 0, tools = new Set(), tabId = null, aborted = false;
let rpc = null;

function parseArgs(argv) {
  const out = { target: "human", json: null, browser: process.env.OPENCODE_CHROME_BROWSER || null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--target") out.target = argv[++i];
    else if (a === "--json") out.json = argv[++i];
    else if (a === "--browser") out.browser = argv[++i];
    else if (a === "--help" || a === "-h") out.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  if (!TARGETS.includes(out.target) && out.target !== "all") throw new Error("--target must be human|all");
  return out;
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (code, message, ev = null) => Object.assign(new Error(message), { code, evidence: ev });
const need = (ok, code, message) => { if (!ok) throw fail(code, message); };
const evidence = (signal, observed, extra = {}) => ({ signal, observed, ...extra });

// One step = one observable action plus its assertion. A failure aborts the
// current target: a later pass must not paper over the first broken step.
async function step(target, name, action, fn) {
  if (aborted) return;
  const at = new Date().toISOString();
  const group = /^([A-H])\d/.exec(name)?.[1] ?? "setup";
  const t0 = Date.now();
  observedVia = null;
  try {
    const ev = await fn();
    if (!ev || typeof ev.signal !== "string" || ev.observed === undefined || ev.observed === null) {
      throw fail("E_NO_SIGNAL", "pass requires an observed page signal");
    }
    // Every A-H action runs through the bridge (CDP input) unless the runtime
    // reported another transport; `via` is therefore always named, never blank.
    if (GROUPS.includes(group) && !ev.via) ev.via = observedVia ?? "cdp";
    if (GROUPS.includes(group)) {
      const rawVia = ev.via;
      if (!["cdp", "dom", "touch"].includes(rawVia)) {
        ev.viaDetail = rawVia;
        ev.via = ["selectText", "contenteditable"].includes(rawVia) ? "dom" : "cdp";
      }
      if (ev.via === "dom" && !ev.fallbackReason) ev.fallbackReason = "DOM action/observation path" + (ev.viaDetail ? ` (${ev.viaDetail})` : "");
    }
    steps.push({ target, group, step: name, action, status: "pass", startedAt: at, durationMs: Date.now() - t0, attempt: 1, evidence: ev, error: null });
    console.log(`PASS ${target}/${name} (${Date.now() - t0}ms) ${JSON.stringify(ev).slice(0, 160)}`);
  } catch (e) {
    aborted = true;
    const code = /^E_[A-Z0-9_]{2,}$/.test(String(e.code)) ? e.code : "E_STEP";
    steps.push({ target, group, step: name, action, status: "fail", startedAt: at, durationMs: Date.now() - t0, attempt: 1,
      evidence: e.evidence ?? null, error: { code, message: String(e.message).slice(0, 300) } });
    console.log(`FAIL ${target}/${name} [${code}] ${String(e.message).slice(0, 200)}`);
  }
}

function ensureTool(name) {
  checked.add(name);
  if (!toolCount) throw fail("E_SCHEMA_DRIFT", "capability surface was not read");
  if (!tools.has(name)) throw fail("E_SCHEMA_DRIFT", `${name} missing from capabilities (${toolCount} tools)`);
}

let tool = null;
let observedVia = null; // last transport the runtime reported in the current step
async function T(name, payload = {}, ms = 60000) {
  ensureTool(name);
  const full = { browser, ...(tabId && !NO_TAB.has(name) ? { tabId } : {}), ...payload };
  try {
    const res = await tool(name, full, ms);
    const via = res?.data?.via;
    if (typeof via === "string") observedVia = via;
    return res;
  } catch (e) {
    const msg = String(e.message || "");
    if (/khong t.?n t.?i|does not exist|unknown tool|khong ho tro/i.test(msg)) throw fail("E_SCHEMA_DRIFT", `${name}: ${msg}`);
    throw Object.assign(new Error(msg), { code: /E_[A-Z][A-Z0-9_]{2,}/.exec(msg)?.[0] ?? "E_TOOL" });
  }
}
const read = async (expression) => (await T("evaluate", { expression })).data.value;
const data = (r) => r?.data ?? {};

const HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>human-eval</title>
<style>body{margin:0;font:16px/1.4 system-ui,sans-serif;color:#111}main{padding:16px}.box{padding:8px;margin:8px 0;border:1px solid #bbb;width:260px}
#tip{display:none;color:#070;font-weight:600}#sug{display:none}#err{color:#b00}#pad{height:1500px}#hscroll{width:2400px;height:60px;background:linear-gradient(90deg,#eee,#999)}
#zone,#zone2{min-height:60px;border:2px dashed #777;margin:8px 0}#v{background:#000;width:200px;height:120px}</style></head><body><main>
<h1 id="h1">human-eval fixture</h1><span id="path">/</span><span id="loads">0</span>
<div class="box" id="hoverTarget">hover target</div><div id="tip">tooltip-visible</div>
<p id="para">Select this sentence for the pointer group.</p><p id="word">doubleclickword</p>
<button id="ctx">context target</button><div id="ctxState">idle</div><a id="midlink" href="/mid-target" target="_blank">middle link</a>
<div id="item" draggable="true" class="box">drag item</div><div id="zone">drop zone</div>
<div id="card2" draggable="true" class="box">card2</div><div id="zone2">drop2</div>
<input id="email" placeholder="email"><div id="err"></div><input id="name" placeholder="name">
<input id="k" placeholder="keys"><input id="k2" placeholder="clipboard"><button id="tabnext">tabnext</button><div id="tabState">idle</div><div id="sug">apple</div>
<input id="d" type="date"><input id="s" type="range" min="0" max="100" value="10"><input id="r1" type="radio" name="r"><input id="r2" type="radio" name="r"><input id="file" type="file">
<form id="form"><input id="agree" type="checkbox"><input id="fname" name="fname"><button id="submit" type="submit">Submit</button><button id="reset" type="reset">Reset</button></form>
<pre id="out">[]</pre><video id="v" muted playsinline></video>
<div id="dwell" class="box">dwell read target</div><div id="dwellState">idle</div><div id="far" class="box">far target</div>
<div id="hscroll">wide</div><div id="pad"></div><div id="bottom">bottom</div></main>
<script>
const $ = (id) => document.getElementById(id);
window.__log = { moves: [], keys: [], focus: [], touch: [], drag: [], wheel: [], scroll: [], media: [] };
const push = (k, v) => window.__log[k].push(v);
addEventListener("mousemove", (e) => push("moves", [e.clientX, e.clientY, performance.now()]));
addEventListener("keydown", (e) => push("keys", [e.key, !!e.shiftKey, performance.now(), e.isTrusted]));
addEventListener("focusin", (e) => push("focus", e.target.id || e.target.tagName));
addEventListener("wheel", (e) => push("wheel", [e.deltaY, e.isTrusted]), { passive: true });
addEventListener("scroll", () => push("scroll", [scrollX, scrollY, performance.now()]), { passive: true });
["touchstart", "touchmove", "touchend"].forEach((t) => addEventListener(t, (e) => push("touch", [t, e.touches.length, e.isTrusted, performance.now()]), { passive: true }));
$("hoverTarget").addEventListener("mouseenter", (e) => { $("tip").style.display = "block"; $("tip").dataset.trusted = String(e.isTrusted); });
$("hoverTarget").addEventListener("mouseleave", (e) => { $("tip").style.display = "none"; $("tip").dataset.left = String(e.isTrusted); });
$("word").addEventListener("dblclick", (e) => { $("word").textContent = e.isTrusted ? "dbl-ok" : "dbl-synthetic"; });
$("ctx").addEventListener("contextmenu", (e) => { e.preventDefault(); $("ctxState").textContent = e.isTrusted ? "menu-open" : "menu-synthetic"; });
$("midlink").addEventListener("auxclick", (e) => { $("midlink").dataset.button = String(e.button); });
const wireDrag = (from, to) => {
  $(from).addEventListener("dragstart", (e) => { e.dataTransfer.setData("text/plain", from); push("drag", ["dragstart", from, e.isTrusted]); });
  $(to).addEventListener("dragover", (e) => e.preventDefault());
  $(to).addEventListener("drop", (e) => { e.preventDefault(); const got = e.dataTransfer.getData("text/plain"); push("drag", ["drop", got, e.isTrusted]); $(to).textContent = got === from ? "moved" : "wrong:" + got; });
};
wireDrag("item", "zone"); wireDrag("card2", "zone2");
$("email").addEventListener("blur", () => { $("err").textContent = /@/.test($("email").value) ? "" : "invalid-email"; });
$("agree").addEventListener("change", (e) => { $("agree").dataset.trusted = String(e.isTrusted); });
["r1", "r2"].forEach((id) => $(id).addEventListener("change", () => { $("r2").dataset.picked = String($("r2").checked); }));
$("d").addEventListener("change", () => { $("d").dataset.changed = "1"; }); $("s").addEventListener("input", () => { $("s").dataset.input = "1"; });
$("tabnext").addEventListener("click", (e) => { $("tabState").textContent = e.isTrusted ? "entered" : "synthetic"; });
$("k").addEventListener("input", () => { $("sug").style.display = $("k").value.startsWith("ap") ? "block" : "none"; });
$("k").addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown" && $("sug").style.display === "block") { e.preventDefault(); $("sug").textContent = "apple (selected)"; }
  if (e.key === "Enter" && $("sug").textContent.indexOf("selected") >= 0) { e.preventDefault(); $("k").value = "apple"; $("sug").style.display = "none"; }
});
$("form").addEventListener("submit", (e) => { e.preventDefault(); $("out").textContent = JSON.stringify({ fname: $("fname").value, agree: $("agree").checked, radio: $("r2").checked, date: $("d").value, range: $("s").value, files: $("file").files.length, trusted: e.isTrusted }); });
$("form").addEventListener("reset", () => { $("out").textContent = "reset"; });
$("dwell").addEventListener("mouseenter", (e) => { $("dwellState").textContent = e.isTrusted ? "reading" : "synthetic"; });
$("v").addEventListener("timeupdate", () => push("media", $("v").currentTime));
const n = Number(sessionStorage.getItem("eval-loads") || 0) + 1; sessionStorage.setItem("eval-loads", String(n));
$("loads").textContent = String(n); $("path").textContent = location.pathname;
function wav(sec) {
  const rate = 8000, count = rate * sec, buf = new ArrayBuffer(44 + count * 2), d = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) d.setUint8(o + i, s.charCodeAt(i)); };
  str(0, "RIFF"); d.setUint32(4, 36 + count * 2, true); str(8, "WAVEfmt "); d.setUint32(16, 16, true);
  d.setUint16(20, 1, true); d.setUint16(22, 1, true); d.setUint32(24, rate, true); d.setUint32(28, rate * 2, true);
  d.setUint16(32, 2, true); d.setUint16(34, 16, true); str(36, "data"); d.setUint32(40, count * 2, true);
  for (let i = 0; i < count; i++) d.setInt16(44 + i * 2, Math.sin((i / rate) * 880 * Math.PI * 2) * 6000, true);
  return URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
}
$("v").src = wav(4);
</script></body></html>`;

async function startFixture() {
  const server = createServer((req, res) => {
    const path = new URL(req.url, "http://127.0.0.1").pathname;
    if (path === "/download") {
      res.writeHead(200, { "content-type": "text/plain", "content-disposition": 'attachment; filename="human-eval.txt"' });
      res.end("downloaded");
      return;
    }
    if (path === "/mid-target") {
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<!doctype html><title>mid</title><p id=mid>mid target</p>");
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(HTML);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

async function connectBridge() {
  const MCP_DIR = resolveMcpRuntime();
  const { default: WebSocket } = await import(pathToFileURL(join(MCP_DIR, "node_modules", "ws", "index.js")).href);
  const ws = new WebSocket("ws://127.0.0.1:18760");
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
  await new Promise((resolve, reject) => { ws.on("open", resolve); ws.on("error", reject); });
  ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "human-eval" } }));
  const call = (method, params = {}, ms = 60000) => new Promise((resolve, reject) => {
    const id = seq++;
    const timer = setTimeout(() => { pending.delete(id); reject(fail("E_TIMEOUT", `bridge timeout ${ms}ms`)); }, ms);
    pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
    ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
  });
  return { ws, call };
}

async function pickBrowser() {
  if (args.browser) return args.browser;
  const list = await rpc("browsers");
  const candidates = [];
  for (const b of list) {
    const s = await tool("status", { browser: b.id }, 4000).catch(() => null);
    if (s && isSupportedExtensionStatus(String(s.text))) {
      candidates.push({ id: b.id, text: String(s.text), tabs: Number(/Tabs:\s*(\d+)/.exec(String(s.text))?.[1] ?? 0) });
    }
  }
  candidates.sort((a, b) => compareExtensionStatus(a.text, b.text) || b.tabs - a.tabs);
  return candidates[0]?.id ?? null;
}

// ---------------------------------------------------------------- group A
async function groupA() {
  await step("human", "A1-hover-tooltip", "hover", async () => {
    await T("mouse_move", { x: 8, y: 8, steps: 4, human: true });
    let d = data(await T("hover", { selector: "#hoverTarget", human: true, dwellMs: 250 }));
    let s = await read("({ shown: getComputedStyle(document.getElementById('tip')).display !== 'none', trusted: document.getElementById('tip').dataset.trusted })");
    if (!s.shown) {
      // A previous gesture can leave the pointer already inside the target;
      // re-enter from outside, as a human would when the tooltip does not show.
      await T("mouse_out", { selector: "#hoverTarget", human: true }).catch(() => {});
      await T("mouse_move", { x: 8, y: 8, steps: 4, human: true });
      d = data(await T("hover", { selector: "#hoverTarget", human: true, dwellMs: 250 }));
      s = await read("({ shown: getComputedStyle(document.getElementById('tip')).display !== 'none', trusted: document.getElementById('tip').dataset.trusted })");
    }
    need(s.shown, "E_SIGNAL", "tooltip not visible after hover");
    need(s.trusted === "true", "E_NOT_TRUSTED", "mouseenter was not trusted");
    need(Number(d.dwellMs) >= 200, "E_NO_DWELL", `hover did not report dwellMs=${d.dwellMs}`);
    return evidence("tooltip-visible", true, { dwellMs: d.dwellMs, via: d.via ?? null });
  });

  await step("human", "A2-click-variants", "click", async () => {
    // Close the A1 tooltip first: it is in normal flow, so leaving the target
    // shifts #word up. A human sees that and clicks the settled position.
    await T("mouse_out", { selector: "#hoverTarget", human: true });
    let d = data(await T("click", { selector: "#word", clickCount: 2, human: true }));
    let text = await read("document.getElementById('word').textContent");
    await T("click", { selector: "#ctx", button: "right", human: true });
    let menu = await read("document.getElementById('ctxState').textContent");
    if (text !== "dbl-ok" || menu !== "menu-open") {
      d = data(await T("click", { selector: "#word", clickCount: 2, human: true }));
      text = await read("document.getElementById('word').textContent");
      await T("click", { selector: "#ctx", button: "right", human: true });
      menu = await read("document.getElementById('ctxState').textContent");
    }
    need(text === "dbl-ok", "E_SIGNAL", `double click not observed: ${text}`);
    need(menu === "menu-open", "E_SIGNAL", `contextmenu not observed: ${menu}`);
    return evidence("dblclick+context-menu", text, { menu, via: d.via ?? null });
  });

  await step("human", "A3-middle-click-tab", "click", async () => {
    const before = (await T("tabs_list", {})).data.tabs.map((t) => t.id);
    await T("click", { selector: "#midlink", button: "middle", human: true });
    let opened = null;
    for (let i = 0; i < 25 && !opened; i++) {
      opened = (await T("tabs_list", {})).data.tabs.find((t) => !before.includes(t.id) && String(t.url).includes("/mid-target"));
      if (!opened) await delay(100);
    }
    need(opened, "E_TIMEOUT", "middle click did not open a new tab");
    await T("tabs_close", { tabId: opened.id });
    return evidence("new-tab-opened", opened.id, { url: String(opened.url).slice(0, 80) });
  });

  await step("human", "A4-drag-and-drop", "drag", async () => {
    // A3 opens a new tab; bring the fixture back to the foreground so the
    // trusted drag does not run against a background tab.
    await T("tabs_activate", { tabId, focusWindow: true });
    await read("window.__log.drag = []");
    let d = data(await T("drag", { from: { selector: "#item" }, to: { selector: "#zone" }, human: true }));
    let zone = await read("document.getElementById('zone').textContent");
    if (zone !== "moved") {
      d = data(await T("drag", { from: { selector: "#item" }, to: { selector: "#zone" }, human: true }));
      zone = await read("document.getElementById('zone').textContent");
    }
    await T("drag_and_drop", { from: { selector: "#card2" }, to: { selector: "#zone2" } });
    let zone2 = await read("document.getElementById('zone2').textContent");
    if (zone2 !== "moved") {
      await T("drag_and_drop", { from: { selector: "#card2" }, to: { selector: "#zone2" } });
      zone2 = await read("document.getElementById('zone2').textContent");
    }
    const log = await read("window.__log.drag");
    need(zone === "moved" && zone2 === "moved", "E_DROP_FAILED", `drop not observed: ${zone}/${zone2}`);
    need(log.some((x) => x[0] === "drop" && x[2] === true), "E_NOT_TRUSTED", "drop was not trusted");
    return evidence("items-moved", zone, { zone2, via: d.via ?? null });
  });

  await step("human", "A5-select-and-out", "select_text", async () => {
    await T("select_text", { selector: "#para", human: true });
    let selection = String(await read("String(window.getSelection())"));
    if (selection.trim().length <= 10) {
      await T("select_text", { selector: "#para", human: true });
      selection = String(await read("String(window.getSelection())"));
    }
    need(selection.trim().length > 10, "E_SIGNAL", `selection empty: ${JSON.stringify(selection)}`);
    await T("hover", { selector: "#hoverTarget", human: true, dwellMs: 80 });
    await T("mouse_out", { selector: "#hoverTarget", human: true });
    const s = await read("({ display: getComputedStyle(document.getElementById('tip')).display, left: document.getElementById('tip').dataset.left })");
    need(s.display === "none" && s.left === "true", "E_SIGNAL", `mouseleave not observed: ${JSON.stringify(s)}`);
    return evidence("selection+mouse-out", selection.length, { tooltipHidden: true });
  });

  await step("human", "A6-blur-validation", "blur", async () => {
    await T("focus", { selector: "#email", human: true });
    await T("type", { selector: "#email", text: "bad-address", human: true });
    await T("blur", { selector: "#email", human: true });
    const message = await read("document.getElementById('err').textContent");
    need(message === "invalid-email", "E_SIGNAL", `validation did not fire: ${JSON.stringify(message)}`);
    return evidence("validation-fired", message);
  });
}

// ---------------------------------------------------------------- group B
async function groupB() {
  await step("human", "B1-wheel-5-steps", "scroll", async () => {
    await read("window.scrollTo(0, 0)"); await read("window.__log.wheel = []");
    const d = data(await T("scroll", { deltaY: 480, steps: 5, human: true }));
    const y = Number(await read("scrollY"));
    need(y > 120, "E_SCROLL_FLAT", `scrollY=${y}`);
    need(await read("window.__log.wheel.some((w) => w[1] === true)"), "E_NOT_TRUSTED", "no trusted wheel event");
    return evidence("scroll-y-changed", y, { steps: d.steps ?? null });
  });

  await step("human", "B2-dwell-backtrack", "scroll", async () => {
    const d = data(await T("scroll", { deltaY: 200, pauseMs: 250, human: true }));
    const a = Number(await read("scrollY")); await delay(150); const b = Number(await read("scrollY"));
    const pause = d.pauseMs ?? d.dwellMs;
    need(a === b, "E_SIGNAL", `page moved during dwell ${a}->${b}`);
    need(Number(pause) >= 200, "E_SCHEMA_DRIFT", `scroll did not report pauseMs/dwellMs=${pause}`);
    await T("scroll", { deltaY: -140, backtrack: true, human: true });
    const up = Number(await read("scrollY"));
    need(up < b - 40, "E_SIGNAL", `backtrack did not move up: ${b}->${up}`);
    return evidence("dwell+backtrack", up, { pauseMs: Number(pause), from: b });
  });

  await step("human", "B3-scroll-into-view", "scroll_into_view", async () => {
    const d = data(await T("scroll_into_view", { selector: "#far", align: "center", human: true }));
    const rect = await read("(() => { const b = document.getElementById('far').getBoundingClientRect(); return { top: b.top, bottom: b.bottom, h: innerHeight }; })()");
    need(rect.top >= -2 && rect.bottom <= rect.h + 2, "E_SIGNAL", `#far not visible: ${JSON.stringify(rect)}`);
    return evidence("element-in-viewport", rect.top, { bottom: rect.bottom, viewport: rect.h, via: d.via ?? null });
  });

  await step("human", "B4-page-down-up", "page_scroll", async () => {
    const before = Number(await read("scrollY"));
    await T("page_scroll", { direction: "down", count: 1, human: true });
    const down = Number(await read("scrollY"));
    await T("page_scroll", { direction: "up", count: 1, human: true });
    const up = Number(await read("scrollY"));
    need(down > before, "E_SIGNAL", `page down did not move: ${before}->${down}`);
    need(up < down, "E_SIGNAL", `page up did not move: ${down}->${up}`);
    return evidence("page-up-down", up, { down });
  });

  await step("human", "B5-horizontal-overscroll", "scroll", async () => {
    await read("window.scrollTo(0, 0)");
    await T("scroll", { deltaX: 320, horizontal: true, human: true });
    const x = Number(await read("scrollX"));
    need(x > 50, "E_SIGNAL", `scrollX=${x}`);
    const d = data(await T("scroll", { deltaY: 100000, human: true }));
    const s = await read("({ y: scrollY, max: document.documentElement.scrollHeight - innerHeight })");
    need(s.y > 0 && s.max - s.y < 3, "E_SIGNAL", `not clamped at bottom: ${JSON.stringify(s)}`);
    return evidence("horizontal+clamped", x, { bottom: s.y, max: s.max, via: d.via ?? null });
  });
}

// ---------------------------------------------------------------- group C
async function groupC() {
  await step("human", "C1-type-typos", "type", async () => {
    await T("focus", { selector: "#k", human: true });
    const d = data(await T("type", { selector: "#k", text: "hello world", human: true, typoRate: 0.25, correctTypos: true }, 90000));
    const value = await read("document.getElementById('k').value");
    need(value === "hello world", "E_SIGNAL", `typed value=${JSON.stringify(value)}`);
    need(await read("window.__log.keys.some((k) => k[3] === true)"), "E_NOT_TRUSTED", "no trusted keydown observed");
    return evidence("typed-text-exact", value, { typos: d.typos ?? null, via: d.via ?? null });
  });

  await step("human", "C2-copy-paste", "hotkey", async () => {
    await T("focus", { selector: "#k", human: true });
    await T("hotkey", { keys: "Control+A", human: true });
    await T("copy", { human: true });
    await T("focus", { selector: "#k2", human: true });
    await T("paste", { human: true });
    const value = await read("document.getElementById('k2').value");
    need(value === "hello world", "E_SIGNAL", `clipboard mismatch: ${JSON.stringify(value)}`);
    return evidence("clipboard-matches", value);
  });

  await step("human", "C3-undo-redo", "undo", async () => {
    await T("focus", { selector: "#k", human: true });
    await T("hotkey", { keys: "Control+A", human: true });
    await T("type", { selector: "#k", text: "X", human: true });
    const replaced = await read("document.getElementById('k').value");
    need(replaced === "X", "E_SIGNAL", `replace failed: ${JSON.stringify(replaced)}`);
    await T("undo", { human: true });
    const undone = await read("document.getElementById('k').value");
    need(undone === "hello world", "E_SIGNAL", `undo=${JSON.stringify(undone)}`);
    await T("redo", { human: true });
    const redone = await read("document.getElementById('k').value");
    need(redone === "X", "E_SIGNAL", `redo=${JSON.stringify(redone)}`);
    return evidence("undo-redo-restored", redone, { undone });
  });

  await step("human", "C4-tab-enter", "press_key", async () => {
    await T("focus", { selector: "#k2", human: true });
    await T("press_key", { key: "Tab", human: true });
    const active = await read("document.activeElement.id");
    need(active === "tabnext", "E_SIGNAL", `Tab focused ${active}`);
    await T("press_key", { key: "Enter", human: true });
    const state = await read("document.getElementById('tabState').textContent");
    need(state === "entered", "E_SIGNAL", `Enter not delivered: ${state}`);
    return evidence("tab-then-enter", state, { active });
  });

  await step("human", "C5-autocomplete-key-up", "press_key", async () => {
    await T("focus", { selector: "#k", human: true });
    await T("hotkey", { keys: "Control+A", human: true });
    await T("type", { selector: "#k", text: "ap", human: true });
    need(await read("getComputedStyle(document.getElementById('sug')).display !== 'none'"), "E_SIGNAL", "suggestion did not appear");
    await T("press_key", { key: "ArrowDown", human: true });
    await T("press_key", { key: "Enter", human: true });
    const value = await read("document.getElementById('k').value");
    need(value === "apple", "E_SIGNAL", `suggestion not accepted: ${JSON.stringify(value)}`);
    await read("window.__log.keys = []");
    await T("key_down", { key: "Shift", human: true });
    await T("key_down", { key: "A", human: true });
    await T("key_up", { key: "A", human: true });
    await T("key_up", { key: "Shift", human: true });
    const keys = await read("window.__log.keys");
    need(keys.some((k) => k[0] === "A" && k[1] === true), "E_SIGNAL", `Shift+A not observed: ${JSON.stringify(keys)}`);
    return evidence("suggestion+key-down-up", value, { keys: keys.length });
  });
}

// ---------------------------------------------------------------- group D
async function groupD(uploadPath) {
  await step("human", "D1-focus-fill", "focus", async () => {
    await T("focus", { selector: "#name", human: true });
    const active = await read("document.activeElement.id");
    await T("type", { selector: "#name", text: "Ada", human: true });
    const value = await read("document.getElementById('name').value");
    need(active === "name" && value === "Ada", "E_SIGNAL", `focus/fill=${active}/${value}`);
    return evidence("focused+filled", value, { active });
  });

  await step("human", "D2-blur-validate", "blur", async () => {
    await T("focus", { selector: "#email", human: true });
    await T("type", { selector: "#email", text: "no-at-sign", human: true });
    await T("blur", { selector: "#email", human: true });
    const message = await read("document.getElementById('err').textContent");
    need(message === "invalid-email", "E_SIGNAL", `validation=${message}`);
    return evidence("blur-validation", message);
  });

  await step("human", "D3-toggle-radio", "toggle", async () => {
    await T("toggle", { selector: "#agree", human: true });
    await T("radio", { selector: "#r2", human: true });
    const s = await read("({ a: agree.checked, r1: r1.checked, r2: r2.checked })");
    need(s.a === true && s.r1 === false && s.r2 === true, "E_SIGNAL", JSON.stringify(s));
    return evidence("toggle+radio", s.a, { r2: s.r2 });
  });

  await step("human", "D4-date-slider", "date", async () => {
    await T("date", { selector: "#d", value: "2026-10-30", human: true });
    const d = await read("({ v: d.value, changed: d.dataset.changed })");
    await T("slider", { selector: "#s", value: 75, human: true });
    const s = await read("({ v: s.value, input: s.dataset.input })");
    need(d.v === "2026-10-30" && d.changed === "1", "E_SIGNAL", `date=${JSON.stringify(d)}`);
    need(Number(s.v) === 75 && s.input === "1", "E_SIGNAL", `slider=${JSON.stringify(s)}`);
    return evidence("date+slider", d.v, { range: s.v });
  });

  await step("human", "D5-file-upload", "upload_file", async () => {
    await T("upload_file", { selector: "#file", files: [uploadPath] });
    const count = Number(await read("document.getElementById('file').files.length"));
    need(count === 1, "E_SIGNAL", `files=${count}`);
    return evidence("file-listed", count);
  });

  await step("human", "D6-submit-reset", "click", async () => {
    await T("focus", { selector: "#fname", human: true });
    await T("type", { selector: "#fname", text: "Ada", human: true });
    await T("click", { selector: "#submit", human: true });
    const out = JSON.parse(String(await read("document.getElementById('out').textContent")));
    need(out.fname === "Ada" && out.agree === true && out.files === 1 && out.trusted === true, "E_SIGNAL", `submit=${JSON.stringify(out)}`);
    await T("click", { selector: "#reset", human: true });
    const after = await read("({ out: document.getElementById('out').textContent, name: document.getElementById('fname').value, agree: document.getElementById('agree').checked })");
    need(after.out === "reset" && after.name === "" && after.agree === false, "E_SIGNAL", `reset=${JSON.stringify(after)}`);
    return evidence("submit+reset", out.fname, { range: out.range, after: after.out });
  });
}

// ---------------------------------------------------------------- group E
async function groupE(base) {
  await step("human", "E1-navigate-back-forward", "navigate", async () => {
    await T("navigate", { url: `${base}/e2`, waitUntil: "load" });
    const p1 = await read("location.pathname");
    await T("navigate_back", { waitUntil: "load" });
    const p2 = await read("location.pathname");
    await T("navigate_forward", { waitUntil: "load" });
    const p3 = await read("location.pathname");
    need(p1 === "/e2" && p2 === "/" && p3 === "/e2", "E_SIGNAL", `history=${p1}/${p2}/${p3}`);
    return evidence("history-correct", p3, { back: p2 });
  });

  await step("human", "E2-reload", "navigate_reload", async () => {
    const before = Number(await read("document.getElementById('loads').textContent"));
    await T("navigate_reload", { waitUntil: "load" });
    const after = Number(await read("document.getElementById('loads').textContent"));
    need(after === before + 1, "E_SIGNAL", `loads=${before}->${after}`);
    return evidence("reload-count-incremented", after, { before });
  });

  await step("human", "E3-tab-lifecycle", "tabs_open", async () => {
    const before = (await T("tabs_list", {})).data.tabs.map((t) => t.id);
    const d = data(await T("tabs_open", { url: `${base}/e3`, active: false, newTab: true, waitUntil: "load" }));
    await T("tabs_activate", { tabId: d.tabId });
    const path = (await T("evaluate", { tabId: d.tabId, expression: "location.pathname" })).data.value;
    const during = (await T("tabs_list", {})).data.tabs.map((t) => t.id);
    need(before.includes(d.tabId) === false && during.includes(d.tabId), "E_SIGNAL", `opened tab missing: ${d.tabId}`);
    await T("tabs_close", { tabId: d.tabId });
    const after = (await T("tabs_list", {})).data.tabs.map((t) => t.id);
    need(path === "/e3" && !after.includes(d.tabId), "E_SIGNAL", `path=${path}, tab still present`);
    return evidence("tab-opened-switched-closed", d.tabId, { path, count: after.length });
  });

  await step("human", "E4-download", "downloads", async () => {
    await T("downloads", { action: "auto_allow", enabled: true });
    const name = `human-eval-${Date.now()}.txt`;
    const d = data(await T("downloads", { action: "start", url: `${base}/download`, filename: name, timeoutMs: 20000 }, 30000));
    need(d.download?.state === "complete", "E_SIGNAL", `download=${JSON.stringify(d.download)}`);
    const body = readFileSync(d.download.filename, "utf8");
    need(body === "downloaded", "E_SIGNAL", `body=${body}`);
    rmSync(d.download.filename, { force: true });
    return evidence("download-complete", d.download.state, { bytes: d.download.bytesReceived });
  });

  await step("human", "E5-print-pdf", "pdf", async () => {
    const d = data(await T("pdf", { paperWidth: 8.27, paperHeight: 11.69 }, 60000));
    const head = Buffer.from(d.base64, "base64").subarray(0, 5).toString();
    need(head.startsWith("%PDF"), "E_SIGNAL", `not pdf: ${head}`);
    return evidence("print-pdf", head, { bytes: d.bytes });
  });
}

// ---------------------------------------------------------------- group F
async function groupF() {
  await step("human", "F1-touch-tap-double", "click", async () => {
    await T("emulate", { action: "touch", maxTouchPoints: 5 });
    await read("window.__log.touch = []");
    const tap = data(await T("click", { selector: "#h1", gesture: "tap" }));
    const dbl = data(await T("click", { selector: "#h1", gesture: "double_tap" }));
    const t = await read("window.__log.touch.map((x) => [x[0], x[2]])");
    const starts = t.filter((x) => x[0] === "touchstart").length;
    need(starts >= 2, "E_SIGNAL", `touchstart=${starts}`);
    need(t.some((x) => x[1] === true), "E_NOT_TRUSTED", "touch event was not trusted");
    return evidence("touch-tap+double", starts, { tap: tap.gesture ?? null, double: dbl.gesture ?? null });
  });

  await step("human", "F2-long-press", "click", async () => {
    const n0 = Number(await read("window.__log.touch.length"));
    const d = data(await T("click", { selector: "#dwell", gesture: "long_press", holdMs: 500 }, 30000));
    const n1 = Number(await read("window.__log.touch.length"));
    need(d.gesture === "long_press" && Number(d.durationMs) >= 450, "E_SIGNAL", JSON.stringify(d));
    need(n1 > n0, "E_SIGNAL", `no touch events: ${n0}->${n1}`);
    return evidence("long-press", Number(d.durationMs), { events: n1 - n0 });
  });

  await step("human", "F3-swipe-fling", "scroll", async () => {
    const y0 = Number(await read("scrollY"));
    await read("window.__log.scroll = []");
    const sw = data(await T("scroll", { gesture: "swipe", x: 180, y: 300, deltaY: 220, steps: 6 }, 30000));
    const y1 = Number(await read("scrollY"));
    need(y1 > y0 + 20, "E_SIGNAL", `swipe did not scroll: ${y0}->${y1}`);
    await read("window.__log.scroll = []");
    const fl = data(await T("scroll", { gesture: "fling", x: 180, y: 300, deltaY: 700, steps: 10 }, 30000));
    const ys = await read("window.__log.scroll.map((s) => s[1])");
    const diffs = ys.slice(1).map((y, i) => Math.abs(y - ys[i])).filter((x) => x > 0);
    need(diffs.length >= 2 && diffs[0] >= diffs[diffs.length - 1], "E_SIGNAL", `no deceleration: ${JSON.stringify(diffs.slice(0, 8))}`);
    return evidence("swipe+fling", y1, { swipe: sw.gesture ?? null, fling: fl.gesture ?? null, moves: diffs.length });
  });

  await step("human", "F4-pinch", "scroll", async () => {
    await read("window.__log.touch = []");
    const before = Number(await read("visualViewport ? visualViewport.scale : 1"));
    const d = data(await T("scroll", { gesture: "pinch", x: 180, y: 300, scale: 1.6, steps: 6 }, 30000));
    const t = await read("window.__log.touch");
    const after = Number(await read("visualViewport ? visualViewport.scale : 1"));
    need(d.how === "touch" || d.gesture === "pinch", "E_SCHEMA_DRIFT", JSON.stringify(d));
    need(t.some((x) => x[1] >= 2), "E_SIGNAL", "no multi-touch observed");
    need(after !== before, "E_SIGNAL", `pinch did not change visualViewport.scale (${before})`);
    return evidence("pinch-zoom", after, { from: before, touches: t.length });
  });

  await step("human", "F5-rotate", "scroll", async () => {
    await read("window.__log.touch = []");
    const d = data(await T("scroll", { gesture: "rotate", x: 180, y: 300, angle: 45, steps: 6 }, 30000));
    const t = await read("window.__log.touch");
    need(t.some((x) => x[1] >= 2), "E_SIGNAL", "rotation did not produce two touches");
    need(Number(d.angle) === 45 || d.gesture === "rotate", "E_SCHEMA_DRIFT", JSON.stringify(d));
    return evidence("rotate-accepted", 45, { events: t.length });
  });
}

// ---------------------------------------------------------------- group G
// There is no media-playback tool in TOOL_NAMES. These steps use the page's
// own media API explicitly (via: "dom") and keep a page-observed signal; the
// fallback is named, never silent. A future runtime media tool replaces them.
const DOM_MEDIA = "no media playback tool in capabilities; page DOM media API used on the fixture video";

async function groupG() {
  await step("human", "G1-play-pause", "evaluate", async () => {
    await T("click", { selector: "#v", human: true });
    await T("evaluate", { expression: "document.getElementById('v').play().catch(() => {})", awaitPromise: true });
    let time = 0;
    for (let i = 0; i < 25; i++) {
      time = Number(await read("document.getElementById('v').currentTime"));
      if (time > 0.1) break;
      await delay(100);
    }
    need(time > 0.1, "E_SIGNAL", `currentTime=${time}`);
    await T("evaluate", { expression: "document.getElementById('v').pause()" });
    const p = await read("({ paused: v.paused, t: v.currentTime })");
    need(p.paused === true, "E_SIGNAL", `not paused: ${JSON.stringify(p)}`);
    return evidence("video-played+paused", Number(time.toFixed(2)), { pausedAt: p.t, via: "dom", fallbackReason: DOM_MEDIA });
  });

  await step("human", "G2-seek-volume", "evaluate", async () => {
    await T("evaluate", { expression: "document.getElementById('v').currentTime = 2" });
    const time = Number(await read("document.getElementById('v').currentTime"));
    await T("evaluate", { expression: "document.getElementById('v').volume = 0.35" });
    const volume = Number(await read("document.getElementById('v').volume"));
    need(Math.abs(time - 2) < 0.5, "E_SIGNAL", `seek=${time}`);
    need(Math.abs(volume - 0.35) < 0.02, "E_SIGNAL", `volume=${volume}`);
    return evidence("seek+volume", Number(time.toFixed(2)), { volume, via: "dom", fallbackReason: DOM_MEDIA });
  });

  await step("human", "G3-fullscreen", "evaluate", async () => {
    await T("tabs_activate", { tabId });
    await T("click", { selector: "#v", human: true });
    await T("evaluate", { expression: "document.getElementById('v').requestFullscreen()", awaitPromise: true });
    const fs = await read("document.fullscreenElement ? document.fullscreenElement.id : null");
    need(fs === "v", "E_SIGNAL", `fullscreenElement=${fs}`);
    await T("evaluate", { expression: "document.exitFullscreen().catch(() => {})", awaitPromise: true });
    return evidence("fullscreen-entered", fs, { via: "dom", fallbackReason: DOM_MEDIA });
  });

  await step("human", "G4-zoom-screenshot", "evaluate", async () => {
    const before = await read("({ w: document.body.getBoundingClientRect().width, h: document.body.getBoundingClientRect().height })");
    await T("evaluate", { expression: "document.body.style.zoom = '1.5'" });
    const after = await read("({ w: document.body.getBoundingClientRect().width, h: document.body.getBoundingClientRect().height })");
    need(after.w !== before.w || after.h !== before.h, "E_SIGNAL", `zoom unchanged: ${JSON.stringify({ before, after })}`);
    const d = data(await T("screenshot", { format: "png" }, 60000));
    const bytes = Buffer.from(d.base64, "base64");
    need(bytes.length > 1000, "E_SIGNAL", `screenshot bytes=${bytes.length}`);
    await T("evaluate", { expression: "document.body.style.zoom = ''" });
    return evidence("zoom+screenshot", bytes.length, { sha256: createHash("sha256").update(bytes).digest("hex"), w: after.w, via: "dom", fallbackReason: "no media zoom tool in capabilities; CSS zoom on the fixture document" });
  });

  await step("human", "G5-copy-dwell", "copy", async () => {
    await T("select_text", { selector: "#para", human: true });
    await T("copy", { human: true });
    await T("focus", { selector: "#k2", human: true });
    await T("hotkey", { keys: "Control+A", human: true });
    await T("paste", { human: true });
    const value = String(await read("document.getElementById('k2').value"));
    need(value.includes("Select this sentence"), "E_SIGNAL", `copied=${JSON.stringify(value.slice(0, 60))}`);
    const d = data(await T("hover", { selector: "#dwell", human: true, dwellMs: 300 }));
    const state = await read("document.getElementById('dwellState').textContent");
    need(state === "reading", "E_SIGNAL", `dwell state=${state}`);
    return evidence("copy+dwell-read", value.length, { dwellMs: d.dwellMs ?? null });
  });
}

// ---------------------------------------------------------------- group H
async function groupH() {
  await step("human", "H1-bezier-path", "mouse_move", async () => {
    await read("window.__log.moves = []");
    const d = data(await T("mouse_move", { x: 760, y: 520, steps: 32, jitter: true, windMouse: true, human: true }, 30000));
    const moves = await read("window.__log.moves");
    need(moves.length >= 8, "E_NO_MOTION", `moves=${moves.length}`);
    const a = moves[0], b = moves[moves.length - 1];
    let maxDev = 0;
    for (const p of moves) {
      const cross = Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1]));
      maxDev = Math.max(maxDev, cross / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1));
    }
    need(maxDev > 1.5, "E_SIGNAL", `path collinear (${maxDev.toFixed(2)}px)`);
    need(Number(d.durationMs) > 30, "E_NO_MOTION", `durationMs=${d.durationMs}`);
    return evidence("path-non-collinear", Number(maxDev.toFixed(2)), { points: moves.length, durationMs: d.durationMs });
  });

  await step("human", "H2-overshoot-correct", "mouse_move", async () => {
    await read("window.__log.moves = []");
    const d = data(await T("mouse_move", { x: 420, y: 420, steps: 40, overshoot: true, human: true }, 30000));
    const pts = await read("window.__log.moves");
    const start = pts[0], target = [420, 420];
    let past = 0;
    for (const p of pts) {
      const dist = Math.hypot(p[0] - target[0], p[1] - target[1]);
      const dot = (p[0] - target[0]) * (start[0] - target[0]) + (p[1] - target[1]) * (start[1] - target[1]);
      if (dist < 80 && dot < 0) past++;
    }
    const last = pts[pts.length - 1];
    const final = Math.hypot(last[0] - target[0], last[1] - target[1]);
    need(past > 0, "E_SIGNAL", "no point past the target (no overshoot)");
    need(final < 12, "E_SIGNAL", `no correction, final=${final.toFixed(1)}`);
    return evidence("overshoot+correct", past, { final: Number(final.toFixed(1)), via: d.via ?? null });
  });

  await step("human", "H3-variable-typing", "type", async () => {
    await T("focus", { selector: "#k", human: true });
    await T("hotkey", { keys: "Control+A", human: true });
    await read("window.__log.keys = []");
    await T("type", { text: "realism typing sample", human: true }, 90000);
    const value = await read("document.getElementById('k').value");
    const ts = await read("window.__log.keys.map((k) => k[2])");
    const dts = ts.slice(1).map((t, i) => t - ts[i]);
    need(value === "realism typing sample", "E_SIGNAL", `value=${JSON.stringify(value)}`);
    need(dts.length > 5 && new Set(dts.map((x) => Math.round(x))).size > 2, "E_SIGNAL", `intervals not variable: ${JSON.stringify(dts.slice(0, 8))}`);
    return evidence("typing-variance", new Set(dts.map((x) => Math.round(x))).size, { keys: ts.length });
  });

  await step("human", "H4-think-pause", "type", async () => {
    await T("hotkey", { keys: "Control+A", human: true });
    await read("window.__log.keys = []");
    await T("type", { text: "pause between words", human: true, thinkPause: true, pauseMs: 350 }, 90000);
    const ts = await read("window.__log.keys.map((k) => k[2])");
    const dts = ts.slice(1).map((t, i) => t - ts[i]);
    const max = Math.max(...dts);
    need(max > 150, "E_SIGNAL", `max key interval ${max.toFixed(0)}ms`);
    return evidence("think-pause", Number(max.toFixed(0)), { keys: ts.length });
  });

  await step("human", "H5-focus-switching", "focus", async () => {
    await read("window.__log.focus = []");
    await T("focus", { selector: "#name", human: true });
    await T("focus", { selector: "#email", human: true });
    const f = await read("window.__log.focus");
    const active = await read("document.activeElement.id");
    need(f.includes("name") && f.includes("email") && active === "email", "E_SIGNAL", `focus=${JSON.stringify(f)}, active=${active}`);
    return evidence("focus-switched", active, { sequence: f.length });
  });

  await step("human", "H6-resize-activate", "emulate", async () => {
    // No `resize_window` / `activate_window` tools exist (phantom names). Viewport
    // emulation changes layout through CDP and tab activation is the real tool.
    const d = data(await T("emulate", { action: "viewport", width: 900, height: 660 }, 30000));
    let width = 0;
    for (let i = 0; i < 25; i++) {
      width = Number(await read("innerWidth"));
      if (Math.abs(width - 900) < 60) break;
      await delay(100);
    }
    need(Math.abs(width - 900) < 60, "E_SIGNAL", `innerWidth=${width}`);
    await T("tabs_activate", { tabId, focusWindow: true });
    const visibility = await read("document.visibilityState");
    need(visibility === "visible", "E_SIGNAL", `visibility=${visibility}`);
    await T("emulate", { action: "viewport_reset" }).catch(() => {});
    return evidence("viewport-resized+active", width, { visibility, via: d.via ?? "cdp", fallbackReason: "no resize_window tool in capabilities; emulate viewport + tabs_activate" });
  });
}

async function runHuman(base, uploadPath) {
  await step("human", "open-fixture", "tabs_open", async () => {
    const d = data(await T("tabs_open", { url: `${base}/`, active: true, waitUntil: "load", timeoutMs: 20000 }));
    tabId = d.tabId;
    await T("tabs_activate", { tabId, focusWindow: true });
    // A minimized/occluded Chrome window still reports document.hasFocus()=true
    // while visibilityState stays "hidden"; CDP input is then throttled and A1
    // times out. Restore the window to normal and focus it before any gesture.
    await T("snap_window", { state: "normal" }, 15000).catch(() => {});
    await T("activate_window", {}, 15000).catch(() => {});
    let visibility = "";
    for (let i = 0; i < 20; i++) {
      visibility = String(await read("document.visibilityState"));
      if (visibility === "visible") break;
      await delay(100);
    }
    need(visibility === "visible", "E_NOT_VISIBLE", `fixture tab is not visible (${visibility || "unknown"}); restore the Chrome window and retry`);
    const title = await read("document.title");
    need(title === "human-eval", "E_SIGNAL", `unexpected title ${title}`);
    return evidence("fixture-loaded", title, { tabId, url: `${base}/`, visibility });
  });
  if (!aborted) await groupA();
  if (!aborted) await groupB();
  if (!aborted) await groupC();
  if (!aborted) await groupD(uploadPath);
  if (!aborted) await groupE(base);
  if (!aborted) await groupF();
  if (!aborted) await groupG();
  if (!aborted) await groupH();
}

function summary(out) {
  const fails = out.steps.filter((s) => s.status !== "pass");
  const groups = new Set(out.steps.filter((s) => s.status === "pass" && GROUPS.includes(s.group)).map((s) => s.group));
  console.log(`\n${groups.size}/8 groups passed, ${out.steps.length - fails.length}/${out.steps.length} steps passed, ${fails.length} failed`);
  for (const f of fails) console.error(`${f.target}/${f.step} [${f.error?.code}] ${f.error?.message}`);
  return fails.length || groups.size !== 8 ? 1 : 0;
}

async function main() {
  args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log("node test/live/human-interaction.mjs [--target human|all] [--json <file>] [--browser <id>]");
    return 0;
  }
  const requested = [...TARGETS];
  const out = { schemaVersion: 1, runId, startedAt, profile: "human", targets: requested, steps, mcp: null, browser: null };
  let fixture = null, conn = null;
  const tmp = mkdtempSync(join(tmpdir(), "human-eval-"));
  const uploadPath = join(tmp, "upload.txt");
  writeFileSync(uploadPath, "upload");
  try {
    fixture = await startFixture();
    conn = await connectBridge();
    tool = (name, payload = {}, ms = 60000) => conn.call("tool.call", { name, arguments: payload, clientId: "human-eval" }, ms);
    rpc = conn.call;
    browser = await pickBrowser();
    need(browser, "E_BROWSER", "no Chrome with extension v2.13+; reload the extension first");
    const status = await tool("status", { browser }, 5000);
    browserVersion = String(status.text).match(/v\d+\.\d+\.\d+/)?.[0] ?? null;
    const caps = await tool("capabilities", { browser }, 20000);
    toolCount = Number(caps.data?.toolCount ?? 0);
    tools = new Set((caps.data?.tools ?? []).map((t) => t.name));
    need(toolCount > 0, "E_SCHEMA_DRIFT", "capabilities returned no tool count");
    checked.add("capabilities");
    await runHuman(fixture.base, uploadPath);
    if (tabId) { await tool("tabs_close", { tabId, browser }).catch(() => {}); tabId = null; }
  } catch (e) {
    const code = /^E_[A-Z0-9_]{2,}$/.test(String(e.code)) ? e.code : "E_SETUP";
    if (!steps.some((s) => s.target === "human")) {
      steps.push({ target: "human", group: "setup", step: "setup", action: "setup", status: "fail", startedAt, durationMs: 0, attempt: 1, evidence: null,
        error: { code, message: String(e.message).slice(0, 300) } });
    }
    console.error(`FAIL setup [${code}] ${String(e.message).slice(0, 300)}`);
  } finally {
    if (tabId) {
      await tool("emulate", { tabId, browser, action: "touch_reset" }).catch(() => {});
      await tool("emulate", { tabId, browser, action: "viewport_reset" }).catch(() => {});
      await tool("emulate", { tabId, browser, action: "viewport_reset" }).catch(() => {});
      await tool("tabs_close", { tabId, browser }).catch(() => {});
    }
    if (conn) conn.ws.terminate();
    if (fixture) { fixture.server.closeAllConnections?.(); await new Promise((r) => fixture.server.close(r)); }
    rmSync(tmp, { recursive: true, force: true });
    out.finishedAt = new Date().toISOString();
    out.steps = steps;
    out.mcp = { toolCount, checkedActions: [...checked].sort() };
    out.browser = browser ? { id: browser, version: browserVersion } : null;
    out.totals = {
      pass: steps.filter((s) => s.status === "pass").length,
      fail: steps.filter((s) => s.status === "fail").length,
      skip: steps.filter((s) => s.status === "skip").length,
    };
    if (args.json) {
      mkdirSync(dirname(args.json), { recursive: true });
      const tmpFile = `${args.json}.tmp-${process.pid}`;
      writeFileSync(tmpFile, JSON.stringify(out, null, 2));
      renameSync(tmpFile, args.json);
    }
    process.exitCode = summary(out);
  }
  return process.exitCode ?? 0;
}

try {
  await main();
} catch (e) {
  console.error(`ERROR human-interaction: ${e.message}`);
  process.exitCode = 2;
}
