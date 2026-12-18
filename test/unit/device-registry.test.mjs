// Item-level device capability registry: the snapshot must match the source of
// truth, and no row may claim support while pointing at a native/OS surface.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEVICE_GROUPS,
  DEVICE_ITEMS,
  deviceItem,
  deviceRegistrySnapshot,
} from "../../lib/device-registry.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SNAPSHOT = join(ROOT, "docs", "human", "DEVICE-CAPABILITY-MATRIX.json");
const TIERS = new Set(["T1", "T2", "T3"]);
const STATUSES = new Set(["implemented", "emulated", "planned", "n/a"]);
const SCOPES = new Set(["page", "browser", "os", "device"]);

test("R1: the JSON snapshot matches the registry exactly", () => {
  const onDisk = JSON.parse(readFileSync(SNAPSHOT, "utf8"));
  assert.deepEqual(onDisk, deviceRegistrySnapshot());
});

test("R2: every row is item-level and internally consistent", () => {
  const groupIds = new Set(DEVICE_GROUPS.map((g) => g.id));
  const seen = new Set();
  for (const item of DEVICE_ITEMS) {
    assert.ok(!seen.has(item.id), `duplicate id ${item.id}`);
    seen.add(item.id);
    assert.ok(groupIds.has(item.group), `unknown group ${item.group} for ${item.id}`);
    assert.ok(TIERS.has(item.tier), `tier ${item.id}`);
    assert.ok(STATUSES.has(item.status), `status ${item.id}`);
    assert.ok(SCOPES.has(item.scope), `scope ${item.id}`);
    assert.equal(item.support, item.status === "implemented" || item.status === "emulated", `support derives from status: ${item.id}`);
    assert.equal(item.emulated, item.status === "emulated", `emulated derives from status: ${item.id}`);
    assert.ok(Array.isArray(item.missing), `missing array ${item.id}`);
    if (item.tier === "T3") assert.equal(item.support, false, `T3 must not claim support: ${item.id}`);
    if (!item.support) assert.ok(item.missing.length > 0, `unsupported row needs missing: ${item.id}`);
    if (item.support) assert.ok(item.action, `supported row needs an action: ${item.id}`);
  }
  assert.equal(seen.size, DEVICE_ITEMS.length);
});

test("R3: no native or hardware surface is claimed as supported", () => {
  const snapshot = deviceRegistrySnapshot();
  assert.equal(snapshot.groups.length, 6);
  const counts = Object.fromEntries(snapshot.groups.map((g) => [g.id, g.supported]));
  assert.equal(counts.android_native, 0, "Android native has no in-extension support");
  assert.equal(counts.desktop_native, 0, "desktop native has no in-extension support");
  assert.equal(counts.peripheral_cross_device, 1, "only read-only page Gamepad state is supported");
  const supportedOs = DEVICE_ITEMS.filter((item) => item.support && item.scope === "os");
  assert.deepEqual(supportedOs, [], "nothing OS-scoped is supported");
  assert.equal(snapshot.counts.supported, snapshot.counts.implemented + snapshot.counts.emulated);
});

test("R4: lookup by id is exact and unknown ids are null", () => {
  assert.equal(deviceItem("magnetometer").status, "emulated");
  assert.equal(deviceItem("pen_eraser_tip").support, false);
  assert.equal(deviceItem("windows_uia").status, "planned");
  assert.equal(deviceItem("not_a_capability"), null);
  assert.equal(deviceItem(""), null);
});

test("R5: planned rows name the bridge they need and are not supported", () => {
  const planned = DEVICE_ITEMS.filter((item) => item.status === "planned");
  assert.ok(planned.length >= 8, "native bridges are tracked as planned");
  for (const item of planned) {
    assert.equal(item.support, false, `${item.id} planned but supported`);
    assert.ok(item.missing.some((m) => /bridge|adb|appium|xdotool|quartz|uia|sendinput/i.test(m)), `${item.id} needs a named bridge`);
  }
});
