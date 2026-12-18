// NX04b - read-only platform AX observation probe (native <select> + ARIA combobox/listbox).
//
// Scope: ONE real Chrome launched against a disposable profile and an ephemeral local
// fixture, ONE Accessibility.getFullAXTree read, ONE Runtime.evaluate DOM-truth read.
// No clicks, no key/input events, no dropdown opening, no extension pairing, no bridge
// port 18760, no user profile, no external pages.
//
// What this file does NOT do: it does not prove human-visible popup content, does not
// pass NX04, does not grant any action permission, and does not synthesize IDs or claim
// that AX inference equals ground truth. Declared DOM facts and observed AX facts are
// reported side by side; the comparisons are observations, not contract decisions.
//
// Run: node test/live/control-observation-probe.mjs
// Evidence (gitignored): dist/control-observation-platform.json, dist/control-observation-platform.log
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';

const TAG = `nx04b-ctlobs-${randomBytes(4).toString('hex')}`;
const MAX_OWNED_STARTUPS = 2;
const DEADLINE_MS = 120000;
const AX_MAX_NODES_PER_CASE = 24;
const AX_MAX_DEPTH = 6;
const OUT_DIR = resolve(process.cwd(), 'dist');
const OUT_JSON = join(OUT_DIR, 'control-observation-platform.json');
const OUT_LOG = join(OUT_DIR, 'control-observation-platform.log');

const chrome = process.env.CHROME_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium',
].find(existsSync);
if (!chrome) throw new Error('Set CHROME_PATH to run the real platform AX observation.');

// ---------------------------------------------------------------------------------------
// Fixture: static, same-page, known truth. Every control carries a unique aria-label token
// so AX nodes can be located without inventing IDs. Nothing here is interactive-triggered.
// ---------------------------------------------------------------------------------------
const FIXTURE_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>nx04b control observation fixture</title>
<style>
  body { font: 14px system-ui; margin: 8px; }
  .case { margin: 0 0 12px; }
  .spacer { height: 40px; }
  #c3-list { display: none; }
</style></head><body>
<h1>NX04b static control fixture</h1>

<div class="case">
  <select id="c1" aria-label="nx04b:c1">
    <optgroup label="c1-group-a">
      <option value="a1">c1-opt-a1-selected</option>
      <option value="a2" disabled>c1-opt-a2-disabled</option>
      <option value="a3" hidden>c1-opt-a3-hidden</option>
    </optgroup>
    <optgroup label="c1-group-b">
      <option value="b1">c1-opt-b1</option>
      <option value="b2" selected>c1-opt-b2-selected</option>
    </optgroup>
  </select>
</div>

<div class="case">
  <select id="c2" aria-label="nx04b:c2" multiple size="4">
    <option value="m1" selected>c2-opt-m1-selected</option>
    <option value="m2" selected>c2-opt-m2-selected</option>
    <option value="m3" disabled>c2-opt-m3-disabled</option>
    <option value="m4">c2-opt-m4</option>
  </select>
</div>

<div class="case">
  <div id="c3" role="combobox" tabindex="0" aria-label="nx04b:c3"
       aria-expanded="false" aria-haspopup="listbox" aria-controls="c3-list">c3 current text</div>
  <ul id="c3-list" role="listbox" aria-label="nx04b:c3-list">
    <li id="c3-o1" role="option" aria-selected="true">c3-opt-1-selected</li>
    <li id="c3-o2" role="option" aria-disabled="true">c3-opt-2-disabled</li>
    <li id="c3-o3" role="option">c3-opt-3</li>
  </ul>
</div>

<div class="case">
  <div id="c4" role="combobox" tabindex="0" aria-label="nx04b:c4"
       aria-expanded="true" aria-haspopup="listbox" aria-controls="c4-list">c4 current text</div>
  <ul id="c4-list" role="listbox" aria-label="nx04b:c4-list">
    <li id="c4-o1" role="option" aria-selected="true">c4-opt-1-selected</li>
    <li id="c4-o2" role="option" aria-disabled="true">c4-opt-2-disabled</li>
    <li id="c4-o3" role="option">c4-opt-3</li>
  </ul>
</div>

<div class="case">
  <div id="c5" role="listbox" aria-label="nx04b:c5">
    <div id="c5-o1" role="option" aria-posinset="1" aria-setsize="1000" aria-selected="true">c5-opt-1</div>
    <div id="c5-o2" role="option" aria-posinset="2" aria-setsize="1000">c5-opt-2</div>
  </div>
</div>

<div class="case">
  <div id="c6" role="listbox" aria-label="nx04b:c6" aria-multiselectable="true">
    <div id="c6-o1" role="option" aria-selected="false">c6-opt-1</div>
    <div id="c6-o2" role="option" aria-selected="true">c6-opt-2</div>
  </div>
</div>
<div class="spacer"></div>
</body></html>`;

const TOKENS = [
  'nx04b:c1', 'nx04b:c2', 'nx04b:c3', 'nx04b:c3-list',
  'nx04b:c4', 'nx04b:c4-list', 'nx04b:c5', 'nx04b:c6',
];
// Explicit token -> declared DOM case key map. No string surgery: the previous
// derive-from-token approach silently produced zero rows for the hyphenated keys.
const TOKEN_CASE_KEY = {
  'nx04b:c1': 'c1', 'nx04b:c2': 'c2',
  'nx04b:c3': 'c3', 'nx04b:c3-list': 'c3List',
  'nx04b:c4': 'c4', 'nx04b:c4-list': 'c4List',
  'nx04b:c5': 'c5', 'nx04b:c6': 'c6',
};

// One bounded evaluate. Reads layout facts only; dispatches no events and mutates nothing.
const DOM_TRUTH_EXPR = `(() => {
  const round = (n) => Math.round(n * 100) / 100;
  const styleOf = (el) => { const s = getComputedStyle(el); return { display: s.display, visibility: s.visibility, opacity: s.opacity }; };
  const boxOf = (el) => { const r = el.getBoundingClientRect(); return { x: round(r.x), y: round(r.y), width: round(r.width), height: round(r.height), clientRects: el.getClientRects().length }; };
  const optionFacts = (o) => ({
    text: (o.textContent || '').trim(),
    value: o.getAttribute('value'),
    selected: o.selected,
    defaultSelected: o.defaultSelected,
    disabled: o.disabled,
    disabledAttr: o.hasAttribute('disabled'),
    hiddenAttr: o.hasAttribute('hidden'),
    group: o.parentElement && o.parentElement.tagName === 'OPTGROUP' ? o.parentElement.getAttribute('label') : null,
    role: o.getAttribute('role'),
    ariaSelected: o.getAttribute('aria-selected'),
    ariaDisabled: o.getAttribute('aria-disabled'),
    ariaPosinset: o.getAttribute('aria-posinset'),
    ariaSetsize: o.getAttribute('aria-setsize'),
    style: styleOf(o),
    box: boxOf(o),
  });
  const caseOf = (id) => {
    const root = document.getElementById(id);
    if (!root) return { present: false };
    const facts = {
      present: true,
      tag: root.tagName.toLowerCase(),
      role: root.getAttribute('role'),
      ariaLabel: root.getAttribute('aria-label'),
      ariaExpanded: root.getAttribute('aria-expanded'),
      ariaControls: root.getAttribute('aria-controls'),
      ariaHaspopup: root.getAttribute('aria-haspopup'),
      ariaMultiselectable: root.getAttribute('aria-multiselectable'),
      style: styleOf(root),
      box: boxOf(root),
    };
    if (root.tagName === 'SELECT') {
      facts.multiple = root.multiple;
      facts.size = root.size;
      facts.selectedIndex = root.selectedIndex;
      facts.value = root.value;
      facts.declaredOptionCount = root.querySelectorAll('option').length;
      facts.optgroups = Array.prototype.map.call(root.querySelectorAll('optgroup'), (g) => g.getAttribute('label'));
      facts.options = Array.prototype.map.call(root.querySelectorAll('option'), optionFacts);
    } else {
      facts.declaredOptionCount = root.querySelectorAll('[role="option"]').length;
      facts.options = Array.prototype.map.call(root.querySelectorAll('[role="option"]'), optionFacts);
    }
    return facts;
  };
  return {
    url: location.href,
    title: document.title,
    readyState: document.readyState,
    viewport: { width: innerWidth, height: innerHeight },
    cases: {
      c1: caseOf('c1'), c2: caseOf('c2'),
      c3: caseOf('c3'), c3List: caseOf('c3-list'),
      c4: caseOf('c4'), c4List: caseOf('c4-list'),
      c5: caseOf('c5'), c6: caseOf('c6'),
    },
    counts: {
      selects: document.querySelectorAll('select').length,
      options: document.querySelectorAll('option').length,
      ariaOptions: document.querySelectorAll('[role="option"]').length,
      ariaListboxes: document.querySelectorAll('[role="listbox"]').length,
      ariaComboboxes: document.querySelectorAll('[role="combobox"]').length,
      ariaControlsRefs: Array.prototype.map.call(document.querySelectorAll('[aria-controls]'), (el) => ({
        id: el.id,
        controls: el.getAttribute('aria-controls'),
        targetExists: Boolean(document.getElementById(el.getAttribute('aria-controls'))),
      })),
    },
  };
})()`;

// ---------------------------------------------------------------------------------------
// Owned-resource registry: every allocation is registered at the moment it is made.
// ---------------------------------------------------------------------------------------
const owned = [];
const notes = [];
const note = (step, detail) => notes.push({ at: new Date().toISOString(), step, detail });
function own(kind, handle) {
  const entry = { kind, handle, allocatedAt: new Date().toISOString() };
  owned.push(entry);
  note('allocate', { kind, pid: handle?.pid ?? null });
  return handle;
}

const startedAt = Date.now();
const deadlineAt = startedAt + DEADLINE_MS;
let deadlineHit = false;
let startupCount = 0;
let socket = null;
let child = null;
let server = null;
let profile = null;
let exitInfo = null;

const deadlineTimer = setTimeout(() => {
  deadlineHit = true;
  try { socket?.close(); } catch { /* owned socket only */ }
}, DEADLINE_MS);
deadlineTimer.unref?.();

const remaining = () => Math.max(0, deadlineAt - Date.now());
function raceMs(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label}: exceeded ${ms}ms`)), ms);
    timer.unref?.();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
const sendDeadline = (p, label) => raceMs(p, Math.max(1, Math.min(remaining(), 30000)), label);

let seq = 0;
const pending = new Map();
const events = [];
const failures = [];

function send(method, params = {}) {
  if (!socket || socket.readyState !== 1) return Promise.reject(new Error(`socket not open for ${method}`));
  const id = ++seq;
  const promise = new Promise((resolveSend, reject) => pending.set(id, { resolve: resolveSend, reject }));
  socket.send(JSON.stringify({ id, method, params }));
  return sendDeadline(promise, method);
}

function waitForEvent(method, timeoutMs = 8000) {
  if (events.includes(method)) return Promise.resolve();
  return new Promise((resolveEvent, rejectEvent) => {
    const limit = Math.min(timeoutMs, Math.max(1, remaining()));
    const timer = setTimeout(() => {
      eventWaiters.delete(waiter);
      rejectEvent(new Error(`event timeout ${method}`));
    }, limit);
    timer.unref?.();
    const waiter = message => {
      if (message.method !== method) return;
      clearTimeout(timer);
      eventWaiters.delete(waiter);
      resolveEvent();
    };
    eventWaiters.add(waiter);
  });
}
const eventWaiters = new Set();

const sha256 = text => createHash('sha256').update(text).digest('hex');
const clip = (value, max) => {
  const text = typeof value === 'string' ? value : value == null ? '' : String(value);
  return text.length <= max ? text : `${text.slice(0, max)}…(${text.length}B)`;
};

const PROP_WHITELIST = new Set([
  'expanded', 'selected', 'disabled', 'multiselectable', 'controls', 'haspopup',
  'focusable', 'focused', 'hidden', 'setsize', 'posinset', 'required', 'readonly',
  'invalid', 'valuemin', 'valuemax', 'valuetext', 'activedescendant', 'owns', 'live',
  'atomic', 'relevant', 'orientation', 'multiline', 'autocomplete',
]);

function propValue(prop) {
  const value = prop.value ?? {};
  const out = { type: value.type ?? null };
  if (typeof value.value === 'object' && value.value !== null) out.value = clip(JSON.stringify(value.value), 200);
  else out.value = value.value ?? null;
  if (Array.isArray(value.relatedNodes)) {
    out.relatedBackendDOMNodeIds = value.relatedNodes.map(node => node.backendDOMNodeId ?? node.backendNodeId ?? null).slice(0, 8);
    out.relatedNodeCount = value.relatedNodes.length;
  }
  return out;
}

function summarizeNode(node, extra = {}) {
  const properties = {};
  for (const prop of node.properties ?? []) {
    if (PROP_WHITELIST.has(prop.name)) properties[prop.name] = propValue(prop);
  }
  return {
    nodeId: node.nodeId,
    role: node.role?.value ?? null,
    name: clip(node.name?.value ?? '', 80),
    ignored: node.ignored === true,
    ignoredReasons: (node.ignoredReasons ?? []).map(reason => reason.name).slice(0, 4),
    backendDOMNodeId: node.backendDOMNodeId ?? null,
    childCount: (node.childIds ?? []).length,
    properties,
    ...extra,
  };
}

async function axeRead(byId, rootId) {
  const out = [];
  const seen = new Set();
  const queue = [[rootId, 0]];
  while (queue.length && out.length < AX_MAX_NODES_PER_CASE) {
    const [nodeId, depth] = queue.shift();
    if (seen.has(nodeId)) continue;
    seen.add(nodeId);
    const node = byId.get(nodeId);
    if (!node) continue;
    out.push(summarizeNode(node, { depth }));
    if (depth < AX_MAX_DEPTH) for (const childId of node.childIds ?? []) queue.push([childId, depth + 1]);
  }
  return { nodes: out, truncated: out.length >= AX_MAX_NODES_PER_CASE };
}

function buildReport(extra) {
  return { tag: TAG, probe: 'test/live/control-observation-probe.mjs', ...extra };
}

function writeEvidence(report) {
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(OUT_JSON, `${JSON.stringify(report, null, 2)}\n`);
  const lines = [];
  lines.push(`${report.tag} ${report.generatedAt}`);
  lines.push(`scope=${report.scope}`);
  lines.push(`chrome=${report.chrome?.product ?? 'unknown'} protocol=${report.chrome?.protocolVersion ?? 'unknown'}`);
  lines.push(`probeSha256=${report.probeSha256} fixtureSha256=${report.fixtureSha256}`);
  lines.push(`reads axCalls=${report.reads?.axCalls} evaluateCalls=${report.reads?.evaluateCalls}`);
  lines.push(`axNodes=${report.ax?.treeNodeCount} ignored=${report.ax?.ignoredNodeCount}`);
  for (const [id, entry] of Object.entries(report.ax?.tokens ?? {})) {
    const root = entry.nodes?.[0];
    lines.push(`token ${id}: matches=${entry.matchCount} role=${root?.role ?? 'ABSENT'} ignored=${root?.ignored ?? '-'} children=${root?.childCount ?? '-'} subtree=${entry.subtree?.nodes?.length ?? 0}${entry.subtree?.truncated ? '+truncated' : ''}`);
  }
  for (const item of report.comparisons ?? []) {
    lines.push(`cmp ${item.case} | ${item.field} | declared=${JSON.stringify(item.declared)} | observed=${JSON.stringify(item.observed)}`);
  }
  lines.push(`cleanup=${JSON.stringify(report.cleanup)}`);
  writeFileSync(OUT_LOG, `${lines.join('\n')}\n`);
}

let report = null;
try {
  const fixture = FIXTURE_HTML;
  const instance = await new Promise((resolveServer, rejectServer) => {
    const instance = createServer((req, res) => {
      if (req.url !== '/fixture') { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('not found'); }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(fixture);
    });
    instance.once('error', rejectServer);
    instance.listen(0, '127.0.0.1', () => resolveServer(instance));
  });
  server = own('http-server', instance);
  const port = server.address().port;
  const fixtureUrl = `http://127.0.0.1:${port}/fixture`;
  note('fixture', { port, url: fixtureUrl });

  if (startupCount >= MAX_OWNED_STARTUPS) throw new Error('owned Chrome startup budget exhausted');
  startupCount++;
  profile = mkdtempSync(join(tmpdir(), `${TAG}-profile-`));
  own('profile', profile);
  const launchArgs = [
    '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--metrics-recording-only', '--no-pings',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
  ];
  child = spawn(chrome, launchArgs, { windowsHide: true, stdio: 'ignore' });
  own('chrome', child);
  child.once('exit', (code, signal) => { exitInfo = { code, signal, at: new Date().toISOString() }; note('exit', exitInfo); });

  const portFile = join(profile, 'DevToolsActivePort');
  const waitUntil = Date.now() + 20000;
  while (!existsSync(portFile)) {
    if (child.exitCode !== null) throw new Error(`chrome exited early code=${child.exitCode}`);
    if (Date.now() > waitUntil) throw new Error('DevToolsActivePort timeout');
    await new Promise(r => setTimeout(r, 30));
  }
  const debugPort = Number(readFileSync(portFile, 'utf8').split('\n')[0]);
  if (!Number.isInteger(debugPort) || debugPort <= 0) throw new Error(`bad debug port ${debugPort}`);
  note('debug-port', { debugPort });

  const targets = await sendDeadline((await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json(), 'json/list');
  const pageTarget = targets.find(target => target.type === 'page');
  if (!pageTarget) throw new Error('no page target');

  own('ws-page', pageTarget);
  socket = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await raceMs(new Promise((resolveOpen, rejectOpen) => {
    socket.onopen = resolveOpen;
    socket.onerror = () => rejectOpen(new Error('ws error'));
  }), Math.min(remaining(), 10000) || 1, 'ws open');

  socket.onmessage = event => {
    let message;
    try { message = JSON.parse(event.data); } catch { failures.push({ stage: 'parse', bytes: String(event.data).length }); return; }
    if (message.id) {
      const waiter = pending.get(message.id);
      pending.delete(message.id);
      if (!waiter) return;
      if (message.error) waiter.reject(new Error(`${message.error.code}: ${message.error.message}`));
      else waiter.resolve(message.result);
      return;
    }
    events.push(message.method);
    for (const waiter of [...eventWaiters]) waiter(message);
  };
  socket.onclose = () => {
    for (const [, waiter] of pending) waiter.reject(new Error('socket closed'));
    pending.clear();
  };

  const version = await send('Browser.getVersion');
  await send('Page.enable');
  const loadWait = waitForEvent('Page.loadEventFired', 15000);
  await send('Page.navigate', { url: fixtureUrl });
  await loadWait;

  // ONE DOM truth read.
  const domRead = await send('Runtime.evaluate', { expression: DOM_TRUTH_EXPR, returnByValue: true, awaitPromise: false });
  if (domRead.exceptionDetails) throw new Error(`DOM truth evaluate failed: ${domRead.exceptionDetails.text}`);
  const declared = domRead.result.value;
  if (declared?.readyState !== 'complete') throw new Error(`fixture not settled: ${declared?.readyState}`);

  // ONE AX read.
  const ax = await send('Accessibility.getFullAXTree', {});
  const axNodes = Array.isArray(ax?.nodes) ? ax.nodes : [];
  if (!axNodes.length) throw new Error('empty AX tree');

  const byId = new Map(axNodes.map(node => [node.nodeId, node]));
  const ignoredNodeCount = axNodes.filter(node => node.ignored === true).length;
  const roleHistogram = {};
  for (const node of axNodes) {
    const role = node.role?.value ?? '(none)';
    roleHistogram[role] = (roleHistogram[role] ?? 0) + 1;
  }
  const roleTop = Object.entries(roleHistogram).sort((a, b) => b[1] - a[1]).slice(0, 16)
    .map(([role, count]) => ({ role, count }));

  const tokens = {};
  const declaredOptionsForToken = token => {
    const key = TOKEN_CASE_KEY[token];
    return key ? (declared.cases?.[key]?.options ?? []) : [];
  };
  const namePresence = new Map();
  for (const node of axNodes) {
    const name = (node.name?.value ?? '').trim();
    if (!name) continue;
    const entry = namePresence.get(name) ?? { occurrences: 0, ignored: 0, withBackendNodeId: 0, roles: [] };
    entry.occurrences++;
    if (node.ignored === true) entry.ignored++;
    if (node.backendDOMNodeId != null) entry.withBackendNodeId++;
    const role = node.role?.value ?? null;
    if (role && !entry.roles.includes(role)) entry.roles.push(role);
    namePresence.set(name, entry);
  }
  for (const token of TOKENS) {
    const matches = axNodes.filter(node => (node.name?.value ?? '').trim() === token);
    const root = matches[0] ?? null;
    tokens[token] = {
      matchCount: matches.length,
      matchedNodeIds: matches.map(node => node.nodeId),
      nodes: matches.slice(0, 2).map(node => summarizeNode(node)),
      subtree: root ? await axeRead(byId, root.nodeId) : null,
      declaredOptionPresence: declaredOptionsForToken(token).map(option => ({
        text: option.text,
        inAxTree: namePresence.has(option.text),
        ...(namePresence.get(option.text) ?? { occurrences: 0, ignored: 0, withBackendNodeId: 0, roles: [] }),
      })),
    };
  }

  const findByExactName = name => axNodes
    .filter(node => (node.name?.value ?? '').trim() === name)
    .map(node => {
      const chain = [];
      let cursor = node;
      for (let depth = 0; cursor && depth < 5; depth++) {
        chain.push({ nodeId: cursor.nodeId, role: cursor.role?.value ?? null, name: clip(cursor.name?.value ?? '', 48) });
        cursor = cursor.parentId ? byId.get(cursor.parentId) : null;
      }
      return { nodeId: node.nodeId, role: node.role?.value ?? null, ignored: node.ignored === true, properties: summarizeNode(node).properties, chain };
    });

  const subtreeOf = token => tokens[token]?.subtree?.nodes ?? [];
  const nodesWithRole = (token, roles) => subtreeOf(token).filter(node => roles.includes(node.role));
  const nodesWithProp = (token, prop) => subtreeOf(token).filter(node => node.properties?.[prop]?.value === true);
  const namesOf = nodes => nodes.map(node => node.name);
  const controlRelations = axNodes
    .flatMap(node => (node.properties ?? []).filter(prop => prop.name === 'controls').map(prop => ({ from: clip(node.name?.value ?? '', 48), fromRole: node.role?.value ?? null, to: prop.value?.relatedNodes?.map(rel => rel.backendDOMNodeId ?? rel.backendNodeId ?? null) ?? [], raw: propValue(prop) })));

  const comparisons = [];
  const addCmp = (caseId, field, declaredValue, observedValue, noteText = null) => {
    comparisons.push({ case: caseId, field, declared: declaredValue, observed: observedValue, note: noteText });
  };

  // C1 - closed native single select.
  const c1 = declared.cases.c1;
  const c1Options = nodesWithRole('nx04b:c1', ['option', 'menuitem', 'menuitemradio', 'listbox', 'menu']);
  addCmp('c1', 'native closed select: declared vs AX exposure',
    { tag: c1.tag, multiple: c1.multiple, declaredOptionCount: c1.declaredOptionCount, selectedIndex: c1.selectedIndex },
    { rootRole: tokens['nx04b:c1'].nodes[0]?.role ?? 'ABSENT', rootProperties: tokens['nx04b:c1'].nodes[0]?.properties ?? null, descendantRoles: nodesWithRole('nx04b:c1', ['option', 'menuitem', 'menu', 'listbox', 'group']).map(node => ({ role: node.role, name: node.name, ignored: node.ignored })), declaredOptionCount: c1.declaredOptionCount },
    'closed native select observed with no interaction; popup content was never opened');
  addCmp('c1', 'declared option count vs AX descendant option-ish nodes',
    c1.declaredOptionCount,
    { optionRoleNodes: c1Options.filter(node => ['option', 'menuitem', 'menuitemradio'].includes(node.role)).length, subtreeTruncated: tokens['nx04b:c1'].subtree?.truncated ?? null });
  addCmp('c1', 'declared selected option vs AX selected',
    c1.options.filter(option => option.selected).map(option => ({ text: option.text, value: option.value, defaultSelected: option.defaultSelected })),
    namesOf(nodesWithProp('nx04b:c1', 'selected')),
    'exactly one selected attribute (c1-opt-b2-selected); the c1-opt-a1-selected label merely contains the text "selected" with AX selected:false; both sides reported, no merge');
  addCmp('c1', 'declared disabled option vs AX disabled',
    c1.options.filter(option => option.disabled).map(option => option.text),
    namesOf(nodesWithProp('nx04b:c1', 'disabled')));
  addCmp('c1', 'declared hidden option vs AX presence',
    c1.options.filter(option => option.hiddenAttr).map(option => ({ text: option.text, display: option.style.display, clientRects: option.box.clientRects })),
    { inAxTree: findByExactName('c1-opt-a3-hidden').length > 0, occurrences: findByExactName('c1-opt-a3-hidden'), inRootSubtree: subtreeOf('nx04b:c1').some(node => node.name === 'c1-opt-a3-hidden') },
    'hidden/ignored must be compared separately from actually visible');
  addCmp('c1', 'optgroup labels declared vs AX group nodes',
    c1.optgroups,
    subtreeOf('nx04b:c1').filter(node => node.role === 'group' || node.role === 'none').map(node => ({ role: node.role, name: node.name })));

  // C2 - native multiple.
  const c2 = declared.cases.c2;
  addCmp('c2', 'declared multiple vs AX multiselectable',
    { multiple: c2.multiple, size: c2.size, declaredOptionCount: c2.declaredOptionCount },
    { rootRole: tokens['nx04b:c2'].nodes[0]?.role ?? 'ABSENT', properties: tokens['nx04b:c2'].nodes[0]?.properties ?? null });
  addCmp('c2', 'declared selected count vs AX selected',
    c2.options.filter(option => option.selected).map(option => option.text),
    namesOf(nodesWithProp('nx04b:c2', 'selected')));
  addCmp('c2', 'declared disabled option vs AX disabled',
    c2.options.filter(option => option.disabled).map(option => option.text),
    namesOf(nodesWithProp('nx04b:c2', 'disabled')));
  addCmp('c2', 'declared option count vs AX option-ish nodes',
    c2.declaredOptionCount,
    nodesWithRole('nx04b:c2', ['option', 'menuitem', 'menuitemradio']).map(node => ({ role: node.role, name: node.name })));

  // C3 - collapsed ARIA combobox controlling a display:none listbox.
  const c3 = declared.cases.c3;
  const c3List = declared.cases.c3List;
  addCmp('c3', 'declared collapsed vs AX expanded',
    { ariaExpanded: c3.ariaExpanded, ariaControls: c3.ariaControls, ariaHaspopup: c3.ariaHaspopup },
    { rootRole: tokens['nx04b:c3'].nodes[0]?.role ?? 'ABSENT', properties: tokens['nx04b:c3'].nodes[0]?.properties ?? null });
  addCmp('c3', 'controlled listbox exposure while collapsed',
    { listboxPresent: c3List.present, display: c3List.style.display, clientRects: c3List.box.clientRects, declaredOptionCount: c3List.declaredOptionCount },
    { listboxTokenMatches: tokens['nx04b:c3-list'].matchCount, listboxNodes: tokens['nx04b:c3-list'].nodes, listboxSubtree: tokens['nx04b:c3-list'].subtree, declaredOptionPresence: tokens['nx04b:c3-list'].declaredOptionPresence },
    'hidden/ignored vs actually visible must stay separate');
  addCmp('c3', 'aria-controls declared target vs AX controls relation',
    declared.counts.ariaControlsRefs,
    { controlsPropertiesOnCombobox: tokens['nx04b:c3'].nodes[0]?.properties?.controls ?? null, allControlsRelations: controlRelations });

  // C4 - expanded ARIA combobox with selected/disabled visible options.
  const c4 = declared.cases.c4;
  const c4List = declared.cases.c4List;
  addCmp('c4', 'declared expanded vs AX expanded',
    { ariaExpanded: c4.ariaExpanded, ariaControls: c4.ariaControls },
    { rootRole: tokens['nx04b:c4'].nodes[0]?.role ?? 'ABSENT', properties: tokens['nx04b:c4'].nodes[0]?.properties ?? null });
  addCmp('c4', 'declared visible option count vs AX option nodes',
    { declaredOptionCount: c4List.declaredOptionCount, listboxClientRects: c4List.box.clientRects, optionClientRects: c4List.options.map(option => ({ text: option.text, rects: option.box.clientRects })) },
    nodesWithRole('nx04b:c4-list', ['option']).map(node => ({ curve: 'observed', role: node.role, name: node.name, properties: node.properties })));
  addCmp('c4', 'declared aria-selected vs AX selected',
    c4List.options.map(option => ({ text: option.text, ariaSelected: option.ariaSelected })),
    namesOf(nodesWithProp('nx04b:c4-list', 'selected')));
  addCmp('c4', 'declared aria-disabled vs AX disabled',
    c4List.options.filter(option => option.ariaDisabled !== null).map(option => ({ text: option.text, ariaDisabled: option.ariaDisabled })),
    namesOf(nodesWithProp('nx04b:c4-list', 'disabled')));
  addCmp('c4', 'setsize/posinset not declared vs AX computed values',
    c4List.options.map(option => ({ text: option.text, ariaSetsize: option.ariaSetsize, ariaPosinset: option.ariaPosinset })),
    nodesWithRole('nx04b:c4-list', ['option']).map(node => ({ name: node.name, setsize: node.properties?.setsize ?? null, posinset: node.properties?.posinset ?? null })));

  // C5 - virtualized ARIA: declared 1000, two rendered.
  const c5 = declared.cases.c5;
  addCmp('c5', 'declared aria-setsize=1000 vs rendered/observed count',
    { declaredOptionCount: c5.declaredOptionCount, optionAria: c5.options.map(option => ({ text: option.text, ariaSetsize: option.ariaSetsize, ariaPosinset: option.ariaPosinset })) },
    { optionNodes: nodesWithRole('nx04b:c5', ['option']).map(node => ({ name: node.name, setsize: node.properties?.setsize ?? null, posinset: node.properties?.posinset ?? null })), rootProperties: tokens['nx04b:c5'].nodes[0]?.properties ?? null },
    'declared setsize must never be reported as the observed option count');
  addCmp('c5', 'declared set size vs observed AX node count',
    { declaredSetsize: 1000, renderedOptions: c5.declaredOptionCount },
    { axOptionNodes: nodesWithRole('nx04b:c5', ['option']).length, axDescendants: subtreeOf('nx04b:c5').length, subtreeTruncated: tokens['nx04b:c5'].subtree?.truncated ?? null });

  // C6 - unrelated listbox, not controlled by any combobox.
  const c6 = declared.cases.c6;
  addCmp('c6', 'unrelated listbox declared vs AX',
    { ariaMultiselectable: c6.ariaMultiselectable, declaredOptionCount: c6.declaredOptionCount, controlledBy: declared.counts.ariaControlsRefs.filter(ref => ref.controls === 'c6') },
    { rootRole: tokens['nx04b:c6'].nodes[0]?.role ?? 'ABSENT', properties: tokens['nx04b:c6'].nodes[0]?.properties ?? null, optionNodes: nodesWithRole('nx04b:c6', ['option']).map(node => ({ name: node.name, selected: node.properties?.selected ?? null })), controlsRelationsMentioningC6: controlRelations.filter(rel => /(^|[^a-z0-9-])c6(-list)?([^a-z0-9-]|$)/.test(String(rel.raw?.value ?? ''))) },
    'unrelated control must not be joined to a combobox by proximity or inference');

  // Concrete questions for the new contract, each tied to what this run could and could not see.
  const contractQuestions = [
    {
      question: 'Does a closed native <select> expose its options, and which role do they carry?',
      observed: { rootRole: tokens['nx04b:c1'].nodes[0]?.role ?? 'ABSENT', descendants: nodesWithRole('nx04b:c1', ['option', 'menuitem', 'menu', 'listbox', 'group']).map(node => ({ role: node.role, name: node.name })) },
      status: 'observed-this-build',
    },
    {
      question: 'Are <option hidden> / display-suppressed options omitted from AX or present as ignored?',
      observed: { preset: findByExactName('c1-opt-a3-hidden').length > 0, occurrences: findByExactName('c1-opt-a3-hidden') },
      status: 'observed-this-build',
    },
    {
      question: 'Does a collapsed ARIA combobox keep its controlled hidden listbox in the AX tree?',
      observed: { listboxMatches: tokens['nx04b:c3-list'].matchCount, listboxNodes: tokens['nx04b:c3-list'].nodes, optionPresence: tokens['nx04b:c3-list'].declaredOptionPresence },
      status: 'observed-this-build',
    },
    {
      question: 'Is aria-controls surfaced as an AX relation with a usable node identity?',
      observed: { comboboxControls: tokens['nx04b:c3'].nodes[0]?.properties?.controls ?? null, sample: controlRelations.slice(0, 4) },
      status: 'observed-this-build',
    },
    {
      question: 'Is declared aria-setsize preserved, or replaced by the rendered sibling count?',
      observed: { c5: nodesWithRole('nx04b:c5', ['option']).map(node => ({ name: node.name, setsize: node.properties?.setsize ?? null, posinset: node.properties?.posinset ?? null })) },
      status: 'observed-this-build',
    },
    {
      question: 'Does the platform compute setsize/posinset when the page declares none?',
      observed: { c4: nodesWithRole('nx04b:c4-list', ['option']).map(node => ({ name: node.name, setsize: node.properties?.setsize ?? null, posinset: node.properties?.posinset ?? null })) },
      status: 'observed-this-build',
    },
    {
      question: 'Does aria-disabled reach the AX disabled property?',
      observed: { c4Disabled: namesOf(nodesWithProp('nx04b:c4-list', 'disabled')), c4Declared: c4List.options.map(option => ({ text: option.text, ariaDisabled: option.ariaDisabled })) },
      status: 'observed-this-build',
    },
    {
      question: 'Is popup content human-visible / actually painted when the control is opened?',
      observed: 'not measured: the probe never opens a dropdown or dispatches input events',
      status: 'unknown',
    },
    {
      question: 'Do assistive technologies announce the same selection as AX properties?',
      observed: 'not measured: no AT in this probe',
      status: 'unknown',
    },
    {
      question: 'Do other Chrome builds/versions, OOPIF/shadow-DOM selects, or real virtualized libraries differ?',
      observed: 'not measured: one build, one same-process static fixture',
      status: 'unknown',
    },
  ];

  report = buildReport({
    generatedAt: new Date().toISOString(),
    scope: 'read-only platform AX fixture probe: native select single/multiple + ARIA combobox/listbox; one Chrome build; no interaction',
    command: 'node test/live/control-observation-probe.mjs',
    probeSha256: sha256(readFileSync(new URL(import.meta.url), 'utf8')),
    fixtureSha256: sha256(fixture),
    fixtureUrl,
    readOnly: { clicks: 0, keyEvents: 0, pointerEvents: 0, inputEvents: 0, dropdownsOpened: 0, externalRequests: 0, extensionLoaded: false, bridgePortUsed: false },
    startups: { used: startupCount, maxAllowed: MAX_OWNED_STARTUPS },
    chrome: { executable: chrome, product: version.product, revision: version.revision, jsVersion: version.jsVersion, protocolVersion: version.protocolVersion, userAgent: version.userAgent },
    reads: { axCalls: 1, evaluateCalls: 1, axMethod: 'Accessibility.getFullAXTree', evaluatePurpose: 'static DOM truth only' },
    declaredDom: declared,
    ax: {
      treeNodeCount: axNodes.length,
      ignoredNodeCount,
      nodesWithBackendDOMNodeId: axNodes.filter(node => node.backendDOMNodeId != null).length,
      roleTop,
      tokens,
      controlRelations,
      boundedSubset: { maxNodesPerCase: AX_MAX_NODES_PER_CASE, maxDepth: AX_MAX_DEPTH, propertyWhitelist: [...PROP_WHITELIST] },
      fullTreeRetained: false,
    },
    comparisons,
    contractQuestions,
    limitations: [
      'Static fixture: no popup was opened, so popup content visibility is not measured.',
      'One Chrome build only; results are build-specific observations, not a cross-browser contract.',
      'AX name matching is the only join key available; backendDOMNodeId is reported but not correlated with DOM-side node identity in this probe.',
      'AX subtree per case is bounded and may be truncated; truncation is reported per token.',
      'Declared DOM attributes and observed AX properties are listed separately; no synthesized IDs and no inference is treated as ground truth.',
      'No extension pairing and no bridge; this is platform behavior only.',
    ],
    notes,
  });

  // Cleanup path A: polite Browser.close over the page socket, then socket close.
  let browserCloseSent = false;
  try {
    await raceMs(send('Browser.close'), Math.min(remaining(), 8000) || 1, 'Browser.close');
    browserCloseSent = true;
  } catch (error) {
    note('browser-close-error', { message: error.message });
  }
  const exitedAfterClose = await raceMs(new Promise(resolveWait => {
    if (child.exitCode !== null || exitInfo) return resolveWait(true);
    child.once('exit', () => resolveWait(true));
  }), 8000, 'exit after Browser.close').catch(() => false);
  note('exit-after-close', { exited: exitedAfterClose, exitInfo });
  try { socket.close(); } catch { /* owned */ }
  const socketClosed = socket.readyState === 3 /* CLOSED */ || socket.readyState === 2 /* CLOSING */;
  report.cleanup = {
    browserCloseSent,
    socketClosed,
    deadlineHit,
    exitAfterBrowserClose: exitedAfterClose,
    exit: exitInfo,
  };
} catch (error) {
  failures.push({ stage: 'probe', message: error?.message ?? String(error) });
  report = buildReport({
    generatedAt: new Date().toISOString(),
    scope: 'read-only platform AX fixture probe: native select single/multiple + ARIA combobox/listbox; one Chrome build; no interaction',
    command: 'node test/live/control-observation-probe.mjs',
    probeSha256: sha256(readFileSync(new URL(import.meta.url), 'utf8')),
    fixtureSha256: sha256(FIXTURE_HTML),
    startups: { used: startupCount, maxAllowed: MAX_OWNED_STARTUPS },
    failures,
    limitations: ['run did not complete; observations below are partial or absent'],
    notes,
  });
} finally {
  // Cleanup path B: close any remaining owned resources in reverse allocation order.
  // No generalized TEMP/lock/PID sweeping: only handles registered above.
  clearTimeout(deadlineTimer);
  for (const entry of [...owned].reverse()) {
    try {
      if (entry.kind === 'http-server' && server) {
        server.closeAllConnections?.();
        await raceMs(new Promise(done => server.close(() => done())), 3000, 'server close').catch(() => {});
      } else if (entry.kind === 'chrome' && child) {
        if (child.exitCode === null && !exitInfo) {
          child.kill('SIGTERM');
          await raceMs(new Promise(done => child.once('exit', done)), 5000, 'owned chrome SIGTERM exit').catch(() => {});
        }
      } else if (entry.kind === 'ws-page' && socket) {
        try { socket.close(); } catch { /* owned */ }
      }
    } catch (error) {
      failures.push({ stage: 'cleanup', kind: entry.kind, message: error?.message ?? String(error) });
    }
  }

  // PID-gone observation for the owned child only (never enumerate other processes).
  let pidGone = null;
  if (child?.pid) {
    try { process.kill(child.pid, 0); pidGone = false; } catch (error) { pidGone = error.code === 'ESRCH'; }
  }

  // Profile removal: strict containment guard, bounded retry, no TEMP-wide deletion.
  let profileRemoved = null;
  let profileContained = null;
  if (profile) {
    const tempRoot = resolve(tmpdir());
    profileContained = resolve(profile).startsWith(tempRoot + sep) && basename(profile).startsWith(`${TAG}-profile-`);
    profileRemoved = false;
    if (profileContained) {
      for (let attempt = 0; attempt < 20; attempt++) {
        try { rmSync(profile, { recursive: true, force: true }); profileRemoved = true; break; }
        catch (error) { if (attempt === 19) failures.push({ stage: 'profile-cleanup', message: error.message }); else await new Promise(r => setTimeout(r, 50)); }
      }
    } else {
      failures.push({ stage: 'profile-cleanup', message: 'profile path failed containment guard; not removed' });
    }
  }

  report.cleanup = {
    ...(report.cleanup ?? {}),
    ownedStartups: startupCount,
    profileContained,
    profileRemoved,
    pidGone,
    exit: exitInfo,
    pendingCommands: pending.size,
    deadlineHit,
    forcedNodeExit: false,
  };
  report.failures = failures;
  report.passed = failures.length === 0
    && report.cleanup.browserCloseSent === true
    && report.cleanup.profileRemoved === true
    && report.cleanup.pidGone === true
    && report.cleanup.exitAfterBrowserClose === true;
  report.passedMeaning = 'structural run/cleanup integrity only; NOT a product PASS and NOT an NX04 acceptance';
  writeEvidence(report);
  console.log(JSON.stringify({
    tag: report.tag,
    passed: report.passed,
    chrome: report.chrome?.product ?? null,
    axNodes: report.ax?.treeNodeCount ?? null,
    comparisons: (report.comparisons ?? []).length,
    cleanup: report.cleanup,
    failures,
    evidence: { json: OUT_JSON, log: OUT_LOG },
  }, null, 2));
  if (!report.passed) process.exitCode = 1;
}
