// test/live/forms.mjs — live evidence cho T53 (advanced forms)
//
// Chay: node test/live/forms.mjs
// Yeu cau: Chrome dang chay extension (>= v2.13) + bridge ws://127.0.0.1:18760.
//
// LUU Y: build dang load trong Chrome la v2.15 (main). Cac thay doi cua nhanh
// feat/t53-forms CHUA duoc load, nen script tach ro:
//   PASS    = hanh vi co that tren build dang chay
//   PARTIAL = build dang chay thieu duong moi (co bang chung cu the)
//   FAIL    = hanh vi co that nhung sai
// Khong bao gio danh dau PARTIAL la PASS.

import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { createServer } from "node:http";
import { resolveMcpRuntime } from "../../scripts/mcp-dir.mjs";
import { isSupportedExtensionStatus, compareExtensionStatus } from "./version.mjs";

const APP_PORT = 5193;
const APP_URL = `http://127.0.0.1:${APP_PORT}/`;
const HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>T53 forms</title>
<style>body{font:16px sans-serif;margin:24px} #column{min-height:60px;border:1px dashed #888;margin-top:8px}</style>
</head><body><main>
  <label>Name <input id="name" type="text"></label>
  <label>Date <input id="date" type="date"></label>
  <label>Time <input id="time" type="time"></label>
  <label>Note <div id="editor" contenteditable="true" style="border:1px solid #ccc">seed</div></label>
  <label>Docs <input id="docs" type="file" multiple></label>
  <label>Paste <input id="pastebox" type="text"></label>
  <div id="card" draggable="true" style="border:1px solid #444;padding:8px;width:120px">card</div>
  <div id="column">drop here</div>
  <pre id="log">[]</pre>
</main>
<script>
window.__ev = { name: [], date: [], time: [], editor: [], pastebox: [], drag: [] };
const bind = (id, key) => {
  const el = document.getElementById(id);
  for (const t of ['beforeinput', 'input', 'change', 'blur', 'paste']) {
    el.addEventListener(t, (e) => { window.__ev[key].push(e.type); });
  }
};
bind('name', 'name'); bind('date', 'date'); bind('time', 'time');
bind('editor', 'editor'); bind('pastebox', 'pastebox');
const column = document.getElementById('column');
document.getElementById('card').addEventListener('dragstart', () => window.__ev.drag.push('dragstart'));
column.addEventListener('dragenter', (e) => { e.preventDefault(); window.__ev.drag.push('dragenter'); });
column.addEventListener('dragover', (e) => { e.preventDefault(); window.__ev.drag.push('dragover'); });
column.addEventListener('drop', (e) => {
  e.preventDefault();
  window.__ev.drag.push('drop:' + (e.dataTransfer ? e.dataTransfer.getData('text/plain') : ''));
});
setInterval(() => { document.getElementById('log').textContent = JSON.stringify(window.__ev); }, 100);
</script></body></html>`;

const server = createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(HTML);
});
await new Promise((r) => server.listen(APP_PORT, "127.0.0.1", r));

const tmp = mkdtempSync(join(tmpdir(), "opencode-t53-"));
const fileA = join(tmp, "a.txt");
const fileB = join(tmp, "b.txt");
writeFileSync(fileA, "alpha");
writeFileSync(fileB, "beta");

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
      m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
    }
  }
});
await new Promise((r, j) => {
  ws.on("open", r);
  ws.on("error", (e) => {
    console.error("bridge error", e.message);
    process.exit(1);
  });
});
ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "forms-live" } }));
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
const tool = (name, args = {}, ms = 60000) => call("tool.call", { name, arguments: args, clientId: "forms-live" }, ms);

const rows = [];
const record = (name, status, detail) => {
  rows.push({ name, status, detail });
  console.log(`${status.padEnd(7)} ${name} ${detail ? JSON.stringify(detail).slice(0, 200) : ""}`);
};
/** PASS chi khi fn() tra ve detail; throw => FAIL. */
const pass = async (name, fn) => {
  const t = Date.now();
  try {
    const detail = await fn();
    record(name, "PASS", { ...detail, ms: Date.now() - t });
  } catch (e) {
    record(name, "FAIL", { error: e.message });
  }
};
const partial = (name, detail) => record(name, "PARTIAL", detail);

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
  console.error("Khong thay browser chay extension v2.13+. Reload extension truoc.");
  server.close();
  rmSync(tmp, { recursive: true, force: true });
  process.exit(1);
}
const status = await tool("status", { browser });
const versionText = String(status.text).split("\n")[0];
console.log("browser", browser, "|", versionText);

const read = (expression) => tool("evaluate", { tabId, browser, expression }).then((r) => r.data.value);
let tabId = null;

try {
  await pass("open fixture", async () => {
    const r = await tool("tabs_open", { url: APP_URL, active: false, browser, waitUntil: "load", timeoutMs: 20000 });
    tabId = r.data.tabId;
    return { tabId, url: APP_URL };
  });

  await pass("set_value text input", async () => {
    const r = await tool("set_value", { tabId, browser, selector: "#name", value: "Nguyen" });
    const value = await read("document.querySelector('#name').value");
    if (value !== "Nguyen") throw new Error(`value=${JSON.stringify(value)}`);
    return { applied: r.data.applied, mismatch: r.data.mismatch ?? null };
  });

  await pass("set_value date: browser accepted + input/change", async () => {
    await read("window.__ev.date = []");
    const r = await tool("set_value", { tabId, browser, selector: "#date", value: "2026-10-25" });
    const state = await read(
      "({ value: document.querySelector('#date').value, events: window.__ev.date.slice() })",
    );
    if (state.value !== "2026-10-25") throw new Error(`date value=${JSON.stringify(state.value)}`);
    for (const ev of ["input", "change"]) {
      if (!state.events.includes(ev)) throw new Error(`missing ${ev}: ${JSON.stringify(state.events)}`);
    }
    return { applied: r.data.applied ?? null, events: state.events };
  });

  await pass("upload_file: 2 files land in FileList", async () => {
    const r = await tool("upload_file", { tabId, browser, selector: "#docs", files: [fileA, fileB] });
    const files = await read(
      "Array.from(document.querySelector('#docs').files).map((f) => ({ name: f.name, size: f.size }))",
    );
    if (!Array.isArray(files) || files.length !== 2) throw new Error(`FileList=${JSON.stringify(files)}`);
    const names = files.map((f) => f.name).sort();
    if (names.join(",") !== "a.txt,b.txt") throw new Error(`names=${JSON.stringify(names)}`);
    if (files.reduce((n, f) => n + f.size, 0) !== 9) throw new Error(`sizes=${JSON.stringify(files)}`);
    return { count: files.length, names, dataCount: r.data.count ?? r.data.files?.length ?? null };
  });

  await pass("fill_form text + time (installed build)", async () => {
    const r = await tool("fill_form", {
      tabId,
      browser,
      fields: [
        { selector: "#name", value: "Tran" },
        { selector: "#time", value: "09:30" },
      ],
    });
    const state = await read(
      "({ name: document.querySelector('#name').value, time: document.querySelector('#time').value })",
    );
    if (state.name !== "Tran" || state.time !== "09:30") throw new Error(`state=${JSON.stringify(state)}`);
    return { okCount: r.data.okCount, total: r.data.total, allOk: r.data.allOk ?? null, ...state };
  });

  // ---- Duong moi cua T53: build dang chay la v2.15 nen chi co the chung minh
  //      khoang trong, khong duoc danh dau PASS.
  {
    const before = await read("document.querySelector('#editor').textContent");
    await read("window.__ev.editor = []");
    const r = await tool("set_value", { tabId, browser, selector: "#editor", value: "noi dung moi" }).catch((e) => ({
      error: e.message,
    }));
    const after = await read("({ text: document.querySelector('#editor').textContent, events: window.__ev.editor.slice() })");
    const valueOk = after.text === "noi dung moi";
    const missing = ["beforeinput", "blur"].filter((ev) => !after.events.includes(ev));
    if (valueOk && missing.length === 0) {
      record("set_value contenteditable", "PASS", { before, text: after.text, events: after.events, path: r?.data?.path });
    } else {
      partial("set_value contenteditable", {
        reason: valueOk
          ? `value duoc set nhung thieu ${missing.join("+")} (build v2.15 dung el.textContent, khong phai insert that)`
          : "value khong duoc set",
        before,
        text: after.text,
        events: after.events,
        missingEvents: missing,
        toolError: r?.error ?? null,
        note: "branch feat/t53-forms: select-all + Input.insertText + change/blur + assert (unit: forms.test.mjs)",
      });
    }
  }

  {
    await read("window.__ev.drag = []");
    const r = await tool("click", { tabId, browser, selector: "#card", dragTo: "#column" }).catch((e) => ({
      error: e.message,
    }));
    const log = await read("window.__ev.drag.slice()");
    if (r?.data?.via === "drag" && log.some((x) => x.startsWith("drop:"))) {
      record("click dragTo", "PASS", { via: r.data.via, log });
    } else {
      partial("click dragTo", {
        reason: "build v2.15 khong biet 'dragTo' (via=" + String(r?.data?.via ?? "error") + ")",
        dragLog: log,
        toolError: r?.error ?? null,
        note: "branch: bounded DragEvent+DataTransfer, E_UNSUPPORTED neu dragover khong preventDefault (unit: forms.test.mjs)",
      });
    }
  }

  {
    await read("window.__ev.pastebox = []");
    await read("document.querySelector('#pastebox').value = ''");
    const r = await tool("type", { tabId, browser, selector: "#pastebox", text: "pasted-live", paste: true }).catch((e) => ({
      error: e.message,
    }));
    const state = await read("({ value: document.querySelector('#pastebox').value, events: window.__ev.pastebox.slice() })");
    if (r?.data?.via === "paste" && state.events.includes("paste")) {
      record("type paste", "PASS", { via: r.data.via, value: state.value, events: state.events });
    } else {
      partial("type paste", {
        reason: "build v2.15 bo qua 'paste' (via=" + String(r?.data?.via ?? "error") + ")",
        value: state.value,
        events: state.events,
        toolError: r?.error ?? null,
        note: "branch: ClipboardEvent+DataTransfer, insert bang Input.insertText, khong clipboard permission",
      });
    }
  }

  // Truoc T53: gia tri date sai bi browser xoa am tham. Ghi lai bang chung.
  {
    const r = await tool("set_value", { tabId, browser, selector: "#date", value: "2026-02-30" }).catch((e) => ({
      error: e.message,
      code: e.code ?? (/E_[A-Z_]+/.exec(e.message)?.[0] ?? null),
    }));
    const value = await read("document.querySelector('#date').value");
    if (r?.code === "E_BAD_ARGS") {
      record("invalid date rejected", "PASS", { code: r.code, value });
    } else {
      partial("invalid date rejected", {
        reason: "build v2.15 khong validate: browser xoa value nhung tool van tra ve",
        reportedApplied: r?.data?.applied ?? null,
        reportedMismatch: r?.data?.mismatch ?? null,
        browserValue: value,
        note: "branch: E_BAD_ARGS + field truoc/sau khi set (unit: forms.test.mjs)",
      });
    }
    await tool("set_value", { tabId, browser, selector: "#date", value: "2026-10-25" }).catch(() => {});
  }
} catch (e) {
  console.error("FATAL", e.message);
} finally {
  if (tabId) {
    await tool("release", { browser }).catch(() => {});
    await tool("tabs_close", { tabId, browser }).catch((e) => console.error("close failed:", e.message));
  }
  ws.terminate();
  await new Promise((r) => server.close(r));
  rmSync(tmp, { recursive: true, force: true });
  const fails = rows.filter((r) => r.status === "FAIL").length;
  const partials = rows.filter((r) => r.status === "PARTIAL").length;
  const passes = rows.filter((r) => r.status === "PASS").length;
  console.log(`\n${passes} passed, ${partials} partial (not present in loaded build), ${fails} failed`);
  process.exit(fails ? 1 : 0);
}
