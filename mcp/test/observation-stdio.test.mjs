// Actual MCP stdio + loopback WebSocket + registered extension dispatcher.
// Only chrome.* / the browser transport are mocked; this is not a live install.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createChromeMock, axTree } from '../../test/harness.mjs';
import { CdpManager } from '../../lib/cdp.js';
import { RpcServer } from '../../lib/rpc.js';
import { registerTools } from '../../lib/tools.js';
import { registerDispatcher } from '../../lib/dispatch.js';
import { SnapshotStore } from '../../lib/refs.js';
import { toWireError } from '../../lib/errors.js';

test('stdio observe captures through trusted dispatcher, reads/cites/cache and forgets', { timeout: 30000 }, async (t) => {
  const fixtureToken = randomBytes(24).toString('hex');
  const portServer = createServer(); portServer.listen(0, '127.0.0.1'); await once(portServer, 'listening');
  const port = portServer.address().port; await new Promise(r => portServer.close(r));
  const mock = createChromeMock({ tabs: [{ id: 1, title: 'Document', url: 'https://observe.test/', active: true, windowId: 1 }] });
  const manager = new CdpManager({ callTimeoutMs: 500 }); manager.init();
  const raw = manager.rawSend.bind(manager);
  let captures = 0;
  manager.rawSend = async (tab, method, params = {}, timeout, session = null) => {
    if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'MAIN', loaderId: 'L1', url: 'https://observe.test/' } } };
    if (method === 'Accessibility.getFullAXTree') { captures++; return axTree([
      { role: 'RootWebArea', name: 'Document' }, { role: 'main', parent: 0 },
      { role: 'button', name: 'Evidence retained', parent: 1, backendNodeId: 21 },
    ]); }
    return raw(tab, method, params, timeout, session);
  };
  await manager.ensureAttached(1); await manager.bootstrapIdentity(1);
  const rpc = new RpcServer(), store = new SnapshotStore();
  registerTools(rpc, manager, { store });
  registerDispatcher(rpc, { getIdentity: () => ({ instanceId: 'observe-browser' }), getSnapshotGeneration: (c, t) => store.get(c, t)?.generation ?? null });
  rpc.onError = toWireError;
  let extension;
  const replies = [];
  rpc.send = msg => { replies.push(msg); return extension?.readyState === 1 && extension.send(JSON.stringify(msg)); };
  const client = new Client({ name: 'observation-test', version: '1' });
  const transport = new StdioClientTransport({ command: process.execPath,
    args: [fileURLToPath(new URL('../src/index.js', import.meta.url))],
    env: { ...process.env, OPENCODE_CHROME_PORT: String(port), OPENCODE_CHROME_TOKEN: fixtureToken, OPENCODE_MCP_PROFILE: 'core' }, stderr: 'pipe' });
  let otherClient, otherTransport;
  try {
    await client.connect(transport);
    extension = new WebSocket(`ws://127.0.0.1:${port}`); await once(extension, 'open');
    extension.on('message', data => rpc.handle(data.toString()));
    extension.send(JSON.stringify({ jsonrpc: '2.0', method: 'hello', params: {
      client: 'opencode-chrome-extension', instanceId: 'observe-browser', label: 'Chrome observation fixture', token: fixtureToken,
    } }));
    const call = async (action, args = {}) => {
      const wire = await client.callTool({ name: 'chrome_page', arguments: { action, ...args } });
      return JSON.parse(wire.content[0].text);
    };
    // Wait for the explicit browser handshake without observing page state.
    let status;
    for (let i = 0; i < 40; i++) {
      status = await client.callTool({ name: 'chrome_tab', arguments: { action: 'browsers' } });
      if (JSON.stringify(status).includes('observe-browser')) break;
      await new Promise(r => setTimeout(r, 20));
    }
    assert.match(JSON.stringify(status), /observe-browser/);
    await client.callTool({ name: 'chrome_capabilities', arguments: { unlock: 'all' } });
    const listed = await client.listTools();
    const act = listed.tools.find(t => t.name === 'chrome_act');
    assert.equal(act.inputSchema.properties.applyStyle.type, 'boolean',
      'manual draw style opt-out must survive the public MCP input schema');
    const page = listed.tools.find(t => t.name === 'chrome_page');
    assert.ok(page.inputSchema.properties.action.enum.includes('observe'));
    const first = await call('observe', { tabId: 1 });
    assert.equal(first.ok, true, JSON.stringify({ first, replies })); assert.match(first.text, /Evidence retained/);
    assert.equal(first.cache.hit, false); assert.deepEqual(first.liveActionRefs, []);
    const second = await call('observe', { tabId: 1 });
    assert.equal(second.ok, true, JSON.stringify(second)); assert.equal(second.cache.hit, true);
    t.diagnostic(JSON.stringify({ scope: 'actual stdio/bridge/dispatcher; mock chrome transport', captures,
      observes: 2, cacheHits: 1, cacheHitRate: .5, outputChars: JSON.stringify(second).length,
      outputTokenEstimate: Math.ceil(JSON.stringify(second).length / 4), tokenMethod: 'characters / 4; not model billing', modelCalls: 0 }));
    const before = captures;
    assert.equal((await call('observe_read', { obsId: first.obsId })).ok, true);
    assert.equal((await call('observe_cite', { obsId: first.obsId, spans: [{ start: 0, end: 8 }] })).ok, true);
    assert.equal(captures, before);
    otherClient = new Client({ name: 'second-owner', version: '1' });
    otherTransport = new StdioClientTransport({ command: process.execPath,
      args: [fileURLToPath(new URL('../src/index.js', import.meta.url))],
      env: { ...process.env, OPENCODE_CHROME_PORT: String(port), OPENCODE_CHROME_TOKEN: fixtureToken, OPENCODE_MCP_PROFILE: 'core' }, stderr: 'pipe' });
    await otherClient.connect(otherTransport);
    const otherCall = async (action, args = {}) => JSON.parse((await otherClient.callTool({ name: 'chrome_page', arguments: { action, ...args } })).content[0].text);
    assert.equal((await otherCall('observe_read', { obsId: first.obsId })).ok, false);
    const own = await otherCall('observe', { tabId: 1 });
    assert.equal(own.ok, true, JSON.stringify(own));
    assert.equal((await call('observe_revoke')).revoked, 2);
    assert.equal((await otherCall('observe_read', { obsId: own.obsId })).ok, true);
    assert.equal((await call('observe_read', { obsId: first.obsId })).ok, false);
    assert.equal((await call('observe', { tabId: 1 })).cache.hit, false);
    assert.equal(mock.calls.some(c => c.args?.[1] === 'Input.dispatchMouseEvent'), false);
  } finally {
    await otherClient?.close(); await otherTransport?.close();
    extension?.terminate(); await client.close(); await transport.close(); manager.disposeTab(1);
  }
});

// BR13: public observation cursor revocation, through two real stdio owners.
// A cursor is only minted when the retained text is longer than the read
// window, so this fixture returns a long AX text tree and both owners observe
// with maxChars=1024 (the contract minimum). Nothing here mocks the transport:
// two real `mcp/src/index.js` children, one real loopback bridge, one real
// in-process extension dispatcher, only chrome.* / CDP is mocked.
test('stdio cursor revocation: single-ID revoke refuses the old cursor and citation, owner-wide forget refuses differently, another owner keeps its own cursor', { timeout: 60000 }, async (t) => {
  const fixtureToken = randomBytes(24).toString('hex');
  const portServer = createServer(); portServer.listen(0, '127.0.0.1'); await once(portServer, 'listening');
  const port = portServer.address().port; await new Promise(r => portServer.close(r));
  const mock = createChromeMock({ tabs: [{ id: 1, title: 'Long document', url: 'https://observe.test/long', active: true, windowId: 1 }] });
  const manager = new CdpManager({ callTimeoutMs: 500 }); manager.init();
  const raw = manager.rawSend.bind(manager);
  // A stable, plainly-worded long page: 48 text rows (>5.1k rendered chars) so a
  // 1024-char read window is genuinely truncated and a cursor must be minted.
  const rowText = (i) => `evidence row ${String(i).padStart(2, '0')} lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor`;
  const longSpec = [{ role: 'RootWebArea', name: 'Long document' }, { role: 'main', parent: 0 }];
  for (let i = 0; i < 48; i++) longSpec.push({ role: 'StaticText', name: rowText(i), parent: 1 });
  const tree = axTree(longSpec);
  let captures = 0;
  manager.rawSend = async (tab, method, params = {}, timeout, session = null) => {
    if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'MAIN', loaderId: 'L1', url: 'https://observe.test/long' } } };
    if (method === 'Accessibility.getFullAXTree') { captures++; return tree; }
    return raw(tab, method, params, timeout, session);
  };
  await manager.ensureAttached(1); await manager.bootstrapIdentity(1);
  const rpc = new RpcServer(), store = new SnapshotStore();
  registerTools(rpc, manager, { store });
  registerDispatcher(rpc, { getIdentity: () => ({ instanceId: 'observe-browser' }), getSnapshotGeneration: (c, t) => store.get(c, t)?.generation ?? null });
  rpc.onError = toWireError;
  let extension;
  const replies = [];
  rpc.send = msg => { replies.push(msg); return extension?.readyState === 1 && extension.send(JSON.stringify(msg)); };
  const client = new Client({ name: 'cursor-owner-a', version: '1' });
  const transport = new StdioClientTransport({ command: process.execPath,
    args: [fileURLToPath(new URL('../src/index.js', import.meta.url))],
    env: { ...process.env, OPENCODE_CHROME_PORT: String(port), OPENCODE_CHROME_TOKEN: fixtureToken, OPENCODE_MCP_PROFILE: 'core' }, stderr: 'pipe' });
  let otherClient, otherTransport;
  try {
    await client.connect(transport);
    extension = new WebSocket(`ws://127.0.0.1:${port}`); await once(extension, 'open');
    extension.on('message', data => rpc.handle(data.toString()));
    extension.send(JSON.stringify({ jsonrpc: '2.0', method: 'hello', params: {
      client: 'opencode-chrome-extension', instanceId: 'observe-browser', label: 'Chrome cursor fixture', token: fixtureToken,
    } }));
    const call = async (action, args = {}) => {
      const wire = await client.callTool({ name: 'chrome_page', arguments: { action, ...args } });
      return JSON.parse(wire.content[0].text);
    };
    let status;
    for (let i = 0; i < 40; i++) {
      status = await client.callTool({ name: 'chrome_tab', arguments: { action: 'browsers' } });
      if (JSON.stringify(status).includes('observe-browser')) break;
      await new Promise(r => setTimeout(r, 20));
    }
    assert.match(JSON.stringify(status), /observe-browser/);

    // (1) A real cursor minted through stdio, for the contract-minimum window.
    const minted = await call('observe', { tabId: 1, maxChars: 1024 });
    assert.equal(minted.ok, true, JSON.stringify({ minted, replies }));
    assert.equal(minted.truncated, true, 'a 1024-char window over a >5k page must truncate');
    assert.equal(minted.complete, false);
    assert.equal(typeof minted.nextCursor, 'string', 'a truncated page must carry a real nextCursor');
    assert.ok(minted.nextCursor.length > 0);
    assert.equal(typeof minted.obsId, 'string');
    const firstPageChars = minted.text.length;

    // A's own cursor still resolves before any revoke (history only, no capture).
    const capturesBeforeCursorRead = captures;
    const viaCursor = await call('observe_read', { cursor: minted.nextCursor });
    assert.equal(viaCursor.ok, true, JSON.stringify(viaCursor));
    assert.equal(viaCursor.obsId, minted.obsId);
    assert.equal(viaCursor.offset, minted.nextOffset);
    assert.ok(viaCursor.text.length > 0);
    assert.equal(captures, capturesBeforeCursorRead, 'cursor reads are historical and take zero CDP captures');

    // (4a) Owner B is a second real stdio process with its own store and key.
    otherClient = new Client({ name: 'cursor-owner-b', version: '1' });
    otherTransport = new StdioClientTransport({ command: process.execPath,
      args: [fileURLToPath(new URL('../src/index.js', import.meta.url))],
      env: { ...process.env, OPENCODE_CHROME_PORT: String(port), OPENCODE_CHROME_TOKEN: fixtureToken, OPENCODE_MCP_PROFILE: 'core' }, stderr: 'pipe' });
    await otherClient.connect(otherTransport);
    const otherCall = async (action, args = {}) => JSON.parse((await otherClient.callTool({ name: 'chrome_page', arguments: { action, ...args } })).content[0].text);
    const ownB = await otherCall('observe', { tabId: 1, maxChars: 1024 });
    assert.equal(ownB.ok, true, JSON.stringify(ownB));
    assert.equal(typeof ownB.nextCursor, 'string', 'owner B must also mint its own real cursor');
    assert.notEqual(ownB.obsId, minted.obsId);
    // Cursors are keyed per store: A cannot resolve B's cursor (MAC fails first).
    const foreignCursor = await call('observe_read', { cursor: ownB.nextCursor });
    assert.equal(foreignCursor.ok, false, JSON.stringify(foreignCursor));
    assert.equal(foreignCursor.error.code, 'E_OBS_BAD_ARGS');

    // (2)+(3) Single-ID revoke: entry gone, key alive => E_OBS_UNAVAILABLE for
    // both the old cursor and a citation by the revoked obsId.
    const revoked = await call('observe_revoke', { obsId: minted.obsId });
    assert.equal(revoked.revoked, 1, JSON.stringify(revoked));
    assert.equal(revoked.scope, 'observation');
    const staleCursor = await call('observe_read', { cursor: minted.nextCursor });
    assert.equal(staleCursor.ok, false, JSON.stringify(staleCursor));
    assert.equal(staleCursor.error.code, 'E_OBS_UNAVAILABLE', 'revoked entry with a still-valid signature is UNAVAILABLE');
    const staleCite = await call('observe_cite', { obsId: minted.obsId, spans: [{ start: 0, end: 8 }] });
    assert.equal(staleCite.ok, false, JSON.stringify(staleCite));
    assert.equal(staleCite.error.code, 'E_OBS_UNAVAILABLE');
    const staleRead = await call('observe_read', { obsId: minted.obsId });
    assert.equal(staleRead.ok, false);
    assert.equal(staleRead.error.code, 'E_OBS_UNAVAILABLE');

    // (4b) The different trusted owner still reads through its OWN cursor. This
    // is the gap BR13 names: it was never asserted before.
    const bOwnCursor = await otherCall('observe_read', { cursor: ownB.nextCursor });
    assert.equal(bOwnCursor.ok, true, JSON.stringify(bOwnCursor));
    assert.equal(bOwnCursor.obsId, ownB.obsId);
    assert.ok(bOwnCursor.text.length > 0);
    const bOwnCite = await otherCall('observe_cite', { obsId: ownB.obsId, spans: [{ start: 0, end: 8 }] });
    assert.equal(bOwnCite.ok, true, JSON.stringify(bOwnCite));
    assert.equal(bOwnCite.obsId, ownB.obsId);

    // Documented asymmetry (docs/OBSERVATION.md): owner-wide forget destroys the
    // signing key, so the old cursor fails as BAD_ARGS instead of UNAVAILABLE.
    const fresh = await call('observe', { tabId: 1, maxChars: 1024 });
    assert.equal(fresh.ok, true, JSON.stringify(fresh));
    assert.equal(typeof fresh.nextCursor, 'string');
    const wideForget = await call('observe_revoke');
    assert.equal(wideForget.scope, 'owner', JSON.stringify(wideForget));
    const afterForgetCursor = await call('observe_read', { cursor: fresh.nextCursor });
    assert.equal(afterForgetCursor.ok, false, JSON.stringify(afterForgetCursor));
    assert.equal(afterForgetCursor.error.code, 'E_OBS_BAD_ARGS', 'owner-wide forget zeroes the key, so decode fails as BAD_ARGS');

    // A's owner-wide forget must not widen into B's store: B's own cursor still
    // resolves and reads real retained text afterwards.
    const bAfterWideForget = await otherCall('observe_read', { cursor: ownB.nextCursor });
    assert.equal(bAfterWideForget.ok, true, JSON.stringify(bAfterWideForget));
    assert.equal(bAfterWideForget.obsId, ownB.obsId);
    assert.ok(bAfterWideForget.text.length > 0);

    t.diagnostic(JSON.stringify({ scope: 'actual stdio x2/bridge/dispatcher; mock chrome transport', captures,
      firstPageChars, totalChars: minted.totalChars, cursorMinted: true, cursorChars: minted.nextCursor.length,
      singleRevokeCursorCode: staleCursor.error.code, ownerForgetCursorCode: afterForgetCursor.error.code,
      foreignCursorCode: foreignCursor.error.code, otherOwnerCursorOk: bOwnCursor.ok === true, modelCalls: 0 }));
  } finally {
    await otherClient?.close(); await otherTransport?.close();
    extension?.terminate(); await client.close(); await transport.close(); manager.disposeTab(1);
  }
});
