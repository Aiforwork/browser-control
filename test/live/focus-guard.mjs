#!/usr/bin/env node
// test/live/focus-guard.mjs — Multi-step live evaluation for preventFocusSteal policy.
//
// Executes the 9-step evaluation defined in docs/human/focus/ORCHESTRATION.md:
//   1. bridge-extension-ready
//   2. scratch-window-baseline
//   3. tabs-activate-no-focus-window
//   4. press-key-background-emulation
//   5. screenshot-no-bring-to-front
//   6. tabs-open-background
//   7. explicit-activate-window
//   8. captcha-ensure-tab-awake (N/A in live eval; unit-tested only, never counted as PASS)
//   9. cleanup-and-report
//
// Writes bench/focus-eval.json and prints only failing/BLOCKED lines.

import { createServer } from "node:http";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { resolveMcpRuntime } from "../../scripts/mcp-dir.mjs";
import { isSupportedExtensionStatus, compareExtensionStatus } from "./version.mjs";

const DEFAULT_OUT = "bench/focus-eval.json";
const NO_TAB = new Set(["tabs_open", "tabs_list", "capabilities", "status", "trace", "release"]);

function parseArgs(argv) {
  const out = {
    json: DEFAULT_OUT,
    browser: process.env.OPENCODE_CHROME_BROWSER || null,
    reload: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") out.json = argv[++i];
    else if (a === "--browser") out.browser = argv[++i];
    else if (a === "--reload") out.reload = true;
    else if (a === "--help" || a === "-h") out.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  return out;
}

function runPowerShellEncoded(script) {
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], {
    encoding: "utf8",
    timeout: 8000,
  });
  return String(r.stdout || "").trim();
}

function getOsForegroundHwnd() {
  if (process.platform !== "win32") return null;
  try {
    const ps = [
      "$ProgressPreference = 'SilentlyContinue'",
      'Add-Type -TypeDefinition @"',
      "using System;",
      "using System.Runtime.InteropServices;",
      "public class FocusGuardWin32 {",
      '  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();',
      '  [DllImport("user32.dll")] public static extern IntPtr GetDesktopWindow();',
      '  [DllImport("user32.dll")] public static extern IntPtr GetTopWindow(IntPtr hWnd);',
      '  [DllImport("user32.dll", CharSet = CharSet.Auto)] public static extern IntPtr FindWindow(string lpClassName, string lpWindowName);',
      "}",
      '"@',
      "$fg = [FocusGuardWin32]::GetForegroundWindow().ToInt64()",
      "$top = [FocusGuardWin32]::GetTopWindow([IntPtr]::Zero).ToInt64()",
      "$chr = [FocusGuardWin32]::FindWindow('Chrome_WidgetWin_1', $null).ToInt64()",
      "$dsk = [FocusGuardWin32]::GetDesktopWindow().ToInt64()",
      'Write-Output "$fg|$top|$chr|$dsk"',
    ].join("\n");
    const raw = runPowerShellEncoded(ps);
    const parts = raw.split(/\r?\n/).at(-1)?.split("|").map(Number) ?? [];
    return parts.find((x) => Number.isFinite(x) && x > 0) ?? null;
  } catch {
    return null;
  }
}

function restoreOsForegroundHwnd(hwnd) {
  if (process.platform !== "win32" || !hwnd) return false;
  try {
    const ps = [
      "$ProgressPreference = 'SilentlyContinue'",
      'Add-Type -TypeDefinition @"',
      "using System;",
      "using System.Runtime.InteropServices;",
      "public class FocusGuardWin32Restore {",
      '  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);',
      "}",
      '"@',
      `[FocusGuardWin32Restore]::SetForegroundWindow([IntPtr]::new(${Number(hwnd)})) | Out-Null`,
    ].join("\n");
    runPowerShellEncoded(ps);
    return true;
  } catch {
    return false;
  }
}

const FIXTURE_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>focus-guard-fixture</title></head>
<body>
  <input id="inp" placeholder="type here" autofocus />
  <div id="lastKey">none</div>
  <script>
    window.__keys = [];
    window.addEventListener("keydown", (e) => {
      window.__keys.push({ key: e.key, trusted: e.isTrusted, hasFocus: document.hasFocus(), vis: document.visibilityState });
      document.getElementById("lastKey").textContent = e.key;
    });
  </script>
</body>
</html>`;

async function startFixtureServer() {
  const server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(FIXTURE_HTML);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    server,
    baseUrl: `http://127.0.0.1:${server.address().port}`,
  };
}

async function connectBridge(timeoutMs = 4000) {
  const mcpDir = resolveMcpRuntime();
  const { default: WebSocket } = await import(pathToFileURL(join(mcpDir, "node_modules", "ws", "index.js")).href);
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
    if (m.id === undefined || m.method) return;
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.error) p.reject(Object.assign(new Error(m.error.message), { code: m.error.code }));
    else p.resolve(m.result);
  });

  await new Promise((resolveConn, rejectConn) => {
    const timer = setTimeout(() => {
      try {
        ws.terminate();
      } catch {}
      rejectConn(Object.assign(new Error(`Bridge connection timed out after ${timeoutMs}ms`), { code: "E_BRIDGE_UNAVAILABLE" }));
    }, timeoutMs);
    ws.on("open", () => {
      clearTimeout(timer);
      resolveConn();
    });
    ws.on("error", (err) => {
      clearTimeout(timer);
      rejectConn(Object.assign(new Error(err?.message || "Bridge WebSocket error"), { code: "E_BRIDGE_UNAVAILABLE" }));
    });
  });

  ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "focus-guard-eval" } }));

  const call = (method, params = {}, ms = 20000) =>
    new Promise((res, rej) => {
      const id = seq++;
      const timer = setTimeout(() => {
        pending.delete(id);
        rej(Object.assign(new Error(`Bridge RPC timeout (${ms}ms) on ${method}`), { code: "E_TIMEOUT" }));
      }, ms);
      pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          res(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          rej(e);
        },
      });
      ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    });

  return { ws, call };
}

function writeReport(outPath, payload) {
  const abs = resolve(outPath);
  mkdirSync(dirname(abs), { recursive: true });
  const tmp = `${abs}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(payload, null, 2));
  renameSync(tmp, abs);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log("Usage: node test/live/focus-guard.mjs [--json bench/focus-eval.json] [--browser <id>]");
    return 0;
  }

  const runId = new Date().toISOString().replace(/[:.]/g, "-");
  const startedAt = new Date().toISOString();
  const steps = [];
  const scratchTabs = new Set();
  let conn = null;
  let fixture = null;
  let browser = args.browser;
  let browserVersion = null;
  let baselineOsHwnd = null;
  let baselineActiveTabId = null;
  let scratchTabA = null;
  let scratchTabB = null;

  const callTool = async (name, payload = {}, ms = 20000) => {
    const full = { browser, ...payload };
    return conn.call("tool.call", { name, arguments: full, clientId: "focus-guard-eval" }, ms);
  };

  const recordStep = async (stepName, fn) => {
    const t0 = Date.now();
    try {
      const res = await fn();
      const status = res?.status ?? "PASS";
      const entry = {
        step: stepName,
        status,
        durationMs: Date.now() - t0,
        attempt: 1,
        evidence: res?.evidence ?? {},
        error: res?.error ?? null,
      };
      steps.push(entry);
      if (status === "FAIL" || status === "BLOCKED") {
        console.error(`${status} ${stepName}: ${entry.error?.message || JSON.stringify(entry.evidence)}`);
      }
      return entry;
    } catch (err) {
      const status = err?.status || (err?.code === "E_BRIDGE_UNAVAILABLE" || err?.code === "E_NO_BROWSER" ? "BLOCKED" : "FAIL");
      const entry = {
        step: stepName,
        status,
        durationMs: Date.now() - t0,
        attempt: 1,
        evidence: err?.evidence ?? null,
        error: {
          code: err?.code || "E_STEP_FAILED",
          message: String(err?.message || err),
        },
      };
      steps.push(entry);
      console.error(`${status} ${stepName} [${entry.error.code}]: ${entry.error.message}`);
      return entry;
    }
  };

  try {
    // Step 1: bridge-extension-ready
    const s1 = await recordStep("bridge-extension-ready", async () => {
      conn = await connectBridge(4000);
      const list = await conn.call("browsers", {}, 5000);
      if (!Array.isArray(list) || list.length === 0) {
        throw Object.assign(new Error("MCP bridge reachable, but 0 Chrome extension instances are connected"), {
          code: "E_NO_BROWSER",
          status: "BLOCKED",
          evidence: { bridge: "ws://127.0.0.1:18760", browsersConnected: 0 },
        });
      }
      let pickedStatus = null;
      if (!browser) {
        const candidates = [];
        for (const b of list) {
          const st = await conn
            .call("tool.call", { name: "status", arguments: { browser: b.id }, clientId: "focus-guard-eval" }, 10000)
            .catch(() => null);
          if (st && isSupportedExtensionStatus(String(st.text))) {
            candidates.push({ id: b.id, text: String(st.text), st });
          }
        }
        candidates.sort((a, b) => compareExtensionStatus(a.text, b.text));
        browser = candidates[0]?.id ?? list[0]?.id ?? null;
        pickedStatus = candidates[0]?.st ?? null;
      }
      if (!browser) {
        throw Object.assign(new Error("No compatible OpenCode Browser Control extension found"), {
          code: "E_NO_BROWSER",
          status: "BLOCKED",
        });
      }
      if (args.reload) {
        await callTool("reload_self", {}, 5000).catch(() => {});
        await new Promise((r) => setTimeout(r, 1500));
        const deadline = Date.now() + 8000;
        pickedStatus = null;
        while (Date.now() < deadline) {
          const stTry = await callTool("status", {}, 3000).catch(() => null);
          if (stTry && isSupportedExtensionStatus(String(stTry.text))) {
            pickedStatus = stTry;
            break;
          }
          await new Promise((r) => setTimeout(r, 400));
        }
      }
      const st = pickedStatus ?? (await callTool("status", {}, 12000));
      browserVersion = String(st?.text || "").match(/v\d+\.\d+\.\d+/)?.[0] ?? st?.data?.version ?? null;
      return {
        status: "PASS",
        evidence: {
          bridge: "ws://127.0.0.1:18760",
          browser,
          version: browserVersion,
        },
      };
    });

    if (s1.status !== "PASS") {
      // Bridge or extension unavailable -> mark remaining live steps BLOCKED (step 8 is N/A) and exit cleanly
      const remaining = [
        "scratch-window-baseline",
        "tabs-activate-no-focus-window",
        "press-key-background-emulation",
        "screenshot-no-bring-to-front",
        "tabs-open-background",
        "explicit-activate-window",
      ];
      for (const name of remaining) {
        steps.push({
          step: name,
          status: "BLOCKED",
          durationMs: 0,
          attempt: 1,
          evidence: { reason: "Blocked by step 1 (bridge-extension-ready)" },
          error: s1.error,
        });
      }
      steps.push({
        step: "captcha-ensure-tab-awake",
        status: "N/A",
        durationMs: 0,
        attempt: 1,
        evidence: {
          reason: "unit-tested only in test/unit/captcha-2captcha.test.mjs and test/unit/focus-guard.test.mjs; never counted as live PASS",
        },
        error: null,
      });
      steps.push({
        step: "cleanup-and-report",
        status: "BLOCKED",
        durationMs: 0,
        attempt: 1,
        evidence: { scratchTabsClosed: 0, reason: "Blocked by step 1 (bridge-extension-ready)" },
        error: s1.error,
      });
      return 1;
    }

    fixture = await startFixtureServer();

    // Step 2: scratch-window-baseline
    await recordStep("scratch-window-baseline", async () => {
      baselineOsHwnd = getOsForegroundHwnd();
      const tabsBefore = (await callTool("tabs_list", {})).data?.tabs ?? [];
      baselineActiveTabId = tabsBefore.find((t) => t.active)?.id ?? null;

      const openedA = (await callTool("tabs_open", { url: `${fixture.baseUrl}/?tab=a`, active: false, newTab: true, waitUntil: "load" })).data;
      scratchTabA = openedA.tabId;
      scratchTabs.add(scratchTabA);

      const openedB = (await callTool("tabs_open", { url: `${fixture.baseUrl}/?tab=b`, active: false, newTab: true, waitUntil: "load" })).data;
      scratchTabB = openedB.tabId;
      scratchTabs.add(scratchTabB);

      const afterOsHwnd = getOsForegroundHwnd();
      if (baselineOsHwnd && afterOsHwnd && baselineOsHwnd !== afterOsHwnd) {
        throw new Error(`OS foreground window changed during background scratch tab creation (${baselineOsHwnd} -> ${afterOsHwnd})`);
      }
      return {
        status: "PASS",
        evidence: {
          baselineOsHwnd,
          afterOsHwnd,
          baselineActiveTabId,
          scratchTabA,
          scratchTabB,
        },
      };
    });

    // Step 3: tabs-activate-no-focus-window
    await recordStep("tabs-activate-no-focus-window", async () => {
      const hwndBefore = getOsForegroundHwnd();
      await callTool("tabs_activate", { tabId: scratchTabA });
      const hwndAfter = getOsForegroundHwnd();
      const tabsNow = (await callTool("tabs_list", {})).data?.tabs ?? [];
      const tabAInfo = tabsNow.find((t) => t.id === scratchTabA);
      if (!tabAInfo?.active) {
        throw new Error(`Expected scratchTabA (${scratchTabA}) to become active inside its window`);
      }
      if (hwndBefore && hwndAfter && hwndBefore !== hwndAfter) {
        throw new Error(`tabs_activate without focusWindow stole OS foreground (${hwndBefore} -> ${hwndAfter})`);
      }
      return {
        status: "PASS",
        evidence: {
          tabId: scratchTabA,
          tabActive: Boolean(tabAInfo?.active),
          hwndBefore,
          hwndAfter,
        },
      };
    });

    // Step 4: press-key-background-emulation
    await recordStep("press-key-background-emulation", async () => {
      // scratchTabA is active; scratchTabB is in the background
      await callTool("evaluate", {
        tabId: scratchTabB,
        expression: "(() => { if (!Array.isArray(window.__keys)) { window.__keys = []; window.addEventListener('keydown', (e) => window.__keys.push({ key: e.key, trusted: e.isTrusted, hasFocus: document.hasFocus(), vis: document.visibilityState })); } document.getElementById('inp')?.focus(); return true; })()",
      });
      const hwndBefore = getOsForegroundHwnd();
      await callTool("press_key", { tabId: scratchTabB, key: "a" });
      const hwndAfter = getOsForegroundHwnd();
      const evalRes = (
        await callTool("evaluate", {
          tabId: scratchTabB,
          expression: "({ keys: window.__keys, hasFocus: document.hasFocus(), visibilityState: document.visibilityState })",
        })
      ).data?.value;
      const tabsNow = (await callTool("tabs_list", {})).data?.tabs ?? [];
      const tabBInfo = tabsNow.find((t) => t.id === scratchTabB);

      if (!evalRes?.keys?.length) {
        throw new Error(`Background tab ${scratchTabB} did not receive press_key event`);
      }
      if (tabBInfo?.active !== false) {
        throw new Error(`press_key on background tab ${scratchTabB} unexpectedly switched active tab`);
      }
      if (hwndBefore && hwndAfter && hwndBefore !== hwndAfter) {
        throw new Error(`press_key on background tab stole OS foreground (${hwndBefore} -> ${hwndAfter})`);
      }
      return {
        status: "PASS",
        evidence: {
          tabId: scratchTabB,
          tabRemainedBackground: tabBInfo?.active === false,
          keyObserved: evalRes.keys[0],
          hasFocusEmulated: evalRes.hasFocus,
          hwndBefore,
          hwndAfter,
        },
      };
    });

    // Step 5: screenshot-no-bring-to-front
    await recordStep("screenshot-no-bring-to-front", async () => {
      const hwndBefore = getOsForegroundHwnd();
      const shot = (await callTool("screenshot", { tabId: scratchTabB })).data;
      const rawFirewall = (
        await callTool("cdp_raw", { tabId: scratchTabB, method: "Page.bringToFront", params: {} })
      ).data;
      const hwndAfter = getOsForegroundHwnd();
      const tabsNow = (await callTool("tabs_list", {})).data?.tabs ?? [];
      const tabBInfo = tabsNow.find((t) => t.id === scratchTabB);

      if (!shot?.bytes || shot.bytes < 64) {
        throw new Error(`Screenshot on background tab returned empty image (bytes=${shot?.bytes})`);
      }
      if (rawFirewall?.result?.intercepted !== true) {
        throw new Error(`CDP Firewall did not intercept raw Page.bringToFront: ${JSON.stringify(rawFirewall)}`);
      }
      if (tabBInfo?.active !== false) {
        throw new Error(`screenshot without bringToFront switched active tab to ${scratchTabB}`);
      }
      if (hwndBefore && hwndAfter && hwndBefore !== hwndAfter) {
        throw new Error(`screenshot without bringToFront stole OS foreground (${hwndBefore} -> ${hwndAfter})`);
      }
      return {
        status: "PASS",
        evidence: {
          tabId: scratchTabB,
          bytes: shot.bytes,
          cdpFirewallIntercepted: Boolean(rawFirewall?.result?.intercepted),
          tabRemainedBackground: tabBInfo?.active === false,
          hwndBefore,
          hwndAfter,
        },
      };
    });

    // Step 6: tabs-open-background
    await recordStep("tabs-open-background", async () => {
      const hwndBefore = getOsForegroundHwnd();
      const openedC = (await callTool("tabs_open", { url: `${fixture.baseUrl}/?tab=c`, newTab: true })).data;
      scratchTabs.add(openedC.tabId);
      const hwndAfter = getOsForegroundHwnd();
      const tabsNow = (await callTool("tabs_list", {})).data?.tabs ?? [];
      const tabCInfo = tabsNow.find((t) => t.id === openedC.tabId);

      if (tabCInfo?.active !== false) {
        throw new Error(`tabs_open with preventFocusSteal:true opened an active tab (${openedC.tabId}) without focusWindow:true`);
      }
      if (hwndBefore && hwndAfter && hwndBefore !== hwndAfter) {
        throw new Error(`tabs_open stole OS foreground (${hwndBefore} -> ${hwndAfter})`);
      }
      return {
        status: "PASS",
        evidence: {
          openedTabId: openedC.tabId,
          active: Boolean(tabCInfo?.active),
          hwndBefore,
          hwndAfter,
        },
      };
    });

    // Step 7: explicit-activate-window
    await recordStep("explicit-activate-window", async () => {
      const actRes = (await callTool("activate_window", { tabId: scratchTabB })).data;
      if (baselineActiveTabId) {
        await callTool("tabs_activate", { tabId: baselineActiveTabId }).catch(() => {});
      }
      const restoredOs = restoreOsForegroundHwnd(baselineOsHwnd);
      if (!actRes?.observed?.focused && !actRes?.applied?.focused) {
        throw new Error(`Explicit activate_window did not focus window: ${JSON.stringify(actRes)}`);
      }
      return {
        status: "PASS",
        evidence: {
          tabId: scratchTabB,
          applied: actRes.applied,
          observed: actRes.observed,
          restoredBaselineTabId: baselineActiveTabId,
          restoredOsForeground: restoredOs,
        },
      };
    });

    // Step 8: captcha-ensure-tab-awake (unit-tested only; N/A in live eval)
    await recordStep("captcha-ensure-tab-awake", async () => ({
      status: "N/A",
      evidence: {
        reason: "unit-tested only in test/unit/captcha-2captcha.test.mjs and test/unit/focus-guard.test.mjs; never counted as live PASS",
      },
    }));

    // Step 9: cleanup-and-report
    await recordStep("cleanup-and-report", async () => {
      const closed = [];
      for (const id of [...scratchTabs]) {
        await callTool("tabs_close", { tabId: id }).catch(() => {});
        scratchTabs.delete(id);
        closed.push(id);
      }
      return {
        status: "PASS",
        evidence: {
          scratchTabsClosed: closed.length,
          closedTabIds: closed,
        },
      };
    });
  } finally {
    if (conn && scratchTabs.size > 0) {
      for (const id of [...scratchTabs]) {
        await callTool("tabs_close", { tabId: id }).catch(() => {});
      }
    }
    if (conn) {
      try {
        conn.ws.terminate();
      } catch {}
    }
    if (fixture) {
      fixture.server.closeAllConnections?.();
      await new Promise((r) => fixture.server.close(r));
    }

    const counts = {
      pass: steps.filter((s) => s.status === "PASS").length,
      fail: steps.filter((s) => s.status === "FAIL").length,
      blocked: steps.filter((s) => s.status === "BLOCKED").length,
      na: steps.filter((s) => s.status === "N/A").length,
    };

    const report = {
      schemaVersion: 1,
      program: "focus-guard",
      runId,
      startedAt,
      finishedAt: new Date().toISOString(),
      browser: browser ? { id: browser, version: browserVersion } : null,
      totals: counts,
      steps,
    };

    writeReport(args.json, report);
    if (counts.fail > 0 || counts.blocked > 0) {
      process.exitCode = 1;
    } else {
      process.exitCode = 0;
    }
  }
}

await main();
process.exit(process.exitCode ?? 0);
