// test/live/workflow-tabs.mjs — multi-tab scenario tren bridge that
//
// Kiem tra:
//   1. Runner mo 2 tab logic, moi tab mot lan, va map step sang dung tab.
//   2. Step that bai ghi ro tab logic + so thu tu step.
//   3. Cleanup chi dong tab runner tao; tab co san (sentinel) van song.
//
// Runner chi la Node local (tabs_open/tabs_close co tu v2.13), nen co the chay
// voi extension v2.14 dang load neu worktree chua duoc reload.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { resolveMcpRuntime } from "../../scripts/mcp-dir.mjs";
import { isSupportedExtensionStatus } from "./version.mjs";

const MCP_DIR = resolveMcpRuntime();
const { default: WebSocket } = await import(pathToFileURL(join(MCP_DIR, "node_modules", "ws", "index.js")).href);

async function connect(label) {
  const ws = new WebSocket("ws://127.0.0.1:18760");
  let seq = 1;
  const pending = new Map();
  await new Promise((r, j) => {
    ws.on("open", r);
    ws.on("error", j);
  });
  ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: label } }));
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
  return { ws, call, tool: (name, args = {}) => call("tool.call", { name, arguments: args }) };
}

function runRunner(scenarioFile, port, timeoutMs = 120000) {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      ["bench/scenario-runner.mjs", "--scenario", scenarioFile],
      {
        cwd: process.cwd(),
        env: { ...process.env, SCENARIO_PORT: String(port) },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d.toString()));
    child.stderr.on("data", (d) => (stderr += d.toString()));
    const timer = setTimeout(() => {
      child.kill();
      resolve({ code: null, stdout, stderr, timedOut: true });
    }, timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut: false });
    });
  });
}

function parseTabLog(stdout, verb) {
  const out = [];
  const re = new RegExp(`${verb} tab "([^"]+)" -> (\\d+)`, "g");
  for (const m of stdout.matchAll(re)) out.push({ name: m[1], tabId: Number(m[2]) });
  return out;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

let browser = null;
let sentinelTabId = null;
let sentinelServer = null;
let client = null;

try {
  client = await connect("workflow-tabs-live");
  const browsers = await client.call("browsers");
  for (const item of browsers) {
    const status = await client.tool("status", { browser: item.id }).catch(() => null);
    if (status && isSupportedExtensionStatus(status.text)) {
      browser = { id: item.id, text: status.text };
      break;
    }
  }
  assert(browser, "no supported extension (v2.13+) on the bridge");
  const version = /v\d+\.\d+\.\d+/.exec(browser.text)?.[0] ?? "unknown";
  console.log(`extension: ${version} (${browser.id})`);

  sentinelServer = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end('<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sentinel</title></head><body><p id="sentinel">keep me</p></body></html>');
  });
  await new Promise((r) => sentinelServer.listen(0, "127.0.0.1", r));
  const sentinelUrl = `http://127.0.0.1:${sentinelServer.address().port}/sentinel`;
  const sentinel = await client.tool("tabs_open", {
    browser: browser.id,
    url: sentinelUrl,
    active: false,
    waitUntil: "load",
  });
  sentinelTabId = sentinel.data.tabId;

  // Run 1: 6 step, 2 tab logic. Selector #login chi co o tab login,
  // #load chi co o tab app -> sai mapping se fail.
  const okRun = await runRunner(join("bench", "scenarios", "tabs.json"), 5394);
  console.log(okRun.stdout.trim());
  if (okRun.stderr.trim()) console.log(`stderr: ${okRun.stderr.trim()}`);
  assert(!okRun.timedOut, "multi-tab scenario runner timed out");
  assert(okRun.code === 0, `multi-tab scenario exit=${okRun.code}, expected 0`);

  const opened = parseTabLog(okRun.stdout, "OPEN");
  assert(opened.length === 2, `expected 2 OPEN lines, got ${opened.length}`);
  assert(opened.map((t) => t.name).join(",") === "login,app", `OPEN order: ${opened.map((t) => t.name)}`);
  assert(opened[0].tabId !== opened[1].tabId, "logical tabs resolved to the same tabId");
  const closed = parseTabLog(okRun.stdout, "CLOSE");
  assert(
    closed.length === 2 && closed.every((c) => opened.some((o) => o.name === c.name && o.tabId === c.tabId)),
    `CLOSE does not match OPEN: ${JSON.stringify({ opened, closed })}`,
  );
  assert(!closed.some((c) => c.tabId === sentinelTabId), "runner closed the pre-existing sentinel tab");

  // Run 2: fail on purpose in the second logical tab. Failure must name
  // tab "app" and the step, and both runner tabs must still be closed.
  const dir = mkdtempSync(join(tmpdir(), "workflow-tabs-"));
  const failingFile = join(dir, "failing-tabs.json");
  writeFileSync(
    failingFile,
    `${JSON.stringify(
      {
        name: "multi-tab-failure",
        tabs: { login: { url: "{{base}}/login" }, app: { url: "{{base}}/spa" } },
        steps: [
          { tab: "login", tool: "assert", args: { selector: "#email", assertState: "visible", timeoutMs: 4000 } },
          {
            tab: "app",
            tool: "assert",
            args: { selector: "#does-not-exist", assertState: "visible", timeoutMs: 2000 },
          },
        ],
      },
      null,
      2,
    )}\n`,
  );
  const failRun = await runRunner(failingFile, 5396);
  console.log(failRun.stdout.trim());
  assert(!failRun.timedOut, "failing scenario runner timed out");
  assert(failRun.code === 1, `failing scenario exit=${failRun.code}, expected 1`);
  assert(
    /FAIL tab "app" step 2 \(assert\):/.test(failRun.stdout),
    `failure did not name tab "app" step 2: ${failRun.stdout}`,
  );
  const failedOpened = parseTabLog(failRun.stdout, "OPEN");
  const failedClosed = parseTabLog(failRun.stdout, "CLOSE");
  assert(
    failedClosed.length === 2 &&
      failedOpened.length === 2 &&
      failedClosed.every((c) => failedOpened.some((o) => o.name === c.name && o.tabId === c.tabId)),
    `cleanup after failure missing: ${JSON.stringify({ failedOpened, failedClosed })}`,
  );

  // Sentinel must still be open; every tab the runner opened must be gone.
  const list = await client.tool("tabs_list", { browser: browser.id });
  const liveIds = new Set(list.data.tabs.map((t) => t.id));
  assert(liveIds.has(sentinelTabId), `sentinel ${sentinelTabId} was closed`);
  for (const tab of [...opened, ...failedOpened]) {
    assert(!liveIds.has(tab.tabId), `runner tab ${tab.name}/${tab.tabId} leaked`);
  }

  console.log(
    `PASS multi-tab: 2 tabs mapped, 6/6 step, failure names tab "app" step 2, ` +
      `cleanup closed 4 created tabs, sentinel ${sentinelTabId} kept`,
  );
} catch (e) {
  console.error("FAIL", e.message);
  process.exitCode = 1;
} finally {
  if (client && sentinelTabId) {
    await client.tool("release", { browser: browser?.id }).catch(() => {});
    await client.tool("tabs_close", { browser: browser?.id, tabId: sentinelTabId }).catch(() => {});
  }
  client?.ws.terminate();
  sentinelServer?.closeAllConnections?.();
  if (sentinelServer) await new Promise((r) => sentinelServer.close(r));
  process.exit(process.exitCode ?? 0);
}
