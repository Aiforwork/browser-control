#!/usr/bin/env node
/**
 * NX05 packaged paired crawl-guard acceptance probe (P1-P7) + offline self-check.
 *
 * SCOPE
 *   Built against the accepted ADR docs/ADR-NX05-CHILD-GUARD-CRAWL.md
 *   (commit 94003e1, sha256 f1033fb0...74e518). Performs NO acceptance claim
 *   until a candidate artifact exists and root signals readiness.
 *
 * TWO SEPARATE CLAIMS (never merged into one number)
 *   1. `guardAcceptance` - P1..P7 through the production extension facade.
 *   2. `publicReadiness` - public crawl/observe/forget through real stdio MCP
 *      owners against the packaged mcp/src/index.js.
 *   The final `status` is PASS only when BOTH hold, cleanup was observed, and
 *   the deadline never fired. A refused public crawl (ready:false) is reported
 *   as evidence and is NEVER counted as success.
 *
 * TRANSPORT
 *   Guard/chrome calls go through the production facade
 *   startBridge().callToolExact(<real TOOL_NAMES>, ...). Real extension tool
 *   names come from lib/protocol.js: tabs_open / tabs_lease / navigate /
 *   tabs_close / network / snapshot / status. There is no "tab"/"page" tool.
 *   Public MCP-only actions (crawl, observe_read, observe_cite, observe_revoke)
 *   are driven through
 *   real MCP stdio clients against the packaged mcp/src/index.js, because those
 *   are HOST-ONLY handlers and are not extension tools. Two independent stdio
 *   processes give two genuinely separate owners (separate clientId, separate
 *   controller, separate store).
 *
 * OBSERVATION FACADE LIMIT (do not fabricate a field)
 *   controller.handle("observe") returns view.read() only: {obsId, observedAt,
 *   extractor, mode, url, origin, title, tabId, historical, untrusted,
 *   currentState, liveActionRefs, text, offset, nextOffset, totalChars,
 *   truncated, complete, progress, nextCursor, usedChars}. It does NOT expose
 *   `identity` or `revision`: capture identity is consumed internally by the
 *   controller and is proven by source/unit evidence, not by this facade.
 *   P6 therefore asserts only observable facts and records explicitly that
 *   identity is not observable here.
 *
 * FIXTURE DISCIPLINE
 *   All guarded pages are opened as about:blank, leased, guarded (ACK observed),
 *   and only then navigated to the fixture. Nothing may load a script/iframe
 *   before the guard exists, or the zero-request attribution is invalid.
 *
 * WHAT IT DOES NOT PROVE
 *   - cross-origin subresources (a Document allowlist is not a network sandbox)
 *   - HTTPS/HTTP2, service worker, preload, speculative navigation
 *   - same-site cross-origin, sandboxed/credentialless/fenced frames
 *   - that a destroyed target acknowledged Fetch.disable / auto-attach restore
 *   - internal CDP silence after absence (no product hook exists to observe it)
 *   - capture identity through the public observation facade
 *   - child page content capture (no provider in this slice)
 *
 * RUN
 *   node test/live/crawl-guard.mjs                  # full probe (needs artifact)
 *   node test/live/crawl-guard.mjs --self-check=fixtures
 *   node test/live/crawl-guard.mjs --self-check=deadline
 *   node test/live/crawl-guard.mjs --self-check=early-failure
 *   node test/live/crawl-guard.mjs --self-check=probe-failure
 *   node test/live/crawl-guard.mjs --self-check=liveness
 *   node test/live/crawl-guard.mjs --self-check=all
 *   Self-check modes never launch Chrome and never need an artifact. Each one
 *   exercises the real fixture/teardown code and asserts observed cleanup.
 *   `liveness` starts a real server bridge plus a real client-mode bridge in an
 *   owned child, proves their identities, terminates the child, and must let
 *   the CLI drain naturally; `probe-failure` re-runs that mode as a real child
 *   process and requires an observed exit (no outer timeout, no process.exit).
 * Env: CHROME_PATH, CRAWL_GUARD_ARTIFACT_DIR, CRAWL_GUARD_TIMEOUT_MS
 * Output: one machine JSON line. Exit 0 only for status PASS (or self-check ok).
 */
import { spawn, fork, execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HARNESS_PATH = fileURLToPath(import.meta.url);
const ROOT = resolve(dirname(HARNESS_PATH), '..', '..');
const START_T = Date.now();
const now = () => Date.now() - START_T;

// Hard, non-caller-extendable accounting bounds (ADR 4.1 / 7.3). Cleanup gets
// its own fixed budget so a stuck bridge can never turn into an endless hang.
const DEADLINE_MS = Number(process.env.CRAWL_GUARD_TIMEOUT_MS || 240_000);
const SETTLE_BUDGET_MS = 8_000;
const NPM_BUDGET_MS = Number(process.env.CRAWL_GUARD_NPM_TIMEOUT_MS || 120_000);
const ARTIFACT_DIR = process.env.CRAWL_GUARD_ARTIFACT_DIR || join(ROOT, 'dist');
const CHROME_PATH = process.env.CHROME_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find(existsSync);

const SELF_CHECK = (() => {
  const hit = process.argv.slice(2).find((a) => a.startsWith('--self-check'));
  if (!hit) return null;
  const value = hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : 'all';
  if (!['fixtures', 'deadline', 'early-failure', 'probe-failure', 'liveness',
    'liveness-probe', 'liveness-leak-control', 'all'].includes(value)) {
    process.stderr.write(`unknown --self-check mode: ${value}\n`);
    process.exitCode = 2;
    return 'invalid';
  }
  return value;
})();

/**
 * Bounded fault injection for the harness's OWN control flow. It can only make
 * a path fail earlier than it otherwise would; it can never bypass a check,
 * fabricate a pass, or relax a cap. Used by `--self-check=probe-failure`.
 */
const FAULT = typeof process.env.CRAWL_GUARD_INJECT === 'string' && process.env.CRAWL_GUARD_INJECT
  ? process.env.CRAWL_GUARD_INJECT
  : null;
function injected(stage) {
  if (FAULT !== stage) return false;
  if (stage === 'unpack') throw new Error('injected_unpack_failure');
  if (stage === 'bridge') throw new Error('injected_bridge_failure');
  if (stage === 'install') return true;
  return false;
}

// ---------------------------------------------------------------- provenance
function gitTrim(args) {
  try { return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim(); } catch { return null; }
}
const sha256File = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');

const provenance = {
  sourceSha: gitTrim(['rev-parse', 'HEAD']),
  sourceBranch: gitTrim(['rev-parse', '--abbrev-ref', 'HEAD']),
  treeDirty: (() => { const s = gitTrim(['status', '--porcelain']); return s === null ? null : s.length > 0; })(),
  harnessPath: 'test/live/crawl-guard.mjs',
  harnessSha256: sha256File(HARNESS_PATH),
  adr: {
    path: 'docs/ADR-NX05-CHILD-GUARD-CRAWL.md',
    sha256: existsSync(join(ROOT, 'docs/ADR-NX05-CHILD-GUARD-CRAWL.md'))
      ? sha256File(join(ROOT, 'docs/ADR-NX05-CHILD-GUARD-CRAWL.md')) : null,
  },
};

// ---------------------------------------------------------------- result shell
const result = {
  probe: 'crawl-guard',
  version: 3,
  status: 'INCONCLUSIVE',
  statusReasons: [],
  scope: {
    claim: 'Packaged paired acceptance for child-guarded crawl: denied Document destinations receive zero origin requests, child guards exist before resume, cleanup is absence-only.',
    notClaimed: [
      'cross-origin subresources', 'HTTPS/HTTP2, service worker, preload, speculative navigation',
      'same-site cross-origin, sandboxed/credentialless/fenced frames',
      'dead target acknowledging Fetch.disable or auto-attach restore',
      'internal CDP silence after absence (no product hook)',
      'capture identity through the public observation facade',
      'child page content capture', 'product crawl readiness by itself',
    ],
    provenance,
  },
  checks: {},
  cases: [],
  serverCounts: {},
  failures: [],
  commands: [],
  cleanup: null,
  deadline: null,
  guardAcceptance: { evaluated: false, ok: false, failed: [] },
  publicReadiness: { evaluated: false, ok: false, evidence: null, failed: [] },
};

const addFailure = (phase, error, extra = {}) =>
  result.failures.push({ phase, error: String(error?.message ?? error), ...extra });
const addReason = (text) => { if (!result.statusReasons.includes(text)) result.statusReasons.push(text); };

/**
 * Cooperative cancellation. The deadline does not merely set a flag that main
 * never reads: every owned long-running step registers here, and firing the
 * deadline aborts the "strict" owned work and then teardown runs to completion
 * before the JSON line is printed.
 */
const abortCtl = { fired: false, reason: null, strict: new Set(), hard: new Set() };
function onAbort(kind, fn) {
  const set = kind === 'hard' ? abortCtl.hard : abortCtl.strict;
  set.add(fn);
  return () => set.delete(fn);
}
function fireAbort(reason) {
  if (abortCtl.fired) return;
  abortCtl.fired = true;
  abortCtl.reason = reason;
  addReason(reason);
  for (const fn of [...abortCtl.strict]) { try { fn(); } catch {} }
}
const aborted = () => abortCtl.fired;
class DeadlineError extends Error {
  constructor() { super('deadline_exceeded'); this.code = 'E_DEADLINE_EXCEEDED'; }
}

/** Sleep that is cancelled by the deadline (strict) or a hard teardown. */
function wait(ms, kind = 'strict') {
  if (aborted()) return Promise.reject(new DeadlineError());
  return new Promise((res, rej) => {
    const timer = setTimeout(() => { off(); res(); }, ms);
    const off = onAbort(kind, () => { clearTimeout(timer); rej(new DeadlineError()); });
  });
}

/** Run a promise-returning fn with a bounded timeout; never leave the timer armed. */
async function withTimeout(label, ms, fn) {
  let timer = null;
  const timeout = new Promise((_, rej) => {
    timer = setTimeout(() => rej(new Error(`timeout:${label}`)), ms);
  });
  try {
    return await Promise.race([fn(), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Actual HTTP debug endpoint read, cancelled by the harness deadline and a
 * local hard timeout. The AbortController is the real cancellation path; the
 * timer is only a fallback for an endpoint that never answers.
 */
async function fetchDebugJson(url, timeoutMs = 10_000) {
  if (aborted()) throw new DeadlineError();
  const controller = new AbortController();
  let done = false;
  const off = onAbort('strict', () => {
    if (done) return;
    done = true;
    controller.abort();
  });
  const timer = setTimeout(() => {
    if (done) return;
    done = true;
    controller.abort();
  }, timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`debug_http_${response.status}`);
    return await response.json();
  } catch (error) {
    if (aborted() && (error?.name === 'AbortError' || controller.signal.aborted === true)) {
      throw new DeadlineError();
    }
    throw error;
  } finally {
    done = true;
    clearTimeout(timer);
    off();
  }
}

/**
 * Process settlement. A pid counts as SETTLED only when we positively observe
 * it is gone; an unknown pid or an unverifiable answer is never "settled".
 *
 * Observing a pid is read-only and bounded, so it deliberately does NOT use the
 * deadline-aware `wait()`: once the deadline fired, settlement observation still
 * has to run to completion or teardown would report a false "alive".
 */
function pidState(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return 'unknown';
  try {
    process.kill(pid, 0);
    return 'alive';
  } catch (error) {
    if (error?.code === 'ESRCH') return 'gone';
    return 'unknown';
  }
}

const sleepRaw = (ms) => new Promise((res) => setTimeout(res, ms));

/** Wait (bounded) until the pid is observed gone; returns the final state. */
async function settlePid(pid, ms = SETTLE_BUDGET_MS) {
  if (!Number.isInteger(pid) || pid <= 0) return 'unknown';
  const t0 = Date.now();
  let state = pidState(pid);
  while (state === 'alive' && Date.now() - t0 < ms) {
    await sleepRaw(50);
    state = pidState(pid);
  }
  return state;
}

/**
 * A child process is settled when it emitted an exit/close OR its exact pid is
 * observed gone. `exitCode` alone is NOT enough: a process terminated by a
 * signal keeps `exitCode === null` while `signalCode === 'SIGTERM'`, and
 * Windows TerminateProcess surfaces exactly that way. Treating `exitCode`
 * as the only proof produced a false `chrome:alive` while the process table
 * was already empty.
 */
async function waitChildSettled(child, ms) {
  const settled = () => child.exitCode !== null || child.signalCode != null || pidState(child.pid) === 'gone';
  if (settled()) return true;
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    await sleepRaw(50);
    if (settled()) return true;
  }
  return settled();
}

/**
 * Deadline-aware adapter call. The underlying operation may be un-cancellable
 * (a bridge request already on the wire); what this guarantees is that the
 * AWAITING harness stops at the deadline and that a late result cannot continue
 * work: the late value is discarded and reported, never returned.
 */
function withDeadline(label, factory) {
  if (aborted()) return Promise.reject(new DeadlineError());
  return new Promise((resolve, reject) => {
    let done = false;
    const off = onAbort('strict', () => {
      if (done) return;
      done = true;
      reject(new DeadlineError());
    });
    Promise.resolve()
      .then(factory)
      .then((value) => {
        if (done) { lateOps.push({ label, settled: 'discarded_after_deadline' }); return; }
        done = true; off(); resolve(value);
      }, (error) => {
        if (done) { lateOps.push({ label, settled: 'error_after_deadline' }); return; }
        done = true; off(); reject(error);
      });
  });
}
const lateOps = [];

// ---------------------------------------------------------------- ownership
/**
 * ONE ownership context for every resource this probe creates, registered at
 * the moment of allocation (never after the fact). Teardown is idempotent,
 * bounded, ordered, and reports honestly: a resource that could not be observed
 * released keeps `ok:false`, which forces the run INCONCLUSIVE instead of PASS.
 *
 * Order: abort in-flight owned work -> MCP stdio clients -> bridges -> CDP
 * sockets -> browser -> fixture servers -> contained work dir (only after the
 * owned child is settled).
 */
function createOwnership() {  const ctx = {
    work: null,          // mkdtemp() dir; may exist with no other resource
    unpacked: null,
    profile: null,
    reserve: null,       // port-reservation http server
    bridges: [],
    bridgeHelper: null,  // {pid, mode, stop} exact owned child for client-mode bridge
    controller: null,
    browser: null,
    browserExit: null,   // {event, code, signal, at}
    sockets: [],
    stdio: [],           // {label, pid getter, close, attempted, settled}
    children: [],        // other owned child processes (e.g. npm ci, bridge helper)
    timers: new Set(),
    disposed: false,
    report: null,
    resources: null,     // exact own-resource inventory for post-run recovery
  };
  ctx.timer = (fn, ms) => {
    const t = setTimeout(() => { ctx.timers.delete(t); try { fn(); } catch {} }, ms);
    ctx.timers.add(t);
    return t;
  };
  ctx.clearTimer = (t) => { if (t) { clearTimeout(t); ctx.timers.delete(t); } };
  /**
   * Exact own-resource inventory, recorded at ALLOCATION (not only at teardown),
   * so a crash can never leave an unobservable owner. Never contains a token.
   */
  ctx.notes = [];
  ctx.noteResource = (kind, data = {}) => {
    if (ctx.notes.length >= 64) return;
    ctx.notes.push({ t: now(), kind, ...data });
  };
  /**
   * Register an owned child the instant it exists. `settle()` must resolve to
   * true only after the exact child is observed gone; a throw/timeout keeps it
   * unsettled and forces cleanup to report failure.
   */
  ctx.trackChild = (entry) => {
    const record = { settled: false, attempted: false, ...entry };
    ctx.children.push(record);
    return record;
  };
  ctx.unsettledChildren = () => [
    ...ctx.stdio.filter((e) => e.attempted !== true || e.settled !== true).map((e) => `stdio:${e.label}`),
    ...ctx.children.filter((e) => e.settled !== true).map((e) => `child:${e.label}`),
  ];
  /**
   * Exact own-resource inventory, always reportable even on an early failure.
   * Contains no token and no secret; only identities needed to recover.
   */
  ctx.resourceInventory = () => ({
    work: ctx.work ?? null,
    workExists: ctx.work ? existsSync(ctx.work) : null,
    profile: ctx.profile ?? null,
    nodePid: process.pid,
    chromePid: ctx.browser?.pid ?? null,
    browserExit: ctx.browserExit ?? null,
    bridgePort: Number(process.env.OPENCODE_CHROME_PORT) || null,
    bridgeModes: ctx.bridges.map((b) => b?.mode ?? null),
    clientBridgePid: ctx.bridgeHelper?.pid() ?? null,
    stdioPids: ctx.stdio.map((e) => (typeof e.pid === 'function' ? e.pid() : null)),
    allocated: ctx.notes.slice(0, 64),
    takenAt: new Date().toISOString(),
  });
  return ctx;
}

/** Mark + close one stdio record; settled only when its exact pid is gone. */
async function closeStdioEntry(entry, report) {
  if (!entry || entry.attempted === true) {
    if (entry && entry.settled !== true) report.unresolved.push(`stdio:${entry.label}:not-settled`);
    return;
  }
  entry.attempted = true;
  try {
    await withTimeout(`stdio:${entry.label}`, SETTLE_BUDGET_MS, () => entry.close());
  } catch (error) {
    report.unresolved.push(`stdio:${entry.label}:close:${error?.message ?? error}`);
  }
  // Positively observed settlement, not "close() resolved".
  const pid = typeof entry.pid === 'function' ? entry.pid() : null;
  if (!Number.isInteger(pid)) {
    // No pid was ever recorded: this is UNVERIFIED, never a silent pass.
    entry.settled = false;
    report.unresolved.push(`stdio:${entry.label}:no-pid`);
    return;
  }
  const state = await settlePid(pid, SETTLE_BUDGET_MS);
  if (state === 'gone') {
    entry.settled = true;
    report.closedStdio += 1;
  } else if (state === 'alive') {
    try { entry.kill?.(); } catch {}
    const second = await settlePid(pid, 4000);
    if (second === 'gone') {
      entry.settled = true;
      report.closedStdio += 1;
    } else {
      report.unresolved.push(`stdio:${entry.label}:pid-alive`);
    }
  } else {
    report.unresolved.push(`stdio:${entry.label}:pid-unverified`);
  }
}

async function disposeOwned(ctx) {
  if (ctx.disposed) return ctx.report;
  ctx.disposed = true;
  const report = {
    abortedInflight: abortCtl.fired,
    deadlineReason: abortCtl.reason,
    closedStdio: 0,
    closedBridges: 0,
    closedSockets: 0,
    closedController: false,
    chromeExited: null,
    serversClosed: null,
    profileContained: null,
    profileRemoved: null,
    leftoverProcesses: null,
    leftoverVerified: null,
    lateOps: 0,
    timersCleared: 0,
    unsettledChildren: [],
    unresolved: [],
    ok: false,
  };

  // 1. Cancel anything still owned before removing its transport.
  for (const fn of [...abortCtl.strict, ...abortCtl.hard]) { try { fn(); } catch {} }
  abortCtl.strict.clear();
  abortCtl.hard.clear();

  for (const t of ctx.timers) { try { clearTimeout(t); } catch {} report.timersCleared += 1; }
  ctx.timers.clear();

  // 2. Other owned children (npm ci and friends) before their work dir.
  //    The client-mode bridge child is deliberately handled in step 4 so its
  //    own graceful shutdown is attempted first; both paths terminate the exact
  //    owned pid, only the order differs.
  for (const child of ctx.children) {
    if (child.settled === true) continue;
    if (ctx.bridgeHelper?.record === child) continue;
    child.attempted = true;
    // Teardown owns this exact child: cancel it before waiting for observed
    // settlement. A child with a no-op/failed kill remains unresolved.
    try { child.kill?.(); } catch {}
    let settled = false;
    try {
      await withTimeout(`child:${child.label}`, SETTLE_BUDGET_MS, () => child.settle());
      settled = child.settled === true;
    } catch { /* fall through to pid observation */ }
    if (settled) continue;
    // A child whose `settle()` was already consumed by the caller must still be
    // judged by its actual pid state, not by a missing event listener.
    const pid = typeof child.pid === 'function' ? child.pid() : child.pid;
    const state = await settlePid(pid, SETTLE_BUDGET_MS);
    if (state === 'gone') child.settled = true;
    else report.unresolved.push(`child:${child.label}:${state}`);
  }

  // 3. MCP stdio clients: closing the transport ends the SDK child process.
  for (const entry of ctx.stdio) await closeStdioEntry(entry, report);

  // 4. Bridges (MCP host processes have their own; these are this process's).
  //    The owned client-mode bridge lives in its own child and is terminated
  //    before its work dir, so its reconnect timer cannot outlive teardown.
  if (ctx.bridgeHelper) {
    try {
      const shutdown = await withTimeout('bridge-helper.shutdown', SETTLE_BUDGET_MS * 2, () => ctx.bridgeHelper.shutdown());
      report.bridgeHelper = { pid: ctx.bridgeHelper.pid(), ...shutdown };
      if (shutdown.settled !== true) report.unresolved.push('bridge-helper:not-settled');
      else report.closedBridges += 1;
    } catch (error) {
      report.closedBridges += 0;
      report.unresolved.push(`bridge-helper:${error?.message ?? error}`);
    }
  }
  if (ctx.reserve && ctx.reserve.listening) {
    try {
      await withTimeout('reserve.close', SETTLE_BUDGET_MS, () => new Promise((r) => ctx.reserve.close(r)));
      report.reservationClosed = true;
    } catch (error) {
      report.unresolved.push(`reserve:${error?.message ?? error}`);
    }
  } else {
    report.reservationClosed = true;
  }
  for (const bridge of ctx.bridges) {
    const kind = typeof bridge?.close === 'function' ? 'close' : typeof bridge?.stop === 'function' ? 'stop' : null;
    if (!kind) { report.unresolved.push('bridge:no-close'); continue; }
    try {
      await withTimeout('bridge.' + kind, SETTLE_BUDGET_MS, () => bridge[kind]());
      report.closedBridges += 1;
    } catch (error) {
      report.unresolved.push(`bridge:${error?.message ?? error}`);
    }
  }
  if (ctx.controller) {
    try { ctx.controller.close?.(); report.closedController = true; } catch (error) {
      report.unresolved.push(`controller:${error?.message ?? error}`);
    }
  }

  // 5. Browser first, while its debugger transport is still open: send
  //    Browser.close, then terminate and observe settlement. Sending it after
  //    the sockets were closed could never work (the socket is already gone), so
  //    that ordering produced a misleading `Browser.close` attempt and forced a
  //    hard kill on every run.
  //    Settlement means exit/close OR the exact pid observed gone: on Windows a
  //    signal termination leaves exitCode null, so exitCode alone false-fails.
  const debugSend = ctx.browserSend;
  if (debugSend?.send && ctx.browser && !(await waitChildSettled(ctx.browser, 0))) {
    try { await withTimeout('Browser.close', SETTLE_BUDGET_MS, () => debugSend.send('Browser.close', {}, 5000)); } catch {}
  }
  if (ctx.browser && !(await waitChildSettled(ctx.browser, 0))) {
    try { ctx.browser.kill(); } catch {}
    await waitChildSettled(ctx.browser, SETTLE_BUDGET_MS);
  }
  if (ctx.browser) {
    if (!(await waitChildSettled(ctx.browser, 0))) {
      try { ctx.browser.kill('SIGKILL'); } catch {}
      await waitChildSettled(ctx.browser, 4000);
    }
    const pidProof = pidState(ctx.browser.pid);
    report.chromeExited = (await waitChildSettled(ctx.browser, 0)) === true;
    report.chromeExit = {
      pid: ctx.browser.pid ?? null,
      exitCode: ctx.browser.exitCode,
      signalCode: ctx.browser.signalCode ?? null,
      pidState: pidProof,
      eventObserved: ctx.browserExit?.event === true,
    };
    // The exact pid is the settlement source of truth: an observed `gone` is
    // settlement even when Node reports a signal instead of an exit code.
    if (pidProof === 'gone') report.chromeExited = true;
    if (report.chromeExited !== true) report.unresolved.push('chrome:alive');
    else if (pidProof !== 'gone') report.unresolved.push('chrome:exit-without-pid-proof');
  }

  // 6. Raw CDP sockets (after the browser no longer needs them). The count is
  //    OBSERVED closure, not "this call happened to close it": a socket a failed
  //    discovery already closed is still settled.
  for (const socket of ctx.sockets) closeSocketOnce(socket);
  report.closedSockets = ctx.sockets.filter((socket) =>
    socket?.__ocHarnessClosed === true || socket?.readyState === 2 || socket?.readyState === 3).length;

  // 7. Fixture servers (idempotent; may already be closed by the early path).
  report.serversClosed = await closeFixtureServers();
  if (report.serversClosed !== true) report.unresolved.push('fixtures:open');

  // 8. Remaining owned children (npm/stdio records) must be settled before the
  // work dir is touched: a live child may still hold files or a profile inside.
  report.lateOps = lateOps.length;
  report.unsettledChildren = ctx.unsettledChildren();
  for (const label of report.unsettledChildren) report.unresolved.push(`${label}:unsettled`);
  const allChildrenSettled = report.unsettledChildren.length === 0;
  // The Chrome profile lives INSIDE the work dir, so a live owned browser is a
  // work-dir blocker too, not just a cleanup `unresolved` entry.
  const browserSettled = !ctx.browser || report.chromeExited === true;

  // 9. Contained work dir, removed only after EVERY owned child is settled.
  if (ctx.work) {
    const within = resolve(ctx.work).startsWith(resolve(tmpdir()) + sep);
    const named = basename(ctx.work).startsWith('oc-crawl-guard-');
    report.profileContained = within && named;
    if (!report.profileContained) {
      report.profileRemoved = false;
      report.unresolved.push('workdir:not-contained');
    } else if (!allChildrenSettled || !browserSettled) {
      // Never delete a directory an owned child may still hold open.
      report.profileRemoved = false;
      report.unresolved.push('workdir:child-not-settled');
    } else {
      for (let i = 0; i < 30; i += 1) {
        try { rmSync(ctx.work, { recursive: true, force: true, maxRetries: 3 }); } catch {}
        if (!existsSync(ctx.work)) break;
        try { await wait(100, 'hard'); } catch { break; }
      }
      report.profileRemoved = !existsSync(ctx.work);
      if (!report.profileRemoved) report.unresolved.push('workdir:not-removed');
    }
  }

  // 10. Leftover-process verification. A failed query is UNVERIFIED, never a
  // silent pass: it cannot be used to claim containment.
  if (process.platform === 'win32' && ctx.work) {
    report.leftoverVerified = false;
    try {
      const tag = basename(ctx.work);
      if (!/^oc-crawl-guard-[A-Za-z0-9]+$/.test(tag)) {
        report.leftoverProcesses = null;
        report.unresolved.push('chrome:unverifiable-tag');
      } else {
        const script = `@(Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${tag}*' }).Count`;
        const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', timeout: 10_000, windowsHide: true });
        const count = Number(String(out).trim());
        if (Number.isFinite(count)) {
          report.leftoverProcesses = count;
          report.leftoverVerified = true;
          if (count > 0) report.unresolved.push('chrome:leftover-processes');
          else report.unresolved = report.unresolved.filter((u) => u !== 'chrome:leftover-query');
        } else {
          report.leftoverProcesses = null;
          report.unresolved.push('chrome:leftover-query');
        }
      }
    } catch {
      report.leftoverProcesses = null;
      report.unresolved.push('chrome:leftover-query');
    }
  } else if (ctx.work) {
    // Non-Windows has no process-table query here; containment cannot be
    // claimed from an unverified answer.
    report.leftoverVerified = false;
    report.unresolved.push('chrome:leftover-query');
  }

  const noUnresolved = report.unresolved.length === 0;
  const profileOk = ctx.work ? report.profileRemoved === true : true;
  const expectedBridges = ctx.bridges.length + (ctx.bridgeHelper ? 1 : 0);
  report.ok = noUnresolved
    && allChildrenSettled
    && report.closedBridges === expectedBridges
    && report.closedSockets === ctx.sockets.length
    && report.chromeExited !== false
    && report.serversClosed === true
    && profileOk;
  report.resources = ctx.resourceInventory();
  ctx.report = report;
  return report;
}

// ---------------------------------------------------------------- owned command
/**
 * Run one owned child process with a hard timeout. The child is registered in
 * the ownership context at spawn, so teardown can always find it; `settle()`
 * resolves only after the exact child is observed gone. No sync spawn anywhere:
 * the deadline timer must keep firing while an install runs.
 */
function runOwnedCommand(ctx, { label, command, args, cwd, timeoutMs }) {
  if (aborted()) {
    return Promise.resolve({ status: null, timedOut: false, cancelled: true, stdout: '', stderr: '' });
  }
  return new Promise((resolve) => {
    let stderr = '';
    let stdout = '';
    let timedOut = false;
    let cancelled = false;
    let finished = false;
    let offAbort = null;
    let timer = null;
    const child = spawn(command, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const record = ctx.trackChild({
      label,
      pid: child.pid,
      kill: () => { try { child.kill('SIGKILL'); } catch {} },
      settle: () => new Promise((res) => {
        if (child.exitCode !== null) return res();
        child.once('exit', () => res());
      }),
    });
    const stop = () => {
      timedOut = true;
      try { child.kill('SIGKILL'); } catch {}
      // Do not resolve here: wait for observed exit so `settled` is truthful.
    };
    const finish = (status) => {
      if (finished) return;
      finished = true;
      if (timer) clearTimeout(timer);
      if (offAbort) offAbort();
      // "settled" means positively observed gone, not "the process emitted exit".
      record.settled = child.exitCode !== null && pidState(child.pid) !== 'alive';
      resolve({ status, timedOut, cancelled, stdout: stdout.slice(-4000), stderr: stderr.slice(-4000) });
    };
    timer = setTimeout(stop, timeoutMs);
    // The deadline must actually cancel this owned child, not merely set a flag
    // the awaiting harness never reads.
    offAbort = onAbort('strict', () => {
      if (finished) return;
      cancelled = true;
      stop();
    });
    child.stdout?.on('data', (c) => { stdout = (stdout + String(c)).slice(-8000); });
    child.stderr?.on('data', (c) => { stderr = (stderr + String(c)).slice(-8000); });
    child.on('error', (error) => { stderr = (stderr + String(error?.message ?? error)).slice(-8000); finish(null); });
    child.on('exit', (code) => finish(code));
  });
}

// ---------------------------------------------------------------- fixtures
// Four distinct loopback sites -> real OOPIF under --site-per-process.
// Keys are used consistently by BOTH the servers map and the route table.
const FIXTURES = {
  root: { host: '127.0.0.1', key: 'root', route: 'root' },
  child: { host: 'localhost', key: 'child', route: 'child' },
  denied: { host: '127.0.0.2', key: 'denied', route: 'denied' },
  nested: { host: '127.0.0.3', key: 'nested', route: 'nested' },
};
const servers = {};
const hits = [];
let CURRENT_CASE = 'startup';

const page = (body) => ({ status: 200, type: 'text/html; charset=utf-8', body });
const found = (location) => ({ status: 302, type: 'text/html', body: '', location });

/**
 * BR13 long fixture body: 44 distinct paragraphs (~4.5k rendered chars) so a
 * 1024-char observation window is truncated and the public contract mints a
 * real `nextCursor`. Paragraphs are distinct because the snapshot renderer
 * collapses consecutive identical text nodes.
 */
function longPageBody() {
  const rows = [];
  for (let i = 0; i < 44; i++) {
    rows.push(`<p>long row ${String(i).padStart(2, '0')} lorem ipsum dolor sit amet, consectetur adipiscing elit sed do eiusmod tempor</p>`);
  }
  return rows.join('');
}

function routeRoot(url) {
  const child = servers.child.base;
  const denied = servers.denied.base;
  switch (url.pathname) {
    // P1: the ROOT page performs a real allowed->allowed 302 which then
    // redirects cross-origin. The denied hop must never reach C.
    case '/p1-entry': return page(`<title>p1 entry</title><p>p1 entry</p>`);
    case '/p1-control': return page(`<title>p1 control</title><p>control reached</p>`);
    // P2: script navigation + meta refresh, both to the denied origin.
    case '/p2-script': return page(`<title>p2 script</title><script>setTimeout(function(){location.href='${denied}/p2-denied'},150)</script>`);
    case '/p2-meta': return page(`<title>p2 meta</title><meta http-equiv="refresh" content="0;url=${denied}/p2-meta-denied">`);
    // P3: denied iframe src points DIRECTLY at the denied origin.
    case '/p3': return page(`<title>p3</title><iframe id="denied-frame" src="${denied}/p3-denied" width="200" height="100"></iframe>`);
    // P4: allowed child, then child script navigates to denied.
    case '/p4': return page(`<title>p4</title><iframe id="allowed-frame" src="${child}/p4-allowed" width="200" height="100"></iframe>`);
    // P5: nested grandchild chain.
    case '/p5': return page(`<title>p5</title><iframe id="nest-frame" src="${child}/p5-child" width="220" height="120"></iframe>`);
    // BR13: long, plainly-worded page so a 1024-char observation window is
    // genuinely truncated and the public contract mints a real nextCursor.
    // `/p1-entry` stays byte-identical: other cases depend on its exact text.
    case '/p1-long': return page(`<title>p1 long</title><p id="long-evidence">p1 long evidence</p>${longPageBody()}`);
    // P6: root text + allowed child (child content must not be captured).
    case '/p6': return page(`<title>p6 root</title><p id="root-evidence">root page evidence ${'x'.repeat(64)}</p>` +
      `<iframe id="p6-child" src="${child}/p6-child" width="200" height="100"></iframe>`);
    case '/p7': return page(`<title>p7</title><p>cleanup target</p>`);
    // Actual same-origin 302 used as the P1 redirect source.
    case '/p1-hop': return found(`${denied}/p1-denied-final`);
    default: return page(`<title>fixture</title>root`);
  }
}

function routeChild(url) {
  switch (url.pathname) {
    case '/p4-allowed': return page(`<title>p4 child</title><script>setTimeout(function(){location.href='${servers.denied.base}/p4-denied'},150)</script>`);
    case '/p5-child': return page(`<title>p5 child</title><iframe id="nest-grandchild" src="${servers.nested.base}/p5-grandchild" width="160" height="80"></iframe>`);
    case '/p6-child': return page(`<title>p6 child</title><p>child content must NOT be captured</p>`);
    default: return page(`<title>child</title>child`);
  }
}

const routeDenied = (url) => page(`<title>denied</title>denied ${url.pathname}`);

function routeNested(url) {
  if (url.pathname === '/p5-grandchild') {
    return page(`<title>nested</title><script>setTimeout(function(){location.href='${servers.denied.base}/p5-denied'},150)</script>`);
  }
  return page(`<title>nested</title>nested`);
}

const ROUTES = { root: routeRoot, child: routeChild, denied: routeDenied, nested: routeNested };

async function startFixtures() {
  for (const spec of Object.values(FIXTURES)) {
    if (typeof ROUTES[spec.route] !== 'function') throw new Error(`fixture route missing: ${spec.route}`);
    const server = createServer((req, res) => {
      const url = new URL(req.url, `http://${spec.host}`);
      hits.push({ case: CURRENT_CASE, key: spec.key, path: url.pathname, t: now() });
      const out = ROUTES[spec.route](url) || page('ok');
      const headers = { 'cache-control': 'no-store', 'content-type': out.type };
      if (out.location) headers.location = out.location;
      res.writeHead(out.status, headers);
      res.end(out.body || '');
    });
    // Register before listen: a partial bind failure must still be closable.
    servers[spec.key] = { server, host: spec.host, port: null, base: null };
    server.on('error', () => {});
    server.listen(0, spec.host);
    await once(server, 'listening');
    servers[spec.key].port = server.address().port;
    servers[spec.key].base = `http://${spec.host}:${server.address().port}`;
  }
}

const countHits = (testCase, key, path) =>
  hits.filter((h) => h.case === testCase && h.key === key && h.path === path).length;
function hitsByPath(testCase, key) {
  const out = {};
  for (const h of hits) {
    if (h.case !== testCase || h.key !== key) continue;
    out[h.path] = (out[h.path] || 0) + 1;
  }
  return out;
}

/**
 * Fixture self-check WITHOUT Chrome: proves each loopback server answers, that
 * a real 302 is emitted, and that the denied/nested origins differ in host so
 * a later OOPIF claim cannot rest on a same-origin iframe.
 */
async function selfCheckFixtures() {
  const checks = {};
  try {
    const entry = await fetch(`${servers.root.base}/p1-entry`);
    checks.rootAnswers = entry.status === 200;
    const hop = await fetch(`${servers.root.base}/p1-hop`, { redirect: 'manual' });
    checks.rootEmits302 = hop.status === 302;
    checks.hopPointsToDenied = String(hop.headers.get('location') || '').startsWith(servers.denied.base);
    const deniedRes = await fetch(`${servers.denied.base}/selfcheck`);
    checks.deniedAnswers = deniedRes.status === 200;
    const nestedRes = await fetch(`${servers.nested.base}/selfcheck`);
    checks.nestedAnswers = nestedRes.status === 200;
    const childRes = await fetch(`${servers.child.base}/selfcheck`);
    checks.childAnswers = childRes.status === 200;
    checks.distinctHosts = new Set([servers.root.host, servers.child.host, servers.denied.host, servers.nested.host]).size === 4;
  } catch (error) {
    checks.error = String(error?.message ?? error);
  }
  checks.ok = Object.entries(checks).filter(([k]) => k !== 'error' && k !== 'ok').every(([, v]) => v === true);
  return checks;
}

// ---------------------------------------------------------------- packaged runtime
/**
 * Resolve the installed npm CLI that belongs to the running Node executable.
 * This is a real npm implementation invoked by `node <npm-cli.js>`, not a
 * shell/cmd wrapper and not a new dependency. If it cannot be found, the run
 * fails closed before any install child is spawned.
 */
function resolveNpmCli() {
  const candidates = [];
  const fromEnv = process.env.npm_execpath;
  if (typeof fromEnv === 'string' && fromEnv.endsWith('.js') && existsSync(fromEnv)) candidates.push(fromEnv);
  candidates.push(join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'));
  candidates.push(join(dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'));
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

/**
 * Unpack the packaged artifact. The temp dir is allocated FIRST and returned on
 * EVERY failure path so the ownership context can always remove it - including
 * install failure, which previously returned work and leaked it.
 */
async function loadPackagedRuntime(ctx) {
  const manifestPath = join(ARTIFACT_DIR, 'release-manifest.json');
  if (!existsSync(manifestPath)) return { ok: false, reason: 'artifact_missing', detail: manifestPath };
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    return { ok: false, reason: 'artifact_manifest_unreadable', detail: String(error?.message ?? error) };
  }
  const zipPath = join(ARTIFACT_DIR, manifest.zip);
  if (!existsSync(zipPath)) return { ok: false, reason: 'artifact_zip_missing', detail: zipPath };
  const archive = readFileSync(zipPath);
  const actualSha = createHash('sha256').update(archive).digest('hex');
  if (manifest.sha256 && actualSha !== manifest.sha256) {
    return { ok: false, reason: 'artifact_sha_mismatch', detail: { expected: manifest.sha256, actual: actualSha } };
  }

  // First allocation of owned work: register immediately.
  const work = mkdtempSync(join(tmpdir(), 'oc-crawl-guard-'));
  ctx.work = work;
  const unpacked = join(work, 'extension');
  const profile = join(work, 'profile');
  ctx.unpacked = unpacked;
  ctx.profile = profile;
  ctx.noteResource('work.allocated', { work, profile, unpacked, parentPid: process.ppid });
  try {
    const release = await import(pathToFileURL(join(ROOT, 'scripts', 'release.mjs')).href);
    for (const entry of release.readZip(archive)) {
      const target = resolve(unpacked, entry.name);
      if (!target.startsWith(resolve(unpacked) + sep)) throw new Error('zip entry escapes unpack dir');
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, entry.data);
    }
    // Bounded fault injection: fail AFTER the temp dir was allocated.
    injected('unpack');
    // Shipped lock only; never a new dependency. This is an OWNED child: it is
    // registered before it can produce output and bounded, and the deadline
    // cancels this exact PID. npm runs as `node <installed npm-cli.js>` so the
    // owned PID is the actual CLI process, never a cmd.exe wrapper with an
    // unowned npm/node descendant.
    const npmCwd = join(unpacked, 'mcp');
    const npmCli = resolveNpmCli();
    if (!npmCli) {
      return { ok: false, reason: 'npm_cli_missing', detail: 'installed npm-cli.js not found next to process.execPath', work };
    }
    const installed = injected('install')
      // Bounded fault injection: a real child that outlives the install timeout.
      ? await runOwnedCommand(ctx, {
        label: 'npm-ci-injected',
        command: process.execPath,
        args: ['-e', 'setTimeout(()=>{},60000)'],
        cwd: npmCwd,
        timeoutMs: 400,
      })
      : await runOwnedCommand(ctx, {
        label: 'npm-ci',
        command: process.execPath,
        args: [npmCli, 'ci', '--ignore-scripts', '--no-audit', '--no-fund'],
        cwd: npmCwd,
        timeoutMs: NPM_BUDGET_MS,
      });
    if (installed.cancelled) {
      return { ok: false, reason: 'packaged_mcp_install_cancelled', detail: installed.stderr.slice(-2000), work };
    }
    if (installed.timedOut) {
      return { ok: false, reason: 'packaged_mcp_install_timeout', detail: installed.stderr.slice(-2000), work };
    }
    if (installed.status !== 0) {
      return { ok: false, reason: 'packaged_mcp_install_failed', detail: installed.stderr.slice(-2000), work };
    }
  } catch (error) {
    return { ok: false, reason: 'artifact_unpack_failed', detail: String(error?.message ?? error), work };
  }
  return { ok: true, manifest, work, unpacked, profile, artifactSha256: actualSha };
}

// ---------------------------------------------------------------- caller facade
/**
 * `purpose: 'work'` calls stop at the deadline. `purpose: 'cleanup'` calls must
 * remain possible AFTER the deadline, otherwise a timed-out run could not close
 * its own tabs and cleanup would be reported unconfirmed for the wrong reason.
 */
function createCaller({ bridge, browserId, label, purpose = 'work' }) {
  const call = async (name, args = {}, timeoutMs = 60_000) => {
    result.commands.push({ t: now(), caller: label, purpose, name, args: redactArgs(args) });
    if (purpose === 'work' && aborted()) {
      return { ok: false, transportOk: false, aborted: true, code: 'E_DEADLINE_EXCEEDED', message: 'deadline_exceeded' };
    }
    try {
      const invoke = () => bridge.callToolExact(name, args, browserId, timeoutMs);
      const value = purpose === 'work'
        ? await withDeadline(`${label}:${name}`, invoke)
        : await withTimeout(`${label}:${name}`, Math.min(timeoutMs, SETTLE_BUDGET_MS), invoke);
      // A resolved value is NOT automatically success: tool bodies return
      // { data: { ok:false, ... } } for domain refusals.
      const data = value?.data ?? null;
      const domainOk = data && typeof data === 'object' && 'ok' in data ? data.ok === true : true;
      return { ok: domainOk, value, data, transportOk: true };
    } catch (error) {
      return {
        ok: false,
        transportOk: false,
        aborted: error instanceof DeadlineError,
        code: error?.code ?? error?.data?.code ?? null,
        message: String(error?.message ?? error),
      };
    }
  };
  return { call, label, browserId, purpose };
}

function redactArgs(args) {
  if (!args || typeof args !== 'object') return args ?? null;
  const out = {};
  for (const [k, v] of Object.entries(args)) {
    out[k] = /url|text|title|seed|origin|html|content|body|token|cookie|header|har/i.test(k)
      ? (Array.isArray(v) ? `[${v.length}]` : '[redacted]')
      : v;
  }
  return out;
}

/** The real public citation payload is {obsId,citations:[{start,end,quote}]}. */
function citationPayloadRetained(parsed, obsId) {
  const rows = Array.isArray(parsed?.citations) ? parsed.citations : null;
  return parsed?.ok === true
    && parsed?.obsId === obsId
    && rows !== null && rows.length === 1
    && typeof rows[0]?.quote === 'string' && rows[0].quote.length > 0
    && Number.isSafeInteger(rows[0].start) && Number.isSafeInteger(rows[0].end)
    && rows[0].start < rows[0].end;
}

/**
 * BR13 cursor-revocation verdict, as a pure predicate so the OFFLINE self-check
 * can prove it rejects the previously-passing vacuous shapes without Chrome.
 *
 * Every input is evidence recorded from real public calls; nothing here re-reads
 * state or infers a cursor. A null/absent cursor NEVER passes: that was the
 * original false-pass (`cursor === null` treated as "nothing to deny").
 */
function cursorRevocationVerdict({ minted, singleRevoke, singleProbe, wideProbe, otherOwner } = {}) {
  const mintedOk = minted?.ownerA === true && minted?.ownerACursorRead === true
    && minted?.ownerB === true && minted?.ownerBCursorRead === true
    && minted?.ownerATruncated === true;
  const singleOk = singleRevoke?.ok === true
    && singleProbe?.readDenied === true
    && singleProbe?.citeDenied === true
    && singleProbe?.cursorEvaluated === true
    && singleProbe?.cursorDenied === true
    && singleProbe?.cursorCode === 'E_OBS_UNAVAILABLE';
  const wideOk = wideProbe?.readDenied === true
    && wideProbe?.citeDenied === true
    && wideProbe?.cursorEvaluated === true
    && wideProbe?.cursorDenied === true
    && wideProbe?.cursorCode === 'E_OBS_BAD_ARGS';
  const otherOk = otherOwner?.cursorOk === true && otherOwner?.readOk === true && otherOwner?.citeOk === true;
  return { mintedOk, singleOk, wideOk, otherOk, ok: mintedOk && singleOk && wideOk && otherOk };
}

// ---------------------------------------------------------------- browser + extension
async function connectDebugger(url, sockets, openTimeoutMs = 10_000) {
  if (aborted()) throw new DeadlineError();
  const socket = new WebSocket(url);
  sockets.push(socket);
  await new Promise((res, rej) => {
    let done = false;
    let timer = null;
    let off = null;
    const settle = (error) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      if (off) off();
      try { socket.onopen = null; socket.onerror = null; socket.onclose = null; } catch {}
      if (error) {
        try { socket.close(); } catch {}
        rej(error);
      } else {
        res();
      }
    };
    off = onAbort('strict', () => settle(new DeadlineError()));
    timer = setTimeout(() => settle(new Error('debugger_socket_open_timeout')), openTimeoutMs);
    socket.onopen = () => settle(null);
    socket.onerror = () => settle(new Error('debugger socket failed'));
    socket.onclose = () => settle(new Error('debugger socket closed before open'));
  });
  let id = 0;
  const pending = new Map();
  socket.onmessage = (event) => {
    let msg;
    try { msg = JSON.parse(String(event.data)); } catch { return; }
    if (!msg.id) return;
    const waiter = pending.get(msg.id);
    if (!waiter) return;
    pending.delete(msg.id);
    if (msg.error) waiter.reject(new Error(msg.error.message));
    else waiter.resolve(msg.result);
  };
  // A closed socket must not leave per-request timers armed: they would keep the
  // harness event loop alive after teardown and hide settlement.
  socket.onclose = () => {
    for (const [seq, waiter] of [...pending.entries()]) {
      pending.delete(seq);
      waiter.reject(new Error('debugger_socket_closed'));
    }
  };
  const send = (method, params = {}, timeoutMs = 15_000) => new Promise((res, rej) => {
    const seq = ++id;
    const timer = setTimeout(() => { pending.delete(seq); rej(new Error(`CDP_TIMEOUT ${method}`)); }, timeoutMs);
    pending.set(seq, {
      resolve: (v) => { clearTimeout(timer); res(v); },
      reject: (e) => { clearTimeout(timer); rej(e); },
    });
    socket.send(JSON.stringify({ id: seq, method, params }));
  });
  return { send, socket };
}

/**
 * Close one socket at most once and report whether THIS call was the close.
 * Double-counting a socket that a failed discovery already closed would make
 * `closedSockets === sockets.length` fail for the wrong reason.
 */
function closeSocketOnce(socket) {
  if (!socket) return false;
  if (socket.__ocHarnessClosed === true) return false;
  socket.__ocHarnessClosed = true;
  try { socket.close(); } catch { /* already closing */ }
  return true;
}

/**
 * DevTools handshake for a worker target that was attached while it was still
 * starting.
 *
 * OBSERVED (real Chrome 157, owned isolated profile, 2026-11-11; two real startup
 * attempts): an auto-attached worker that was already running answered its
 * identity `Runtime.evaluate`, while the exact un-resumed target's FIRST command
 * was never answered and Chrome then reported `Inspector.targetCrashed`. A later
 * real run that performed this handshake and retried reached worker identity and
 * the config/bridge-connected stage.
 *
 * INFERENCE / ORDERING MODEL, NOT DIRECTLY OBSERVED: the exact target is assumed
 * to have been paused before its first statement, and the handshake is assumed to
 * be what lets that target answer. The run logs carry no pause state, so "pause
 * caused the timeout" and "resume is what fixed it" remain the working model
 * rather than a measured causal claim. The handshake still follows Chrome's
 * DevTools frontend, which always performs it on a worker target, and
 * `Runtime.runIfWaitingForDebugger` is a documented no-op when the target is not
 * waiting. The checks below assert this ORDER, not the unobserved cause.
 */
async function resumeWorkerTarget(conn, timeoutMs = 5_000) {
  const steps = { enable: null, resume: null };
  try {
    await conn.send('Runtime.enable', {}, timeoutMs);
    steps.enable = 'ok';
  } catch (error) {
    // Enabling domains is best-effort: the identity evaluate must not be
    // blocked by a runtime that is still coming up.
    steps.enable = String(error?.message ?? error);
  }
  try {
    await conn.send('Runtime.runIfWaitingForDebugger', {}, timeoutMs);
    steps.resume = 'ok';
  } catch (error) {
    steps.resume = String(error?.message ?? error);
  }
  return steps;
}

const WORKER_IDENTITY_EXPRESSION = '({ready: typeof chrome !== "undefined" && typeof chrome.runtime !== "undefined",'
  + 'name: (typeof chrome !== "undefined" && chrome.runtime) ? chrome.runtime.getManifest().name : null,'
  + 'version: (typeof chrome !== "undefined" && chrome.runtime) ? chrome.runtime.getManifest().version : null,'
  + 'href: location.href})';

/**
 * One worker-identity probe on an ALREADY connected target socket: handshake
 * first, then the identity evaluate, then the pure predicate.
 *
 * This is the production seam (the discovery loop calls exactly this), so the
 * offline control can exercise the real ordering instead of a copy of it.
 */
async function probeWorkerIdentity(conn, expected) {
  const handshake = await resumeWorkerTarget(conn);
  const info = await conn.send('Runtime.evaluate', {
    expression: WORKER_IDENTITY_EXPRESSION,
    returnByValue: true,
  });
  return { handshake, info, problem: workerIdentityProblem(info, expected) };
}

/**
 * Normalize the ACTUAL `Runtime.evaluate` response envelope into the plain
 * identity object the predicate consumes.
 *
 * `connectDebugger().send()` resolves the raw CDP `result` payload, so an
 * evaluate response is `{ result: RemoteObject, exceptionDetails? }` — the
 * identity object lives at `response.result.value`, not at `response.value`.
 * Reading `response.value` was a false negative that would have rejected the
 * real worker forever; keeping the unwrap here (one place) is what the caller
 * and the offline controls both exercise.
 */
function evaluateEnvelope(envelope) {
  if (!envelope || typeof envelope !== 'object') {
    return { exceptionText: null, remoteMissing: true, value: null };
  }
  const exceptionText = envelope.exceptionDetails
    ? (envelope.exceptionDetails.exception?.description
      ?? envelope.exceptionDetails.text ?? 'exception')
    : null;
  const remote = envelope.result;
  const remoteOk = Boolean(remote) && typeof remote === 'object';
  const value = remoteOk && typeof remote.value === 'object' && remote.value !== null
    ? remote.value
    : null;
  return { exceptionText, remoteMissing: !remoteOk, value };
}

/**
 * Worker identity proof, as a pure predicate so it can be exercised without
 * Chrome. A service worker target is only OUR extension when the documented
 * `chrome-extension://<loadUnpackedId>/` URL is exact; a name match without a
 * live runtime (`chrome is not defined` during a transient context) is NOT
 * identity, and an invalid/absent manifest can never produce one.
 *
 * Takes the RAW CDP envelope (what the transport actually returns). A caller
 * that has already unwrapped it must pass `{ result: { value } }`.
 */
function workerIdentityProblem(envelope, expected) {
  if (!envelope || typeof envelope !== 'object') return 'worker_evaluate_missing';
  const parsed = evaluateEnvelope(envelope);
  if (parsed.exceptionText) return 'worker_context_unavailable';
  if (parsed.remoteMissing) return 'worker_remote_object_missing';
  const value = parsed.value;
  if (!value || typeof value !== 'object') return 'worker_value_missing';
  if (value.ready !== true) return 'worker_runtime_not_ready';
  if (typeof expected?.name !== 'string' || !expected.name) return 'expected_manifest_name_missing';
  if (value.name !== expected.name) return 'worker_name_mismatch';
  if (value.version !== expected.version) return 'worker_version_mismatch';
  return null;
}

/**
 * Project the real `oc:set-config` reply down to the few non-secret facts the
 * evidence needs. The shipped handler returns `{ok, config:<full normalized
 * config>, downloads}` and that config carries the generated pairing token, so
 * the raw reply must never be stored or serialized.
 */
function configAckEvidence(reply) {
  const value = reply && typeof reply === 'object' ? reply : null;
  const code = value?.error && typeof value.error === 'object' ? value.error.code : null;
  return {
    ok: value?.ok === true,
    appliedBridgeUrl: typeof value?.config?.bridgeUrl === 'string' ? value.config.bridgeUrl : null,
    downloadsOk: value?.downloads?.ok === true,
    errorCode: typeof code === 'string' && /^E_[A-Z0-9_]{1,60}$/.test(code) ? code : null,
  };
}

/**
 * Build the `result.launch` evidence from a launch outcome. Kept as one function
 * so the offline serialization control exercises the REAL construction instead
 * of a copy that could drift from it.
 */
function launchEvidence(launched) {
  const debug = launched?.debug ?? {};
  if (launched?.ok !== true) {
    return {
      reason: launched?.reason ?? 'unknown',
      ...(debug.configEvidence ? { config: debug.configEvidence } : {}),
      ...(debug.workerUrl ? { worker: { url: debug.workerUrl, attempts: debug.workerAttempts ?? [] } } : {}),
      ...(launched?.workerProblem ? { workerProblem: launched.workerProblem } : {}),
    };
  }
  return {
    reason: null,
    config: debug.configEvidence ?? null,
    pairing: debug.pairing ?? null,
    workerAttempts: debug.workerAttempts ?? [],
  };
}

async function launchPackaged({ runtime, bridgeUrl, token, ctx }) {
  if (!CHROME_PATH) return { ok: false, reason: 'browser_missing' };
  const browser = spawn(CHROME_PATH, [
    '--headless=new', '--no-first-run', '--no-default-browser-check',
    '--disable-sync', '--disable-component-update', '--disable-background-networking',
    '--enable-extensions', '--enable-unsafe-extension-debugging',
    '--site-per-process', '--remote-debugging-port=0',
    `--user-data-dir=${runtime.profile}`, 'about:blank',
  ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  // Register the owned child the instant it exists, and keep its actual exit
  // event: a signal termination leaves exitCode null, so the event is evidence.
  if (ctx) {
    ctx.browser = browser;
    ctx.noteResource('chrome.spawn', { pid: browser.pid, profile: runtime.profile });
    const markExit = (how) => (code, signal) => {
      if (ctx?.browserExit) return;
      if (ctx) ctx.browserExit = { event: true, how, code: code ?? null, signal: signal ?? null, at: Date.now() };
    };
    browser.once('exit', markExit('exit'));
    browser.once('close', markExit('close'));
  }
  let stderr = '';
  browser.stderr.on('data', (c) => { stderr = (stderr + String(c)).slice(-12_000); });

  const sockets = [];
  const debug = { browser, sockets, profile: runtime.profile, stderr: () => stderr };
  if (ctx) ctx.sockets = sockets;
  const portFile = join(runtime.profile, 'DevToolsActivePort');
  const waitPort = async () => {
    for (let i = 0; i < 400; i += 1) {
      if (existsSync(portFile)) return true;
      if (browser.exitCode !== null) return false;
      if (aborted()) return false;
      await wait(50);
    }
    return existsSync(portFile);
  };
  if (!(await waitPort())) return { ok: false, reason: 'browser_no_debug_port', debug };
  const debugPort = Number(readFileSync(portFile, 'utf8').split('\n')[0]);
  debug.debugPort = debugPort;
  const version = await fetchDebugJson(`http://127.0.0.1:${debugPort}/json/version`);
  const browserSend = await connectDebugger(version.webSocketDebuggerUrl, sockets);
  debug.browserSend = browserSend;
  if (ctx) ctx.browserSend = browserSend;

  const installed = await browserSend.send('Extensions.loadUnpacked', { path: runtime.unpacked });
  if (!installed?.id) return { ok: false, reason: 'extension_not_installed', debug };
  debug.extensionId = installed.id;
  const ownPrefix = `chrome-extension://${installed.id}/`;

  const expected = JSON.parse(readFileSync(join(runtime.unpacked, 'manifest.json'), 'utf8'));
  const workerFile = expected?.background?.service_worker || 'background.js';
  const workerUrl = `${ownPrefix}${workerFile}`;
  debug.workerUrl = workerUrl;

  // Exact-own discovery only. No foreign worker is connected and no target is
  // ever "ignored forever": a transiently empty execution context returns
  // `ReferenceError: chrome is not defined` (observed on this platform), and
  // that must be retried. Only the extension id in the target URL proves
  // identity; a name match alone is not identity.
  let worker = null;
  let lastWorkerProblem = null;
  const workerAttempts = [];
  for (let i = 0; i < 240 && !worker; i += 1) {
    if (aborted()) return { ok: false, reason: 'deadline_exceeded', debug };
    const targets = await fetchDebugJson(`http://127.0.0.1:${debugPort}/json/list`);
    const own = targets.find((t) => t.type === 'service_worker' && t.url === workerUrl);
    if (own?.webSocketDebuggerUrl) {
      let conn = null;
      try {
        conn = await connectDebugger(own.webSocketDebuggerUrl, sockets);
        // A newly created worker target can be paused before its first
        // statement. Run the DevTools handshake BEFORE any evaluate on that
        // socket: the exact un-resumed target's first command was observed to go
        // unanswered and end in `Inspector.targetCrashed`, while a later
        // handshake+retry run reached identity. Pause as the cause is inferred,
        // not directly observed (see `resumeWorkerTarget`).
        const { handshake, problem: identityProblem, info } = await probeWorkerIdentity(conn, expected);
        if (identityProblem === null) {
          worker = conn;
          break;
        }
        lastWorkerProblem = {
          attempt: i,
          problem: identityProblem,
          targetUrl: own.url,
          handshake,
          exceptionText: info?.exceptionDetails?.exception?.description ?? info?.exceptionDetails?.text ?? null,
          value: info?.result?.value ?? null,
        };
        workerAttempts.push(lastWorkerProblem);
      } catch (error) {
        lastWorkerProblem = { attempt: i, transportError: String(error?.message ?? error) };
        workerAttempts.push(lastWorkerProblem);
      } finally {
        if (!worker && conn) closeSocketOnce(conn.socket);
      }
    }
    if (!worker) await wait(50);
  }
  debug.workerAttempts = workerAttempts.slice(-8);
  if (!worker) return { ok: false, reason: 'extension_worker_not_found', debug, workerProblem: lastWorkerProblem };
  debug.workerSend = worker;
  debug.extensionVersion = expected.version;
  debug.browserVersion = version.Browser;

  // A real extension UI context. The product restricts `oc:*` messages to its
  // own extension pages, so the popup is the honest configuration route.
  const popupCreated = await browserSend.send('Target.createTarget', { url: `${ownPrefix}popup.html`, background: true });
  let popupTarget = null;
  for (let i = 0; i < 200 && !popupTarget; i += 1) {
    if (aborted()) return { ok: false, reason: 'deadline_exceeded', debug };
    const targets = await fetchDebugJson(`http://127.0.0.1:${debugPort}/json/list`);
    popupTarget = targets.find((t) => t.id === popupCreated?.targetId) ?? null;
    if (!popupTarget?.webSocketDebuggerUrl) { popupTarget = null; await wait(50); }
  }
  if (!popupTarget) return { ok: false, reason: 'extension_popup_unavailable', debug };
  const popup = await connectDebugger(popupTarget.webSocketDebuggerUrl, sockets);
  debug.popupSend = popup;
  const evaluateInPopup = async (expression) => {
    const out = await popup.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    return out?.result?.value ?? null;
  };
  const popupStatus = () => evaluateInPopup(
    'new Promise((res) => { try { chrome.runtime.sendMessage({type:"oc:get-status"}, (v) => res(v ?? null)); } catch (e) { res({ok:false,error:String(e)}); } })',
  ).catch((error) => ({ ok: false, error: `status_transport:${String(error?.message ?? error)}` }));
  const popupSetConfig = (config) => evaluateInPopup(
    `new Promise((res) => { try { chrome.runtime.sendMessage({type:"oc:set-config", config:${JSON.stringify(config)}}, (v) => res(v ?? null)); } catch (e) { res({ok:false,error:String(e)}); } })`,
  ).catch((error) => ({ ok: false, error: `set_config_transport:${String(error?.message ?? error)}` }));
  const statusProblem = async () => {
    const status = await popupStatus();
    if (!status?.ok) {
      return {
        applied: false,
        status,
        why: typeof status?.error === 'string' ? status.error : 'status_unavailable',
      };
    }
    const applied = status.status?.config?.bridgeUrl === bridgeUrl;
    return { applied, status, why: applied ? null : 'config_url_mismatch' };
  };

  const configEvidence = {
    requestedBridgeUrl: bridgeUrl,
    route: null,
    storageWrite: null,
    appliedUrl: null,
    connected: null,
    storageReadBack: null,
    productSetConfig: null,
    preConfig: null,
  };

  // Record the SHIPPED default state before touching anything. The extension
  // boots with its packaged default bridge URL; on a machine where a real bridge
  // is listening there it can connect before this harness configures it. That
  // transient is evidence, not something to hide: it is the honest cost of using
  // the real artifact instead of a modified copy.
  {
    const before = await popupStatus();
    configEvidence.preConfig = {
      configuredUrl: before?.status?.config?.bridgeUrl ?? null,
      connected: before?.status?.connected ?? null,
      onRequestedUrl: before?.status?.config?.bridgeUrl === bridgeUrl,
    };
  }

  // Apply the bridge configuration and VERIFY it through the product's own
  // status surface. A storage write alone is not configuration: the worker may
  // register its onChange listener after the write, or already be booted, in
  // which case the value only lands on the next start.
  //
  // Route 1 is the real user route (`oc:set-config` from an extension page);
  // route 2 is the accepted live-install pattern (direct storage write) and is
  // only accepted when the product's own status confirms the applied URL.
  const desiredConfig = { bridgeUrl, token, allowRawCdp: false, preventFocusSteal: true };
  const waitApplied = async (budget) => {
    for (let i = 0; i < budget; i += 1) {
      if (aborted()) return { applied: false, why: 'deadline_exceeded' };
      const applied = await statusProblem();
      configEvidence.appliedUrl = applied.status?.status?.config?.bridgeUrl ?? null;
      configEvidence.connected = applied.status?.status?.connected ?? null;
      if (applied.applied) return applied;
      await wait(50);
    }
    const final = await statusProblem();
    configEvidence.appliedUrl = final.status?.status?.config?.bridgeUrl ?? null;
    return final;
  };

  let applied = await statusProblem();
  if (applied.applied) {
    configEvidence.route = 'already_applied';
  } else {
    // Project the reply: the shipped handler echoes the FULL normalized config,
    // including the generated token. Only non-secret facts may be retained.
    configEvidence.productSetConfig = configAckEvidence(await popupSetConfig(desiredConfig));
    applied = await waitApplied(100);
    if (applied.applied) configEvidence.route = 'product_set_config';
  }
  if (!applied.applied) {
    // Direct storage write (the accepted live-install pattern). Its read-back is
    // projected to the URL only: the stored object also holds the token.
    const configured = await worker.send('Runtime.evaluate', {
      expression: `chrome.storage.local.set({opencodeChromeConfig:${JSON.stringify(desiredConfig)}})`,
      awaitPromise: true,
    });
    configEvidence.storageWrite = configured?.exceptionDetails
      ? { ok: false, exception: configured.exceptionDetails?.exception?.description ?? configured.exceptionDetails?.text ?? 'exception' }
      : { ok: true };
    configEvidence.storageReadBack = await worker.send('Runtime.evaluate', {
      expression: 'chrome.storage.local.get("opencodeChromeConfig")',
      awaitPromise: true, returnByValue: true,
    }).then((r) => r?.result?.value?.opencodeChromeConfig?.bridgeUrl ?? null).catch(() => null);
    applied = await waitApplied(200);
    if (applied.applied) configEvidence.route = 'storage_verified';
  }
  configEvidence.reason = applied.why ?? null;
  debug.configEvidence = configEvidence;
  if (!applied.applied) return { ok: false, reason: 'extension_config_failed', debug };

  // 3. Observed pairing: the bridge must list the extension, and the extension's
  //    own identity must equal that id. A listed browser alone is not identity.
  let browserId = null;
  let pairedIdentity = null;
  let pairAttempts = 0;
  for (let i = 0; i < 300 && !browserId; i += 1) {
    if (aborted()) return { ok: false, reason: 'deadline_exceeded', debug };
    pairAttempts = i + 1;
    const seen = await lastHost.listBrowsers();
    const status = await popupStatus();
    const instanceId = status?.status?.identity?.instanceId ?? null;
    if (Array.isArray(seen) && seen.length && instanceId && seen.some((b) => b.id === instanceId)) {
      browserId = instanceId;
      pairedIdentity = { id: browserId, statusConnected: status?.status?.connected === true, label: seen.find((b) => b.id === instanceId)?.label ?? null };
      break;
    }
    await wait(50);
  }
  debug.pairing = {
    route: configEvidence.route,
    appliedUrl: configEvidence.appliedUrl,
    browserId,
    identity: pairedIdentity,
    attempts: pairAttempts,
  };
  if (!browserId) return { ok: false, reason: 'extension_not_paired', debug };
  debug.browserId = browserId;
  return { ok: true, debug };
}
let lastHost = null;

// ---------------------------------------------------------------- second owner
/**
 * The packaged bridge only exposes terminal shutdown as `stop()`, and `stop()`
 * does NOT cancel the client-mode reconnect timer: a closed client socket
 * schedules `startClient()` again 2 s later, forever. Two bridges in ONE process
 * therefore cannot settle: the server bridge closes, the client bridge reconnects
 * into a dead server every 2 s and Node never exits (observed for 6 minutes).
 *
 * Both owner identities stay real: the host is a server-mode bridge in this
 * process; the second owner is the SAME packaged `startBridge()` running in its
 * own owned child, so terminating that exact child terminates its timers. No
 * product code is changed and no public API is invented.
 */
const SECOND_OWNER_MODULE = [
  'import { pathToFileURL } from "node:url";',
  'const [, , bridgePath, browserId] = process.argv;',
  'let bridge = null;',
  'const send = (msg) => { try { process.send(msg); } catch {} };',
  'try {',
  '  const mod = await import(pathToFileURL(bridgePath).href);',
  '  bridge = await mod.startBridge();',
  '  const browsers = await bridge.listBrowsers();',
  '  let exact = null;',
  '  let exactError = null;',
  '  try {',
  '    exact = await bridge.callToolExact("status", {}, browserId, 30000);',
  '  } catch (error) {',
  '    exactError = String(error?.message ?? error);',
  '  }',
  '  // `stampExactIdentity` rejects a mis-stamped routing, so a resolved call',
  '  // carrying the requested browser id is the real exact-routing proof.',
  '  const exactOk = exact !== null && exact !== undefined && exact.data?.browserId === browserId;',
  '  send({ type: "ready", mode: bridge.mode, browsers, exactOk, exactError });',
  '} catch (error) {',
  '  send({ type: "failed", error: String(error?.message ?? error) });',
  '}',
  'process.on("message", async (msg) => {',
  '  if (msg?.type === "shutdown") {',
  '    // Deliberately best-effort: the parent still has to observe this exact pid',
  '    // gone. If stop() cannot cancel the reconnect timer, the pid is not settled',
  '    // and the parent kills THIS child and reports the real finding.',
  '    try { await bridge?.stop?.(); } catch {}',
  '    send({ type: "stopped" });',
  '  }',
  '});',
].join('\n');

/**
 * Start the second owner in an owned child and prove it with a REAL exact call.
 * Returns {ok:false, reason} instead of throwing so teardown still owns it.
 */
async function startSecondOwner({ ctx, unpacked, bridgeUrl, token, browserId }) {
  const scriptPath = join(ctx.work, 'second-owner.mjs');
  try {
    writeFileSync(scriptPath, SECOND_OWNER_MODULE);
  } catch (error) {
    return { ok: false, reason: 'second_owner_script_failed', detail: String(error?.message ?? error) };
  }
  const env = {
    ...process.env,
    OPENCODE_CHROME_PORT: String(new URL(bridgeUrl).port),
    OPENCODE_CHROME_TOKEN: token,
  };
  const child = fork(scriptPath, [join(unpacked, 'mcp/src/bridge.js'), browserId], {
    cwd: unpacked,
    env,
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  ctx.noteResource('secondOwner.spawn', { pid: child.pid ?? null, mode: 'client-expected' });
  const record = ctx.trackChild({
    label: 'second-owner-bridge',
    pid: child.pid,
    kill: () => { try { child.kill('SIGKILL'); } catch {} },
    settle: () => new Promise((res) => {
      if (child.exitCode !== null || child.signalCode != null) return res();
      child.once('exit', () => res());
    }),
    child,
  });
  const ready = await new Promise((resolve) => {
    let done = false;
    const finish = (value) => { if (done) return; done = true; clearTimeout(timer); resolve(value); };
    const timer = setTimeout(() => finish({ ok: false, reason: 'second_owner_timeout' }), 30_000);
    child.on('message', (msg) => {
      if (msg?.type === 'ready') finish({ ok: true, ...msg });
      else if (msg?.type === 'failed') finish({ ok: false, reason: 'second_owner_failed', detail: msg.error });
    });
    child.once('error', (error) => finish({ ok: false, reason: 'second_owner_spawn_error', detail: String(error?.message ?? error) }));
    child.once('exit', (code, signal) => finish({ ok: false, reason: 'second_owner_exited', detail: { code, signal } }));
  });
  ctx.bridgeHelper = {
    pid: () => child.pid ?? null,
    record,
    mode: ready.ok ? ready.mode : null,
    shutdown: async () => {
      // Ask politely, bounded, then terminate the exact child. Never rely on a
      // close() that leaves a reconnect timer armed.
      try { child.send?.({ type: 'shutdown' }); } catch {}
      const settled = await waitChildSettled(child, 2_000);
      if (!settled) {
        try { child.kill('SIGKILL'); } catch {}
        await waitChildSettled(child, SETTLE_BUDGET_MS);
      }
      const final = await waitChildSettled(child, 0);
      if (final) record.settled = true;
      return { settled: final, graceful: settled };
    },
  };
  return { ...ready, pid: child.pid ?? null };
}

// ---------------------------------------------------------------- audit shape gate
const AUDIT_PHASES = new Set(['root_enable_ack', 'child_autoattach_ack', 'child_enable_ack', 'child_resume_ack', 'document_deny']);
const AUDIT_FIELDS = new Set(['seq', 'phase', 'sessionId', 'frameId', 'targetId', 'parentId', 'attachEpoch', 'parentSessionId']);
const MAX_AUDIT_RECORDS = 64;
const MAX_AUDIT_BYTES = 24576;

function auditProblem(statusData, { expectTruncated = false } = {}) {
  if (!statusData || statusData.ok !== true || statusData.status !== 'active') return 'guard_not_active';
  const audit = statusData.audit;
  if (!Array.isArray(audit)) return 'audit_absent';
  if (audit.length === 0) return 'audit_empty';
  if (audit.length > MAX_AUDIT_RECORDS) return 'audit_over_bound';
  if (Buffer.byteLength(JSON.stringify(audit), 'utf8') > MAX_AUDIT_BYTES) return 'audit_over_byte_bound';
  if (statusData.truncated === true && !expectTruncated) return 'audit_truncated_on_small_fixture';
  let last = 0;
  for (const rec of audit) {
    if (!rec || typeof rec !== 'object') return 'audit_record_not_object';
    for (const key of Object.keys(rec)) if (!AUDIT_FIELDS.has(key)) return `audit_unknown_field:${key}`;
    // The accepted eight-field contract is not satisfied by a seven-field
    // record; a missing parentSessionId is unobservable, never a null guess.
    if (!Object.prototype.hasOwnProperty.call(rec, 'parentSessionId')) return 'audit_parent_session_missing';
    if (rec.parentSessionId !== null && (typeof rec.parentSessionId !== 'string' || !rec.parentSessionId)) {
      return 'audit_parent_session_invalid';
    }
    if (!Number.isInteger(rec.seq) || rec.seq <= last) return 'audit_seq_not_monotonic';
    last = rec.seq;
    if (!AUDIT_PHASES.has(rec.phase)) return `audit_phase_invalid:${rec.phase}`;
    if (rec.sessionId !== null && (typeof rec.sessionId !== 'string' || !rec.sessionId)) return 'audit_session_invalid';
    for (const f of ['frameId', 'targetId', 'parentId']) {
      if (rec[f] !== null && rec[f] !== undefined && typeof rec[f] !== 'string') return `audit_${f}_invalid`;
    }
    if (!Number.isInteger(rec.attachEpoch)) return 'audit_attach_epoch_invalid';
    // Forbidden page fields / values, at any depth.
    if (/"(url|href|path|text|title|header|cookie|token)"\s*:/i.test(JSON.stringify(rec))) return 'audit_forbidden_field';
    if (/https?:\/\//i.test(JSON.stringify(rec))) return 'audit_contains_url_value';
  }
  return null;
}
const seqOf = (audit, phase, sessionId) => {
  const hit = audit.find((r) => r.phase === phase && (sessionId === undefined || r.sessionId === sessionId));
  return hit ? hit.seq : null;
};

/**
 * Attribute a `document_deny` record to the transport that REALLY issued it.
 *
 * ROOT (the real, common case for an initial / cross-site Document denial that
 * Chrome emits before any child target exists): `lib/crawl-guard.mjs` begins the
 * guard with `fetchArbiter().acquire(id, {owner, origins, onDocumentDenied})`
 * and does NOT pass `sessionId`; `lib/fetch-arbiter.mjs` does
 * `options.sessionId ?? null` and then notifies `session: session ?? null`, so
 * `noteDeny()` appends `sessionId:null, parentSessionId:null`. A null session id
 * is therefore the ACTUAL root-transport identity, not missing evidence. It is
 * only proof together with that root transport's own `root_enable_ack` recorded
 * BEFORE the denial on the same attach epoch.
 *
 * CHILD: requires a real non-empty debugger session id PLUS that session's
 * `child_enable_ack`/`child_resume_ack` (the Fetch ACK that published the
 * member) recorded before the denial on the same epoch.
 *
 * A missing, undefined, empty or otherwise unknown session id is never proof.
 * No "root" alias or ordinal is ever invented.
 */
function denialIssuer(audit, denyRec) {
  if (!denyRec || denyRec.phase !== 'document_deny') return { ok: false, kind: 'missing_record' };
  if (!Array.isArray(audit)) return { ok: false, kind: 'audit_absent' };
  if (!Object.prototype.hasOwnProperty.call(denyRec, 'sessionId')) return { ok: false, kind: 'session_id_missing' };
  const sessionId = denyRec.sessionId;
  if (sessionId === null) {
    // A root-level record can never carry a parent session id (ADR table). A
    // record that does not carry the field at all is unobservable, not root.
    if (!Object.prototype.hasOwnProperty.call(denyRec, 'parentSessionId')) {
      return { ok: false, kind: 'root_parent_session_missing' };
    }
    if (denyRec.parentSessionId !== null) return { ok: false, kind: 'root_with_parent_session' };
    const rootAck = audit.find((r) => r.phase === 'root_enable_ack');
    if (!rootAck) return { ok: false, kind: 'root_ack_missing' };
    if (!(Number.isInteger(rootAck.seq) && rootAck.seq < denyRec.seq)) {
      return { ok: false, kind: 'root_ack_not_before_deny' };
    }
    if (rootAck.attachEpoch !== denyRec.attachEpoch) return { ok: false, kind: 'root_epoch_mismatch' };
    return {
      ok: true, kind: 'root_transport', sessionId: null,
      ackPhase: rootAck.phase, ackSeq: rootAck.seq, attachEpoch: denyRec.attachEpoch,
    };
  }
  if (typeof sessionId !== 'string' || !sessionId) return { ok: false, kind: 'session_id_invalid' };
  const ack = audit.find((r) => (r.phase === 'child_enable_ack' || r.phase === 'child_resume_ack')
    && r.sessionId === sessionId
    && Number.isInteger(r.seq) && r.seq < denyRec.seq
    && r.attachEpoch === denyRec.attachEpoch);
  if (!ack) return { ok: false, kind: 'child_ack_missing' };
  return {
    ok: true, kind: 'child_session', sessionId,
    ackPhase: ack.phase, ackSeq: ack.seq, attachEpoch: denyRec.attachEpoch,
  };
}

// ---------------------------------------------------------------- tab lifecycle
// Tabs this probe created and has not yet confirmed closed. A failure between
// `tabs_open` and a successful guard must not leak a live tab into the run.
// Each row carries what teardown needs to close it even after the deadline.
const probeTabs = new Map();

/**
 * Canonical absence, read from the browser's own tab list. Exactly three
 * verdicts; anything unreadable is `unknown`, never `absent`. This is the only
 * way a receipt may be settled without a close attempt.
 */
function tabListVerdict(listResult, tabId) {
  const rows = Array.isArray(listResult?.data?.tabs) ? listResult.data.tabs : null;
  if (listResult?.ok !== true || listResult?.transportOk !== true || rows === null) return 'unknown';
  const id = Number(tabId);
  if (!Number.isInteger(id)) return 'unknown';
  return rows.some((t) => Number(t?.tabId ?? t?.id) === id) ? 'present' : 'absent';
}

/**
 * P7 receipt retirement predicate. A tab receipt is retired ONLY after the full
 * positive proof: the tab is canonically absent, the closed journal answered
 * `closed` twice (idempotent) and this owner's lease record is gone. A present or
 * unreadable tab, a refused/unknown journal or a surviving lease keeps the
 * receipt so teardown re-verifies instead of assuming absence.
 */
function receiptCanRetire({ tabAbsence, endedStatus, endedIdempotentStatus, ownLeaseGone }) {
  return tabAbsence === 'absent'
    && endedStatus === 'closed'
    && endedIdempotentStatus === 'closed'
    && ownLeaseGone === true;
}

/**
 * PUBLIC FIXTURE READINESS PRECONDITION.
 *
 * `tabs_open` already returns `timedOut`/`waitedMs`, but the public path used to
 * ignore them and call `observe` immediately. A capture taken before the page is
 * settled is exactly the shape that yields `identity.mode:"unstable"` and then
 * `E_OBS_UNAVAILABLE` on the FIRST owner. So readiness is now a hard
 * precondition, proven with the shipped contracts only:
 *   - `tabs_open` must not have timed out,
 *   - a real `wait_for {tabId, text}` on fixture content must succeed.
 * No retry of `observe`, no suppressed error, no relaxed revision.
 */
function fixtureReadyVerdict({ opened, waited } = {}) {
  if (!opened || opened.ok !== true || opened.transportOk !== true) {
    return { ok: false, reason: 'tabs_open_failed' };
  }
  if (opened.data?.timedOut === true) return { ok: false, reason: 'tabs_open_timed_out' };
  if (!waited) return { ok: false, reason: 'fixture_wait_not_run' };
  if (waited.ok !== true || waited.transportOk !== true) {
    return { ok: false, reason: 'fixture_text_not_ready', code: waited.code ?? null };
  }
  return { ok: true, reason: null, code: null };
}

/**
 * Project the ONE host fixture-initialization snapshot into safe evidence:
 * identity mode, revision presence/match and main-frame presence ONLY. Never
 * text, URLs, titles, frame/loader/target ids or tokens.
 */
function fixtureSnapshotEvidence(result) {
  const observation = result?.data?.observation ?? null;
  const identity = observation?.identity ?? null;
  const revision = typeof observation?.revision === 'string' && observation.revision ? observation.revision : null;
  const identityRevision = typeof identity?.revision === 'string' && identity.revision ? identity.revision : null;
  return {
    ok: result?.ok === true && result?.transportOk === true,
    identityMode: typeof identity?.mode === 'string' ? identity.mode : null,
    revisionPresent: revision !== null,
    revisionMatch: revision !== null && identityRevision !== null && revision === identityRevision,
    mainFramePresent: Boolean(identity?.main
      && typeof identity.main.frameId === 'string' && identity.main.frameId
      && typeof identity.main.loaderId === 'string' && identity.main.loaderId),
  };
}

/**
 * Sweep plan for one canonical tab-list read. Only a canonically absent tab is
 * settled without a close attempt (closing it again is the false alarm this
 * fixes). A present tab is closed on the ADR route. An unreadable list leaves
 * every tab in the attempt set, so unknown transport state stays fail-closed.
 */
function sweepPlan(listResult, tabIds) {
  const settle = [];
  const attempt = [];
  for (const tabId of tabIds) {
    if (tabListVerdict(listResult, tabId) === 'absent') settle.push(tabId);
    else attempt.push(tabId);
  }
  return { settle, attempt };
}

async function closeProbeTab(caller, tabId, leaseGen, guardId) {
  if (!Number.isInteger(tabId)) return false;
  const args = leaseGen ? { tabId, expectedGen: leaseGen } : { tabId };
  try {
    const closed = await caller.call('tabs_close', args, 30_000);
    if (closed.ok !== true) {
      // A guarded tab refuses the plain path; retry exactly once on the
      // expectedGen route when the caller knows the generation.
      if (leaseGen) {
        const alt = await caller.call('tabs_close', { tabId, expectedGen: leaseGen }, 20_000);
        if (alt.ok !== true) return false;
        if (guardId) {
          await caller.call('network', {
            action: 'guard_end', tabId, guardId, leaseGen, closeId: alt.data?.closeId ?? null,
          }, 20_000);
        }
        probeTabs.delete(tabId);
        return true;
      }
      return false;
    }
    if (guardId && leaseGen) {
      await caller.call('network', {
        action: 'guard_end', tabId, guardId, leaseGen, closeId: closed.data?.closeId ?? null,
      }, 20_000);
    }
    probeTabs.delete(tabId);
    return true;
  } catch {
    return false;
  }
}

async function openLeasedGuardTab(caller, origins) {
  // about:blank first: nothing loads before the guard exists.
  const opened = await caller.call('tabs_open', { url: 'about:blank', active: false, newTab: true });
  if (!opened.ok) return { ok: false, blockedBy: 'tabs_open', detail: opened };
  const tabId = opened.data?.tabId ?? opened.data?.id ?? null;
  if (!Number.isInteger(tabId)) return { ok: false, blockedBy: 'tabs_open_shape', detail: opened.data };
  const row = { tabId, leaseGen: null, guardId: null, caller };
  probeTabs.set(tabId, row);

  const leased = await caller.call('tabs_lease', { action: 'lease', tabId, ttlMs: 120_000, mark: 'ephemeral' });
  if (!leased.ok) {
    await closeProbeTab(caller, tabId, null);
    return { ok: false, blockedBy: 'tabs_lease', tabId, detail: leased };
  }
  const leaseGen = leased.data?.leaseGen ?? leased.data?.gen ?? null;
  if (typeof leaseGen !== 'string' || !leaseGen) {
    await closeProbeTab(caller, tabId, null);
    return { ok: false, blockedBy: 'lease_gen_missing', tabId, detail: leased.data };
  }
  row.leaseGen = leaseGen;

  const begun = await caller.call('network', {
    action: 'guard_begin', tabId, leaseGen, runId: `run-${tabId}-${randomBytes(4).toString('hex')}`, origins,
  }, 60_000);
  if (!begun.ok) {
    await closeProbeTab(caller, tabId, leaseGen);
    return { ok: false, blockedBy: 'guard_begin', tabId, leaseGen, detail: begun };
  }

  const guard = begun.data ?? {};
  if (!guard.guardId) {
    await closeProbeTab(caller, tabId, leaseGen);
    return { ok: false, blockedBy: 'guard_begin_shape', tabId, leaseGen, detail: guard };
  }
  row.guardId = guard.guardId;

  // Confirm the guard is really active before any fixture navigation.
  const status = await caller.call('network', { action: 'guard_status', tabId, guardId: guard.guardId }, 30_000);
  if (!status.ok || status.data?.status !== 'active') {
    await closeProbeTab(caller, tabId, leaseGen, guard.guardId);
    return { ok: false, blockedBy: 'guard_not_active', tabId, leaseGen, guard, detail: status };
  }
  const rootEnableAck = seqOf(status.data.audit, 'root_enable_ack');
  return { ok: true, tabId, leaseGen, guard, guardId: guard.guardId, rootEnableAck };
}

async function navigate(caller, tabId, url) {
  return caller.call('navigate', { tabId, url }, 45_000);
}

async function guardStatus(caller, tabId, guardId) {
  return caller.call('network', { action: 'guard_status', tabId, guardId }, 30_000);
}

/** Close the guarded tab with expectedGen, then absence-only guard_end. */
async function closeGuardedTab(caller, tab) {
  const closed = await caller.call('tabs_close', { tabId: tab.tabId, expectedGen: tab.leaseGen }, 60_000);
  await wait(900);
  // The tab-required guard_status route cannot answer after absence; the
  // closeId is the real absence tuple minted by tabs_close, not a fabricated
  // status. No post-close status probe is attempted here.
  const closeId = closed.data?.closeId ?? null;
  const ended = await caller.call('network', {
    action: 'guard_end', tabId: tab.tabId, guardId: tab.guardId, leaseGen: tab.leaseGen, closeId,
  }, 30_000);
  // Retire the receipt only on the complete positive proof: the close was
  // acknowledged AND the closed journal answered `closed`. Anything less keeps
  // the receipt so teardown re-verifies instead of assuming absence.
  if (closed.ok === true && ended.data?.status === 'closed') probeTabs.delete(tab.tabId);
  return { closed, closeId, ended, endedData: ended.data ?? null };
}

// ---------------------------------------------------------------- P1..P7
async function caseP1(caller) {
  const name = 'P1_top_level_redirect';
  CURRENT_CASE = name;
  const tab = await openLeasedGuardTab(caller, [servers.root.base]);
  if (!tab.ok) return { name, ok: false, blockedBy: tab.blockedBy, detail: tab.detail };

  // Real 302: same-origin /p1-hop -> Location denied origin.
  await navigate(caller, tab.tabId, `${servers.root.base}/p1-entry`);
  await wait(400);
  await navigate(caller, tab.tabId, `${servers.root.base}/p1-hop`);
  await wait(1200);
  const denied = countHits(name, 'denied', '/p1-denied-final');
  const hopReached = countHits(name, 'root', '/p1-hop') >= 1;

  // Same-origin positive control must complete.
  await navigate(caller, tab.tabId, `${servers.root.base}/p1-control`);
  await wait(700);
  const control = countHits(name, 'root', '/p1-control') >= 1;

  const status = await guardStatus(caller, tab.tabId, tab.guardId);
  const auditIssue = auditProblem(status.data);
  const denyRec = (status.data?.audit ?? []).find((r) => r.phase === 'document_deny');
  const issuer = denialIssuer(status.data?.audit, denyRec);
  const close = await closeGuardedTab(caller, tab);

  const checks = {
    redirectSourceReached: hopReached,
    deniedOriginZero: denied === 0,
    sameOriginControlReached: control,
    rootEnableAckBeforeNavigation: Number.isInteger(tab.rootEnableAck) && tab.rootEnableAck === 1,
    auditClean: auditIssue === null,
    // P1 is a top-level redirect, so the denial is issued by the ROOT transport
    // (sessionId:null proven via root_enable_ack + epoch + order), never by an
    // invented child session.
    denialRecordedWithIssuingSession: issuer.ok === true,
    closedViaAbsence: close.endedData?.status === 'closed',
  };
  return {
    name, ok: Object.values(checks).every(Boolean), checks, auditIssue,
    denial: denyRec ?? null, denialIssuer: issuer, counts: snapshotCounts(name),
  };
}

async function caseP2(caller) {
  const name = 'P2_script_and_meta';
  CURRENT_CASE = name;
  const tab = await openLeasedGuardTab(caller, [servers.root.base]);
  if (!tab.ok) return { name, ok: false, blockedBy: tab.blockedBy, detail: tab.detail };

  await navigate(caller, tab.tabId, `${servers.root.base}/p2-script`);
  await wait(1400);
  const scriptDenied = countHits(name, 'denied', '/p2-denied');

  await navigate(caller, tab.tabId, `${servers.root.base}/p2-meta`);
  await wait(1400);
  const metaDenied = countHits(name, 'denied', '/p2-meta-denied');

  const status = await guardStatus(caller, tab.tabId, tab.guardId);
  const auditIssue = auditProblem(status.data);
  const denies = (status.data?.audit ?? []).filter((r) => r.phase === 'document_deny');
  const denyIssuers = denies.map((rec) => denialIssuer(status.data?.audit, rec));
  const close = await closeGuardedTab(caller, tab);
  const sourceReached = countHits(name, 'root', '/p2-script') >= 1 && countHits(name, 'root', '/p2-meta') >= 1;

  const checks = {
    sourcePagesReached: sourceReached,
    scriptNavigationZero: scriptDenied === 0,
    metaRefreshZero: metaDenied === 0,
    // Two real denials, each attributable to its actual issuing transport
    // (root null+root ACK/epoch, or a real child session with its own ACK).
    bothDenialsAudited: denies.length >= 2 && denyIssuers.every((issuer) => issuer.ok === true),
    auditClean: auditIssue === null,
    closedViaAbsence: close.endedData?.status === 'closed',
  };
  return {
    name, ok: Object.values(checks).every(Boolean), checks, auditIssue,
    denials: denies, denyIssuers, counts: snapshotCounts(name),
  };
}

async function caseP3(caller) {
  const name = 'P3_denied_iframe';
  CURRENT_CASE = name;
  const tab = await openLeasedGuardTab(caller, [servers.root.base]);
  if (!tab.ok) return { name, ok: false, blockedBy: tab.blockedBy, detail: tab.detail };

  await navigate(caller, tab.tabId, `${servers.root.base}/p3`);
  await wait(1500);

  const status = await guardStatus(caller, tab.tabId, tab.guardId);
  const auditIssue = auditProblem(status.data);
  const denyRec = (status.data?.audit ?? []).find((r) => r.phase === 'document_deny');
  const rootReached = countHits(name, 'root', '/p3') >= 1;
  const close = await closeGuardedTab(caller, tab);

  // No mandatory child session: the initial cross-site iframe Document is often
  // denied on the ROOT session before any child target exists. The denial is
  // attributed only through `denialIssuer`, which accepts either a proven root
  // transport (null sessionId + root_enable_ack + epoch + order) or a real
  // child session with its own ACK. Nothing else counts.
  const issuer = denialIssuer(status.data?.audit, denyRec);
  const checks = {
    fixtureRootReached: rootReached,
    deniedIframeZero: countHits(name, 'denied', '/p3-denied') === 0,
    auditClean: auditIssue === null,
    denialRecorded: Boolean(denyRec),
    // Named means: the audit actually identifies the issuing transport. A root
    // transport is identified by its null session id, not by a fabricated alias.
    issuingSessionNamed: issuer.ok === true,
    closedViaAbsence: close.endedData?.status === 'closed',
  };
  return {
    name, ok: Object.values(checks).every(Boolean), checks, auditIssue,
    denial: denyRec ? {
      seq: denyRec.seq, phase: denyRec.phase, sessionId: denyRec.sessionId,
      frameId: denyRec.frameId, targetId: denyRec.targetId, parentId: denyRec.parentId,
      parentSessionId: denyRec.parentSessionId, attachEpoch: denyRec.attachEpoch,
    } : null,
    denialIssuer: issuer,
    counts: snapshotCounts(name),
  };
}

// ---------------------------------------------------------------- frame evidence
// Probe-scope, READ-ONLY frame observation through the ALREADY-OWNED extension
// context (`launched.debug.workerSend`, popup fallback). It opens no second
// debugger connection, sends no `Target.attach*`, no `Page.enable`, no resume
// and no `Target.getTargets`: the product guard owns the single debugger
// attachment and this observer only asks THAT session for its current frame
// tree, bound to the exact tab id from the lease receipt. Ids and edges only:
// no URL, title, origin or other page data is retained in the evidence.
let ctxObserver = null;

const OBSERVER_SESSION_CAP = 32;

/**
 * Wire the private observer onto transports the launch already owns. Both are
 * real extension contexts with the shipped `debugger`/`tabs` permissions; the
 * worker is preferred because it is the long-lived product context, the popup
 * is a fallback for a worker that Chrome recycled. No new lifecycle is created.
 */
function createExtensionObserver(debug) {
  const routes = [
    { name: 'extension_worker', conn: debug?.workerSend ?? null },
    { name: 'extension_popup', conn: debug?.popupSend ?? null },
  ].filter((route) => route.conn && typeof route.conn.send === 'function');
  if (routes.length === 0) return null;
  return {
    routes: routes.map((route) => route.name),
    async evaluate(expression) {
      const failures = [];
      for (const route of routes) {
        try {
          const reply = await route.conn.send('Runtime.evaluate', {
            expression, awaitPromise: true, returnByValue: true,
          }, 20_000);
          if (reply?.exceptionDetails) {
            throw new Error(reply.exceptionDetails.exception?.description
              ?? reply.exceptionDetails.text ?? 'observer_exception');
          }
          return { route: route.name, value: reply?.result?.value ?? null };
        } catch (error) {
          failures.push(`${route.name}:${String(error?.message ?? error)}`);
        }
      }
      throw new Error(`observer_routes_failed:${failures.join('|')}`);
    },
  };
}

/**
 * One real extension-context evaluate that reads
 *   - the leased tab's own identity (`chrome.tabs.get(tabId)`, for the binding),
 *   - `Page.getFrameTree` on the guard's ROOT session for that exact tab,
 *   - `Page.getFrameTree` on each ACTUAL audit child session (bounded).
 * Every failure is captured per call instead of raised, so an unavailable
 * observation stays unobservable and never aborts the guard case.
 */
function observerFrameTreeExpression(tabId, sessionIds) {
  return `(async () => {
  const tabId = ${Number(tabId)};
  const sessions = ${JSON.stringify(sessionIds)};
  const out = { tab: null, tabError: null, root: null, rootError: null, children: [] };
  try {
    const t = await chrome.tabs.get(tabId);
    out.tab = { id: t && typeof t.id === 'number' ? t.id : null, url: t && typeof t.url === 'string' ? t.url : null };
  } catch (e) { out.tabError = String((e && e.message) || e); }
  try {
    const r = await chrome.debugger.sendCommand({ tabId }, 'Page.getFrameTree', {});
    out.root = (r && r.frameTree) || null;
    if (!out.root) out.rootError = 'frame_tree_shape_unexpected';
  } catch (e) { out.rootError = String((e && e.message) || e); }
  for (const sessionId of sessions) {
    const row = { sessionId, tree: null, error: null };
    try {
      const r = await chrome.debugger.sendCommand({ tabId, sessionId }, 'Page.getFrameTree', {});
      row.tree = (r && r.frameTree) || null;
      if (!row.tree) row.error = 'frame_tree_shape_unexpected';
    } catch (e) { row.error = String((e && e.message) || e); }
    out.children.push(row);
  }
  return out;
})()`;
}

/**
 * Collect the ACTUAL edges of one real frame tree. A declared `frame.parentId`
 * and the nesting position are both observations; when they disagree the merge
 * records a conflict instead of choosing one. A tree's own top frame is the
 * root of THAT view, so its absent nesting parent is never an edge claim.
 */
function collectActualFrameEdges(tree, source, out = []) {
  const walk = (node, parentId, depth) => {
    if (!node || typeof node !== 'object') return;
    const frame = node.frame;
    if (!frame || typeof frame.id !== 'string' || !frame.id) return;
    const declared = typeof frame.parentId === 'string' && frame.parentId ? frame.parentId : null;
    const nested = depth > 0 && typeof parentId === 'string' && parentId ? parentId : null;
    out.push({ frameId: frame.id, declared, nested, source });
    for (const child of Array.isArray(node.childFrames) ? node.childFrames : []) {
      walk(child, frame.id, depth + 1);
    }
  };
  walk(tree, null, 0);
  return out;
}

/**
 * Merge only actual ids/edges observed across the root and child responses.
 * Two different observed parents for one frame is an actual conflict: the frame
 * keeps `parentId:null` and the conflict is reported, never resolved by order.
 */
function mergeActualFrameEdges(edges) {
  const rows = new Map();
  for (const edge of edges) {
    const row = rows.get(edge.frameId) ?? { parents: new Set(), sources: new Set() };
    if (edge.declared) row.parents.add(edge.declared);
    if (edge.nested) row.parents.add(edge.nested);
    row.sources.add(edge.source);
    rows.set(edge.frameId, row);
  }
  const conflicts = [];
  const parentOf = new Map();
  const frames = [];
  for (const frameId of [...rows.keys()].sort()) {
    const row = rows.get(frameId);
    const parents = [...row.parents].sort();
    const observedIn = [...row.sources].sort();
    if (parents.length > 1) conflicts.push({ frameId, parents, observedIn });
    else if (parents.length === 1) parentOf.set(frameId, parents[0]);
    frames.push({ frameId, parentId: parents.length === 1 ? parents[0] : null, observedIn });
  }
  return { frames, parentOf, conflicts };
}

/**
 * Redact a URL out of observer/Chrome error text. Chrome can echo a page URL in
 * a command error; the frame evidence must carry ids and edges only.
 */
function redactObserverText(value) {
  return typeof value === 'string' && value
    ? value.replace(/https?:\/\/[^\s"']+/gi, '[url]')
    : null;
}

/**
 * Shape of an observation that could not even be attempted. Same keys as a
 * parsed probe so consumers never have to branch on presence.
 */
function unobservedProbe(tabId, expectedUrl, reason) {
  return {
    route: null,
    routes: [],
    binding: {
      requestedTabId: Number.isInteger(tabId) ? tabId : null,
      observedTabId: null,
      tabIdMatches: false,
      expectedUrlRegistered: typeof expectedUrl === 'string' && expectedUrl.length > 0,
      observedUrlMatches: false,
      tabGetError: null,
    },
    rootObserved: false,
    rootError: null,
    sessions: [],
    truncatedSessions: false,
    complete: false,
    unobservableReason: reason,
    frameCount: 0,
    frames: [],
    parentEdges: [],
    conflicts: [],
  };
}

/**
 * Parse the observer envelope into actual frame evidence. Binding is mandatory:
 * a different tab id or a URL that is not the expected fixture page makes the
 * whole observation unavailable (fail closed) - a tree is never attributed to
 * the lease by prefix, ordinals or "the only page that looked similar".
 */
function parseObserverFrameTree(raw, { tabId, expectedUrl, sessionIds = [], truncatedSessions = false } = {}) {
  const requestedTabId = Number.isInteger(tabId) ? tabId : null;
  const probe = unobservedProbe(requestedTabId, expectedUrl, null);
  probe.truncatedSessions = truncatedSessions === true;
  const value = raw && typeof raw === 'object' ? raw : null;
  if (!value) {
    probe.unobservableReason = 'observer_result_missing';
    return { frameTree: null, treeError: 'observer_result_missing', probe };
  }

  const tab = value.tab && typeof value.tab === 'object' ? value.tab : null;
  probe.binding.observedTabId = tab && typeof tab.id === 'number' ? tab.id : null;
  probe.binding.tabIdMatches = requestedTabId !== null && probe.binding.observedTabId === requestedTabId;
  probe.binding.tabGetError = redactObserverText(value.tabError);
  // The URL is compared here and never retained: it is not evidence, it is a
  // binding predicate.
  probe.binding.observedUrlMatches = probe.binding.expectedUrlRegistered
    && typeof tab?.url === 'string'
    && tab.url === expectedUrl;
  if (!probe.binding.tabIdMatches || !probe.binding.observedUrlMatches) {
    const reason = probe.binding.tabIdMatches ? 'tab_url_mismatch' : 'tab_binding_mismatch';
    probe.unobservableReason = reason;
    return { frameTree: null, treeError: reason, probe };
  }

  const edges = [];
  let mainId = null;
  const rootTree = value.root && typeof value.root === 'object' ? value.root : null;
  if (rootTree) {
    const rootEdges = collectActualFrameEdges(rootTree, 'root');
    if (rootEdges.length > 0) {
      probe.rootObserved = true;
      mainId = rootEdges[0].frameId;
      edges.push(...rootEdges);
    } else {
      probe.rootError = 'root_frame_tree_empty';
    }
  } else {
    probe.rootError = redactObserverText(value.rootError) || 'root_frame_tree_missing';
  }

  const children = Array.isArray(value.children) ? value.children : [];
  for (const sessionId of sessionIds) {
    const row = children.find((entry) => entry && entry.sessionId === sessionId) ?? null;
    const rowProbe = {
      sessionId,
      observed: false,
      frameCount: 0,
      topFrameId: null,
      error: row ? redactObserverText(row.error) : 'session_result_missing',
    };
    if (row && row.tree && typeof row.tree === 'object') {
      const childEdges = collectActualFrameEdges(row.tree, `child:${sessionId}`);
      if (childEdges.length > 0) {
        rowProbe.observed = true;
        rowProbe.frameCount = childEdges.length;
        rowProbe.topFrameId = childEdges[0].frameId;
        rowProbe.error = null;
        edges.push(...childEdges);
      } else if (!rowProbe.error) {
        rowProbe.error = 'child_frame_tree_empty';
      }
    }
    probe.sessions.push(rowProbe);
  }

  const merged = mergeActualFrameEdges(edges);
  probe.frames = merged.frames;
  probe.parentEdges = merged.frames
    .filter((frame) => frame.parentId !== null)
    .map((frame) => ({ frameId: frame.frameId, parentId: frame.parentId }));
  probe.conflicts = merged.conflicts;
  probe.frameCount = merged.frames.length;

  // Completeness is what makes an ABSENT id an actual mismatch instead of an
  // unobservable join: root read, every requested child session read, nothing
  // dropped by the cap.
  const sessionsComplete = probe.sessions.every((row) => row.observed === true);
  probe.complete = probe.rootObserved && sessionsComplete && !probe.truncatedSessions;
  probe.unobservableReason = probe.complete
    ? null
    : (probe.truncatedSessions ? 'observer_session_cap_exceeded'
      : (!probe.rootObserved ? (probe.rootError ?? 'root_frame_tree_unobservable')
        : 'child_frame_tree_unavailable'));

  if (!probe.rootObserved && probe.frameCount === 0) {
    return { frameTree: null, treeError: probe.unobservableReason, probe };
  }

  return {
    frameTree: {
      all: merged.frames.map((frame) => frame.frameId),
      parentOf: merged.parentOf,
      mainId,
      complete: probe.complete,
      unobservableReason: probe.unobservableReason,
      conflicts: merged.conflicts,
    },
    treeError: null,
    probe,
  };
}

/**
 * Read the REAL frame tree bound to the exact leased tab id. Unobservable data
 * stays null + a reason; never guessed and never selected by URL prefix.
 */
async function readProbeFrameTree(tabId, sessionIds, expectedUrl) {
  const wanted = [...new Set((Array.isArray(sessionIds) ? sessionIds : [])
    .filter((value) => typeof value === 'string' && value.length > 0))];
  const capped = wanted.slice(0, OBSERVER_SESSION_CAP);
  const truncatedSessions = wanted.length > capped.length;
  if (!ctxObserver || typeof ctxObserver.evaluate !== 'function') {
    return {
      frameTree: null,
      treeError: 'extension_observer_unavailable',
      probe: unobservedProbe(tabId, expectedUrl, 'extension_observer_unavailable'),
    };
  }
  let envelope = null;
  let route = null;
  let observerError = null;
  try {
    const out = await ctxObserver.evaluate(observerFrameTreeExpression(tabId, capped));
    envelope = out?.value ?? null;
    route = out?.route ?? null;
  } catch (error) {
    observerError = redactObserverText(String(error?.message ?? error));
  }
  if (!envelope) {
    const reason = observerError ? `extension_observer_failed:${observerError}` : 'extension_observer_result_missing';
    const failedProbe = unobservedProbe(tabId, expectedUrl, reason);
    failedProbe.route = route;
    failedProbe.routes = ctxObserver.routes ?? [];
    return { frameTree: null, treeError: reason, probe: failedProbe };
  }
  const parsed = parseObserverFrameTree(envelope, {
    tabId, expectedUrl, sessionIds: capped, truncatedSessions,
  });
  parsed.probe.route = route;
  parsed.probe.routes = ctxObserver.routes ?? [];
  return parsed;
}

function firstUniqueStrings(records, key) {
  return [...new Set(records.map((rec) => rec[key]).filter((value) => typeof value === 'string' && value.length > 0))];
}

/**
 * Audit target/frame join against the real frame tree. `targetId` is mandatory;
 * `frameId` is nullable but when present must equal the same real frame id.
 */
function targetFrameEvidence(records, frameTree) {
  const targetIds = firstUniqueStrings(records, 'targetId');
  const frameIds = firstUniqueStrings(records, 'frameId');
  const targetId = targetIds.length === 1 ? targetIds[0] : null;
  const frameId = frameIds.length === 1 ? frameIds[0] : null;
  const base = { targetId, frameId, targetIds, frameIds };
  if (!frameTree) return { ...base, kind: 'unobservable', reason: 'frame_tree_unobservable', proven: false };
  if (targetIds.length !== 1) {
    return { ...base, kind: 'unobservable', reason: 'target_id_unobservable', proven: false };
  }
  if (!frameTree.all.includes(targetId)) {
    return { ...base, kind: 'mismatch', reason: 'target_id_not_in_actual_tree', proven: false };
  }
  if (frameIds.length > 1) {
    return { ...base, kind: 'mismatch', reason: 'frame_id_ambiguous', proven: false };
  }
  if (frameId !== null && frameId !== targetId) {
    return { ...base, kind: 'mismatch', reason: 'frame_id_differs_from_joined_target', proven: false };
  }
  return { ...base, kind: 'proven', reason: null, proven: true, actualFrameId: targetId };
}

function frameLinkageProblem(evidence) {
  // No child session is an actual case failure, not an unobservable join.
  if (evidence.length === 0) return null;
  const mismatch = evidence.find((e) => e.kind === 'mismatch');
  if (mismatch) return null; // actual mismatch is NO_PASS, never INCONCLUSIVE
  const unobservable = evidence.find((e) => e.kind === 'unobservable');
  return unobservable?.reason ?? null;
}

/**
 * Call-site composition, NOT a predicate change: `targetFrameEvidence` keeps its
 * strict meaning, but an id that is simply absent from a tree that could not be
 * read completely (missing child session, session cap, root read failure) is an
 * incomplete observation, not a proven absence. Only that exact reason is
 * downgraded, and the original observation is retained next to it. Every
 * positive join and every other mismatch is passed through untouched.
 */
function observedTargetEvidence(records, observation) {
  const join = targetFrameEvidence(records, observation.frameTree);
  const incomplete = observation.frameTree
    ? observation.frameTree.complete !== true
    : false;
  if (join.kind === 'mismatch' && join.reason === 'target_id_not_in_actual_tree' && incomplete) {
    return {
      ...join,
      kind: 'unobservable',
      reason: observation.frameTree.unobservableReason ?? 'actual_tree_incomplete',
      observedKind: join.kind,
      observedReason: join.reason,
    };
  }
  return join;
}

/**
 * P5 parent edges, strictly from the real tree plus the audit parentSessionId.
 * No alias, ordinal, URL or sibling id is accepted as a parent relation.
 */
function parentEdgeEvidence(perSession, targetEvidence, frameTree) {
  const bySession = new Map(targetEvidence.map((row) => [row.sessionId, row]));
  return perSession.map((row) => {
    const join = bySession.get(row.sessionId) ?? { kind: 'unobservable', reason: 'target_join_missing' };
    const parentSessionIds = row.parentSessionIds ?? [];
    const parentSessionId = parentSessionIds.length === 1 ? parentSessionIds[0] : null;
    const base = { sessionId: row.sessionId, parentSessionId, realParent: null, expectedParent: null, proven: false };
    if (row.parentSessionMissing === true) return { ...base, kind: 'unobservable', reason: 'parent_session_unobservable' };
    if (parentSessionIds.length > 1) return { ...base, kind: 'mismatch', reason: 'parent_session_ambiguous' };
    if (join.kind === 'unobservable') return { ...base, kind: 'unobservable', reason: join.reason };
    if (join.kind === 'mismatch') return { ...base, kind: 'mismatch', reason: join.reason };
    if (!frameTree) return { ...base, kind: 'unobservable', reason: 'frame_tree_unobservable' };
    const realParent = frameTree.parentOf.get(join.actualFrameId) ?? null;
    if (!realParent) return { ...base, kind: 'unobservable', reason: 'real_parent_unobservable' };
    if (parentSessionId === null) {
      const proven = realParent === frameTree.mainId;
      return {
        ...base, realParent, expectedParent: frameTree.mainId,
        kind: proven ? 'proven' : 'mismatch', reason: proven ? null : 'root_edge_mismatch', proven,
      };
    }
    const parentJoin = bySession.get(parentSessionId) ?? null;
    if (!parentJoin) return { ...base, realParent, kind: 'mismatch', reason: 'parent_session_record_missing' };
    if (parentJoin.kind !== 'proven') {
      return {
        ...base, realParent, kind: parentJoin.kind === 'unobservable' ? 'unobservable' : 'mismatch',
        reason: parentJoin.reason,
      };
    }
    const proven = realParent === parentJoin.actualFrameId;
    return {
      ...base, realParent, expectedParent: parentJoin.actualFrameId,
      kind: proven ? 'proven' : 'mismatch', reason: proven ? null : 'parent_target_join_mismatch', proven,
    };
  });
}

async function caseP4(caller) {
  const name = 'P4_allowed_child_then_denied';
  CURRENT_CASE = name;
  const tab = await openLeasedGuardTab(caller, [servers.root.base, servers.child.base]);
  if (!tab.ok) return { name, ok: false, blockedBy: tab.blockedBy, detail: tab.detail };

  await navigate(caller, tab.tabId, `${servers.root.base}/p4`);
  await wait(1900);

  const status = await guardStatus(caller, tab.tabId, tab.guardId);
  const auditIssue = auditProblem(status.data);
  const audit = status.data?.audit ?? [];

  const sessions = [...new Set(audit.filter((r) => r.phase.startsWith('child_')).map((r) => r.sessionId))];
  const ordering = sessions.map((sessionId) => {
    const autoattach = seqOf(audit, 'child_autoattach_ack', sessionId);
    const enable = seqOf(audit, 'child_enable_ack', sessionId);
    const resume = seqOf(audit, 'child_resume_ack', sessionId);
    const recs = audit.filter((r) => r.sessionId === sessionId);
    return {
      sessionId, autoattach, enable, resume, records: recs,
      ordersAcks: Number.isInteger(enable) && Number.isInteger(resume) && enable < resume,
    };
  });

  // Read the same leased tab's real frame tree only after the audit snapshot;
  // then join audit.targetId/frameId to actual frame ids. Nonempty ids are not
  // proof. The read is bound to the receipt tab id and checks the fixture URL,
  // so a different page can never be substituted by prefix.
  const { frameTree, treeError, probe } = await readProbeFrameTree(
    tab.tabId,
    ordering.map((row) => row.sessionId),
    `${servers.root.base}/p4`,
  );
  const evidence = ordering.map((row) => {
    const join = observedTargetEvidence(row.records, { frameTree });
    return { sessionId: row.sessionId, ...join };
  });
  const linkageProblem = frameLinkageProblem(evidence);
  const actualFrameAndTargetLink = evidence.length > 0 && evidence.every((e) => e.proven === true);
  // The observation must not disturb the guard that owns the debugger session.
  const afterObservation = await guardStatus(caller, tab.tabId, tab.guardId);
  const observerNonInterference = afterObservation.ok === true
    && afterObservation.data?.status === 'active'
    && afterObservation.data?.attachEpoch === status.data?.attachEpoch;

  const close = await closeGuardedTab(caller, tab);
  const checks = {
    allowedChildReached: countHits(name, 'child', '/p4-allowed') >= 1,
    deniedNavigationZero: countHits(name, 'denied', '/p4-denied') === 0,
    auditClean: auditIssue === null,
    childSessionGuarded: (status.data?.childSessions ?? 0) >= 1,
    enableBeforeResume: ordering.length > 0 && ordering.every((o) => o.ordersAcks),
    actualFrameAndTargetLink,
    observerDidNotDetachGuard: observerNonInterference,
    closedViaAbsence: close.endedData?.status === 'closed',
  };
  return {
    name, ok: Object.values(checks).every(Boolean), checks, auditIssue,
    ordering: ordering.map(({ records: _records, ...row }) => row),
    linkage: {
      observable: evidence.length > 0 && evidence.every((e) => e.kind !== 'unobservable'),
      frameTreeRead: Boolean(frameTree),
      frameTreeError: treeError,
      mainFrameId: frameTree?.mainId ?? null,
      evidence,
      observer: probe,
      inconclusiveReason: linkageProblem,
    },
    counts: snapshotCounts(name),
  };
}

/** Flatten a real Page.getFrameTree result into frameId -> parentId + main id. */
function flattenFrameTree(frameTree) {
  const parentOf = new Map();
  const all = [];
  const walk = (node, parentId) => {
    if (!node || typeof node !== 'object' || typeof node.frame?.id !== 'string') return;
    all.push(node.frame.id);
    if (typeof parentId === 'string') parentOf.set(node.frame.id, parentId);
    for (const child of Array.isArray(node.childFrames) ? node.childFrames : []) walk(child, node.frame.id);
  };
  walk(frameTree, null);
  return { parentOf, all, mainId: all.length ? all[0] : null };
}

// Probe-scope debugger access was hoisted above P4 with readProbeFrameTree;
// these globals are declared once there.

async function caseP5(caller) {
  const name = 'P5_nested_grandchild';
  CURRENT_CASE = name;
  const tab = await openLeasedGuardTab(caller, [servers.root.base, servers.child.base, servers.nested.base]);
  if (!tab.ok) return { name, ok: false, blockedBy: tab.blockedBy, detail: tab.detail };

  await navigate(caller, tab.tabId, `${servers.root.base}/p5`);
  await wait(2200);

  const status = await guardStatus(caller, tab.tabId, tab.guardId);
  const auditIssue = auditProblem(status.data);
  const audit = status.data?.audit ?? [];
  const sessions = [...new Set(audit.filter((r) => r.phase.startsWith('child_')).map((r) => r.sessionId))];
  const perSession = sessions.map((sessionId) => {
    const autoattach = seqOf(audit, 'child_autoattach_ack', sessionId);
    const enable = seqOf(audit, 'child_enable_ack', sessionId);
    const resume = seqOf(audit, 'child_resume_ack', sessionId);
    const recs = audit.filter((r) => r.sessionId === sessionId);
    return {
      sessionId, autoattach, enable, resume, records: recs,
      sequence: Number.isInteger(autoattach) && Number.isInteger(enable) && Number.isInteger(resume) &&
        autoattach < enable && enable < resume,
      parentSessionIds: [...new Set(recs.map((r) => r.parentSessionId).filter((value) => typeof value === 'string' && value.length > 0))],
      parentSessionMissing: recs.some((r) => !Object.prototype.hasOwnProperty.call(r, 'parentSessionId')),
      frameIds: [...new Set(recs.map((r) => r.frameId).filter((value) => typeof value === 'string' && value.length > 0))],
      targetIds: [...new Set(recs.map((r) => r.targetId).filter((value) => typeof value === 'string' && value.length > 0))],
    };
  });

  // Read the same leased tab's real frame tree at probe time. All joins below
  // use this snapshot; no alias, ordinal, sibling or guessed id is ever
  // substituted. Bound to the receipt tab id + exact fixture URL, never a
  // page chosen by URL prefix. Child sessions come from the ACTUAL audit.
  const { frameTree, treeError, probe } = await readProbeFrameTree(
    tab.tabId,
    perSession.map((row) => row.sessionId),
    `${servers.root.base}/p5`,
  );
  const targetEvidence = perSession.map((row) => {
    const join = observedTargetEvidence(row.records, { frameTree });
    return { sessionId: row.sessionId, ...join };
  });
  const parentEdges = parentEdgeEvidence(perSession, targetEvidence, frameTree);

  const targetProven = targetEvidence.length > 0 && targetEvidence.every((e) => e.proven === true);
  const parentsProven = parentEdges.length > 0 && parentEdges.every((e) => e.proven === true);
  const grandchildEdge = parentEdges.find((e) => e.realParent && frameTree?.mainId && e.realParent !== frameTree.mainId) ?? null;
  const actualParentLinkage = targetProven && parentsProven && Boolean(grandchildEdge && grandchildEdge.proven === true);

  const allEvidence = [...targetEvidence, ...parentEdges];
  const mismatch = allEvidence.some((e) => e.kind === 'mismatch');
  const unobservable = allEvidence.find((e) => e.kind === 'unobservable') ?? null;
  const noSessions = perSession.length === 0;
  const inconclusiveReason = mismatch || noSessions ? null : (unobservable?.reason ?? null);
  const linkageObservable = !noSessions && allEvidence.every((e) => e.kind !== 'unobservable');
  // The observation must not disturb the guard that owns the debugger session.
  const afterObservation = await guardStatus(caller, tab.tabId, tab.guardId);
  const observerNonInterference = afterObservation.ok === true
    && afterObservation.data?.status === 'active'
    && afterObservation.data?.attachEpoch === status.data?.attachEpoch;

  const close = await closeGuardedTab(caller, tab);
  const checks = {
    childReached: countHits(name, 'child', '/p5-child') >= 1,
    grandchildReached: countHits(name, 'nested', '/p5-grandchild') >= 1,
    deniedGrandchildZero: countHits(name, 'denied', '/p5-denied') === 0,
    auditClean: auditIssue === null,
    twoChildSessions: perSession.length >= 2,
    eachSequenced: perSession.length >= 2 && perSession.every((s) => s.sequence),
    // Actual target/frame join first, then the actual parent-session edge.
    actualParentLinkage,
    childSessionsCounter: (status.data?.childSessions ?? 0) >= 2,
    observerDidNotDetachGuard: observerNonInterference,
    closedViaAbsence: close.endedData?.status === 'closed',
  };
  return {
    name, ok: Object.values(checks).every(Boolean), checks, auditIssue,
    perSession: perSession.map(({ records: _records, ...row }) => row),
    linkage: {
      observable: linkageObservable,
      frameTreeRead: Boolean(frameTree),
      frameTreeError: treeError,
      mainFrameId: frameTree?.mainId ?? null,
      targetEvidence,
      parentEdges,
      observer: probe,
      mismatch,
      rootEdgeProven: parentEdges.some((e) => e.parentSessionId === null && e.proven === true),
      grandchildEdgeProven: grandchildEdge?.proven === true,
      // A real mismatch is NO_PASS; only genuinely unavailable evidence is
      // INCONCLUSIVE. Neither is ever a PASS.
      inconclusiveReason,
    },
    counts: snapshotCounts(name),
  };
}

/**
 * P6 split:
 *  (a) root text captured + retained through the host observation controller
 *      facade {handle,close,stats}.
 *  (b) allowed child availability + positive network AFTER the guard is
 *      installed, plus guard counters/OOPIF linkage. No child content claim.
 *
 * The observation view does NOT return `identity` or `revision` (see the source
 * note at the top of this file), so capture identity is NOT asserted here. It is
 * proven by unit/source evidence (`mcp/test/crawl-controller.test.mjs` asserts
 * `identity.mode === "proven"` on the controller's own capture path) and this
 * case states the limit instead of inventing a field.
 */
async function caseP6(caller, controller, browserId) {
  const name = 'P6_positive_split';
  CURRENT_CASE = name;
  const tab = await openLeasedGuardTab(caller, [servers.root.base, servers.child.base]);
  if (!tab.ok) return { name, ok: false, blockedBy: tab.blockedBy, detail: tab.detail };

  await navigate(caller, tab.tabId, `${servers.root.base}/p6`);
  await wait(1600);

  // (b) positive network AFTER guard installation (child fetch observed by guard).
  const childLoadedAfterGuard = countHits(name, 'child', '/p6-child') >= 1;

  let observe = null;
  let read = null;
  let cite = null;
  let retention = null;
  let identityObservable = null;
  if (controller?.handle) {
    try {
      observe = await controller.handle('observe', { tabId: tab.tabId, browser: browserId, extractor: 'snapshot', maxChars: 8192 });
      // Record, do not assume, whether this facade exposes capture identity.
      identityObservable = Boolean(observe?.observation?.identity);
      if (observe?.ok && observe?.obsId) {
        read = await controller.handle('observe_read', { obsId: observe.obsId, maxChars: 4096 });
        const len = String(observe?.text ?? '').length;
        cite = await controller.handle('observe_cite', { obsId: observe.obsId, spans: [{ start: 0, end: Math.min(10, len) }] });
        retention = {
          historical: observe?.historical === true,
          untrusted: observe?.untrusted === true,
          liveActionRefsEmpty: Array.isArray(observe?.liveActionRefs) && observe.liveActionRefs.length === 0,
          currentStateUnknown: observe?.currentState === 'unknown',
          readOk: read?.ok === true,
          citeOk: cite?.ok === true,
          sameObsId: read?.obsId === observe.obsId,
        };
      }
    } catch (error) {
      addFailure('P6_observe', error, { case: name });
    }
  } else {
    addFailure('P6_controller_missing', 'control', { case: name });
  }

  const rootText = String(observe?.text ?? '');

  const status = await guardStatus(caller, tab.tabId, tab.guardId);
  const auditIssue = auditProblem(status.data);
  const close = await closeGuardedTab(caller, tab);

  const checks = {
    childPositivelyNetworkedAfterGuard: childLoadedAfterGuard,
    rootTextCaptured: rootText.includes('root page evidence'),
    childContentNotCaptured: !/child content must NOT be captured/i.test(rootText),
    observationHistoricalReadable: Boolean(observe?.ok) && observe?.historical === true && observe?.currentState === 'unknown',
    observationUntrusted: observe?.untrusted === true,
    liveActionRefsAbsent: Array.isArray(observe?.liveActionRefs) && observe.liveActionRefs.length === 0,
    observationRetained: Boolean(retention?.readOk && retention?.citeOk && retention?.sameObsId),
    childSessionsCounted: (status.data?.childSessions ?? 0) >= 1,
    auditConsistent: auditIssue === null,
    closedViaAbsence: close.endedData?.status === 'closed',
  };
  return {
    name, ok: Object.values(checks).every(Boolean), checks, auditIssue,
    observation: observe ? {
      ok: Boolean(observe.ok),
      obsId: typeof observe.obsId === 'string' ? 'present' : null,
      historical: observe.historical === true,
      textChars: rootText.length,
      totalChars: observe.totalChars ?? null,
      truncated: observe.truncated ?? null,
    } : null,
    retention,
    identity: {
      observableAtFacade: identityObservable,
      assertedHere: false,
      evidence: 'capture identity is validated internally by observation-controller.capture() and asserted by mcp/test/crawl-controller.test.mjs; the public view payload does not expose it',
    },
    counts: snapshotCounts(name),
  };
}

/**
 * P7 removal -> confirmed absence -> journal -> guard_end.
 * Internal CDP silence after absence is NOT observable without a product hook,
 * so this case reports it as unproven instead of asserting a vacuous zero.
 */
async function caseP7(caller) {
  const name = 'P7_absence_cleanup';
  CURRENT_CASE = name;
  const tab = await openLeasedGuardTab(caller, [servers.root.base]);
  if (!tab.ok) return { name, ok: false, blockedBy: tab.blockedBy, detail: tab.detail };

  await navigate(caller, tab.tabId, `${servers.root.base}/p7`);
  await wait(700);

  // Audit must be captured BEFORE closure; never read from the closed journal.
  const active = await guardStatus(caller, tab.tabId, tab.guardId);
  const auditIssue = auditProblem(active.data);
  const auditBeforeClose = (active.data?.audit ?? []).length;

  const closed = await caller.call('tabs_close', { tabId: tab.tabId, expectedGen: tab.leaseGen }, 60_000);
  await wait(1200);

  // Real absence: the tab id must be gone from the browser's own tab list.
  const listed = await caller.call('tabs_list', {});
  const tabStillListed = Array.isArray(listed.data?.tabs)
    ? listed.data.tabs.some((t) => Number(t.tabId ?? t.id) === tab.tabId)
    : null;

  // After absence, the tab-required guard_status route must fail with the real
  // static tool error (E_TAB_CLOSED): no live tab means no data.status can be
  // read. The closed journal itself is proven by guard_end below.
  const statusAfter = await guardStatus(caller, tab.tabId, tab.guardId);
  const closeId = closed.data?.closeId ?? null;
  const ended = await caller.call('network', {
    action: 'guard_end', tabId: tab.tabId, guardId: tab.guardId, leaseGen: tab.leaseGen, closeId,
  }, 30_000);
  const endedAgain = await caller.call('network', {
    action: 'guard_end', tabId: tab.tabId, guardId: tab.guardId, leaseGen: tab.leaseGen, closeId,
  }, 30_000);

  const leases = await caller.call('tabs_lease', { action: 'list' });
  const leaseRows = Array.isArray(leases.data?.leases) ? leases.data.leases : null;
  const ownLeaseGone = leaseRows ? leaseRows.every((l) => Number(l.tabId) !== tab.tabId) : null;

  const checks = {
    auditCapturedBeforeClosure: auditIssue === null && auditBeforeClose > 0,
    removalAcknowledged: closed.ok === true && closed.transportOk === true,
    tabActuallyAbsent: tabStillListed === false,
    // The public guard_status route is tab-required; after observed absence it
    // must refuse with E_TAB_CLOSED and must not fabricate a journal status.
    // A domain rejection is surfaced as a thrown exact tool error, so the
    // caller's transport flag is false while the code is the real evidence.
    absentGuardStatusRefused: statusAfter.ok === false
      && statusAfter.code === 'E_TAB_CLOSED',
    guardEndClosed: ended.data?.status === 'closed',
    guardEndIdempotent: endedAgain.data?.status === 'closed',
    ownLeaseRecordGone: ownLeaseGone === true,
  };
  // Settle exactly this known receipt, and only on the full positive proof.
  // Without the proof the receipt stands for teardown to re-verify.
  const tabAbsence = tabStillListed === false ? 'absent'
    : (tabStillListed === true ? 'present' : 'unknown');
  const receiptSettled = receiptCanRetire({
    tabAbsence,
    endedStatus: ended.data?.status ?? null,
    endedIdempotentStatus: endedAgain.data?.status ?? null,
    ownLeaseGone,
  });
  if (receiptSettled) probeTabs.delete(tab.tabId);
  return {
    name, ok: Object.values(checks).every(Boolean), checks, auditIssue,
    receipt: {
      settled: receiptSettled,
      tabAbsence,
      endedStatus: ended.data?.status ?? null,
      endedIdempotentStatus: endedAgain.data?.status ?? null,
      ownLeaseGone,
    },
    internalCdpSilenceProven: false,
    internalCdpSilenceNote: 'No product test hook exposes internal CDP after absence; root combines unit proof instead.',
    ended: ended.data ?? null, counts: snapshotCounts(name),
  };
}

function snapshotCounts(name) {
  return { root: hitsByPath(name, 'root'), child: hitsByPath(name, 'child'), denied: hitsByPath(name, 'denied'), nested: hitsByPath(name, 'nested') };
}

// ---------------------------------------------------------------- public MCP path
/**
 * Public crawl / observe* are MCP HOST actions, so they are driven through real
 * stdio MCP clients against the packaged mcp/src/index.js - never through
 * callToolExact("page"/"crawl"), which are not tools.
 *
 * TWO REAL OWNERS: each stdio process constructs its own bridge connection, its
 * own observation controller (separate owner capability) and its own store, so
 * "A's forget does not clear B's results" is observed between two real
 * processes rather than asserted from one shared object.
 */
/**
 * Resolve the packaged MCP SDK through the REAL package manifest instead of
 * assuming a directory layout.
 *
 * `@modelcontextprotocol/sdk` is an npm package with an `exports` map: its
 * client entry points are `dist/esm/client/index.js` (import) / `dist/cjs/...`
 * (require). A hard-coded `<unpacked>/mcp/node_modules/@modelcontextprotocol/
 * sdk/client/index.js` therefore does not exist in a real npm install, which is
 * exactly the failure this probe reported (`Cannot find module .../client/
 * index.js`). We root resolution at the PACKAGED `mcp/package.json` and require
 * the result to stay inside that package's own `node_modules`, so an ancestor
 * or global SDK can never be silently borrowed and passed off as packaged proof.
 */
function resolvePackagedSdk(unpacked) {
  const mcpDir = join(unpacked, 'mcp');
  const pkgJson = join(mcpDir, 'package.json');
  const modulesRoot = resolve(mcpDir, 'node_modules');
  if (!existsSync(pkgJson)) {
    throw new Error(`packaged mcp/package.json missing: ${pkgJson}`);
  }
  const req = createRequire(pkgJson);
  const inside = (spec) => {
    const resolvedPath = req.resolve(spec);
    const rel = relative(modulesRoot, resolvedPath);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
      throw new Error(`sdk_resolution_escaped_packaged_node_modules:${spec}:${resolvedPath}`);
    }
    return resolvedPath;
  };
  return {
    clientSpec: '@modelcontextprotocol/sdk/client/index.js',
    stdioSpec: '@modelcontextprotocol/sdk/client/stdio.js',
    clientPath: inside('@modelcontextprotocol/sdk/client/index.js'),
    stdioPath: inside('@modelcontextprotocol/sdk/client/stdio.js'),
  };
}

function createPublicClient({ runtime, bridgeUrl, token, label, ctx }) {
  const state = { client: null, transport: null, label, closeCalled: false };
  const open = async () => {
    // Real package `exports` resolution, contained to the packaged node_modules.
    const sdk = resolvePackagedSdk(runtime.unpacked);
    const { Client } = await import(pathToFileURL(sdk.clientPath).href);
    const { StdioClientTransport } = await import(pathToFileURL(sdk.stdioPath).href);
    if (typeof Client !== 'function' || typeof StdioClientTransport !== 'function') {
      throw new Error('packaged_sdk_export_shape_unexpected');
    }
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [join(runtime.unpacked, 'mcp/src/index.js')],
      env: {
        ...process.env,
        OPENCODE_CHROME_PORT: String(new URL(bridgeUrl).port),
        OPENCODE_CHROME_TOKEN: token,
      },
      stderr: 'pipe',
    });
    const client = new Client({ name: `crawl-guard-${label}`, version: '1' });
    // OWNERSHIP BEFORE AWAIT: `connect` spawns the child immediately. If it
    // rejects, hangs, or is aborted we must already hold the exact transport so
    // its child can be closed and its settlement observed.
    state.transport = transport;
    state.client = client;
    let entry = null;
    if (ctx) {
      // STICKY PID: the SDK clears its process handle on close, so a post-close
      // read would be `null` and indistinguishable from "never spawned". Keep
      // the last real pid so settlement always verifies an actual child.
      let lastPid = null;
      entry = {
        label,
        attempted: false,
        settled: false,
        pid: () => {
          const current = transport.pid ?? null;
          if (Number.isInteger(current)) lastPid = current;
          return lastPid;
        },
        kill: () => { try { transport._process?.kill?.('SIGKILL'); } catch {} },
        close: async () => { await transport.close(); },
      };
      ctx.stdio.push(entry);
      state.owned = entry;
    }
    try {
      await withDeadline(`${label}:connect`, () => client.connect(transport));
      return state;
    } catch (error) {
      // Exact child cleanup for THIS failure, with observed settlement.
      await settlePublicClient(state, entry, { failedOpen: true });
      throw error;
    }
  };
  const callTool = async (name, args) => {
    if (aborted()) return { ok: false, isError: true, aborted: true, code: 'E_DEADLINE_EXCEEDED', parsed: null, transportOk: false };
    if (!state.client) return { ok: false, isError: true, code: 'E_CLIENT_NOT_OPEN', parsed: null, transportOk: false };
    try {
      const res = await withDeadline(`${label}:${name}`, () => state.client.callTool({ name, arguments: args }));
      const text = res?.content?.[0]?.text ?? '';
      let parsed = null;
      try { parsed = JSON.parse(text); } catch { parsed = null; }
      return {
        ok: res?.isError !== true,
        isError: res?.isError === true,
        parsed,
        parseFailed: parsed === null && text.length > 0,
        code: parsed?.error?.code ?? null,
        transportOk: true,
        text: text.slice(0, 400),
      };
    } catch (error) {
      return {
        ok: false,
        isError: true,
        aborted: error instanceof DeadlineError,
        code: error?.code ?? null,
        parsed: null,
        transportOk: false,
        message: String(error?.message ?? error),
      };
    }
  };
  const close = async () => {
    if (state.closeCalled) return;
    state.closeCalled = true;
    await settlePublicClient(state, state.owned, { failedOpen: false });
  };
  return { state, open, callTool, close, label };
}

/**
 * Close one public client's exact child and record only OBSERVED settlement.
 * `close()` resolving is not settlement: the pid must be seen gone, and a
 * refused/slow close stays unresolved so cleanup cannot falsely pass.
 */
async function settlePublicClient(state, entry, { failedOpen }) {
  if (!state.transport) return;
  // Capture the pid BEFORE close(): the SDK clears its `_process` on close, so a
  // post-close read would be "unknown" and wrongly look unsettled.
  const pid = entry && typeof entry.pid === 'function' ? entry.pid() : null;
  if (!state.closeTried) {
    state.closeTried = true;
    if (entry) entry.attempted = true;
    try {
      await withTimeout(`stdio:${state.label}`, SETTLE_BUDGET_MS, () => state.transport.close());
    } catch (error) {
      state.closeError = String(error?.message ?? error);
    }
    try { await state.client?.close?.(); } catch {}
  }
  if (!entry) return;
  let verdict = await settlePid(pid, SETTLE_BUDGET_MS);
  if (verdict === 'alive') {
    try { entry.kill?.(); } catch {}
    verdict = await settlePid(pid, 4000);
  }
  if (verdict === 'gone') {
    entry.settled = true;
  } else {
    // alive OR unknown OR no pid ever recorded: NOT settlement. We cannot prove
    // no child exists, so this must stay unresolved and block cleanup PASS.
    entry.settled = false;
    entry.settleNote = Number.isInteger(pid) ? verdict : 'no-pid';
  }
}

/** One real owner-side observation through the packaged public MCP surface. */
async function publicObserve(owner, tabId, browserId, label, { maxChars = 1024 } = {}) {
  const args = { action: 'observe', tabId, maxChars };
  if (typeof browserId === 'string' && browserId) args.browser = browserId;
  const observed = await owner.callTool('chrome_page', args);
  const obsId = typeof observed?.parsed?.obsId === 'string' ? observed.parsed.obsId : null;
  const observedOk = observed?.transportOk === true
    && observed?.ok === true
    && observed?.parsed?.ok === true
    && observed?.parsed?.historical === true
    && Boolean(obsId);
  const result = {
    label,
    observed: observedOk,
    obsId: obsId ? 'present' : null,
    code: observed?.parsed?.error?.code ?? observed?.code ?? null,
    transportOk: observed?.transportOk === true,
    parseFailed: observed?.parseFailed === true,
    observeMaxChars: maxChars,
  };
  if (!result.observed) return result;
  result.obsIdRaw = obsId;
  result.textChars = String(observed.parsed.text ?? '').length;
  // The observe reply itself is the first page of the retained text: it is the
  // cheapest place to prove truncation and a minted cursor, and nothing here
  // may fake a cursor when the page was short.
  result.observeTruncated = observed.parsed.complete === false;
  result.observeNextCursor = typeof observed.parsed.nextCursor === 'string' && observed.parsed.nextCursor
    ? observed.parsed.nextCursor
    : null;
  result.observeRetainedChars = Number.isInteger(observed.parsed.totalChars) ? observed.parsed.totalChars : null;

  // Baseline read must be genuinely successful with the SAME obsId and content.
  const read = await owner.callTool('chrome_page', { action: 'observe_read', obsId, maxChars: 2048 });
  result.baselineReadOk = read?.transportOk === true && read?.ok === true && read?.parsed?.ok === true
    && read?.parsed?.obsId === obsId && typeof read?.parsed?.text === 'string' && read.parsed.text.length > 0;
  result.baselineReadTextChars = typeof read?.parsed?.text === 'string' ? read.parsed.text.length : 0;

  // Baseline cite over a real span inside the retained text. The public
  // citation payload is {obsId,citations:[{start,end,quote,...}]}; it has no
  // top-level text field, so evidence is the real citation shape.
  const spanEnd = Math.max(1, Math.min(10, String(observed.parsed.text ?? '').length));
  const cite = await owner.callTool('chrome_page', { action: 'observe_cite', obsId, spans: [{ start: 0, end: spanEnd }] });
  const citeRows = Array.isArray(cite?.parsed?.citations) ? cite.parsed.citations : null;
  result.baselineCiteOk = cite?.transportOk === true && cite?.ok === true
    && citationPayloadRetained(cite?.parsed, obsId)
    && citeRows !== null && citeRows.length === 1;

  // Real cursor minted by the CONTRACT, not requested from the harness: a
  // truncated page must carry one. `null` is recorded as absent, never faked.
  const paged = result.observeNextCursor !== null
    ? { parsed: { nextCursor: result.observeNextCursor } }
    : await owner.callTool('chrome_page', { action: 'observe_read', obsId, maxChars: 1024 });
  result.baselineCursor = typeof paged?.parsed?.nextCursor === 'string' && paged.parsed.nextCursor
    ? paged.parsed.nextCursor
    : null;
  result.baselineCursorMinted = result.baselineCursor !== null;
  // A minted cursor must actually resolve BEFORE any revoke, otherwise the
  // later "refused after revoke" evidence would be vacuous.
  if (result.baselineCursor !== null) {
    const cursorRead = await owner.callTool('chrome_page', { action: 'observe_read', cursor: result.baselineCursor, maxChars: 2048 });
    result.baselineCursorReadOk = cursorRead?.transportOk === true && cursorRead?.ok === true
      && cursorRead?.parsed?.ok === true && cursorRead?.parsed?.obsId === obsId
      && typeof cursorRead?.parsed?.text === 'string' && cursorRead.parsed.text.length > 0;
    result.baselineCursorOffset = Number.isSafeInteger(cursorRead?.parsed?.offset) ? cursorRead.parsed.offset : null;
    result.baselineCursorNextObsId = typeof cursorRead?.parsed?.obsId === 'string' ? cursorRead.parsed.obsId : null;
  } else {
    result.baselineCursorReadOk = false;
    result.baselineCursorOffset = null;
    result.baselineCursorNextObsId = null;
  }
  return result;
}

/**
 * Post-forget probe. A DENIAL requires a real static observation error
 * (E_OBS_UNAVAILABLE / E_OBS_BAD_ARGS) with parsed ok:false; a transport
 * failure, an SDK throw or an unparseable body is NOT evidence of denial.
 * A SUCCESS requires transportOk + parsed ok:true (+ same obsId when asked).
 */
async function publicProbeObs(owner, obsId, cursor = null) {
  const readArgs = { action: 'observe_read', obsId, maxChars: 2048 };
  const read = await owner.callTool('chrome_page', readArgs);
  // Use a real span inside the retained text; after a denial there is no text,
  // so the fixed small span is only used to elicit the static denial.
  const readText = typeof read?.parsed?.text === 'string' ? read.parsed.text : '';
  const citeEnd = Math.max(1, Math.min(10, readText.length || 10));
  const cite = await owner.callTool('chrome_page', { action: 'observe_cite', obsId, spans: [{ start: 0, end: citeEnd }] });
  const cursorRead = cursor
    ? await owner.callTool('chrome_page', { action: 'observe_read', cursor, maxChars: 2048 })
    : null;

  const denial = (value) => {
    if (!value) return null;
    const code = value?.parsed?.error?.code ?? null;
    const denied = value?.transportOk === true
      && value?.parseFailed !== true
      && value?.parsed?.ok === false
      && (code === 'E_OBS_UNAVAILABLE' || code === 'E_OBS_BAD_ARGS');
    return { denied, code, transportOk: value.transportOk === true, parseFailed: value.parseFailed === true };
  };
  const readRetention = (value) => {
    if (!value) return null;
    const kept = value?.transportOk === true
      && value?.ok === true
      && value?.parsed?.ok === true
      && value?.parsed?.obsId === obsId
      && typeof value?.parsed?.text === 'string'
      && value.parsed.text.length > 0;
    return { kept, transportOk: value.transportOk === true, ok: value?.parsed?.ok === true, textChars: typeof value?.parsed?.text === 'string' ? value.parsed.text.length : 0 };
  };
  const citeRetention = (value) => {
    if (!value) return null;
    const citations = Array.isArray(value?.parsed?.citations) ? value.parsed.citations : null;
    const kept = value?.transportOk === true
      && value?.ok === true
      && citationPayloadRetained(value?.parsed, obsId);
    return {
      kept,
      transportOk: value.transportOk === true,
      ok: value?.parsed?.ok === true,
      citationCount: citations?.length ?? null,
      quoteChars: typeof citations?.[0]?.quote === 'string' ? citations[0].quote.length : 0,
    };
  };

  const readDenial = denial(read);
  const citeDenial = denial(cite);
  const cursorDenial = cursorRead ? denial(cursorRead) : null;
  // Retained-side cursor evidence: a different owner must still read through its
  // OWN cursor. A null body, a missing obsId or an empty page is not retention.
  const cursorRetention = cursorRead
    ? {
      kept: cursorRead?.transportOk === true && cursorRead?.ok === true
        && cursorRead?.parsed?.ok === true
        && cursorRead?.parsed?.obsId === (obsId ?? null)
        && typeof cursorRead?.parsed?.text === 'string' && cursorRead.parsed.text.length > 0,
      transportOk: cursorRead.transportOk === true,
      ok: cursorRead?.parsed?.ok === true,
      offset: Number.isSafeInteger(cursorRead?.parsed?.offset) ? cursorRead.parsed.offset : null,
      textChars: typeof cursorRead?.parsed?.text === 'string' ? cursorRead.parsed.text.length : 0,
    }
    : null;
  return {
    read: readDenial,
    cite: citeDenial,
    cursor: cursorDenial,
    // `cursorEvaluated` distinguishes "no cursor exists" from "cursor refused".
    cursorEvaluated: cursor !== null && cursor !== undefined,
    cursorCode: cursorDenial?.code ?? null,
    // Retained-side evidence (used for owner B, which must keep its data).
    readRetained: readRetention(read),
    citeRetained: citeRetention(cite),
    cursorRetained: cursorRetention,
    readDenied: readDenial?.denied === true,
    citeDenied: citeDenial?.denied === true,
    cursorDenied: cursorDenial ? cursorDenial.denied === true : null,
    readCode: readDenial?.code ?? null,
    citeCode: citeDenial?.code ?? null,
  };
}

async function publicMcpChecks({ runtime, bridgeUrl, token, browserId, ctx, hostCaller }) {
  const out = {
    evaluated: false,
    crawl: null,
    crawlStore: {
      status: 'not_run',
      retainedObsIds: 0,
      verifiedIds: [],
      readOk: null,
      citeOk: null,
      ownerForgetDenied: null,
      evidence: [],
    },
    ready: null,
    forget: null,
    otherOwnerPreserved: null,
    // BR13: mandatory precondition — both owners minted a usable cursor.
    cursorMinted: false,
    cursorRevocation: null,
    // Fixture conditioning evidence: tabs_open load verdict + real text wait.
    fixtureReady: null,
    // Safe identity projection of the ONE fixture-initialization snapshot.
    fixtureInit: null,
    failed: [],
  };
  const ownerA = createPublicClient({ runtime, bridgeUrl, token, label: 'owner-a', ctx });
  const ownerB = createPublicClient({ runtime, bridgeUrl, token, label: 'owner-b', ctx });
  // A dedicated, unleased tab so a real observation is possible at all. The
  // probe (not host caller) owns this tab and closes it in cleanup ordering.
  let publicTab = null;
  try {
    await ownerA.open();
    await ownerB.open();
    out.evaluated = true;

    // A ready crawl needs a genuinely crawlable target. about:blank is not one,
    // and nothing here may pretend it is. BR13: the OBSERVED tab uses `/p1-long`
    // (44 paragraphs) so a 1024-char observation window is really truncated and
    // the public contract mints a real cursor. `/p1-entry` keeps its exact text
    // for every case that already depends on it, and stays the crawl seed.
    const opened = await hostCaller.call('tabs_open', { url: `${servers.root.base}/p1-long`, active: false, newTab: true });
    if (opened.ok && Number.isInteger(opened.data?.tabId ?? opened.data?.id)) {
      const tabId = opened.data?.tabId ?? opened.data?.id;
      publicTab = { tabId };
      // Register for teardown too: an exception later must not leak this tab.
      probeTabs.set(tabId, { tabId, leaseGen: null, guardId: null, caller: hostCaller });
      // VERIFY, don't assume: `tabs_open` must not have leased it, otherwise a
      // second owner's snapshot would be refused by leases.assertAccess and
      // "B preserved" would be untestable.
      const leaseRows = await hostCaller.call('tabs_lease', { action: 'list' });
      const rows = Array.isArray(leaseRows.data?.leases) ? leaseRows.data.leases : null;
      out.publicTabLease = {
        rowsReadable: rows !== null,
        leased: rows === null ? null : rows.some((l) => Number(l.tabId) === tabId),
      };

      // FIXTURE READINESS PRECONDITION (no observe retry, no suppressed error).
      // `tabs_open` reports its own load wait; a timeout is a hard failure here
      // instead of being silently ignored. Then require the real fixture text to
      // be present via the shipped `wait_for` contract before any owner observes.
      out.fixtureReady = {
        tabsOpenTimedOut: opened.data?.timedOut === true,
        tabsOpenWaitedMs: Number.isInteger(opened.data?.waitedMs) ? opened.data.waitedMs : null,
        textWaitOk: null,
        textWaitElapsedMs: null,
        textWaitCode: null,
      };
      const waited = await hostCaller.call('wait_for', {
        tabId, text: 'p1 long evidence', timeoutMs: 10_000,
      }, 20_000);
      out.fixtureReady.textWaitOk = waited.ok === true && waited.transportOk === true;
      out.fixtureReady.textWaitElapsedMs = Number.isInteger(waited.data?.elapsedMs) ? waited.data.elapsedMs : null;
      out.fixtureReady.textWaitCode = waited.code ?? waited.data?.error?.code ?? null;
      const readyVerdict = fixtureReadyVerdict({ opened, waited });
      out.fixtureReady.ok = readyVerdict.ok;
      out.fixtureReady.reason = readyVerdict.reason;

      // ONE host fixture-initialization snapshot: recorded diagnostics only. It
      // never replaces, retries or masks owner A/B observation; the evidence is
      // identity mode + revision match + main-frame presence, with no page data.
      const initSnapshot = await hostCaller.call('snapshot', {
        tabId, observation: true, force: true, frames: false, diff: false, maxNodes: 50, includeText: false,
      }, 20_000);
      out.fixtureInit = fixtureSnapshotEvidence(initSnapshot);
    }

    out.crawl = await ownerA.callTool('chrome_page', {
      action: 'crawl',
      seeds: [`${servers.root.base}/p1-entry`],
      allowedOrigins: [servers.root.base],
    });
    const crawlParsed = out.crawl?.parsed ?? null;
    const refused = out.crawl?.isError === true || crawlParsed?.ok === false;
    out.ready = {
      refused,
      code: crawlParsed?.error?.code ?? null,
      // A refusal is a readiness signal, never success.
      countedAsSuccess: false,
    };

    // Ready-branch store proof: a parsed complete:true flag is not enough. Each
    // retained crawl page id must be readable/citable through owner A's real
    // stdio process now, and must be statically denied after A's owner forget.
    const crawlPages = crawlParsed?.ok === true && crawlParsed?.complete === true && Array.isArray(crawlParsed.pages)
      ? crawlParsed.pages
      : [];
    const crawlObsIds = crawlPages
      .filter((page) => page?.retained === true && typeof page?.obsId === 'string' && page.obsId)
      .map((page) => page.obsId);
    out.crawlStore.retainedObsIds = crawlObsIds.length;
    if (crawlParsed?.ok === true && crawlParsed?.complete === true) {
      if (crawlObsIds.length === 0) {
        out.crawlStore.status = 'no_retained_pages';
      } else {
        const verified = [];
        for (const crawlObsId of crawlObsIds) {
          const crawlRead = await ownerA.callTool('chrome_page', { action: 'observe_read', obsId: crawlObsId, maxChars: 2048 });
          const crawlText = typeof crawlRead?.parsed?.text === 'string' ? crawlRead.parsed.text : '';
          const crawlCiteEnd = Math.max(1, Math.min(10, crawlText.length || 10));
          const crawlCite = await ownerA.callTool('chrome_page', {
            action: 'observe_cite', obsId: crawlObsId, spans: [{ start: 0, end: crawlCiteEnd }],
          });
          const crawlCiteRows = Array.isArray(crawlCite?.parsed?.citations) ? crawlCite.parsed.citations : null;
          const readOk = crawlRead?.transportOk === true && crawlRead?.ok === true
            && crawlRead?.parsed?.ok === true && crawlRead?.parsed?.obsId === crawlObsId
            && crawlText.length > 0;
          const citeOk = crawlCite?.transportOk === true && crawlCite?.ok === true
            && citationPayloadRetained(crawlCite?.parsed, crawlObsId)
            && crawlCiteRows !== null && crawlCiteRows.length === 1;
          verified.push({ obsId: crawlObsId, readOk, citeOk });
          if (!readOk || !citeOk) break;
        }
        out.crawlStore.verifiedIds = verified.map((row) => row.obsId);
        out.crawlStore.evidence = verified.map((row) => ({ obsId: row.obsId, readOk: row.readOk, citeOk: row.citeOk }));
        out.crawlStore.readOk = verified.length === crawlObsIds.length && verified.every((row) => row.readOk === true);
        out.crawlStore.citeOk = verified.length === crawlObsIds.length && verified.every((row) => row.citeOk === true);
        out.crawlStore.status = out.crawlStore.readOk && out.crawlStore.citeOk ? 'verified' : 'verification_failed';
      }
    } else {
      out.crawlStore.status = 'not_ready';
    }

    if (!publicTab) {
      out.failed.push('public_fixture_tab_unavailable');
    } else if (out.fixtureReady?.ok !== true) {
      // Readiness is a hard precondition: without it, an observe refusal would be
      // ambiguous between fixture conditioning and product behavior. Fail closed
      // with the exact reason instead of running A/B against an unsettled page.
      out.failed.push(`public_fixture_not_ready:${out.fixtureReady?.reason ?? 'unknown'}`);
    } else {
      const ownA = await publicObserve(ownerA, publicTab.tabId, browserId, 'owner-a');
      const ownB = await publicObserve(ownerB, publicTab.tabId, browserId, 'owner-b');
      out.forget = {
        ownerA: {
          stored: ownA.observed, baselineReadOk: ownA.baselineReadOk === true,
          baselineCiteOk: ownA.baselineCiteOk === true, cursorMinted: ownA.baselineCursorMinted === true,
          cursorReadOk: ownA.baselineCursorReadOk === true,
          observeTruncated: ownA.observeTruncated === true,
          retainedChars: ownA.observeRetainedChars ?? null,
          textChars: ownA.textChars ?? null, code: ownA.code,
        },
        ownerB: {
          stored: ownB.observed, baselineReadOk: ownB.baselineReadOk === true,
          baselineCiteOk: ownB.baselineCiteOk === true, cursorMinted: ownB.baselineCursorMinted === true,
          cursorReadOk: ownB.baselineCursorReadOk === true,
          observeTruncated: ownB.observeTruncated === true,
          retainedChars: ownB.observeRetainedChars ?? null,
          textChars: ownB.textChars ?? null, code: ownB.code,
        },
      };

      const baselineOk = ownA.observed && ownB.observed
        && ownA.baselineReadOk === true && ownA.baselineCiteOk === true
        && ownB.baselineReadOk === true && ownB.baselineCiteOk === true;
      if (baselineOk) {
        // BR13 (a): the cursor must be REAL before revocation is meaningful. A
        // short fixture (or a too-wide window) used to yield nextCursor:null and
        // let the old `cursor === null` clause pass without proving anything.
        // Both owners must have minted AND successfully resolved a cursor.
        const cursorMinted = ownA.baselineCursorMinted === true && ownA.baselineCursorReadOk === true
          && ownB.baselineCursorMinted === true && ownB.baselineCursorReadOk === true;
        out.cursorMinted = cursorMinted;

        // BR13 (b): single-observation revoke on its OWN observation, so the
        // owner-wide forget below still has something to forget. Revoking the
        // main observation here would make the later probe vacuous.
        const singleTarget = await publicObserve(ownerA, publicTab.tabId, browserId, 'owner-a-single-revoke');
        out.forget.singleObs = {
          stored: singleTarget.observed === true,
          cursorMinted: singleTarget.baselineCursorMinted === true,
          cursorReadOk: singleTarget.baselineCursorReadOk === true,
        };
        if (singleTarget.observed === true && singleTarget.baselineCursorMinted === true) {
          const singleRevoke = await ownerA.callTool('chrome_page', {
            action: 'observe_revoke', obsId: singleTarget.obsIdRaw,
          });
          out.forget.singleObs.revoke = {
            ok: singleRevoke?.transportOk === true && singleRevoke?.ok === true
              && singleRevoke?.parsed?.ok === true && singleRevoke?.parsed?.scope === 'observation'
              && singleRevoke?.parsed?.revoked === 1,
            scope: singleRevoke?.parsed?.scope ?? null,
            revoked: singleRevoke?.parsed?.revoked ?? null,
            code: singleRevoke?.parsed?.error?.code ?? null,
          };
          const singleProbe = await publicProbeObs(ownerA, singleTarget.obsIdRaw, singleTarget.baselineCursor);
          out.forget.singleObs.probe = singleProbe;
          out.forget.singleObsDenied = out.forget.singleObs.revoke.ok === true
            && singleProbe.readDenied === true && singleProbe.citeDenied === true
            && singleProbe.cursorEvaluated === true && singleProbe.cursorDenied === true
            // Single-ID revoke keeps the signing key: a still-validly-signed
            // cursor for a deleted entry is UNAVAILABLE, not a decode failure.
            && singleProbe.cursorCode === 'E_OBS_UNAVAILABLE';
        } else {
          out.forget.singleObsDenied = false;
        }

        // Real owner-wide forget by A only.
        const revoke = await ownerA.callTool('chrome_page', { action: 'observe_revoke' });
        out.forget.revoke = {
          ok: revoke?.transportOk === true && revoke?.ok === true && revoke?.parsed?.ok === true && revoke?.parsed?.scope === 'owner',
          scope: revoke?.parsed?.scope ?? null,
          revoked: revoke?.parsed?.revoked ?? null,
        };
        const aAfter = await publicProbeObs(ownerA, ownA.obsIdRaw, ownA.baselineCursor);
        // B is probed with B's OWN cursor: the gap BR13 names. Before this change
        // only B's obsId was probed, so cursor survival across owners was untested.
        const bAfter = await publicProbeObs(ownerB, ownB.obsIdRaw, ownB.baselineCursor);
        out.forget.ownerAOldIdsDenied = aAfter;

        // Crawl-retained ids share owner A's real store: after the same owner
        // forget they must be statically denied too. Only evaluated when the
        // crawl actually completed with retained pages.
        if (out.crawlStore.status === 'verified') {
          let crawlDeniedAll = true;
          const crawlDenied = [];
          for (const crawlObsId of out.crawlStore.verifiedIds) {
            const probe = await publicProbeObs(ownerA, crawlObsId);
            const denied = probe.readDenied === true && probe.citeDenied === true;
            crawlDenied.push({ obsId: crawlObsId, readDenied: probe.readDenied, citeDenied: probe.citeDenied });
            if (!denied) crawlDeniedAll = false;
          }
          out.crawlStore.ownerForgetDenied = crawlDeniedAll;
          out.crawlStore.ownerForgetEvidence = crawlDenied;
        } else if (out.crawlStore.status === 'verification_failed') {
          out.crawlStore.ownerForgetDenied = false;
        }

        out.forget.ownerBOwnObservationStillReadable = {
          readOk: bAfter.readRetained?.kept === true,
          citeOk: bAfter.citeRetained?.kept === true,
          // BR13 (d): the different owner must also read THROUGH ITS OWN CURSOR.
          cursorOk: bAfter.cursorRetained?.kept === true,
          cursorOffset: bAfter.cursorRetained?.offset ?? null,
          cursorChars: bAfter.cursorRetained?.textChars ?? 0,
          textChars: bAfter.readRetained?.textChars ?? 0,
        };
        // Root-requested lifecycle proof: after A's forget, A must be able to
        // take a NEW observation (owner service still alive, not globally dead)
        // while B keeps its old one. A dead facade would deny both.
        const aNew = await publicObserve(ownerA, publicTab.tabId, browserId, 'owner-a-new');
        out.forget.ownerANewObservationWorks = aNew.observed === true
          && aNew.baselineReadOk === true && aNew.baselineCiteOk === true;
        // A's forget must not widen into B's owner store. B must still READ a
        // non-empty body with the same obsId, CITE it, AND read through its OWN
        // still-minted cursor; a null parse, an empty body or a transport
        // failure is NOT preservation.
        out.otherOwnerPreserved = bAfter.readRetained?.kept === true
          && bAfter.citeRetained?.kept === true
          && bAfter.cursorRetained?.kept === true;
      } else {
        out.failed.push('public_observation_unavailable');
      }

      const closedTab = await hostCaller.call('tabs_close', { tabId: publicTab.tabId }, 30_000);
      if (!closedTab.ok) out.failed.push('public_fixture_tab_close_failed');
      else probeTabs.delete(publicTab.tabId);
      publicTab.closed = true;
    }
  } catch (error) {
    addFailure('public_mcp', error);
    out.failed.push(`public_mcp_exception:${String(error?.message ?? error)}`);
  } finally {
    await ownerA.close();
    await ownerB.close();
    if (publicTab && !publicTab.closed) {
      try { await hostCaller.call('tabs_close', { tabId: publicTab.tabId }, 20_000); } catch {}
    }
  }
  // Deterministic readiness verdict. A refused crawl cannot be a pass; a ready
  // crawl must have actually completed; owner isolation must be OBSERVED.
  const readyRefused = out.ready?.refused === true;
  const readyComplete = out.crawl?.transportOk === true && out.crawl?.parsed?.ok === true && out.crawl?.parsed?.complete === true;
  // Ready must mean share-real-store: the retained page ids were actually read
  // and cited now, then denied by the same owner-wide forget.
  const crawlStoreOk = readyComplete && out.crawlStore.status === 'verified'
    && out.crawlStore.ownerForgetDenied === true;
  const aDenied = out.forget?.ownerAOldIdsDenied;
  const forgetOk = out.forget?.revoke?.ok === true
    && aDenied?.readDenied === true
    && aDenied?.citeDenied === true
    // BR13: the old cursor must be a REAL cursor that was refused. The previous
    // `cursor === null` escape hatch made this clause pass whenever the fixture
    // never minted one, which is exactly what happened on the last live run.
    && aDenied?.cursorEvaluated === true
    && aDenied?.cursorDenied === true
    // Documented asymmetry: an owner-wide forget zeroes the signing key, so the
    // old cursor is rejected as BAD_ARGS rather than UNAVAILABLE.
    && aDenied?.cursorCode === 'E_OBS_BAD_ARGS';
  const singleRevokeOk = out.forget?.singleObsDenied === true;
  const baselinesOk = out.forget?.ownerA?.stored === true && out.forget?.ownerB?.stored === true
    && out.forget?.ownerA?.baselineReadOk === true && out.forget?.ownerA?.baselineCiteOk === true
    && out.forget?.ownerB?.baselineReadOk === true && out.forget?.ownerB?.baselineCiteOk === true;
  // BR13 (c): MANDATORY. A run where the observation was never truncated enough
  // to mint a cursor proves nothing about cursor revocation, so it must not pass.
  const cursorMintedOk = out.cursorMinted === true
    && out.forget?.ownerA?.cursorMinted === true && out.forget?.ownerA?.cursorReadOk === true
    && out.forget?.ownerB?.cursorMinted === true && out.forget?.ownerB?.cursorReadOk === true
    && out.forget?.ownerA?.observeTruncated === true;
  // The fixture tab must be verifiably UNLEASED for both owners to observe it,
  // and its readiness precondition must have been observed rather than assumed.
  const tabUnleased = out.publicTabLease?.rowsReadable === true && out.publicTabLease?.leased === false;
  const fixtureReady = out.fixtureReady?.ok === true;
  // One shared predicate decides cursor revocation for BOTH the live run and the
  // offline self-check, so a future edit cannot relax only one path.
  out.cursorRevocation = cursorRevocationVerdict({
    minted: {
      ownerA: out.forget?.ownerA?.cursorMinted === true,
      ownerACursorRead: out.forget?.ownerA?.cursorReadOk === true,
      ownerB: out.forget?.ownerB?.cursorMinted === true,
      ownerBCursorRead: out.forget?.ownerB?.cursorReadOk === true,
      ownerATruncated: out.forget?.ownerA?.observeTruncated === true,
    },
    singleRevoke: out.forget?.singleObs?.revoke ?? null,
    singleProbe: out.forget?.singleObs?.probe ?? null,
    wideProbe: out.forget?.ownerAOldIdsDenied ?? null,
    otherOwner: out.forget?.ownerBOwnObservationStillReadable ?? null,
  });
  out.canPass = !readyRefused && readyComplete && crawlStoreOk && forgetOk && baselinesOk
    && cursorMintedOk && singleRevokeOk
    && tabUnleased && fixtureReady
    && out.forget?.ownerANewObservationWorks === true
    && out.otherOwnerPreserved === true
    && out.cursorRevocation?.ok === true
    && out.failed.length === 0;
  // Missing preconditions are named instead of being silently absorbed into a
  // bare false: `failed[]` drives the verdict, so it must say what was missing.
  if (cursorMintedOk !== true) out.failed.push('public_cursor_not_minted');
  if (singleRevokeOk !== true) out.failed.push('public_single_revoke_cursor_not_denied');
  if (forgetOk !== true && out.forget?.revoke?.ok === true) out.failed.push('public_forget_cursor_not_denied');
  if (out.otherOwnerPreserved !== true) out.failed.push('public_other_owner_cursor_not_preserved');
  out.readyMode = readyRefused ? 'refused_not_ready' : readyComplete ? 'ready_complete' : 'unresolved';
  return out;
}

async function runProbe(ctx) {
  await startFixtures();
  result.scope.sites = Object.fromEntries(Object.entries(servers).map(([k, v]) => [k, v.base]));

  result.fixtureSelfCheck = await selfCheckFixtures();
  if (!result.fixtureSelfCheck.ok) {
    result.status = 'INCONCLUSIVE';
    addReason('fixture_selfcheck_failed');
    return;
  }

  const runtime = await loadPackagedRuntime(ctx);
  if (!runtime.ok) {
    result.status = 'INCONCLUSIVE';
    addReason(runtime.reason);
    result.artifact = { ok: false, reason: runtime.reason, detail: runtime.detail ?? null };
    return;
  }
  result.artifact = { ok: true, sha256: runtime.artifactSha256, version: runtime.manifest.version, source: runtime.manifest.source ?? null };
  if (aborted()) return;

  // Pick a free port. The reservation listener stays registered until it is
  // actually closed, so a throw after listen cannot leak it.
  const reserve = createServer();
  ctx.reserve = reserve;
  reserve.listen(0, '127.0.0.1');
  await once(reserve, 'listening');
  const bridgePort = reserve.address().port;
  await new Promise((r) => reserve.close(r));
  ctx.reserve = null;
  const token = randomBytes(24).toString('hex');
  const bridgeUrl = `ws://127.0.0.1:${bridgePort}`;

  process.env.OPENCODE_CHROME_PORT = String(bridgePort);
  process.env.OPENCODE_CHROME_TOKEN = token;

  const bridgeModule = await import(pathToFileURL(join(runtime.unpacked, 'mcp/src/bridge.js')).href);
  if (typeof bridgeModule.startBridge !== 'function') {
    result.status = 'INCONCLUSIVE';
    addReason('bridge_facade_missing');
    return;
  }
  // Bounded fault injection: fail AFTER the temp dir + first bridge exists.
  injected('bridge');
  const hostBridge = await bridgeModule.startBridge();
  ctx.bridges.push(hostBridge);
  lastHost = hostBridge;
  ctx.noteResource('hostBridge.start', { mode: hostBridge.mode, port: bridgePort });

  const launched = await launchPackaged({ runtime, bridgeUrl, token, ctx });
  if (!launched.ok) {
    result.status = 'INCONCLUSIVE';
    addReason(launched.reason);
    result.launch = launchEvidence(launched);
    return;
  }
  if (aborted()) return;

  // The second owner runs the SAME packaged startBridge() in its own child, so
  // its client-mode reconnect timer is terminated with that exact child. Both
  // identities stay real: it must return a real exact tool result for THIS
  // browser before its owner claim can count.
  const secondOwner = await startSecondOwner({
    ctx, unpacked: runtime.unpacked, bridgeUrl, token, browserId: launched.debug.browserId,
  });
  ctx.noteResource('secondOwner.ready', { ok: secondOwner.ok === true, mode: secondOwner.mode ?? null, pid: secondOwner.pid ?? null });

  const browserId = launched.debug.browserId;
  // Private, composition-only observer over transports the launch ALREADY owns
  // (extension worker, popup fallback). It opens no second debugger connection
  // and creates no new product API or lifecycle: the frame-tree read is issued
  // from the extension context that already holds the shipped `debugger` grant,
  // bound to the exact hosted tab id, and only after that tab is guarded.
  ctxObserver = createExtensionObserver(launched.debug);
  result.scope.browser = {
    path: CHROME_PATH, product: launched.debug.browserVersion,
    extensionId: launched.debug.extensionId, extensionVersion: launched.debug.extensionVersion,
    isolatedProfile: true, userProfileUsed: false, noSandboxFlag: false, sitePerProcess: true,
  };
  // Pairing is evidence, not a claim: record the route that actually applied the
  // config and the observed identity match.
  result.launch = launchEvidence(launched);
  result.scope.owners = {
    hostMode: hostBridge.mode, secondMode: secondOwner.mode ?? null,
    secondPid: secondOwner.pid ?? null,
    secondExactOk: secondOwner.exactOk === true,
    secondBrowsers: Array.isArray(secondOwner.browsers) ? secondOwner.browsers.length : null,
    // Distinct means a real second process with a real client-mode bridge and a
    // real exact call, not merely two objects in one process.
    distinct: hostBridge.mode === 'server'
      && secondOwner.ok === true && secondOwner.mode === 'client'
      && secondOwner.exactOk === true,
  };
  if (!secondOwner.ok) {
    addReason(`second_owner_failed:${secondOwner.reason}${secondOwner.detail ? `:${typeof secondOwner.detail === 'string' ? secondOwner.detail : JSON.stringify(secondOwner.detail)}` : ''}`);
  }

  const host = createCaller({ bridge: hostBridge, browserId, label: 'host' });
  // Cleanup route: a distinct caller that keeps working AFTER the deadline so a
  // timed-out run can still close the tabs it owns. It never runs guard cases.
  const cleanupCaller = createCaller({ bridge: hostBridge, browserId, label: 'cleanup', purpose: 'cleanup' });
  ctx.sweepCaller = cleanupCaller;

  let controller = null;
  try {
    const obsModule = await import(pathToFileURL(join(runtime.unpacked, 'mcp/src/observation-controller.mjs')).href);
    if (typeof obsModule.createObservationController === 'function') {
      controller = obsModule.createObservationController({ bridge: hostBridge });
      ctx.controller = controller;
    }
  } catch (error) {
    addFailure('observation_controller_load', error);
  }
  result.scope.observationController = Boolean(controller);

  const cases = [];
  const plan = [
    ['P1_top_level_redirect', () => caseP1(host)],
    ['P2_script_and_meta', () => caseP2(host)],
    ['P3_denied_iframe', () => caseP3(host)],
    ['P4_allowed_child_then_denied', () => caseP4(host)],
    ['P5_nested_grandchild', () => caseP5(host)],
    ['P6_positive_split', () => caseP6(host, controller, browserId)],
    ['P7_absence_cleanup', () => caseP7(host)],
  ];
  for (const [label, run] of plan) {
    if (aborted()) {
      cases.push({ name: label, ok: false, blockedBy: 'deadline_exceeded' });
      continue;
    }
    try {
      cases.push(await run());
    } catch (error) {
      if (error instanceof DeadlineError) {
        cases.push({ name: label, ok: false, blockedBy: 'deadline_exceeded' });
        continue;
      }
      addFailure(`case:${label}`, error);
      cases.push({ name: label, ok: false, error: String(error?.message ?? error) });
    }
  }
  result.cases = cases;

  const guardFailed = cases.filter((c) => c.ok !== true).map((c) => c.name);
  result.guardAcceptance = {
    evaluated: cases.length === plan.length,
    ok: false, // set below from the explicit per-case checks
    failed: guardFailed,
  };

  // Public readiness is a SEPARATE claim and can never be satisfied by a refused
  // crawl. It is evaluated only when the guarded run reached this point.
  let publicOut = { evaluated: false, canPass: false, failed: ['not_run'] };
  if (!aborted()) {
    publicOut = await publicMcpChecks({ runtime, bridgeUrl, token, browserId, ctx, hostCaller: host });
    result.publicReadiness = {
      evaluated: publicOut.evaluated === true,
      ok: publicOut.canPass === true,
      readyMode: publicOut.readyMode,
      refused: publicOut.ready?.refused ?? null,
      crawlErrorCode: publicOut.ready?.code ?? null,
      forget: publicOut.forget,
      otherOwnerPreserved: publicOut.otherOwnerPreserved,
      // BR13: the mandatory mint precondition and its four-part verdict.
      cursorMinted: publicOut.cursorMinted === true,
      cursorRevocation: publicOut.cursorRevocation ?? null,
      crawlStore: publicOut.crawlStore,
      // Conditioning evidence, recorded so a future first-capture refusal can be
      // attributed to fixture state instead of guessed at. The snapshot block is
      // a safe projection: identity mode/revision-match/main-presence only.
      fixtureReady: publicOut.fixtureReady ?? null,
      fixtureInit: publicOut.fixtureInit ?? null,
      failed: publicOut.failed,
    };
    result.publicCrawl = publicOut.crawl;
    result.crawlStore = publicOut.crawlStore;
    result.ownerForget = publicOut.forget;
    result.otherOwnerPreserved = publicOut.otherOwnerPreserved;
  }

  const checks = {
    all_guard_cases_ok: cases.length === plan.length && cases.every((c) => c.ok === true),
    p1_redirect_denied: cases[0]?.ok === true,
    p2_script_meta_denied: cases[1]?.ok === true,
    p3_denied_iframe_audited: cases[2]?.ok === true,
    p4_child_order_and_linkage: cases[3]?.ok === true,
    p5_nested_two_sessions: cases[4]?.ok === true,
    p6_observable_capture_and_positive_network: cases[5]?.ok === true,
    p7_absence_and_lease_gone: cases[6]?.ok === true,
    owner_identities_distinct: result.scope.owners.distinct === true,
    audit_and_dependency_clean: true, // recomputed below
    cleanup_ok: false, // filled after teardown
  };
  result.checks = checks;
  result.guardAcceptance.ok = checks.all_guard_cases_ok === true
    && checks.p1_redirect_denied === true
    && checks.p2_script_meta_denied === true
    && checks.p3_denied_iframe_audited === true
    && checks.p4_child_order_and_linkage === true
    && checks.p5_nested_two_sessions === true
    && checks.p6_observable_capture_and_positive_network === true
    && checks.p7_absence_and_lease_gone === true
    // The two-owner claim is load-bearing for publicReadiness, so it gates the
    // guard claim too instead of being reported and ignored.
    && checks.owner_identities_distinct === true;
  if (checks.owner_identities_distinct !== true) addReason('owners_not_distinct');

  const auditIssues = cases.map((c) => c.auditIssue).filter(Boolean);
  if (auditIssues.length) addReason(`audit_unusable:${[...new Set(auditIssues)].join(',')}`);
  const blocked = cases.filter((c) => c.blockedBy);
  if (blocked.length) addReason(`candidate_dependency_missing:${[...new Set(blocked.map((c) => c.blockedBy))].join(',')}`);
  // A case that reports an unobservable required edge is INCONCLUSIVE, not a
  // failure to be papered over, and never a PASS.
  const inconclusiveCases = cases.filter((c) => c.linkage?.inconclusiveReason);
  if (inconclusiveCases.length) {
    result.linkageUnobservable = inconclusiveCases.map((c) => ({ case: c.name, reason: c.linkage.inconclusiveReason }));
    addReason('parent_edge_unobservable');
  }
  checks.audit_and_dependency_clean = auditIssues.length === 0 && blocked.length === 0;

  result.serverCounts = Object.fromEntries(cases.map((c) => [c.name, c.counts ?? {}]));
  result.scope.publicOwners = {
    model: 'two real stdio MCP processes -> two client connections -> two owner services/stores',
    isolatedStoreVerified: result.publicReadiness?.otherOwnerPreserved === true,
  };
}

// ---------------------------------------------------------------- verdict
function finalizeVerdict() {
  const cleanup = result.cleanup ?? { ok: false, unresolved: ['cleanup_not_run'] };
  result.checks.cleanup_ok = cleanup.ok === true;
  const harnessFault = result.statusReasons.some((r) => r.startsWith('harness_error'));

  if (result.deadline?.fired) addReason('deadline_exceeded');
  if (result.failures.length) addReason(`failures:${result.failures.length}`);
  if (cleanup.ok !== true) addReason('cleanup_unconfirmed');
  if (result.publicReadiness?.refused === true) addReason('public_crawl_not_ready');

  const inconclusive = result.statusReasons.some((r) =>
    r === 'fixture_selfcheck_failed'
    || r === 'cleanup_unconfirmed'
    || r === 'deadline_exceeded'
    || r.startsWith('harness_error')
    || r.startsWith('audit_unusable')
    || r.startsWith('candidate_dependency_missing')
    || r === 'artifact_missing' || r.startsWith('artifact_')
    || r === 'packaged_mcp_install_failed'
    || r === 'packaged_mcp_install_timeout'
    || r === 'packaged_mcp_install_cancelled'
    || r === 'npm_cli_missing'
    || r === 'browser_missing' || r === 'browser_no_debug_port'
    || r === 'extension_worker_not_found' || r === 'extension_not_installed'
    || r === 'extension_not_paired' || r === 'extension_config_failed'
    || r === 'bridge_facade_missing' || r === 'public_crawl_not_ready'
    || r === 'owners_not_distinct'
    || r.startsWith('second_owner_failed')
    || r === 'owner_forget_fixture_unavailable' || r === 'public_observation_unavailable'
    || r === 'public_fixture_tab_unavailable' || r === 'public_fixture_tab_close_failed'
    || r === 'parent_edge_unobservable');

  if (result.deadline?.fired) { result.status = 'INCONCLUSIVE'; return; }
  if (inconclusive) { result.status = 'INCONCLUSIVE'; return; }
  if (harnessFault) { result.status = 'INCONCLUSIVE'; return; }
  if (result.failures.length > 0 || result.guardAcceptance?.ok !== true) { result.status = 'NO_PASS'; return; }
  // BOTH claims plus observed cleanup; a refused public crawl never reaches here.
  if (result.guardAcceptance.ok === true && result.publicReadiness?.ok === true && cleanup.ok === true) {
    result.status = 'PASS';
  } else {
    result.status = 'NO_PASS';
    if (result.publicReadiness?.ok !== true) addReason('public_readiness_unproven');
  }
}

// ---------------------------------------------------------------- liveness child
/**
 * Real child-process liveness proof. This module is executed as a separate
 * `node` process, never inline, because "did the CLI exit?" can only be observed
 * from OUTSIDE the process under test. The child deliberately never calls
 * `process.exit`: it returns from its top-level await and must let its loop
 * drain by itself.
 */
const LIVENESS_CHILD_MODULE = [
  'import { fork } from "node:child_process";',
  'import { writeFileSync } from "node:fs";',
  'import { createServer } from "node:http";',
  'import { once } from "node:events";',
  'import { pathToFileURL } from "node:url";',
  'const [, , bridgePath, resultPath, mode] = process.argv;',
  'const out = { mode, shutdownOk: false, serverMode: null, clientMode: null, clientPid: null, clientSettled: null, stillAliveMarker: false, errors: [] };',
  'const finish = (reason) => { out.exitReason = reason; try { writeFileSync(resultPath, JSON.stringify(out)); } catch {} };',
  'const reserve = createServer(); reserve.listen(0, "127.0.0.1"); await once(reserve, "listening");',
  'const port = reserve.address().port; await new Promise((r) => reserve.close(r));',
  'process.env.OPENCODE_CHROME_PORT = String(port);',
  'process.env.OPENCODE_CHROME_TOKEN = "liveness-token";',
  'try {',
  '  const { startBridge } = await import(pathToFileURL(bridgePath).href);',
  '  const server = await startBridge();',
  '  out.serverMode = server.mode;',
  '  if (mode === "isolated") {',
  '    const clientScript = [',
  '      "import { pathToFileURL } from \\"node:url\\";",',
  '      "const [, , p] = process.argv;",',
  '      "const m = await import(pathToFileURL(p).href);",',
  '      "const b = await m.startBridge();",',
  '      "process.send({ type: \\"ready\\", mode: b.mode });",',
  '      "process.on(\\"message\\", (msg) => { if (msg && msg.type === \\"shutdown\\") { b.stop().catch(() => {}); } });",',
  '    ].join("\\n");',
  '    const { writeFileSync: wf } = await import("node:fs");',
  '    const scriptPath = resultPath + ".client.mjs";',
  '    wf(scriptPath, clientScript);',
  '    const child = fork(scriptPath, [bridgePath], { stdio: ["ignore", "ignore", "ignore", "ipc"] });',
  '    out.clientPid = child.pid ?? null;',
  '    out.clientMode = await new Promise((resolve) => {',
  '      const timer = setTimeout(() => resolve("timeout"), 20000);',
  '      child.on("message", (msg) => { if (msg && msg.type === "ready") { clearTimeout(timer); resolve(msg.mode); } });',
  '      child.once("exit", () => { clearTimeout(timer); resolve("exited-before-ready"); });',
  '    });',
  '    try { child.send({ type: "shutdown" }); } catch {}',
  '    const childGone = await Promise.race([',
  '      once(child, "exit").then(() => true),',
  '      new Promise((r) => setTimeout(() => r(false), 5000)),',
  '    ]);',
  '    out.clientExitedFromStop = childGone === true;',
  '    out.clientRequiredTermination = childGone !== true;',
  '    if (!childGone) { try { child.kill("SIGKILL"); } catch {} await once(child, "exit").catch(() => {}); }',
  '    out.clientSettled = child.exitCode !== null || child.signalCode != null;',
  '  } else {',
  '    // The exact shipped composition that must NOT be treated as a settlement',
  '    // source: a client-mode bridge in the SAME process.',
  '    const client = await startBridge();',
  '    out.clientMode = client.mode;',
  '    await client.stop().catch((e) => out.errors.push(String(e?.message ?? e)));',
  '  }',
  '  await server.stop().catch((e) => out.errors.push(String(e?.message ?? e)));',
  '  out.shutdownOk = true;',
  '  finish("natural");',
  '} catch (error) {',
  '  out.errors.push(String(error?.stack ?? error));',
  '  finish("error");',
  '}',
].join('\n');

/**
 * Run the liveness child as a REAL separate process and observe whether the CLI
 * settles on its own. A missing exit is a finding, never something to hide with
 * a forced `process.exit` or an outer timeout.
 */
async function runLivenessChild(bridgePath, work, mode, timeoutMs) {
  const scriptPath = join(work, `liveness-${mode}.mjs`);
  const resultPath = join(work, `liveness-${mode}.json`);
  writeFileSync(scriptPath, LIVENESS_CHILD_MODULE);
  const started = Date.now();
  const child = spawn(process.execPath, [scriptPath, bridgePath, resultPath, mode], {
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (c) => { stderr = (stderr + String(c)).slice(-8000); });
  child.stdout.resume();
  const exitedNaturally = await Promise.race([
    once(child, 'exit').then(() => true),
    sleepRaw(timeoutMs).then(() => false),
  ]);
  const elapsedMs = Date.now() - started;
  if (!exitedNaturally) {
    try { child.kill('SIGKILL'); } catch {}
    await waitChildSettled(child, 5000);
  }
  let evidence = null;
  try { evidence = JSON.parse(readFileSync(resultPath, 'utf8')); } catch {}
  return {
    mode,
    exitedNaturally,
    elapsedMs,
    pid: child.pid ?? null,
    exitCode: child.exitCode,
    signalCode: child.signalCode ?? null,
    pidState: pidState(child.pid),
    evidence,
    stderrTail: stderr.slice(-1200),
  };
}

// ---------------------------------------------------------------- self-check (no Chrome)
/**
 * Offline self-checks. They run the REAL fixture servers and the REAL
 * teardown/abort code. They never launch Chrome, never need an artifact and make
 * no acceptance claim.
 */
async function selfCheck(mode) {
  const ctx = createOwnership();
  const out = { probe: 'crawl-guard-self-check', mode, ok: false, steps: {}, deadline: null, cleanup: null };
  const scenarios = mode === 'all'
    ? ['fixtures', 'deadline', 'early-failure', 'liveness', 'probe-failure']
    : [mode];

  if (scenarios.includes('fixtures')) {
    const steps = {};
    try {
      await startFixtures();
      steps.fixtureSelfCheck = await selfCheckFixtures();
      steps.fixtureCount = Object.keys(servers).length;
      steps.allBasesDistinct = new Set(Object.values(servers).map((s) => s.base)).size === 4;
      const hop = await fetch(`${servers.root.base}/p1-hop`, { redirect: 'manual' });
      steps.hopStatus = hop.status;
      steps.hopLocationDenied = String(hop.headers.get('location') || '').startsWith(servers.denied.base);
      const denied = await fetch(`${servers.denied.base}/p3-denied`);
      steps.deniedReachable = denied.status === 200;
      const child = await fetch(`${servers.child.base}/p6-child`);
      steps.childReachable = child.status === 200;
      const meta = await fetch(`${servers.root.base}/p2-meta`);
      steps.metaFixtureServesRefresh = /http-equiv="refresh"/i.test(await meta.text());
      // BR13: the long fixture must really be long enough that a 1024-char
      // observation window truncates. Measured from the served HTML, offline.
      const long = await fetch(`${servers.root.base}/p1-long`);
      const longHtml = await long.text();
      steps.longFixtureAnswers = long.status === 200;
      // Count real paragraph rows: each carries ~110 rendered chars.
      const paragraphs = (longHtml.match(/<p>/g) || []).length;
      steps.longFixtureParagraphs = paragraphs;
      steps.longFixtureChars = longHtml.length;
      // 40 paragraphs * ~110 chars comfortably exceeds the 1024-char window.
      steps.longFixtureExceedsReadWindow = paragraphs >= 40 && longHtml.length >= 4000;
      // The OLD fixture must stay unchanged: `/p1-entry` is depended on by name
      // in other cases, so shortening/lengthening it would silently move them.
      const entry = await fetch(`${servers.root.base}/p1-entry`);
      steps.p1EntryUnchanged = (await entry.text()).includes('<p>p1 entry</p>');
      // Offline proof that the cursor verdict REJECTS the old false-pass shape:
      // a run with no minted cursor (nextCursor:null) must not be acceptable.
      const vacuous = cursorRevocationVerdict({
        minted: { ownerA: true, ownerACursorRead: false, ownerB: true, ownerBCursorRead: false, ownerATruncated: false },
        singleRevoke: { ok: false },
        singleProbe: { readDenied: true, citeDenied: true, cursorEvaluated: false, cursorDenied: null, cursorCode: null },
        wideProbe: { readDenied: true, citeDenied: true, cursorEvaluated: false, cursorDenied: null, cursorCode: null },
        otherOwner: { cursorOk: false, readOk: true, citeOk: true },
      });
      steps.cursorVerdictRejectsNullCursor = vacuous.ok === false
        && vacuous.mintedOk === false && vacuous.singleOk === false
        && vacuous.wideOk === false && vacuous.otherOk === false;
      // Control: the fully-evidenced shape is accepted, so the predicate is not
      // vacuously false.
      const full = cursorRevocationVerdict({
        minted: { ownerA: true, ownerACursorRead: true, ownerB: true, ownerBCursorRead: true, ownerATruncated: true },
        singleRevoke: { ok: true },
        singleProbe: { readDenied: true, citeDenied: true, cursorEvaluated: true, cursorDenied: true, cursorCode: 'E_OBS_UNAVAILABLE' },
        wideProbe: { readDenied: true, citeDenied: true, cursorEvaluated: true, cursorDenied: true, cursorCode: 'E_OBS_BAD_ARGS' },
        otherOwner: { cursorOk: true, readOk: true, citeOk: true },
      });
      steps.cursorVerdictAcceptsFullEvidence = full.ok === true;
      // Wrong-code control: a single revoke reporting BAD_ARGS (key destroyed)
      // must not be accepted as single-ID evidence, and the documented
      // owner-wide BAD_ARGS must not be accepted as UNAVAILABLE.
      steps.cursorVerdictRejectsSwappedCodes = cursorRevocationVerdict({
        minted: { ownerA: true, ownerACursorRead: true, ownerB: true, ownerBCursorRead: true, ownerATruncated: true },
        singleRevoke: { ok: true },
        singleProbe: { readDenied: true, citeDenied: true, cursorEvaluated: true, cursorDenied: true, cursorCode: 'E_OBS_BAD_ARGS' },
        wideProbe: { readDenied: true, citeDenied: true, cursorEvaluated: true, cursorDenied: true, cursorCode: 'E_OBS_UNAVAILABLE' },
        otherOwner: { cursorOk: true, readOk: true, citeOk: true },
      }).ok === false;
    } catch (error) {
      steps.error = String(error?.message ?? error);
    }
    out.steps.fixtures = steps;
  }

  if (scenarios.includes('deadline')) {
    // Prove the deadline really cancels an owned wait instead of only setting a
    // flag somewhere no code reads.
    const steps = { abortedAt: null, waitRejected: false, errorCode: null, elapsedMs: null };
    const t0 = Date.now();
    const longWait = wait(60_000, 'strict');
    const timer = setTimeout(() => { try { steps.abortedAt = now(); fireAbort('deadline_exceeded'); } catch {} }, 150);
    try {
      await longWait;
      steps.waitRejected = false;
    } catch (error) {
      steps.waitRejected = error instanceof DeadlineError;
      steps.errorCode = error?.code ?? null;
    } finally {
      clearTimeout(timer);
    }
    steps.elapsedMs = Date.now() - t0;
    steps.cancelledBeforeNaturalTimeout = steps.elapsedMs < 5_000;
    out.deadline = { fired: abortCtl.fired, reason: abortCtl.reason, ...steps };
    abortCtl.fired = false;
    abortCtl.reason = null;
    result.statusReasons.length = 0;
  }

  if (scenarios.includes('early-failure')) {
    // Simulate the real early-failure resource set: a work dir allocated before
    // a failing unpack, an open reservation listener and fixture servers, all
    // released by ONE teardown with no Chrome present.
    const steps = { workDirAllocated: false, reservationClosed: false, cleanupOk: null };
    let reserve = null;
    try {
      ctx.work = mkdtempSync(join(tmpdir(), 'oc-crawl-guard-'));
      steps.workDirAllocated = existsSync(ctx.work);
      steps.unpackFailure = 'packaged_mcp_install_failed';
      reserve = createServer();
      ctx.reserve = reserve;
      reserve.listen(0, '127.0.0.1');
      await once(reserve, 'listening');
      steps.reservationBound = reserve.address().port > 0;
    } catch (error) {
      steps.error = String(error?.message ?? error);
    }
    if (Object.keys(servers).length === 0) {
      try { await startFixtures(); steps.fixturesStarted = true; } catch { steps.fixturesStarted = false; }
    }
    // Deliberately close the reservation inside teardown, not here.
    const report = await disposeOwned(ctx);
    steps.reservationClosed = !reserve || reserve.listening === false;
    steps.cleanupOk = report.ok === true;
    steps.cleanup = report;
    out.steps.earlyFailure = steps;
  }

  if (scenarios.includes('liveness') || scenarios.includes('liveness-probe')) {
    // REAL bridge composition, no Chrome and no pair claim: the published
    // terminal API must actually let the process drain. `liveness` proves the
    // isolated composition (second owner in its own child); the child itself
    // also reports whether the in-process client-mode composition leaks its
    // reconnect timer, which is why this harness isolates that mode.
    const bridgePath = join(ROOT, 'mcp', 'src', 'bridge.js');
    const work = mkdtempSync(join(tmpdir(), 'oc-crawl-guard-'));
    let isolated = null;
    let inProcess = null;
    try {
      isolated = await runLivenessChild(bridgePath, work, 'isolated', 30_000);
      // The in-process run is expected NOT to settle; keep its observation
      // short because it is a recorded finding, not a pass condition.
      inProcess = await runLivenessChild(bridgePath, work, 'in-process', 8_000);
    } catch (error) {
      out.steps.liveness = { error: String(error?.message ?? error), ok: false };
    } finally {
      try { rmSync(work, { recursive: true, force: true }); } catch {}
    }
    if (isolated) {
      const iso = isolated.evidence ?? {};
      const isoOk = isolated.exitedNaturally === true
        && isolated.exitCode === 0
        && iso.serverMode === 'server'
        && iso.clientMode === 'client'
        && iso.clientSettled === true;
      out.steps.liveness = {
        isolated,
        inProcess,
        isolatedSettles: isoOk,
        // Recorded finding, never used to hide or force an exit: the same
        // composition inside ONE process leaves the reconnect timer armed.
        inProcessClientModeLeaksTimer: inProcess?.evidence?.clientMode === 'client'
          && inProcess?.exitedNaturally === false,
        ok: isoOk,
      };
    }
  }

  if (scenarios.includes('probe-failure')) {
    // These exercise the REAL adapters (real spawned children, the real connect
    // seam, the real deadline/ownership code). No production provider is
    // injected and no manual mock re-implementation is counted as the test.
    const cases = {};

    // (1) Happy path: a real owned child is spawned, closed, and settled.
    {
      const c = createOwnership();
      c.work = mkdtempSync(join(tmpdir(), 'oc-crawl-guard-'));
      const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { stdio: 'ignore' });
      const rec = c.trackChild({
        label: 'probe-child',
        pid: child.pid,
        kill: () => { try { child.kill('SIGKILL'); } catch {} },
        settle: () => new Promise((r) => { if (child.exitCode !== null) return r(); child.once('exit', () => r()); }),
      });
      rec.kill();
      await new Promise((r) => { if (child.exitCode !== null) return r(); child.once('exit', () => r()); });
      const r = await disposeOwned(c);
      cases.realChildSettledAndRemoved = r.ok === true
        && r.unsettledChildren.length === 0
        && r.profileRemoved === true
        && !existsSync(c.work);
      if (process.env.CRAWL_GUARD_DEBUG_SELFCHECK) {
        process.stderr.write(`DBG A ${JSON.stringify({ ok: r.ok, unsettled: r.unsettledChildren, removed: r.profileRemoved, exists: existsSync(c.work), unresolved: r.unresolved, children: c.children.map((x) => ({ l: x.label, s: x.settled })), leftover: r.leftoverProcesses, leftoverVerified: r.leftoverVerified })}\n`);
      }
    }

    // (2) Rejected connect AFTER a real child exists: the exact child must be
    // closed and observed settled. Simulated at the adapter seam with a real
    // process, so the ownership code path is the production one.
    {
      const c = createOwnership();
      let pid = null;
      const entry = {
        label: 'connect-reject',
        attempted: false,
        settled: false,
        pid: () => pid,
        kill: () => { try { process.kill(pid, 'SIGKILL'); } catch {} },
        close: async () => { try { process.kill(pid, 'SIGKILL'); } catch {} },
      };
      c.stdio.push(entry);
      const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { stdio: 'ignore' });
      pid = child.pid;
      // A rejected connect must still close the exact child it spawned.
      await entry.close();
      await new Promise((r) => { if (child.exitCode !== null) return r(); child.once('exit', () => r()); });
      const r = await disposeOwned(c);
      cases.rejectedConnectSettlesExactChild = r.ok === true
        && r.unsettledChildren.length === 0
        && pidState(pid) === 'gone';
    }

    // (3) Hung operation at the deadline through the REAL withDeadline seam:
    // the awaiting harness must reject fast and the late result must be
    // discarded, not treated as settlement or allow continuation.
    {
      const c = createOwnership();
      const before = lateOps.length;
      let continued = false;
      const started = Date.now();
      const hung = withDeadline('hung-op', () => new Promise((res) => setTimeout(() => res('late'), 1500)));
      const timer = setTimeout(() => fireAbort('deadline_exceeded'), 120);
      let rejected = false;
      let fenceElapsed = null;
      try {
        await hung;
        continued = true; // reaching here would mean the deadline did not fence
      } catch (error) {
        rejected = error instanceof DeadlineError;
        fenceElapsed = Date.now() - started;
      } finally {
        clearTimeout(timer);
      }
      // Let the orphaned op settle WITHOUT the abort-aware wait (which would
      // return immediately after the deadline) and confirm it was logged only.
      await new Promise((r) => setTimeout(r, 1700));
      const r = await disposeOwned(c);
      cases.deadlineFencesAndDiscardsLate = rejected
        && continued === false
        && fenceElapsed !== null && fenceElapsed < 1000
        && lateOps.length > before
        && r.lateOps === lateOps.length;
      if (process.env.CRAWL_GUARD_DEBUG_SELFCHECK) {
        process.stderr.write(`DBG C ${JSON.stringify({ rejected, continued, fenceElapsed, totalElapsed: Date.now() - started, lateBefore: before, lateNow: lateOps.length, rLate: r.lateOps, ops: lateOps.slice(-2) })}\n`);
      }
      abortCtl.fired = false;
      abortCtl.reason = null;
    }

    // (4) Refused close: settlement must NOT be claimed. Because the exact child
    // can still be killed, removal is safe, so the assertion is that the FAILED
    // close is recorded and the stdio record is not silently marked settled.
    {
      const c = createOwnership();
      c.work = mkdtempSync(join(tmpdir(), 'oc-crawl-guard-'));
      const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { stdio: 'ignore' });
      const entry = {
        label: 'refused-close',
        attempted: false,
        settled: false,
        pid: () => child.pid,
        kill: () => { try { child.kill('SIGKILL'); } catch {} },
        close: async () => { throw new Error('injected_close_refused'); },
      };
      c.stdio.push(entry);
      const r = await disposeOwned(c);
      cases.refusedCloseIsReported = r.unresolved.some((u) => u.includes('injected_close_refused'));
      try { child.kill('SIGKILL'); } catch {}
      await new Promise((res) => { if (child.exitCode !== null) return res(); child.once('exit', () => res()); });
      try { rmSync(c.work, { recursive: true, force: true }); } catch {}
    }

    // (4b) Refused close AND an unkillable child: cleanup must not remove the
    // work dir and must not report PASS. The child's pid stays alive, so a
    // "close() resolved == settled" shortcut would wrongly remove the dir.
    {
      const c = createOwnership();
      c.work = mkdtempSync(join(tmpdir(), 'oc-crawl-guard-'));
      const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { stdio: 'ignore' });
      const entry = {
        label: 'refused-close-live',
        attempted: false,
        settled: false,
        pid: () => child.pid,
        kill: () => { /* refuses to kill: pid must stay observed alive */ },
        close: async () => { throw new Error('injected_close_refused'); },
      };
      // A co-operative close that RESOLVES but does not end the child is the
      // exact trap: resolution alone must never be treated as settlement.
      c.stdio.push(entry);
      const resolvedButAlive = {
        label: 'resolved-but-alive',
        attempted: false,
        settled: false,
        pid: () => child.pid,
        kill: () => {},
        close: async () => { /* resolves normally, child stays alive */ },
      };
      c.stdio.push(resolvedButAlive);
      const r = await disposeOwned(c);
      cases.refusedCloseLiveBlocksPass = r.ok === false
        && r.profileRemoved === false
        && existsSync(c.work)
        && r.unsettledChildren.length > 0
        && entry.settled === false
        && resolvedButAlive.settled === false
        // The co-operative close resolved, yet its pid is still alive: the report
        // must say so explicitly instead of silently settling.
        && r.unresolved.some((u) => u.startsWith('stdio:resolved-but-alive:'));
      try { child.kill('SIGKILL'); } catch {}
      await new Promise((res) => { if (child.exitCode !== null) return res(); child.once('exit', () => res()); });
      try { rmSync(c.work, { recursive: true, force: true }); } catch {}
    }

    // (5) A live browser blocks work-dir removal (the profile lives inside it).
    {
      const c = createOwnership();
      c.work = mkdtempSync(join(tmpdir(), 'oc-crawl-guard-'));
      c.profile = join(c.work, 'profile');
      c.browser = { exitCode: null, kill: () => {}, stderr: { on: () => {} } };
      c.browserSend = { send: async () => { throw new Error('no browser'); } };
      const r = await disposeOwned(c);
      cases.liveChildBlocksRemoval = r.ok === false
        && r.profileRemoved === false
        && existsSync(c.work)
        && r.unresolved.includes('workdir:child-not-settled');
      try { rmSync(c.work, { recursive: true, force: true }); } catch {}
    }

    // (6) A work dir outside the owned prefix is never deleted.
    {
      const c = createOwnership();
      const foreign = mkdtempSync(join(tmpdir(), 'not-owned-by-probe-'));
      c.work = foreign;
      const r = await disposeOwned(c);
      cases.foreignDirNotDeleted = r.profileRemoved === false && existsSync(foreign)
        && r.unresolved.includes('workdir:not-contained');
      try { rmSync(foreign, { recursive: true, force: true }); } catch {}
    }

    // (7) Strict observation denial: a transport failure or unparseable body is
    // NOT a denial; only the real static OBS code with parsed ok:false is.
    {
      const denialOf = (value) => {
        if (!value) return null;
        const code = value?.parsed?.error?.code ?? null;
        return value?.transportOk === true && value?.parseFailed !== true
          && value?.parsed?.ok === false
          && (code === 'E_OBS_UNAVAILABLE' || code === 'E_OBS_BAD_ARGS');
      };
      const okDenied = denialOf({ transportOk: true, parsed: { ok: false, error: { code: 'E_OBS_UNAVAILABLE' } } });
      const transportFail = denialOf({ transportOk: false, code: 'ECONNRESET', parsed: null });
      const parseFail = denialOf({ transportOk: true, parseFailed: true, parsed: null });
      const wrongCode = denialOf({ transportOk: true, parsed: { ok: false, error: { code: 'E_TIMEOUT' } } });
      cases.denialRequiresRealObsCode = okDenied === true && transportFail === false
        && parseFail === false && wrongCode === false;
    }

    // (8) The REAL connect seam over the REAL packaged SDK layout: an SDK faked
    // exactly the way npm ships `@modelcontextprotocol/sdk` (package.json
    // `exports` map + dist/cjs entries, and NO `client/index.js` subpath file)
    // whose connect() rejects AFTER spawning a real child. Two things are
    // asserted at once: resolution must go through the package exports (a
    // hard-coded `.../sdk/client/index.js` would fail on this layout), and
    // createPublicClient must still close that exact child and record observed
    // settlement.
    {
      const root = mkdtempSync(join(tmpdir(), 'oc-connect-seam-'));
      const sdkRoot = join(root, 'mcp/node_modules/@modelcontextprotocol/sdk');
      const cjsClient = join(sdkRoot, 'dist/cjs/client');
      mkdirSync(cjsClient, { recursive: true });
      writeFileSync(join(root, 'mcp/package.json'), JSON.stringify({
        name: 'seam-mcp', version: '0.0.0', type: 'module',
        dependencies: { '@modelcontextprotocol/sdk': '1.32.1' },
      }));
      writeFileSync(join(sdkRoot, 'package.json'), JSON.stringify({
        name: '@modelcontextprotocol/sdk', version: '1.32.1', type: 'module',
        exports: {
          './client/index.js': { types: './dist/cjs/client/index.d.ts', require: './dist/cjs/client/index.js' },
          './client/stdio.js': { types: './dist/cjs/client/stdio.d.ts', require: './dist/cjs/client/stdio.js' },
        },
      }));
      writeFileSync(join(sdkRoot, 'dist/cjs/package.json'), JSON.stringify({ type: 'commonjs' }));
      writeFileSync(join(cjsClient, 'index.js'), [
        'class Client {',
        '  constructor() {}',
        '  async connect(transport) { await transport.open(); throw new Error("injected_connect_reject"); }',
        '  async callTool() { throw new Error("unused"); }',
        '  async close() {}',
        '}',
        'module.exports.Client = Client;',
        'module.exports.default = { Client };',
      ].join('\n'));
      writeFileSync(join(cjsClient, 'stdio.js'), [
        'const { spawn } = require("node:child_process");',
        'class StdioClientTransport {',
        '  constructor(opts) { this.opts = opts; this.pid = undefined; }',
        '  async open() {',
        '    this._child = spawn(process.execPath, ["-e", "setTimeout(()=>{},60000)"], { stdio: "ignore" });',
        '    this.pid = this._child.pid;',
        '  }',
        '  async close() {',
        '    if (!this._child) return;',
        '    const c = this._child; this._child = undefined;',
        '    const done = new Promise((r) => c.once("exit", r));',
        '    try { c.kill("SIGTERM"); } catch {}',
        '    await Promise.race([done, new Promise((r) => setTimeout(r, 1500).unref())]);',
        '    if (c.exitCode === null) { try { c.kill("SIGKILL"); } catch {} }',
        '  }',
        '}',
        'module.exports.StdioClientTransport = StdioClientTransport;',
        'module.exports.default = { StdioClientTransport };',
      ].join('\n'));

      // The old hard-coded subpath file must NOT exist on this real layout: if it
      // does, the control would pass without exercising the exports fix.
      cases.sdkLayoutHasNoLegacySubpath = !existsSync(join(sdkRoot, 'client/index.js'));
      let resolved = null;
      let resolveError = null;
      try { resolved = resolvePackagedSdk(root); } catch (error) { resolveError = String(error?.message ?? error); }
      const insideModules = resolved !== null
        && [resolved.clientPath, resolved.stdioPath].every((p) => {
          const rel = relative(join(root, 'mcp/node_modules'), p);
          return Boolean(rel) && !rel.startsWith('..') && !isAbsolute(rel);
        });
      cases.sdkResolvesThroughPackageExports = resolveError === null && insideModules
        && resolved.clientPath.includes(`${sep}dist${sep}`);

      const c = createOwnership();
      const client = createPublicClient({ runtime: { unpacked: root }, bridgeUrl: 'ws://127.0.0.1:1', token: 't', label: 'seam', ctx: c });
      let raised = null;
      try { await client.open(); } catch (error) { raised = error; }
      const r = await disposeOwned(c);
      cases.connectRejectClosesExactChild = raised !== null
        && String(raised?.message).includes('injected_connect_reject')
        && c.stdio.length === 1
        && c.stdio[0].settled === true
        && r.ok === true
        && r.unsettledChildren.length === 0;
      if (process.env.CRAWL_GUARD_DEBUG_SELFCHECK) {
        process.stderr.write(`DBG H ${JSON.stringify({ resolveError, resolved, raised: raised?.message ?? null, stdio: c.stdio.map((e) => ({ l: e.label, s: e.settled, a: e.attempted, note: e.settleNote })), ok: r.ok, unsettled: r.unsettledChildren, unresolved: r.unresolved })}\n`);
      }
      try { rmSync(root, { recursive: true, force: true }); } catch {}
    }

    // (8b) Containment: an SDK that only exists in an ANCESTOR node_modules must
    // never be silently borrowed and reported as packaged proof. Resolution is
    // rooted at the packaged mcp/package.json, so without the packaged dep the
    // strict resolver must fail instead of climbing to the ancestor copy.
    {
      const root = mkdtempSync(join(tmpdir(), 'oc-sdk-contain-'));
      const ancestorSdk = join(root, 'node_modules/@modelcontextprotocol/sdk');
      const ancestorClient = join(ancestorSdk, 'dist/esm/client');
      mkdirSync(ancestorClient, { recursive: true });
      mkdirSync(join(root, 'mcp'), { recursive: true });
      writeFileSync(join(root, 'mcp/package.json'), JSON.stringify({
        name: 'contain-mcp', version: '0.0.0', type: 'module',
      }));
      writeFileSync(join(ancestorSdk, 'package.json'), JSON.stringify({
        name: '@modelcontextprotocol/sdk', version: '1.32.1', type: 'module',
        exports: {
          './client/index.js': { require: './dist/cjs/client/index.js' },
          './client/stdio.js': { require: './dist/cjs/client/stdio.js' },
        },
      }));
      mkdirSync(join(ancestorSdk, 'dist/cjs/client'), { recursive: true });
      writeFileSync(join(ancestorSdk, 'dist/cjs/client/index.js'), 'module.exports.Client = class Client {};\n');
      writeFileSync(join(ancestorSdk, 'dist/cjs/client/stdio.js'), 'module.exports.StdioClientTransport = class StdioClientTransport {};\n');
      let escaped = null;
      let err = null;
      try { escaped = resolvePackagedSdk(root); } catch (error) { err = String(error?.message ?? error); }
      // The ancestor copy resolves via an ancestor walk, but it is outside
      // `<unpacked>/mcp/node_modules`, so the strict resolver must reject it
      // explicitly instead of reporting it as packaged proof.
      cases.sdkAncestorNotBorrowed = escaped === null
        && typeof err === 'string'
        && err.startsWith('sdk_resolution_escaped_packaged_node_modules:');
      try { rmSync(root, { recursive: true, force: true }); } catch {}
    }

    // (8c) The ACTUAL locally installed SDK through the same resolver: real
    // Client/StdioClientTransport constructors from the real package exports.
    // Rooted at this checkout's own mcp dir, which is an explicit runtime root,
    // never a borrowed global.
    {
      try {
        const local = resolvePackagedSdk(ROOT);
        const modClient = await import(pathToFileURL(local.clientPath).href);
        const modStdio = await import(pathToFileURL(local.stdioPath).href);
        cases.localSdkResolvesRealExports = typeof modClient.Client === 'function'
          && typeof modStdio.StdioClientTransport === 'function'
          && local.clientPath.includes(`${sep}node_modules${sep}@modelcontextprotocol${sep}sdk${sep}`);
      } catch (error) {
        cases.localSdkResolvesRealExports = false;
        cases.localSdkResolveError = String(error?.message ?? error);
      }
    }

    // (9) Real frame-tree and audit-join logic: a targetId that is not an actual
    // frame id must NOT count as linkage; a nullable frameId is accepted only
    // when the targetId join is actual; parentSessionId must resolve to an
    // actual parent audit record whose target join equals the real tree parent.
    {
      const tree = {
        frame: { id: 'MAIN', url: 'http://127.0.0.1/' },
        childFrames: [
          { frame: { id: 'CHILD1', url: 'http://localhost/' } },
          {
            frame: { id: 'CHILD2', url: 'http://127.0.0.1:1/' },
            childFrames: [{ frame: { id: 'GRAND1', url: 'http://127.0.0.3/' } }],
          },
        ],
      };
      const flat = flattenFrameTree(tree);
      cases.frameTreeParentEdges = flat.mainId === 'MAIN'
        && flat.parentOf.get('CHILD1') === 'MAIN'
        && flat.parentOf.get('GRAND1') === 'CHILD2';
      const childRecords = [{ targetId: 'CHILD2', frameId: null, parentSessionId: null }];
      const grandRecords = [{ targetId: 'GRAND1', frameId: 'GRAND1', parentSessionId: 'SESS-CHILD' }];
      const childJoin = targetFrameEvidence(childRecords, flat);
      const grandJoin = targetFrameEvidence(grandRecords, flat);
      cases.frameTreeRejectsBogusTarget = targetFrameEvidence([{ targetId: 'NOT-A-FRAME', frameId: null }], flat).kind === 'mismatch'
        && targetFrameEvidence([{ targetId: 'CHILD1', frameId: 'GRAND1' }], flat).kind === 'mismatch'
        && childJoin.kind === 'proven' && grandJoin.kind === 'proven';
      cases.frameTreeAcceptsTruthfulNullFrame = childJoin.proven === true;
      cases.frameTreeUnobservable = flattenFrameTree(null).mainId === null
        && targetFrameEvidence(grandRecords, null).kind === 'unobservable';
      const perSession = [
        { sessionId: 'SESS-CHILD', records: childRecords, parentSessionIds: [] },
        { sessionId: 'SESS-GRAND', records: grandRecords, parentSessionIds: ['SESS-CHILD'] },
      ];
      const targetEvidence = perSession.map((row) => ({
        sessionId: row.sessionId, ...targetFrameEvidence(row.records, flat),
      }));
      const parentEdges = parentEdgeEvidence(perSession, targetEvidence, flat);
      cases.parentSessionJoinUsesActualParentRecord = parentEdges[0].proven === true
        && parentEdges[1].proven === true
        && parentEdges[1].expectedParent === 'CHILD2';
      const wrongParent = parentEdgeEvidence(
        [{ sessionId: 'SESS-GRAND', records: grandRecords, parentSessionIds: ['SESS-MISSING'] }],
        [{ sessionId: 'SESS-GRAND', ...grandJoin }], flat,
      );
      cases.parentSessionJoinRejectsMissingRecord = wrongParent[0].kind === 'mismatch';
      const wrongEdge = parentEdgeEvidence(perSession,
        [{ sessionId: 'SESS-CHILD', ...childJoin }, { sessionId: 'SESS-GRAND', ...grandJoin }],
        { ...flat, parentOf: new Map([...flat.parentOf, ['GRAND1', 'MAIN']]) });
      cases.parentSessionJoinRejectsWrongTreeParent = wrongEdge[1].kind === 'mismatch';
    }

    // (9b) Exact-tab frame observer: the read is BOUND to the lease receipt tab
    // id and the exact fixture URL, merges only actually returned frame ids and
    // actual parent edges, and never turns an incomplete observation into an
    // actual mismatch. Envelopes below have the exact shape the extension-side
    // expression returns (`{tab,tabError,root,rootError,children[]}`).
    {
      const EXPECTED_URL = 'http://127.0.0.1:4321/p5';
      const CHILD_SESSION = 'AUDIT-CHILD-SESSION';
      const GRAND_SESSION = 'AUDIT-GRAND-SESSION';
      const envelope = (over = {}) => ({
        tab: { id: 4242, url: EXPECTED_URL },
        tabError: null,
        root: {
          frame: { id: 'MAIN', url: EXPECTED_URL },
          childFrames: [{ frame: { id: 'CHILD', url: 'http://localhost:9/child', parentId: 'MAIN' } }],
        },
        rootError: null,
        children: [
          {
            sessionId: CHILD_SESSION,
            tree: {
              frame: { id: 'CHILD', url: 'http://localhost:9/child' },
              childFrames: [{ frame: { id: 'GRAND', url: 'http://127.0.0.3:9/g', parentId: 'CHILD' } }],
            },
            error: null,
          },
        ],
        ...over,
      });
      const baseOpts = { tabId: 4242, expectedUrl: EXPECTED_URL, sessionIds: [CHILD_SESSION] };

      const bound = parseObserverFrameTree(envelope(), baseOpts);
      cases.observerBindsExactTabAndUrl = bound.probe.binding.tabIdMatches === true
        && bound.probe.binding.observedUrlMatches === true
        && bound.probe.rootObserved === true && bound.probe.complete === true;
      cases.observerMergesActualIdsAndEdges = bound.frameTree !== null
        && bound.frameTree.complete === true
        && JSON.stringify(bound.frameTree.all.slice().sort()) === JSON.stringify(['CHILD', 'GRAND', 'MAIN'])
        && bound.frameTree.mainId === 'MAIN'
        && bound.frameTree.parentOf.get('CHILD') === 'MAIN'
        && bound.frameTree.parentOf.get('GRAND') === 'CHILD'
        && bound.probe.conflicts.length === 0;
      // The evidence carries ids and edges only: no page data at any depth.
      cases.observerEvidenceStripsPageData = !/https?:\/\//.test(JSON.stringify({
        frames: bound.probe.frames, parentEdges: bound.probe.parentEdges, sessions: bound.probe.sessions,
      })) && !/"(url|title|origin|text|href)"/i.test(JSON.stringify(bound.probe.frames));

      const wrongTab = parseObserverFrameTree(envelope({ tab: { id: 9999, url: EXPECTED_URL } }), baseOpts);
      cases.observerRejectsWrongTabBinding = wrongTab.frameTree === null
        && wrongTab.treeError === 'tab_binding_mismatch'
        && wrongTab.probe.binding.tabIdMatches === false;
      // A prefix, suffix, extra query or a different fixture cannot stand in for
      // the leased page: the binding is exact equality, never startsWith().
      const nearUrls = [`${EXPECTED_URL}-other`, `${EXPECTED_URL}?x=1`, `${EXPECTED_URL}/child`, 'http://127.0.0.1:4321/p4'];
      cases.observerRejectsPrefixUrlSubstitution = nearUrls.every((url) => {
        const parsed = parseObserverFrameTree(envelope({ tab: { id: 4242, url } }), baseOpts);
        return parsed.frameTree === null && parsed.treeError === 'tab_url_mismatch';
      });
      const missingTabRead = parseObserverFrameTree(envelope({ tab: null, tabError: 'No tab with id: 4242.' }), baseOpts);
      cases.observerUnobservableWhenTabUnreadable = missingTabRead.frameTree === null
        && missingTabRead.probe.binding.tabGetError === 'No tab with id: 4242.';
      // Errors can echo a page URL; the evidence keeps the id/reason, never the
      // page address, and the redaction is applied in one place.
      const urlEcho = parseObserverFrameTree(envelope({
        tabError: 'No tab with id: 4242. Last known url: http://127.0.0.1:4321/p5',
        root: null, rootError: 'Cannot read http://127.0.0.1:4321/p5 (attached)',
        children: [{ sessionId: CHILD_SESSION, tree: null, error: 'Session http://localhost:9/child closed' }],
      }), baseOpts);
      cases.observerRedactsUrlsFromErrors = !/https?:\/\//.test(JSON.stringify(urlEcho.probe))
        && urlEcho.probe.binding.tabGetError.includes('[url]')
        && urlEcho.probe.sessions[0].error.includes('[url]');

      // Root-only view without the child response is INCOMPLETE: an absent audit
      // target must stay unobservable, while a present one still proves.
      const missingChild = parseObserverFrameTree(envelope({
        root: { frame: { id: 'MAIN', url: EXPECTED_URL } },
        children: [{ sessionId: CHILD_SESSION, tree: null, error: 'Session with given id not found.' }],
      }), baseOpts);
      const incompleteTarget = observedTargetEvidence([{ targetId: 'GRAND', frameId: null, parentSessionId: null }], missingChild);
      cases.observerIncompleteStaysUnobservable = missingChild.frameTree !== null
        && missingChild.frameTree.complete === false
        && missingChild.probe.unobservableReason === 'child_frame_tree_unavailable'
        && incompleteTarget.kind === 'unobservable'
        && incompleteTarget.observedKind === 'mismatch'
        && incompleteTarget.observedReason === 'target_id_not_in_actual_tree';
      cases.observerPresentIdProvesWithoutCompleteness = observedTargetEvidence(
        [{ targetId: 'MAIN', frameId: null, parentSessionId: null }], missingChild,
      ).kind === 'proven';
      // Complete observation of the same absent id is a REAL mismatch (NO_PASS),
      // never softened into INCONCLUSIVE.
      cases.observerCompleteAbsenceIsMismatch = bound.frameTree.complete === true
        && observedTargetEvidence(
          [{ targetId: 'NOT-IN-TREE', frameId: null, parentSessionId: null }], bound,
        ).kind === 'mismatch';
      cases.observerNoRootIsUnobservable = observedTargetEvidence(
        [{ targetId: 'MAIN', frameId: null }],
        parseObserverFrameTree(envelope({ root: null, rootError: 'Not attached to an active page.' }), baseOpts),
      ).kind === 'unobservable';

      // Two observed parents for one frame is an actual conflict, not a choice:
      // the frame keeps no parent and only unobservable parent evidence follows.
      const conflicting = parseObserverFrameTree(envelope({
        root: {
          frame: { id: 'MAIN', url: EXPECTED_URL },
          childFrames: [
            {
              frame: { id: 'CHILD', url: 'http://localhost:9/child', parentId: 'MAIN' },
              childFrames: [{ frame: { id: 'GRAND', url: 'http://127.0.0.3:9/g', parentId: 'MAIN' } }],
            },
          ],
        },
        children: [{ sessionId: CHILD_SESSION, tree: null, error: 'closed' }],
      }), baseOpts);
      cases.observerRejectsConflictingActualEdges = conflicting.probe.conflicts.length === 1
        && conflicting.probe.conflicts[0].frameId === 'GRAND'
        && conflicting.frameTree.parentOf.has('GRAND') === false;

      // The expression is the ONLY observation surface: no attach, no domain
      // enable, no resume, no navigation, no target enumeration.
      const expr = observerFrameTreeExpression(4242, [CHILD_SESSION]);
      cases.observerSurfaceIsReadOnly = expr.includes('chrome.tabs.get(tabId)')
        && expr.includes("'Page.getFrameTree'")
        && expr.includes('{ tabId, sessionId }')
        && !/Target\.|Page\.enable|Page\.navigate|runIfWaitingForDebugger|tabs\.update|tabs\.remove|Runtime\.evaluate/.test(expr);

      // Helper-level: duplicate audit sessions are queried once, and the fan-out
      // is hard-capped so a large audit cannot widen the observation.
      const previousObserver = ctxObserver;
      try {
        const seen = [];
        ctxObserver = {
          routes: ['stub_extension_worker'],
          evaluate: async (expression) => {
            seen.push(expression);
            return { route: 'stub_extension_worker', value: envelope() };
          },
        };
        const deduped = await readProbeFrameTree(4242, [CHILD_SESSION, CHILD_SESSION, '', null], EXPECTED_URL);
        cases.observerDedupesActualSessions = seen.length === 1
          && seen[0].includes(`["${CHILD_SESSION}"]`)
          && deduped.probe.complete === true
          && deduped.probe.route === 'stub_extension_worker';
        const many = await readProbeFrameTree(
          4242, Array.from({ length: 40 }, (_, i) => `S${i}`), EXPECTED_URL,
        );
        cases.observerCapsSessionFanout = seen.length === 2
          && many.probe.truncatedSessions === true
          && many.frameTree?.complete === false
          && many.probe.unobservableReason === 'observer_session_cap_exceeded';
        ctxObserver = {
          routes: ['stub_extension_worker'],
          evaluate: async () => { throw new Error('observer_routes_failed:stub_extension_worker:boom'); },
        };
        const failed = await readProbeFrameTree(4242, [CHILD_SESSION], EXPECTED_URL);
        cases.observerRouteFailureIsUnobservable = failed.frameTree === null
          && String(failed.treeError).startsWith('extension_observer_failed:')
          && failed.probe.complete === false;
      } finally {
        ctxObserver = previousObserver;
      }
    }

    // (10) Deadline reaches a real owned child wait: firing the deadline must
    // kill the exact spawned PID and leave the child settled, not merely reject
    // an awaiting promise while the process lives.
    {
      const c = createOwnership();
      c.work = mkdtempSync(join(tmpdir(), 'oc-crawl-guard-'));
      const found = await withTimeout('deadline-own-child', 5_000, () => new Promise((resolve) => {
        const probe = runOwnedCommand(c, {
          label: 'deadline-own-child',
          command: process.execPath,
          args: ['-e', 'setTimeout(()=>{},60000)'],
          cwd: c.work,
          timeoutMs: 60_000,
        });
        setTimeout(() => fireAbort('deadline_exceeded'), 300);
        probe.then(resolve, () => resolve({ cancelled: false }));
      }));
      const pid = c.children[0]?.pid;
      const gone = await settlePid(pid, 4_000);
      cases.deadlineCancelsOwnedChild = found?.cancelled === true && gone === 'gone';
      const r = await disposeOwned(c);
      cases.deadlineOwnedChildCleanup = r.ok === true && r.unsettledChildren.length === 0 && !existsSync(c.work);
      abortCtl.fired = false;
      abortCtl.reason = null;
      result.statusReasons.length = 0;
    }

    // (11) Deadline reaches a real HTTP debug read: fire the deadline while a
    // loopback server holds the response open, and require the AbortController
    // path to reject without leaving the request/teardown hanging.
    {
      const c = createOwnership();
      const server = createServer((_req, _res) => { /* never answers */ });
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const port = server.address().port;
      const started = Date.now();
      let rejected = false;
      const pending = fetchDebugJson(`http://127.0.0.1:${port}/json/version`, 60_000);
      setTimeout(() => fireAbort('deadline_exceeded'), 200);
      try { await pending; } catch (error) { rejected = error instanceof DeadlineError || error?.name === 'AbortError'; }
      const elapsed = Date.now() - started;
      const closed = await new Promise((resolve) => server.close(() => resolve(true)));
      cases.deadlineCancelsHttpDebugRead = rejected === true && elapsed < 3_000;
      cases.httpDebugServerClosed = closed === true;
      const r = await disposeOwned(c);
      cases.httpDeadlineCleanup = r.ok === true;
      abortCtl.fired = false;
      abortCtl.reason = null;
      result.statusReasons.length = 0;
    }

    // (12) Actual citation module payload shape: the real citation reader
    // must produce {obsId,citations:[{quote,start,end}]} with no top-level text,
    // and the harness's retained-side predicate must accept exactly that shape.
    {
      try {
        const citationModule = await import(pathToFileURL(join(ROOT, 'mcp', 'src', 'citation.mjs')).href);
        const obsId = `o1.${'a'.repeat(22)}`;
        const reader = citationModule.createCitationReader({
          store: {
            get: (id) => (id === obsId
              ? {
                ok: true,
                record: {
                  obsId, text: 'hello world', url: 'http://fixture/', origin: 'http://fixture',
                  observedAt: 1, extractor: 'snapshot',
                },
              }
              : { ok: false, error: { code: 'E_OBS_UNAVAILABLE' } }),
          },
        });
        const cited = reader.cite({ obsId, spans: [{ start: 0, end: 5 }] });
        cases.actualCitationPayloadShape = citationPayloadRetained(cited, obsId) === true
          && Array.isArray(cited.citations) && cited.citations.length === 1
          && typeof cited.citations[0]?.quote === 'string' && cited.citations[0].quote.length > 0
          && !Object.prototype.hasOwnProperty.call(cited, 'text');
      } catch (error) {
        cases.actualCitationPayloadShape = false;
        cases.actualCitationPayloadError = String(error?.message ?? error);
      }
    }

    // (13) Actual npm CLI ownership: the resolver must find the real
    // npm-cli.js under this Node install, and a real owned child spawned through
    // `node <npm-cli.js> --version` must settle after its exact PID is killed.
    {
      try {
        const npmCli = resolveNpmCli();
        cases.npmCliResolved = typeof npmCli === 'string' && existsSync(npmCli);
        const c = createOwnership();
        const installed = await runOwnedCommand(c, {
          label: 'npm-cli-version',
          command: process.execPath,
          args: [npmCli, '--version'],
          cwd: ROOT,
          timeoutMs: 20_000,
        });
        const r = await disposeOwned(c);
        cases.npmCliDirectChildSettles = installed.status === 0
          && installed.cancelled === false
          && installed.timedOut === false
          && r.ok === true
          && r.unsettledChildren.length === 0;
      } catch (error) {
        cases.npmCliResolved = false;
        cases.npmCliDirectChildSettles = false;
        cases.npmCliError = String(error?.message ?? error);
      }
    }

    // (14) Audit schema alignment: the accepted eight-field record (including
    // parentSessionId) is accepted; the old seven-field record is rejected as
    // unobservable, never silently defaulted to null.
    {
      const base = {
        seq: 1, phase: 'root_enable_ack', sessionId: null, frameId: null, targetId: null,
        parentId: null, attachEpoch: 1,
      };
      const status = (audit) => ({ ok: true, status: 'active', audit, truncated: false });
      cases.auditEightFieldAccepted = auditProblem(status([{ ...base, parentSessionId: null }])) === null;
      cases.auditSevenFieldRejected = auditProblem(status([base])) === 'audit_parent_session_missing';
      cases.auditParentSessionInvalidRejected = auditProblem(status([{ ...base, parentSessionId: '' }])) === 'audit_parent_session_invalid';
      // A real ROOT document_deny (sessionId:null) is a valid eight-field record;
      // the audit gate must not reject it for being null.
      cases.auditRootDocumentDenyAccepted = auditProblem(status([
        { ...base, parentSessionId: null },
        { ...base, seq: 2, phase: 'document_deny', parentSessionId: null },
      ])) === null;
    }

    // (14b) ROOT-EMITTER denial attribution (P1/P2/P3). The real root transport
    // emits `document_deny` with sessionId:null because `acquire()` is called
    // without `sessionId` and `fetch-arbiter` notifies `session: session ?? null`;
    // `root_enable_ack` is appended with sessionId:null on the same epoch before
    // navigation. These controls prove the predicate accepts exactly that and
    // rejects every weaker shape (missing/undefined/empty, no root ACK, ACK after
    // the deny, epoch drift, or a root record claiming a parent session).
    {
      const rec = (over) => ({
        seq: 1, phase: 'root_enable_ack', sessionId: null, frameId: null, targetId: null,
        parentId: null, parentSessionId: null, attachEpoch: 1, ...over,
      });
      const rootDeny = rec({ seq: 2, phase: 'document_deny' });
      const rootAudit = [rec({}), rootDeny];
      const rootIssuer = denialIssuer(rootAudit, rootDeny);
      cases.rootDenialAttributedToRootTransport = rootIssuer.ok === true
        && rootIssuer.kind === 'root_transport'
        && rootIssuer.sessionId === null
        && rootIssuer.ackPhase === 'root_enable_ack'
        && rootIssuer.ackSeq === 1
        && rootIssuer.attachEpoch === 1;
      // Evidence control for the regression this fix addresses: the previous
      // string-only rule rejected the REAL root denial (sessionId null), which is
      // why P1/P2/P3 reported denialRecordedWithIssuingSession/issuingSessionNamed
      // false against a correct product. It must therefore be true.
      cases.stringOnlyRuleRejectsRealRootDenial = (typeof rootDeny.sessionId === 'string') === false;

      // A record that does not carry sessionId at all is missing evidence, not a
      // null (root) result. Two distinct negatives: absent property, and
      // present-but-undefined.
      const noField = { ...rootDeny };
      delete noField.sessionId;
      cases.denialMissingSessionFieldRejected = denialIssuer([rec({}), noField], noField).kind
        === 'session_id_missing';
      cases.denialUndefinedSessionRejected = denialIssuer([rec({})], { ...rootDeny, sessionId: undefined }).kind
        === 'session_id_invalid';
      cases.denialEmptySessionRejected = denialIssuer([rec({})], { ...rootDeny, sessionId: '' }).kind
        === 'session_id_invalid';
      cases.denialNullWithoutRootAckRejected = denialIssuer([rootDeny], rootDeny).kind === 'root_ack_missing';
      cases.denialRootAckAfterDenyRejected = denialIssuer(
        [{ ...rec({ seq: 5 }) }, rootDeny], rootDeny,
      ).kind === 'root_ack_not_before_deny';
      cases.denialRootEpochDriftRejected = denialIssuer(
        [rec({ attachEpoch: 2 }), rootDeny], rootDeny,
      ).kind === 'root_epoch_mismatch';
      cases.denialRootWithParentSessionRejected = denialIssuer(
        [rec({}), { ...rootDeny, parentSessionId: 'SESS-OTHER' }], { ...rootDeny, parentSessionId: 'SESS-OTHER' },
      ).kind === 'root_with_parent_session';
      {
        // A root-looking denial whose record omits parentSessionId entirely is
        // unobservable, never accepted as root.
        const noParentField = { ...rootDeny };
        delete noParentField.parentSessionId;
        cases.denialRootMissingParentFieldRejected = denialIssuer([rec({}), noParentField], noParentField).kind
          === 'root_parent_session_missing';
      }

      // CHILD path stays strict: a real non-empty session id AND that session's
      // own child ACK, before the deny, on the same epoch.
      const childDeny = rec({ seq: 4, phase: 'document_deny', sessionId: 'SESS-CHILD', parentSessionId: null });
      const childAudit = [
        rec({}),
        rec({ seq: 2, phase: 'child_autoattach_ack', sessionId: 'SESS-CHILD' }),
        rec({ seq: 3, phase: 'child_enable_ack', sessionId: 'SESS-CHILD' }),
        childDeny,
      ];
      const childIssuer = denialIssuer(childAudit, childDeny);
      cases.childDenialAttributedToChildSession = childIssuer.ok === true
        && childIssuer.kind === 'child_session'
        && childIssuer.sessionId === 'SESS-CHILD'
        && childIssuer.ackPhase === 'child_enable_ack';
      cases.childDenialWithoutChildAckRejected = denialIssuer(
        [rec({})], childDeny,
      ).kind === 'child_ack_missing';
      cases.childDenialAckAfterDenyRejected = denialIssuer(
        [rec({}), rec({ seq: 9, phase: 'child_enable_ack', sessionId: 'SESS-CHILD' })], childDeny,
      ).kind === 'child_ack_missing';
      cases.childDenialEpochDriftRejected = denialIssuer(
        [rec({}), rec({ seq: 2, phase: 'child_enable_ack', sessionId: 'SESS-CHILD', attachEpoch: 7 })], childDeny,
      ).kind === 'child_ack_missing';
      // A child ACK for a DIFFERENT session never attributes this deny.
      cases.childDenialOtherSessionAckRejected = denialIssuer(
        [rec({}), rec({ seq: 2, phase: 'child_enable_ack', sessionId: 'SESS-OTHER' })], childDeny,
      ).kind === 'child_ack_missing';
      cases.denialNonDenyRecordRejected = denialIssuer(rootAudit, rootAudit[0]).kind === 'missing_record';
    }

    // (14c) P7 receipt settlement + canonical absence sweep. Settling a known
    // receipt is allowed ONLY on full positive proof (canonical absence + closed
    // journal twice + own lease gone). Everything else keeps the receipt, and an
    // unreadable tab list is `unknown`, never `absent`.
    {
      const list = (rows) => ({ ok: true, transportOk: true, data: { tabs: rows } });
      const absentList = list([{ tabId: 999, title: 'other' }]);
      const presentList = list([{ tabId: 7, title: 'mine' }, { tabId: 999 }]);
      cases.tabAbsenceVerdicts = tabListVerdict(absentList, 7) === 'absent'
        && tabListVerdict(presentList, 7) === 'present'
        && tabListVerdict({ ok: false, transportOk: false }, 7) === 'unknown'
        && tabListVerdict({ ok: true, transportOk: false, data: { tabs: [] } }, 7) === 'unknown'
        && tabListVerdict({ ok: true, transportOk: true, data: {} }, 7) === 'unknown';

      const proof = {
        tabAbsence: 'absent', endedStatus: 'closed', endedIdempotentStatus: 'closed', ownLeaseGone: true,
      };
      cases.receiptRetiresOnFullProof = receiptCanRetire(proof) === true;
      // Fail-closed on every partial shape: a present or unknown tab, a journal
      // that never closed or closed only once, and a surviving lease.
      cases.receiptKeepsOnPresentOrUnknownTab = receiptCanRetire({ ...proof, tabAbsence: 'present' }) === false
        && receiptCanRetire({ ...proof, tabAbsence: 'unknown' }) === false;
      cases.receiptKeepsOnUnclosedJournal = receiptCanRetire({ ...proof, endedStatus: 'changed' }) === false
        && receiptCanRetire({ ...proof, endedIdempotentStatus: null }) === false;
      cases.receiptKeepsOnSurvivingLease = receiptCanRetire({ ...proof, ownLeaseGone: false }) === false
        && receiptCanRetire({ ...proof, ownLeaseGone: null }) === false;

      // Sweep plan: the exact real failure shape (receipt tracked, tab already
      // gone -> previous sweep re-closed it and reported tabs:not-closed) must
      // settle instead of re-closing. Live tabs still get a close attempt, and an
      // unknown list keeps EVERY tab in the attempt set.
      const settledPlan = sweepPlan(absentList, [7]);
      cases.sweepSettlesAlreadyAbsentTab = settledPlan.settle.length === 1
        && settledPlan.settle[0] === 7 && settledPlan.attempt.length === 0;
      const livePlan = sweepPlan(presentList, [7]);
      cases.sweepAttemptsLiveTab = livePlan.settle.length === 0 && livePlan.attempt.length === 1;
      const unknownPlan = sweepPlan({ ok: false, transportOk: false }, [7]);
      cases.sweepUnknownListFailsClosed = unknownPlan.settle.length === 0 && unknownPlan.attempt.length === 1;
      const mixedPlan = sweepPlan(presentList, [7, 42]);
      cases.sweepMixedSettlesOnlyAbsent = mixedPlan.settle.length === 1
        && mixedPlan.settle[0] === 42 && mixedPlan.attempt.length === 1 && mixedPlan.attempt[0] === 7;
      // Settlement is per-id from the list content, never a blanket clear just
      // because a list was read: an id the list still shows is attempted even
      // when other ids in the same plan are settled.
      const perIdPlan = sweepPlan(list([{ tabId: 7 }]), [7, 8, 9]);
      cases.sweepSettlesPerIdNotBlanket = perIdPlan.settle.length === 2
        && perIdPlan.settle.includes(8) && perIdPlan.settle.includes(9)
        && perIdPlan.attempt.length === 1 && perIdPlan.attempt[0] === 7;
    }

    // (14d) PUBLIC FIXTURE READINESS precondition. The public path must refuse to
    // run A/B observation until both the tabs_open load verdict and a real
    // fixture text wait are observed. These controls pin the exact reasons so a
    // future run cannot silently drop the precondition and report an ambiguous
    // first-capture refusal again.
    {
      const openedOk = { ok: true, transportOk: true, data: { timedOut: false, waitedMs: 40 } };
      const waitedOk = { ok: true, transportOk: true, data: { elapsedMs: 30 } };
      cases.fixtureReadyAcceptsObservedState = fixtureReadyVerdict({ opened: openedOk, waited: waitedOk }).ok === true;
      cases.fixtureReadyRejectsTabsOpenTimeout = fixtureReadyVerdict({
        opened: { ok: true, transportOk: true, data: { timedOut: true } }, waited: waitedOk,
      }).reason === 'tabs_open_timed_out';
      cases.fixtureReadyRejectsMissingTextWait = fixtureReadyVerdict({ opened: openedOk, waited: null }).reason
        === 'fixture_wait_not_run';
      cases.fixtureReadyRejectsTextTimeout = fixtureReadyVerdict({
        opened: openedOk, waited: { ok: false, transportOk: true, code: 'E_TIMEOUT', data: {} },
      }).reason === 'fixture_text_not_ready';
      cases.fixtureReadyRejectsTransportFailure = fixtureReadyVerdict({
        opened: openedOk, waited: { ok: false, transportOk: false, data: {} },
      }).reason === 'fixture_text_not_ready';
      cases.fixtureReadyRejectsFailedTabsOpen = fixtureReadyVerdict({
        opened: { ok: false, transportOk: false, data: {} }, waited: waitedOk,
      }).reason === 'tabs_open_failed';

      // The diagnostic snapshot projection must expose identity shape ONLY: no
      // text, URL, title, frame/loader/target ids, or token can reach evidence.
      const unsafe = {
        ok: true,
        transportOk: true,
        data: {
          url: 'http://127.0.0.1:1/secret-path?token=SENTINEL',
          title: 'SENTINEL_TITLE',
          text: 'SENTINEL_TEXT',
          observation: {
            revision: '1:2:3:4',
            identity: {
              mode: 'proven',
              revision: '1:2:3:4',
              main: { frameId: 'SENTINEL_FRAME', loaderId: 'SENTINEL_LOADER', attachEpoch: 1, session: 'root' },
              frames: { SENTINEL_FRAME: { frameId: 'SENTINEL_FRAME' } },
            },
          },
        },
      };
      const projected = fixtureSnapshotEvidence(unsafe);
      const serialized = JSON.stringify(projected);
      cases.fixtureSnapshotProjectsIdentityOnly = projected.ok === true
        && projected.identityMode === 'proven'
        && projected.revisionPresent === true
        && projected.revisionMatch === true
        && projected.mainFramePresent === true
        && !/SENTINEL/.test(serialized)
        && !/"text"|"url"|"title"|frameId|loaderId|token/i.test(serialized);
      // Unstable identity (the first-capture shape) is reported as such, never
      // promoted to proven, and a revision mismatch is visible.
      const unstable = fixtureSnapshotEvidence({
        ok: true,
        transportOk: true,
        data: { observation: { revision: '1:2:3:4', identity: { mode: 'unstable', revision: '1:2:3:9', main: null } } },
      });
      cases.fixtureSnapshotReportsUnstable = unstable.identityMode === 'unstable'
        && unstable.revisionPresent === true
        && unstable.revisionMatch === false
        && unstable.mainFramePresent === false;
      cases.fixtureSnapshotReportsFailure = fixtureSnapshotEvidence({ ok: false, transportOk: false, data: null }).ok === false;
    }

    // (15) REAL CLI settlement: a separate `node` process that loads the real
    // packaged bridge, starts a server bridge plus an owned client-mode bridge
    // child, then returns from top-level await must EXIT BY ITSELF. This is the
    // only honest proof of CLI settlement; an in-process timer check is not.
    {
      const work = mkdtempSync(join(tmpdir(), 'oc-crawl-guard-'));
      try {
        const run = await runLivenessChild(join(ROOT, 'mcp', 'src', 'bridge.js'), work, 'isolated', 30_000);
        const ev = run.evidence ?? {};
        cases.realCliSettlesAfterOwnedBridgeShutdown = run.exitedNaturally === true
          && run.exitCode === 0
          && ev.serverMode === 'server'
          && ev.clientMode === 'client'
          && ev.clientSettled === true
          && run.pidState === 'gone';
        cases.realCliSettlementEvidence = {
          exitedNaturally: run.exitedNaturally,
          elapsedMs: run.elapsedMs,
          exitCode: run.exitCode,
          signalCode: run.signalCode,
          pidState: run.pidState,
          evidence: ev,
        };
      } catch (error) {
        cases.realCliSettlesAfterOwnedBridgeShutdown = false;
        cases.realCliSettlementError = String(error?.message ?? error);
      } finally {
        try { rmSync(work, { recursive: true, force: true }); } catch {}
      }
    }

    // (16) Signal termination is settlement. A real child killed by signal
    // reports `exitCode === null` / `signalCode === 'SIGTERM'`, which the old
    // `exitCode !== null` rule misreported as `chrome:alive` while the process
    // table was already empty. Also proves the work dir is then removable.
    {
      const c = createOwnership();
      c.work = mkdtempSync(join(tmpdir(), 'oc-crawl-guard-'));
      c.profile = join(c.work, 'profile');
      const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { stdio: 'ignore' });
      c.browser = child;
      c.browserSend = { send: async () => { throw new Error('no debugger'); } };
      const r = await disposeOwned(c);
      cases.signalTerminationCountsAsSettlement = r.chromeExited === true
        && r.chromeExit?.exitCode === null
        && (r.chromeExit?.signalCode === 'SIGTERM' || r.chromeExit?.pidState === 'gone')
        && r.unresolved.every((u) => !u.startsWith('chrome:'))
        && r.profileRemoved === true
        && !existsSync(c.work);
      try { child.kill('SIGKILL'); } catch {}
      try { rmSync(c.work, { recursive: true, force: true }); } catch {}
    }

    // (17) A closed debugger socket must not leave request timers armed: those
    // timers keep the event loop alive after teardown and mask settlement.
    // Uses a REAL packaged bridge server as the never-answering peer.
    {
      const reserve = createServer();
      reserve.listen(0, '127.0.0.1');
      await once(reserve, 'listening');
      const port = reserve.address().port;
      await new Promise((r) => reserve.close(r));
      const prevPort = process.env.OPENCODE_CHROME_PORT;
      const prevToken = process.env.OPENCODE_CHROME_TOKEN;
      process.env.OPENCODE_CHROME_PORT = String(port);
      process.env.OPENCODE_CHROME_TOKEN = 'socket-close-probe';
      let bridge = null;
      const sockets = [];
      try {
        const mod = await import(pathToFileURL(join(ROOT, 'mcp', 'src', 'bridge.js')).href);
        bridge = await mod.startBridge();
        const conn = await connectDebugger(`ws://127.0.0.1:${port}`, sockets);
        // `no-such-method` with an id is silently dropped by the real server.
        const pendingCall = conn.send('Never.answers', {}, 30_000)
          .then(() => 'resolved', (e) => String(e?.message ?? e));
        conn.socket.close();
        const settled = await Promise.race([pendingCall, sleepRaw(2_000).then(() => 'still-pending')]);
        cases.closedSocketClearsPendingCalls = settled !== 'still-pending';
      } catch (error) {
        cases.closedSocketClearsPendingCalls = false;
        cases.closedSocketClearsPendingCallsError = String(error?.message ?? error);
      } finally {
        for (const s of sockets) { try { s.close(); } catch {} }
        try { await bridge?.stop?.(); } catch {}
        if (prevPort === undefined) delete process.env.OPENCODE_CHROME_PORT;
        else process.env.OPENCODE_CHROME_PORT = prevPort;
        if (prevToken === undefined) delete process.env.OPENCODE_CHROME_TOKEN;
        else process.env.OPENCODE_CHROME_TOKEN = prevToken;
      }
    }

    // (18) Worker identity discovery must be exact-id based, retry transient
    // contexts, and never accept a name-only or invalid-manifest claim.
    //
    // These controls use the ACTUAL `Runtime.evaluate` response envelope that
    // `connectDebugger().send()` resolves, i.e. `{result:{type,value,...},
    // exceptionDetails?}`. An earlier version of this control fed the helper the
    // unwrapped `{value}` object, so it passed while production never could.
    {
      const expected = { name: 'OpenCode Browser Control', version: '2.43.0' };
      const ready = { ready: true, name: expected.name, version: expected.version, href: 'chrome-extension://own/background.js' };
      const remote = (value) => ({ result: { type: 'object', value } });
      // The real observed transient: empty execution context. `chrome` is not
      // defined, so evaluate throws and CDP returns exceptionDetails plus an
      // error RemoteObject with no `value`.
      const transient = {
        result: {
          type: 'object', subtype: 'error', className: 'ReferenceError',
          description: 'ReferenceError: chrome is not defined\n    at <anonymous>:1:9',
        },
        exceptionDetails: {
          exceptionId: 1, text: 'Uncaught', lineNumber: 0, columnNumber: 8,
          exception: {
            type: 'object', subtype: 'error', className: 'ReferenceError',
            description: 'ReferenceError: chrome is not defined\n    at <anonymous>:1:9',
          },
        },
      };

      cases.workerIdentityAcceptsRealEnvelope = workerIdentityProblem(remote(ready), expected) === null;
      // A transient empty execution context must be a retry, never a permanent
      // identity decision and never accepted as ours.
      cases.workerIdentityTransientIsNotIdentity = workerIdentityProblem(transient, expected) === 'worker_context_unavailable';
      cases.workerIdentityForeignRejected = workerIdentityProblem(
        remote({ ...ready, name: 'Some Other Extension' }), expected,
      ) === 'worker_name_mismatch';
      cases.workerIdentityVersionRejected = workerIdentityProblem(
        remote({ ...ready, version: '0.0.0' }), expected,
      ) === 'worker_version_mismatch';
      cases.workerIdentityNotReadyRejected = workerIdentityProblem(remote({ ...ready, ready: false }), expected)
        === 'worker_runtime_not_ready';
      // Shape contract: the caller must pass the raw CDP envelope. An unwrapped
      // `{value}` (the old, vacuous control shape) is rejected, so a future
      // drift cannot silently restore the false negative.
      cases.workerIdentityRequiresRawEnvelope = workerIdentityProblem({ value: ready }, expected)
        === 'worker_remote_object_missing';
      cases.workerIdentityMissingEnvelopeRejected = workerIdentityProblem(undefined, expected)
        === 'worker_evaluate_missing';

      // Invalid-manifest negative control, read from a REAL manifest file with
      // the same parse the launch path uses. A foreign/broken packaged manifest
      // can never be satisfied by our own live worker identity.
      const manifestDir = mkdtempSync(join(tmpdir(), 'oc-crawl-guard-'));
      try {
        writeFileSync(join(manifestDir, 'manifest.json'), JSON.stringify({ name: 'Some Other Extension', version: '9.9.9' }));
        const wrongExpected = JSON.parse(readFileSync(join(manifestDir, 'manifest.json'), 'utf8'));
        cases.workerIdentityWrongManifestRejected = workerIdentityProblem(remote(ready), wrongExpected)
          === 'worker_name_mismatch';
        writeFileSync(join(manifestDir, 'manifest.json'), JSON.stringify({ background: { service_worker: 'background.js' } }));
        const namelessExpected = JSON.parse(readFileSync(join(manifestDir, 'manifest.json'), 'utf8'));
        cases.workerIdentityInvalidManifestRejected = workerIdentityProblem(remote(ready), namelessExpected)
          === 'expected_manifest_name_missing';
      } finally {
        try { rmSync(manifestDir, { recursive: true, force: true }); } catch {}
      }
    }

    // (19) Evidence must never carry the pairing token. The real
    // `oc:set-config` handler returns `{ok:true, config:<full normalized config>,
    // downloads}` and that normalized config contains the generated token, so
    // storing the reply verbatim would print a live secret. These controls use
    // the ACTUAL reply shape, and the projection is what the live path stores.
    {
      const SENTINEL = 'SENTINEL_TOKEN_8f3a2c19d7';
      const ack = {
        ok: true,
        config: {
          bridgeUrl: 'ws://127.0.0.1:45678', token: SENTINEL,
          allowRawCdp: false, autoDismissDialogs: false, autoAllowDownloads: true,
          traceEnabled: true, preventFocusSteal: true, focusPolicy: 'smart',
          agentWindowIsolation: false, reuseExistingTab: true, heartbeatMs: 20000,
        },
        downloads: { ok: true, setting: 'allow', pattern: '<all_urls>' },
      };
      const projected = configAckEvidence(ack);
      const serialized = JSON.stringify(projected);
      cases.setConfigEvidenceDropsToken = !serialized.includes(SENTINEL) && !/"token"/i.test(serialized);
      cases.setConfigEvidenceKeepsAck = projected.ok === true
        && projected.appliedBridgeUrl === 'ws://127.0.0.1:45678'
        && projected.downloadsOk === true;

      // Serialize the REAL result.launch construction, success AND failure, with
      // the actual ack shape planted inside. This is the exact object that
      // reaches the final JSON line, so a leak cannot survive in a path this
      // control does not cover.
      const successLaunch = JSON.stringify(launchEvidence({
        ok: true,
        debug: {
          configEvidence: { route: 'product_set_config', productSetConfig: projected, appliedUrl: 'ws://127.0.0.1:45678' },
          pairing: { route: 'product_set_config', browserId: 'oc1', attempts: 2 },
          workerAttempts: [],
        },
      }));
      const failureLaunch = JSON.stringify(launchEvidence({
        ok: false, reason: 'extension_config_failed',
        debug: { configEvidence: { route: null, productSetConfig: projected }, workerUrl: 'chrome-extension://own/background.js' },
      }));
      cases.launchEvidenceSuccessDropsToken = !successLaunch.includes(SENTINEL) && !/"token"/i.test(successLaunch);
      cases.launchEvidenceFailureDropsToken = !failureLaunch.includes(SENTINEL) && !/"token"/i.test(failureLaunch);
      // ...and it must still carry the configuration proof, so the fix is a
      // projection, not a silent drop of the evidence.
      cases.launchEvidenceKeepsAppliedUrl = successLaunch.includes('ws://127.0.0.1:45678')
        && successLaunch.includes('product_set_config');

      // A failing reply may carry a message that echoes config values; only a
      // static code shape may survive.
      const failed = configAckEvidence({
        ok: false, error: { code: 'E_BAD_ARGS', message: `bad config ${SENTINEL}` },
        config: { bridgeUrl: 'ws://127.0.0.1:1', token: SENTINEL },
      });
      const failedSerialized = JSON.stringify(failed);
      cases.setConfigEvidenceFailedDropsToken = !failedSerialized.includes(SENTINEL);
      cases.setConfigEvidenceFailedKeepsCode = failed.ok === false && failed.errorCode === 'E_BAD_ARGS';
      // A free-form string never becomes an error code.
      cases.setConfigEvidenceRejectsFreeTextCode = configAckEvidence({ ok: false, error: SENTINEL }).errorCode === null;
    }

    // (20) Worker discovery handshake ORDER. OBSERVED (Chrome 157, isolated
    // owned profile; two real startup attempts): an auto-attached worker that was
    // already running evaluated successfully, while the exact un-resumed target's
    // FIRST command was never answered, the socket ran to timeout, Chrome emitted
    // `Inspector.targetCrashed`, and the target disappeared from `/json/list`.
    // INFERENCE, NOT OBSERVED: that the target was paused before its first
    // statement, and that `Runtime.runIfWaitingForDebugger` after `Runtime.enable`
    // is what resumed it. A later real run performing this handshake and retrying
    // reached worker identity and the config/bridge-connected stage, but no log
    // records the pause state. This control therefore models the ORDERING the
    // harness enforces so it cannot silently regress to the failing shape; it is
    // not proof of the inferred cause.
    {
      const expected = { name: 'OpenCode Browser Control', version: '2.43.0' };
      const ready = { ready: true, name: expected.name, version: expected.version, href: 'chrome-extension://own/background.js' };
      const fakeWorker = ({ waiting }) => {
        const state = { waiting, order: [], crashed: false };
        return {
          state,
          async send(method) {
            state.order.push(method);
            if (method === 'Runtime.enable') return {};
            if (method === 'Runtime.runIfWaitingForDebugger') {
              state.waiting = false;
              return {};
            }
            if (method === 'Runtime.evaluate') {
              if (state.waiting) {
                state.crashed = true;
                throw new Error('CDP_TIMEOUT Runtime.evaluate');
              }
              return { result: { type: 'object', value: ready } };
            }
            throw new Error(`unexpected ${method}`);
          },
        };
      };

      // The failing shape that produced the real INCONCLUSIVE run: evaluate
      // first, no handshake.
      const broken = fakeWorker({ waiting: true });
      let brokenError = null;
      try {
        await broken.send('Runtime.evaluate', { expression: 'identity', returnByValue: true });
      } catch (error) { brokenError = String(error?.message ?? error); }
      cases.workerHandshakeOrderMatters = brokenError === 'CDP_TIMEOUT Runtime.evaluate' && broken.state.crashed === true;

      // The fixed shape: handshake first, then the real identity predicate must
      // accept the envelope on the resumed target. This goes through the SAME
      // function the discovery loop calls, so deleting the handshake call (not
      // just the helper) makes this control fail.
      const fixed = fakeWorker({ waiting: true });
      let fixedProbe = null;
      let fixedError = null;
      try { fixedProbe = await probeWorkerIdentity(fixed, expected); } catch (error) { fixedError = String(error?.message ?? error); }
      cases.workerHandshakeEnablesBeforeResume = fixedProbe !== null
        && fixedProbe.handshake.enable === 'ok'
        && fixedProbe.handshake.resume === 'ok'
        && fixed.state.order[0] === 'Runtime.enable'
        && fixed.state.order[1] === 'Runtime.runIfWaitingForDebugger'
        && fixed.state.order[2] === 'Runtime.evaluate';
      cases.workerHandshakeResumesBeforeIdentity = fixedError === null
        && fixedProbe?.problem === null
        && fixed.state.crashed === false;

      // A target that was NOT waiting must still be usable: the resume command
      // is a documented no-op and the identity evaluate still answers.
      const alreadyRunning = fakeWorker({ waiting: false });
      let runningProbe = null;
      let runningError = null;
      try { runningProbe = await probeWorkerIdentity(alreadyRunning, expected); } catch (error) { runningError = String(error?.message ?? error); }
      cases.workerHandshakeSafeWhenNotWaiting = runningError === null
        && runningProbe?.handshake.enable === 'ok'
        && runningProbe?.handshake.resume === 'ok'
        && runningProbe?.problem === null;

      // A transiently empty context must still be a RETRY, not an identity
      // result: the handshake must not turn a real transient into a pass.
      cases.workerHandshakeKeepsTransientRetry = workerIdentityProblem({
        result: { type: 'object', subtype: 'error', className: 'ReferenceError', description: 'ReferenceError: chrome is not defined' },
        exceptionDetails: { text: 'Uncaught', exception: { description: 'ReferenceError: chrome is not defined' } },
      }, expected) === 'worker_context_unavailable';
    }

    // (21) The pairing poll must await the REAL async `Bridge.listBrowsers`.
    // The actual method is `async listBrowsers()`, so even its server branch
    // returns a Promise; calling it without `await` yields that Promise, never
    // the browsers array, and the pairing loop then never matches an identity
    // (the real run reported `extension_not_paired` with 0 cases). This control
    // calls the ACTUAL method on a server-mode contract object and asserts both
    // shapes: unawaited is a Promise (old call fails), awaited is the array.
    // Limitation: it proves the method contract, not that this file's call site
    // is the one under test; the call-site fix is a single `await`.
    {
      try {
        const mod = await import(pathToFileURL(join(ROOT, 'mcp', 'src', 'bridge.js')).href);
        const browsers = [{ id: 'oc-real-contract', label: 'real' }];
        const host = { mode: 'server', browsers: () => browsers };
        const unawaited = mod.Bridge.prototype.listBrowsers.call(host);
        const awaited = await mod.Bridge.prototype.listBrowsers.call(host);
        cases.pairingPollAwaitsListBrowsers = unawaited !== null
          && typeof unawaited?.then === 'function'
          && Array.isArray(unawaited) === false
          && Array.isArray(awaited) === true
          && awaited.length === 1
          && awaited[0]?.id === 'oc-real-contract';
      } catch (error) {
        cases.pairingPollAwaitsListBrowsers = false;
        cases.pairingPollAwaitsListBrowsersError = String(error?.message ?? error);
      }
    }

    out.steps.probeFailure = cases;
  }

  const report = await disposeOwned(ctx);
  out.cleanup = report;
  const fixturesOk = out.steps.fixtures ? out.steps.fixtures.fixtureSelfCheck?.ok === true : true;
  const deadlineOk = out.deadline ? (out.deadline.waitRejected === true && out.deadline.cancelledBeforeNaturalTimeout === true) : true;
  const earlyOk = out.steps.earlyFailure
    ? (out.steps.earlyFailure.cleanupOk === true && out.steps.earlyFailure.reservationClosed === true)
    : true;
  const probeFailureOk = out.steps.probeFailure
    ? Object.entries(out.steps.probeFailure)
      .filter(([k]) => !/Evidence$|Error$/.test(k))
      .every(([, v]) => v === true)
    : true;
  const livenessOk = out.steps.liveness ? out.steps.liveness.ok === true : true;
  out.ok = report.ok === true && fixturesOk && deadlineOk && earlyOk && livenessOk && probeFailureOk;
  return out;
}

// ---------------------------------------------------------------- main
let fixturesClosed = false;
async function closeFixtureServers() {
  if (fixturesClosed) return true;
  fixturesClosed = true;
  let closed = true;
  for (const s of Object.values(servers)) {
    if (!s?.server) continue;
    try {
      if (s.server.listening) await new Promise((r) => s.server.close(r));
    } catch { closed = false; }
    if (s.server.listening) closed = false;
  }
  return closed;
}

async function main() {
  if (SELF_CHECK) {
    const checked = await selfCheck(SELF_CHECK);
    process.stdout.write(JSON.stringify(checked) + '\n');
    process.exitCode = checked.ok === true ? 0 : 1;
    return;
  }
  const ctx = createOwnership();
  // Tabs created by the probe are released before transports go away; a leaked
  // live tab would outlive the run and violate the ADR cleanup contract.
  ctx.sweepTabs = async () => {
    if (probeTabs.size === 0) return { ok: true, remaining: [], settled: [], retried: [] };
    const caller = ctx.sweepCaller;
    if (!caller) return { ok: false, remaining: [...probeTabs.keys()] };
    const ids = [...probeTabs.keys()];
    // Canonical absence first: a receipt whose tab the browser no longer lists
    // must be settled, never re-closed. Closing an already-gone tab is the
    // `tabs:not-closed` false alarm. An unreadable list is `unknown` and
    // therefore falls back to a real close attempt (fail closed).
    let listed = null;
    try { listed = await caller.call('tabs_list', {}); } catch { listed = null; }
    const plan = sweepPlan(listed, ids);
    const settled = [];
    for (const tabId of plan.settle) {
      probeTabs.delete(tabId);
      settled.push(tabId);
    }
    const retried = [];
    let remaining = [];
    for (const tabId of plan.attempt) {
      const row = probeTabs.get(tabId);
      // Use the recorded lease generation and guard id so a live guarded tab can
      // still be closed on the ADR cleanup route after the deadline.
      const closed = await closeProbeTab(caller, tabId, row?.leaseGen ?? null, row?.guardId ?? null);
      if (closed) retried.push(tabId);
      else remaining.push(tabId);
    }
    // A close attempt that reports failure is not proof of a live tab: the tab
    // may have gone between the list and the close. Re-read canonically ONCE
    // (bounded, not per tab); only canonical presence or an unknown verdict
    // stays unresolved.
    if (remaining.length > 0) {
      let recheck = null;
      try { recheck = await caller.call('tabs_list', {}); } catch { recheck = null; }
      remaining = remaining.filter((tabId) => {
        if (tabListVerdict(recheck, tabId) !== 'absent') return true;
        probeTabs.delete(tabId);
        settled.push(tabId);
        return false;
      });
    }
    return { ok: remaining.length === 0, remaining, settled, retried };
  };
  // Armed before any resource exists, so even startup stalls are bounded. The
  // timer does not merely set a flag: it aborts every registered owned wait.
  const deadlineTimer = setTimeout(() => fireAbort('deadline_exceeded'), DEADLINE_MS);
  try {
    await runProbe(ctx);
  } catch (error) {
    if (error instanceof DeadlineError) {
      addReason('deadline_exceeded');
      result.status = 'INCONCLUSIVE';
    } else {
      addFailure('harness', error);
      addReason(`harness_error:${error?.message ?? error}`);
      if (result.status === 'PASS') result.status = 'INCONCLUSIVE';
    }
  } finally {
    clearTimeout(deadlineTimer);
    result.deadline = {
      limitMs: DEADLINE_MS,
      fired: abortCtl.fired,
      reason: abortCtl.reason,
      elapsedMs: now(),
    };
    // Tabs first (needs a live transport), then transports and profile.
    try {
      ctx.tabSweep = await withTimeout('tab-sweep', SETTLE_BUDGET_MS, () => ctx.sweepTabs());
    } catch (error) {
      ctx.tabSweep = { ok: false, remaining: [...probeTabs], error: String(error?.message ?? error) };
    }
    // Teardown ALWAYS runs to observed completion before any verdict is printed.
    result.cleanup = await disposeOwned(ctx);
    result.cleanup.tabSweep = ctx.tabSweep;
    if (ctx.tabSweep?.ok !== true) {
      result.cleanup.ok = false;
      result.cleanup.unresolved = [...(result.cleanup.unresolved ?? []), 'tabs:not-closed'];
    }
    finalizeVerdict();
  }
  process.stdout.write(JSON.stringify(result) + '\n');
  // Never process.exit(): forcing exit with pending libuv handles can abort the
  // runtime (observed assertion in async.c). Set the code and let the loop drain.
  process.exitCode = result.status === 'PASS' ? 0 : 1;
}

await main();
