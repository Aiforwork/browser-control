// test/unit/fetch-guard.test.mjs - NX05B genuine business REDs.
//
// These exercise the REAL registered dispatcher (RpcServer -> registerTools ->
// registerDispatcher -> TOOLS) plus the real CdpManager against the chrome
// mock. They are expected to FAIL before the guard is wired: today
// `network action=guard_begin` falls through to E_BAD_ARGS, so every guard
// assertion is behaviourally unmet rather than merely unimplemented.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createChromeMock } from '../harness.mjs';
import { CdpManager } from '../../lib/cdp.js';
import { RpcServer } from '../../lib/rpc.js';
import { registerTools } from '../../lib/tools.js';
import { registerDispatcher } from '../../lib/dispatch.js';
import { SnapshotStore } from '../../lib/refs.js';
import { TabLeases, LEASE_STORAGE_KEY } from '../../lib/leases.js';
import { crawlGuard } from '../../lib/crawl-guard.mjs';
import { toWireError } from '../../lib/errors.js';

function makeWorld({ tabs = [{ id: 7, title: 'Crawl', url: 'https://a.test/', active: false, windowId: 2 }] } = {}) {
  const mock = createChromeMock({ tabs });
  const cdp = new CdpManager({ callTimeoutMs: 120 });
  cdp.init();
  const rpc = new RpcServer();
  const store = new SnapshotStore();
  const leases = new TabLeases();
  const ctx = registerTools(rpc, cdp, { store, leases, getConfig: () => ({ allowRawCdp: true }) });
  registerDispatcher(rpc, {
    getIdentity: () => ({ instanceId: 'nx05-guard' }),
    getSnapshotGeneration: (clientId, tabId) => store.get(clientId, tabId)?.generation ?? null,
  });
  rpc.onError = (error) => toWireError(error);
  let seq = 1;
  const waiters = new Map();
  rpc.send = (msg) => {
    if (msg.id === undefined) return;
    const waiter = waiters.get(msg.id);
    if (!waiter) return;
    waiters.delete(msg.id);
    waiter(msg);
  };
  async function call(name, args = {}, clientId = 'c1') {
    const id = seq++;
    const response = new Promise((resolve) => waiters.set(id, resolve));
    await rpc.handle(JSON.stringify({
      jsonrpc: '2.0', id, method: 'tool.call',
      params: { name, arguments: args, clientId },
    }));
    return response;
  }
  const commands = () => mock.callsOf('debugger.sendCommand');
  const phases = (data) => (data?.audit ?? []).map(entry => entry.phase);
  return { mock, cdp, store, leases, ctx, call, commands, phases };
}

/** Lease the ephemeral tab and return its real generated leaseGen. */
async function leaseTab(world, tabId = 7, clientId = 'c1') {
  const leased = await world.call('tabs_lease', { action: 'lease', tabId, mark: 'ephemeral', ttlMs: 60000 }, clientId);
  assert.equal(leased.error, undefined, JSON.stringify(leased.error));
  return leased.result.data.leaseGen;
}

test('guard_begin requires a real ephemeral lease and a matching leaseGen', async () => {
  const world = makeWorld();
  // No lease at all: refused, and nothing installed.
  const unleased = await world.call('network', { action: 'guard_begin', tabId: 7, leaseGen: 'x', origins: ['https://a.test'] });
  assert.equal(unleased.error?.data?.code, 'E_TAB_LEASED');
  assert.equal(world.commands().filter(c => c.args[1] === 'Fetch.enable').length, 0);

  // Re-acquire with a real lease but a stale generation: still refused.
  await leaseTab(world);
  const stale = await world.call('network', { action: 'guard_begin', tabId: 7, leaseGen: 'deadbeef', origins: ['https://a.test'] });
  assert.equal(stale.error?.data?.code, 'E_TAB_LEASED');
  assert.equal(world.commands().filter(c => c.args[1] === 'Fetch.enable').length, 0);
});

test('non-ephemeral marks cannot open a guard', async () => {
  const world = makeWorld();
  const leased = await world.call('tabs_lease', { action: 'lease', tabId: 7, mark: 'deliverable' });
  assert.equal(leased.error, undefined);
  const res = await world.call('network', {
    action: 'guard_begin', tabId: 7, leaseGen: leased.result.data.leaseGen, origins: ['https://a.test'],
  });
  assert.equal(res.error?.data?.code, 'E_TAB_LEASED');
  assert.equal(world.commands().filter(c => c.args[1] === 'Fetch.enable').length, 0);
});

test('root guard ACK precedes the first navigation and a child is enabled before resume', async () => {
  const world = makeWorld();
  const leaseGen = await leaseTab(world);
  const begun = await world.call('network', {
    action: 'guard_begin', tabId: 7, leaseGen, origins: ['https://a.test'],
  });
  assert.equal(begun.error, undefined, JSON.stringify(begun.error));
  const { guardId } = begun.result.data;
  assert.match(guardId, /^[0-9a-f]{32}$/);

  const rootSent = world.commands();
  const enableAt = rootSent.findIndex(c => c.args[1] === 'Fetch.enable');
  const pausedAt = rootSent.findIndex(c => c.args[1] === 'Target.setAutoAttach' && c.args[2]?.waitForDebuggerOnStart === true);
  assert.ok(enableAt >= 0, 'root Fetch.enable must be sent');
  assert.ok(pausedAt >= 0, 'guard must arm paused auto-attach');
  assert.ok(enableAt < pausedAt, 'root Fetch.enable ACK must precede paused auto-attach');

  // Paused child arrives; guard must enable Fetch BEFORE resuming it.
  const beforeChild = world.commands().length;
  world.mock.emitDebuggerEvent(7, 'Target.attachedToTarget', {
    sessionId: 'SESS-CHILD', waitingForDebugger: true,
    targetInfo: { type: 'iframe', targetId: 'T-CHILD' },
  });
  await new Promise(r => setTimeout(r, 40));
  const sent = world.commands().slice(beforeChild);
  const enableIdx = sent.findIndex(c => c.args[1] === 'Fetch.enable' && c.args[0]?.sessionId === 'SESS-CHILD');
  const resumeIdx = sent.findIndex(c => c.args[1] === 'Runtime.runIfWaitingForDebugger' && c.args[0]?.sessionId === 'SESS-CHILD');
  assert.ok(enableIdx >= 0, 'child Fetch.enable must target the child session');
  assert.ok(resumeIdx > enableIdx, 'child must not resume before its own Fetch.enable');

  const status = await world.call('network', { action: 'guard_status', tabId: 7, guardId });
  assert.equal(status.result.data.ok, true);
  const phases = world.phases(status.result.data);
  assert.deepEqual(phases, [
    'root_enable_ack', 'child_autoattach_ack', 'child_enable_ack', 'child_resume_ack',
  ], 'audit must record only real acks, in order');
  assert.equal(status.result.data.truncated, false);
  for (const entry of status.result.data.audit) {
    assert.equal(entry.sessionId === null || typeof entry.sessionId === 'string', true);
    assert.ok(!/^https?:|token|cookie/i.test(JSON.stringify(entry)), 'audit carries no page data');
  }
});

test('child enable failure never resumes the child and reports child_guard_failed', async () => {
  const world = makeWorld();
  const leaseGen = await leaseTab(world);
  const begun = await world.call('network', { action: 'guard_begin', tabId: 7, leaseGen, origins: ['https://a.test'] });
  const { guardId } = begun.result.data;

  // Make the child Fetch.enable fail for that session only.
  const original = world.cdp.rawSend.bind(world.cdp);
  world.cdp.rawSend = async (tabId, method, params = {}, timeoutMs, sessionId = null) => {
    if (method === 'Fetch.enable' && sessionId === 'SESS-FAIL') throw new Error('enable refused');
    return original(tabId, method, params, timeoutMs, sessionId);
  };
  world.mock.emitDebuggerEvent(7, 'Target.attachedToTarget', {
    sessionId: 'SESS-FAIL', waitingForDebugger: true, targetInfo: { type: 'iframe', targetId: 'T-FAIL' },
  });
  await new Promise(r => setTimeout(r, 60));

  const resumed = world.commands().some(c => c.args[1] === 'Runtime.runIfWaitingForDebugger' && c.args[0]?.sessionId === 'SESS-FAIL');
  assert.equal(resumed, false, 'a child whose Fetch.enable failed must never be resumed');

  const status = await world.call('network', { action: 'guard_status', tabId: 7, guardId });
  assert.equal(status.result.data.ok, false);
  assert.equal(status.result.data.reason, 'child_guard_failed');
});

test('non-crawl tabs keep waitForDebuggerOnStart=false and receive no guard commands', async () => {
  const world = makeWorld();
  // Attaching is what arms auto-attach; a lease alone never touches CDP.
  await world.cdp.ensureAttached(7);
  await world.call('tabs_lease', { action: 'lease', tabId: 7, mark: 'ephemeral' });
  const sets = world.commands().filter(c => c.args[1] === 'Target.setAutoAttach');
  assert.equal(sets.length, 1, 'only the default attach once');
  assert.equal(sets[0].args[2].waitForDebuggerOnStart, false, 'default path must stay un-paused');
  assert.equal(world.commands().filter(c => c.args[1] === 'Fetch.enable').length, 0);
});

test('guard_status requires the owner and the exact guardId; guard_end is absence-only', async () => {
  const world = makeWorld();
  const leaseGen = await leaseTab(world);
  const begun = await world.call('network', { action: 'guard_begin', tabId: 7, leaseGen, origins: ['https://a.test'] });
  const { guardId } = begun.result.data;

  // Another client cannot even reach the handler: requireTab denies the lease.
  const foreign = await world.call('network', { action: 'guard_status', tabId: 7, guardId }, 'c2');
  assert.equal(foreign.error?.data?.code, 'E_TAB_LEASED');
  assert.equal(foreign.result, undefined, 'refused call carries no status or audit');

  // Same owner, wrong guardId: changed, no audit, no side effect.
  const wrong = await world.call('network', { action: 'guard_status', tabId: 7, guardId: 'f'.repeat(32) });
  assert.equal(wrong.result.data.status, 'changed');
  assert.equal(wrong.result.data.audit, undefined);

  // Present tab can never produce closed.
  const present = await world.call('network', { action: 'guard_end', tabId: 7, guardId, leaseGen, closeId: 'nope' });
  assert.equal(present.result.data.status, 'changed');
  assert.equal(present.result.data.reason, 'tab_present');
  assert.equal(present.result.data.ok, false);
});

test('A: guard attach gate is synchronous and only consumes tabs with a guard record', async () => {
  const world = makeWorld({
    tabs: [
      { id: 7, title: 'Crawl', url: 'https://a.test/', active: false, windowId: 2 },
      { id: 8, title: 'Plain', url: 'https://b.test/', active: false, windowId: 2 },
    ],
  });
  const leaseGen = await leaseTab(world);
  await world.call('network', { action: 'guard_begin', tabId: 7, leaseGen, origins: ['https://a.test'] });
  const guard = crawlGuard(world.cdp);

  // The gate must answer synchronously with a literal boolean. A promise is
  // truthy for every tab and would suppress the ordinary resume path globally.
  const gateForeign = world.cdp.guardAttach(8, { sessionId: 'S8', waitingForDebugger: true });
  assert.equal(typeof gateForeign, 'boolean', 'gate must return a literal boolean');
  assert.equal(gateForeign, false, 'an unrecorded tab must fall through to the ordinary path');

  // A late child on the unguarded tab still resumes normally after the guard began.
  const beforeForeign = world.commands().length;
  world.mock.emitDebuggerEvent(8, 'Target.attachedToTarget', {
    sessionId: 'S8LATE', waitingForDebugger: true, targetInfo: { type: 'iframe', targetId: 'T8' },
  });
  await new Promise(r => setTimeout(r, 30));
  assert.ok(
    world.commands().slice(beforeForeign).some(c => c.args[1] === 'Runtime.runIfWaitingForDebugger' && c.args[0]?.sessionId === 'S8LATE'),
    'unguarded child must not be stranded by a guard on another tab',
  );

  // A guarded tab whose availability failed still consumes the child: no
  // ordinary resume, and the gate must not throw or reject.
  const record = guard.records.get(7);
  record.state = 'unavailable';
  record.reason = 'child_guard_failed';
  const gateGuarded = world.cdp.guardAttach(7, { sessionId: 'S7', waitingForDebugger: true });
  assert.equal(gateGuarded, true);
  const beforeGuarded = world.commands().length;
  world.mock.emitDebuggerEvent(7, 'Target.attachedToTarget', {
    sessionId: 'S7LATE', waitingForDebugger: true, targetInfo: { type: 'iframe', targetId: 'T7' },
  });
  await new Promise(r => setTimeout(r, 30));
  assert.equal(
    world.commands().slice(beforeGuarded).some(c => c.args[1] === 'Runtime.runIfWaitingForDebugger' && c.args[0]?.sessionId === 'S7LATE'),
    false,
    'a guarded tab in an unavailable state must never be resumed by the ordinary path',
  );
  // Malformed events are consumed, not thrown into the debugger event loop.
  assert.equal(world.cdp.guardAttach(7, null), true);
  assert.doesNotThrow(() => world.mock.emitDebuggerEvent(7, 'Target.attachedToTarget', { waitingForDebugger: true }));
});

test('B: availability failure or TTL does not unlock lease purge/release/close', async () => {
  const world = makeWorld();
  const leaseGen = await leaseTab(world);
  await world.call('network', { action: 'guard_begin', tabId: 7, leaseGen, origins: ['https://a.test'] });
  const guard = crawlGuard(world.cdp);
  const record = guard.records.get(7);

  // Child enable failure: availability unavailable, enforcement installed.
  record.state = 'unavailable';
  record.reason = 'child_guard_failed';
  assert.equal(guard.isActive(7), true, 'record presence is the lease protection, not state active');
  assert.equal(world.leases.release(7, 'c1').reason, 'guard_active');
  assert.equal(world.leases.releaseClient('c1'), 0);
  assert.equal(world.leases.clearTab(7), false, 'administrative clear must not drop a guard record');
  world.leases.now = () => Date.now() + 5 * 60 * 1000;
  world.leases.purge();
  assert.ok(world.leases.list().some(l => l.tabId === 7), 'guard record survives TTL/purge');
  const closeFail = await world.call('tabs_close', { tabId: 7 });
  assert.equal(closeFail.error?.data?.details?.reason, 'guard_active');
  assert.equal(world.commands().filter(c => c.args[1] === 'Fetch.disable').length, 0);

  // Guard TTL expiry: status may report unavailable, protection does not move.
  record.state = 'active';
  record.expiresAt = Date.now() - 1;
  const status = await world.call('network', { action: 'guard_status', tabId: 7, guardId: record.guardId });
  assert.equal(status.result.data.status, 'unavailable');
  assert.equal(status.result.data.reason, 'ttl_expired');
  assert.equal(guard.isActive(7), true);
  assert.equal(world.leases.release(7, 'c1').released, false);
  assert.ok(world.leases.list().some(l => l.tabId === 7));
});

test('G: guard status follows the trusted lease record, not cached caller proof', async () => {
  const world = makeWorld();
  const leaseGen = await leaseTab(world);
  const begun = await world.call('network', { action: 'guard_begin', tabId: 7, leaseGen, origins: ['https://a.test'] });
  const { guardId } = begun.result.data;

  // Same-owner mark change bumps the generation: the old guard is changed and
  // an old-generation cleanup resolution has zero effect.
  const marked = await world.call('tabs_lease', { action: 'mark', tabId: 7, mark: 'deliverable' });
  assert.equal(marked.error, undefined, JSON.stringify(marked.error));
  assert.notEqual(marked.result.data.gen, leaseGen, 'mark change must bump gen');
  const changed = await world.call('network', { action: 'guard_status', tabId: 7, guardId });
  assert.equal(changed.result.data.status, 'changed');
  const staleResolve = await world.call('tabs_lease', { action: 'cleanup_resolve', tabId: 7, expectedGen: leaseGen });
  assert.equal(staleResolve.error?.data?.details?.reason, 'lease_replaced');

  // Expired guarded lease: non-leaseable, non-claimable, non-markable, even by
  // the same owner; absence releases the tab again.
  const world2 = makeWorld();
  const gen2 = await leaseTab(world2);
  await world2.call('network', { action: 'guard_begin', tabId: 7, leaseGen: gen2, origins: ['https://a.test'] });
  world2.leases.now = () => Date.now() + 5 * 60 * 1000;
  world2.leases.purge();
  assert.ok(world2.leases.list().some(l => l.tabId === 7), 'expired guarded record is retained');
  const sameOwner = await world2.call('tabs_lease', { action: 'lease', tabId: 7, mark: 'ephemeral' });
  assert.equal(sameOwner.error?.data?.code, 'E_TAB_LEASED');
  const sameMark = await world2.call('tabs_lease', { action: 'mark', tabId: 7, mark: 'handoff' });
  assert.equal(sameMark.error?.data?.code, 'E_TAB_LEASED');
  const otherOwner = await world2.call('tabs_lease', { action: 'lease', tabId: 7, mark: 'ephemeral' }, 'c2');
  assert.equal(otherOwner.error?.data?.code, 'E_TAB_LEASED');

  world2.leases.onTabRemoved(7);
  const afterAbsence = await world2.call('tabs_lease', { action: 'lease', tabId: 7, mark: 'ephemeral' }, 'c2');
  assert.equal(afterAbsence.error, undefined, JSON.stringify(afterAbsence.error));

  // Control: ordinary unguarded expiry still purges and frees the tab.
  // Cold + storage area: the grant is a promise (GAP-BR14-01 fence), so await it
  // and prove the lease really existed before purge - otherwise this control
  // would pass vacuously on an empty map.
  const plain = new (Object.getPrototypeOf(world2.leases).constructor)({ now: () => 1000 });
  await plain.lease(9, 'c1', 1000);
  assert.ok(plain.record(9), 'the lease must exist before expiry');
  plain.now = () => 5000;
  plain.purge();
  assert.equal(plain.record(9), null, 'expiry, not an empty map, is what frees the tab');
});

test('C: cleanup, cleanup_duplicates and release never touch a guard-active or closing tab', async () => {
  const world = makeWorld({
    tabs: [
      { id: 1, title: 'Active', url: 'https://a.test/', active: true, windowId: 2 },
      { id: 7, title: 'Crawl', url: 'https://a.test/', active: false, windowId: 2 },
    ],
  });
  const leaseGen = await leaseTab(world);
  await world.call('network', { action: 'guard_begin', tabId: 7, leaseGen, origins: ['https://a.test'] });

  const detachBefore = world.mock.callsOf('debugger.detach').length;
  const removedBefore = world.mock.callsOf('tabs.remove').length;
  const cleaned = await world.call('tabs_lease', { action: 'cleanup' });
  assert.deepEqual(cleaned.result.data.closed, []);
  assert.ok(cleaned.result.data.kept.includes(7), 'guarded tab is kept, never detached/removed');
  const dups = await world.call('tabs_lease', { action: 'cleanup_duplicates' });
  assert.deepEqual(dups.result.data.closed, []);
  assert.ok(dups.result.data.kept.includes(7));
  const released = await world.call('release', {});
  assert.equal(released.error, undefined, JSON.stringify(released.error));
  assert.ok(released.result.data.kept.includes(7), 'release reports the guarded tab as kept');
  assert.equal(world.leases.list().some(l => l.tabId === 7), true, 'guard lease survives releaseClient');
  assert.equal(world.mock.callsOf('debugger.detach').length, detachBefore, 'no detach of a guarded tab');
  assert.equal(world.mock.callsOf('tabs.remove').length, removedBefore, 'no removal of a guarded tab');

  // Closing marker alone is enough to refuse all three bulk paths.
  const plain = makeWorld({
    tabs: [
      { id: 1, title: 'Active', url: 'https://a.test/', active: true, windowId: 2 },
      { id: 9, title: 'Closing', url: 'https://a.test/', active: false, windowId: 2 },
    ],
  });
  const gen = await leaseTab(plain, 9);
  await plain.leases.reserveDurable(9, gen, 'cleanup');
  const c2 = await plain.call('tabs_lease', { action: 'cleanup' });
  assert.deepEqual(c2.result.data.closed, []);
  assert.ok(c2.result.data.kept.includes(9));
  const r2 = await plain.call('release', {});
  assert.ok(r2.result.data.kept.includes(9));
  assert.equal(plain.mock.callsOf('tabs.remove').length, 0);
  assert.equal(plain.mock.callsOf('debugger.detach').length, 0);
});

test('D: cleanup_resolve needs owner + current gen and only trusts positive absence', async () => {
  const world = makeWorld();
  const leaseGen = await leaseTab(world);
  await world.call('network', { action: 'guard_begin', tabId: 7, leaseGen, origins: ['https://a.test'] });
  const record = crawlGuard(world.cdp).records.get(7);

  const foreign = await world.call('tabs_lease', { action: 'cleanup_resolve', tabId: 7, expectedGen: leaseGen }, 'c2');
  assert.equal(foreign.error?.data?.code, 'E_TAB_LEASED');

  await world.leases.reserveDurable(7, leaseGen, 'cleanup');

  // Generic transport/probe failures are NOT evidence of absence.
  const originalGet = world.mock.chrome.tabs.get;
  for (const message of ['Transport disconnected', 'Message port closed', 'Timed out waiting for response']) {
    world.mock.chrome.tabs.get = async () => { throw new Error(message); };
    const res = await world.call('tabs_lease', { action: 'cleanup_resolve', tabId: 7, expectedGen: leaseGen });
    assert.equal(res.result.data.status, 'quarantined', `${message} must stay quarantined`);
    assert.equal(res.result.data.resolved, false);
  }
  world.mock.chrome.tabs.get = originalGet;
  assert.ok(crawlGuard(world.cdp).records.has(7), 'guard survives every uncertain probe');
  assert.equal(world.leases.record(7)?.closing?.token !== undefined, true, 'closing marker survives');

  // A trusted negative answer (canonical tab-gone) releases it.
  await world.mock.chrome.tabs.remove(7);
  const removals = world.mock.callsOf('tabs.remove').length;
  const resolved = await world.call('tabs_lease', { action: 'cleanup_resolve', tabId: 7, expectedGen: leaseGen });
  assert.equal(resolved.result.data.status, 'closed');
  assert.equal(typeof resolved.result.data.closeId, 'string');
  assert.equal(crawlGuard(world.cdp).records.has(7), false);
  assert.equal(world.leases.record(7), null);
  assert.equal(world.mock.callsOf('tabs.remove').length, removals, 'resolve never re-issues removal');
  const end = await world.call('network', {
    action: 'guard_end', tabId: 7, guardId: record.guardId, leaseGen, closeId: resolved.result.data.closeId,
  });
  assert.equal(end.result.data.status, 'closed');
});

test('E: reserveDurable keeps the marker on uncertain storage and serializes writes', async () => {
  // Uncertain write: the ACK fails, the local marker must NOT be deleted and
  // the caller must not proceed to removal.
  const writes = [];
  let failNext = true;
  const area = {
    get: async () => ({}),
    set: async (obj) => {
      writes.push(JSON.parse(JSON.stringify(obj)));
      if (failNext) { failNext = false; throw new Error('QUOTA_BYTES quota exceeded'); }
    },
  };
  const { TabLeases: TL } = await import('../../lib/leases.js');
  const leases = new TL({ now: () => Date.now(), area });
  // Production discipline: hydrate before the first lease. Cold + storage area
  // now hydrates inside lease() too (GAP-BR14-01 fence), but this test is about
  // the reservation path, so it takes the warm synchronous door.
  await leases.ensureLoaded();
  const { leaseGen } = (() => { const l = leases.lease(21, 'c1', 60000, { mark: 'ephemeral' }); return { leaseGen: l.gen }; })();
  await new Promise((r) => setTimeout(r, 0)); // let the lease write settle
  failNext = true; // only the reservation ACK fails
  await assert.rejects(() => leases.reserveDurable(21, leaseGen, 'close'), (e) => e.details?.reason === 'storage_uncertain');
  const afterFail = leases.record(21);
  assert.ok(afterFail?.closing, 'the closing marker must survive a failed ACK');
  assert.equal(afterFail.closing.token.length > 0, true);

  // A retry with the same generation is refused: the tab stays quarantined
  // rather than being closed on an unacknowledged reservation.
  await assert.rejects(() => leases.reserveDurable(21, leaseGen, 'close'), (e) => e.details?.reason === 'cleanup_in_progress');

  // Serialization: an older fire-and-forget write can never overwrite a newer
  // closing-ACK snapshot. Delay the first set and resolve it last.
  const order = [];
  let releaseFirst;
  const gate = new Promise((resolve) => { releaseFirst = resolve; });
  let first = true;
  const orderedWrites = [];
  const ordered = {
    get: async () => ({}),
    set: async (obj) => {
      orderedWrites.push(JSON.parse(JSON.stringify(obj)));
      order.push(Object.keys(obj[LEASE_STORAGE_KEY]?.leases ?? {}).length);
      if (first) { first = false; await gate; }
    },
  };
  const l2 = new TL({ now: () => Date.now(), area: ordered });
  await l2.ensureLoaded(); // warm door, same reason as above
  const gen2 = l2.lease(23, 'c1', 60000, { mark: 'ephemeral' }).gen;
  l2._persist(); // older fire-and-forget write, held open
  const pendingAck = l2.reserveDurable(23, gen2, 'close');
  releaseFirst();
  await pendingAck;
  assert.ok(order.length >= 2, 'both writes were issued in order');
  const last = orderedWrites.at(-1);
  assert.ok(last[LEASE_STORAGE_KEY].leases['23']?.closing, 'the final persisted snapshot carries the closing marker');
  // The held-open oldest write resolves last in wall-clock but is serialized
  // before the ACK, so the durable snapshot order still ends with the marker.
  assert.ok(!orderedWrites[0][LEASE_STORAGE_KEY].leases['23']?.closing, 'the held-open oldest snapshot has no marker');
});

test('F: onRemoved is the authoritative absence path and stale tuples cannot drop a new lease', async () => {
  const world = makeWorld();
  const leaseGen = await leaseTab(world);
  await world.call('network', { action: 'guard_begin', tabId: 7, leaseGen, origins: ['https://a.test'] });
  const guard = crawlGuard(world.cdp);
  const record = guard.records.get(7);

  // Administrative clear is NOT absence: guard and quarantine must survive.
  assert.equal(world.leases.clearTab(7), false);
  assert.ok(guard.records.has(7));
  assert.ok(world.leases.record(7));

  // A stale token/gen cannot journal or drop the live guard.
  const closed = world.leases.onClosed(7, { token: 'stale-token', gen: leaseGen });
  assert.equal(closed.status, 'quarantined');
  assert.ok(guard.records.has(7), 'stale close cannot drop the guard record');
  assert.equal(guard.journal.length, 0, 'stale close writes no journal');

  // The real event writes one journal entry and drops the record.
  const event = world.leases.onTabRemoved(7);
  assert.equal(event.status, 'closed');
  assert.equal(typeof event.closeId, 'string');
  assert.equal(guard.records.has(7), false);
  assert.equal(world.leases.record(7), null, 'lease is dropped by the authoritative event');
  assert.equal(guard.journal.length, 1);

  // Duplicate event: idempotent, same closeId, no second journal entry.
  const dup = world.leases.onTabRemoved(7);
  assert.equal(dup.status, 'closed');
  assert.equal(guard.journal.length, 1);

  // A replacement lease on the same numeric id is not touched by the stale tuple.
  world.mock.state.tabs.push({ id: 7, title: 'Reborn', url: 'https://b.test/', active: false, windowId: 2 });
  const fresh = world.leases.lease(7, 'c2', 60000, { mark: 'ephemeral' });
  const staleDrop = world.leases.onClosed(7, { token: 'stale-token', gen: leaseGen });
  assert.equal(staleDrop.status, 'quarantined');
  assert.ok(world.leases.record(7), 'stale tuple cannot drop the replacement lease');
  assert.equal(world.leases.record(7).gen, fresh.gen);

  // Event-before-remove-ACK for the live reservation is still a legitimate close.
  const world2 = makeWorld();
  const gen2 = await leaseTab(world2);
  const reservation = await world2.leases.reserveDurable(7, gen2, 'close');
  const early = world2.leases.onTabRemoved(7);
  assert.equal(early.status, 'closed');
  const late = world2.leases.onClosed(7, reservation);
  assert.equal(late.status, 'closed', 'the matching tombstone makes the late ACK legitimate');
  assert.equal(late.closeId, early.closeId, 'the same closeId is reported exactly once');

  // Same tuple is rejected for a *new* record generation.
  const world3 = makeWorld();
  const gen3 = await leaseTab(world3);
  await world3.leases.reserveDurable(7, gen3, 'close');
  world3.leases.map.get('7').gen = 'rotated';
  const wrong = world3.leases.onClosed(7, { token: world3.leases.map.get('7').closing.token, gen: gen3 });
  assert.equal(wrong.status, 'quarantined');
});

test('H: tabs_close expectedGen refuses non-ephemeral, unknown and guard-active targets', async () => {
  const world = makeWorld();
  const plainGen = (await world.call('tabs_lease', { action: 'lease', tabId: 7, mark: 'deliverable' })).result.data.leaseGen;
  const notEphemeral = await world.call('tabs_close', { tabId: 7, expectedGen: plainGen });
  assert.equal(notEphemeral.error?.data?.details?.reason, 'lease_required');
  assert.equal(world.mock.callsOf('tabs.remove').length, 0);
  assert.equal(world.mock.callsOf('debugger.detach').length, 0);

  const world2 = makeWorld();
  const gen = await leaseTab(world2);
  await world2.call('network', { action: 'guard_begin', tabId: 7, leaseGen: gen, origins: ['https://a.test'] });
  // Removal rejects: quarantine, guard retained, no detach, no force-unlock.
  const originalRemove = world2.mock.chrome.tabs.remove;
  world2.mock.chrome.tabs.remove = async () => { throw new Error('Tabs cannot be edited right now.'); };
  const failed = await world2.call('tabs_close', { tabId: 7, expectedGen: gen });
  world2.mock.chrome.tabs.remove = originalRemove;
  assert.equal(failed.error?.data?.code, 'E_TIMEOUT');
  assert.equal(failed.error?.data?.details?.reason, 'quarantined');
  assert.ok(crawlGuard(world2.cdp).records.has(7), 'failed removal keeps the guard record');
  assert.ok(world2.leases.record(7)?.closing, 'failed removal keeps the closing marker');
  assert.equal(world2.mock.callsOf('debugger.detach').length, 0, 'never detach first or as fallback');
  assert.equal(world2.leases.record(7).closing.unresolvedAt > 0, true);
});

test('I: a resolved tabs.remove is not absence; present or unknown probe stays quarantined', async () => {
  const world = makeWorld();
  const gen = await leaseTab(world);
  await world.call('network', { action: 'guard_begin', tabId: 7, leaseGen: gen, origins: ['https://a.test'] });
  const guard = crawlGuard(world.cdp);

  // The removal call resolves, but the tab is still there and no onRemoved
  // fires. An ACK is not absence: the close must quarantine, not report closed.
  world.mock.chrome.tabs.remove = async () => {};
  const present = await world.call('tabs_close', { tabId: 7, expectedGen: gen });
  assert.equal(present.result, undefined, 'no closed payload may be produced');
  assert.equal(present.error?.data?.code, 'E_TIMEOUT');
  assert.equal(present.error?.data?.details?.reason, 'quarantined');
  assert.ok(guard.records.has(7), 'the guard record must survive a non-absence close');
  assert.equal(guard.journal.length, 0, 'no closed journal entry may be minted');
  const rec = world.leases.record(7);
  assert.ok(rec, 'the lease record must survive');
  assert.ok(rec.closing, 'the closing marker must survive');
  assert.equal(rec.closing.unresolvedAt > 0, true, 'the quarantine is recorded');

  // An unknown probe outcome (transport error) is not evidence either. The
  // authorization lookup must succeed; only the confirmation probe fails.
  const world2 = makeWorld();
  const gen2 = await leaseTab(world2);
  await world2.call('network', { action: 'guard_begin', tabId: 7, leaseGen: gen2, origins: ['https://a.test'] });
  const guard2 = crawlGuard(world2.cdp);
  world2.mock.chrome.tabs.remove = async () => {};
  const realGet = world2.mock.chrome.tabs.get;
  let getCalls = 0;
  world2.mock.chrome.tabs.get = async (tabId) => {
    getCalls += 1;
    if (getCalls > 1) throw new Error('Transport disconnected');
    return realGet(tabId);
  };
  const unknown = await world2.call('tabs_close', { tabId: 7, expectedGen: gen2 });
  world2.mock.chrome.tabs.get = realGet;
  assert.ok(getCalls >= 2, 'the confirmation probe really ran');
  assert.equal(unknown.error?.data?.code, 'E_TIMEOUT');
  assert.equal(unknown.error?.data?.details?.reason, 'quarantined');
  assert.ok(guard2.records.has(7), 'unknown probe keeps the guard');
  assert.ok(world2.leases.record(7)?.closing, 'unknown probe keeps the marker');
  assert.equal(guard2.journal.length, 0, 'unknown probe writes no journal');

  // Control: a canonical tab-gone answer still closes exactly once.
  const world3 = makeWorld();
  const gen3 = await leaseTab(world3);
  await world3.call('network', { action: 'guard_begin', tabId: 7, leaseGen: gen3, origins: ['https://a.test'] });
  const guard3 = crawlGuard(world3.cdp);
  const closed = await world3.call('tabs_close', { tabId: 7, expectedGen: gen3 });
  assert.equal(closed.error, undefined, JSON.stringify(closed.error));
  assert.equal(closed.result.data.status, 'closed');
  assert.equal(typeof closed.result.data.closeId, 'string');
  assert.equal(guard3.records.has(7), false);
  assert.equal(guard3.journal.length, 1);
  assert.equal(guard3.journal[0].closeId, closed.result.data.closeId);
  assert.equal(world3.leases.record(7), null);

  // onRemoved-before-ACK: the event resolves it once, the late ACK reuses the
  // same closeId and must not mint a second journal entry.
  const world4 = makeWorld();
  const gen4 = await leaseTab(world4);
  await world4.call('network', { action: 'guard_begin', tabId: 7, leaseGen: gen4, origins: ['https://a.test'] });
  const guard4 = crawlGuard(world4.cdp);
  const realRemove4 = world4.mock.chrome.tabs.remove.bind(world4.mock.chrome.tabs);
  world4.mock.chrome.tabs.remove = async (tabId) => {
    world4.mock.emitTabRemoved(tabId); // absence observed before the ACK resolves
    await realRemove4(tabId);
  };
  const raced = await world4.call('tabs_close', { tabId: 7, expectedGen: gen4 });
  assert.equal(raced.error, undefined, JSON.stringify(raced.error));
  assert.equal(raced.result.data.status, 'closed');
  assert.equal(guard4.journal.length, 1, 'one entry for the event and the ACK');
  assert.equal(raced.result.data.closeId, guard4.journal[0].closeId, 'the event closeId is reused');

  // Stale token/gen cannot drop a replacement lease on the same numeric id.
  const world5 = makeWorld();
  const gen5 = await leaseTab(world5);
  await world5.call('network', { action: 'guard_begin', tabId: 7, leaseGen: gen5, origins: ['https://a.test'] });
  world5.mock.chrome.tabs.remove = async (tabId) => {
    const idx = world5.mock.state.tabs.findIndex(t => t.id === Number(tabId));
    if (idx >= 0) world5.mock.state.tabs.splice(idx, 1);
    world5.leases.map.delete(String(Number(tabId))); // reservation record replaced
    world5.leases.lease(tabId, 'c2', 60000, { mark: 'ephemeral' });
  };
  const stale = await world5.call('tabs_close', { tabId: 7, expectedGen: gen5 });
  assert.equal(stale.result, undefined, 'a stale reservation cannot report closed');
  assert.equal(stale.error?.data?.details?.reason, 'quarantined');
  assert.equal(world5.leases.record(7)?.clientId, 'c2', 'the replacement lease survives');
});

test('J: child members are the CURRENT set; detach frees slots and nested parents are real', async () => {
  const world = makeWorld();
  const leaseGen = await leaseTab(world);
  await world.call('network', { action: 'guard_begin', tabId: 7, leaseGen, origins: ['https://a.test'] });
  const guard = crawlGuard(world.cdp);
  const record = guard.records.get(7);

  // A child attaches at the root session: no parent session id at all.
  world.mock.emitDebuggerEvent(7, 'Target.attachedToTarget', {
    sessionId: 'S1', waitingForDebugger: true, targetInfo: { type: 'iframe', targetId: 'T1' },
  });
  await new Promise(r => setTimeout(r, 40));
  assert.equal(record.members.size, 1, 'the current member set has exactly one child');
  assert.equal(record.childSessions, 1, 'the cap counts the current set, not lifetime churn');

  // A nested grandchild reports S1 as the session that emitted the event.
  world.mock.emitDebuggerEvent(7, 'Target.attachedToTarget', {
    sessionId: 'S2', waitingForDebugger: true,
    targetInfo: { type: 'iframe', targetId: 'T2', parentId: 'T1' },
  }, 'S1');
  await new Promise(r => setTimeout(r, 40));
  assert.equal(record.members.size, 2);
  const nested = record.audit.filter(e => e.sessionId === 'S2');
  assert.ok(nested.length >= 2, 'the grandchild wrote its ack phases');
  assert.equal(nested[0].parentSessionId, 'S1', 'the real issuing session is recorded');
  assert.equal(nested[0].parentId, 'T1', 'a supplied parent target id is recorded verbatim');
  assert.equal(nested[0].sessionId, 'S2', 'the full child session id is recorded');

  // Root-level marker stays null: nothing is invented for a first-level child.
  const rootChild = record.audit.filter(e => e.sessionId === 'S1');
  assert.equal(rootChild[0].parentId, null, 'a root child has no parent target');
  assert.equal(rootChild[0].parentSessionId, null, 'a root child has no issuing session');

  // Detaching S1 frees its slot immediately (current set, not lifetime count).
  world.mock.emitDebuggerEvent(7, 'Target.detachedFromTarget', { sessionId: 'S1' }, 'S1');
  await new Promise(r => setTimeout(r, 10));
  assert.equal(record.members.has('S1'), false, 'detach removes the member immediately');
  assert.equal(record.childSessions, 1, 'the freed slot is released right away');

  // And the slot is genuinely reusable: a fresh child goes back to two.
  world.mock.emitDebuggerEvent(7, 'Target.attachedToTarget', {
    sessionId: 'S3', waitingForDebugger: true, targetInfo: { type: 'iframe', targetId: 'T3' },
  });
  await new Promise(r => setTimeout(r, 40));
  assert.equal(record.childSessions, 2);
  assert.equal(record.members.has('S1'), false, 'a detached member is never re-added');
});

test('K: 32 concurrent children are allowed, the 33rd aborts without resuming', async () => {
  const world = makeWorld();
  const leaseGen = await leaseTab(world);
  await world.call('network', { action: 'guard_begin', tabId: 7, leaseGen, origins: ['https://a.test'] });
  const guard = crawlGuard(world.cdp);
  const record = guard.records.get(7);

  for (let i = 1; i <= 32; i += 1) {
    world.mock.emitDebuggerEvent(7, 'Target.attachedToTarget', {
      sessionId: `C${i}`, waitingForDebugger: true, targetInfo: { type: 'iframe', targetId: `T${i}` },
    });
    await new Promise(r => setTimeout(r, 3));
  }
  await record.chain;
  assert.equal(record.childSessions, 32, 'all 32 concurrent children are guarded');
  assert.equal(record.state, 'active');

  const before = world.commands().length;
  world.mock.emitDebuggerEvent(7, 'Target.attachedToTarget', {
    sessionId: 'C33', waitingForDebugger: true, targetInfo: { type: 'iframe', targetId: 'T33' },
  });
  await new Promise(r => setTimeout(r, 40));
  assert.equal(record.state, 'unavailable');
  assert.equal(record.reason, 'child_cap_exceeded');
  const sent = world.commands().slice(before);
  assert.equal(sent.some(c => c.args[1] === 'Runtime.runIfWaitingForDebugger' && c.args[0]?.sessionId === 'C33'), false,
    'the over-cap child is never resumed');
  assert.equal(record.members.has('C33'), false, 'the over-cap child is not a member');

  // A detached slot frees capacity again, so churn under the cap never aborts.
  const world2 = makeWorld();
  const gen2 = await leaseTab(world2);
  await world2.call('network', { action: 'guard_begin', tabId: 7, leaseGen: gen2, origins: ['https://a.test'] });
  const rec2 = crawlGuard(world2.cdp).records.get(7);
  for (let i = 1; i <= 40; i += 1) {
    world2.mock.emitDebuggerEvent(7, 'Target.attachedToTarget', {
      sessionId: `D${i}`, waitingForDebugger: true, targetInfo: { type: 'iframe', targetId: `U${i}` },
    });
    await new Promise(r => setTimeout(r, 2));
    world2.mock.emitDebuggerEvent(7, 'Target.detachedFromTarget', { sessionId: `D${i}` }, `D${i}`);
    await new Promise(r => setTimeout(r, 2));
  }
  await rec2.chain;
  assert.equal(rec2.state, 'active', '40 lifetime children that each detach never hit the cap');
  assert.equal(rec2.childSessions, 0, 'the current set is empty again');
});

test('L: every queued continuation re-checks record, epoch, member and availability', async () => {
  const world = makeWorld();
  const leaseGen = await leaseTab(world);
  await world.call('network', { action: 'guard_begin', tabId: 7, leaseGen, origins: ['https://a.test'] });
  const guard = crawlGuard(world.cdp);
  const record = guard.records.get(7);

  // Make the guarded child's own Fetch.enable hang so the handshake is in
  // flight when we change the guard underneath it.
  let releaseEnable = null;
  const originalRaw = world.cdp.rawSend.bind(world.cdp);
  world.cdp.rawSend = async (tabId, method, params = {}, timeoutMs, sessionId = null) => {
    if (method === 'Fetch.enable' && sessionId === 'F1') {
      await new Promise(r => { releaseEnable = r; });
    }
    return originalRaw(tabId, method, params, timeoutMs, sessionId);
  };
  world.mock.emitDebuggerEvent(7, 'Target.attachedToTarget', {
    sessionId: 'F1', waitingForDebugger: true, targetInfo: { type: 'iframe', targetId: 'TF' },
  });
  await new Promise(r => setTimeout(r, 20));

  // Availability is revoked while the child handshake is suspended.
  record.state = 'unavailable';
  record.reason = 'parent_guard_lost';
  const before = world.commands().length;
  releaseEnable();
  await new Promise(r => setTimeout(r, 40));

  const sent = world.commands().slice(before);
  assert.equal(sent.some(c => c.args[1] === 'Runtime.runIfWaitingForDebugger' && c.args[0]?.sessionId === 'F1'), false,
    'a child whose guard lost availability is never resumed');
  assert.equal(record.members.has('F1'), false, 'the failed member is not published');

  // A stale epoch after detach/re-attach also stops the continuation.
  const world2 = makeWorld();
  const gen2 = await leaseTab(world2);
  await world2.call('network', { action: 'guard_begin', tabId: 7, leaseGen: gen2, origins: ['https://a.test'] });
  const rec2 = crawlGuard(world2.cdp).records.get(7);
  world2.mock.emitDebuggerEvent(7, 'Target.attachedToTarget', {
    sessionId: 'F2', waitingForDebugger: true, targetInfo: { type: 'iframe', targetId: 'TG' },
  });
  await new Promise(r => setTimeout(r, 40));
  assert.equal(rec2.members.size, 1);
  // Simulate the epoch advancing under the record; the next continuation stops.
  world2.cdp.attachSeqs.set(7, (world2.cdp.attachSeqs.get(7) ?? 0) + 1);
  const before2 = world2.commands().length;
  world2.mock.emitDebuggerEvent(7, 'Target.attachedToTarget', {
    sessionId: 'F3', waitingForDebugger: true, targetInfo: { type: 'iframe', targetId: 'TH' },
  });
  await new Promise(r => setTimeout(r, 40));
  assert.equal(world2.commands().slice(before2).some(c => c.args[1] === 'Runtime.runIfWaitingForDebugger' && c.args[0]?.sessionId === 'F3'), false,
    'a changed attach epoch stops the handshake');
  assert.equal(rec2.members.has('F3'), false);
});

test('M: same-tab concurrent guard_begin is serialized; one wins, one is refused', async () => {
  const world = makeWorld();
  const leaseGen = await leaseTab(world);
  let releaseAcquire = null;
  const originalRaw = world.cdp.rawSend.bind(world.cdp);
  world.cdp.rawSend = async (tabId, method, params = {}, timeoutMs, sessionId = null) => {
    if (method === 'Fetch.enable' && sessionId === null && !releaseAcquire) {
      await new Promise(r => { releaseAcquire = r; });
    }
    return originalRaw(tabId, method, params, timeoutMs, sessionId);
  };
  const first = world.call('network', { action: 'guard_begin', tabId: 7, leaseGen, origins: ['https://a.test'] });
  const second = world.call('network', { action: 'guard_begin', tabId: 7, leaseGen, origins: ['https://a.test'] });
  await new Promise(r => setTimeout(r, 20));
  releaseAcquire();
  const [a, b] = await Promise.all([first, second]);
  const winners = [a, b].filter(r => r.error === undefined);
  const losers = [a, b].filter(r => r.error !== undefined);
  assert.equal(winners.length, 1, 'exactly one concurrent begin may succeed');
  assert.equal(losers.length, 1, 'the loser is refused, not silently merged');
  assert.equal(losers[0].error.data.code, 'E_TAB_LEASED');
  const guard = crawlGuard(world.cdp);
  assert.equal(guard.records.size, 1, 'exactly one record exists');
  const enables = world.commands().filter(c => c.args[1] === 'Fetch.enable' && c.args[0]?.sessionId === undefined);
  assert.equal(enables.length, 1, 'the root Fetch.enable ran exactly once');
});

test('N: autoattach failure after the Fetch ACK keeps installed enforcement until absence', async () => {
  const world = makeWorld();
  const leaseGen = await leaseTab(world);
  const originalRaw = world.cdp.rawSend.bind(world.cdp);
  world.cdp.rawSend = async (tabId, method, params = {}, timeoutMs, sessionId = null) => {
    if (method === 'Target.setAutoAttach' && sessionId === null) throw new Error('autoattach refused');
    return originalRaw(tabId, method, params, timeoutMs, sessionId);
  };
  const res = await world.call('network', { action: 'guard_begin', tabId: 7, leaseGen, origins: ['https://a.test'] });
  assert.equal(res.error?.data?.details?.reason, 'autoattach_failed');
  const guard = crawlGuard(world.cdp);
  const record = guard.records.get(7);
  assert.ok(record, 'a failed auto-attach must not delete the installed record');
  assert.equal(record.state, 'unavailable');
  assert.equal(record.reason, 'autoattach_failed');
  assert.equal(guard.isActive(7), true, 'enforcement keeps the lease quarantined');
  assert.ok(world.leases.record(7)?.mark === 'ephemeral', 'the lease is untouched');
  assert.equal(world.commands().filter(c => c.args[1] === 'Fetch.disable').length, 0,
    'the root Fetch subscription is never disabled on a live tab');
  // Absence still resolves it through the one authoritative path.
  world.leases.onTabRemoved(7);
  assert.equal(guard.records.has(7), false);
});

test('releaseClient and purge preserve a guard-active record; ordinary expiry is unchanged', async () => {
  const world = makeWorld();
  const leaseGen = await leaseTab(world);
  await world.call('network', { action: 'guard_begin', tabId: 7, leaseGen, origins: ['https://a.test'] });

  // A different owner must not be able to claim a guard-active tab.
  const foreignClaim = await world.call('tabs_lease', { action: 'lease', tabId: 7, mark: 'ephemeral' }, 'c2');
  assert.equal(foreignClaim.error?.data?.code, 'E_TAB_LEASED');

  // releaseClient must not delete the guarded record.
  const released = await world.call('capabilities', {});
  assert.equal(released.error, undefined);
  world.leases.releaseClient('c1');
  assert.ok(world.leases.list().some(l => l.tabId === 7), 'guard-active record survives releaseClient');

  // Ordinary unguarded expiry keeps today's behaviour.
  const other = makeWorld({ tabs: [{ id: 9, title: 'Plain', url: 'https://b.test/', active: false, windowId: 2 }] });
  await other.call('tabs_lease', { action: 'lease', tabId: 9, mark: 'ephemeral', ttlMs: 1000 });
  other.leases.now = () => Date.now() + 5000;
  other.leases.purge();
  assert.equal(other.leases.list().some(l => l.tabId === 9), false, 'unguarded expired records still purge');
});

test('O: a genuine back-to-back burst reserves slots synchronously, not after the queue', async () => {
  // Positive: 32 paused attaches with NO await between them are all guarded and
  // resumed. The old code compared the pre-increment counter, so a burst could
  // silently exceed the cap.
  const world = makeWorld();
  const leaseGen = await leaseTab(world);
  await world.call('network', { action: 'guard_begin', tabId: 7, leaseGen, origins: ['https://a.test'] });
  const guard = crawlGuard(world.cdp);
  const record = guard.records.get(7);

  const before = world.commands().length;
  const burst = (n, prefix = 'B') => {
    for (let i = 1; i <= n; i += 1) {
      world.mock.emitDebuggerEvent(7, 'Target.attachedToTarget', {
        sessionId: `${prefix}${i}`, waitingForDebugger: true, targetInfo: { type: 'iframe', targetId: `${prefix}T${i}` },
      });
    }
  };
  burst(32);
  // Reservations are synchronous: the cap decision exists before any ACK.
  assert.equal(record.pending.size, 32, 'all 32 slots reserved before the first handshake');
  assert.equal(record.state, 'active');
  await record.chain;
  await new Promise(r => setTimeout(r, 60));

  assert.equal(record.members.size, 32, 'all 32 burst children are guarded');
  assert.equal(record.pending.size, 0, 'no reservation leaks');
  assert.equal(record.state, 'active');
  const sent = world.commands().slice(before);
  assert.equal(sent.filter(c => c.args[1] === 'Runtime.runIfWaitingForDebugger').length, 32,
    'all 32 admitted burst children resume exactly once');

  // Overflow: 40 in one synchronous burst. Only 32 slots exist; the extra eight
  // must never receive a single CDP command and the run aborts closed.
  const over = makeWorld();
  const gen2 = await leaseTab(over);
  await over.call('network', { action: 'guard_begin', tabId: 7, leaseGen: gen2, origins: ['https://a.test'] });
  const rec2 = crawlGuard(over.cdp).records.get(7);
  const before2 = over.commands().length;
  for (let i = 1; i <= 40; i += 1) {
    over.mock.emitDebuggerEvent(7, 'Target.attachedToTarget', {
      sessionId: `C${i}`, waitingForDebugger: true, targetInfo: { type: 'iframe', targetId: `CT${i}` },
    });
  }
  assert.ok(rec2.pending.size + rec2.members.size <= 32, 'never more than 32 slots exist');
  assert.equal(rec2.state, 'unavailable');
  assert.equal(rec2.reason, 'child_cap_exceeded');
  await rec2.chain;
  await new Promise(r => setTimeout(r, 60));
  const sent2 = over.commands().slice(before2);
  for (let i = 33; i <= 40; i += 1) {
    assert.equal(sent2.some(c => c.args[0]?.sessionId === `C${i}`), false,
      `over-cap child C${i} receives no CDP command at all`);
    assert.equal(rec2.members.has(`C${i}`), false);
  }
  assert.equal(sent2.filter(c => c.args[1] === 'Runtime.runIfWaitingForDebugger').length, 0,
    'an aborted run resumes nothing, so no paused child runs unguarded');
  assert.equal(rec2.pending.size, 0, 'aborted reservations are all released');
});

test('P: a duplicate pending attach id never takes a second slot and never resumes twice', async () => {
  const world = makeWorld();
  const leaseGen = await leaseTab(world);
  await world.call('network', { action: 'guard_begin', tabId: 7, leaseGen, origins: ['https://a.test'] });
  const record = crawlGuard(world.cdp).records.get(7);

  // Hold the handshake open, then send the same session id three times.
  const originalRaw = world.cdp.rawSend.bind(world.cdp);
  let release = null;
  const gate = new Promise(r => { release = r; });
  world.cdp.rawSend = async (tabId, method, params = {}, timeoutMs, sessionId = null) => {
    if (sessionId === 'DUP' && method === 'Target.setAutoAttach') await gate;
    return originalRaw(tabId, method, params, timeoutMs, sessionId);
  };
  for (let i = 0; i < 3; i += 1) {
    world.mock.emitDebuggerEvent(7, 'Target.attachedToTarget', {
      sessionId: 'DUP', waitingForDebugger: true, targetInfo: { type: 'iframe', targetId: 'TD' },
    });
  }
  assert.equal(record.pending.size, 1, 'the duplicate attach took exactly one reservation');
  release();
  await record.chain;
  await new Promise(r => setTimeout(r, 40));

  const sends = world.commands().filter(c => c.args[0]?.sessionId === 'DUP');
  assert.equal(sends.filter(c => c.args[1] === 'Fetch.enable').length, 1, 'Fetch.enable ran once');
  assert.equal(sends.filter(c => c.args[1] === 'Runtime.runIfWaitingForDebugger').length, 1, 'resume ran once');
  assert.equal(record.members.size, 1);
  assert.equal(record.state, 'active', 'a duplicate event is not a failure');
});

test('Q: detaching a pending child frees its slot immediately without a global failure', async () => {
  const world = makeWorld();
  const leaseGen = await leaseTab(world);
  await world.call('network', { action: 'guard_begin', tabId: 7, leaseGen, origins: ['https://a.test'] });
  const record = crawlGuard(world.cdp).records.get(7);

  const originalRaw = world.cdp.rawSend.bind(world.cdp);
  let release = null;
  const gate = new Promise(r => { release = r; });
  world.cdp.rawSend = async (tabId, method, params = {}, timeoutMs, sessionId = null) => {
    if (sessionId === 'P1' && method === 'Target.setAutoAttach') await gate;
    return originalRaw(tabId, method, params, timeoutMs, sessionId);
  };

  // Q1 attaches, then detaches in the same turn: the queued body must never run.
  world.mock.emitDebuggerEvent(7, 'Target.attachedToTarget', {
    sessionId: 'P1', waitingForDebugger: true, targetInfo: { type: 'iframe', targetId: 'TP1' },
  });
  world.mock.emitDebuggerEvent(7, 'Target.detachedFromTarget', { sessionId: 'P1' }, 'P1');
  assert.equal(record.pending.has('P1'), false, 'the pending reservation is freed synchronously');

  release();
  await record.chain;
  await new Promise(r => setTimeout(r, 40));

  // Nothing at all may be sent to the dead session.
  assert.equal(world.commands().some(c => c.args[0]?.sessionId === 'P1'), false,
    'no CDP command targets a session that detached before its queued body ran');
  assert.equal(record.state, 'active', 'an ordinary detach is not a guard failure');
  assert.equal(record.reason, null);
  assert.equal(record.members.size, 0);

  // The guard is still usable: a later child is guarded and resumed normally.
  const before = world.commands().length;
  world.mock.emitDebuggerEvent(7, 'Target.attachedToTarget', {
    sessionId: 'P2', waitingForDebugger: true, targetInfo: { type: 'iframe', targetId: 'TP2' },
  });
  await new Promise(r => setTimeout(r, 60));
  const sent = world.commands().slice(before);
  assert.ok(sent.some(c => c.args[1] === 'Runtime.runIfWaitingForDebugger' && c.args[0]?.sessionId === 'P2'),
    'the guard still guards and resumes after a routine detach');
  assert.equal(record.members.size, 1);
  assert.equal(record.state, 'active');
});

test('R: a real child handshake failure still fails the guard closed', async () => {
  const world = makeWorld();
  const leaseGen = await leaseTab(world);
  const begun = await world.call('network', { action: 'guard_begin', tabId: 7, leaseGen, origins: ['https://a.test'] });
  const { guardId } = begun.result.data;
  const record = crawlGuard(world.cdp).records.get(7);

  const originalRaw = world.cdp.rawSend.bind(world.cdp);
  world.cdp.rawSend = async (tabId, method, params = {}, timeoutMs, sessionId = null) => {
    if (sessionId === 'CNF' && method === 'Target.setAutoAttach') throw new Error('attach refused');
    return originalRaw(tabId, method, params, timeoutMs, sessionId);
  };
  world.mock.emitDebuggerEvent(7, 'Target.attachedToTarget', {
    sessionId: 'CNF', waitingForDebugger: true, targetInfo: { type: 'iframe', targetId: 'TCNF' },
  });
  await new Promise(r => setTimeout(r, 60));

  assert.equal(record.pending.size, 0, 'a real failure releases its reservation');
  assert.equal(record.state, 'unavailable');
  assert.equal(record.reason, 'child_guard_failed');
  const status = await world.call('network', { action: 'guard_status', tabId: 7, guardId });
  assert.equal(status.result.data.ok, false);
  assert.equal(status.result.data.reason, 'child_guard_failed');
  assert.equal(world.commands().some(c => c.args[1] === 'Runtime.runIfWaitingForDebugger' && c.args[0]?.sessionId === 'CNF'), false);
});

test('T: a detach during the child handshake never poisons the guard or the root subscription', async () => {
  const world = makeWorld();
  const leaseGen = await leaseTab(world);
  await world.call('network', { action: 'guard_begin', tabId: 7, leaseGen, origins: ['https://a.test'] });
  const record = crawlGuard(world.cdp).records.get(7);

  // A healthy sibling member proves the detach only affects its own child.
  world.mock.emitDebuggerEvent(7, 'Target.attachedToTarget', {
    sessionId: 'OK1', waitingForDebugger: true, targetInfo: { type: 'iframe', targetId: 'TOK1' },
  });
  await record.chain;
  assert.equal(record.members.size, 1);

  const originalRaw = world.cdp.rawSend.bind(world.cdp);
  let release = null;
  const gate = new Promise(r => { release = r; });
  world.cdp.rawSend = async (tabId, method, params = {}, timeoutMs, sessionId = null) => {
    if (sessionId === 'MID' && method === 'Fetch.enable') await gate;
    return originalRaw(tabId, method, params, timeoutMs, sessionId);
  };
  const before = world.commands().length;
  world.mock.emitDebuggerEvent(7, 'Target.attachedToTarget', {
    sessionId: 'MID', waitingForDebugger: true, targetInfo: { type: 'iframe', targetId: 'TMID' },
  });
  await new Promise(r => setTimeout(r, 20));
  // The real detach lands while the child's own Fetch.enable is still open.
  world.mock.emitDebuggerEvent(7, 'Target.detachedFromTarget', { sessionId: 'MID' }, 'MID');
  release();
  await record.chain;
  await new Promise(r => setTimeout(r, 60));

  assert.equal(record.state, 'active', 'a mid-handshake detach is not a guard failure');
  assert.equal(record.reason, null);
  assert.equal(record.pending.size, 0, 'the reservation is gone');
  assert.equal(record.members.size, 1, 'the healthy sibling member survives');
  assert.equal(record.members.has('MID'), false, 'the detached child is never published');
  const sent = world.commands().slice(before);
  assert.equal(sent.some(c => c.args[1] === 'Runtime.runIfWaitingForDebugger' && c.args[0]?.sessionId === 'MID'), false);
  assert.equal(sent.some(c => c.args[1] === 'Fetch.disable'), false,
    'a detach never tears down the root Fetch subscription');
});

test('U: the audit carries exactly eight fields, only five phases, and the 64/24KiB bounds', async () => {
  const world = makeWorld();
  const leaseGen = await leaseTab(world);
  const begun = await world.call('network', { action: 'guard_begin', tabId: 7, leaseGen, origins: ['https://a.test'] });
  const { guardId } = begun.result.data;
  const guard = crawlGuard(world.cdp);
  const record = guard.records.get(7);

  const FIELDS = ['attachEpoch', 'frameId', 'parentId', 'parentSessionId', 'phase', 'seq', 'sessionId', 'targetId'];
  const PHASES = new Set(['root_enable_ack', 'child_autoattach_ack', 'child_enable_ack', 'child_resume_ack', 'document_deny']);

  world.mock.emitDebuggerEvent(7, 'Target.attachedToTarget', {
    sessionId: 'A1', waitingForDebugger: true, targetInfo: { type: 'iframe', targetId: 'TA1' },
  });
  await record.chain;
  for (let i = 0; i < 70; i += 1) guard.noteDeny(7, `S${i}`, { targetId: `T${i}` });

  assert.equal(record.audit.length, 64, 'the audit keeps the last 64 records only');
  assert.equal(record.truncated, true);
  let previous = 0;
  for (const row of record.audit) {
    assert.deepEqual(Object.keys(row).sort(), FIELDS, 'exactly the eight accepted fields');
    assert.ok(PHASES.has(row.phase), `phase ${row.phase} is one of the five`);
    assert.ok(row.seq > previous, 'seq is monotonic');
    previous = row.seq;
  }
  const bytes = record.audit.reduce((n, row) => n + new TextEncoder().encode(JSON.stringify(row)).length, 0);
  assert.ok(bytes <= 24576, `kept rows stay within 24 KiB (got ${bytes})`);

  // The fabricated sixth phase is gone: a root auto-attach failure leaves only
  // real ack records and reports the failure through the private reason.
  const other = makeWorld();
  const gen2 = await leaseTab(other);
  const originalRaw = other.cdp.rawSend.bind(other.cdp);
  other.cdp.rawSend = async (tabId, method, params = {}, timeoutMs, sessionId = null) => {
    if (method === 'Target.setAutoAttach' && sessionId === null) throw new Error('autoattach refused');
    return originalRaw(tabId, method, params, timeoutMs, sessionId);
  };
  const failed = await other.call('network', { action: 'guard_begin', tabId: 7, leaseGen: gen2, origins: ['https://a.test'] });
  assert.equal(failed.error?.data?.details?.reason, 'autoattach_failed');
  const failedRecord = crawlGuard(other.cdp).records.get(7);
  assert.deepEqual(failedRecord.audit.map(r => r.phase), ['root_enable_ack'],
    'a root failure is never published as an audit phase');
  assert.equal(failedRecord.reason, 'autoattach_failed', 'the private reason carries the failure');
  const foreignStatus = crawlGuard(other.cdp).status({ tabId: 7, clientId: 'c2', guardId: failedRecord.guardId });
  assert.equal(foreignStatus.audit, undefined, 'a non-owner never receives audit data');
});

test('S: the audit byte bound counts UTF-8 bytes and drops whole records only', async () => {
  const world = makeWorld();
  const leaseGen = await leaseTab(world);
  const begun = await world.call('network', { action: 'guard_begin', tabId: 7, leaseGen, origins: ['https://a.test'] });
  const { guardId } = begun.result.data;
  const guard = crawlGuard(world.cdp);
  const record = guard.records.get(7);

  // Opaque non-ASCII ids: 5 UTF-8 bytes per code point, not 2 UTF-16 units.
  const wide = '⛄⌛⚡🔒🗝️';
  guard.noteDeny(7, wide.repeat(4), { frameId: wide, targetId: wide, parentId: wide, parentSessionId: wide });
  guard.noteDeny(7, wide.repeat(4), { frameId: wide, targetId: wide, parentId: wide, parentSessionId: wide });
  guard.noteDeny(7, wide.repeat(4), { frameId: wide, targetId: wide, parentId: wide, parentSessionId: wide });

  const bytes = record.audit.reduce((n, row) => n + new TextEncoder().encode(JSON.stringify(row)).length, 0);
  assert.ok(bytes <= 24576, `audit stays within the 24 KiB byte bound (got ${bytes})`);
  assert.equal(record.truncated, false, 'a fixture this small is never truncated');

  // Now force the bound with one large row and prove only whole rows drop.
  guard.noteDeny(7, '⛄'.repeat(9000), { targetId: 'T'.repeat(32) });
  // The oversized newest row alone exceeds the bound; the whole array is dropped.
  assert.equal(record.audit.length, 0, 'the whole record is dropped, never a byte prefix');
  assert.equal(record.truncated, true);

  const status = await world.call('network', { action: 'guard_status', tabId: 7, guardId });
  assert.equal(status.result.data.truncated, true);
  for (const row of status.result.data.audit) {
    for (const value of [row.sessionId, row.frameId, row.targetId, row.parentId, row.parentSessionId]) {
      assert.ok(value === null || !String(value).includes('\uFFFD'), 'no id is ever sent as a byte prefix');
    }
  }
});

test('V: a published member whose arbiter state vanishes is unpublished, not counted forever', async () => {
  const world = makeWorld();
  const leaseGen = await leaseTab(world);
  await world.call('network', { action: 'guard_begin', tabId: 7, leaseGen, origins: ['https://a.test'] });
  const record = crawlGuard(world.cdp).records.get(7);
  const originalRaw = world.cdp.rawSend.bind(world.cdp);

  // The child publishes as a member, then the transport dies before resume: the
  // slot exists but the arbiter no longer owns an active subscription.
  world.cdp.rawSend = async (tabId, method, params = {}, timeoutMs, sessionId = null) => {
    if (sessionId === 'V1' && method === 'Runtime.runIfWaitingForDebugger') {
      world.cdp.invalidateMockTransport(7);
      return {};
    }
    return originalRaw(tabId, method, params, timeoutMs, sessionId);
  };
  world.mock.emitDebuggerEvent(7, 'Target.attachedToTarget', {
    sessionId: 'V1', waitingForDebugger: true, targetInfo: { type: 'iframe', targetId: 'TV1' },
  });
  await new Promise(r => setTimeout(r, 80));

  assert.equal(record.members.has('V1'), false, 'an invalidated member is never left in the set');
  assert.equal(record.childSessions, 0, 'the public count cannot include an ownerless member');
  assert.equal(record.pending.size, 0, 'no reservation leaks');
  assert.equal(record.state, 'unavailable', 'a real transport loss still fails closed');
  assert.equal(
    world.commands().some(c => c.args[1] === 'Fetch.disable'),
    false,
    'the root subscription is never torn down by a member failure',
  );
});


