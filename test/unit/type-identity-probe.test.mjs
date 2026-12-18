// test/unit/type-identity-probe.test.mjs — BR11 live probe apparatus, offline only.
//
// Scope: the probe's own decision logic (preflight gate, lifecycle ownership receipts,
// fail-closed verdict, fixture counters, seam single-shot semantics, transport pending
// settlement). Importing test/live/type-identity.mjs is INERT: it never spawns, never
// opens a socket, never reads dist/ until `main()` runs, and `main()` only runs when the
// file is executed directly.
//
// Deliberately NOT covered here: any live CDP/AX/geometry behaviour, any Chrome start,
// any real ZIP. Those belong to root's owned run.
//
// Style: every refusal/lifecycle branch is driven through injected io, so no real
// directory, process or file is created.

import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import {
  CASE_IDS,
  PROBE_PATH,
  REFUSALS,
  InterceptorError,
  argValue,
  createFixtureStore,
  createLifecycle,
  createSeam,
  createTransport,
  evaluateVerdict,
  fixtureRoute,
  pageMarkup,
  preflight,
  refOnLine,
  refusalReport,
  seamPointOf,
  sha256,
  validateFirstTriggerKeyCase,
  firstTriggerCharacter,
  pressPayload,
  finalizeRun,
  withDeadline,
} from "../live/type-identity.mjs";

// ------------------------------------------------------------------ helpers

const PROBE_BUF = readFileSync(PROBE_PATH);
const PROBE_SHA = sha256(PROBE_BUF);
const ADAPTER_BUF = Buffer.from("adapter-harness-bytes");
const ADAPTER_SHA = sha256(ADAPTER_BUF);
const HEX64 = (v) => /^[a-f0-9]{64}$/.test(v);
const TMP_ROOT = resolve("C:/fake-tmp-root"); // resolve() only; nothing is created

/** Fully injected preflight world; `over` tweaks one surface per test. */
function gateIo(over = {}) {
  const reads = [];
  const zipBuf = over.zipBuf ?? Buffer.from("zip-bytes");
  const manifest = over.manifest ?? {
    zip: "opencode-browser-control-v2.43.0.zip",
    bytes: zipBuf.length,
    sha256: sha256(zipBuf),
    source: { dirty: false, commit: "a".repeat(40) },
  };
  const files = new Map([
    [PROBE_PATH, PROBE_BUF],
    ["adapter", ADAPTER_BUF],
    ["manifest", Buffer.from(JSON.stringify(manifest))],
    ["zip", zipBuf],
  ]);
  const existsSet = over.exists ?? new Set([...files.keys(), "chrome"]);
  return {
    reads,
    exists: (p) => existsSet.has(p),
    read: (p) => {
      reads.push(p);
      const buf = files.get(p);
      if (!buf) throw new Error(`unexpected read ${p}`);
      return buf;
    },
    probePath: PROBE_PATH,
    adapterPath: "adapter",
    chromePath: "chrome",
    manifestPath: "manifest",
    zipPath: "zip",
    // The expected ZIP name is the frozen constant the probe ships with; only an explicit
    // override may change it, otherwise the "manifest names another ZIP" branch would be
    // untestable (both sides would trivially agree).
    zipName: over.zipName ?? "opencode-browser-control-v2.43.0.zip",
    zipBuf,
    manifest,
    manifestBytes: () => files.get("manifest"),
  };
}

const goodArgv = (over = {}) => [
  "--live",
  "--budget=1",
  `--harness-sha=${over.harnessSha ?? PROBE_SHA}`,
  `--zip-sha=${over.zipSha ?? sha256(Buffer.from("zip-bytes"))}`,
];

/** Fake child: EventEmitter with the fields lifecycle reads. */
function fakeChild({ pid = 4242, exitCode = null } = {}) {
  const child = new EventEmitter();
  child.pid = pid;
  child.exitCode = exitCode;
  child.signalCode = null;
  child.killed = false;
  child.kill = () => {
    child.killed = true;
    child.exitCode = 0;
    child.emit("exit", 0, null);
  };
  return child;
}

/** Injected lifecycle io; no filesystem or process is touched. */
function lifecycleIo(over = {}) {
  let nowTick = 0;
  const writes = [];
  const spawns = [];
  const mkdtemps = [];
  const rm = [];
  const children = [];
  const io = {
    now: () => `t${++nowTick}`,
    mkdirp: () => {},
    write: (p, s) => {
      if (over.failWrite) throw new Error("disk full");
      writes.push({ p, s });
    },
    mkdtemp: (p) => {
      mkdtemps.push(p);
      let dir;
      if (over.escapeMkdtemp) {
        dir = resolve("C:/elsewhere", p.split(/[\\/]/).pop());
      } else {
        dir = join(TMP_ROOT, p.split(/[\\/]/).pop() + (over.suffix?.(mkdtemps.length) ?? "abc"));
      }
      return dir;
    },
    rmrf: (p) => {
      if (over.failRm) throw new Error("locked");
      rm.push(p);
    },
    spawn: (cmd, args) => {
      spawns.push({ cmd, args });
      const child = over.child?.() ?? fakeChild();
      children.push(child);
      return child;
    },
    killProbe: () => {
      const error = new Error("no such process");
      error.code = "ESRCH";
      throw error;
    },
    tmpRoot: TMP_ROOT,
    distDir: join(TMP_ROOT, "dist"),
    ledgerPath: join(TMP_ROOT, "dist", "ledger.json"),
  };
  return { io, writes, spawns, mkdtemps, rm, children };
}

const okVerdictCase = (id, over = {}) => ({
  id,
  ok: true,
  assertions: 1,
  requiresSeam: false,
  seamReached: false,
  fixtureError: null,
  ...over,
});

function cleanEvidence(cases = CASE_IDS.map((id) => okVerdictCase(id))) {
  return {
    fatal: null,
    startups: 1,
    cases,
    cleanup: {
      closeDispatched: true,
      forcedStop: false,
      settledCleanly: true,
      pidGone: true,
      retained: [],
    },
    receipts: { beforeEffects: true, finalPersisted: true },
  };
}

// =============================================================== probe file

test("probe is inert on import and carries exactly the seven frozen case IDs", () => {
  assert.equal(CASE_IDS.length, 7);
  assert.equal(new Set(CASE_IDS).size, 7);
  assert.deepEqual([...CASE_IDS], [
    "unchanged-plain-insert",
    "inspect-nav-denied",
    "snippet-post-first-down",
    "paste-helper-second-inspect-focus",
    "paste-postwrite-submit-no-enter",
    "contenteditable-postwrite-submit-no-enter",
    "fresh-snapshot-recovery",
  ]);
  const src = PROBE_BUF.toString("utf8");
  for (const id of CASE_IDS) assert.ok(src.includes(`"${id}"`), `probe source must declare ${id}`);
  // Importing this module must not have started anything: no main export, and `main` is
  // only reachable through the direct-invocation guard.
  assert.ok(src.includes("invokedDirectly"), "probe must guard main behind direct invocation");
  assert.ok(!src.includes("export async function main"), "main must not be importable/runnable by a consumer");
});

test("sha256 helper is stable and hex-shaped", () => {
  assert.equal(PROBE_SHA, sha256(readFileSync(PROBE_PATH)));
  assert.ok(HEX64(PROBE_SHA));
  assert.notEqual(PROBE_SHA, ADAPTER_SHA);
});

test("argValue reads only exact --name=value flags", () => {
  const argv = ["--live", "--budget=1", "--harness-sha=" + PROBE_SHA, "--nope"];
  assert.equal(argValue(argv, "budget"), "1");
  assert.equal(argValue(argv, "harness-sha"), PROBE_SHA);
  assert.equal(argValue(argv, "absent"), null);
  assert.equal(argValue(argv, "harness"), null, "prefix must not match a longer flag");
});

// ================================================================= preflight

test("preflight refuses without --live and performs no reads", () => {
  const io = gateIo();
  const out = preflight({ argv: ["--budget=1"], io });
  assert.equal(out.ok, false);
  assert.equal(out.refusal.reason, REFUSALS.noLive);
  assert.deepEqual(io.reads, [], "nothing may be read before the live flag is present");
});

test("preflight refuses a missing chrome binary", () => {
  const io = gateIo({ exists: new Set([PROBE_PATH, "adapter", "manifest", "zip"]) });
  const out = preflight({ argv: goodArgv(), io });
  assert.equal(out.ok, false);
  assert.equal(out.refusal.reason, REFUSALS.chromeMissing);
});

test("preflight refuses budget other than exactly 1", () => {
  for (const budget of ["0", "2", "", "1.0"]) {
    const argv = ["--live", `--budget=${budget}`, `--harness-sha=${PROBE_SHA}`, `--zip-sha=${sha256(Buffer.from("zip-bytes"))}`];
    const out = preflight({ argv, io: gateIo() });
    assert.equal(out.ok, false, `budget=${budget} must be refused`);
    assert.equal(out.refusal.reason, REFUSALS.budget);
  }
});

test("preflight refuses a malformed or missing probe pin before reading the ZIP", () => {
  for (const bad of [undefined, "deadbeef", "A".repeat(64), "a".repeat(63)]) {
    const argv = ["--live", "--budget=1", `--harness-sha=${bad ?? ""}`, `--zip-sha=${sha256(Buffer.from("zip-bytes"))}`];
    const io = gateIo();
    const out = preflight({ argv, io });
    assert.equal(out.ok, false);
    assert.equal(out.refusal.reason, REFUSALS.harnessShaAbsent);
    assert.ok(!io.reads.includes("zip") && !io.reads.includes("manifest"), "no artifact read before a valid pin");
  }
});

test("preflight refuses a probe self-hash mismatch and never reaches the artifact", () => {
  const io = gateIo();
  const out = preflight({ argv: goodArgv({ harnessSha: "b".repeat(64) }), io });
  assert.equal(out.ok, false);
  assert.equal(out.refusal.reason, REFUSALS.probeShaMismatch);
  assert.equal(out.refusal.detail.actual, PROBE_SHA);
  assert.ok(!io.reads.includes("zip"), "a self-pin mismatch must not read the artifact");
});

test("preflight refuses a missing manifest, then a missing artifact", () => {
  const noManifest = gateIo({ exists: new Set([PROBE_PATH, "adapter", "zip", "chrome"]) });
  assert.equal(preflight({ argv: goodArgv(), io: noManifest }).refusal.reason, REFUSALS.manifestMissing);

  const noZip = gateIo({ exists: new Set([PROBE_PATH, "adapter", "manifest", "chrome"]) });
  assert.equal(preflight({ argv: goodArgv(), io: noZip }).refusal.reason, REFUSALS.artifactMissing);
});

test("preflight refuses an unreadable manifest", () => {
  const io = gateIo();
  io.read = ((orig) => (p) => {
    if (p === "manifest") return Buffer.from("{not json");
    return orig(p);
  })(io.read);
  const out = preflight({ argv: goodArgv(), io });
  assert.equal(out.ok, false);
  assert.equal(out.refusal.reason, REFUSALS.manifestUnreadable);
});

test("preflight refuses a manifest naming another ZIP", () => {
  const zipBuf = Buffer.from("zip-bytes");
  const io = gateIo({
    zipBuf,
    manifest: { zip: "other.zip", bytes: zipBuf.length, sha256: sha256(zipBuf), source: { dirty: false, commit: "a".repeat(40) } },
  });
  const out = preflight({ argv: goodArgv(), io });
  assert.equal(out.ok, false);
  assert.equal(out.refusal.reason, REFUSALS.manifestZipName);
});

test("preflight refuses a dirty working tree and a malformed commit", () => {
  const zipBuf = Buffer.from("zip-bytes");
  const base = { zip: "opencode-browser-control-v2.43.0.zip", bytes: zipBuf.length, sha256: sha256(zipBuf) };
  const dirty = gateIo({ zipBuf, manifest: { ...base, source: { dirty: true, commit: "a".repeat(40) } } });
  assert.equal(preflight({ argv: goodArgv(), io: dirty }).refusal.reason, REFUSALS.manifestDirty);

  // A missing dirty flag is NOT clean: it must refuse rather than assume.
  const absent = gateIo({ zipBuf, manifest: { ...base, source: { commit: "a".repeat(40) } } });
  assert.equal(preflight({ argv: goodArgv(), io: absent }).refusal.reason, REFUSALS.manifestDirty);

  const shortCommit = gateIo({ zipBuf, manifest: { ...base, source: { dirty: false, commit: "abc123" } } });
  assert.equal(preflight({ argv: goodArgv(), io: shortCommit }).refusal.reason, REFUSALS.manifestCommit);
});

test("preflight refuses manifest byte drift, manifest sha drift, then the caller's zip pin", () => {
  const zipBuf = Buffer.from("zip-bytes");
  const base = { zip: "opencode-browser-control-v2.43.0.zip", bytes: zipBuf.length, sha256: sha256(zipBuf), source: { dirty: false, commit: "a".repeat(40) } };

  const bytesDrift = gateIo({ zipBuf, manifest: { ...base, bytes: zipBuf.length + 1 } });
  assert.equal(preflight({ argv: goodArgv(), io: bytesDrift }).refusal.reason, REFUSALS.manifestBytes);

  const shaDrift = gateIo({ zipBuf, manifest: { ...base, sha256: "c".repeat(64) } });
  assert.equal(preflight({ argv: goodArgv(), io: shaDrift }).refusal.reason, REFUSALS.manifestSha);

  const pinDrift = gateIo({ zipBuf, manifest: base });
  const out = preflight({ argv: goodArgv({ zipSha: "d".repeat(64) }), io: pinDrift });
  assert.equal(out.refusal.reason, REFUSALS.zipShaMismatch);
});

test("preflight passes on a clean manifest and records the adapter hash separately", () => {
  const io = gateIo();
  const out = preflight({ argv: goodArgv(), io });
  assert.equal(out.ok, true);
  assert.equal(out.gate.probeSha, PROBE_SHA);
  assert.equal(out.gate.adapterSha256, ADAPTER_SHA);
  assert.notEqual(out.gate.adapterSha256, out.gate.probeSha, "adapter hash must never be conflated with the probe pin");
  assert.equal(out.gate.bytes, Buffer.from("zip-bytes").length);
  assert.equal(out.gate.manifest.source.commit, "a".repeat(40));
});

test("refusal report is a successful no-op shape", () => {
  const report = refusalReport(REFUSALS.budget, { budget: "2" });
  assert.equal(report.status, "NOT_RUN");
  assert.equal(report.decision, "REFUSED");
  assert.equal(report.ran, false);
  assert.equal(report.startups, 0);
  assert.deepEqual(report.cases, []);
  assert.equal(report.reason, REFUSALS.budget);
});

// ================================================= injected failure controls

test("injected control: a failed durable receipt blocks allocation and child spawn", () => {
  const { io, spawns, mkdtemps } = lifecycleIo({ failWrite: true });
  const lc = createLifecycle({ io });
  assert.equal(lc.receipt("allocated"), false);
  assert.throws(() => lc.allocatePath("br11-x-"), /receipt missing or failed/);
  assert.equal(mkdtemps.length, 0, "no directory may be allocated without a durable receipt");
  assert.throws(() => lc.startChild({ kind: "chrome", cmd: "x", args: [] }), /receipt missing or failed/);
  assert.equal(spawns.length, 0, "no child may be spawned without a durable receipt");
  assert.equal(lc.receiptFailures.length, 1);
});

test("injected control: receipts are written before allocation and before spawn", () => {
  const { io, writes, spawns } = lifecycleIo();
  const lc = createLifecycle({ io });
  assert.equal(lc.receipt("allocated"), true);
  const before = writes.length;
  lc.allocatePath("br11-path-");
  lc.startChild({ kind: "chrome", cmd: "x", args: [] });
  assert.equal(writes.length, before, "allocation and spawn must not write receipts implicitly");
  const recorded = JSON.parse(writes[before - 1].s);
  assert.equal(recorded.phase, "allocated");
  assert.equal(spawns.length, 1);
});

test("injected control: an escaped allocation path is rejected", () => {
  const { io } = lifecycleIo({ escapeMkdtemp: true });
  const lc = createLifecycle({ io });
  lc.receipt("allocated");
  assert.throws(() => lc.allocatePath("br11-path-"), /escaped tmp root/);
});

test("injected control: spawn error is captured by the listener before any await", () => {
  const { io, children } = lifecycleIo();
  const lc = createLifecycle({ io });
  lc.receipt("allocated");
  const { record } = lc.startChild({ kind: "unzip", cmd: "x", args: [] });
  const child = children[0];
  const boom = new Error("ENOENT");
  child.emit("error", boom); // synchronous: no await has happened yet
  assert.equal(record.spawnError(), boom);
});

test("injected control: own-child kill marks a forced stop and retains paths", async () => {
  const { io, children, rm } = lifecycleIo();
  const lc = createLifecycle({ io, limits: { cmdMs: 200, settleMs: 200, pollMs: 5, closeMs: 20 } });
  lc.receipt("allocated");
  const dir = lc.allocatePath("br11-path-");
  const { record } = lc.startChild({ kind: "unzip", cmd: "x", args: [] });
  const child = children[0];
  const settled = await lc.killOwnedChild(child, record, 200);
  assert.equal(child.killed, true, "only the owned child is killed");
  assert.equal(record.terminated, true);
  assert.equal(record.settledAfterKill, settled);
  assert.equal(lc.state.forcedStop, true);
  lc.markSettled({ exitCode: 0, signalCode: null, pidGone: true });
  const removed = await lc.removeOwnedPath({ dir, prefix: "br11-path-" });
  assert.equal(removed, false, "a forced stop forbids removal even with a clean settlement");
  assert.equal(lc.state.removed["br11-path-"], "retained:forced-stop");
  assert.deepEqual(rm, [], "nothing may be deleted after a forced stop");
});

test("injected control: removal needs clean settlement, PID proof and containment", async () => {
  const { io, rm } = lifecycleIo();
  const lc = createLifecycle({ io });
  lc.receipt("allocated");
  const dir = lc.allocatePath("br11-path-");

  lc.markSettled({ exitCode: 1, signalCode: null, pidGone: true });
  assert.equal(await lc.removeOwnedPath({ dir, prefix: "br11-path-" }), false);
  assert.equal(lc.state.removed["br11-path-"][0] !== undefined, true);
  assert.equal(String(lc.state.removed["br11-path-"]).startsWith("retained:"), true);

  lc.markSettled({ exitCode: 0, signalCode: "SIGKILL", pidGone: true });
  assert.equal(await lc.removeOwnedPath({ dir, prefix: "br11-path-" }), false, "a signal forbids removal");

  lc.markSettled({ exitCode: 0, signalCode: null, pidGone: false });
  assert.equal(await lc.removeOwnedPath({ dir, prefix: "br11-path-" }), false, "an unproven PID forbids removal");

  lc.markSettled({ exitCode: 0, signalCode: null, pidGone: true });
  assert.equal(await lc.removeOwnedPath({ dir, prefix: "br11-path-" }), true);
  assert.deepEqual(rm, [dir], "only the owner-proven path is deleted");
});

test("injected control: an uncontained path is never deleted", async () => {
  const { io, rm } = lifecycleIo();
  const lc = createLifecycle({ io });
  lc.receipt("allocated");
  lc.markSettled({ exitCode: 0, signalCode: null, pidGone: true });
  const removed = await lc.removeOwnedPath({ dir: resolve("C:/Windows/System32"), prefix: "br11-path-" });
  assert.equal(removed, false);
  assert.equal(lc.state.removed["br11-path-"], "refused-uncontained");
  assert.deepEqual(rm, []);
});

test("injected control: a child that already exited settles without another wait", async () => {
  const { io, children } = lifecycleIo();
  const lc = createLifecycle({ io });
  lc.receipt("allocated");
  const { record } = lc.startChild({ kind: "chrome", cmd: "x", args: [] });
  const child = children[0];
  child.exitCode = 0;
  child.signalCode = null;
  const out = await lc.settleChild(child, record, 10, "should not wait");
  assert.deepEqual(out, { settled: true, exitCode: 0, signalCode: null });
  assert.equal(record.exitCode, 0);
});

test("injected control: Browser.close truthfully records a failed dispatch", async () => {
  const { io } = lifecycleIo();
  const lc = createLifecycle({ io });
  const ok = await lc.closeBrowser(() => {}, 10);
  assert.equal(ok, true);
  assert.equal(lc.state.closeDispatched, true);

  const lc2 = createLifecycle({ io: lifecycleIo().io });
  const failed = await lc2.closeBrowser(() => {
    throw new Error("socket closed");
  }, 10);
  assert.equal(failed, false, "a throwing send must be reported as not dispatched");
  assert.equal(lc2.state.closeDispatched, false);
});

test("injected control: a failed final persistence denies PASS", () => {
  const { io } = lifecycleIo({ failWrite: true });
  const lc = createLifecycle({ io });
  const persisted = lc.persistFinal(join(TMP_ROOT, "dist", "e.json"), { a: 1 });
  assert.equal(persisted, false);
  assert.equal(lc.state.finalPersist, false);
  const verdict = evaluateVerdict({ ...cleanEvidence(), receipts: { beforeEffects: true, finalPersisted: lc.state.finalPersist } });
  assert.equal(verdict.status, "NOT_PASS");
  assert.ok(verdict.reasons.includes("final-persist-failed"));
});

test("injected control: PID proof maps ESRCH to gone and a live PID to not-gone", () => {
  const { io } = lifecycleIo();
  const lc = createLifecycle({ io });
  assert.equal(lc.proveGone(4242), true, "ESRCH means the process is gone");

  const live = lifecycleIo();
  live.io.killProbe = () => {};
  const lc2 = createLifecycle({ io: live.io });
  assert.equal(lc2.proveGone(4242), false, "a live PID is not proven gone");
  assert.equal(lc.proveGone(null), null, "no PID yields no proof");
});

// ==================================================================== verdict

test("verdict passes only a complete, clean, self-asserting run", () => {
  const verdict = evaluateVerdict(cleanEvidence());
  assert.deepEqual(verdict, { status: "PASS_SCOPED", reasons: [] });
});

test("verdict rejects missing, extra and duplicate case IDs", () => {
  const missing = evaluateVerdict(cleanEvidence(CASE_IDS.slice(0, 6).map((id) => okVerdictCase(id))));
  assert.equal(missing.status, "NOT_PASS");
  assert.ok(missing.reasons.includes(`missing-case:${CASE_IDS[6]}`));

  const extra = evaluateVerdict(cleanEvidence([...CASE_IDS.map((id) => okVerdictCase(id)), okVerdictCase("bonus-case")]));
  assert.equal(extra.status, "NOT_PASS");
  assert.ok(extra.reasons.includes("extra-case:bonus-case"));

  const dup = evaluateVerdict(cleanEvidence([...CASE_IDS.map((id) => okVerdictCase(id)), okVerdictCase(CASE_IDS[0])]));
  assert.equal(dup.status, "NOT_PASS");
  assert.ok(dup.reasons.includes(`duplicate-case:${CASE_IDS[0]}`));
});

test("verdict rejects absence-only positives and unreached seams", () => {
  const absenceOnly = CASE_IDS.map((id) =>
    id === "unchanged-plain-insert" ? okVerdictCase(id, { assertions: 0 }) : okVerdictCase(id),
  );
  const a = evaluateVerdict(cleanEvidence(absenceOnly));
  assert.equal(a.status, "NOT_PASS");
  assert.ok(a.reasons.includes("absence-only:unchanged-plain-insert"));

  const unreached = CASE_IDS.map((id) =>
    id === "inspect-nav-denied" ? okVerdictCase(id, { requiresSeam: true, seamReached: false }) : okVerdictCase(id),
  );
  const b = evaluateVerdict(cleanEvidence(unreached));
  assert.equal(b.status, "NOT_PASS");
  assert.ok(b.reasons.includes("seam-not-reached:inspect-nav-denied"));
});

test("verdict rejects a fixture seam error even when the case looks green", () => {
  const cases = CASE_IDS.map((id) =>
    id === "snippet-post-first-down" ? okVerdictCase(id, { fixtureError: "seam failed at key-down: boom" }) : okVerdictCase(id),
  );
  const verdict = evaluateVerdict(cleanEvidence(cases));
  assert.equal(verdict.status, "NOT_PASS");
  assert.ok(verdict.reasons.includes("fixture-error:snippet-post-first-down"));
});

test("verdict rejects lifecycle defects: startup count, close, forced stop, settlement, PID, retention, receipts", () => {
  const variants = [
    [{ startups: 0 }, "startups:0"],
    [{ startups: 2 }, "startups:2"],
    [{ cleanup: { ...cleanEvidence().cleanup, closeDispatched: false } }, "close-not-dispatched"],
    [{ cleanup: { ...cleanEvidence().cleanup, forcedStop: true } }, "forced-stop"],
    [{ cleanup: { ...cleanEvidence().cleanup, settledCleanly: false } }, "not-settled-cleanly"],
    [{ cleanup: { ...cleanEvidence().cleanup, pidGone: false } }, "pid-not-proven-gone"],
    [{ cleanup: { ...cleanEvidence().cleanup, retained: ["br11-profile-"] } }, "retained:br11-profile-"],
    [{ receipts: { beforeEffects: false, finalPersisted: true } }, "receipt-missing-before-effects"],
    [{ receipts: { beforeEffects: true, finalPersisted: false } }, "final-persist-failed"],
    [{ fatal: "boom" }, "fatal"],
  ];
  for (const [over, reason] of variants) {
    const verdict = evaluateVerdict({ ...cleanEvidence(), ...over });
    assert.equal(verdict.status, "NOT_PASS", `expected NOT_PASS for ${reason}`);
    assert.ok(verdict.reasons.includes(reason), `expected reason ${reason}, got ${JSON.stringify(verdict.reasons)}`);
  }
});

test("verdict rejects a failed case and never reports PASS for zero cases", () => {
  const failed = CASE_IDS.map((id) =>
    id === "paste-postwrite-submit-no-enter" ? okVerdictCase(id, { ok: false, failure: "entered" }) : okVerdictCase(id),
  );
  assert.equal(evaluateVerdict(cleanEvidence(failed)).status, "NOT_PASS");
  const empty = evaluateVerdict({ ...cleanEvidence(), cases: [] });
  assert.equal(empty.status, "NOT_PASS");
  assert.equal(empty.reasons.filter((r) => r.startsWith("missing-case:")).length, 7);
});

// ==================================================================== fixture

test("fixture counters are isolated per document key", () => {
  const store = createFixtureStore();
  fixtureRoute(store, { method: "POST", url: "/enter?k=c5b", body: "" });
  fixtureRoute(store, { method: "POST", url: "/enter?k=c5b", body: "" });
  fixtureRoute(store, { method: "POST", url: "/enter?k=c5", body: "" });

  const c5b = JSON.parse(fixtureRoute(store, { method: "GET", url: "/counts?k=c5b" }).body);
  const c5 = JSON.parse(fixtureRoute(store, { method: "GET", url: "/counts?k=c5" }).body);
  assert.equal(c5b.enter, 2);
  assert.equal(c5.enter, 1, "a per-document counter must not see another document's Enter");
  assert.equal(c5.valuePosts, 0);
});

test("fixture value channel records field, value and post count per key", () => {
  const store = createFixtureStore();
  fixtureRoute(store, { method: "POST", url: "/value?k=c1", body: JSON.stringify({ field: "field", value: "hello" }) });
  const rec = JSON.parse(fixtureRoute(store, { method: "GET", url: "/counts?k=c1" }).body);
  assert.equal(rec.valuePosts, 1);
  assert.equal(rec.value, "hello");
  assert.equal(rec.lastField, "field");

  // Malformed body must not throw out of the router, and must not invent a value.
  fixtureRoute(store, { method: "POST", url: "/value?k=c1", body: "not-json" });
  const after = JSON.parse(fixtureRoute(store, { method: "GET", url: "/counts?k=c1" }).body);
  assert.equal(after.valuePosts, 2);
  assert.equal(after.value, "hello", "an unparseable body must not overwrite the recorded value");
});

test("fixture serves markup per document and 404s unknown paths", () => {
  const store = createFixtureStore();
  const doc = fixtureRoute(store, { method: "GET", url: "/doc?k=c7" });
  assert.equal(doc.status, 200);
  assert.ok(doc.body.includes("BR11 c7"), "markup must carry the document key");
  assert.ok(doc.body.includes('id="field"'));
  assert.ok(doc.body.includes('contenteditable="true"'));
  assert.equal(fixtureRoute(store, { method: "GET", url: "/nope" }).status, 404);
  assert.equal(fixtureRoute(store, { method: "POST", url: "/doc?k=c7" }).status, 404);
});

test("pageMarkup carries both controls and the per-document endpoint wiring", () => {
  const html = pageMarkup("cX");
  for (const needle of ['id="field"', 'id="editor"', 'aria-label="Field"', 'aria-label="Editor"', "contenteditable", "/enter", "/value", "BR11 cX"]) {
    assert.ok(html.includes(needle), `markup must contain ${needle}`);
  }
});

// ===================================================================== seam

test("seam fires once, honours an occurrence index and disarms", async () => {
  const seam = createSeam();
  let hits = 0;
  seam.arm("inspect", () => {
    hits += 1;
  }, { index: 2 });

  assert.equal(await seam.fire("inspect", 1), false, "occurrence 1 is not the armed index");
  assert.equal(seam.state.fired, false);
  assert.equal(await seam.fire("inspect", 2), true);
  assert.equal(hits, 1);
  assert.equal(seam.state.occurrences, 2);
  assert.equal(seam.state.afterIndex, 2, "the ledger index is recorded at fire time");
  assert.equal(await seam.fire("inspect", 3), false, "single shot");
  assert.equal(hits, 1);
  seam.disarm();
  assert.equal(seam.wants("inspect"), false);
});

test("seam records an interceptor failure instead of letting it look like a product verdict", async () => {
  const seam = createSeam();
  seam.arm("key-down", () => {
    throw new Error("navigation helper exploded");
  });
  assert.equal(await seam.fire("key-down", 7), true);
  assert.equal(seam.state.fired, true, "the seam still counts as reached");
  assert.ok(seam.state.error instanceof InterceptorError);
  assert.equal(seam.state.error.where, "key-down");
  assert.match(seam.state.error.message, /navigation helper exploded/);
});

test("seam ignores an unarmed point and never fires the wrong one", async () => {
  const seam = createSeam();
  seam.arm("activation", () => {
    throw new Error("must not run");
  });
  assert.equal(await seam.fire("inspect", 1), false);
  assert.equal(seam.state.fired, false);
  assert.equal(seam.state.error, null);
});

test("seamPointOf classifies only real helper bodies and key/focus/activation calls", () => {
  const inp = (decl) => ({ functionDeclaration: decl });
  assert.equal(seamPointOf("Runtime.callFunctionOn", inp("draggable:Boolean(el.draggable)")), "inspect");
  assert.equal(seamPointOf("Runtime.callFunctionOn", inp("prevented:el.dispatchEvent(new ClipboardEvent")), "paste-prepared");
  assert.equal(seamPointOf("Runtime.callFunctionOn", inp("el.dispatchEvent(new Event('change',{bubbles:true}));let blurred")), "edit-applied");
  assert.equal(seamPointOf("Runtime.evaluate", { expression: "document.visibilityState" }), "activation");
  assert.equal(seamPointOf("Input.dispatchKeyEvent", { type: "keyDown" }), "key-down");
  assert.equal(seamPointOf("Input.dispatchKeyEvent", { type: "rawKeyDown" }), "key-down", "Backspace presses count as presses");
  assert.equal(seamPointOf("Input.dispatchKeyEvent", { type: "keyUp" }), null, "a key-up is never a seam");
  assert.equal(seamPointOf("DOM.focus", {}), "focus");
  assert.equal(seamPointOf("Runtime.callFunctionOn", inp("getBoundingClientRect")), null, "unrelated bodies are not seams");
  assert.equal(seamPointOf("Input.insertText", { text: "x" }), null);
});

// ================================================================= refOnLine

test("refOnLine finds a control's ref and refuses to guess", () => {
  const text = [
    "- main",
    '  - textbox "Field" [ref=e5001]',
    '  - button "Editor" [ref=e5002]',
  ].join("\n");
  assert.equal(refOnLine(text, 'textbox "Field"'), "e5001");
  assert.equal(refOnLine(text, 'button "Editor"'), "e5002");
  assert.equal(refOnLine(text, 'textbox "Editor"'), null, "a role-qualified needle must not match another role");
  assert.equal(refOnLine(text, 'textbox "Missing"'), null);
  assert.equal(refOnLine("", 'textbox "Field"'), null);
  assert.equal(refOnLine('- textbox "Field"', 'textbox "Field"'), null, "a line without a ref yields null, never an index fallback");
});

test("probe resolves refs with role-qualified needles, never a bare name", () => {
  const src = PROBE_BUF.toString("utf8");
  assert.ok(src.includes('refOnLine(text, \'textbox "Field"\')'), "field lookups must be role-qualified");
  assert.ok(src.includes('refOnLine(text, \'textbox "Editor"\')'), "editor lookups must be role-qualified");
  assert.ok(!src.includes('refOnLine(text, \'"Field"\')'), "a bare-name needle is ambiguous in a real AX tree");
});

// ================================= first-trigger-key case validator

const press = (key, text, type = "keyDown") => ({
  method: "Input.dispatchKeyEvent",
  params: { type, key, code: `Key${String(key).toUpperCase()}`, ...(text == null ? {} : { text, unmodifiedText: text }) },
});
const keyUp = (key) => press(key, null, "keyUp");
const insert = (text) => ({ method: "Input.insertText", params: { text } });

test("validator accepts the one allowed pre-change printable key", () => {
  const out = validateFirstTriggerKeyCase({
    trigger: "ab",
    oldValue: "a",
    before: [press("a", "a")],
    after: [],
  });
  assert.equal(out.ok, true, out.reason);
  assert.equal(out.reason, "ok");
  assert.equal(out.detail.firstChar, "a");
  assert.equal(out.detail.priorPressCount, 1);
  assert.deepEqual(out.detail.priorPress, { type: "keyDown", key: "a", code: "KeyA", text: "a" });
});

test("validator accepts matching key-up cleanup as tolerated, never required", () => {
  const withCleanup = validateFirstTriggerKeyCase({
    trigger: "ab",
    oldValue: "a",
    before: [press("a", "a")],
    after: [keyUp("a")],
  });
  assert.equal(withCleanup.ok, true, withCleanup.reason);
  assert.deepEqual(withCleanup.detail.cleanupKeyUps, ["a"]);

  const noCleanup = validateFirstTriggerKeyCase({ trigger: "ab", oldValue: "a", before: [press("a", "a")], after: [] });
  assert.equal(noCleanup.ok, true, "cleanup is optional; its absence must not fail");
});

test("validator denies an unmatched cleanup key-up", () => {
  const out = validateFirstTriggerKeyCase({
    trigger: "ab",
    oldValue: "a",
    before: [press("a", "a")],
    after: [keyUp("b")],
  });
  assert.equal(out.ok, false);
  assert.equal(out.reason, "unmatched-cleanup-keyup");
  assert.deepEqual(out.detail.cleanupKeyUps, ["b"]);
});

test("validator denies an empty or wrong observed old value", () => {
  for (const oldValue of ["", null, undefined, "b", "ab"]) {
    const out = validateFirstTriggerKeyCase({ trigger: "ab", oldValue, before: [press("a", "a")], after: [] });
    assert.equal(out.ok, false, `oldValue ${JSON.stringify(oldValue)} must fail`);
    assert.ok(
      ["old-value-not-captured", "old-value-mismatch"].includes(out.reason),
      `unexpected reason ${out.reason}`,
    );
  }
});

test("validator denies a missing, extra or wrong prior press", () => {
  const none = validateFirstTriggerKeyCase({ trigger: "ab", oldValue: "a", before: [], after: [] });
  assert.equal(none.reason, "no-prior-press");

  const extra = validateFirstTriggerKeyCase({
    trigger: "ab",
    oldValue: "ab",
    before: [press("a", "a"), press("b", "b")],
    after: [],
  });
  assert.equal(extra.ok, false);
  assert.equal(extra.reason, "extra-prior-press");
  assert.equal(extra.detail.priorPressCount, 2, "the count is recorded for evidence before failing");

  const wrongKey = validateFirstTriggerKeyCase({ trigger: "ab", oldValue: "b", before: [press("b", "b")], after: [] });
  assert.equal(wrongKey.reason, "prior-press-not-first-trigger-key");
});

test("validator denies a non-printable prior press instead of concatenating it", () => {
  // Backspace/Enter carry no text: they must not be treated as harmless.
  const backspace = validateFirstTriggerKeyCase({
    trigger: "ab",
    oldValue: "",
    before: [press("Backspace", undefined, "rawKeyDown")],
    after: [],
  });
  assert.equal(backspace.ok, false);
  assert.equal(backspace.reason, "prior-press-not-printable");
  assert.equal(backspace.detail.priorPress.text, null, "a textless press must be recorded as null, not empty-string text");

  const enter = validateFirstTriggerKeyCase({
    trigger: "ab",
    oldValue: "\r",
    before: [press("Enter", "\r")],
    after: [],
  });
  assert.equal(enter.reason, "prior-press-not-first-trigger-key", "Enter is not the first trigger character");
});

test("validator denies any new press or insert after the change", () => {
  const newDown = validateFirstTriggerKeyCase({
    trigger: "ab",
    oldValue: "a",
    before: [press("a", "a")],
    after: [press("b", "b")],
  });
  assert.equal(newDown.ok, false);
  assert.equal(newDown.reason, "new-press-after-change");
  assert.equal(newDown.detail.newPresses, 1);

  const rawDown = validateFirstTriggerKeyCase({
    trigger: "ab",
    oldValue: "a",
    before: [press("a", "a")],
    after: [press("Backspace", undefined, "rawKeyDown")],
  });
  assert.equal(rawDown.reason, "new-press-after-change", "a rawKeyDown is still a new press");

  const newInsert = validateFirstTriggerKeyCase({
    trigger: "ab",
    oldValue: "a",
    before: [press("a", "a")],
    after: [insert("Expanded")],
  });
  assert.equal(newInsert.ok, false);
  assert.equal(newInsert.reason, "new-insert-after-change");
  assert.equal(newInsert.detail.newInserts, 1);
});

test("validator rejects an empty trigger, a surrogate pair trigger and unrelated ledger rows", () => {
  assert.equal(validateFirstTriggerKeyCase({ trigger: "", oldValue: "a", before: [press("a", "a")] }).reason, "trigger-empty");
  // Code-point aware: an emoji trigger is ONE key, not half a surrogate.
  assert.equal(firstTriggerCharacter("😀x"), "😀");
  assert.equal(firstTriggerCharacter(""), "");
  assert.equal(firstTriggerCharacter(null), "");
  assert.deepEqual(pressPayload(null), { type: "", key: "", code: "", text: null });
  // Non-key ledger rows must be ignored by the press filter.
  const out = validateFirstTriggerKeyCase({
    trigger: "ab",
    oldValue: "a",
    before: [{ method: "DOM.focus", params: {} }, press("a", "a"), { method: "Runtime.evaluate", params: {} }],
    after: [{ method: "Runtime.evaluate", params: {} }],
  });
  assert.equal(out.ok, true, out.reason);
  assert.equal(out.detail.priorPressCount, 1);
});

test("validator never throws and always reports a machine-readable reason", () => {
  const inputs = [
    {},
    { trigger: null, oldValue: null, before: null, after: null },
    { trigger: "ab", oldValue: 42, before: "nope", after: "nope" },
    { trigger: "ab", oldValue: "a", before: [{ params: null }], after: [{}] },
  ];
  for (const input of inputs) {
    const out = validateFirstTriggerKeyCase(input);
    assert.equal(typeof out.ok, "boolean");
    assert.equal(typeof out.reason, "string");
    assert.equal(typeof out.detail, "object");
  }
});

test("probe wires the narrow validator at the real case and persists evidence first", () => {
  const src = PROBE_BUF.toString("utf8");
  assert.ok(src.includes("validateFirstTriggerKeyCase("), "the live case must call the shared validator");
  assert.ok(src.includes('trigger: "ab"'), "the case must validate against the real trigger");
  // Persisted before the first write assertion, so a relapsed run still records the value.
  const caseStart = src.indexOf('await runCase("snippet-post-first-down"');
  const persistAt = src.indexOf("entry.oldValue = oldValue;", caseStart);
  const firstWriteAssert = src.indexOf("assert(keyDownsSince(seam.state.afterIndex)", caseStart);
  assert.ok(persistAt > caseStart, "oldValue must be persisted in the case");
  assert.ok(firstWriteAssert > persistAt, "persistence must precede the write assertions");
  // No prefix-of-target and no empty-field rule any more.
  assert.ok(!src.includes("had received no committed text"), "the over-strong empty-field assertion must be gone");
});

// ============================================ finalization (real wiring)

/** Mirror main()'s real initial evidence: receipts.finalPersisted starts FALSE. */
const finalizableEvidence = () => {
  const ev = cleanEvidence();
  ev.receipts = { beforeEffects: true, finalPersisted: false }; // exactly what main() seeds
  return ev;
};

/** A write that behaves like the real one: it serializes the CURRENT object to "disk". */
function diskWrite() {
  const disk = { json: null, writes: 0 };
  const write = (evidence) => {
    disk.writes += 1;
    disk.json = JSON.stringify(evidence, null, 2); // what the file would contain
    return true;
  };
  return { disk, write };
}

test("fixture honesty: the finalizable evidence starts with finalPersisted=false", () => {
  // Without this the RED below could pass vacuously: the disk bytes would inherit a
  // finalPersisted that was never actually written.
  const evidence = finalizableEvidence();
  assert.equal(evidence.receipts.finalPersisted, false, "main() seeds finalPersisted=false before the write");
  assert.equal(evaluateVerdict(evidence).status, "NOT_PASS", "the pre-write verdict must not already be a pass");
  assert.ok(evaluateVerdict(evidence).reasons.includes("final-persist-failed"));
});

test("RED: a clean successful run must persist finalPersisted and the returned verdict", () => {
  const evidence = finalizableEvidence();
  const { disk, write } = diskWrite();
  const out = finalizeRun({ evidence, write, receipt: () => true });

  // The returned verdict is a scoped pass...
  assert.equal(out.status, "PASS_SCOPED", `returned status must be PASS_SCOPED, got ${out.status}`);
  assert.deepEqual(out.reasons, []);
  assert.equal(out.persisted, true);

  // ...so the bytes on disk must agree with it, and must carry the persistence fact.
  const onDisk = JSON.parse(disk.json);
  assert.equal(onDisk.status, "PASS_SCOPED", `disk status must match the returned verdict, got ${onDisk.status}`);
  assert.deepEqual(onDisk.statusReasons, [], `disk reasons must match, got ${JSON.stringify(onDisk.statusReasons)}`);
  assert.equal(
    onDisk.receipts.finalPersisted,
    true,
    "the persisted artifact must record receipts.finalPersisted=true for a successful write",
  );
  // And the in-memory object printed to stdout must be the same verdict.
  assert.equal(evidence.status, out.status);
});

test("final-write failure denies PASS and stays honest about persistence", () => {
  const evidence = finalizableEvidence();
  const out = finalizeRun({
    evidence,
    write: () => false, // persistence failed
    receipt: () => true,
  });
  assert.equal(out.status, "NOT_PASS");
  assert.equal(out.persisted, false);
  assert.equal(evidence.receipts.finalPersisted, false);
  assert.ok(
    out.reasons.includes("final-persist-failed"),
    `a failed final write must deny PASS with a reason, got ${JSON.stringify(out.reasons)}`,
  );
});

test("final receipt failure is reported, never swallowed", () => {
  const evidence = finalizableEvidence();
  const seen = [];
  const out = finalizeRun({
    evidence,
    write: () => true,
    receipt: (payload) => {
      seen.push(payload);
      return false; // e.g. ledger write threw inside the lifecycle
    },
  });
  assert.equal(seen.length, 1, "the final receipt must be attempted exactly once");
  assert.equal(seen[0].status, out.status, "the receipt must record the final verdict status");
  assert.equal(out.receipt, false, "a failed receipt must be surfaced to the caller");
  assert.equal(out.status, "PASS_SCOPED", "a receipt failure is separate from the product verdict");
});

// ---------------------------------------------------------------------------
// Verdict vs deliverable (DESIGN-BR11 "final persistence and final receipt are
// distinct", root freeze 2026-11-24).
//
// A failed final receipt must NOT rewrite the measured product verdict, but it
// also must not escape as a clean deliverable. `deliverable` is what any caller
// needs in order to integrate/package/release, and it must be false whenever
// either the final write or the final receipt failed.
// ---------------------------------------------------------------------------

test("a clean run is both PASS_SCOPED and a deliverable", () => {
  const evidence = finalizableEvidence();
  const out = finalizeRun({ evidence, write: () => true, receipt: () => true });
  assert.equal(out.status, "PASS_SCOPED");
  assert.equal(out.persisted, true);
  assert.equal(out.receipt, true);
  assert.equal(out.deliverable, true, "a run whose write and receipt both succeeded is deliverable");
});

test("a failed final receipt keeps the verdict but is NOT a deliverable", () => {
  const evidence = finalizableEvidence();
  const out = finalizeRun({ evidence, write: () => true, receipt: () => false });
  assert.equal(out.status, "PASS_SCOPED", "the measured product verdict must not be rewritten");
  assert.equal(out.persisted, true, "the artifact write really did succeed");
  assert.equal(out.receipt, false);
  assert.equal(
    out.deliverable,
    false,
    "a run with an incomplete ledger must never be reported as a clean deliverable",
  );
});

test("a failed final persistence denies PASS and is NOT a deliverable", () => {
  const evidence = finalizableEvidence();
  const out = finalizeRun({ evidence, write: () => false, receipt: () => true });
  assert.equal(out.status, "NOT_PASS", "persistence failure still denies PASS");
  assert.equal(out.persisted, false);
  assert.equal(out.deliverable, false);
});

test("deliverable is never derived from status alone", () => {
  // Same status, opposite deliverability: proves the two signals are independent.
  const okEvidence = finalizableEvidence();
  const okOut = finalizeRun({ evidence: okEvidence, write: () => true, receipt: () => true });

  const badEvidence = finalizableEvidence();
  const badOut = finalizeRun({ evidence: badEvidence, write: () => true, receipt: () => false });

  assert.equal(okOut.status, badOut.status, "both runs measured the same product verdict");
  assert.notEqual(
    okOut.deliverable,
    badOut.deliverable,
    "deliverability must differ even though the status is identical",
  );
});

test("finalizeRun computes passed/failed from the real cases, not from the caller", () => {
  const cases = CASE_IDS.map((id) => okVerdictCase(id));
  const evidence = { ...cleanEvidence(cases), passed: 99, failed: 99 };
  const out = finalizeRun({ evidence, write: () => true, receipt: () => true });
  assert.equal(evidence.passed, 7);
  assert.equal(evidence.failed, 0);
  assert.equal(out.status, "PASS_SCOPED");
});

test("main() routes through the extracted finalizer instead of inlining the order", () => {
  const src = PROBE_BUF.toString("utf8");
  assert.ok(src.includes("const verdict = finalizeRun({"), "main must call the extracted finalizer");
  // The exit code follows `deliverable`, not the raw status. DESIGN-BR11 (2026-11-24)
  // separates the measured product verdict from deliverability so a run with a failed
  // final ledger receipt keeps a truthful PASS_SCOPED status but cannot produce a
  // green CI result. Asserting the old status-only shape would re-conflate them.
  assert.ok(
    src.includes('if (verdict.deliverable !== true) process.exitCode = 1;'),
    "exit code must follow the deliverable signal",
  );
  assert.ok(
    !src.includes('if (verdict.status !== "PASS_SCOPED") process.exitCode = 1;'),
    "the status-only exit rule must be gone, or a failed ledger would still exit 0",
  );
  // The stale-order shape must be gone: no second inline re-evaluation after the write.
  assert.ok(
    !src.includes("// Re-evaluate: a failed final persistence must deny PASS."),
    "the inline re-evaluate block must be replaced by the helper, not duplicated",
  );
  assert.ok(src.includes("export function finalizeRun("), "the finalizer must be importable for offline control");
});

// ================================================================ transport

test("transport rejects every pending command on settlement and counts them", async () => {
  const sentFrames = [];
  const socket = { send: (payload) => sentFrames.push(payload) };
  const transport = createTransport({ socket, timeoutMs: 50 });
  const p1 = transport.send("A");
  const p2 = transport.send("B");
  assert.equal(transport.pendingCount(), 2);
  assert.equal(sentFrames.length, 2);
  const rejected = transport.settlePending("socket closed before reply");
  assert.equal(rejected, 2);
  assert.equal(transport.pendingCount(), 0);
  assert.equal(transport.stats.rejectedOnClose, 2);
  await assert.rejects(p1, /socket closed before reply/);
  await assert.rejects(p2, /socket closed before reply/);
});

test("transport resolves replies, surfaces CDP errors and never absorbs them", async () => {
  const socket = { send: () => {} };
  const transport = createTransport({ socket, timeoutMs: 500 });
  const okP = transport.send("Page.enable");
  const [frame] = [JSON.parse(JSON.stringify({ id: 1, result: { ok: true } }))];
  transport.handle(JSON.stringify({ id: frame.id, result: { ok: true } }));
  assert.deepEqual(await okP, { ok: true });
  assert.equal(transport.stats.replies, 1);

  const badP = transport.send("Page.navigate");
  transport.handle(JSON.stringify({ id: 2, error: { message: "nope", data: { code: "E_X" } } }));
  await assert.rejects(badP, (error) => {
    assert.equal(error.message, "nope");
    assert.deepEqual(error.details, { code: "E_X" });
    return true;
  });
});

test("transport records a send failure and an event-handler failure without crashing", async () => {
  const socket = {
    send: () => {
      throw new Error("ws closed");
    },
  };
  const transport = createTransport({ socket, timeoutMs: 50 });
  await assert.rejects(transport.send("A"), /ws closed/);
  assert.equal(transport.errors.length, 1);
  assert.match(transport.errors[0].where, /send:A/);

  const transport2 = createTransport({
    socket: { send: () => {} },
    timeoutMs: 50,
    onEvent: () => {
      throw new Error("event handler boom");
    },
  });
  transport2.handle(JSON.stringify({ method: "Page.frameNavigated", params: {} }));
  assert.equal(transport2.errors.length, 1);
  assert.match(transport2.errors[0].where, /event:Page.frameNavigated/);
  assert.equal(transport2.errors[0].message, "event handler boom");
});

test("transport records malformed frames and unknown ids without throwing", () => {
  const transport = createTransport({ socket: { send: () => {} }, timeoutMs: 50 });
  transport.handle("{not json");
  assert.equal(transport.errors.length, 1);
  assert.equal(transport.errors[0].where, "parse");
  transport.handle(JSON.stringify({ id: 999, result: {} }));
  assert.equal(transport.stats.replies, 0, "an unknown id must not be counted as a reply");
  assert.equal(transport.errors.length, 1);
});

test("withDeadline rejects with the label and keeps short work fast", async () => {
  await assert.rejects(withDeadline(new Promise(() => {}), 20, "stuck"), /stuck exceeded 20ms/);
  assert.equal(await withDeadline(Promise.resolve(7), 200, "quick"), 7);
});

// ============================================================ ownership proof

test("probe reads no artifact and spawns nothing at module scope", () => {
  // Static proof from the frozen source: artifact reads live inside preflight/main, and
  // every process start goes through the lifecycle's injected spawn.
  const src = PROBE_BUF.toString("utf8");
  assert.ok(src.includes("export function defaultPreflightIo"), "artifact paths must be built by an explicit io factory");
  assert.ok(src.includes("spawn,"), "spawn is only passed into the lifecycle");
  assert.equal((src.match(/spawn\(/g) ?? []).length, 1, "exactly one spawn call site, inside the lifecycle");
  assert.ok(src.includes("pathToFileURL(process.argv[1]).href === import.meta.url"), "direct-invocation guard present");
  assert.ok(src.includes("REFUSED"), "default path must be an explicit refusal");
});
