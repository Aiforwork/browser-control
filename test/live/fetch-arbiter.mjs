// NX05 live proof: direct CDP against an isolated scratch Chrome profile.
// It does NOT load or pair the extension. It drives the real Fetch arbiter
// state machine through a thin adapter over a raw page-target session.
//
// Claim under test: a denied destination receives ZERO requests at its origin,
// not merely that the final URL changed or extraction failed.
//
// Run: node test/live/fetch-arbiter.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep, basename } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fetchArbiter } from '../../lib/fetch-arbiter.mjs';

const chrome = process.env.CHROME_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium', '/usr/bin/google-chrome',
].find(existsSync);
if (!chrome) throw new Error('Set CHROME_PATH to run the real Chromium evaluation.');

const seen = { allowed: [], denied: [] };
const serve = (log) => new Promise(resolveServer => {
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    log.push(url.pathname + url.search);
    const html = body => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(body); };
    if (url.pathname === '/redirect-denied') { res.writeHead(302, { location: `http://127.0.0.1:${deniedPort}/denied-redirect` }); return res.end(); }
    if (url.pathname === '/redirect-allowed') { res.writeHead(302, { location: `http://127.0.0.1:${allowedPort}/final` }); return res.end(); }
    if (url.pathname === '/final') return html('<title>final</title>allowed');
    if (url.pathname === '/js-denied') return html(`<script>location.href='http://127.0.0.1:${deniedPort}/denied-js'</script>`);
    if (url.pathname === '/meta-denied') return html(`<meta http-equiv="refresh" content="0;url=http://127.0.0.1:${deniedPort}/denied-meta">`);
    if (url.pathname === '/img-page') return html('<img src="/img.png" alt="x"><p>img page</p>');
    if (url.pathname === '/img.png') { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(Buffer.alloc(0)); }
    return html('<title>seed</title>seed');
  });
  server.listen(0, '127.0.0.1', () => resolveServer(server));
});
const allowedServer = await serve(seen.allowed);
const deniedServer = await serve(seen.denied);
const allowedPort = allowedServer.address().port;
const deniedPort = deniedServer.address().port;
const A = `http://127.0.0.1:${allowedPort}`, B = `http://127.0.0.1:${deniedPort}`;

const profile = mkdtempSync(join(tmpdir(), 'nx05-fetch-'));
const child = spawn(chrome, ['--headless=new', '--no-first-run', '--no-default-browser-check',
  '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'],
{ windowsHide: true, stdio: 'ignore' });
let socket;
try {
  const portFile = join(profile, 'DevToolsActivePort');
  const until = Date.now() + 15000;
  while (!existsSync(portFile) && Date.now() < until) await new Promise(r => setTimeout(r, 30));
  const port = Number(readFileSync(portFile, 'utf8').split('\n')[0]);
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolveOpen, reject) => { socket.onopen = resolveOpen; socket.onerror = reject; });

  let seq = 0;
  const pending = new Map();
  const events = [];
  const failures = [];
  const commands = [];
  let arbiter;
  const manager = {
    sessions: new Map([[1, { tabId: 1, attached: true }]]),
    attachEpoch: () => 1,
    listFrames: () => [],
    ensureAttached: async () => ({ tabId: 1, attached: true }),
    rawSend: (tabId, method, params = {}) => { commands.push(method); return send(method, params); },
    mockStats: new Map(),
    mockStatsOf(tabId) { return this.mockStats.get(Number(tabId)) ?? { intercepted: 0, fulfilled: 0, continued: 0, blocked: 0, paused: 0 }; },
    listMockRules: () => [],
    replayStrict: new Set(),
    mockEnabled: new Set(),
  };
  const send = (method, params = {}) => new Promise((resolveSend, reject) => {
    const id = ++seq; pending.set(id, { resolve: resolveSend, reject }); socket.send(JSON.stringify({ id, method, params }));
  });
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.id) {
      const waiter = pending.get(message.id); pending.delete(message.id);
      if (message.error) waiter.reject(new Error(message.error.message)); else waiter.resolve(message.result);
      return;
    }
    events.push(message.method);
    if (message.method === 'Fetch.requestPaused') {
      arbiter.paused(1, null, message.params).catch(error => failures.push({ requestId: message.params.requestId, code: error.code ?? null, message: error.message }));
    }
  };
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
    return result.result.value;
  };
  const waitFor = async (label, predicate, timeoutMs = 2500) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await predicate()) return true;
      await new Promise(r => setTimeout(r, 25));
    }
    throw new Error(`timeout waiting for ${label}`);
  };
  const browserVersion = await send('Browser.getVersion');
  const sourceSha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();

  await send('Page.enable');
  await send('Runtime.enable');
  arbiter = fetchArbiter(manager);
  const owner = { purpose: 'nx05-live' };
  const guard = await arbiter.acquire(1, { owner, origins: [A] });
  const resourceGuard = await arbiter.acquire(1, { owner: { purpose: 'nx05-image' }, resources: ['Image'] });
  const guardInstalled = commands.filter(m => m === 'Fetch.enable').length === 1;
  assert.equal(guardInstalled, true, 'one Fetch subscription for two consumers');

  const denied = [];
  const attempt = async (label, path) => {
    const beforeDenied = seen.denied.length;
    const beforeAllowed = seen.allowed.length;
    const navigation = await send('Page.navigate', { url: `${A}${path}` }).catch(error => ({ errorText: error.message }));
    await new Promise(r => setTimeout(r, 150)); // allow the paused chain to be issued and drained
    await waitFor(`${label} terminal`, async () => seen.denied.length > beforeDenied || seen.allowed.length > beforeAllowed || Boolean(navigation.errorText), 2500).catch(() => {});
    await new Promise(r => setTimeout(r, 250)); // bounded drain of any queued pause the browser issued
    denied.push({ label, path, navigationError: navigation.errorText ?? null, deniedRequests: seen.denied.length - beforeDenied, allowedRequests: seen.allowed.length - beforeAllowed });
  };

  await attempt('cross-origin redirect', '/redirect-denied');
  await attempt('script navigation', '/js-denied');
  await attempt('meta refresh', '/meta-denied');

  const deniedTotal = seen.denied.length;
  const blockedStats = manager.mockStatsOf(1).blocked;
  const denies = denied.every(r => r.deniedRequests === 0);
  assert.equal(deniedTotal, 0, `denied destination must receive zero requests, saw ${JSON.stringify(seen.denied)}`);
  assert.ok(blockedStats >= 3, `arbiter must report each denial, blocked=${blockedStats}`);

  // Positive control: a same-origin redirect must still complete.
  await send('Page.navigate', { url: `${A}/redirect-allowed` });
  await waitFor('allowed redirect final URL', async () => (await evaluate('location.pathname')) === '/final');
  const allowedFinal = await evaluate('document.title');
  assert.equal(allowedFinal, 'final');
  assert.ok(seen.allowed.filter(p => p === '/final').length >= 1, 'allowed redirect reached the origin');

  // Resource policy positive control: Image is denied, the document still loads.
  const beforeImage = seen.allowed.filter(p => p === '/img.png').length;
  const blockedBefore = manager.mockStatsOf(1).blocked;
  await send('Page.navigate', { url: `${A}/img-page` });
  await waitFor('image policy decision', async () => manager.mockStatsOf(1).blocked > blockedBefore);
  await new Promise(r => setTimeout(r, 250));
  assert.equal(seen.allowed.filter(p => p === '/img.png').length - beforeImage, 0, 'Image request must not reach the origin');
  assert.equal(await evaluate('document.querySelector("p").textContent'), 'img page', 'document itself still loaded');

  await guard.release();
  await resourceGuard.release();
  const disabled = commands.filter(m => m === 'Fetch.disable').length;

  const result = {
    scope: 'NX05 Fetch arbiter, real headless Chromium via direct CDP; no extension pairing',
    sourceSha, browser: browserVersion.product, guardInstalled,
    fetchEnableCommands: commands.filter(m => m === 'Fetch.enable').length,
    fetchDisableCommands: disabled,
    deniedAttempts: denied,
    deniedServerRequests: seen.denied,
    deniedDestinationRequestCount: deniedTotal,
    blockedStats,
    positives: { allowedRedirectFinalUrl: '/final', allowedRedirectTitle: allowedFinal, allowedOriginRequests: seen.allowed, imageRequestsReachingOrigin: 0 },
    pauseHandlerFailures: failures,
    claimed: 'denied destinations receive zero requests; same-origin redirect and document still work',
    passed: deniedTotal === 0 && denies && failures.length === 0 && disabled === 1,
  };
  console.log(JSON.stringify(result, null, 2));
  if (!result.passed) process.exitCode = 1;
} finally {
  socket?.close();
  child.kill();
  await new Promise(resolveExit => child.exitCode !== null ? resolveExit() : child.once('exit', resolveExit));
  allowedServer.close();
  deniedServer.close();
  for (let attempt = 0; attempt < 20; attempt++) {
    if (!resolve(profile).startsWith(resolve(tmpdir()) + sep) || !basename(profile).startsWith('nx05-fetch-')) throw new Error('Unexpected scratch profile path');
    try { rmSync(profile, { recursive: true, force: true }); break; }
    catch (error) { if (attempt === 19) throw error; await new Promise(r => setTimeout(r, 50)); }
  }
}
