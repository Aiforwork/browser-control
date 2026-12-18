// test/live/dev-server.mjs — smoke test tren app that http://127.0.0.1:5173/
//
// Chay: node test/live/dev-server.mjs [url]
// Chi dung tab scratch do script tao; dong tab khi xong.
//
// Script nay di qua bridge dang chay (khong tao bridge moi) va goi thang
// tool.call de test duoc ca action moi (upload_file, handle_dialog) ma MCP
// surface cu chua map.

import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { existsSync, writeFileSync, mkdirSync } from "node:fs";
import { resolveMcpRuntime } from "../../scripts/mcp-dir.mjs";

const MCP_DIR = resolveMcpRuntime();
const wsPath = join(MCP_DIR, "node_modules", "ws", "index.js");
if (!existsSync(wsPath)) {
  console.error(`Cannot find ws at ${wsPath}. Set OPENCODE_CHROME_MCP_DIR.`);
  process.exit(2);
}
const { default: WebSocket } = await import(pathToFileURL(wsPath).href);

const APP_URL = process.argv[2] ?? "http://127.0.0.1:5173/";
const BRIDGE = process.env.OPENCODE_CHROME_WS ?? "ws://127.0.0.1:18760";
const CLIENT_ID = "live-devtest";

const rows = [];
const add = (name, status, detail = "", ms = null) => rows.push({ name, status, detail, ms });

const ws = new WebSocket(BRIDGE);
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
ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "opencode-chrome-mcp", name: "live-devtest" } }));

function rpc(method, params = {}, timeoutMs = 60000) {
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
const tool = (name, args = {}) => rpc("tool.call", { name, arguments: args, clientId: CLIENT_ID });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function step(name, fn) {
  const t = Date.now();
  console.log(`... ${name}`);
  try {
    const detail = await fn();
    add(name, "PASS", typeof detail === "string" ? detail : JSON.stringify(detail), Date.now() - t);
    console.log(`PASS ${name} (${Date.now() - t}ms)`);
    return detail;
  } catch (e) {
    add(name, "FAIL", e?.message || String(e), Date.now() - t);
    console.log(`FAIL ${name}: ${e?.message || e}`);
    return null;
  }
}

const browsers = await rpc("browsers").catch(() => []);
add("bridge", browsers.length ? "PASS" : "FAIL", `${browsers.length} browser: ${browsers.map((b) => `${b.label}(${b.id.slice(0, 8)})`).join(", ")}`);

// Chon browser dang chay extension v2 (co the con browser khac chua reload).
let target = null;
for (const b of browsers) {
  try {
    const s = await tool("status", { browser: b.id });
    if (/protocol v2/.test(String(s?.text))) {
      target = b;
      break;
    }
  } catch {
    /* browser chua san sang */
  }
}
if (!target) target = browsers[0];
add("target browser", target ? "PASS" : "FAIL", target ? `${target.label} (${target.id})` : "khong co browser");

if (!target) {
  report();
  process.exit(1);
}

let tabId = null;
await step("open scratch tab", async () => {
  const r = await tool("tabs_open", { url: APP_URL, active: false, browser: target.id, waitUntil: "load" });
  tabId = r?.data?.tabId;
  if (!tabId) throw new Error(JSON.stringify(r).slice(0, 200));
  return { tabId, url: r.data.url, waitedMs: r.data.waitedMs };
});

if (!tabId) {
  report();
  process.exit(1);
}

// ---------------------------------------------------------------- snapshot
let snapText = "";
await step("snapshot (cold)", async () => {
  const r = await tool("snapshot", { tabId, browser: target.id, maxNodes: 200 });
  snapText = r.text;
  return { nodes: r.data.count, shown: r.data.shown, gen: r.data.generation, mode: r.data.mode, chars: r.text.length };
});

await step("snapshot (warm)", async () => {
  const t = Date.now();
  const r = await tool("snapshot", { tabId, browser: target.id, maxNodes: 200, diff: true });
  return { ms: Date.now() - t, mode: r.data.mode, chars: r.text.length };
});

await step("snapshot preserves document order", async () => {
  const lines = snapText.split("\n").map((l) => l.trim());
  const textIdx = lines.map((l, i) => (l.startsWith("- text:") ? i : -1)).filter((i) => i >= 0);
  const buttonIdx = lines.map((l, i) => (l.startsWith("- button") ? i : -1)).filter((i) => i >= 0);
  if (!textIdx.length || !buttonIdx.length) throw new Error("khong thay ca text va button");
  const interspersed = textIdx.filter((i) => i < buttonIdx[buttonIdx.length - 1]).length;
  if (interspersed === 0) throw new Error("text nam sau toan bo button -> van sort interactive-first");
  return { textNodes: textIdx.length, buttons: buttonIdx.length, textBeforeLastButton: interspersed };
});

await step("snapshot pagination", async () => {
  const r = await tool("snapshot", { tabId, browser: target.id, maxNodes: 20, offset: 20 });
  if (r.data.shown !== 20) throw new Error(`shown=${r.data.shown}`);
  return { nextOffset: r.data.nextOffset, shown: r.data.shown };
});

// -------------------------------------------------------------------- find
let nameRef = null;
await step("find returns ref + path", async () => {
  const r = await tool("find", { tabId, browser: target.id, text: "Zoom in" });
  const m = /\[ref=(e\d+)\]/.exec(r.text);
  if (!m) throw new Error(r.text.slice(0, 200));
  nameRef = m[1];
  return { ref: nameRef, lines: r.text.split("\n").length };
});

await step("find rejects invalid regex without touching snapshot", async () => {
  const before = (await tool("snapshot", { tabId, browser: target.id, maxNodes: 5 })).data.generation;
  try {
    await tool("find", { tabId, browser: target.id, regex: "([" });
    throw new Error("phai loi");
  } catch (e) {
    if (!/E_BAD_ARGS|regex khong hop le/.test(e.message)) throw e;
  }
  const after = (await tool("snapshot", { tabId, browser: target.id, maxNodes: 5 })).data.generation;
  if (!(after > before)) throw new Error("snapshot generation khong doi");
  return { before, after };
});

// ------------------------------------------------------------------- click
await step("click by ref", async () => {
  const r = await tool("click", { tabId, browser: target.id, ref: nameRef });
  if (!r.data?.ref) throw new Error(JSON.stringify(r).slice(0, 200));
  return { via: r.data.via, ref: r.data.ref, tag: r.data.tag };
});

await step("click rejects stale ref", async () => {
  try {
    await tool("click", { tabId, browser: target.id, ref: "e99999999" });
    throw new Error("phai loi");
  } catch (e) {
    if (!/E_REF_NOT_FOUND|E_NEED_SNAPSHOT/.test(e.message)) throw e;
    return e.message.split("\n")[0];
  }
});

// -------------------------------------------------------------------- type
await step("type into a real input (clear + slowly)", async () => {
  await tool("evaluate", {
    tabId,
    browser: target.id,
    expression: `(() => { const i = document.createElement('input'); i.id='oc-typing'; i.setAttribute('aria-label','oc-typing'); document.body.append(i); return true; })()`,
  });
  const found = await tool("find", { tabId, browser: target.id, text: "oc-typing" });
  let ref = /\[ref=(e\d+)\]/.exec(found.text)?.[1];
  if (!ref) {
    const snap = await tool("snapshot", { tabId, browser: target.id, maxNodes: 300 });
    ref = /textbox "oc-typing" \[ref=(e\d+)\]/.exec(snap.text)?.[1];
  }
  if (!ref) throw new Error(`khong tim thay input: ${found.text.slice(0, 200)}`);
  const r = await tool("type", { tabId, browser: target.id, ref, text: "OCv2", clear: true, slowly: true, delayMs: 5 });
  const value = await tool("evaluate", {
    tabId,
    browser: target.id,
    expression: "document.querySelector('#oc-typing').value",
  });
  if (!String(value.data?.value ?? "").includes("OCv2")) throw new Error(`value=${JSON.stringify(value.data?.value)}`);
  return { chars: r.data.chars, via: r.data.via, value: value.data.value };
});

// --------------------------------------------------------------- wait_for
await step("wait_for selector (visible)", async () => {
  const r = await tool("wait_for", { tabId, browser: target.id, selector: "body", timeoutMs: 4000 });
  if (r.data.elapsedMs > 3500) throw new Error(`elapsed=${r.data.elapsedMs}`);
  return { elapsedMs: r.data.elapsedMs };
});

await step("wait_for timeout has code", async () => {
  try {
    await tool("wait_for", { tabId, browser: target.id, selector: "#khong-bao-gio-ton-tai", timeoutMs: 400 });
    throw new Error("phai timeout");
  } catch (e) {
    if (!/E_TIMEOUT/.test(e.message)) throw e;
    return e.message.split("\n")[0];
  }
});

// ----------------------------------------------------------------- dialog
await step("dialog is detected and handled", async () => {
  // alert() mo GIUA command la tinh huong that: renderer treo, input khong
  // tra loi. Extension phai bao E_DIALOG_OPEN (khong phai timeout chung).
  // Tab dang background nen setTimeout co the bi throttle ~1s -> cho 2s.
  await tool("evaluate", {
    tabId,
    browser: target.id,
    expression: "setTimeout(() => alert('oc-dialog-test'), 30); 'scheduled'",
  });
  await sleep(2000);

  let detected = null;
  try {
    await tool("click", { tabId, browser: target.id, x: 10, y: 10 });
  } catch (e) {
    detected = e.message;
  }

  let handled = null;
  try {
    if (!detected || !/E_DIALOG_OPEN/.test(detected)) {
      throw new Error(`khong bao dialog: ${detected ?? "khong loi"}`);
    }
    handled = await tool("handle_dialog", { tabId, browser: target.id, accept: true });
  } finally {
    // Neu dialog van con (test fail), reload de khong lam hong cac buoc sau.
    const ping = await Promise.race([
      tool("evaluate", { tabId, browser: target.id, expression: "1+1" }).then((r) => r).catch(() => null),
      sleep(4000).then(() => null),
    ]);
    if (!ping) await tool("navigate_reload", { tabId, browser: target.id, waitUntil: "domcontentloaded" }).catch(() => {});
  }

  const ok = await tool("evaluate", { tabId, browser: target.id, expression: "1+1" });
  if (ok.data?.value !== 2) throw new Error(`trang khong hoi phuc: ${JSON.stringify(ok.data?.value)}`);
  return { detected: detected.split("\n")[0], accepted: handled?.data?.accepted, after: ok.data.value };
});

// ----------------------------------------------------------------- upload
await step("upload_file sets input.files", async () => {
  const dir = "C:/Users/Admin/AppData/Local/Temp/opencode";
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "oc-upload.txt");
  writeFileSync(file, "hello from opencode v2");
  await tool("evaluate", {
    tabId,
    browser: target.id,
    expression: `(() => { const i = document.createElement('input'); i.type='file'; i.id='oc-upload'; i.setAttribute('aria-label','oc-file-input'); document.body.append(i); return true; })()`,
  });
  const found = await tool("find", { tabId, browser: target.id, text: "oc-file-input" });
  let ref = /\[ref=(e\d+)\]/.exec(found.text)?.[1];
  if (!ref) {
    const snap = await tool("snapshot", { tabId, browser: target.id, maxNodes: 300 });
    ref = /button "oc-file-input" \[ref=(e\d+)\]/.exec(snap.text)?.[1];
  }
  if (!ref) throw new Error(`khong tim thay input file: ${found.text.slice(0, 200)}`);
  const r = await tool("upload_file", { tabId, browser: target.id, ref, files: [file] });
  const name = await tool("evaluate", { tabId, browser: target.id, expression: "document.querySelector('#oc-upload')?.files?.[0]?.name ?? null" });
  if (name.data?.value !== "oc-upload.txt") throw new Error(`files[0]=${name.data?.value}`);
  return { files: r.data.files, seen: name.data.value };
});

// ------------------------------------------------------------- observability
await step("console has url:line when available", async () => {
  const r = await tool("console_messages", { tabId, browser: target.id, limit: 10 });
  return { count: r.data.count, sample: String(r.text).split("\n")[0]?.slice(0, 120) };
});

await step("network list does not crash on empty buffer", async () => {
  const r = await tool("network", { tabId, browser: target.id, action: "list", limit: 10 });
  return { count: r.data.count };
});

await step("screenshot jpeg", async () => {
  const r = await tool("screenshot", { tabId, browser: target.id, format: "jpeg", quality: 60 });
  if (!r.data?.bytes) throw new Error("khong co bytes");
  return { bytes: r.data.bytes };
});

await step("status reports v2 protocol and store", async () => {
  const r = await tool("status", {});
  if (!/protocol v2/.test(r.text)) throw new Error(r.text.slice(0, 200));
  return { store: r.data.store, version: r.data.version };
});

// multi-client isolation: hai clientId khac nhau tren cung tab
await step("multi-client ref isolation (live)", async () => {
  const A = (name, args) => rpc("tool.call", { name, arguments: args, clientId: "live-A" });
  const B = (name, args) => rpc("tool.call", { name, arguments: args, clientId: "live-B" });

  await A("evaluate", {
    tabId,
    browser: target.id,
    expression: `(() => { document.body.innerHTML=''; for (const id of ['alpha','zeta']) { const b=document.createElement('button'); b.id=id; b.textContent=id; b.onclick=()=>{window.__hit=id}; document.body.append(b); } window.__hit=null; return true; })()`,
  });
  const sa = await A("snapshot", { tabId, browser: target.id });
  const alphaRef = /button "alpha" \[ref=(e\d+)\]/.exec(sa.text)?.[1];
  if (!alphaRef) throw new Error(sa.text.slice(0, 200));

  // B chen nut moi len dau va snapshot; store cua A khong duoc doi.
  await B("evaluate", {
    tabId,
    browser: target.id,
    expression: `(() => { const b=document.createElement('button'); b.textContent='first'; b.id='first'; b.onclick=()=>{window.__hit='first'}; document.body.insertBefore(b, document.body.firstChild); return true; })()`,
  });
  const sb = await B("snapshot", { tabId, browser: target.id });
  const firstRef = /button "first" \[ref=(e\d+)\]/.exec(sb.text)?.[1];
  if (!firstRef) throw new Error(sb.text.slice(0, 200));

  await A("click", { tabId, browser: target.id, ref: alphaRef });
  await sleep(100);
  const hit = await A("evaluate", { tabId, browser: target.id, expression: "window.__hit" });
  if (hit.data?.value !== "alpha") throw new Error(`A click ref ${alphaRef} hit "${hit.data?.value}" (mong doi alpha)`);

  // Index 0 cua A van la alpha du B thay index 0 = first.
  await A("click", { tabId, browser: target.id, element_index: 0 });
  await sleep(100);
  const hit2 = await A("evaluate", { tabId, browser: target.id, expression: "window.__hit" });
  if (hit2.data?.value !== "alpha") throw new Error(`A index 0 hit "${hit2.data?.value}"`);
  return { alphaRef, firstRef, aHit: hit.data.value, aIndex0: hit2.data.value };
});

await tool("tabs_close", { tabId, browser: target.id }).catch(() => {});
report();

function report() {
  const w = Math.max(...rows.map((r) => r.name.length));
  console.log(`\nLive test: ${APP_URL} — ${new Date().toISOString()}`);
  console.log(`browser: ${target?.label ?? "?"} (${target?.id ?? "?"})\n`);
  for (const r of rows) {
    console.log(`${r.status}  ${r.name.padEnd(w)}  ${r.ms !== null ? `${String(r.ms).padStart(5)}ms  ` : "        "}${r.detail ?? ""}`);
  }
  const fails = rows.filter((r) => r.status === "FAIL").length;
  console.log(`\n${rows.length - fails}/${rows.length} passed, ${fails} failed`);
  try {
    ws.terminate();
  } catch {
    /* ignore */
  }
  process.exit(fails ? 1 : 0);
}
