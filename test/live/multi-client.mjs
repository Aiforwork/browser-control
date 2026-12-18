// test/live/multi-client.mjs — prove or disprove multi-IDE / multi-browser isolation.
//
// LIVE test: connects to the bridge the running MCP server already owns and
// pretends to be additional IDE clients. Only touches a scratch tab it creates.
//
// Run: node test/live/multi-client.mjs [ws://127.0.0.1:18760]

import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { resolveMcpRuntime } from "../../scripts/mcp-dir.mjs";

const MCP_DIR = resolveMcpRuntime();
const wsPath = join(MCP_DIR, "node_modules", "ws", "index.js");
if (!existsSync(wsPath)) {
  console.error(`Cannot find ws at ${wsPath}. Set OPENCODE_CHROME_MCP_DIR.`);
  process.exit(2);
}
const { default: WebSocket } = await import(pathToFileURL(wsPath).href);

const URL_ = process.argv[2] ?? "ws://127.0.0.1:18760";
const results = [];
const ok = (name, detail) => results.push({ name, status: "PASS", detail });
const bad = (name, detail) => results.push({ name, status: "FAIL", detail });
const info = (name, detail) => results.push({ name, status: "INFO", detail });

class Client {
  constructor(name) {
    this.name = name;
    this.nextId = 1;
    this.pending = new Map();
  }

  async connect() {
    this.ws = new WebSocket(URL_);
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("connect timeout")), 5000);
      this.ws.on("open", () => {
        clearTimeout(t);
        resolve();
      });
      this.ws.on("error", (e) => {
        clearTimeout(t);
        reject(e);
      });
    });
    this.ws.on("message", (raw) => {
      let m;
      try {
        m = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (m.id !== undefined && !m.method) {
        const p = this.pending.get(m.id);
        if (p) {
          this.pending.delete(m.id);
          m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
        }
      }
    });
    this.ws.send(
      JSON.stringify({
        jsonrpc: "2.0",
        method: "hello",
        params: { client: "opencode-chrome-mcp", kind: "test-client", name: this.name, pid: process.pid },
      }),
    );
    return this;
  }

  request(method, params = {}, timeoutMs = 60000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`timeout ${timeoutMs}ms (${method})`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(t);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(t);
          reject(e);
        },
      });
      this.ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    });
  }

  tool(name, args = {}) {
    // clientId mo phong bridge v2 gan cho tung IDE. Bridge cu (dang chay) van
    // forward nguyen params, nen test nay chay duoc truoc khi restart MCP.
    return this.request("tool.call", { name, arguments: args, clientId: this.name });
  }

  close() {
    try {
      this.ws.close();
    } catch {
      /* ignore */
    }
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tabIds = (text) => [...String(text).matchAll(/tabId=(\d+)/g)].map((m) => m[1]).sort().join(",");

async function main() {
  const A = await new Client("ide-A").connect();
  const B = await new Client("ide-B").connect();
  info("connected", "two independent MCP clients attached to the same bridge");

  const [la, lb] = await Promise.all([A.request("browsers"), B.request("browsers")]);
  const browsers = Array.isArray(la) ? la : [];
  if (JSON.stringify(la.map((b) => b.id).sort()) === JSON.stringify((lb ?? []).map((b) => b.id).sort())) {
    ok("both IDEs see the same browser list", la.map((b) => `${b.id}=${b.label}`).join(", "));
  } else {
    bad("both IDEs see the same browser list", JSON.stringify({ la, lb }).slice(0, 300));
  }

  const N = 20;
  const t0 = Date.now();
  const settled = await Promise.allSettled(
    Array.from({ length: N }, (_, i) => (i % 2 ? A : B).tool("tabs_list")),
  );
  const failed = settled.filter((s) => s.status === "rejected");
  if (failed.length === 0) ok("20 concurrent calls from 2 IDEs", `${N}/${N} ok in ${Date.now() - t0}ms`);
  else bad("20 concurrent calls from 2 IDEs", `${failed.length}/${N} failed`);

  // Per-browser routing: compare the FULL tab-id set, not a string prefix.
  if (browsers.length >= 2) {
    const sets = {};
    for (const b of browsers) {
      try {
        sets[b.id] = tabIds((await A.tool("tabs_list", { browser: b.id }))?.text);
      } catch (e) {
        sets[b.id] = `ERROR:${e.message}`;
      }
    }
    const values = Object.values(sets);
    if (new Set(values).size === values.length && values.every((v) => v && !v.startsWith("ERROR"))) {
      ok("browser= routes to distinct instances", Object.entries(sets).map(([k, v]) => `${k.slice(0, 8)}=[${v}]`).join(" "));
    } else {
      bad("browser= routes to distinct instances", JSON.stringify(sets));
    }
  } else {
    info("multi-browser", `only ${browsers.length} browser(s) connected`);
  }

  // Pick ONE browser explicitly so the whole scenario stays in it.
  const target = browsers[0];
  if (!target) {
    bad("scratch tab", "no browser connected");
    return report();
  }
  const browser = target.id;

  const opened = await A.tool("tabs_open", { url: "about:blank", active: false, browser });
  const tabId = opened?.data?.tabId;
  if (!tabId) {
    bad("scratch tab", `could not open: ${JSON.stringify(opened).slice(0, 200)}`);
    return report();
  }
  info("scratch tab", `tabId=${tabId} in ${target.label}`);

  // Build DOM without nested quote escaping (this was a bug in the first draft).
  await A.tool("evaluate", {
    tabId,
    browser,
    expression: `(() => {
      document.body.innerHTML = '';
      const h = document.createElement('h1'); h.textContent = 'scratch'; document.body.append(h);
      for (const id of ['alpha','beta','gamma']) {
        const b = document.createElement('button');
        b.id = id; b.textContent = id[0].toUpperCase() + id.slice(1);
        b.onclick = () => { window.__hit = id; };
        document.body.append(b);
      }
      const p = document.createElement('p'); p.textContent = 'filler'; document.body.append(p);
      window.__hit = null;
      return document.body.innerHTML.length;
    })()`,
  });

  const snapA = (await A.tool("snapshot", { tabId, browser }))?.text;
  const alphaRef = /button "Alpha" \[ref=(e\d+)\]/.exec(snapA)?.[1];
  info("IDE-A snapshot", alphaRef ? `Alpha = ${alphaRef}` : "(Alpha not found)");

  // IDE-B mutates the page and takes its own snapshot. The extension keeps ONE
  // snapshot store per tab, shared by every client.
  await B.tool("evaluate", {
    tabId,
    browser,
    expression: `(() => {
      const b = document.createElement('button');
      b.id = 'zeta'; b.textContent = 'Zeta';
      b.onclick = () => { window.__hit = 'zeta'; };
      document.body.insertBefore(b, document.body.firstChild);
      return 'ok';
    })()`,
  });
  const snapB = (await B.tool("snapshot", { tabId, browser }))?.text;
  const zetaRef = /button "Zeta" \[ref=(e\d+)\]/.exec(snapB)?.[1];
  info("IDE-B snapshot", zetaRef ? `Zeta = ${zetaRef}` : "(Zeta not found)");

  if (alphaRef) {
    try {
      // 1. Ref on dinh: A click ref cua A sau khi B da snapshot.
      await A.tool("click", { tabId, browser, ref: alphaRef });
      await sleep(150);
      const got = (await A.tool("evaluate", { tabId, browser, expression: "window.__hit" }))?.data?.value;
      if (got === "alpha") ok("IDE-A ref still hits Alpha", `ref=${alphaRef}`);
      else bad("IDE-A ref hits the wrong element", `ref ${alphaRef} meant Alpha but hit "${got}"`);

      // 2. Index cung phai duoc resolve trong store cua A, khong phai cua B.
      //    A's snapshot bat dau bang heading "scratch", nen lay index cua Alpha
      //    tu find (cung store A) thay vi doan index 0.
      await A.tool("evaluate", { tabId, browser, expression: "window.__hit = null" });
      const foundA = await A.tool("find", { tabId, browser, text: "Alpha" });
      const alphaIndex = foundA?.data?.matches?.[0]?.index;
      if (!Number.isFinite(alphaIndex)) throw new Error("khong lay duoc index cua Alpha trong store A");
      await A.tool("click", { tabId, browser, element_index: alphaIndex });
      await sleep(150);
      const got2 = (await A.tool("evaluate", { tabId, browser, expression: "window.__hit" }))?.data?.value;
      if (got2 === "alpha") ok("IDE-A index resolves in its own store", `index ${alphaIndex} -> Alpha`);
      else bad("IDE-A index was reinterpreted by IDE-B", `index ${alphaIndex} hit "${got2}"`);

      // 3. B click index 0 phai la Zeta (store cua B).
      await A.tool("evaluate", { tabId, browser, expression: "window.__hit = null" });
      await B.tool("click", { tabId, browser, element_index: 0 });
      await sleep(150);
      const got3 = (await A.tool("evaluate", { tabId, browser, expression: "window.__hit" }))?.data?.value;
      if (got3 === "zeta") ok("IDE-B index 0 is Zeta", "stores are independent");
      else bad("IDE-B index 0 is not its own Zeta", `hit "${got3}"`);
    } catch (e) {
      bad("stale ref from IDE-A", `rejected with: ${e.message}`);
    }
  }

  // Concurrent attach on one tab.
  const races = await Promise.allSettled(
    Array.from({ length: 6 }, (_, i) => (i % 2 ? A : B).tool("snapshot", { tabId, browser })),
  );
  const raceFail = races.filter((r) => r.status === "rejected");
  if (raceFail.length === 0) ok("6 concurrent snapshots on one tab", "all succeeded");
  else bad("6 concurrent snapshots on one tab", `${raceFail.length} failed: ${raceFail.map((r) => r.reason?.message).slice(0, 2).join(" | ")}`);

  // Does a tool response let the caller know WHICH browser answered?
  const listOut = (await A.tool("tabs_list", { browser }))?.text;
  if (/browserId|instanceId|\[oc[0-9a-f]/i.test(listOut)) ok("tool results identify the browser", "present");
  else bad("tool results identify the browser", "tabs_list returns no browserId — with 2+ browsers the caller cannot tell which one answered");

  // Browser-scoped tab lookup: a tab id from browser X asked of browser Y.
  if (browsers.length >= 2) {
    const other = browsers.find((b) => b.id !== browser);
    try {
      await A.tool("snapshot", { tabId, browser: other.id });
      bad("cross-browser tabId is rejected", `tabId ${tabId} from ${target.label} was accepted by ${other.label}`);
    } catch (e) {
      ok("cross-browser tabId is rejected", e.message.slice(0, 120));
    }
  }

  await A.tool("tabs_close", { tabId, browser }).catch(() => {});
  A.close();
  B.close();
  report();
}

function report() {
  const w = Math.max(...results.map((r) => r.name.length));
  for (const r of results) console.log(`${r.status.padEnd(5)} ${r.name.padEnd(w)}  ${r.detail ?? ""}`);
  const fails = results.filter((r) => r.status === "FAIL").length;
  console.log(`\n${results.length - fails}/${results.length} checks passed, ${fails} failed`);
  process.exitCode = fails ? 1 : 0;
}

main().catch((e) => {
  console.error("FATAL", e);
  process.exit(1);
});

