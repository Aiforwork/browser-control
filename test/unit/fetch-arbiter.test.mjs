import test from 'node:test';
import assert from 'node:assert/strict';
import { createChromeMock } from '../harness.mjs';
import { CdpManager } from '../../lib/cdp.js';

const owner = {};
async function world(handler = () => ({})) {
  const mock = createChromeMock({ cdp: handler });
  const manager = new CdpManager({ callTimeoutMs: 100 }); manager.init();
  await manager.ensureAttached(1);
  const commands = () => mock.callsOf('debugger.sendCommand');
  const terminal = () => commands().filter(c => /^Fetch\.(continueRequest|failRequest|fulfillRequest)$/.test(c.args[1]));
  const pause = (requestId, url, resourceType = 'Document', session = null) => manager.handleFetchPaused(1, session, { requestId, request: { url, method: 'GET' }, resourceType });
  return { manager, mock, commands, terminal, pause };
}

test('navigation denial precedes matching mock; same origin still fulfils', async () => {
  const w = await world();
  w.manager.addMockRule(1, { pattern: '*', body: 'mock' }); await w.manager.enableMock(1);
  const lease = await w.manager.acquireFetch(1, { owner, origins: ['https://allowed.test'] });
  await w.pause('denied', 'https://denied.test/');
  await w.pause('allowed', 'https://allowed.test/');
  assert.deepEqual(w.terminal().map(c => c.args[1]), ['Fetch.failRequest', 'Fetch.fulfillRequest']);
  await lease.release(); await w.manager.disableMock(1);
});

test('resource policy only blocks Image Media Font and reset preserves mock subscription', async () => {
  const w = await world();
  await w.manager.enableMock(1);
  const lease = await w.manager.acquireFetch(1, { owner, resources: ['Image', 'Media', 'Font'] });
  for (const type of ['Image', 'Media', 'Font', 'Document', 'Script', 'XHR', 'Fetch', 'Stylesheet']) await w.pause(type, 'https://a.test/', type);
  assert.deepEqual(w.terminal().map(c => c.args[1]), [ ...Array(3).fill('Fetch.failRequest'), ...Array(5).fill('Fetch.continueRequest') ]);
  await lease.release();
  assert.equal(w.commands().filter(c => c.args[1] === 'Fetch.disable').length, 0);
  await w.manager.disableMock(1);
  assert.equal(w.commands().filter(c => c.args[1] === 'Fetch.enable').length, 1);
  assert.equal(w.commands().filter(c => c.args[1] === 'Fetch.disable').length, 1);
});

test('duplicate pause and failed terminal never issue a second continuation', async () => {
  const w = await world((_tab, method) => { if (method === 'Fetch.continueRequest') throw Error('terminal failed'); return {}; });
  await w.manager.enableMock(1);
  await assert.rejects(w.pause('same', 'https://a.test/'));
  await w.pause('same', 'https://a.test/');
  assert.equal(w.terminal().length, 1);
});

test('consumer membership serializes concurrent starts and cannot release another consumer', async () => {
  const w = await world();
  const [a,b] = await Promise.all([w.manager.acquireFetch(1,{owner,resources:['Image']}),w.manager.acquireFetch(1,{owner:{},resources:['Font']})]);
  await a.release(); await a.release();
  assert.equal(w.commands().filter(c=>c.args[1]==='Fetch.enable').length,1);
  assert.equal(w.commands().filter(c=>c.args[1]==='Fetch.disable').length,0);
  await w.pause('font','https://a.test/','Font'); assert.equal(w.terminal().at(-1).args[1],'Fetch.failRequest');
  await b.release(); assert.equal(w.commands().filter(c=>c.args[1]==='Fetch.disable').length,1);
});

test('late enable after detach is rejected and cannot disable a reattached generation', async () => {
  let release, hold = false;
  const w = await world((_tab, method) => method === 'Fetch.enable' && hold ? new Promise(r=>{release=r;}) : {});
  hold = true;
  const pending = w.manager.acquireFetch(1,{owner,resources:['Image']});
  while (!release) await new Promise(r=>setImmediate(r));
  await w.manager.detach(1); hold=false; await w.manager.ensureAttached(1);
  release({}); await assert.rejects(pending);
  const next=await w.manager.acquireFetch(1,{owner,resources:['Font']});
  await w.pause('font','https://a.test/','Font'); assert.equal(w.terminal().at(-1).args[1],'Fetch.failRequest');
  await next.release();
});

test('issuing child session is retained; detach invalidates its lease', async () => {
  const w=await world(); w.manager.registerFrame(1,'CHILD',{type:'iframe'});
  const lease=await w.manager.acquireFetch(1,{owner,sessionId:'CHILD',origins:['https://a.test']});
  await w.pause('child','https://b.test/','Document','CHILD');
  assert.equal(w.terminal().at(-1).args[0].sessionId,'CHILD');
  w.manager.removeFrameBySession(1,'CHILD');
  assert.equal(lease.active(),false); await lease.release();
  assert.equal(w.commands().filter(c=>c.args[1]==='Fetch.disable').length,0);
});

test('unsupported resource/scheme and unknown child are rejected before Fetch.enable', async()=>{
  const w=await world();
  for(const options of [{resources:['Stylesheet']},{origins:['file:///tmp']},{origins:['https://u:p@a.test']},{resources:['Image'],sessionId:'missing'}])
    await assert.rejects(w.manager.acquireFetch(1,{owner,...options}));
  assert.equal(w.commands().filter(c=>c.args[1]==='Fetch.enable').length,0);
});

test('a pause emitted before enable acknowledgement already sees the installing guard', async()=>{
  let manager, paused;
  const w=await world((_tab,method)=>{if(method==='Fetch.enable') paused=manager.handleFetchPaused(1,null,{requestId:'early',resourceType:'Document',request:{url:'https://denied.test/'}});return {};});
  manager=w.manager;
  const lease=await manager.acquireFetch(1,{owner,origins:['https://allowed.test']});
  await paused;
  assert.equal(w.terminal().at(-1).args[1],'Fetch.failRequest');
  await lease.release();
});

test('document-deny observer fires only after a real terminal ACK, never on intent, and cannot alter the decision', async () => {
  const seen = [];
  let manager;
  // Observe command ordering: the observer must run after the failRequest call
  // has been issued and resolved, never before.
  const w = await world((_tab, method, _params) => {
    if (method === 'Fetch.failRequest' && manager) seen.push({ at: 'command', observerCount: seen.filter(x => x.at === 'observer').length });
    return {};
  });
  manager = w.manager;
  const lease = await manager.acquireFetch(1, {
    owner, origins: ['https://allowed.test'],
    onDocumentDenied: (meta) => seen.push({ at: 'observer', meta, observerCount: 0 }),
  });
  await manager.handleFetchPaused(1, null, { requestId: 'deny-1', resourceType: 'Document', request: { url: 'https://denied.test/', method: 'GET' } });

  const observers = seen.filter(x => x.at === 'observer');
  assert.equal(observers.length, 1, 'exactly one denial notification');
  assert.deepEqual(Object.keys(observers[0].meta).sort(), ['resourceType', 'session', 'tab'], 'opaque ids only, no URL/page data');
  assert.equal(observers[0].meta.tab, 1);
  assert.equal(observers[0].meta.session, null);
  assert.equal(observers[0].meta.resourceType, 'Document');
  assert.ok(!JSON.stringify(observers[0].meta).includes('denied.test'), 'no destination URL in the audit payload');
  // The command was recorded before the observer, proving ACK-then-observe order.
  const commandIndex = seen.findIndex(x => x.at === 'command');
  const observerIndex = seen.findIndex(x => x.at === 'observer');
  assert.ok(commandIndex >= 0 && commandIndex < observerIndex, 'observer runs after the terminal command, not on intent');

  // A throwing observer must not change the terminal decision or cause a retry.
  const before = w.terminal().length;
  await manager.handleFetchPaused(1, null, { requestId: 'deny-2', resourceType: 'Document', request: { url: 'https://denied2.test/', method: 'GET' } });
  assert.equal(w.terminal().length, before + 1);
  assert.equal(w.terminal().at(-1).args[1], 'Fetch.failRequest');

  // Absent observer: normal behaviour is unchanged and no extra terminal appears.
  const plain = await world();
  const plainLease = await plain.manager.acquireFetch(1, { owner, origins: ['https://allowed.test'] });
  await plain.pause('nodeny', 'https://denied.test/');
  assert.equal(plain.terminal().length, 1);
  assert.equal(plain.terminal()[0].args[1], 'Fetch.failRequest');
  await plainLease.release();
  await lease.release();
});

test('a throwing document-deny observer cannot change the decision or retry the terminal', async () => {
  const w = await world();
  const lease = await w.manager.acquireFetch(1, {
    owner, origins: ['https://allowed.test'],
    onDocumentDenied: () => { throw new Error('observer exploded'); },
  });
  await assert.doesNotReject(() => w.manager.handleFetchPaused(1, null, {
    requestId: 'boom', resourceType: 'Document', request: { url: 'https://denied.test/', method: 'GET' },
  }));
  assert.equal(w.terminal().length, 1, 'no second terminal after an observer failure');
  assert.equal(w.terminal()[0].args[1], 'Fetch.failRequest');
  await lease.release();
});

test('strict HAR missing request fails closed while guard allows it; releasing mock retains guard', async()=>{
  const w=await world(); await w.manager.enableMock(1); w.manager.replayStrict.add(1);
  const lease=await w.manager.acquireFetch(1,{owner,origins:['https://allowed.test']});
  await w.pause('miss','https://allowed.test/missing');
  assert.equal(w.terminal().at(-1).args[1],'Fetch.failRequest');
  await w.manager.disableMock(1); w.manager.replayStrict.delete(1);
  await w.pause('stilldenied','https://denied.test/');
  assert.equal(w.terminal().at(-1).args[1],'Fetch.failRequest');
  await w.pause('control','https://allowed.test/');
  assert.equal(w.terminal().at(-1).args[1],'Fetch.continueRequest'); await lease.release();
});

test('known disabled state releases one late pause and dedup blocks a second terminal', async()=>{
  const w=await world();
  const lease=await w.manager.acquireFetch(1,{owner,resources:['Image']});
  await lease.release();
  assert.equal(w.commands().filter(c=>c.args[1]==='Fetch.disable').length,1);
  const before=w.terminal().length;
  await w.pause('late','https://a.test/x','Document');
  await w.pause('late','https://a.test/x','Document');
  const after=w.terminal();
  assert.equal(after.length,before+1,'late pause gets exactly one terminal');
  assert.equal(after.at(-1).args[1],'Fetch.continueRequest');
  assert.equal(w.commands().filter(c=>c.args[1]==='Fetch.enable').length,1,'never re-enables Fetch');
});

test('unknown tab, unknown child and detached generation issue zero terminal commands', async()=>{
  const w=await world();
  const before=w.terminal().length;
  await assert.rejects(w.pause('orphan','https://a.test/'),{code:'E_UNSUPPORTED'});
  w.manager.registerFrame(1,'CHILD',{type:'iframe'});
  await assert.rejects(w.manager.handleFetchPaused(1,'CHILD',{requestId:'nochild',request:{url:'https://a.test/',method:'GET'},resourceType:'Document'}),{code:'E_UNSUPPORTED'});
  const lease=await w.manager.acquireFetch(1,{owner,resources:['Image']});
  await w.manager.detach(1);
  await assert.rejects(w.pause('detached','https://a.test/'),{code:'E_UNSUPPORTED'});
  assert.equal(w.terminal().length,before,'orphan and detached pauses never reach the network path');
  assert.equal(lease.active(),false);
});
