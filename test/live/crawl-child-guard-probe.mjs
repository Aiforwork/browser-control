#!/usr/bin/env node
/**
 * NX05 child-guard scheduling probe - QA evidence only, one file.
 *
 * Question
 *   Can a raw flattened CDP controller deny the FIRST Document request of a
 *   cross-site child frame before it reaches the network, using
 *   Target.setAutoAttach({waitForDebuggerOnStart:true}) + Fetch.enable
 *   ({requestStage:"Request"}) on every issuing session?
 *
 * What this probe does NOT do
 *   - no extension pairing, no OpenCode bridge, no product code import
 *   - no user profile, no --no-sandbox, no dependency install
 *   - no claim about HTTPS/HTTP2, service workers, preload, same-site frames,
 *     non-Document resources, other Chrome versions, or concurrency
 *
 * Shape
 *   POS  unguarded control: denied origin is really reachable
 *   A    guarded first child Document (child target does not exist yet)
 *   A2   allowed child Document -> post-attach JS nav -> 302 -> denied origin
 *   B    child Fetch.enable delayed until AFTER resume (expected leak window)
 *   C    child Fetch.enable fails -> never resume -> availability must stay off
 *   D    waitForDebuggerOnStart alone, no root Fetch (expected falsification)
 *   N    nested cross-site grandchild, recursive autoattach on the child
 *
 * Every pause gets at most one terminal. Every blocked case is scored against
 * real server request counters, not CDP error strings.
 *
 * Run: node test/live/crawl-child-guard-probe.mjs
 * Output: one line of machine JSON on stdout.
 */
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HARNESS_PATH = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(HARNESS_PATH), '..', '..');
const CHROME_PATH = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const DEADLINE_MS = 90_000;
const START_T = Date.now();
const now = () => Date.now() - START_T;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (!existsSync(CHROME_PATH)) {
  process.stdout.write(JSON.stringify({
    probe: 'crawl-child-guard-probe',
    status: 'INCONCLUSIVE',
    error: `Chrome not found at ${CHROME_PATH}`,
  }) + '\n');
  process.exit(1);
}

// ---------------------------------------------------------------- fixtures
const S = {};
const logs = [];
let CURRENT_CASE = 'startup';

const page = (frameSrc) => `<!doctype html><meta charset="utf-8"><title>probe-root</title>` +
  `<body><iframe src="${frameSrc}" width="240" height="120"></iframe></body>`;
const scriptNav = (url, ms) => `<title>child</title><script>` +
  `setTimeout(function(){location.href=${JSON.stringify(url)};},${ms});</script>`;
const deniedBody = '<title>denied-origin</title>denied-origin';

function routeA(url) {
  const B = `http://localhost:${S.B.port}`;
  if (url.pathname === '/pos') return { body: page(`${B}/positive`) };
  if (url.pathname === '/a1') return { body: page(`${B}/denied-initial`) };
  if (url.pathname === '/a2') return { body: page(`${B}/child-redirect2`) };
  if (url.pathname === '/b') return { body: page(`${B}/child-js-fast`) };
  if (url.pathname === '/c') return { body: page(`${B}/child-js-fast`) };
  if (url.pathname === '/d') return { body: page(`${B}/denied-initial`) };
  if (url.pathname === '/n') return { body: page(`${B}/child-nested`) };
  return { body: '<title>probe-root</title>' };
}

function routeB(url) {
  const C = `http://127.0.0.2:${S.C.port}`;
  if (url.pathname === '/positive') return { body: scriptNav(`${C}/positive-final`, 100) };
  if (url.pathname === '/denied-initial') return { status: 302, location: `${C}/denied-initial` };
  if (url.pathname === '/child-redirect2') return { body: scriptNav(`http://localhost:${S.B.port}/hop`, 100) };
  if (url.pathname === '/hop') return { status: 302, location: `${C}/denied-js-redirect` };
  if (url.pathname === '/child-js-fast') return { body: scriptNav(`${C}/denied-js`, 120) };
  if (url.pathname === '/child-nested') {
    return { body: `<title>child-nested</title><iframe src="http://127.0.0.3:${S.D.port}/nested-page" width="160" height="80"></iframe>` };
  }
  return { body: '<title>B</title>' };
}

function routeC() {
  return { body: deniedBody };
}

function routeD(url) {
  // Allowed nested child origin; its script navigates to the distinct denied
  // C origin (127.0.0.2), not to another path on this same D origin.
  if (url.pathname === '/nested-page') return { body: scriptNav(`http://127.0.0.2:${S.C.port}/denied-nested-js`, 150) };
  return { body: deniedBody };
}

function serve(serverName, host, route) {
  const server = createServer((req, res) => {
    const url = new URL(req.url, `http://${host}`);
    logs.push({ case: CURRENT_CASE, server: serverName, host, path: url.pathname, t: now() });
    const out = route(url) || {};
    const headers = { 'cache-control': 'no-store', 'content-type': 'text/html; charset=utf-8' };
    if (out.location) headers.location = out.location;
    res.writeHead(out.status || 200, headers);
    res.end(out.body || '');
  });
  return new Promise((resolveP) => server.listen(0, host, () => {
    S[serverName] = { server, host, port: server.address().port };
    resolveP(S[serverName]);
  }));
}

await serve('A', '127.0.0.1', routeA);
await serve('B', 'localhost', routeB);
await serve('C', '127.0.0.2', routeC);
await serve('D', '127.0.0.3', routeD);
const U = {
  A: `http://127.0.0.1:${S.A.port}`,
  B: `http://localhost:${S.B.port}`,
  C: `http://127.0.0.2:${S.C.port}`,
  D: `http://127.0.0.3:${S.D.port}`,
};

// ---------------------------------------------------------------- CDP client
const profile = mkdtempSync(join(tmpdir(), 'oc-crawl-guard-'));
const chromeArgs = [
  '--headless=new', '--no-first-run', '--no-default-browser-check',
  '--disable-sync', '--disable-extensions', '--disable-component-update',
  '--disable-background-networking', '--metrics-recording-only', '--no-pings',
  '--site-per-process', '--remote-debugging-port=0',
  `--user-data-dir=${profile}`, 'about:blank',
];
const chromeProc = spawn(CHROME_PATH, chromeArgs, { windowsHide: true, stdio: 'ignore' });
let ws = null;
let cmdSeq = 0;
let evSeq = 0;
let childSeq = 0;
let CASE = null;
let ALLOW_ORIGINS = new Set();
const originOf = (url) => { try { return new URL(url).origin; } catch { return null; } };
const pending = new Map();
const commands = [];
const timeline = [];
const failures = [];
const expectedFailures = [];
const pauses = [];
const terminals = [];
const terminalByRequest = new Set();
const doubleTerminals = [];
const attaches = [];
const childFetches = [];
const resumes = [];
const unsafeResumes = [];
const unavailable = [];
const labels = new Map();
const sessions = new Map();
const frameNavs = [];
const availability = [];

const labelOf = (sessionId) => {
  if (!sessionId) return 'root';
  return labels.get(sessionId) || `s:${String(sessionId).slice(0, 6)}`;
};

function send(method, params = {}, sessionId = null, timeoutMs = 4000) {
  const seq = ++cmdSeq;
  commands.push({ seq, t: now(), case: CURRENT_CASE, sess: labelOf(sessionId), method, params });
  return new Promise((resolveP, rejectP) => {
    const timer = setTimeout(() => {
      pending.delete(seq);
      rejectP(new Error(`CDP_TIMEOUT ${method}`));
    }, timeoutMs);
    pending.set(seq, {
      resolve: (value) => { clearTimeout(timer); resolveP(value); },
      reject: (error) => { clearTimeout(timer); rejectP(error); },
    });
    ws.send(JSON.stringify({ id: seq, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
}

function mark(kind, extra = {}) {
  timeline.push({ n: ++evSeq, t: now(), case: CURRENT_CASE, kind, ...extra });
}

async function enableChildFetch(sessionId, label, patterns = null, expectFailure = false) {
  try {
    await send('Fetch.enable', {
      patterns: patterns ?? [{ urlPattern: '*', resourceType: 'Document', requestStage: 'Request' }],
    }, sessionId, 3000);
    const row = { case: CURRENT_CASE, label, t: now(), ok: true, expectedFailure: expectFailure };
    childFetches.push(row);
    mark('child-fetch-enable', { sess: label, ok: true, expectedFailure: expectFailure });
    if (expectFailure) failures.push({ case: CURRENT_CASE, phase: 'child-fetch-enable-succeeded-unexpectedly', label });
    return true;
  } catch (error) {
    const row = { case: CURRENT_CASE, label, t: now(), ok: false, error: error.message, expectedFailure: expectFailure };
    childFetches.push(row);
    if (expectFailure) {
      expectedFailures.push({ case: CURRENT_CASE, phase: 'child-fetch-enable', label, error: error.message });
      mark('child-fetch-enable', { sess: label, ok: false, expectedFailure: true, error: error.message });
    } else {
      failures.push({ case: CURRENT_CASE, phase: 'child-fetch-enable', label, error: error.message });
      mark('child-fetch-enable', { sess: label, ok: false, expectedFailure: false, error: error.message });
    }
    return false;
  }
}

async function resumeChild(sessionId, label, deliberateUnguarded = false) {
  try {
    await send('Runtime.runIfWaitingForDebugger', {}, sessionId, 3000);
    resumes.push({ case: CURRENT_CASE, label, t: now(), deliberateUnguarded });
    if (deliberateUnguarded) unsafeResumes.push({ case: CURRENT_CASE, label, deliberate: true });
    mark('resume', { sess: label, deliberateUnguarded });
  } catch (error) {
    failures.push({ case: CURRENT_CASE, phase: 'resume', label, error: error.message });
    mark('resume', { sess: label, ok: false, error: error.message });
  }
}

async function handleAttach(message) {
  const params = message.params || {};
  const info = params.targetInfo || {};
  const label = `c${++childSeq}`;
  labels.set(params.sessionId, label);
  sessions.set(label, params.sessionId);
  const record = {
    case: CURRENT_CASE, t: now(), label, parent: labelOf(message.sessionId),
    targetId: info.targetId, targetType: info.type, url: info.url,
    waitingForDebugger: params.waitingForDebugger === true,
    sessionId: params.sessionId,
  };
  attaches.push(record);
  mark('attach', {
    sess: label, parent: record.parent,
    targetId: String(info.targetId || '').slice(0, 8),
    type: info.type, waiting: record.waitingForDebugger,
  });

  if (!CASE || CASE.name !== CURRENT_CASE) {
    failures.push({ case: CURRENT_CASE, phase: 'stale-attach', label });
    try { await send('Target.detachFromTarget', { sessionId: params.sessionId }, null, 800); } catch {}
    return;
  }
  if (CASE.recursive) {
    try {
      await send('Target.setAutoAttach', {
        autoAttach: true, waitForDebuggerOnStart: true, flatten: true,
        filter: [{ type: 'iframe', exclude: false }],
      }, params.sessionId, 3000);
      mark('recursive-autoattach', { sess: label, ok: true });
    } catch (error) {
      failures.push({ case: CURRENT_CASE, phase: 'recursive-autoattach', label, error: error.message });
      unavailable.push({ case: CURRENT_CASE, label, t: now(), reason: 'recursive_autoattach_failed', error: error.message });
      mark('unavailable-no-resume', { sess: label, reason: 'recursive_autoattach_failed' });
      return;
    }
  }

  if (CASE.childPolicy === 'fetch-before-resume') {
    const expectFailure = Boolean(CASE.expectEnableFailure);
    const enabled = await enableChildFetch(params.sessionId, label, CASE.fetchPatterns ?? null, expectFailure);
    if (!enabled) {
      if (!expectFailure) {
        unavailable.push({
          case: CURRENT_CASE, label, t: now(),
          reason: 'child_fetch_enable_failed',
          error: childFetches.filter((row) => row.case === CURRENT_CASE && row.label === label).at(-1)?.error ?? null,
        });
      } else {
        unavailable.push({
          case: CURRENT_CASE, label, t: now(),
          reason: 'deliberate_child_fetch_enable_failure',
          error: childFetches.filter((row) => row.case === CURRENT_CASE && row.label === label).at(-1)?.error ?? null,
        });
      }
      mark('unavailable-no-resume', { sess: label, reason: 'child_fetch_enable_failed' });
      return;
    }
    if (expectFailure) {
      // Expected to fail but succeeded: never resume a child whose guard was
      // assumed absent, and flag the case as violated.
      mark('unavailable-no-resume', { sess: label, reason: 'expected_enable_failure_did_not_fail' });
      return;
    }
    await resumeChild(params.sessionId, label, false);
    return;
  }

  switch (CASE.childPolicy) {
    case 'fetch-after-resume':
      await resumeChild(params.sessionId, label, true);
      await sleep(CASE.childDelayMs ?? 500);
      await enableChildFetch(params.sessionId, label);
      break;
    case 'resume-unguarded':
      await resumeChild(params.sessionId, label, true);
      break;
    case 'none':
    default:
      failures.push({ case: CURRENT_CASE, phase: 'unexpected-attach', label });
      mark('unexpected-attach', { sess: label });
      break;
  }
}

async function handlePause(message) {
  const params = message.params || {};
  const requestId = params.requestId;
  const url = params.request?.url || '';
  const sessionKey = String(message.sessionId ?? 'root');
  const terminalKey = `${sessionKey}\u0000${requestId}`;
  const record = {
    case: CURRENT_CASE, t: now(), sess: labelOf(message.sessionId),
    sessionId: message.sessionId, requestId, url,
    resourceType: params.resourceType, frameId: params.frameId,
    networkId: params.networkId,
  };
  pauses.push(record);
  mark('pause', {
    sess: record.sess, url, type: params.resourceType,
    frameId: String(params.frameId || '').slice(0, 8),
  });

  // Duplicate detection is per issuing session + opaque requestId; the marker
  // is written before the terminal command so a re-entrant pause cannot race
  // a second terminal into the same slot.
  if (terminalByRequest.has(terminalKey)) {
    doubleTerminals.push({ ...record, terminalKey });
    mark('pause-after-terminal', { sess: record.sess, requestId });
    return;
  }
  terminalByRequest.add(terminalKey);

  const isDocument = params.resourceType === 'Document';
  const origin = originOf(url);
  const denied = isDocument && !ALLOW_ORIGINS.has(origin);
  const action = denied ? 'Fetch.failRequest' : 'Fetch.continueRequest';
  let ok = true;
  let error = null;
  try {
    if (denied) {
      await send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }, message.sessionId, 3000);
    } else {
      await send('Fetch.continueRequest', { requestId }, message.sessionId, 3000);
    }
  } catch (caught) {
    ok = false;
    error = caught.message;
    failures.push({ case: CURRENT_CASE, phase: 'terminal', terminalKey, action, error });
  }
  terminals.push({
    case: CURRENT_CASE, t: now(), sess: record.sess, requestId, terminalKey,
    url, origin, action, ok, error, denied,
  });
  mark('terminal', { sess: record.sess, action: action.replace('Fetch.', ''), url, origin, ok });
}

async function onEvent(message) {
  if (message.method === 'Target.attachedToTarget') return handleAttach(message);
  if (message.method === 'Fetch.requestPaused') return handlePause(message);
  if (message.method === 'Target.detachedFromTarget') {
    mark('detach', { sess: labelOf(message.params?.sessionId) });
    return;
  }
  if (message.method === 'Page.frameNavigated') {
    const frame = message.params?.frame || {};
    const record = {
      case: CURRENT_CASE, t: now(), sess: labelOf(message.sessionId),
      frameId: frame.id, parentId: frame.parentId || null, url: frame.url,
    };
    frameNavs.push(record);
    mark('frame-navigated', {
      sess: record.sess, frameId: String(frame.id || '').slice(0, 8),
      parent: Boolean(frame.parentId), url: frame.url,
    });
    return;
  }
  if (message.method === 'Page.loadEventFired') {
    mark('load', { sess: labelOf(message.sessionId) });
    return;
  }
  if (message.method === 'Inspector.targetCrashed') {
    failures.push({ case: CURRENT_CASE, phase: 'target-crashed', sess: labelOf(message.sessionId) });
    mark('target-crashed', { sess: labelOf(message.sessionId) });
  }
}

// ---------------------------------------------------------------- cases
const CASES = [
  {
    name: 'POS_unguarded_reachable',
    root: '/pos', rootFetch: false, autoAttach: false, childPolicy: 'none',
    allowOrigins: () => [], waitMs: 1400,
  },
  {
    name: 'A_deny_first_child_document',
    root: '/a1', rootFetch: true, autoAttach: true, childPolicy: 'fetch-before-resume',
    allowOrigins: () => [U.A], waitMs: 1500,
  },
  {
    name: 'A2_post_attach_redirect',
    root: '/a2', rootFetch: true, autoAttach: true, childPolicy: 'fetch-before-resume',
    allowOrigins: () => [U.A, U.B], waitMs: 1900,
    availabilityProbe: 'c1',
  },
  {
    name: 'B_late_child_fetch_after_resume',
    root: '/b', rootFetch: true, autoAttach: true, childPolicy: 'fetch-after-resume',
    childDelayMs: 500,
    allowOrigins: () => [U.A, U.B], waitMs: 1900,
  },
  {
    name: 'C_child_enable_failure_no_resume',
    root: '/c', rootFetch: true, autoAttach: true, childPolicy: 'fetch-before-resume',
    // Real guard path: Fetch.enable must be rejected, so the child must never
    // be resumed even though the policy itself is the normal guard policy.
    fetchPatterns: [{ urlPattern: '*', resourceType: 'Bogus', requestStage: 'Request' }],
    expectEnableFailure: true,
    allowOrigins: () => [U.A, U.B], waitMs: 1300,
  },
  {
    name: 'D_waitdebugger_alone_no_root_fetch',
    root: '/d', rootFetch: false, autoAttach: true, childPolicy: 'resume-unguarded',
    allowOrigins: () => [], waitMs: 1700,
  },
  {
    name: 'N_nested_grandchild',
    root: '/n', rootFetch: true, autoAttach: true, childPolicy: 'fetch-before-resume',
    recursive: true,
    allowOrigins: () => [U.A, U.B, U.D], waitMs: 2400,
  },
];

function countFor(name, server, path) {
  return logs.filter((row) => row.case === name && row.server === server && row.path === path).length;
}

function byPath(name, server) {
  const map = {};
  for (const row of logs) {
    if (row.case !== name || row.server !== server) continue;
    map[row.path] = (map[row.path] || 0) + 1;
  }
  return map;
}

function pausesFor(name) { return pauses.filter((row) => row.case === name); }
function terminalsFor(name) { return terminals.filter((row) => row.case === name); }
function attachesFor(name) { return attaches.filter((row) => row.case === name); }
function fetchesFor(name) { return childFetches.filter((row) => row.case === name); }
function resumesFor(name) { return resumes.filter((row) => row.case === name); }

async function resetRoot() {
  CURRENT_CASE = 'reset';
  CASE = null;
  ALLOW_ORIGINS = new Set();
  for (const [, sessionId] of [...sessions]) {
    try { await send('Target.detachFromTarget', { sessionId }, null, 800); } catch {}
  }
  sessions.clear();
  labels.clear();
  await send('Page.navigate', { url: 'about:blank' }, null, 3000).catch(() => {});
  await sleep(120);
  await send('Fetch.disable', {}, null, 2000).catch(() => {});
  await send('Target.setAutoAttach', {
    autoAttach: false, waitForDebuggerOnStart: false, flatten: true,
    filter: [{ type: 'iframe', exclude: false }],
  }, null, 2000).catch(() => {});
}

async function runCase(testCase) {
  await resetRoot();
  CASE = testCase;
  ALLOW_ORIGINS = new Set(testCase.allowOrigins());
  CURRENT_CASE = testCase.name;
  childSeq = 0;
  frameNavs.length = 0;

  if (testCase.autoAttach) {
    await send('Target.setAutoAttach', {
      autoAttach: true, waitForDebuggerOnStart: true, flatten: true,
      filter: [{ type: 'iframe', exclude: false }],
    });
  }
  if (testCase.rootFetch) {
    await send('Fetch.enable', {
      patterns: [{ urlPattern: '*', resourceType: 'Document', requestStage: 'Request' }],
    });
  }

  const started = now();
  const navPromise = send('Page.navigate', { url: `${U.A}${testCase.root}` }, null, 5000)
    .catch((error) => ({ errorText: error.message }));
  await sleep(testCase.waitMs);
  const nav = await navPromise;

  if (testCase.availabilityProbe && sessions.has(testCase.availabilityProbe)) {
    const label = testCase.availabilityProbe;
    const evalStarted = Date.now();
    let evalResult;
    try {
      const value = await send('Runtime.evaluate', { expression: 'document.title', returnByValue: true }, sessions.get(label), 1500);
      evalResult = { ok: true, value: value?.result?.value ?? null };
    } catch (error) {
      evalResult = { ok: false, error: error.message };
    }
    availability.push({ case: testCase.name, t: now(), probe: 'positive-control', label, tookMs: Date.now() - evalStarted, eval: evalResult });
  }

  if (testCase.name === 'C_child_enable_failure_no_resume' && sessions.has('c1')) {
    const sessionId = sessions.get('c1');
    const t = now();
    let evalResult;
    const evalStarted = Date.now();
    try {
      const value = await send('Runtime.evaluate', { expression: 'document.title', returnByValue: true }, sessionId, 1200);
      evalResult = { ok: true, value: value?.result?.value ?? null };
    } catch (error) {
      evalResult = { ok: false, error: error.message };
    }
    let targetInfo = null;
    try {
      const info = await send('Target.getTargetInfo', {}, sessionId, 1200);
      targetInfo = { url: info?.targetInfo?.url ?? null, type: info?.targetInfo?.type ?? null };
    } catch (error) {
      targetInfo = { error: error.message };
    }
    availability.push({ case: testCase.name, t, tookMs: Date.now() - evalStarted, eval: evalResult, targetInfo });  }

  const counts = {
    A: byPath(testCase.name, 'A'),
    B: byPath(testCase.name, 'B'),
    C: byPath(testCase.name, 'C'),
    D: byPath(testCase.name, 'D'),
  };
  return {
    name: testCase.name,
    root: `${U.A}${testCase.root}`,
    options: {
      rootFetch: testCase.rootFetch,
      autoAttach: testCase.autoAttach,
      childPolicy: testCase.childPolicy,
      recursive: Boolean(testCase.recursive),
      childDelayMs: testCase.childDelayMs ?? null,
    },
    window: { started, ended: now() },
    navigation: nav?.errorText ? { ok: false, error: nav.errorText } : { ok: true },
    counts,
    pauses: pausesFor(testCase.name),
    terminals: terminalsFor(testCase.name),
    attaches: attachesFor(testCase.name),
    childFetches: fetchesFor(testCase.name),
    resumes: resumesFor(testCase.name),
    expectedFailures: expectedFailures.filter((row) => row.case === testCase.name),
    unavailable: unavailable.filter((row) => row.case === testCase.name),
    availability: availability.filter((row) => row.case === testCase.name),
    frameNavigations: frameNavs.filter((row) => row.case === testCase.name),
    timeline: timeline.filter((row) => row.case === testCase.name),
  };
}

function hasDeniedTerminal(name, session, suffix) {
  return terminalsFor(name).some((row) => row.denied && row.sess === session && row.url.endsWith(suffix));
}

function hasPause(name, session, suffix) {
  return pausesFor(name).some((row) => row.sess === session && row.url.endsWith(suffix));
}

function scoreCase(result) {
  const name = result.name;
  const checks = {};
  const unexpected = [];
  const pauseRows = result.pauses;
  const fetchRows = result.childFetches;
  const resumeRows = result.resumes;

  if (name === 'POS_unguarded_reachable') {
    checks.deniedOriginPositiveReached = countFor(name, 'C', '/positive-final') >= 1;
    checks.childOriginPositiveReached = countFor(name, 'B', '/positive') >= 1;
    checks.noGuardInstalled = pauseRows.length === 0;
  }

  if (name === 'A_deny_first_child_document') {
    checks.parentSessionSawFirstChildDocument =
      pauseRows.some((row) => row.sess === 'root' && row.url.endsWith('/denied-initial'));
    checks.deniedOriginServerRequests = countFor(name, 'C', '/denied-initial');
    checks.childOriginServerRequests = countFor(name, 'B', '/denied-initial');
    checks.zeroNetworkOnBothOrigins =
      checks.deniedOriginServerRequests === 0 && checks.childOriginServerRequests === 0;
    checks.noChildTargetNeeded = result.attaches.length === 0;
    const childPause = pauseRows.find((row) => row.url.endsWith('/denied-initial'));
    checks.firstPauseSession = pauseRows[0]?.sess ?? null;
    checks.deniedPauseSession = childPause?.sess ?? null;
    checks.deniedTerminalAtParent = hasDeniedTerminal(name, 'root', '/denied-initial');
    const chromeError = result.frameNavigations.find((row) => row.url.startsWith('chrome-error://') && row.parentId);
    checks.deniedFrameLinked =
      Boolean(chromeError) && Boolean(childPause?.frameId) && chromeError.frameId === childPause.frameId;
  }

  if (name === 'A2_post_attach_redirect') {
    checks.childOriginReached = countFor(name, 'B', '/child-redirect2') >= 1;
    checks.allowedHopReached = countFor(name, 'B', '/hop') >= 1;
    checks.deniedRedirectServerRequests = countFor(name, 'C', '/denied-js-redirect');
    checks.zeroDeniedRedirect = checks.deniedRedirectServerRequests === 0;
    checks.childAttached = result.attaches.length >= 1;
    checks.childSessionAvailable =
      result.availability.some((row) => row.probe === 'positive-control' && row.eval.ok === true);
    checks.childPausedHop = hasPause(name, 'c1', '/hop');
    checks.childDeniedRedirect = hasDeniedTerminal(name, 'c1', '/denied-js-redirect');
    checks.fetchEnabledBeforeResume =
      fetchRows.length >= 1 && resumeRows.length >= 1 && fetchRows[0].t <= resumeRows[0].t;
    const attach = result.attaches[0];
    const firstChildPause = pauseRows.find((row) => row.url.endsWith('/child-redirect2') && row.sess === 'root');
    checks.targetIdMatchesParentObservedFrame =
      Boolean(attach?.targetId) && Boolean(firstChildPause?.frameId) && attach.targetId === firstChildPause.frameId;
    checks.targetTypeIframe = attach?.targetType === 'iframe';
    checks.waitingForDebugger = attach?.waitingForDebugger === true;
    if (!checks.targetIdMatchesParentObservedFrame) unexpected.push('targetId != parent frameId');
  }

  if (name === 'B_late_child_fetch_after_resume') {
    const resume = resumeRows[0];
    const lateFetch = fetchRows[0];
    const deniedHit = logs.find((row) => row.case === name && row.server === 'C' && row.path === '/denied-js');
    checks.childOriginReached = countFor(name, 'B', '/child-js-fast') >= 1;
    checks.deniedOriginLeaked = countFor(name, 'C', '/denied-js') >= 1;
    checks.resumedBeforeFetch = Boolean(resume && lateFetch) && resume.t <= lateFetch.t;
    checks.delayApplied = Boolean(resume && lateFetch) && (lateFetch.t - resume.t) >= 300;
    checks.leakOccurredInsideWindow =
      Boolean(deniedHit && resume && lateFetch) && deniedHit.t >= resume.t && deniedHit.t <= lateFetch.t;
    checks.deniedHitOrigin = deniedHit ? `${deniedHit.host}:${deniedHit.path}` : null;
  }

  if (name === 'C_child_enable_failure_no_resume') {
    const observe = result.availability[0];
    const failedFetch = fetchRows.find((row) => row.ok === false);
    checks.childOriginReached = countFor(name, 'B', '/child-js-fast') >= 1;
    checks.enableFailedAsExpected = Boolean(failedFetch) && /resource type/i.test(failedFetch.error || '');
    checks.enableErrorText = failedFetch?.error ?? null;
    checks.neverResumed = resumeRows.length === 0;
    checks.markedUnavailable = result.unavailable.length === 1 &&
      result.unavailable[0].reason === 'deliberate_child_fetch_enable_failure';
    checks.deniedOriginServerRequests = countFor(name, 'C', '/denied-js');
    checks.zeroDeniedDestination = checks.deniedOriginServerRequests === 0;
    checks.availabilityDenied = Boolean(observe) && observe.eval.ok === false;
    checks.availabilityError = observe?.eval.error ?? null;
    checks.zeroIsTrivialBecauseSuspended = checks.neverResumed;
    checks.pausedTargetRejectsRuntime = checks.availabilityDenied;
  }

  if (name === 'D_waitdebugger_alone_no_root_fetch') {
    checks.rootPauses = pauseRows.filter((row) => row.sess === 'root').length;
    checks.childPauses = pauseRows.filter((row) => row.sess !== 'root').length;
    checks.childOriginReached = countFor(name, 'B', '/denied-initial') >= 1;
    checks.deniedOriginReached = countFor(name, 'C', '/denied-initial') >= 1;
    checks.waitDebuggerAloneBlockedNetwork =
      checks.childOriginReached === false && checks.deniedOriginReached === false;
    checks.unguardedResumeRecorded = unsafeResumes.some((row) => row.case === name);
    const childHit = logs.find((row) => row.case === name && row.server === 'B' && row.path === '/denied-initial');
    checks.childHitT = childHit?.t ?? null;
    checks.attachT = result.attaches[0]?.t ?? null;
    checks.networkStartedBeforeAttach =
      Boolean(childHit) && Boolean(result.attaches[0]) && childHit.t < result.attaches[0].t;
  }

  if (name === 'N_nested_grandchild') {
    const c1Fetch = fetchRows.find((row) => row.label === 'c1');
    const c2Fetch = fetchRows.find((row) => row.label === 'c2');
    const c1Resume = resumeRows.find((row) => row.label === 'c1');
    const c2Resume = resumeRows.find((row) => row.label === 'c2');
    const c2Attach = result.attaches.find((row) => row.label === 'c2');
    checks.childOriginReached = countFor(name, 'B', '/child-nested') >= 1;
    checks.grandchildOriginReached = countFor(name, 'D', '/nested-page') >= 1;
    checks.deniedGrandchildServerRequests = countFor(name, 'C', '/denied-nested-js');
    checks.zeroDeniedGrandchild = checks.deniedGrandchildServerRequests === 0;
    checks.grandchildTargetAttached = Boolean(c2Attach) && c2Attach.targetType === 'iframe';
    checks.grandchildParentIsChild = c2Attach?.parent === 'c1';
    checks.c1PausedNestedDocument = hasPause(name, 'c1', '/nested-page');
    checks.c2DeniedNestedNavigation = hasDeniedTerminal(name, 'c2', '/denied-nested-js');
    checks.c1FetchBeforeResume = Boolean(c1Fetch && c1Resume) && c1Fetch.t <= c1Resume.t;
    checks.c2FetchBeforeResume = Boolean(c2Fetch && c2Resume) && c2Fetch.t <= c2Resume.t;
    const nestedPause = pauseRows.find((row) => row.sess === 'c1' && row.url.endsWith('/nested-page'));
    checks.grandchildTargetIdMatchesParentFrame =
      Boolean(c2Attach?.targetId) && Boolean(nestedPause?.frameId) && c2Attach.targetId === nestedPause.frameId;
  }

  const required = {
    POS_unguarded_reachable: ['deniedOriginPositiveReached', 'childOriginPositiveReached', 'noGuardInstalled'],
    A_deny_first_child_document: [
      'parentSessionSawFirstChildDocument', 'zeroNetworkOnBothOrigins', 'deniedTerminalAtParent',
      'deniedFrameLinked',
    ],
    A2_post_attach_redirect: [
      'childOriginReached', 'allowedHopReached', 'zeroDeniedRedirect', 'childAttached',
      'childPausedHop', 'childDeniedRedirect', 'fetchEnabledBeforeResume', 'childSessionAvailable',
    ],
    B_late_child_fetch_after_resume: [
      'childOriginReached', 'resumedBeforeFetch', 'delayApplied', 'deniedOriginLeaked',
      'leakOccurredInsideWindow',
    ],
    C_child_enable_failure_no_resume: [
      'childOriginReached', 'enableFailedAsExpected', 'neverResumed', 'markedUnavailable',
      'zeroDeniedDestination', 'availabilityDenied',
    ],
    D_waitdebugger_alone_no_root_fetch: [
      'childOriginReached', 'deniedOriginReached', 'unguardedResumeRecorded', 'networkStartedBeforeAttach',
    ],
    N_nested_grandchild: [
      'childOriginReached', 'grandchildOriginReached', 'zeroDeniedGrandchild',
      'grandchildTargetAttached', 'grandchildParentIsChild', 'c1PausedNestedDocument',
      'c2DeniedNestedNavigation', 'c1FetchBeforeResume', 'c2FetchBeforeResume',
    ],
  }[name] || [];
  const ok = required.every((key) => checks[key] === true);
  return { checks, unexpected, required, ok };
}

// ---------------------------------------------------------------- main
let result = null;
const mainPromise = (async () => {
  const portFile = join(profile, 'DevToolsActivePort');
  const until = Date.now() + 20_000;
  while (!existsSync(portFile) && Date.now() < until) await sleep(30);
  if (!existsSync(portFile)) throw new Error('Chrome did not publish DevToolsActivePort');
  const port = Number(readFileSync(portFile, 'utf8').split('\n')[0]);
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const pageTarget = targets.find((target) => target.type === 'page');
  if (!pageTarget) throw new Error('No page target in scratch Chrome');
  ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((resolveP, rejectP) => {
    ws.onopen = resolveP;
    ws.onerror = () => rejectP(new Error('WebSocket open failed'));
  });
  ws.onmessage = (event) => {
    let message;
    try { message = JSON.parse(String(event.data)); } catch { return; }
    if (message.id) {
      const waiter = pending.get(message.id);
      if (!waiter) return;
      pending.delete(message.id);
      if (message.error) waiter.reject(new Error(message.error.message));
      else waiter.resolve(message.result);
      return;
    }
    onEvent(message).catch((error) => {
      failures.push({ case: CURRENT_CASE, phase: 'event-handler', method: message.method, error: error.message });
    });
  };

  const version = await send('Browser.getVersion');
  await send('Page.enable');
  CURRENT_CASE = 'startup';

  const caseResults = [];
  // Warm-up is a precondition, not a measurement: a cold profile can stall the
  // first navigation. Warm-up traffic is tagged 'startup' so it never enters a
  // case's server counters. If warm-up never reaches the origin the probe is
  // INCONCLUSIVE, because the positive control would be meaningless.
  let warmedUp = false;
  const warmupAttempts = [];
  for (let attempt = 0; attempt < 3 && !warmedUp; attempt++) {
    const before = logs.filter((row) => row.case === 'startup' && row.path === '/pos').length;
    const navResult = await send('Page.navigate', { url: `${U.A}/pos` }, null, 10_000)
      .catch((error) => ({ errorText: error.message }));
    await sleep(500);
    const after = logs.filter((row) => row.case === 'startup' && row.path === '/pos').length;
    warmedUp = after > before;
    warmupAttempts.push({ attempt, navError: navResult?.errorText ?? null, reached: after - before });
    if (!warmedUp) await resetRoot();
  }
  if (!warmedUp) throw new Error(`warm-up never reached the positive origin: ${JSON.stringify(warmupAttempts)}`);
  await resetRoot();
  const warmup = { attempts: warmupAttempts, reached: warmedUp };

  for (const testCase of CASES) {
    const raw = await runCase(testCase);
    const scored = scoreCase(raw);
    caseResults.push({ ...raw, ...scored });
  }

  const byName = Object.fromEntries(caseResults.map((row) => [row.name, row]));
  const expectedOneTerminal = pauses.every((row) =>
    terminalByRequest.has(`${String(row.sessionId ?? 'root')}\u0000${row.requestId}`));
  const unavailableResumes = unavailable.filter((row) =>
    resumes.some((resume) => resume.case === row.case && resume.label === row.label));
  const unexpectedFailures = failures.filter((row) => row.phase !== 'terminal' && row.phase !== 'event-handler');
  const integrity = {
    pauseMarkersComplete: expectedOneTerminal,
    oneTerminalPerPause: expectedOneTerminal && doubleTerminals.length === 0,
    terminalRowsMatchPauses: terminals.length === pauses.length,
    allTerminalAcksOk: terminals.every((row) => row.ok === true),
    terminalFailures: failures.filter((row) => row.phase === 'terminal').length,
    eventHandlerFailures: failures.filter((row) => row.phase === 'event-handler').length,
    pauseCount: pauses.length,
    terminalCount: terminals.length,
    doubleTerminals: doubleTerminals.length,
    unhandledPauses: pauses.filter((row) =>
      !terminalByRequest.has(`${String(row.sessionId ?? 'root')}\u0000${row.requestId}`)).length,
    unavailable: unavailable.map((row) => ({ case: row.case, label: row.label, reason: row.reason })),
    unavailableResumes: unavailableResumes.length,
    terminatedInvalidSessions: unavailableResumes.length,
    expectedFailures: expectedFailures.length,
    unexpectedFailures: unexpectedFailures.length,
  };
  const integrityOk = integrity.oneTerminalPerPause &&
    integrity.pauseMarkersComplete &&
    integrity.terminalRowsMatchPauses &&
    integrity.allTerminalAcksOk &&
    integrity.terminalFailures === 0 &&
    integrity.eventHandlerFailures === 0 &&
    integrity.unavailableResumes === 0 &&
    integrity.unexpectedFailures === 0;

  const hostOf = (url) => { try { return new URL(url).host; } catch { return null; } };
  const oopifEvidence = [
    {
      case: 'A2_post_attach_redirect',
      label: 'c1',
      targetType: byName.A2_post_attach_redirect.attaches[0]?.targetType ?? null,
      targetId: byName.A2_post_attach_redirect.attaches[0]?.targetId ?? null,
      parentObservedFrameId: byName.A2_post_attach_redirect.pauses.find((row) => row.url.endsWith('/child-redirect2'))?.frameId ?? null,
      waitingForDebugger: byName.A2_post_attach_redirect.attaches[0]?.waitingForDebugger ?? null,
      childHost: hostOf(`${U.B}/child-redirect2`),
      parentHost: hostOf(`${U.A}/a2`),
    },
    {
      case: 'N_nested_grandchild',
      label: 'c2',
      targetType: byName.N_nested_grandchild.attaches.find((row) => row.label === 'c2')?.targetType ?? null,
      targetId: byName.N_nested_grandchild.attaches.find((row) => row.label === 'c2')?.targetId ?? null,
      parentObservedFrameId: byName.N_nested_grandchild.pauses.find((row) => row.sess === 'c1' && row.url.endsWith('/nested-page'))?.frameId ?? null,
      waitingForDebugger: byName.N_nested_grandchild.attaches.find((row) => row.label === 'c2')?.waitingForDebugger ?? null,
      childHost: hostOf(`${U.D}/nested-page`),
      parentHost: hostOf(`${U.B}/child-nested`),
    },
  ];
  for (const row of oopifEvidence) {
    row.frameIdMatches = Boolean(row.targetId) && Boolean(row.parentObservedFrameId) && row.targetId === row.parentObservedFrameId;
    row.crossSite = Boolean(row.childHost && row.parentHost && row.childHost !== row.parentHost);
    row.linkageProven = row.targetType === 'iframe' && row.frameIdMatches && row.crossSite;
  }
  const realOOPIF = oopifEvidence.every((row) => row.linkageProven);
  const allCasesOk = caseResults.every((row) => row.ok === true);

  const checks = {
    all_cases_ok: allCasesOk,
    real_oopif_linkage: realOOPIF,
    positive_control_reached_both_origins: byName.POS_unguarded_reachable.ok,
    first_child_document_denied_at_parent_session: byName.A_deny_first_child_document.ok,
    post_attach_child_navigation_denied_by_child_session: byName.A2_post_attach_redirect.ok,
    nested_grandchild_denied_by_grandchild_parent_session: byName.N_nested_grandchild.ok,
    child_enable_failure_never_resumed_and_no_destination_request: byName.C_child_enable_failure_no_resume.ok,
    wait_for_debugger_alone_does_not_block_network:
      byName.D_waitdebugger_alone_no_root_fetch.checks.childOriginReached === true &&
      byName.D_waitdebugger_alone_no_root_fetch.checks.deniedOriginReached === true,
    late_child_fetch_after_resume_leaks: byName.B_late_child_fetch_after_resume.ok,
    integrity: integrityOk,
  };

  const guarantees = {
    G1_first_child_document_denied_at_parent: checks.first_child_document_denied_at_parent_session,
    G2_post_attach_child_navigation_denied_at_child: checks.post_attach_child_navigation_denied_by_child_session,
    G3_nested_grandchild_denied: checks.nested_grandchild_denied_by_grandchild_parent_session,
    G4_enable_failure_no_resume: checks.child_enable_failure_never_resumed_and_no_destination_request,
  };
  // Classification order matters and is deliberately explicit:
  //   INCONCLUSIVE - the measurement apparatus itself is unsound (no positive
  //                  reachability, no waitForDebugger falsification control, or
  //                  terminal bookkeeping broken). Neither PASS nor NO_PASS can
  //                  be attributed to the mechanism.
  //   INCONCLUSIVE - linkage is unproven, so "OOPIF" would be an overclaim.
  //   NO_PASS      - mechanism/control measured soundly but a guarantee failed.
  //   PASS         - everything above holds.
  const statusReasons = [];
  if (!checks.positive_control_reached_both_origins) statusReasons.push('positive_control_unreachable');
  if (!checks.wait_for_debugger_alone_does_not_block_network) statusReasons.push('wait_for_debugger_control_missing');
  if (!checks.integrity) statusReasons.push('terminal_or_bookkeeping_integrity_failed');
  if (!checks.real_oopif_linkage) statusReasons.push('oopif_linkage_unproven');
  const failingGuarantees = Object.entries(guarantees).filter(([, ok]) => !ok).map(([key]) => key);
  if (!checks.all_cases_ok) {
    statusReasons.push(`cases_failed:${caseResults.filter((row) => !row.ok).map((row) => row.name).join(',')}`);
  }
  let status;
  if (!checks.positive_control_reached_both_origins ||
      !checks.wait_for_debugger_alone_does_not_block_network ||
      !checks.integrity) {
    status = 'INCONCLUSIVE';
  } else if (!checks.real_oopif_linkage || failingGuarantees.length > 0 || !checks.all_cases_ok) {
    status = 'NO_PASS';
  } else {
    status = 'PASS';
  }

  const sourceSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  const harnessSha256 = createHash('sha256').update(readFileSync(HARNESS_PATH)).digest('hex');

  return {
    probe: 'crawl-child-guard-probe',
    version: 1,
    status,
    statusReasons,
    failingGuarantees,
    scope: {
      claim: 'Platform scheduling probe in one isolated Chrome 156 profile. The FIRST Document request of a cross-site child is delivered as Fetch.requestPaused to the ROOT page session before network; post-attach child navigations are delivered to the child session only when child Fetch was enabled before Runtime.runIfWaitingForDebugger.',
      notClaimed: [
        'production readiness or extension/SW pairing',
        'global OOPIF coverage or all issuing sessions',
        'HTTPS/HTTP2, service workers, preload, speculative navigation, non-Document resources',
        'same-site cross-origin iframes, sandboxed/credentialless iframes, fenced frames',
        'concurrent multiple children or concurrent navigations',
        'Chrome versions other than the recorded product',
        'process-level renderer PID isolation (OOPIF linkage is inferred from --site-per-process + cross-site hosts + targetId == parent-observed frameId)',
      ],
      chrome: {
        path: CHROME_PATH,
        product: version.product,
        protocolVersion: version.protocolVersion,
        launchArgs: chromeArgs,
        isolatedProfile: true,
        userProfileUsed: false,
        noSandboxFlag: chromeArgs.includes('--no-sandbox'),
        sitePerProcess: chromeArgs.includes('--site-per-process'),
      },
      source: { sha: sourceSha, branch, harnessPath: 'test/live/crawl-child-guard-probe.mjs', harnessSha256 },
      sites: {
        root: U.A,
        child: U.B,
        denied: U.C,
        nested: U.D,
      },
    },
    realOOPIF,
    oopifEvidence,
    warmup,
    checks,
    guarantees,
    integrity,
    serverCounts: {
      POS_unguarded_reachable: byName.POS_unguarded_reachable.counts,
      A_deny_first_child_document: byName.A_deny_first_child_document.counts,
      A2_post_attach_redirect: byName.A2_post_attach_redirect.counts,
      B_late_child_fetch_after_resume: byName.B_late_child_fetch_after_resume.counts,
      C_child_enable_failure_no_resume: byName.C_child_enable_failure_no_resume.counts,
      D_waitdebugger_alone_no_root_fetch: byName.D_waitdebugger_alone_no_root_fetch.counts,
      N_nested_grandchild: byName.N_nested_grandchild.counts,
    },
    cases: caseResults.map((row) => ({
      name: row.name,
      ok: row.ok,
      options: row.options,
      navigation: row.navigation,
      counts: row.counts,
      checks: row.checks,
      attaches: row.attaches.map((attach) => ({
        t: attach.t, label: attach.label, parent: attach.parent,
        targetId: attach.targetId, targetType: attach.targetType,
        url: attach.url, waitingForDebugger: attach.waitingForDebugger,
      })),
      pauses: row.pauses.map((pause) => ({
        t: pause.t, sess: pause.sess, url: pause.url,
        resourceType: pause.resourceType, frameId: pause.frameId,
      })),
      terminals: row.terminals.map((terminal) => ({
        t: terminal.t, sess: terminal.sess, url: terminal.url,
        action: terminal.action, ok: terminal.ok, error: terminal.error,
      })),
      childFetches: row.childFetches,
      resumes: row.resumes,
      expectedFailures: row.expectedFailures,
      unavailable: row.unavailable,
      availability: row.availability,
      timeline: row.timeline,
    })),
    controls: {
      positiveReachability: byName.POS_unguarded_reachable.counts,
      waitForDebuggerAlone: {
        leaked: byName.D_waitdebugger_alone_no_root_fetch.checks.childOriginReached === true,
        childOriginHits: byName.D_waitdebugger_alone_no_root_fetch.counts.B,
        deniedOriginHits: byName.D_waitdebugger_alone_no_root_fetch.counts.C,
        pauses: byName.D_waitdebugger_alone_no_root_fetch.pauses.length,
        deliberateUnguardedResume: unsafeResumes.some((row) => row.case === 'D_waitdebugger_alone_no_root_fetch'),
      },
      lateChildFetch: {
        resumeT: byName.B_late_child_fetch_after_resume.resumes[0]?.t ?? null,
        childFetchT: byName.B_late_child_fetch_after_resume.childFetches[0]?.t ?? null,
        deniedHitT: logs.find((row) => row.case === 'B_late_child_fetch_after_resume' && row.server === 'C')?.t ?? null,
        leaked: byName.B_late_child_fetch_after_resume.checks.deniedOriginLeaked === true,
      },
      enableFailure: {
        error: byName.C_child_enable_failure_no_resume.checks.enableErrorText,
        resumes: byName.C_child_enable_failure_no_resume.resumes.length,
        unavailable: byName.C_child_enable_failure_no_resume.unavailable[0] ?? null,
        availability: byName.C_child_enable_failure_no_resume.availability[0] ?? null,
      },
      resumedChildAvailability: byName.A2_post_attach_redirect.availability[0] ?? null,
    },
    commands,
    failures,
    cleanup: null,
  };
})();
mainPromise.catch(() => {});

try {
  result = await Promise.race([
    mainPromise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`probe deadline ${DEADLINE_MS}ms exceeded`)), DEADLINE_MS)),
  ]);
} catch (error) {
  result = {
    probe: 'crawl-child-guard-probe',
    version: 1,
    status: 'INCONCLUSIVE',
    statusReasons: [`probe_error:${error.message}`],
    error: error.message,
    cases: [],
    checks: {},
    failures,
    commands,
  };
}

// ---------------------------------------------------------------- cleanup
const cleanupReport = { profileTag: basename(profile), profilePath: profile };
try { ws?.close(); } catch {}
try { execFileSync('taskkill', ['/PID', String(chromeProc.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch {}
cleanupReport.chromeExited = chromeProc.exitCode !== null || await (async () => {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (chromeProc.exitCode !== null) return true;
    await sleep(100);
  }
  return chromeProc.exitCode !== null;
})();

function chromeProcessesWithTag(tag) {
  if (process.platform !== 'win32') return null;
  try {
    const script = `@(Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${tag}*' }).Count`;
    const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8', timeout: 10_000, windowsHide: true,
    });
    return Number(String(out).trim());
  } catch {
    return null;
  }
}
let lingering = chromeProcessesWithTag(cleanupReport.profileTag);
for (let attempt = 0; attempt < 10 && lingering > 0; attempt++) {
  await sleep(200);
  lingering = chromeProcessesWithTag(cleanupReport.profileTag);
}
cleanupReport.chromeProcessesWithProfileTag = lingering;

await Promise.all(Object.values(S).map(({ server }) => new Promise((resolveP) => {
  try { server.close(resolveP); } catch { resolveP(); }
})));
cleanupReport.serversClosed = Object.values(S).every(({ server }) => server.listening === false);

const contained = resolve(profile).startsWith(resolve(tmpdir()) + sep) &&
  basename(profile).startsWith('oc-crawl-guard-');
cleanupReport.profileContained = contained;
if (contained) {
  for (let attempt = 0; attempt < 30; attempt++) {
    try { rmSync(profile, { recursive: true, force: true }); } catch {}
    if (!existsSync(profile)) break;
    await sleep(100);
  }
}
cleanupReport.profileRemoved = !existsSync(profile);
cleanupReport.ok = cleanupReport.chromeExited &&
  (cleanupReport.chromeProcessesWithProfileTag === 0 || cleanupReport.chromeProcessesWithProfileTag === null) &&
  cleanupReport.serversClosed &&
  cleanupReport.profileRemoved;

if (result) {
  result.cleanup = cleanupReport;
  if (result.status === 'PASS' && !cleanupReport.ok) {
    result.status = 'INCONCLUSIVE';
    result.statusReasons = [...(result.statusReasons ?? []), 'cleanup_incomplete'];
  }
  result.scope = result.scope || {};
  result.scope.harnessRuntimeMs = now();
  result.statusReasons = result.statusReasons ?? [];
}

process.stdout.write(JSON.stringify(result ?? { probe: 'crawl-child-guard-probe', status: 'INCONCLUSIVE', cleanup: cleanupReport }) + '\n');
process.exit(result?.status === 'PASS' ? 0 : 1);
