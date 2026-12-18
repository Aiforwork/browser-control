import test from 'node:test';
import assert from 'node:assert/strict';
import { createChromeMock, FakeWebSocket } from '../harness.mjs';
import { BridgeClient } from '../../lib/ws-client.js';
createChromeMock();
globalThis.WebSocket = FakeWebSocket;
function fresh(t, opts = {}) {
  FakeWebSocket.reset();
  const c = new BridgeClient({ connectTimeoutMs: 100, baseBackoffMs: 1000, ...opts });
  t.after(() => c.close());
  return c;
}
test('reconnect while the same endpoint is CONNECTING does not abort its handshake', t => {
  const c = fresh(t); c.connect(); const ws = c.ws;
  c.reconnect(); c.reconnect();
  assert.equal(ws.closedByUs, false);
  assert.equal(c.ws, ws);
  assert.equal(FakeWebSocket.instances.length, 1);
});
test('token correction during handshake uses newest token without aborting TCP', async t => {
  const c = fresh(t, { token: 'old' }); c.connect(); const ws = c.ws;
  c.updateConfig({ token: 'new' });
  assert.equal(ws.closedByUs, false);
  ws.readyState = WebSocket.OPEN; await ws.onopen();
  assert.equal(ws.last('hello').params.token, 'new');
});
test('changed URL replaces CONNECTING socket and obsolete close cannot affect replacement', t => {
  const c = fresh(t); c.connect(); const ws = c.ws;
  c.updateConfig({ url: 'ws://127.0.0.1:19999' });
  assert.equal(ws.closedByUs, true);
  assert.equal(c.ws.url, 'ws://127.0.0.1:19999');
  const current = c.ws; ws.fail(); assert.equal(c.ws, current);
});
test('stalled handshake has a deadline and schedules exactly one retry even without close event', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const c = fresh(t); const statuses = []; c.onStatus = (s, d) => statuses.push({ s, d });
  c.connect(); const old = c.ws;
  old.close = () => { old.closedByUs = true; }; // missing native close callback
  t.mock.timers.tick(101);
  assert.equal(old.closedByUs, true);
  assert.equal(c.connected, false);
  assert.equal(c.ws, null);
  assert.equal(c.attempts, 1);
  assert.ok(statuses.some(x => x.s === 'disconnected' && x.d.reason === 'handshake_timeout'));
  t.mock.timers.tick(1001);
  assert.equal(FakeWebSocket.instances.length, 2);
  const current = c.ws; old.fail(); assert.equal(c.ws, current);
});
test('open clears deadline; old timer cannot close established socket', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const c = fresh(t); c.connect(); const ws = c.ws;
  ws.readyState = WebSocket.OPEN; await ws.onopen();
  t.mock.timers.tick(101);
  assert.equal(ws.closedByUs, false);
  assert.equal(c.connected, true);
});
test('close makes status disconnected and cancels the handshake deadline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const c = fresh(t); c.connect(); c.ws.readyState = WebSocket.OPEN; await c.ws.onopen();
  c.ws.close = () => {}; // native close event may arrive asynchronously
  c.close(); assert.equal(c.connected, false);
  t.mock.timers.tick(2000);
  assert.equal(FakeWebSocket.instances.length, 1);
});
test('close during handshake cancels deadline without reconnecting', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const c = fresh(t); c.connect(); c.close();
  t.mock.timers.tick(5000);
  assert.equal(c.connectionTimer, null);
  assert.equal(c.reconnectTimer, null);
  assert.equal(FakeWebSocket.instances.length, 1);
});
test('pre-open closure records stage and close code without claiming connection refusal', t => {
  const c = fresh(t); let detail; c.onStatus = (s, d) => { if (s === 'disconnected') detail = d; };
  c.connect(); c.ws.fail(1006);
  assert.equal(detail.stage, 'handshake'); assert.equal(detail.closeCode, 1006);
  assert.equal(detail.reason, 'socket_closed');
});
