#!/usr/bin/env node
// scripts/wave4-chrome.mjs — repeatable throwaway Chrome + CDP Extensions.loadUnpacked
// loader and live human/device verifier (Rule R9: 3 manual repeats -> 1 tool).
//
// Launches an off-screen Chrome instance (--window-position=-32000,-32000) so it
// never steals OS window focus, loads the worktree unpacked extension via browser-level
// CDP Extensions.loadUnpacked, drives the live device surface over the bridge,
// writes observed evidence JSON, and cleans up the process + temp profile in finally.
//
// Usage:
//   node scripts/wave4-chrome.mjs --self-test
//   node scripts/wave4-chrome.mjs --plan [--json]
//   node scripts/wave4-chrome.mjs --probe [--out docs/human/reports/wave4-observed-build.json] [--json]
//
// Exit: 0 = ok, 1 = probe/self-test failure, 2 = usage/IO.

import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_DEBUG_PORT = 9333;
export const DEFAULT_BRIDGE_PORT = 18760;
export const DEFAULT_OUT = "docs/human/reports/wave4-observed-build.json";

const CHROME_CANDIDATES = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, "Google\\Chrome\\Application\\chrome.exe") : "",
  "/usr/bin/google-chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].filter(Boolean);

export function findChromeBinary(env = process.env, exists = existsSync) {
  if (env?.CHROME_BIN && exists(env.CHROME_BIN)) return env.CHROME_BIN;
  for (const candidate of CHROME_CANDIDATES) {
    if (exists(candidate)) return candidate;
  }
  return null;
}

export function buildChromeFlags({
  port = DEFAULT_DEBUG_PORT,
  userDataDir,
  offscreen = true,
  url = "about:blank",
} = {}) {
  if (!userDataDir || typeof userDataDir !== "string") {
    throw new Error("userDataDir is required for throwaway Chrome");
  }
  const p = Number(port);
  if (!Number.isInteger(p) || p < 1024 || p > 65535) {
    throw new Error(`invalid debugging port: ${port}`);
  }
  const flags = [
    `--remote-debugging-port=${p}`,
    "--remote-allow-origins=*",
    "--enable-unsafe-extension-debugging",
    "--enable-features=GenericSensorExtraClasses",
    "--disable-features=CalculateNativeWinOcclusion",
    `--user-data-dir=${userDataDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-default-apps",
    "--disable-popup-blocking",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    "--mute-audio",
  ];
  if (offscreen !== false) {
    flags.push("--window-position=-32000,-32000", "--window-size=1280,800");
  }
  flags.push(url);
  return flags;
}

export function parseArgs(argv) {
  const out = {
    selfTest: false,
    plan: false,
    probe: false,
    humanEval: false,
    json: false,
    port: DEFAULT_DEBUG_PORT,
    bridgePort: DEFAULT_BRIDGE_PORT,
    extensionPath: ROOT,
    out: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--self-test") out.selfTest = true;
    else if (a === "--plan") out.plan = true;
    else if (a === "--probe") out.probe = true;
    else if (a === "--human-eval") out.humanEval = true;
    else if (a === "--json") out.json = true;
    else if (a === "--port") out.port = Number(argv[++i]);
    else if (a === "--bridge-port") out.bridgePort = Number(argv[++i]);
    else if (a === "--extension") out.extensionPath = resolve(argv[++i]);
    else if (a === "--out") out.out = argv[++i] ?? DEFAULT_OUT;
    else throw new Error(`unknown argument: ${a}`);
  }
  return out;
}

export function validateProbeRows(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const problems = [];
  if (!list.length) {
    problems.push({ code: "E_PROBE_EMPTY", id: "probe", message: "probe produced zero rows" });
  }
  let passCount = 0;
  let blockedCount = 0;
  let failCount = 0;
  for (const row of list) {
    const id = row?.id ?? "(unnamed)";
    const status = String(row?.status ?? "").toUpperCase();
    if (status === "PASS") {
      passCount++;
      const sig = row?.observed && typeof row.observed === "object" ? String(row.observed.signal ?? "").trim() : "";
      if (!sig) {
        problems.push({ code: "E_PROBE_NO_SIGNAL", id, message: `PASS row ${id} has no observed.signal` });
      }
    } else if (status === "BLOCKED") {
      blockedCount++;
      if (!Array.isArray(row?.missing) || row.missing.length === 0) {
        problems.push({ code: "E_PROBE_BLOCKED_UNNAMED", id, message: `BLOCKED row ${id} must name missing[]` });
      }
    } else if (status === "FAIL") {
      failCount++;
      problems.push({ code: "E_PROBE_FAIL", id, message: `${id} failed: ${row?.detail ?? "no detail"}` });
    } else {
      problems.push({ code: "E_PROBE_STATUS", id, message: `invalid row status "${row?.status}"` });
    }
  }
  return { ok: problems.length === 0, passCount, blockedCount, failCount, problems };
}

export function describePlan({
  port = DEFAULT_DEBUG_PORT,
  bridgePort = DEFAULT_BRIDGE_PORT,
  extensionPath = ROOT,
  env = process.env,
} = {}) {
  const binary = findChromeBinary(env);
  const sampleFlags = buildChromeFlags({ port, userDataDir: "<mkdtemp>", offscreen: true });
  return {
    ok: Boolean(binary),
    chromeBinary: binary,
    extensionPath,
    debugPort: port,
    bridgeUrl: `ws://127.0.0.1:${bridgePort}`,
    offscreenFocusSafe: sampleFlags.includes("--window-position=-32000,-32000"),
    unsafeExtensionDebugging: sampleFlags.includes("--enable-unsafe-extension-debugging"),
    flags: sampleFlags,
  };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function getForegroundWindowHandle() {
  if (process.platform !== "win32") return null;
  try {
    const script = `Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();' -Name Win32 -Namespace Occ; [Occ.Win32]::GetForegroundWindow().ToInt64()`;
    const encoded = Buffer.from(script, "utf16le").toString("base64");
    const ps = spawnSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
      { encoding: "utf8", timeout: 5000, windowsHide: true },
    );
    const val = String(ps.stdout ?? "").trim();
    return val && /^\d+$/.test(val) && val !== "0" ? val : null;
  } catch {
    return null;
  }
}

function showWindowNoActivate(pid) {
  if (process.platform !== "win32" || !pid) return;
  try {
    const script = `Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow); [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags); [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam); [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId); public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);' -Name W4 -Namespace Occ; $tPid = [uint32]${Number(pid)}; [Occ.W4]::EnumWindows({ param($h, $l) $wPid = [uint32]0; [void][Occ.W4]::GetWindowThreadProcessId($h, [ref]$wPid); if ($wPid -eq $tPid) { [void][Occ.W4]::SetWindowPos($h, [IntPtr]1, -32000, -32000, 1280, 800, 0x0010); [void][Occ.W4]::ShowWindowAsync($h, 4) }; return $true }, [IntPtr]::Zero) | Out-Null`;
    const encoded = Buffer.from(script, "utf16le").toString("base64");
    spawnSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
      { encoding: "utf8", timeout: 5000, windowsHide: true },
    );
  } catch { /* ignore */ }
}

export async function cdpCall(wsUrl, method, params = {}, { timeoutMs = 8000, WebSocketImpl = WebSocket } = {}) {
  return new Promise((resolveCall, rejectCall) => {
    const ws = new WebSocketImpl(wsUrl);
    const id = 1;
    const done = (fn, v) => {
      clearTimeout(timer);
      try { ws.close(); } catch { /* ignore */ }
      fn(v);
    };
    const timer = setTimeout(() => done(rejectCall, new Error(`CDP timeout (${method})`)), timeoutMs);
    ws.addEventListener("open", () => {
      ws.send(JSON.stringify({ id, method, params }));
    });
    ws.addEventListener("message", (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.id !== id) return;
      if (msg.error) return done(rejectCall, new Error(`${msg.error.code ?? ""} ${msg.error.message ?? "cdp error"}`.trim()));
      done(resolveCall, msg.result);
    });
    ws.addEventListener("error", () => done(rejectCall, new Error(`CDP websocket error (${method})`)));
  });
}

function bridgeRpc(bridgeUrl, method, params = {}, timeoutMs = 15000) {
  return new Promise((resolveCall, rejectCall) => {
    const ws = new WebSocket(bridgeUrl);
    const id = Math.floor(Math.random() * 1e6) + 1;
    const done = (fn, v) => {
      clearTimeout(timer);
      try { ws.close(); } catch { /* ignore */ }
      fn(v);
    };
    const timer = setTimeout(() => done(rejectCall, new Error(`bridge timeout (${method})`)), timeoutMs);
    ws.addEventListener("open", () => {
      ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "wave4-chrome" } }));
      ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    });
    ws.addEventListener("message", (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.id !== id) return;
      if (msg.error) {
        const err = new Error(msg.error.message ?? "bridge error");
        err.code = msg.error.data?.code ?? msg.error.code;
        err.details = msg.error.data?.details ?? null;
        return done(rejectCall, err);
      }
      done(resolveCall, msg.result);
    });
    ws.addEventListener("error", () => done(rejectCall, new Error(`bridge websocket error (${method})`)));
  });
}

const FIXTURE_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>wave4-human-device-fixture</title>
  <style>
    html, body { margin: 0; padding: 0; font: 15px/1.4 system-ui, sans-serif; }
    main { margin: 32px; padding: 24px; border: 1px solid #999; min-height: 520px; }
    #hoverZone { width: 220px; height: 90px; background: #eef; border: 1px solid #66c; padding: 12px; }
    #lockTarget { width: 160px; height: 90px; background: #222; color: #fff; display: block; margin-top: 16px; }
  </style>
</head>
<body>
  <main id="stage">
    <h1>Wave 4 Human &amp; Device Fixture</h1>
    <div id="hoverZone" style="position:absolute;left:160px;top:160px;">Hover &amp; Pointer Target (200,200)</div>
    <canvas id="lockTarget" width="160" height="90" style="position:absolute;left:360px;top:260px;"></canvas>
  </main>
  <script>
    const canvas = document.getElementById("lockTarget");
    canvas.addEventListener("click", () => {
      if (canvas.requestPointerLock) {
        try { canvas.requestPointerLock(); } catch {}
      }
    });
  </script>
</body>
</html>`;

async function startFixtureServer() {
  const server = createServer((req, res) => {
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "permissions-policy": "accelerometer=*, gyroscope=*, magnetometer=*, ambient-light-sensor=*, geolocation=*",
      "cache-control": "no-store",
    });
    res.end(FIXTURE_HTML);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  return { server, url: `http://127.0.0.1:${port}/`, origin: `http://127.0.0.1:${port}` };
}

async function waitForDebuggerWs(port, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1500) });
      if (res.ok) {
        const body = await res.json();
        if (body?.webSocketDebuggerUrl) return body;
      }
    } catch { /* retry */ }
    await sleep(200);
  }
  throw new Error(`Chrome remote debugging endpoint did not respond on port ${port}`);
}

export async function runProbe({
  port = DEFAULT_DEBUG_PORT,
  bridgePort = DEFAULT_BRIDGE_PORT,
  extensionPath = ROOT,
  out = DEFAULT_OUT,
  humanEval = false,
} = {}) {
  const binary = findChromeBinary();
  if (!binary) throw new Error("Chrome binary not found; set CHROME_BIN");
  const bridgeUrl = `ws://127.0.0.1:${bridgePort}`;
  const fgBefore = getForegroundWindowHandle();
  const userDataDir = mkdtempSync(join(tmpdir(), "occ-wave4-chrome-"));
  const fixture = await startFixtureServer();
  let proc = null;
  let wsUrl = null;
  let permWs = null;

  try {
    const getBrowserId = (b) => b?.id ?? b?.instanceId ?? null;
    const beforeList = await bridgeRpc(bridgeUrl, "browsers", {}, 5000).catch(() => []);
    const beforeIds = new Set((Array.isArray(beforeList) ? beforeList : []).map(getBrowserId).filter(Boolean));

    const flags = buildChromeFlags({ port, userDataDir, offscreen: true, url: fixture.url });
    proc = spawn(binary, flags, { stdio: "ignore", detached: false, windowsHide: true });

    const ver = await waitForDebuggerWs(port, 12000);
    wsUrl = ver.webSocketDebuggerUrl;
    showWindowNoActivate(proc?.pid);

    permWs = await new Promise((resolveWs) => {
      const ws = new WebSocket(wsUrl);
      ws.addEventListener("open", () => {
        ws.send(JSON.stringify({ id: 1, method: "Browser.grantPermissions", params: { origin: fixture.origin, permissions: ["geolocation", "sensors"] } }));
        ws.send(JSON.stringify({ id: 2, method: "Browser.setPermission", params: { origin: fixture.origin, permission: { name: "geolocation" }, setting: "granted" } }));
        resolveWs(ws);
      });
      ws.addEventListener("error", () => resolveWs(null));
    });

    const extLoaded = await cdpCall(wsUrl, "Extensions.loadUnpacked", { path: extensionPath });
    const extensionId = extLoaded?.id ?? null;
    if (!extensionId) throw new Error("Extensions.loadUnpacked did not return an extension id");

    const popupTarget = await cdpCall(wsUrl, "Target.createTarget", {
      url: `chrome-extension://${extensionId}/popup.html`,
    }).catch(() => null);

    let targetBrowser = null;
    const regDeadline = Date.now() + 12000;
    while (Date.now() < regDeadline && !targetBrowser) {
      await sleep(300);
      const list = await bridgeRpc(bridgeUrl, "browsers", {}, 4000).catch(() => []);
      if (Array.isArray(list)) {
        targetBrowser = list.find((b) => {
          const bid = getBrowserId(b);
          return bid && !beforeIds.has(bid);
        }) ?? null;
      }
    }
    if (!targetBrowser) {
      throw new Error(`Extension ${extensionId} loaded via CDP but did not register with ${bridgeUrl}`);
    }
    if (popupTarget?.targetId) {
      await cdpCall(wsUrl, "Target.closeTarget", { targetId: popupTarget.targetId }).catch(() => null);
    }
    let browserId = getBrowserId(targetBrowser);
    const callTool = (name, args = {}, timeoutMs = 45000) =>
      bridgeRpc(bridgeUrl, "tool.call", {
        name,
        arguments: { ...args, browser: browserId },
        clientId: "wave4-chrome-probe",
      }, timeoutMs);

    await callTool("set_browser_label", { label: "wave4-build" }).catch(() => null);
    const afterLabelList = await bridgeRpc(bridgeUrl, "browsers", {}, 4000).catch(() => []);
    if (Array.isArray(afterLabelList)) {
      const refreshed = afterLabelList.find((b) => b?.label === "wave4-build" || (!beforeIds.has(getBrowserId(b)) && getBrowserId(b)));
      if (refreshed && getBrowserId(refreshed)) browserId = getBrowserId(refreshed);
    }
    const tabsRes = await callTool("tabs_list", {});
    const tabs = tabsRes?.data?.tabs ?? [];
    const fixtureTab = tabs.find((t) => String(t.url || "").startsWith(fixture.origin));
    let tabId = fixtureTab?.id
      ?? tabs.find((t) => !String(t.url || "").startsWith("chrome-extension://"))?.id
      ?? null;
    if (!tabId) {
      const opened = await callTool("tabs_open", { url: fixture.url, active: false, focusWindow: false });
      tabId = opened?.data?.tabId;
    } else if (!fixtureTab) {
      await callTool("navigate", { tabId, url: fixture.url });
    }

    const rows = [];
    const runRow = async (id, args, makeSignal, extra = {}) => {
      const { defaultMissing, ...restExtra } = extra;
      try {
        const res = await callTool("device", { tabId, ...args });
        const d = res?.data ?? {};
        rows.push({
          id,
          status: "PASS",
          observed: {
            signal: makeSignal(d),
            value: d.observed ?? d,
          },
          ...restExtra,
        });
        return { ok: true, data: d };
      } catch (e) {
        if (e?.code === "E_UNSUPPORTED" || /E_UNSUPPORTED/.test(String(e?.message))) {
          rows.push({
            id,
            status: "BLOCKED",
            missing: e?.details?.missing ?? defaultMissing ?? [id],
            detail: String(e?.message ?? e),
            observed: null,
            ...restExtra,
          });
          return { ok: false, blocked: true, error: e };
        }
        rows.push({
          id,
          status: "FAIL",
          detail: String(e?.message ?? e),
          observed: e?.details?.observed ?? null,
          ...restExtra,
        });
        return { ok: false, blocked: false, error: e };
      }
    };

    await runRow("pen.hover", { action: "pen", penAction: "hover", x: 300, y: 300 }, () => "trusted page pointer events");
    await runRow("pen.tap", { action: "pen", penAction: "tap", x: 300, y: 300 }, () => "pointerdown and pointerup read back from the page");
    await runRow("pen.barrel", { action: "pen", penAction: "barrel", x: 300, y: 300 }, () => "page saw pen button=2");
    await runRow("pen.stroke", { action: "pen", penAction: "stroke", x: 300, y: 300 }, () => "trusted pen pointerdown/move/up sequence");

    await runRow("gesture.edge_swipe_left", { action: "gesture", gesture: "edge_swipe_left" }, () => "trusted page touch events within the deadline");
    await runRow("gesture.two_finger_tap", { action: "gesture", gesture: "two_finger_tap", x: 260, y: 220 }, () => "two simultaneous touch points observed by page");
    await runRow("gesture.three_finger_swipe", { action: "gesture", gesture: "three_finger_swipe", x: 260, y: 220, toX: 340, toY: 220 }, () => "three simultaneous touch points observed by page");
    await runRow("gesture.pinch4", { action: "gesture", gesture: "pinch4", x: 300, y: 240, scale: 0.75 }, () => "four simultaneous touch points observed by page");
    await runRow("gesture.pinch5", { action: "gesture", gesture: "pinch5", x: 300, y: 240, scale: 0.7 }, () => "five simultaneous touch points observed by page");

    await runRow("mouse.hover_preview", { action: "mouse", mouseAction: "hover_preview", x: 200, y: 200, dwellMs: 120 }, () => "page pointerover/pointermove with no button press");
    await runRow(
      "mouse.hover_preview_parked_repeat",
      { action: "mouse", mouseAction: "hover_preview", x: 200, y: 200, dwellMs: 120 },
      () => "page pointerover fired on second consecutive hover at the same (200,200) coordinate",
      { note: "proves pre-entry move fixes parked-cursor pointerover edge case (D47 / E-28)" },
    );
    await runRow("mouse.wheel_tilt", { action: "mouse", mouseAction: "wheel_tilt", x: 220, y: 200, dx: 90, dy: 0 }, () => "page wheel event with non-zero deltaX");
    await runRow("mouse.right_drag", { action: "mouse", mouseAction: "right_drag", x: 200, y: 200, toX: 300, toY: 230 }, () => "page pointerdown/move with right button=2");
    await runRow("mouse.drag_threshold", { action: "mouse", mouseAction: "drag_threshold", x: 200, y: 200, thresholdPx: 6 }, () => "page pointermove sequence across thresholdPx");
    await runRow("mouse.middle_click", { action: "mouse", mouseAction: "middle_click", x: 220, y: 200 }, () => "page auxclick/mousedown with middle button=1");

    await runRow("sensor.gps", { action: "sensor", sensorType: "gps", latitude: 21.0285, longitude: 105.8542, accuracy: 15 }, () => "page navigator.geolocation read back and override cleared");
    await runRow(
      "sensor.magnetometer",
      { action: "sensor", sensorType: "magnetometer", sensorValues: { x: 18, y: -9, z: 40 } },
      () => "page Magnetometer reading matched and override disabled",
      { defaultMissing: ["Magnetometer", "page_sensor_event"] },
    );
    await runRow(
      "sensor.ambient_light",
      { action: "sensor", sensorType: "ambient_light", illuminance: 350 },
      () => "page AmbientLightSensor reading matched and override disabled",
      { defaultMissing: ["AmbientLightSensor", "page_sensor_event"] },
    );
    await runRow(
      "sensor.shake",
      { action: "sensor", sensorType: "shake", count: 3, intervalMs: 25 },
      () => "page devicemotion events from xyz accelerometer/gyroscope readings",
      { defaultMissing: ["devicemotion_page_event"] },
    );
    await runRow(
      "sensor.tilt_browser_cdp",
      { action: "sensor", sensorType: "tilt", beta: 28, gamma: 6, browserWsUrl: wsUrl },
      () => "page deviceorientation event (beta=28, gamma=6) via browser-level CDP fallback",
      {
        defaultMissing: ["cdp_orientation_override_unavailable"],
        note: "browser-level CDP fallback (P3): attaches to page target via browserWsUrl when chrome.debugger returns -32601",
      },
    );
    await runRow(
      "sensor.tilt",
      { action: "sensor", sensorType: "tilt", beta: 28, gamma: 6 },
      () => "page deviceorientation event",
      {
        defaultMissing: ["cdp_orientation_override_unavailable"],
        note: "transport gap (E-23): chrome.debugger rejects Page.setDeviceOrientationOverride with -32601; fails closed without sensor fallback",
      },
    );
    await runRow(
      "battery",
      { action: "battery", level: 0.42, charging: false },
      () => "page navigator.getBattery read-back",
      {
        defaultMissing: ["Emulation.setBatteryState"],
        note: "host gap on Chrome 156 (E-09): Emulation.setBatteryState returns -32601",
      },
    );

    const fgAfter = getForegroundWindowHandle();
    const focusStolen = Boolean(fgBefore && fgAfter && fgBefore !== fgAfter);
    const check = validateProbeRows(rows);

    let humanEvalSummary = null;
    if (humanEval) {
      const he = spawnSync(
        process.execPath,
        [join(ROOT, "scripts", "human-eval.mjs"), "--target", "all"],
        {
          cwd: ROOT,
          encoding: "utf8",
          timeout: 15 * 60 * 1000,
          maxBuffer: 64 * 1024 * 1024,
          env: { ...process.env, OPENCODE_CHROME_BROWSER: browserId },
          windowsHide: true,
        },
      );
      const outLine = `${he.stdout ?? ""}\n${he.stderr ?? ""}`.trim().split(/\r?\n/).filter(Boolean).slice(-3).join(" | ");
      humanEvalSummary = {
        ok: he.status === 0,
        exitCode: he.status ?? 1,
        browserId,
        headline: outLine,
      };
    }

    const doc = {
      source: "scripts/wave4-chrome.mjs",
      generatedAt: new Date().toISOString(),
      environment: {
        browserId,
        browserLabel: "wave4-build",
        extensionId,
        build: extensionPath,
        loadedVia: "CDP Extensions.loadUnpacked (off-screen throwaway Chrome, --enable-unsafe-extension-debugging)",
        chrome: String(ver.Browser ?? "").replace(/^Chrome\//, ""),
        bridge: bridgeUrl,
        page: fixture.url,
        focusGuard: {
          offscreenFlag: "--window-position=-32000,-32000",
          foregroundBefore: fgBefore,
          foregroundAfter: fgAfter,
          focusStolen,
        },
      },
      summary: {
        total: rows.length,
        pass: check.passCount,
        blocked: check.blockedCount,
        fail: check.failCount,
        focusStolen,
        ...(humanEvalSummary ? { humanEval: humanEvalSummary } : {}),
      },
      rows,
    };

    if (out) {
      const outPath = resolve(ROOT, out);
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
    }
    const humanEvalOk = !humanEvalSummary || humanEvalSummary.ok;
    return { ok: check.ok && !focusStolen && humanEvalOk, doc, check, humanEval: humanEvalSummary };
  } finally {
    try { permWs?.close(); } catch { /* ignore */ }
    try { fixture.server.close(); } catch { /* ignore */ }
    if (wsUrl) {
      await cdpCall(wsUrl, "Browser.close", {}, 2500).catch(() => null);
    }
    if (proc?.pid) {
      if (process.platform === "win32") {
        spawnSync("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
      } else {
        try { proc.kill("SIGKILL"); } catch { /* ignore */ }
      }
    }
    await sleep(300);
    try { rmSync(userDataDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

function selfTest() {
  const checks = [];
  const flags = buildChromeFlags({ port: 9333, userDataDir: "/tmp/occ-test", offscreen: true });
  checks.push(["includes unsafe-extension-debugging", flags.includes("--enable-unsafe-extension-debugging")]);
  checks.push(["includes offscreen window position for focus safety", flags.includes("--window-position=-32000,-32000")]);
  checks.push(["rejects missing userDataDir", (() => {
    try { buildChromeFlags({ port: 9333, userDataDir: "" }); return false; } catch { return true; }
  })()]);
  checks.push(["validates PASS row requires observed.signal", validateProbeRows([{ id: "pen.tap", status: "PASS", observed: {} }]).ok === false]);
  checks.push(["validates BLOCKED row requires missing[]", validateProbeRows([{ id: "battery", status: "BLOCKED", missing: [] }]).ok === false]);
  checks.push(["accepts valid PASS + BLOCKED rows", validateProbeRows([
    { id: "pen.tap", status: "PASS", observed: { signal: "pointerdown/up" } },
    { id: "battery", status: "BLOCKED", missing: ["Emulation.setBatteryState"] },
  ]).ok === true]);

  const failed = checks.filter(([, ok]) => !ok);
  if (failed.length) {
    for (const [name] of failed) console.error(`FAIL wave4-chrome self-test: ${name}`);
    return 1;
  }
  console.log(`OK wave4-chrome self-test: ${checks.length} checks`);
  return 0;
}

async function main(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    console.error(`ERR wave4-chrome: ${e.message}`);
    return 2;
  }
  if (args.selfTest) return selfTest();
  if (args.plan || (!args.probe && !args.humanEval && !args.selfTest)) {
    const plan = describePlan({ port: args.port, bridgePort: args.bridgePort, extensionPath: args.extensionPath });
    if (args.json) console.log(JSON.stringify(plan, null, 2));
    else {
      console.log(`wave4-chrome plan: binary=${plan.chromeBinary ?? "missing"} port=${plan.debugPort} bridge=${plan.bridgeUrl} focusSafe=${plan.offscreenFocusSafe}`);
    }
    return plan.ok ? 0 : 1;
  }
  try {
    const res = await runProbe({
      port: args.port,
      bridgePort: args.bridgePort,
      extensionPath: args.extensionPath,
      out: args.out ?? DEFAULT_OUT,
      humanEval: args.humanEval,
    });
    if (args.json) console.log(JSON.stringify(res.doc, null, 2));
    else {
      const s = res.doc.summary;
      const he = res.doc.humanEval ? ` humanEval=${res.doc.humanEval.ok ? "PASS" : "FAIL"}` : "";
      console.log(`WAVE-4 CHROME PROBE | pass=${s.pass} blocked=${s.blocked} fail=${s.fail} focusStolen=${s.focusStolen}${he} | out=${args.out ?? DEFAULT_OUT}`);
    }
    return res.ok ? 0 : 1;
  } catch (e) {
    console.error(`FAIL wave4-chrome: ${e.message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then((code) => process.exit(code));
}
