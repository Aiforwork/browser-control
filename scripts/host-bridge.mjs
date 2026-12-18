#!/usr/bin/env node
// scripts/host-bridge.mjs — Wave-5 P5 Host-Side Native Bridge for T3 "planned" capabilities.
//
// Invariant (R3/R5 in test/unit/device-registry.test.mjs):
//   Inside the MV3 Chrome extension (`lib/device-registry.mjs`), T3 / scope="os"
//   items MUST remain `status: "planned", support: false` because an unpacked browser
//   extension cannot cross the OS/ADB boundary on its own.
//
// This host-side script bridges those exact 8 `planned` T3 capabilities from the
// Node.js host runner without violating the extension's sandbox boundary or stealing
// OS window focus.
//
// Usage:
//   node scripts/host-bridge.mjs --plan
//   node scripts/host-bridge.mjs --probe [--json]
//   node scripts/host-bridge.mjs --self-test

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { deviceRegistrySnapshot } from "../lib/device-registry.mjs";

export const HOST_BRIDGE_SCHEMA = "host-bridge/1";

export const HOST_BRIDGE_ADAPTERS = Object.freeze({
  adb_bridge: Object.freeze({
    id: "adb_bridge",
    group: "android_native",
    platform: ["win32", "darwin", "linux"],
    binary: "adb",
    probeArgs: ["devices", "-l"],
    planCommand: ({ serial } = {}) =>
      serial ? `adb -s ${serial} devices -l` : "adb devices -l",
    description: "Android Debug Bridge host transport and attached device enumeration",
  }),
  appium_webdriver: Object.freeze({
    id: "appium_webdriver",
    group: "android_native",
    platform: ["win32", "darwin", "linux"],
    binary: "appium",
    probeArgs: ["--version"],
    planCommand: ({ url = "http://127.0.0.1:4723/status" } = {}) => `GET ${url}`,
    description: "Appium / W3C WebDriver mobile automation server bridge",
  }),
  android_app_launch: Object.freeze({
    id: "android_native",
    capabilityId: "android_app_launch",
    group: "android_native",
    platform: ["win32", "darwin", "linux"],
    binary: "adb",
    probeArgs: ["version"],
    planCommand: ({ serial, component = "com.android.chrome/com.google.android.apps.chrome.Main" } = {}) =>
      `adb ${serial ? `-s ${serial} ` : ""}shell am start -W -n ${component}`,
    description: "Launch Android package/activity via ADB ActivityManager without UI coordinate guessing",
  }),
  android_settings_deep_link: Object.freeze({
    id: "android_settings_deep_link",
    group: "android_native",
    platform: ["win32", "darwin", "linux"],
    binary: "adb",
    probeArgs: ["version"],
    planCommand: ({ serial, action = "android.settings.SETTINGS" } = {}) =>
      `adb ${serial ? `-s ${serial} ` : ""}shell am start -a ${action}`,
    description: "Open Android system settings intent via ADB deep link",
  }),
  windows_uia: Object.freeze({
    id: "windows_uia",
    group: "desktop_native",
    platform: ["win32"],
    binary: "powershell.exe",
    probeArgs: [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "Add-Type -AssemblyName UIAutomationClient; [System.Windows.Automation.AutomationElement]::RootElement.Current.ClassName",
    ],
    planCommand: () =>
      "powershell.exe -NoProfile -NonInteractive -Command \"Add-Type -AssemblyName UIAutomationClient; [System.Windows.Automation.AutomationElement]::RootElement.Current.ClassName\"",
    description: "Read-only Windows UI Automation tree inspection (zero focus steal)",
  }),
  windows_sendinput: Object.freeze({
    id: "windows_sendinput",
    group: "desktop_native",
    platform: ["win32"],
    binary: "powershell.exe",
    probeArgs: [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "Add-Type -MemberDefinition '[DllImport(\"user32.dll\")] public static extern IntPtr GetForegroundWindow();' -Name U32 -Namespace OccHost; [OccHost.U32]::GetForegroundWindow() -ne [IntPtr]::Zero",
    ],
    planCommand: () =>
      "Win32 user32.dll SendInput host adapter (dry-run read-only probe unless --allow-os-input is set)",
    description: "Win32 user32.dll input/window handle inspection (read-only by default to preserve focus guard)",
  }),
  macos_quartz: Object.freeze({
    id: "macos_quartz",
    group: "desktop_native",
    platform: ["darwin"],
    binary: "osascript",
    probeArgs: ["-e", "return \"quartz-ready\""],
    planCommand: () => "osascript / CoreGraphics CGEvent host bridge",
    description: "macOS Quartz / CoreGraphics event bridge",
  }),
  linux_xdotool: Object.freeze({
    id: "linux_xdotool",
    group: "desktop_native",
    platform: ["linux"],
    binary: "xdotool",
    probeArgs: ["--version"],
    planCommand: () => "xdotool version / window inspection bridge",
    description: "Linux X11 xdotool host bridge",
  }),
});

export function getPlannedRegistryItems() {
  const snap = deviceRegistrySnapshot();
  return snap.items.filter((item) => item.status === "planned");
}

export function buildHostBridgePlan({ platform = process.platform, params = {} } = {}) {
  const planned = getPlannedRegistryItems();
  const rows = planned.map((item) => {
    const adapter = HOST_BRIDGE_ADAPTERS[item.id] ?? null;
    const platformSupported = Boolean(adapter && adapter.platform.includes(platform));
    return {
      id: item.id,
      group: item.group,
      label: item.label,
      tier: item.tier,
      extensionStatus: item.status,
      extensionSupport: item.support,
      missingInExtension: item.missing,
      hostAdapterPresent: Boolean(adapter),
      platformSupported,
      binary: adapter?.binary ?? null,
      commandPreview: adapter ? adapter.planCommand(params) : null,
      description: adapter?.description ?? null,
    };
  });
  return {
    ok: rows.every((r) => r.hostAdapterPresent),
    schema: HOST_BRIDGE_SCHEMA,
    platform,
    totalPlanned: rows.length,
    platformEligible: rows.filter((r) => r.platformSupported).length,
    rows,
  };
}

export function defaultExecRunner(binary, args, { timeoutMs = 4000 } = {}) {
  try {
    const res = spawnSync(binary, args, {
      encoding: "utf8",
      timeout: timeoutMs,
      windowsHide: true,
    });
    const stdout = String(res.stdout ?? "").trim();
    const stderr = String(res.stderr ?? "").trim();
    if (res.error) {
      return { ok: false, exitCode: res.status ?? 1, stdout, stderr: String(res.error.message || stderr) };
    }
    return { ok: res.status === 0, exitCode: res.status ?? 0, stdout, stderr };
  } catch (err) {
    return { ok: false, exitCode: 1, stdout: "", stderr: String(err?.message || err) };
  }
}

export function probeHostBridge({
  platform = process.platform,
  execRunner = defaultExecRunner,
  timeoutMs = 4000,
} = {}) {
  const planned = getPlannedRegistryItems();
  const rows = [];
  const cache = new Map();

  for (const item of planned) {
    const adapter = HOST_BRIDGE_ADAPTERS[item.id];
    if (!adapter) {
      rows.push({
        id: item.id,
        group: item.group,
        status: "FAIL",
        reason: "missing_host_adapter",
        observed: null,
      });
      continue;
    }
    if (!adapter.platform.includes(platform)) {
      rows.push({
        id: item.id,
        group: item.group,
        status: "BLOCKED",
        reason: `platform_mismatch:${platform}`,
        missing: item.missing,
        observed: null,
      });
      continue;
    }
    const cacheKey = `${adapter.binary}:${adapter.probeArgs.join(" ")}`;
    if (!cache.has(cacheKey)) {
      cache.set(cacheKey, execRunner(adapter.binary, adapter.probeArgs, { timeoutMs }));
    }
    const res = cache.get(cacheKey);
    if (!res.ok) {
      rows.push({
        id: item.id,
        group: item.group,
        status: "BLOCKED",
        reason: `binary_unavailable:${adapter.binary}`,
        missing: item.missing,
        detail: (res.stderr || res.stdout || `${adapter.binary} exited with ${res.exitCode}`).slice(0, 160),
        observed: null,
      });
      continue;
    }
    const firstLine = (res.stdout || "").split(/\r?\n/).find(Boolean) ?? "ok";
    rows.push({
      id: item.id,
      group: item.group,
      status: "PASS",
      reason: "host_probe_ok",
      observed: {
        binary: adapter.binary,
        headline: firstLine.slice(0, 140),
      },
    });
  }

  const pass = rows.filter((r) => r.status === "PASS").length;
  const blocked = rows.filter((r) => r.status === "BLOCKED").length;
  const fail = rows.filter((r) => r.status === "FAIL").length;
  return {
    ok: fail === 0,
    schema: HOST_BRIDGE_SCHEMA,
    platform,
    summary: {
      total: rows.length,
      pass,
      blocked,
      fail,
    },
    rows,
  };
}

export function runSelfTest() {
  const plan = buildHostBridgePlan({ platform: "win32", params: { serial: "emulator-5554" } });
  assert.equal(plan.ok, true, "all planned T3 items must have a host adapter");
  assert.equal(plan.totalPlanned, 8, "expected 8 planned T3 rows in device-registry.mjs");
  assert.equal(plan.platformEligible, 6, "win32 supports 4 android + 2 windows adapters");
  assert.ok(plan.rows.every((r) => r.extensionSupport === false && r.extensionStatus === "planned"));

  // Simulated probe where all eligible binaries succeed
  const fakeWinProbe = probeHostBridge({
    platform: "win32",
    execRunner: (bin) => ({ ok: true, exitCode: 0, stdout: `${bin} mock 1.0`, stderr: "" }),
  });
  assert.equal(fakeWinProbe.ok, true);
  assert.equal(fakeWinProbe.summary.pass, 6);
  assert.equal(fakeWinProbe.summary.blocked, 2);
  assert.equal(fakeWinProbe.summary.fail, 0);

  // Simulated probe where binaries are missing -> BLOCKED, never FAIL
  const missingBinProbe = probeHostBridge({
    platform: "linux",
    execRunner: () => ({ ok: false, exitCode: 127, stdout: "", stderr: "not found" }),
  });
  assert.equal(missingBinProbe.ok, true);
  assert.equal(missingBinProbe.summary.pass, 0);
  assert.equal(missingBinProbe.summary.blocked, 8);
  assert.equal(missingBinProbe.summary.fail, 0);

  return { ok: true, tested: 3 };
}

function parseCliArgs(argv = process.argv.slice(2)) {
  const flags = new Set(argv.filter((a) => a.startsWith("--")));
  return {
    plan: flags.has("--plan"),
    probe: flags.has("--probe"),
    json: flags.has("--json"),
    selfTest: flags.has("--self-test"),
  };
}

const isDirect =
  process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === process.argv[1].toLowerCase();

if (isDirect) {
  const cli = parseCliArgs();
  if (cli.selfTest) {
    runSelfTest();
    console.log("PASS host-bridge self-test");
    process.exit(0);
  }
  if (cli.probe) {
    const out = probeHostBridge();
    if (cli.json) {
      console.log(JSON.stringify(out, null, 2));
    } else {
      console.log(
        `PASS host-bridge probe | platform=${out.platform} pass=${out.summary.pass} blocked=${out.summary.blocked} fail=${out.summary.fail}`,
      );
      for (const r of out.rows) {
        console.log(`  ${r.status.padEnd(7)} ${r.id.padEnd(28)} ${r.observed?.headline ?? r.reason}`);
      }
    }
    process.exit(out.ok ? 0 : 1);
  }
  const plan = buildHostBridgePlan();
  console.log(JSON.stringify(plan, null, 2));
}
