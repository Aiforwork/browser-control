// test/live/type-identity.mjs — BR11 packaged-core type identity probe (OPT-IN, root-run only).
//
// SCOPE (docs/DESIGN-BR11-TYPE-IDENTITY.md, section "Packaged browser acceptance",
// root freeze 2026-11-12): the SHIPPED core, unpacked from a verified release ZIP, driven
// through a host adapter. NOT the installed extension, NOT the bridge, NOT an MCP session,
// NOT relay isolation, NOT all of D04. One real Chrome main-frame tab, one client.
//
// Default invocation refuses: status NOT_RUN, startups 0, nothing spawned, no ZIP read.
//   node test/live/type-identity.mjs
//   node test/live/type-identity.mjs --live --harness-sha=<hex> --zip-sha=<hex> --budget=1
//
// Imports are inert: this module exports pure helpers plus `main`, and only runs `main`
// when executed directly. test/unit/type-identity-probe.test.mjs imports it without
// spawning anything.
//
// Every identity change comes from a REAL Page.navigate observed through REAL frame
// events. No document-identity map is mutated, no AX tree or geometry is synthesized.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

export const ROOT = resolve(import.meta.dirname, "../..");
export const PROBE_PATH = resolve(import.meta.dirname, "type-identity.mjs");
export const ADAPTER_PATH = join(ROOT, "test/harness.mjs");
export const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
export const ZIP_NAME = "opencode-browser-control-v2.43.0.zip";
export const PROFILE_PREFIX = "br11-type-identity-";
export const WORK_PREFIX = "br11-type-identity-work-";
export const LIMITS = { cmdMs: 8000, settleMs: 15000, pollMs: 20, closeMs: 2000 };

/** Strict seven IDs: no missing, no extra, no duplicates. */
export const CASE_IDS = Object.freeze([
  "unchanged-plain-insert",
  "inspect-nav-denied",
  "snippet-post-first-down",
  "paste-helper-second-inspect-focus",
  "paste-postwrite-submit-no-enter",
  "contenteditable-postwrite-submit-no-enter",
  "fresh-snapshot-recovery",
]);

export const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function argValue(argv, name) {
  const prefix = `--${name}=`;
  const hit = argv.find((a) => a.startsWith(prefix));
  return hit === undefined ? null : hit.slice(prefix.length);
}

export function withDeadline(promise, ms, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} exceeded ${ms}ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** A seam callback that threw must never be reported as a product verdict. */
export class InterceptorError extends Error {
  constructor(where, cause) {
    super(`fixture seam failed at ${where}: ${cause?.message ?? cause}`);
    this.name = "InterceptorError";
    this.where = where;
    this.cause = cause;
  }
}

// ---------------------------------------------------------------- preflight

export const REFUSALS = Object.freeze({
  noLive: "missing --live",
  chromeMissing: "chrome-missing",
  budget: "budget-must-be-exactly-1",
  harnessShaAbsent: "missing-expected-harness-sha",
  zipShaAbsent: "missing-expected-zip-sha",
  probeShaMismatch: "probe-sha-mismatch",
  manifestMissing: "release-manifest-missing",
  artifactMissing: "artifact-missing",
  manifestUnreadable: "release-manifest-unreadable",
  manifestZipName: "manifest-zip-name-mismatch",
  manifestDirty: "manifest-source-not-clean",
  manifestCommit: "manifest-source-commit-missing",
  manifestBytes: "manifest-bytes-drift",
  manifestSha: "manifest-sha-drift",
  zipShaMismatch: "expected-zip-sha-mismatch",
});

const HEX64 = /^[a-f0-9]{64}$/;
const HEX40 = /^[a-f0-9]{40}$/;

/**
 * Pure gate. `io` injects every filesystem/sha touch so the unit test can drive real
 * refusal branches without a Chrome, a ZIP, or a spawn.
 *   io = { argv, exists(path), read(path)->Buffer, probePath, manifestPath, zipPath, zipName }
 * Returns { ok: true, gate } or { ok: false, refusal: { reason, detail } }.
 */
export function preflight({ argv = [], io } = {}) {
  const refuse = (reason, detail = {}) => ({ ok: false, refusal: { reason, detail } });
  const live = argv.includes("--live");
  if (!live) return refuse(REFUSALS.noLive);
  if (!io.exists(io.chromePath)) return refuse(REFUSALS.chromeMissing, { chrome: io.chromePath });
  if (argValue(argv, "budget") !== "1") return refuse(REFUSALS.budget, { budget: argValue(argv, "budget") });

  const probeSha = argValue(argv, "harness-sha"); // pins THIS probe, not the adapter
  const zipSha = argValue(argv, "zip-sha");
  if (!HEX64.test(String(probeSha))) return refuse(REFUSALS.harnessShaAbsent);
  if (!HEX64.test(String(zipSha))) return refuse(REFUSALS.zipShaAbsent);

  const actualProbe = sha256(io.read(io.probePath));
  if (actualProbe !== probeSha) return refuse(REFUSALS.probeShaMismatch, { expected: probeSha, actual: actualProbe });
  // The adapter harness is pinned separately and only recorded; it is never conflated
  // with the probe pin.
  const adapterSha256 = sha256(io.read(io.adapterPath));

  if (!io.exists(io.manifestPath)) return refuse(REFUSALS.manifestMissing, { manifest: "dist/release-manifest.json" });
  if (!io.exists(io.zipPath)) return refuse(REFUSALS.artifactMissing, { zip: `dist/${io.zipName}` });
  let manifest;
  try {
    manifest = JSON.parse(io.read(io.manifestPath).toString("utf8"));
  } catch (error) {
    return refuse(REFUSALS.manifestUnreadable, { message: String(error?.message ?? error).slice(0, 200) });
  }
  if (manifest.zip !== io.zipName) return refuse(REFUSALS.manifestZipName, { manifestZip: manifest.zip, expected: io.zipName });
  if (manifest.source?.dirty !== false) return refuse(REFUSALS.manifestDirty, { dirty: manifest.source?.dirty ?? null });
  if (!HEX40.test(String(manifest.source?.commit ?? ""))) return refuse(REFUSALS.manifestCommit);

  const buf = io.read(io.zipPath);
  const actual = { bytes: buf.length, sha256: sha256(buf) };
  if (manifest.bytes !== actual.bytes) return refuse(REFUSALS.manifestBytes, { manifest: manifest.bytes, actual: actual.bytes });
  if (manifest.sha256 !== actual.sha256) return refuse(REFUSALS.manifestSha, { manifest: manifest.sha256, actual: actual.sha256 });
  if (actual.sha256 !== zipSha) return refuse(REFUSALS.zipShaMismatch, { expected: zipSha, actual: actual.sha256 });

  return { ok: true, gate: { manifest, probeSha, zipSha, adapterSha256, bytes: actual.bytes } };
}

export function defaultPreflightIo() {
  return {
    exists: (p) => existsSync(p),
    read: (p) => readFileSync(p),
    probePath: PROBE_PATH,
    adapterPath: ADAPTER_PATH,
    chromePath: CHROME,
    manifestPath: join(ROOT, "dist/release-manifest.json"),
    zipPath: join(ROOT, "dist", ZIP_NAME),
    zipName: ZIP_NAME,
  };
}

export function refusalReport(reason, detail = {}) {
  return { status: "NOT_RUN", decision: "REFUSED", ran: false, startups: 0, reason, ...detail, cases: [] };
}

// -------------------------------------------------------------- lifecycle

/**
 * Hardened BR10 lifecycle semantics, self-contained (no cross-worktree import):
 *  - durable per-path allocation receipts gate later allocation and effects
 *  - owned unzip/Chrome children: immediate error listeners, bounded waits,
 *    exact-child settlement, no removal while unsettled
 *  - Browser.close truthfully dispatched, no PASS on forced termination
 *  - final persistence failure denies PASS
 * Every io primitive is injected so the unit test can exercise the real branches.
 */
export function createLifecycle({
  io,
  limits = LIMITS,
  profilePrefix = PROFILE_PREFIX,
  workPrefix = WORK_PREFIX,
  tmpRoot = null,
  workRoot = null,
} = {}) {
  const paths = [];
  const children = [];
  const receipts = Object.create(null);
  const receiptFailures = [];
  const state = {
    forcedStop: false,
    closeDispatched: false,
    finalPersist: false,
    settledCleanly: false,
    removed: Object.create(null),
    retained: [],
  };

  const receipt = (phase, extra = {}) => {
    const at = io.now();
    const body = { phase, at, owned: { paths: paths.slice(), children: children.map((c) => c.describe()) }, ...extra };
    try {
      io.mkdirp(io.distDir);
      io.write(io.ledgerPath, JSON.stringify(body, null, 2));
      receipts[phase] = { ok: true, at };
      return true;
    } catch (error) {
      receipts[phase] = { ok: false, at, error: String(error?.message ?? error).slice(0, 200) };
      receiptFailures.push({ phase, error: receipts[phase].error });
      return false;
    }
  };

  const requireReceipt = (phase) => {
    if (receipts[phase]?.ok !== true) {
      const error = new Error(`lifecycle receipt missing or failed: ${phase}`);
      error.lifecycle = true;
      error.phase = phase;
      throw error;
    }
  };

  const containedIn = (dir, prefix) =>
    resolve(dir).startsWith(resolve(io.tmpRoot) + sep) && basename(dir).startsWith(prefix);

  const allocatePath = (prefix) => {
    requireReceipt("allocated"); // allocation is gated by the durable receipt
    const dir = io.mkdtemp(join(io.tmpRoot, prefix));
    if (!containedIn(dir, prefix)) throw new Error(`allocated path escaped tmp root: ${dir}`);
    paths.push({ dir, prefix });
    return dir;
  };

  const startChild = ({ kind, cmd, args, options = {} }) => {
    requireReceipt("allocated");
    let spawnError = null;
    const raw = io.spawn(cmd, args, options);
    // Listeners BEFORE any await so a lost pid can never become an unhandled error.
    raw.on("error", (error) => {
      spawnError = error;
    });
    const record = {
      kind,
      pid: raw.pid ?? null,
      allocatedAt: io.now(),
      terminated: false,
      settledAfterKill: null,
      exitCode: null,
      signalCode: null,
      describe() {
        return { kind, pid: record.pid, allocatedAt: record.allocatedAt, terminated: record.terminated };
      },
      spawnError: () => spawnError,
    };
    children.push(record);
    return { child: raw, record };
  };

  const waitExit = async (child, ms, label) => {
    const exited = new Promise((r) => child.once("exit", (code, signal) => r({ code, signal })));
    return withDeadline(exited, ms, label);
  };

  const settleChild = async (raw, record, ms = limits.settleMs, label = "natural exit") => {
    if (raw.exitCode !== null && raw.exitCode !== undefined) {
      record.exitCode = raw.exitCode;
      record.signalCode = raw.signalCode ?? null;
      return { settled: true, exitCode: record.exitCode, signalCode: record.signalCode };
    }
    const outcome = await withDeadline(
      new Promise((r) => raw.once("exit", (code, signal) => r({ code, signal }))),
      ms,
      label,
    ).catch(() => null);
    if (outcome) {
      record.exitCode = outcome.code;
      record.signalCode = outcome.signal ?? null;
    }
    return { settled: Boolean(outcome), exitCode: record.exitCode, signalCode: record.signalCode };
  };

  const killOwnedChild = async (raw, record, ms = limits.cmdMs) => {
    state.forcedStop = true;
    record.terminated = true;
    // The exit listener is attached BEFORE the kill: a child that exits synchronously (or
    // extremely fast) must not be missed, or the path could look unsettled forever.
    const exited = new Promise((r) => raw.once("exit", (code, signal) => r({ code, signal })));
    try {
      raw.kill();
    } catch {}
    const settled = await withDeadline(
      exited,
      ms,
      "owned child settle",
    )
      .then((o) => {
        record.exitCode = o.code;
        record.signalCode = o.signal ?? null;
        return true;
      })
      .catch(() => false);
    record.settledAfterKill = settled;
    return settled;
  };

  const proveGone = (pid) => {
    if (!Number.isInteger(pid)) return null;
    try {
      io.killProbe(pid, 0);
      return false;
    } catch (error) {
      return error?.code === "ESRCH";
    }
  };

  const closeBrowser = async (send, ms = limits.closeMs) => {
    // Dispatch is recorded by the SEND attempt, never by an ACK: a close races its own
    // reply, so requiring one would falsely report "not dispatched".
    try {
      const attempt = send("Browser.close", {});
      if (attempt && typeof attempt.catch === "function") attempt.catch(() => {});
      state.closeDispatched = true;
    } catch {
      state.closeDispatched = false; // a throwing send is truthfully not dispatched
    }
    await sleep(Math.min(ms, 50));
    return state.closeDispatched;
  };

  const removeOwnedPath = async (entry) => {
    const { dir, prefix } = entry;
    if (!containedIn(dir, prefix)) {
      state.removed[prefix] = "refused-uncontained";
      state.retained.push(prefix);
      return false;
    }
    if (state.forcedStop) {
      state.removed[prefix] = "retained:forced-stop";
      state.retained.push(prefix);
      return false;
    }
    if (!state.settledCleanly) {
      state.removed[prefix] = "retained:unsettled";
      state.retained.push(prefix);
      return false;
    }
    let ok = false;
    for (let attempt = 0; attempt < 20 && !ok; attempt++) {
      try {
        io.rmrf(dir);
        ok = true;
      } catch {
        await sleep(50);
      }
    }
    state.removed[prefix] = ok;
    if (!ok) state.retained.push(prefix);
    return ok;
  };

  const markSettled = ({ exitCode, signalCode, pidGone }) => {
    state.settledCleanly = exitCode === 0 && signalCode === null && pidGone === true;
    return state.settledCleanly;
  };

  const persistFinal = (path, payload) => {
    try {
      io.mkdirp(io.distDir);
      io.write(path, JSON.stringify(payload, null, 2));
      state.finalPersist = true;
    } catch {
      state.finalPersist = false;
    }
    return state.finalPersist;
  };

  return {
    paths,
    children,
    receipts,
    receiptFailures,
    state,
    receipt,
    requireReceipt,
    containedIn,
    allocatePath,
    startChild,
    waitExit,
    settleChild,
    killOwnedChild,
    proveGone,
    closeBrowser,
    removeOwnedPath,
    markSettled,
    persistFinal,
  };
}

// ---------------------------------------------------------------- verdict

/**
 * Fail-closed verdict. Absence-only positives are rejected: a positive case must carry
 * at least one real assertion, and every negative case must prove its seam was reached.
 */
export function evaluateVerdict(evidence, expectedIds = CASE_IDS) {
  const reasons = [];
  const cases = Array.isArray(evidence?.cases) ? evidence.cases : [];
  const ids = cases.map((c) => c.id);
  const seen = new Set();
  for (const id of ids) {
    if (seen.has(id)) reasons.push(`duplicate-case:${id}`);
    seen.add(id);
  }
  for (const id of expectedIds) if (!seen.has(id)) reasons.push(`missing-case:${id}`);
  for (const id of ids) if (!expectedIds.includes(id)) reasons.push(`extra-case:${id}`);

  for (const c of cases) {
    if (c?.ok !== true) reasons.push(`case-failed:${c?.id}`);
    if (c?.fixtureError) reasons.push(`fixture-error:${c?.id}`);
    if (!(Number(c?.assertions) >= 1)) reasons.push(`absence-only:${c?.id}`);
    if (c?.requiresSeam === true && c?.seamReached !== true) reasons.push(`seam-not-reached:${c?.id}`);
  }

  if (evidence?.fatal) reasons.push("fatal");
  if (evidence?.startups !== 1) reasons.push(`startups:${evidence?.startups}`);
  if (evidence?.cleanup?.closeDispatched !== true) reasons.push("close-not-dispatched");
  if (evidence?.cleanup?.forcedStop === true) reasons.push("forced-stop");
  if (evidence?.cleanup?.settledCleanly !== true) reasons.push("not-settled-cleanly");
  if (evidence?.cleanup?.pidGone !== true) reasons.push("pid-not-proven-gone");
  if (evidence?.cleanup?.retained?.length) reasons.push(`retained:${evidence.cleanup.retained.join(",")}`);
  if (evidence?.receipts?.beforeEffects !== true) reasons.push("receipt-missing-before-effects");
  if (evidence?.receipts?.finalPersisted !== true) reasons.push("final-persist-failed");

  return { status: reasons.length ? "NOT_PASS" : "PASS_SCOPED", reasons };
}

// --------------------------------------------------------------- finalization

/**
 * The real finalization sequence, extracted so it can be exercised with injected I/O.
 *
 * Honest two-phase durable write (no unsupported truth flag):
 *
 *  1. A PRE-WRITE persists the truthful pre-persistence state, where
 *     `receipts.finalPersisted` is still `false` and the verdict is therefore `NOT_PASS`.
 *     If that write fails, nothing is claimed: the run is `NOT_PASS`, `persisted:false`,
 *     `receipts.finalPersisted` stays `false`, and the failure is reported.
 *  2. Only because that write actually succeeded is `receipts.finalPersisted` set to
 *     `true` (the artifact path is now proven writable) and the final verdict computed.
 *  3. The FINAL artifact — the one that carries `finalPersisted:true` and the final
 *     verdict — is written. If this second write fails, the PASS claim is withdrawn:
 *     the flag is reset to `false`, the verdict is recomputed to `NOT_PASS`, and one
 *     best-effort write attempts to leave that honest state on disk. Its own result is
 *     never claimed.
 *  4. The final receipt (ledger) is attempted with the verdict that will actually be
 *     printed. A receipt failure is returned as `receipt:false` and is a separate
 *     ledger-record fact, not a re-derivation of the product verdict.
 *
 * `write(evidence)` must serialize at call time (that is what the disk sees).
 */
export function finalizeRun({ evidence, write, receipt = () => undefined, evaluate = evaluateVerdict } = {}) {
  const apply = (verdict) => {
    evidence.status = verdict.status;
    evidence.statusReasons = verdict.reasons;
    evidence.passed = evidence.cases.filter((c) => c.ok).length;
    evidence.failed = evidence.cases.filter((c) => !c.ok).length;
    return verdict;
  };

  // --- phase 1: truthful pre-persistence record ---------------------------------
  apply(evaluate(evidence)); // receipts.finalPersisted === false here
  const preWriteOk = write(evidence) === true;
  if (!preWriteOk) {
    evidence.receipts.finalPersisted = false;
    const blocked = apply(evaluate(evidence));
    const receiptResult = receipt({ status: blocked.status, cleanup: evidence.cleanup });
    return {
      status: blocked.status,
      reasons: blocked.reasons,
      persisted: false,
      receipt: receiptResult,
      // A failed final write already denied PASS; it is also never deliverable.
      deliverable: false,
    };
  }

  // --- phase 2: final artifact with a supported finalPersisted:true --------------
  evidence.receipts.finalPersisted = true; // justified: the write above really succeeded
  const finalVerdict = apply(evaluate(evidence));
  const finalWriteOk = write(evidence) === true;

  if (!finalWriteOk) {
    // Do not leave an unsupported PASS claim behind: withdraw it, then try once to
    // persist the honest state. That best-effort result is not reported as success, and
    // the failure is already visible through `persisted:false` + the NOT_PASS verdict.
    //
    // Known, accepted asymmetry: if this repair write happens to succeed, the injected
    // `write` may record its own success (e.g. lifecycle.state.finalPersist = true) while
    // `evidence.receipts.finalPersisted` stays deliberately false here. That is correct —
    // the flag means "a truthful final artifact was persisted under the final verdict",
    // which never happened in this branch — but an auditor reading only the write callback's
    // internal state would see the two disagree. The returned `persisted:false` and the
    // NOT_PASS verdict are the authoritative signals; the repair result is never claimed.
    evidence.receipts.finalPersisted = false;
    const withdrawn = apply(evaluate(evidence));
    write(evidence); // best effort only; never claimed
    const receiptResult = receipt({ status: withdrawn.status, cleanup: evidence.cleanup });
    return {
      status: withdrawn.status,
      reasons: withdrawn.reasons,
      persisted: false,
      receipt: receiptResult,
      deliverable: false,
    };
  }

  const receiptResult = receipt({ status: finalVerdict.status, cleanup: evidence.cleanup });
  return {
    status: finalVerdict.status,
    reasons: finalVerdict.reasons,
    persisted: true,
    receipt: receiptResult,
    // `status` reports what the seven cases measured; `deliverable` reports whether
    // this run may be integrated/packaged/released. A failed final receipt keeps the
    // verdict truthful but must never escape as a clean deliverable.
    deliverable: receiptResult === true,
  };
}

// --------------------------------------------------------------- fixture

export function createFixtureStore() {
  return { counts: new Map() };
}

const cell = (store, key) => {
  let rec = store.counts.get(key);
  if (!rec) {
    rec = { enter: 0, value: null, valuePosts: 0, lastField: null };
    store.counts.set(key, rec);
  }
  return rec;
};

export function pageMarkup(key) {
  return `<!doctype html><meta charset="utf-8"><title>BR11 ${key}</title>
<body style="margin:0;font:14px sans-serif">
<main><h1>BR11 ${key}</h1>
<label for="field">Field</label><input id="field" name="field" aria-label="Field" style="display:block;width:240px;height:28px">
<div id="editor" role="textbox" aria-label="Editor" contenteditable="true" style="display:block;width:240px;min-height:40px;border:1px solid #999"></div>
<p id="hits">0</p></main>
<script>
const K = new URLSearchParams(location.search).get('k') || 'anon';
const post = (p, b) => fetch(p + '?k=' + encodeURIComponent(K), {method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify(b)}).catch(()=>{});
document.addEventListener('keydown', (e) => { if (e.key === 'Enter') post('/enter', {k:K}); }, true);
const onInput = (e) => { const el = e.target; post('/value', {k:K, field: el.id || '', value: el.id === 'editor' ? el.innerText : el.value}); };
document.getElementById('field').addEventListener('input', onInput);
document.getElementById('editor').addEventListener('input', onInput);
</script></body>`;
}

/**
 * Pure router for the fixture server. Returns { status, type, body } so the unit test can
 * assert per-document counter isolation without opening a socket.
 */
export function fixtureRoute(store, { method, url, body = "" }) {
  const u = url instanceof URL ? url : new URL(String(url), "http://127.0.0.1");
  const key = u.searchParams.get("k") || "anon";
  if (method === "POST" && u.pathname === "/enter") {
    const rec = cell(store, key);
    rec.enter += 1;
    return { status: 200, type: "application/json", body: JSON.stringify({ k: key, enter: rec.enter }) };
  }
  if (method === "POST" && u.pathname === "/value") {
    let payload = {};
    try {
      payload = JSON.parse(body || "{}");
    } catch {}
    const rec = cell(store, key);
    rec.valuePosts += 1;
    rec.value = typeof payload.value === "string" ? payload.value : rec.value;
    rec.lastField = typeof payload.field === "string" ? payload.field : rec.lastField;
    return { status: 200, type: "application/json", body: JSON.stringify({ k: key, posts: rec.valuePosts }) };
  }
  if (method === "GET" && u.pathname === "/counts") {
    const rec = store.counts.get(key) ?? { enter: 0, value: null, valuePosts: 0, lastField: null };
    return { status: 200, type: "application/json", body: JSON.stringify({ k: key, ...rec }) };
  }
  if (method === "GET" && u.pathname === "/doc") {
    return { status: 200, type: "text/html; charset=utf-8", body: pageMarkup(key) };
  }
  return { status: 404, type: "text/plain", body: "not found" };
}

export function startFixture({ createServerFn = createHttpServer } = {}) {
  const store = createFixtureStore();
  const server = createServerFn((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const out = fixtureRoute(store, {
        method: req.method,
        url: new URL(req.url, "http://127.0.0.1"),
        body: Buffer.concat(chunks).toString("utf8"),
      });
      res.writeHead(out.status, { "content-type": out.type });
      res.end(out.body);
    });
  });
  const ready = new Promise((r) => server.listen(0, "127.0.0.1", r));
  const api = {
    store,
    docUrl(key) {
      const origin = `http://127.0.0.1:${server.address().port}`;
      return `${origin}/doc?k=${encodeURIComponent(key)}`;
    },
    async entries(key) {
      const origin = `http://127.0.0.1:${server.address().port}`;
      const res = await fetch(`${origin}/counts?k=${encodeURIComponent(key)}`);
      return await res.json();
    },
    close: () => new Promise((r) => server.close(r)),
    ready,
    server,
  };
  return api;
}

// -------------------------------------------------------------- transport

/**
 * One raw page WebSocket with a pending-command map. Every failure mode is counted so a
 * probe crash cannot be mistaken for a product verdict.
 */
export function createTransport({ socket, timeoutMs = LIMITS.cmdMs, onEvent = null } = {}) {
  const pending = new Map();
  const errors = [];
  const stats = { sent: 0, replies: 0, timeouts: 0, rejectedOnClose: 0 };
  let seq = 0;

  const recordError = (where, error) => {
    errors.push({ where, message: String(error?.message ?? error).slice(0, 300), at: Date.now() });
  };

  /**
   * One logical send failure is recorded exactly once.
   *
   * The origin is carried in a per-request closure (`origin.where`) instead of being
   * written onto the error object: a rejected value may be frozen, primitive, or shared,
   * and the public payload must not grow a transport-private field. The inner catch only
   * tags the origin and rejects with the ORIGINAL error value (class/code intact); the
   * single `recordError` call lives in the outer catch, which also owns `stats.timeouts`.
   */
  const send = (method, params = {}, ms = timeoutMs, sessionId = null) => {
    const origin = { where: null };
    return withDeadline(
      new Promise((resolveP, rejectP) => {
        const id = ++seq;
        pending.set(id, { resolve: resolveP, reject: rejectP });
        stats.sent += 1;
        try {
          socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
        } catch (error) {
          pending.delete(id);
          origin.where = `send:${method}`;
          rejectP(error);
        }
      }),
      Number(ms) || timeoutMs,
      method,
    ).catch((error) => {
      if (/exceeded/.test(String(error?.message))) stats.timeouts += 1;
      recordError(origin.where ?? `await:${method}`, error);
      throw error;
    });
  };

  const handle = (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch (error) {
      recordError("parse", error);
      return;
    }
    if (msg.id !== undefined) {
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      stats.replies += 1;
      if (msg.error) {
        const error = new Error(msg.error.message);
        error.details = msg.error.data;
        p.reject(error);
      } else {
        p.resolve(msg.result);
      }
      return;
    }
    if (onEvent) {
      try {
        onEvent(msg);
      } catch (error) {
        recordError(`event:${msg.method}`, error);
      }
    }
  };

  const settlePending = (reason = "socket closed before reply") => {
    let n = 0;
    for (const p of pending.values()) {
      stats.rejectedOnClose += 1;
      n += 1;
      try {
        p.reject(new Error(reason));
      } catch {}
    }
    pending.clear();
    return n;
  };

  return {
    send,
    handle,
    settlePending,
    recordError,
    errors,
    stats,
    pendingCount: () => pending.size,
    seq: () => seq,
  };
}

// ------------------------------------------------------------------- seam

/**
 * Deterministic single-shot seam. `wants` is synchronous so the hot path never gains an
 * await; `fire` runs the armed action and records any interceptor failure BEFORE the
 * awaiting caller resumes.
 */
export function createSeam() {
  const state = {
    arm: null,
    fired: false,
    firedCount: 0,
    afterIndex: null,
    occurrences: 0,
    error: null,
    flags: Object.create(null),
  };
  return {
    state,
    arm(point, fn, { index } = {}) {
      state.arm = { point, fn, index };
      state.fired = false;
      state.error = null;
      state.afterIndex = null;
      state.occurrences = 0;
      return true;
    },
    disarm() {
      state.arm = null;
    },
    wants(point) {
      return state.arm !== null && state.arm.point === point;
    },
    async fire(point, atIndex) {
      if (!this.wants(point)) return false;
      state.occurrences += 1;
      if (state.arm.index !== undefined && state.occurrences !== state.arm.index) return false;
      const fn = state.arm.fn;
      state.arm = null;
      state.fired = true;
      state.afterIndex = atIndex;
      try {
        await fn();
      } catch (error) {
        state.error = new InterceptorError(point, error); // recorded before the caller resumes
      }
      return true;
    },
  };
}

export const REF_MARKERS = Object.freeze({
  // forms.inspectField body (lib/forms.js only)
  inspect: "draggable:Boolean(el.draggable)",
  // dom.setNativeValue body (lib/dom.js only)
  setter: "HTMLTextAreaElement.prototype:(el instanceof HTMLInputElement",
  // forms.pasteText ClipboardEvent preparation
  pastePrepared: "prevented:el.dispatchEvent(new ClipboardEvent",
  // forms.setEditableText applied/change/blur probe
  editApplied: "el.dispatchEvent(new Event('change',{bubbles:true}));let blurred",
});

/** Classify one rawSend call into a seam point, using real function bodies only. */
export function seamPointOf(method, params = {}) {
  const decl = String(params?.functionDeclaration ?? "");
  const expr = String(params?.expression ?? "");
  if (method === "Runtime.callFunctionOn" && decl.includes(REF_MARKERS.inspect)) return "inspect";
  if (method === "Runtime.callFunctionOn" && decl.includes(REF_MARKERS.pastePrepared)) return "paste-prepared";
  if (method === "Runtime.callFunctionOn" && decl.includes(REF_MARKERS.editApplied)) return "edit-applied";
  if (method === "Runtime.evaluate" && expr.includes("visibilityState")) return "activation";
  if (method === "Input.dispatchKeyEvent" && (params?.type === "keyDown" || params?.type === "rawKeyDown")) return "key-down";
  if (method === "DOM.focus") return "focus";
  return null;
}

/** Extract a snapshot ref for a named control from rendered snapshot text. */
export function refOnLine(text, needle) {
  for (const line of String(text ?? "").split("\n")) {
    if (!line.includes(needle)) continue;
    const m = /\[ref=([^\]\s]+)\]/.exec(line);
    if (m) return m[1];
  }
  return null;
}

// ------------------------------------------------- first-trigger-key validator
//
// Narrow, case-specific rule for the snippet probe. The seam fires AFTER one real
// `Input.dispatchKeyEvent` has been dispatched, so a mid-effect contract legitimately
// leaves exactly that one character committed in the OLD document. This validator states
// that precisely instead of demanding an empty field (which the frozen acceptance never
// required) and instead of inventing a "prefix of the target text" rule (the first trigger
// character is not a prefix of the expanded text).
//
// It is deliberately NOT generic: a non-printable prior press (Backspace/Enter) is a hard
// failure rather than harmless concatenation, because such a press could not have produced
// readable text and the expectation would become unfalsifiable.

const isPress = (c) =>
  c?.method === "Input.dispatchKeyEvent" && ["keyDown", "rawKeyDown"].includes(String(c?.params?.type ?? ""));
const isKeyUp = (c) => c?.method === "Input.dispatchKeyEvent" && String(c?.params?.type ?? "") === "keyUp";
const isInsertEvent = (c) => c?.method === "Input.insertText";

/** First character of a snippet trigger, using code points so a surrogate pair is one key. */
export function firstTriggerCharacter(trigger) {
  const chars = Array.from(String(trigger ?? ""));
  return chars.length ? chars[0] : "";
}

/** Minimal, serialisable payload of one press, for evidence. */
export function pressPayload(entry) {
  const p = entry?.params ?? {};
  return {
    type: String(p.type ?? ""),
    key: String(p.key ?? ""),
    code: String(p.code ?? ""),
    text: typeof p.text === "string" ? p.text : null,
  };
}

/**
 * Pure verdict for the snippet first-key case.
 *   before: ledger slice strictly BEFORE the seam (includes the real prior press)
 *   after:  ledger slice strictly AFTER the seam
 * Returns { ok, reason, detail } — never throws, so a caller can persist `detail` first.
 */
export function validateFirstTriggerKeyCase({ trigger, oldValue, before = [], after = [] } = {}) {
  const detail = {
    trigger: String(trigger ?? ""),
    firstChar: firstTriggerCharacter(trigger),
    oldValue: oldValue ?? null,
    priorPress: null,
    priorPressCount: 0,
    newPresses: 0,
    newInserts: 0,
    cleanupKeyUps: [],
  };
  const fail = (reason) => ({ ok: false, reason, detail });

  const first = detail.firstChar;
  if (!first) return fail("trigger-empty");
  if (oldValue === null || oldValue === undefined) return fail("old-value-not-captured");

  const presses = (Array.isArray(before) ? before : []).filter(isPress);
  detail.priorPressCount = presses.length;
  if (presses.length === 0) return fail("no-prior-press");
  if (presses.length > 1) return fail("extra-prior-press");

  detail.priorPress = pressPayload(presses[0]);
  const priorText = detail.priorPress.text;
  if (priorText === null || priorText === "") return fail("prior-press-not-printable");
  if (detail.priorPress.key !== first || priorText !== first) return fail("prior-press-not-first-trigger-key");
  if (String(oldValue) !== priorText) return fail("old-value-mismatch");

  const afterList = Array.isArray(after) ? after : [];
  detail.newPresses = afterList.filter(isPress).length;
  if (detail.newPresses !== 0) return fail("new-press-after-change");
  detail.newInserts = afterList.filter(isInsertEvent).length;
  if (detail.newInserts !== 0) return fail("new-insert-after-change");

  const pressedBefore = new Set(presses.map((c) => String(c?.params?.key ?? "")));
  detail.cleanupKeyUps = afterList.filter(isKeyUp).map((c) => String(c?.params?.key ?? ""));
  for (const key of detail.cleanupKeyUps) if (!pressedBefore.has(key)) return fail("unmatched-cleanup-keyup");

  return { ok: true, reason: "ok", detail };
}

// ------------------------------------------------------------------- main

async function main() {
  const gate = preflight({ argv: process.argv, io: defaultPreflightIo() });
  if (!gate.ok) {
    console.log(JSON.stringify(refusalReport(gate.refusal.reason, gate.refusal.detail), null, 2));
    process.exit(0); // a refusal is a successful no-op, never a product result
  }
  const { manifest, probeSha, zipSha, adapterSha256, bytes } = gate.gate;

  const stamp = new Date().toISOString().replaceAll(":", "-").replaceAll(".", "-");
  const evidencePath = join(ROOT, "dist", `br11-type-identity-${stamp}.json`);
  const ledgerPath = join(ROOT, "dist", `br11-type-identity-${stamp}.ledger.json`);

  const lifecycle = createLifecycle({
    io: {
      now: () => new Date().toISOString(),
      mkdirp: (p) => mkdirSync(p, { recursive: true }),
      write: (p, s) => writeFileSync(p, s),
      mkdtemp: (p) => mkdtempSync(p),
      rmrf: (p) => rmSync(p, { recursive: true, force: true }),
      spawn,
      killProbe: (pid, sig) => process.kill(pid, sig),
      tmpRoot: tmpdir(),
      distDir: join(ROOT, "dist"),
      ledgerPath,
    },
  });

  const evidence = {
    scope: "packaged core via host adapter; not installed extension/bridge/MCP live; not relay; not full D04",
    artifact: { zip: ZIP_NAME, bytes, sha256: zipSha, sourceCommit: manifest.source.commit },
    probeSha256: probeSha,
    adapterHarnessSha256: adapterSha256,
    requiredCases: CASE_IDS,
    cases: [],
    startups: 0,
  };

  // Durable receipts must exist BEFORE any path or child allocation.
  const receiptAllocated = lifecycle.receipt("allocated");
  const receiptsBeforeEffects = receiptAllocated === true;
  evidence.receipts = { beforeEffects: receiptsBeforeEffects, finalPersisted: false };

  let fixture = null;
  let transport = null;
  let socket = null;
  let chromeRecord = null;
  let chromeChild = null;
  const sent = [];

  try {
    if (!receiptsBeforeEffects) throw new Error("durable allocation receipt could not be written; refusing to allocate");

    const profile = lifecycle.allocatePath(PROFILE_PREFIX);
    const work = lifecycle.allocatePath(WORK_PREFIX);
    const unpackDir = join(work, "unpacked");
    mkdirSync(unpackDir, { recursive: true });
    evidence.ownership = { profile, work, unpackDir, evidence: evidencePath, ledger: ledgerPath };

    // ---- owned unzip child: immediate error listener, bounded wait, exact settlement
    const unzip = lifecycle.startChild({
      kind: "unzip",
      cmd: "powershell.exe",
      args: [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `Expand-Archive -LiteralPath '${join(ROOT, "dist", ZIP_NAME)}' -DestinationPath '${unpackDir}' -Force`,
      ],
      options: { windowsHide: true, stdio: "ignore" },
    });
    lifecycle.receipt("unzipping", { child: unzip.record.describe() });
    let unzipOutcome;
    try {
      unzipOutcome = await lifecycle.waitExit(unzip.child, LIMITS.cmdMs, "Expand-Archive");
    } catch (error) {
      if (unzip.record.spawnError()) throw new Error(`Expand-Archive spawn failed: ${unzip.record.spawnError().message}`);
      const settled = await lifecycle.killOwnedChild(unzip.child, unzip.record);
      throw new Error(`Expand-Archive ${error.message}; owned child killed, settled=${settled}`);
    }
    unzip.record.exitCode = unzipOutcome.code;
    unzip.record.signalCode = unzipOutcome.signal ?? null;
    if (unzip.record.spawnError()) throw new Error(`Expand-Archive spawn failed: ${unzip.record.spawnError().message}`);
    if (unzipOutcome.code !== 0) throw new Error(`Expand-Archive exit ${unzipOutcome.code}`);
    lifecycle.receipt("unzipped");

    const lib = (name) => pathToFileURL(join(unpackDir, "lib", name)).href;
    if (!existsSync(join(unpackDir, "lib", "tools.js"))) throw new Error("unpacked core missing lib/tools.js");
    const { registerTools } = await import(lib("tools.js"));
    const { CdpManager } = await import(lib("cdp.js"));
    const { RpcServer } = await import(lib("rpc.js"));
    const { registerDispatcher } = await import(lib("dispatch.js"));
    const { SnapshotStore } = await import(lib("refs.js"));
    const { TabLeases } = await import(lib("leases.js"));
    const { toWireError } = await import(lib("errors.js"));
    const { createChromeMock } = await import(pathToFileURL(ADAPTER_PATH).href);

    fixture = startFixture();
    await fixture.ready;

    // ---- owned Chrome child: pid evidence recorded before the first identity await
    const chrome = lifecycle.startChild({
      kind: "chrome",
      cmd: CHROME,
      args: [
        "--headless=new",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-networking",
        "--remote-debugging-port=0",
        `--user-data-dir=${profile}`,
        fixture.docUrl("boot"),
      ],
      options: { windowsHide: true, stdio: "ignore" },
    });
    chromeChild = chrome.child;
    chromeRecord = chrome.record;
    if (!Number.isInteger(chromeRecord.pid)) {
      throw new Error(`chrome reported no pid${chromeRecord.spawnError() ? `: ${chromeRecord.spawnError().message}` : ""}`);
    }
    evidence.startups = 1;
    lifecycle.receipt("chrome-allocated", { chrome: chromeRecord.describe() });

    const portFile = join(profile, "DevToolsActivePort");
    const untilPort = Date.now() + LIMITS.cmdMs;
    while (!existsSync(portFile)) {
      if (Date.now() > untilPort) throw new Error("DevToolsActivePort never appeared");
      await sleep(LIMITS.pollMs);
    }
    const port = Number(readFileSync(portFile, "utf8").split("\n")[0]);
    if (!Number.isInteger(port) || port <= 0) throw new Error("DevToolsActivePort is not a port");

    const list = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
    const page = list.find((t) => t.type === "page");
    if (!page?.webSocketDebuggerUrl) throw new Error("no page target exposed");

    const mockTab = 1;
    const mock = createChromeMock({
      tabs: [{ id: mockTab, title: "BR11", url: fixture.docUrl("boot"), active: true, windowId: 10 }],
    });
    const manager = new CdpManager({ callTimeoutMs: LIMITS.cmdMs });
    manager.init();

    socket = new WebSocket(page.webSocketDebuggerUrl);
    await withDeadline(
      new Promise((r, j) => {
        socket.onopen = r;
        socket.onerror = () => j(new Error("page websocket error"));
      }),
      LIMITS.cmdMs,
      "ws open",
    );

    const seam = createSeam();
    transport = createTransport({
      socket,
      onEvent: (msg) => mock.emitDebuggerEvent(mockTab, msg.method, msg.params ?? {}, msg.sessionId ?? null),
    });
    socket.onmessage = (event) => transport.handle(event.data);

    const navRevisionBefore = () => manager.docIdentity(mockTab)?.loaderId ?? null;
    const awaitLoaderChange = async (before) => {
      const until = Date.now() + LIMITS.cmdMs;
      while (Date.now() < until) {
        const now = manager.docIdentity(mockTab)?.loaderId ?? null;
        if (now && now !== before) return now;
        await sleep(LIMITS.pollMs);
      }
      throw new Error("real loader never changed");
    };
    const rawValue = async (expr) => {
      const r = await transport.send("Runtime.evaluate", { expression: expr, returnByValue: true });
      return r?.result?.value ?? null;
    };
    const fieldValue = () => rawValue("document.getElementById('field').value");
    const editorValue = () => rawValue("document.getElementById('editor').innerText");
    // Poll the fixture's own counters: the page POST is genuine async I/O, so asserting
    // immediately would be a flaky fixture, not a product signal.
    const awaitCounts = async (key, predicate, ms = 3000) => {
      const until = Date.now() + ms;
      let last = null;
      while (Date.now() < until) {
        last = await fixture.entries(key);
        if (predicate(last)) return last;
        await sleep(LIMITS.pollMs);
      }
      return last;
    };

    // The intercepted read dispatches FOR REAL FIRST, then a real navigation lands while
    // the tool still awaits it, then the original result is released.
    manager.rawSend = async (tabId, method, params = {}, timeoutMs, sessionId = null) => {
      sent.push({ method, params, sessionId });
      const point = seamPointOf(method, params);
      if (point && seam.wants(point)) {
        const result = await transport.send(method, params, timeoutMs, sessionId);
        await seam.fire(point, sent.length);
        if (seam.state.error) throw seam.state.error; // interceptor failure is NOT a product verdict
        return result;
      }
      return await transport.send(method, params, timeoutMs, sessionId);
    };

    const rpc = new RpcServer();
    const store = new SnapshotStore();
    registerTools(rpc, manager, { store, leases: new TabLeases(), getConfig: () => ({ allowRawCdp: true }) });
    registerDispatcher(rpc, {
      getIdentity: () => ({ instanceId: "br11-packaged-core" }),
      getSnapshotGeneration: (c, t) => store.get(c, t)?.generation ?? null,
    });
    rpc.onError = (e) => toWireError(e);
    let rpcSeq = 1;
    const waiters = new Map();
    rpc.send = (msg) => {
      if (msg.id === undefined) return;
      const done = waiters.get(msg.id);
      if (!done) return;
      waiters.delete(msg.id);
      done(msg);
    };
    const call = async (name, args = {}, clientId = "c1") => {
      const id = rpcSeq++;
      const p = new Promise((r) => waiters.set(id, r));
      await rpc.handle(
        JSON.stringify({ jsonrpc: "2.0", id, method: "tool.call", params: { name, arguments: args, clientId } }),
      );
      return p;
    };

    await manager.ensureAttached(mockTab);
    await transport.send("Page.enable");
    await transport.send("DOM.enable");

    const waitIdentity = async () => {
      const until = Date.now() + LIMITS.cmdMs;
      while (Date.now() < until) {
        if (manager.docIdentity(mockTab)?.known === true) return true;
        await sleep(LIMITS.pollMs);
      }
      throw new Error("identity never became provable");
    };
    const gotoDoc = async (key) => {
      const before = navRevisionBefore();
      await transport.send("Page.navigate", { url: fixture.docUrl(key) });
      if (before) await awaitLoaderChange(before);
      await waitIdentity();
      await sleep(LIMITS.pollMs);
    };
    const freshSnapshot = async () => {
      const snap = await call("snapshot", { tabId: mockTab, frames: false, force: true });
      if (snap.error) throw new Error(`snapshot failed: ${snap.error.message}`);
      return snap.result.text;
    };
    const navSeam = (key) => async () => {
      // Record the old-document evidence BEFORE navigation at the call site; this helper
      // only performs the real navigation and waits for the real loader change.
      const before = navRevisionBefore();
      if (!before) throw new Error("no proven loader before navigation");
      await transport.send("Page.navigate", { url: fixture.docUrl(key) });
      await awaitLoaderChange(before);
    };

    const inputSince = (mark) => sent.slice(mark).filter((c) => /^Input\./.test(String(c.method ?? "")));
    const keyDownsSince = (mark) =>
      sent.slice(mark).filter((c) => c.method === "Input.dispatchKeyEvent" && ["keyDown", "rawKeyDown"].includes(String(c.params?.type ?? "")));
    const enterDownsSince = (mark) =>
      keyDownsSince(mark).filter((c) => String(c.params?.key ?? "") === "Enter");
    const insertsSince = (mark) => sent.slice(mark).filter((c) => c.method === "Input.insertText");
    const focusesSince = (mark) => sent.slice(mark).filter((c) => c.method === "DOM.focus");
    const inspectsSince = (mark) =>
      sent.slice(mark).filter(
        (c) => c.method === "Runtime.callFunctionOn" && String(c.params?.functionDeclaration ?? "").includes(REF_MARKERS.inspect),
      );

    const runCase = async (id, { requiresSeam = false } = {}, body) => {
      const entry = { id, ok: false, assertions: 0, requiresSeam, seamReached: false, fixtureError: null };
      const assert = (cond, message) => {
        entry.assertions += 1;
        if (!cond) throw new Error(message);
      };
      try {
        await withDeadline(body({ entry, assert }), LIMITS.settleMs, id);
        entry.ok = true;
      } catch (error) {
        entry.failure = String(error?.message ?? error).slice(0, 500);
        if (error instanceof InterceptorError) entry.fixtureError = entry.failure;
      }
      entry.seamReached = seam.state.fired === true;
      evidence.cases.push(entry);
      seam.disarm();
      return entry;
    };

    const expectStale = (res, assert) => {
      assert(Boolean(res.error), "a stale operation must not report success");
      assert(res.error?.data?.code === "E_STALE_REF", `expected exactly E_STALE_REF, got ${JSON.stringify(res.error)}`);
      assert(res.result === undefined, "a stale operation must not return a success payload");
    };

    // CASE 1 — unchanged plain insert, verified over the independent raw socket.
    await runCase("unchanged-plain-insert", {}, async ({ entry, assert }) => {
      await gotoDoc("c1");
      const text = await freshSnapshot();
      const ref = refOnLine(text, 'textbox "Field"');
      assert(Boolean(ref), `fixture field missing from snapshot:\n${String(text).slice(0, 300)}`);
      const mark = sent.length;
      const res = await call("type", { tabId: mockTab, ref, text: "BR11PLAIN" });
      assert(res.error === undefined, `unexpected error: ${JSON.stringify(res.error)}`);
      assert(insertsSince(mark).length === 1, `expected one insertText, saw ${insertsSince(mark).length}`);
      const value = await fieldValue();
      assert(value === "BR11PLAIN", `raw field value must equal the typed text, got ${JSON.stringify(value)}`);
      const counts = await awaitCounts("c1", (c) => c.value === "BR11PLAIN");
      assert(counts.valuePosts >= 1, "the page must observe an input event");
      assert(counts.value === "BR11PLAIN", `endpoint-observed value must match, got ${JSON.stringify(counts.value)}`);
      assert(manager.docIdentity(mockTab)?.known === true, "identity must remain provable");
    });

    // CASE 2 — mutation on the awaited tool-level inspect: no new focus/Input/text.
    await runCase("inspect-nav-denied", { requiresSeam: true }, async ({ entry, assert }) => {
      await gotoDoc("c2a");
      const text = await freshSnapshot();
      const ref = refOnLine(text, 'textbox "Field"');
      assert(Boolean(ref), "fixture field missing");
      let oldValue = null;
      seam.arm("inspect", async () => {
        oldValue = await fieldValue();
        await navSeam("c2b")();
      });
      const mark = sent.length;
      const res = await call("type", { tabId: mockTab, ref, text: "DENIED" });
      assert(seam.state.fired === true, "FIXTURE: the inspect seam was never reached");
      assert(seam.state.error === null, `FIXTURE: seam failed: ${seam.state.error?.message}`);
      const before = sent.slice(mark, seam.state.afterIndex);
      expectStale(res, assert);
      assert(focusesSince(mark).length === 0, "no focus may be dispatched at all: the tool-level inspect precedes the first focus");
      assert(inputSince(seam.state.afterIndex).length === 0, "no Input may follow the change");
      await sleep(150);
      const counts = await fixture.entries("c2b");
      assert(counts.valuePosts === 0, "the fresh document must stay at its baseline");
      const value = await fieldValue();
      assert(value === "", `the fresh document field must be empty, got ${JSON.stringify(value)}`);
      assert(oldValue === "", "the pre-navigation document had received no text");
      assert(before.length >= 1, "the intercepted real inspect must be on the ledger");
    });

    // CASE 3 — mutation after the first real trigger key-down.
    await runCase("snippet-post-first-down", { requiresSeam: true }, async ({ entry, assert }) => {
      await gotoDoc("c3");
      const text = await freshSnapshot();
      const ref = refOnLine(text, 'textbox "Field"');
      assert(Boolean(ref), "fixture field missing");
      let oldValue = null;
      seam.arm("key-down", async () => {
        oldValue = await fieldValue();
        await navSeam("c3b")();
      });
      const mark = sent.length;
      const res = await call("type", { tabId: mockTab, ref, text: "Expanded", expandFrom: "ab" });
      assert(seam.state.fired === true, "FIXTURE: the first key-down seam was never reached");
      assert(seam.state.error === null, `FIXTURE: seam failed: ${seam.state.error?.message}`);
      expectStale(res, assert);
      const before = sent.slice(mark, seam.state.afterIndex);
      const after = sent.slice(seam.state.afterIndex);
      // Persist the observation BEFORE any assertion, so the next failure still records the
      // measured old-document value and the minimal prior press payload.
      const snippet = validateFirstTriggerKeyCase({ trigger: "ab", oldValue, before, after });
      entry.oldValue = oldValue;
      entry.priorPress = snippet.detail.priorPress;
      entry.priorPressCount = snippet.detail.priorPressCount;
      entry.snippetVerdict = snippet.reason;
      const pressedBefore = new Set(
        before
          .filter((c) => c.method === "Input.dispatchKeyEvent" && ["keyDown", "rawKeyDown"].includes(String(c.params?.type ?? "")))
          .map((c) => String(c.params?.key ?? "")),
      );
      assert(keyDownsSince(seam.state.afterIndex).length === 0, "no new key-down may follow the change");
      assert(insertsSince(seam.state.afterIndex).length === 0, "no insertText may follow the change");
      // Matching key-up cleanup is tolerated, never required.
      for (const up of after.filter((c) => c.method === "Input.dispatchKeyEvent" && c.params?.type === "keyUp")) {
        assert(pressedBefore.has(String(up.params?.key ?? "")), `cleanup key-up ${up.params?.key} has no earlier press`);
      }
      await sleep(150);
      const counts = await fixture.entries("c3b");
      assert(counts.valuePosts === 0, "the fresh document must observe no input");
      assert((await fieldValue()) === "", "the fresh document field must stay empty");
      // Mid-effect acceptance, stated narrowly: exactly ONE printable prior press, matching
      // the first trigger character, is legitimately committed in the old document.
      // Not a prefix of the target text, and not a generic Backspace concession.
      assert(snippet.detail.priorPressCount === 1, `exactly one prior press must precede the seam, saw ${snippet.detail.priorPressCount}`);
      assert(snippet.ok === true, `mid-effect expectation violated: ${snippet.reason}`);
      assert(before.length >= 1, "the first real key-down must be on the ledger");
    });

    // CASE 4 — mutation on the paste helper's own inspect (occurrence 2).
    await runCase("paste-helper-second-inspect-focus", { requiresSeam: true }, async ({ entry, assert }) => {
      await gotoDoc("c4");
      const text = await freshSnapshot();
      const ref = refOnLine(text, 'textbox "Field"');
      assert(Boolean(ref), "fixture field missing");
      let oldValue = null;
      seam.arm(
        "inspect",
        async () => {
          oldValue = await fieldValue();
          await navSeam("c4b")();
        },
        { index: 2 },
      );
      const mark = sent.length;
      const res = await call("type", { tabId: mockTab, ref, text: "Pasted", paste: true });
      assert(seam.state.fired === true, "FIXTURE: the helper's second inspect seam was never reached");
      assert(seam.state.occurrences === 2, `FIXTURE: seam must be occurrence 2, saw ${seam.state.occurrences}`);
      assert(seam.state.error === null, `FIXTURE: seam failed: ${seam.state.error?.message}`);
      expectStale(res, assert);
      const before = sent.slice(mark, seam.state.afterIndex);
      assert(inspectsSince(mark).length === 2, `both inspects must precede the change, saw ${inspectsSince(mark).length}`);
      assert(focusesSince(mark).length >= 1, "the earlier legitimate outer focus must remain recorded");
      assert(focusesSince(seam.state.afterIndex).length === 0, "no NEW focus may follow the change");
      assert(insertsSince(seam.state.afterIndex).length === 0, "no insertText may follow the change");
      assert(keyDownsSince(seam.state.afterIndex).length === 0, "no key-down may follow the change");
      await sleep(150);
      const counts = await fixture.entries("c4b");
      assert(counts.valuePosts === 0, "the fresh document must observe no input");
      assert((await fieldValue()) === "", "the fresh document field must stay empty");
      assert(oldValue === "", "the pre-navigation document had received no text");
      assert(before.length >= 1, "ledger slice recorded");
    });

    // CASE 5 — paste wrote text, then mutation during awaited activation: no Enter.
    await runCase("paste-postwrite-submit-no-enter", { requiresSeam: true }, async ({ entry, assert }) => {
      await gotoDoc("c5");
      const text = await freshSnapshot();
      const ref = refOnLine(text, 'textbox "Field"');
      assert(Boolean(ref), "fixture field missing");
      let oldValue = null;
      seam.arm("activation", async () => {
        // The paste has already committed: capture the old document's evidence NOW.
        oldValue = await fieldValue();
        await navSeam("c5b")();
      });
      const mark = sent.length;
      const res = await call("type", { tabId: mockTab, ref, text: "PastedSubmit", paste: true, submit: true });
      assert(seam.state.fired === true, "FIXTURE: the activation seam was never reached");
      assert(seam.state.error === null, `FIXTURE: seam failed: ${seam.state.error?.message}`);
      expectStale(res, assert);
      assert(oldValue === "PastedSubmit", `the old document text write must be proven before navigation, got ${JSON.stringify(oldValue)}`);
      assert(insertsSince(mark).length === 1, "exactly one helper text write precedes the seam");
      assert(enterDownsSince(seam.state.afterIndex).length === 0, "no Enter may be pressed after the change");
      assert(keyDownsSince(seam.state.afterIndex).length === 0, "no key-down may follow the change");
      // Bounded settle before the zero-assertion: a correct implementation writes nothing,
      // so a short fixed window does not weaken the claim but avoids racing the navigation.
      await sleep(150);
      const counts = await fixture.entries("c5b");
      assert(counts.enter === 0, `the new document must receive no Enter, saw ${counts.enter}`);
      assert(counts.valuePosts === 0, "the new document must observe no input");
      assert((await fieldValue()) === "", "the new document must remain at its fresh baseline");
    });

    // CASE 6 — contenteditable wrote text, then mutation during awaited activation: no Enter.
    await runCase("contenteditable-postwrite-submit-no-enter", { requiresSeam: true }, async ({ entry, assert }) => {
      await gotoDoc("c6");
      const text = await freshSnapshot();
      const ref = refOnLine(text, 'textbox "Editor"');
      assert(Boolean(ref), `fixture editor missing from snapshot:\n${String(text).slice(0, 400)}`);
      let oldValue = null;
      seam.arm("activation", async () => {
        oldValue = await editorValue();
        await navSeam("c6b")();
      });
      const mark = sent.length;
      const res = await call("type", { tabId: mockTab, ref, text: "Editable", submit: true });
      assert(seam.state.fired === true, "FIXTURE: the activation seam was never reached");
      assert(seam.state.error === null, `FIXTURE: seam failed: ${seam.state.error?.message}`);
      expectStale(res, assert);
      assert(String(oldValue ?? "").includes("Editable"), `the old document editable write must be proven, got ${JSON.stringify(oldValue)}`);
      assert(insertsSince(mark).length === 1, "exactly one editable text write precedes the seam");
      assert(enterDownsSince(seam.state.afterIndex).length === 0, "no Enter may be pressed after the change");
      await sleep(150);
      const counts = await fixture.entries("c6b");
      assert(counts.enter === 0, `the new document must receive no Enter, saw ${counts.enter}`);
      assert((await editorValue()) === "", "the new document editor must remain at baseline");
    });

    // CASE 7 — recovery: a fresh snapshot on the new document still types for real.
    await runCase("fresh-snapshot-recovery", {}, async ({ entry, assert }) => {
      await gotoDoc("c7");
      const text = await freshSnapshot();
      const ref = refOnLine(text, 'textbox "Field"');
      assert(Boolean(ref), "fixture field missing after recovery snapshot");
      const mark = sent.length;
      const res = await call("type", { tabId: mockTab, ref, text: "RECOVERED" });
      assert(res.error === undefined, `recovery must succeed: ${JSON.stringify(res.error)}`);
      assert(insertsSince(mark).length === 1, "recovery must perform exactly one insertText");
      assert((await fieldValue()) === "RECOVERED", "recovery must land the exact DOM value");
      const counts = await awaitCounts("c7", (c) => c.value === "RECOVERED");
      assert(counts.value === "RECOVERED", "the page must observe the recovered value");
    });
  } catch (error) {
    evidence.fatal = String(error?.stack ?? error).slice(0, 1500);
  } finally {
    // 1. Browser.close, truthfully dispatched.
    if (transport) await lifecycle.closeBrowser((method, params) => transport.send(method, params, LIMITS.closeMs));
    // 2. Settle pending locally BEFORE closing the socket.
    const rejected = transport ? transport.settlePending("socket closed before reply") : 0;
    try {
      socket?.close();
    } catch {}
    // 3. Owned child settlement, then PID proof.
    let pidGone = null;
    if (chromeChild && chromeRecord) {
      await lifecycle.settleChild(chromeChild, chromeRecord, LIMITS.settleMs, "natural exit");
      pidGone = lifecycle.proveGone(chromeRecord.pid);
    }
    lifecycle.markSettled({
      exitCode: chromeRecord?.exitCode ?? null,
      signalCode: chromeRecord?.signalCode ?? null,
      pidGone,
    });
    // 4. Removal only under proven ownership/containment/settlement.
    for (const entry of lifecycle.paths) await lifecycle.removeOwnedPath(entry);
    // 5. Bounded fixture shutdown.
    try {
      fixture?.server?.closeAllConnections?.();
      await withDeadline(fixture?.close?.() ?? Promise.resolve(), LIMITS.cmdMs, "fixture close").catch(() => {});
    } catch {}

    evidence.startups = evidence.startups ?? 0;
    evidence.cleanup = {
      exitCode: chromeRecord?.exitCode ?? null,
      signalCode: chromeRecord?.signalCode ?? null,
      pidGone,
      closeDispatched: lifecycle.state.closeDispatched,
      forcedStop: lifecycle.state.forcedStop,
      settledCleanly: lifecycle.state.settledCleanly,
      removed: lifecycle.state.removed,
      retained: lifecycle.state.retained,
      pendingRejected: rejected,
      receiptFailures: lifecycle.receiptFailures,
      transportErrors: transport ? transport.errors.slice(0, 20) : [],
      transportStats: transport ? transport.stats : null,
    };
    evidence.ledgerReceipts = lifecycle.receipts;

    // Real wiring: the extracted finalization helper performs the same order main() used
    // to inline, so the persisted artifact and the printed verdict cannot diverge.
    const verdict = finalizeRun({
      evidence,
      // Serialize at write time: this is exactly what lands on disk.
      write: () => lifecycle.persistFinal(evidencePath, evidence),
      receipt: ({ status, cleanup }) => lifecycle.receipt("final", { status, cleanup }),
    });

    console.log(JSON.stringify(evidence, null, 2));
    // Exit code follows the deliverable signal, not the raw verdict: a run whose
    // ledger phase failed keeps a truthful PASS_SCOPED status but must not produce a
    // green CI result. See DESIGN-BR11 "verdict vs deliverable".
    if (verdict.deliverable !== true) process.exitCode = 1;
  }
}

const invokedDirectly =
  typeof process.argv[1] === "string" && pathToFileURL(process.argv[1]).href === import.meta.url;

if (invokedDirectly) {
  await main();
}
