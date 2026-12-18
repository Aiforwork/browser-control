// test/unit/host-bridge.test.mjs — Wave-5 P5 Host-Side Native Bridge contract tests.
import test from "node:test";
import assert from "node:assert/strict";
import {
  HOST_BRIDGE_SCHEMA,
  HOST_BRIDGE_ADAPTERS,
  getPlannedRegistryItems,
  buildHostBridgePlan,
  probeHostBridge,
  runSelfTest,
} from "../../scripts/host-bridge.mjs";

test("P5 host-bridge: every planned T3 row in device-registry has a host adapter", () => {
  const planned = getPlannedRegistryItems();
  assert.ok(planned.length >= 8, `expected >= 8 planned items, got ${planned.length}`);
  for (const item of planned) {
    assert.equal(item.tier, "T3");
    assert.equal(item.status, "planned");
    assert.equal(item.support, false, "extension-side T3 items must stay support=false (R3 invariant)");
    assert.ok(HOST_BRIDGE_ADAPTERS[item.id], `missing host adapter for ${item.id}`);
  }
});

test("P5 host-bridge: buildHostBridgePlan maps win32, darwin, and linux eligibility", () => {
  const winPlan = buildHostBridgePlan({ platform: "win32", params: { serial: "pixel-9" } });
  assert.equal(winPlan.ok, true);
  assert.equal(winPlan.schema, HOST_BRIDGE_SCHEMA);
  assert.equal(winPlan.platformEligible, 6);
  const adbRow = winPlan.rows.find((r) => r.id === "adb_bridge");
  assert.match(adbRow.commandPreview, /adb -s pixel-9 devices -l/);

  const macPlan = buildHostBridgePlan({ platform: "darwin" });
  assert.equal(macPlan.platformEligible, 5, "darwin supports 4 android + 1 macos_quartz adapter");

  const linuxPlan = buildHostBridgePlan({ platform: "linux" });
  assert.equal(linuxPlan.platformEligible, 5, "linux supports 4 android + 1 linux_xdotool adapter");
});

test("P5 host-bridge: probeHostBridge reports PASS/BLOCKED accurately and caches identical binary probes", () => {
  const calls = [];
  const fakeExec = (bin, args) => {
    calls.push(`${bin} ${args.join(" ")}`);
    if (bin === "adb") return { ok: true, exitCode: 0, stdout: "Android Debug Bridge version 1.0.41", stderr: "" };
    return { ok: false, exitCode: 1, stdout: "", stderr: `${bin} not installed` };
  };

  const out = probeHostBridge({ platform: "win32", execRunner: fakeExec });
  assert.equal(out.ok, true);
  assert.equal(out.summary.total, 8);
  assert.equal(out.summary.pass, 3, "adb_bridge, android_app_launch, android_settings_deep_link pass via adb");
  assert.equal(out.summary.blocked, 5, "appium, windows_uia, windows_sendinput + 2 non-win32 adapters blocked");
  assert.equal(out.summary.fail, 0);
  // android_app_launch and android_settings_deep_link share `adb version` and must be cached
  const adbVersionCalls = calls.filter((c) => c === "adb version");
  assert.equal(adbVersionCalls.length, 1, "identical binary probe must be cached");
});

test("P5 host-bridge: built-in --self-test suite passes", () => {
  const res = runSelfTest();
  assert.equal(res.ok, true);
});
