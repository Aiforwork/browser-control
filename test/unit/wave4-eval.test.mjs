import test from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

import {
  checkEvidence,
  checkNoSynthetic,
  checkOsHonesty,
  dependencyBlocked,
  runPipeline,
} from "../../scripts/wave4-eval.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

test("E1: self-test proves the failure semantics", () => {
  const r = spawnSync(process.execPath, [join(ROOT, "scripts", "wave4-eval.mjs"), "--self-test"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /OK wave4-eval self-test/);
});

test("E2: a PASS row without observed.signal fails the evidence step", () => {
  const r = checkEvidence([{ id: "pen.tap", status: "PASS", support: true, evidence: "page event" }]);
  assert.equal(r.ok, false);
  assert.ok(r.problems.some((p) => p.code === "E_EVIDENCE_NO_OBSERVED"));
});

test("E3: evidence accepts a string or an object, and rejects a supported row with neither", () => {
  assert.equal(checkEvidence([{ id: "a", status: "emulated", support: true, evidence: "page read-back" }]).ok, true);
  assert.equal(checkEvidence([{ id: "b", status: "implemented", support: true, evidence: { source: "page" } }]).ok, true);
  const missing = checkEvidence([{ id: "c", status: "implemented", support: true }]);
  assert.equal(missing.ok, false);
  assert.ok(missing.problems.some((p) => p.code === "E_EVIDENCE_MISSING"));
  assert.equal(checkEvidence([{ id: "d", status: "n/a", support: false }]).ok, true);
});

test("E4: a known host gap is recorded without failing the offline run", () => {
  const r = checkEvidence([{ id: "battery_state", status: "emulated", support: true, evidence: "navigator.getBattery read-back" }]);
  assert.equal(r.ok, true);
  assert.deepEqual(r.gaps.map((g) => g.id), ["battery_state"]);
});

test("E5: a dependent step becomes BLOCKED when its dependency fails", async () => {
  assert.equal(dependencyBlocked({ id: "evidence", dependsOn: ["contract"] }, [{ id: "contract", status: "FAIL" }]).blocked, true);
  const results = await runPipeline({
    runners: {
      contract: () => ({ ok: false, detail: "tool count drifted" }),
      evidence: () => ({ ok: true, detail: "must not run" }),
    },
  });
  const evidence = results.find((s) => s.id === "evidence");
  assert.equal(evidence.status, "BLOCKED");
  assert.deepEqual(evidence.missing, ["contract"]);
  assert.equal(results.find((s) => s.id === "live").status, "BLOCKED");
});

test("E6: a synthetic DOM event and an OS support:true row are both rejected", () => {
  assert.equal(checkNoSynthetic("el.dispatchEvent(new MouseEvent('click'))").ok, false);
  const os = checkOsHonesty(
    { items: [{ id: "os_gesture", scope: "os", support: true }] },
    'function osOnly(){ throw new q(E.UNSUPPORTED) } if (action === "system") { osOnly(); }',
  );
  assert.equal(os.ok, false);
  assert.ok(os.problems.some((p) => p.code === "E_OS_SUPPORTED"));
});
