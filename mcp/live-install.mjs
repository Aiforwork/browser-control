// Opt-in packaged artifact installation/pairing smoke test, isolated browser.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { resolve, join, dirname, sep, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { readZip, sha256 } from '../scripts/release.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(root, 'dist/release-manifest.json'), 'utf8'));
const archive = readFileSync(join(root, 'dist', manifest.zip));
assert.equal(sha256(archive), manifest.sha256);
const work = mkdtempSync(join(tmpdir(), 'nx-release-install-'));
const unpacked = join(work, 'extension'), profile = join(work, 'profile');
const browserPath = process.env.CHROME_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium',
].find(existsSync);
if (!browserPath) throw new Error('Set CHROME_PATH to a browser supporting unpacked extensions.');
const wait = ms => new Promise(r => setTimeout(r, ms));
const sockets = [];
const diagnostics = [];
async function connect(url) {
  const socket = new WebSocket(url); sockets.push(socket);
  await new Promise((r, j) => { socket.onopen = r; socket.onerror = j; });
  let id = 0; const pending = new Map();
  socket.onmessage = e => { const m = JSON.parse(e.data); if (!m.id) { if (/ServiceWorker|exceptionThrown/.test(m.method ?? '') && diagnostics.length < 30) diagnostics.push(m); return; } const p = pending.get(m.id); if (!p) return;
    pending.delete(m.id); clearTimeout(p.timer); m.error ? p.reject(Error(m.error.message)) : p.resolve(m.result); };
  return (method, params = {}) => new Promise((resolve, reject) => {
    const seq = ++id, timer = setTimeout(() => { pending.delete(seq); reject(Error('CDP timeout: ' + method)); }, 10000);
    pending.set(seq, { resolve, reject, timer }); socket.send(JSON.stringify({ id: seq, method, params }));
  });
}
let browser, browserSend, client, transport, clientB, transportB, fixture;
let browserStderr = '';
const started = Date.now();
try {
  for (const entry of readZip(archive)) {
    const path = resolve(unpacked, entry.name);
    assert.ok(path.startsWith(resolve(unpacked) + sep), 'ZIP entry must stay within unpack directory');
    mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, entry.data);
  }
  const installed = process.platform === 'win32'
    ? spawnSync('cmd.exe', ['/d', '/s', '/c', 'npm ci --ignore-scripts --no-audit --no-fund'], { cwd: join(unpacked, 'mcp'), encoding: 'utf8', windowsHide: true })
    : spawnSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: join(unpacked, 'mcp'), encoding: 'utf8' });
  assert.equal(installed.status, 0, installed.stderr);
  const reserve = createServer(); reserve.listen(0, '127.0.0.1'); await once(reserve, 'listening');
  const bridgePort = reserve.address().port; await new Promise(r => reserve.close(r));
  const token = randomBytes(24).toString('hex');
  client = new Client({ name: 'packaged-install-verifier', version: '1' });
  transport = new StdioClientTransport({ command: process.execPath, args: [join(unpacked, 'mcp/src/index.js')],
    env: { ...process.env, OPENCODE_CHROME_PORT: String(bridgePort), OPENCODE_CHROME_TOKEN: token }, stderr: 'pipe' });
  await client.connect(transport);
  browser = spawn(browserPath, ['--headless=new', '--no-first-run', '--no-default-browser-check',
    '--enable-extensions', '--enable-unsafe-extension-debugging',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'],
    { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  browser.stderr.on('data', chunk => { browserStderr = (browserStderr + String(chunk)).slice(-12000); });
  const portFile = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 300 && !existsSync(portFile); i++) await wait(50);
  assert.ok(existsSync(portFile), 'browser did not start its isolated debugging endpoint');
  const debugPort = Number(readFileSync(portFile, 'utf8').split('\n')[0]);
  const version = await (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).json();
  browserSend = await connect(version.webSocketDebuggerUrl);
  // Modern Chromium removes command-line extension loading in some builds.
  // This CDP method is enabled only on this disposable scratch profile.
  const extension = await browserSend('Extensions.loadUnpacked', { path: unpacked });
  assert.ok(extension.id, 'packaged extension did not install');
  const popup = await browserSend('Target.createTarget', { url: `chrome-extension://${extension.id}/popup.html` });
  const popupTarget = (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find(t => t.id === popup.targetId);
  const popupSend = await connect(popupTarget.webSocketDebuggerUrl);
  await popupSend('Runtime.enable');
  await popupSend('ServiceWorker.enable');
  await popupSend('ServiceWorker.startWorker', { scopeURL: `chrome-extension://${extension.id}/` }).catch(error => diagnostics.push({ startWorkerError: error.message }));
  let worker, workerSend;
  const ignoredTargets = new Set();
  const expectedName = JSON.parse(readFileSync(join(unpacked, 'manifest.json'), 'utf8')).name;
  for (let i = 0; i < 200; i++) {
    const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
    for (const candidate of targets.filter(t => t.type === 'service_worker' && t.url.startsWith('chrome-extension://') && !ignoredTargets.has(t.id))) {
      const candidateSend = await connect(candidate.webSocketDebuggerUrl);
      const info = await candidateSend('Runtime.evaluate', { expression: '({name:chrome.runtime.getManifest().name,version:chrome.runtime.getManifest().version})', returnByValue: true });
      if (info.result.value?.name === expectedName) {
        assert.equal(info.result.value.version, manifest.version);
        worker = candidate; workerSend = candidateSend; break;
      }
      ignoredTargets.add(candidate.id); sockets.at(-1).close();
    }
    if (worker) break; await wait(50);
  }
  if (!worker) {
    const targets = await browserSend('Target.getTargets');
    const internals = await browserSend('Target.createTarget', { url: 'chrome://extensions-internals' });
    const internalsTarget = (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find(t => t.id === internals.targetId);
    const internalsSend = await connect(internalsTarget.webSocketDebuggerUrl);
    await wait(500);
    const details = await internalsSend('Runtime.evaluate', { expression: 'document.body.innerText', returnByValue: true });
    let installedDetails;
    try { installedDetails = JSON.parse(details.result.value).filter(row => row.id === extension.id); }
    catch { installedDetails = String(details.result.value ?? '').slice(0, 2000); }
    console.error(JSON.stringify({ extension, targets: targets.targetInfos.map(t => ({ type: t.type, url: t.url })), diagnostics, internals: installedDetails }));
  }
  assert.ok(worker, 'browser did not load the packaged MV3 service worker; no pairing claim. ' + browserStderr);
  const runtime = await workerSend('Runtime.evaluate', { expression: 'chrome.runtime.getManifest().version', returnByValue: true });
  assert.equal(runtime.result.value, manifest.version);
  const config = { bridgeUrl: `ws://127.0.0.1:${bridgePort}`, token, allowRawCdp: true, preventFocusSteal: true };
  const configured = await workerSend('Runtime.evaluate', { expression: `chrome.storage.local.set({opencodeChromeConfig:${JSON.stringify(config)}})`, awaitPromise: true });
  assert.equal(configured.exceptionDetails, undefined);
  const tool = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.notEqual(r.isError, true, JSON.stringify(r)); return r; };
  let paired;
  for (let i = 0; i < 100; i++) {
    const r = await client.callTool({ name: 'chrome_tab', arguments: { action: 'browsers' } });
    if (/\[oc[a-z0-9]+\]/i.test(r.content?.[0]?.text ?? '')) { paired = r; break; } await wait(50);
  }
  assert.ok(paired, 'packaged extension did not pair to isolated bridge');
  fixture = createServer((_req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<title>Packaged fixture</title><input id="name"><select id="s"><option value="same">Wrong</option><option value="same">Right</option></select>' + Array.from({ length: 80 }, (_, i) => `<p>Packaged observation evidence ${i}: ${'retained historical content '.repeat(8)}</p>`).join('')); });
  fixture.listen(0, '127.0.0.1'); await once(fixture, 'listening');
  const url = `http://127.0.0.1:${fixture.address().port}/`;
  await tool('chrome_tab', { action: 'open', url, active: false });
  const queried = await workerSend('Runtime.evaluate', { expression: `chrome.tabs.query({}).then(t=>t.find(x=>x.url===${JSON.stringify(url)})?.id)`, awaitPromise: true, returnByValue: true });
  const tabId = queried.result.value; assert.ok(Number.isInteger(tabId));
  await tool('chrome_page', { action: 'snapshot', tabId, force: true });
  await tool('chrome_act', { action: 'set_value', tabId, selector: '#name', value: 'Packaged test' });
  await tool('chrome_act', { action: 'select_option', tabId, selector: '#s', label: 'Right' });
  const checked = await workerSend('Runtime.evaluate', { expression: `chrome.debugger.sendCommand({tabId:${tabId}},'Runtime.evaluate',{expression:'JSON.stringify({name:document.getElementById("name").value,label:document.getElementById("s").selectedOptions[0].text})',returnByValue:true})`, awaitPromise: true, returnByValue: true });
  assert.deepEqual(JSON.parse(checked.result.value.result.value), { name: 'Packaged test', label: 'Right' });
  const observe = JSON.parse((await tool('chrome_page', { action: 'observe', tabId, maxChars: 1024 })).content[0].text);
  assert.equal(observe.ok, true, JSON.stringify(observe));
  assert.ok(observe.nextCursor, 'fixture must produce a paginated observation');
  assert.equal(JSON.parse((await tool('chrome_page', { action: 'observe_read', obsId: observe.obsId })).content[0].text).ok, true);
  const citation = JSON.parse((await tool('chrome_page', { action: 'observe_cite', obsId: observe.obsId, spans: [{ start: 0, end: 20 }] })).content[0].text);
  assert.equal(citation.ok, true, JSON.stringify(citation));
  const cached = JSON.parse((await tool('chrome_page', { action: 'observe', tabId, maxChars: 1024 })).content[0].text);
  assert.equal(cached.cache.hit, true, JSON.stringify(cached));
  clientB = new Client({ name: 'packaged-isolation-verifier', version: '1' });
  transportB = new StdioClientTransport({ command: process.execPath, args: [join(unpacked, 'mcp/src/index.js')],
    env: { ...process.env, OPENCODE_CHROME_PORT: String(bridgePort), OPENCODE_CHROME_TOKEN: token }, stderr: 'pipe' });
  await clientB.connect(transportB);
  const observeBResponse = await clientB.callTool({ name: 'chrome_page', arguments: { action: 'observe', tabId, maxChars: 1024 } });
  const observeB = JSON.parse(observeBResponse.content[0].text);
  assert.equal(observeB.ok, true, JSON.stringify(observeB));
  const crossOwner = await clientB.callTool({ name: 'chrome_page', arguments: { action: 'observe_read', obsId: observe.obsId } });
  assert.equal(crossOwner.isError, true, 'another real stdio client must not read owner A');
  await tool('chrome_page', { action: 'observe_revoke' });
  for (const args of [{ action: 'observe_read', obsId: observe.obsId }, { action: 'observe_read', cursor: observe.nextCursor }, { action: 'observe_cite', obsId: observe.obsId, spans: [{ start: 0, end: 20 }] }]) {
    assert.equal((await client.callTool({ name: 'chrome_page', arguments: args })).isError, true, 'owner forget must invalidate retained access');
  }
  const retainedB = await clientB.callTool({ name: 'chrome_page', arguments: { action: 'observe_read', obsId: observeB.obsId } });
  assert.equal(JSON.parse(retainedB.content[0].text).ok, true, 'owner A forget must preserve owner B');
  assert.notEqual((await clientB.callTool({ name: 'chrome_page', arguments: { action: 'observe_revoke' } })).isError, true);
  await tool('chrome_tab', { action: 'close', tabId });
  console.log(JSON.stringify({ ok: true, version: manifest.version, source: manifest.source, artifactSha256: manifest.sha256,
    checks: { installed: true, pairedClients: 2, formValue: true, uniqueLabelDuplicateValue: true, historicalRead: true, citation: true, cacheHit: true, crossOwnerDenied: true, forgottenIdCursorCitationDenied: true, otherOwnerPreserved: true },
    browser: version.Browser, ms: Date.now() - started, scope: 'actual ZIP unpack/install, MV3 worker, isolated bridge pairing, form/select/observation tasks; scratch profile only' }, null, 2));
} finally {
  await clientB?.close(); await transportB?.close();
  await client?.close(); await transport?.close();
  await browserSend?.('Browser.close').catch(() => {});
  sockets.forEach(socket => socket.close());
  if (browser && browser.exitCode === null) { browser.kill(); await Promise.race([once(browser, 'exit'), wait(5000)]); }
  if (fixture) await new Promise(r => fixture.close(r));
  assert.ok(resolve(work).startsWith(resolve(tmpdir()) + sep) && basename(work).startsWith('nx-release-install-'));
  for (let i = 0; i < 30; i++) { try { rmSync(work, { recursive: true, force: true }); break; } catch (e) { if (i === 29) throw e; await wait(100); } }
}
