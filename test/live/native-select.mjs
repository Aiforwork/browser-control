// Opt-in real Chromium task evaluation: node test/live/native-select.mjs
// This launches an isolated scratch profile; it does not load or pair the extension.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep, basename } from 'node:path';
import { performance } from 'node:perf_hooks';
import { registerSelectOption } from '../../lib/tools/forms.js';
import * as dom from '../../lib/dom.js';
import { E, ToolError } from '../../lib/errors.js';
import { setFieldValue } from '../../lib/forms.js';
import { CdpManager } from '../../lib/cdp.js';
import { waitForDevToolsPort } from './devtools-port.mjs';

const chrome = process.env.CHROME_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium', '/usr/bin/google-chrome',
].find(existsSync);
if (!chrome) throw new Error('Set CHROME_PATH to run the real Chromium evaluation.');
const profile = mkdtempSync(join(tmpdir(), 'nx04-native-'));
const child = spawn(chrome, ['--headless=new', '--no-first-run', '--no-default-browser-check',
  '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'],
{ windowsHide: true, stdio: 'ignore' });
let socket;
try {
  const portFile = join(profile, 'DevToolsActivePort');
  const port = await waitForDevToolsPort(portFile, { isExited: () => child.exitCode !== null || child.signalCode !== null });
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let seq = 0;
  const pending = new Map();
  socket.onmessage = event => { const m = JSON.parse(event.data); if (!m.id) return;
    const p = pending.get(m.id); pending.delete(m.id);
    if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result); };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async expression => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result.value;
  };
  const browserVersion = await send('Browser.getVersion');
  const html = '<select id="s"><option value="a">A</option><option value="b">B</option></select>';
  const cases = [
    ['value', html, '', { value: 'b' }, 'b'],
    ['label-first', html, '', { label: 'B', value: 'a' }, 'b'],
    ['value-fallback', html, '', { label: 'missing', value: 'b' }, 'b'],
    ['empty-value', '<select id="s"><option value="a">A</option><option value="">Empty</option></select>', '', { value: '' }, ''],
    ['empty-label', '<select id="s"><option value="a">A</option><option value="b"></option></select>', '', { label: '' }, 'b'],
    ['unique-label-duplicate-value', '<select id="s"><option value="b">Wrong</option><option value="b">B</option></select>', '', { label: 'B' }, 'b', 'B'],
    ['duplicate-label', '<select id="s"><option value="a">B</option><option value="b">B</option></select>', '', { label: 'B', value: 'a' }, E.AMBIGUOUS],
    ['duplicate-value', '<select id="s"><option value="b">A</option><option value="b">B</option></select>', '', { value: 'b' }, E.AMBIGUOUS],
    ['no-match-bounded', '<select id="s">' + Array.from({ length: 240 }, (_, i) => `<option value="${i}">${'SENSITIVE'.repeat(50)}</option>`).join('') + '</select>', '', { value: 'absent' }, E.NOT_INTERACTIVE],
    ['disabled-select', html.replace('id="s"', 'id="s" disabled'), '', { value: 'b' }, E.NOT_INTERACTIVE],
    ['disabled-fieldset', `<fieldset disabled>${html}</fieldset>`, '', { value: 'b' }, E.NOT_INTERACTIVE],
    ['fieldset-first-legend-control', `<fieldset disabled><legend>${html}</legend></fieldset>`, '', { value: 'b' }, 'b'],
    ['disabled-option', html.replace('value="b"', 'value="b" disabled'), '', { value: 'b' }, E.NOT_INTERACTIVE],
    ['disabled-optgroup', '<select id="s"><option value="a">A</option><optgroup disabled label="G"><option value="b">B</option></optgroup></select>', '', { value: 'b' }, E.NOT_INTERACTIVE],
    ['multiple', html.replace('id="s"', 'id="s" multiple'), '', { value: 'b' }, E.UNSUPPORTED],
    ['wrong-tag', '<input id="s">', '', { value: 'b' }, E.NOT_INTERACTIVE],
    ['missing-input', html, '', {}, E.BAD_ARGS],
    ['sync-revert', html, 's.onchange=()=>s.selectedIndex=0', { value: 'b' }, E.ASSERTION_FAILED],
    ['sync-remove-option', html, 's.onchange=()=>s.options[1].remove()', { value: 'b' }, E.ASSERTION_FAILED],
    ['sync-lookalike-option', html, 's.onchange=()=>{const o=s.options[1];o.replaceWith(o.cloneNode(true));s.selectedIndex=1}', { value: 'b' }, E.ASSERTION_FAILED],
    ['sync-remove-select', html, 's.onchange=()=>s.remove()', { value: 'b' }, E.STALE_REF],
    ['sync-adopt-select', html, 's.onchange=()=>document.implementation.createHTMLDocument().body.append(s)', { value: 'b' }, E.STALE_REF],
    ['sync-reorder-identity-control', html, 's.onchange=()=>s.prepend(s.options[1])', { value: 'b' }, 'b'],
    ['sync-value-intent-change', html, 's.onchange=()=>s.options[1].value="c"', { value: 'b' }, E.ASSERTION_FAILED],
    ['sync-label-intent-change', html, 's.onchange=()=>s.options[1].label="C"', { label: 'B' }, E.ASSERTION_FAILED],
    ['unused-value-may-change', html, 's.onchange=()=>s.options[1].value="c"', { label: 'B', value: 'b' }, 'c'],
    ['unused-label-may-change', html, 's.onchange=()=>s.options[1].label="C"', { value: 'b' }, 'b', 'C'],
  ];
  const results = [];
  for (const [name, markup, script, args, expected, label] of cases) {
    await evaluate(`document.body.innerHTML=${JSON.stringify(markup)};globalThis.s=document.getElementById('s');globalThis.events=[];s.addEventListener('input',()=>events.push('input'));s.addEventListener('change',()=>events.push('change'));${script}`);
    const remote = await send('Runtime.evaluate', { expression: 's', returnByValue: false });
    const { node } = await send('DOM.describeNode', { objectId: remote.result.objectId });
    await send('Runtime.releaseObject', { objectId: remote.result.objectId });
    const TOOLS = new Map();
    const manager = { send: (_tab, method, params) => send(method, params) };
    registerSelectOption({ TOOLS, o: async () => 1, Y() {}, te: (c, m, o) => new ToolError(c, m, o), E,
      H: async () => ({ entry: { backendNodeId: node.backendNodeId, ref: 'e1', frame: null }, sessionId: null }), dom, M: manager });
    const started = performance.now();
    let outcome;
    try { outcome = await TOOLS.get('select_option')(args); }
    catch (error) { outcome = error; }
    let failure = null;
    try {
      if (String(expected).startsWith('E_')) {
        assert.equal(outcome.code, expected);
        assert.ok(outcome.message.length < 300 && !outcome.message.includes('SENSITIVE'));
        if (!name.startsWith('sync-')) assert.deepEqual(await evaluate('events'), []);
      } else {
        assert.equal(outcome.data?.value, expected);
        if (label !== undefined) assert.equal(outcome.data?.label, label);
        const actual = await evaluate('({value:s.value,label:s.selectedOptions[0].label||s.selectedOptions[0].text})');
        assert.equal(actual.value, outcome.data.value);
        assert.equal(actual.label, outcome.data.label);
        assert.deepEqual(Object.keys(outcome.data).sort(), ['frame', 'label', 'ref', 'tabId', 'value']);
        assert.deepEqual(await evaluate('events'), ['input', 'change']);
      }
    } catch (error) { failure = error.message; }
    results.push({ task: name, ok: !failure, ms: +(performance.now() - started).toFixed(2), ...(failure ? { failure } : {}) });
  }
  await evaluate('document.body.innerHTML=\'<form><input id="name"><select id="s"><option value="a">A</option><option value="b">B</option></select></form>\'');
  const input = await send('Runtime.evaluate', { expression: 'document.getElementById("name")', returnByValue: false });
  const inputNode = await send('DOM.describeNode', { objectId: input.result.objectId });
  await send('Runtime.releaseObject', { objectId: input.result.objectId });
  const started = performance.now();
  const filled = await setFieldValue({ send: (_id, method, params) => send(method, params) }, 1, inputNode.node.backendNodeId, 'Nguyen Example');
  assert.equal(filled.applied, 'Nguyen Example');
  assert.equal(await evaluate('document.getElementById("name").value'), 'Nguyen Example');
  results.push({ task: 'fill-form-input-real-dom', ok: true, ms: +(performance.now() - started).toFixed(2) });
  await evaluate(`document.body.innerHTML='<iframe id="child"></iframe>';document.getElementById('child').srcdoc=${JSON.stringify(html)}`);
  for (let i = 0; i < 100; i++) {
    if (await evaluate('!!document.getElementById("child").contentDocument.getElementById("s")')) break;
    await new Promise(r => setTimeout(r, 10));
  }
  const beforeFrame = (await send('Page.getFrameTree')).frameTree.childFrames[0].frame;
  const identities = new CdpManager(); identities.applyFrameDoc(1, beforeFrame);
  const captured = identities.docIdentity(1, beforeFrame.id);
  const remoteSelect = await send('Runtime.evaluate', { expression: 'document.getElementById("child").contentDocument.getElementById("s")' });
  const childSelect = (await send('DOM.describeNode', { objectId: remoteSelect.result.objectId })).node;
  await send('Runtime.releaseObject', { objectId: remoteSelect.result.objectId });
  let actionCalls = 0;
  const childManager = { frameIdFor: () => beforeFrame.id, docIdentity: (tab, frame) => identities.docIdentity(tab, frame),
    send: (_tab, method, params) => { if (method === 'Runtime.callFunctionOn') actionCalls++; return send(method, params); } };
  const childTools = new Map();
  registerSelectOption({ TOOLS: childTools, o: async () => 1, Y() {}, te: (c, m, o) => new ToolError(c, m, o), E,
    H: async () => ({ entry: { backendNodeId: childSelect.backendNodeId, ref: 'f1e1', frame: 'f1' }, current: captured }), dom, M: childManager });
  const childStarted = performance.now();
  assert.equal((await childTools.get('select_option')({ value: 'b' })).data.value, 'b');
  await evaluate('document.getElementById("child").srcdoc="<input id=next>"');
  for (let i = 0; i < 100; i++) {
    if (await evaluate('!!document.getElementById("child").contentDocument.getElementById("next")')) break;
    await new Promise(r => setTimeout(r, 10));
  }
  const afterFrame = (await send('Page.getFrameTree')).frameTree.childFrames[0].frame;
  assert.equal(afterFrame.id, beforeFrame.id);
  assert.notEqual(afterFrame.loaderId, beforeFrame.loaderId);
  identities.applyFrameDoc(1, afterFrame);
  const callsBefore = actionCalls;
  await assert.rejects(childTools.get('select_option')({ value: 'b' }), { code: E.STALE_REF });
  assert.equal(actionCalls, callsBefore);
  results.push({ task: 'iframe-real-navigation-old-captured-identity-denied', ok: true, ms: +(performance.now() - childStarted).toFixed(2) });
  const times = results.map(r => r.ms).sort((a, b) => a - b);
  const failures = results.filter(r => !r.ok);
  console.log(JSON.stringify({ scope: 'real headless Chromium, actual select handler and DOM wrapper; no extension pairing',
    browser: browserVersion.product, passed: results.length - failures.length, failed: failures.length,
    metrics: { p50Ms: times[Math.floor(times.length * .5)], p95Ms: times[Math.min(times.length - 1, Math.floor(times.length * .95))],
      incorrectSelections: failures.filter(r => /unique-label-duplicate-value|value|label/.test(r.task)).length,
      falseSuccesses: failures.filter(r => r.task.startsWith('sync-')).length,
      modelCalls: 0, modelTokens: 0, note: 'No model invoked; elapsed times include assertions and CDP. Failure counters count failed task assertions.' }, results }, null, 2));
  if (results.some(r => !r.ok)) process.exitCode = 1;
} finally {
  socket?.close();
  child.kill();
  await new Promise(resolve => child.exitCode !== null ? resolve() : child.once('exit', resolve));
  for (let attempt = 0; attempt < 20; attempt++) {
    if (!resolve(profile).startsWith(resolve(tmpdir()) + sep) || !basename(profile).startsWith('nx04-native-')) throw new Error('Unexpected scratch profile path');
    try { rmSync(profile, { recursive: true, force: true }); break; }
    catch (error) { if (attempt === 19) throw error; await new Promise(r => setTimeout(r, 50)); }
  }
}
