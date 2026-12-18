import test from 'node:test';
import assert from 'node:assert/strict';
import { createObservationController } from '../src/observation-controller.mjs';

function world() {
  const state = { allowed: true, calls: 0, text: 'A trusted capture '.repeat(240), loader: 'L1', hold: null, unknown: false, now: 1000 };
  // Real AX shape: observation.revision and identity.revision are both
  // cdp.navRevision (a "p:e:d:a" string), so the fixture must carry both.
  const revision = '1:0:0:1';
  const bridge = {
    connected: true,
    listBrowsers: async () => [{ id: 'browser1', label: 'Chrome' }],
    async callToolExact(name, args, browser, timeout) {
      assert.equal(name, 'snapshot'); assert.equal(browser, 'browser1');
      assert.equal(args.observation, true); assert.equal(args.force, true);
      assert.equal(args.frames, false); assert.ok(timeout <= 5000);
      state.calls++;
      if (state.hold) await state.hold;
      return { text: `Snapshot #${state.calls}\n${state.text}`, data: {
        browserId: browser, tabId: args.tabId, url: 'https://example.test/page', title: 'Example', truncated: false,
        observation: { revision, epoch: 1, identity: { mode: state.unknown ? 'unstable' : 'proven', revision,
          main: { frameId: 'MAIN', loaderId: state.loader, attachEpoch: 1 }, frames: {} } },
      } };
    },
  };
  const controller = createObservationController({ bridge, authorize: () => state.allowed, clock: () => state.now });
  return { state, bridge, controller, observe: () => controller.handle('observe', { tabId: 1, maxChars: 1024 }) };
}

test('production controller capture/store/read/cite/cache and owner-wide forget', async () => {
  const w = world();
  const first = await w.observe();
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(first.historical, true); assert.equal(first.untrusted, true);
  assert.deepEqual(first.liveActionRefs, []); assert.equal(first.cache.hit, false);
  assert.deepEqual(Object.keys(first.cache), ['hit']); assert.ok(first.nextCursor);
  const second = await w.observe();
  assert.equal(second.ok, true, JSON.stringify(second)); assert.equal(second.cache.hit, true);
  assert.notEqual(second.obsId, first.obsId);
  const calls = w.state.calls;
  assert.equal((await w.controller.handle('observe_read', { cursor: first.nextCursor, maxChars: 1024 })).ok, true);
  const cite = await w.controller.handle('observe_cite', { obsId: first.obsId, spans: [{ start: 0, end: 10 }] });
  assert.equal(cite.ok, true, JSON.stringify(cite)); assert.equal(cite.citations[0].quote, 'Snapshot #');
  assert.equal(w.state.calls, calls, 'historical reads and citations never call browser');
  const forgot = await w.controller.handle('observe_revoke');
  assert.equal(forgot.ok, true); assert.equal(forgot.revoked, 2);
  assert.equal((await w.controller.handle('observe_read', { obsId: first.obsId })).ok, false);
  assert.equal((await w.controller.handle('observe_read', { cursor: first.nextCursor })).ok, false);
  assert.equal((await w.controller.handle('observe_cite', { obsId: first.obsId, spans: [{ start: 0, end: 10 }] })).ok, false);
  assert.equal((await w.observe()).cache.hit, false, 'forget also clears extraction cache');
  w.controller.close();
});

test('original observation deadline fences the outermost client return', async () => {
  const w = world(); let done = false, crossed = false;
  const resultPromise = w.observe().finally(() => { done = true; });
  const watch = () => {
    if (done) return;
    if (w.controller.stats().observations > 0) { w.state.now = 16000; crossed = true; }
    else queueMicrotask(watch);
  };
  queueMicrotask(watch);
  const result = await resultPromise;
  assert.equal(crossed, true, 'deadline crosses after retention but before client settlement');
  assert.equal(result.ok, false); assert.equal(result.error.code, 'E_OBS_UNAVAILABLE');
  assert.equal(result.text, undefined); assert.equal(w.controller.stats().pending, 0);
  w.controller.close();
});

test('public cache hit describes the lookup event rather than retention at outer return', async () => {
  const w = world(); assert.equal((await w.observe()).ok, true);
  w.state.now = 60999;
  let done = false, crossed = false;
  const resultPromise = w.observe().finally(() => { done = true; });
  const watch = () => {
    if (done) return;
    if (w.controller.stats().hits > 0) { w.state.now = 61000; crossed = true; }
    else queueMicrotask(watch);
  };
  queueMicrotask(watch);
  const result = await resultPromise;
  assert.equal(crossed, true); assert.equal(result.ok, true);
  assert.equal(result.currentState, 'unknown'); assert.equal(result.historical, true);
  assert.deepEqual(result.cache, { hit: true });
  w.controller.close();
});

test('owner isolation, no caller supplied owner/proof and unknown identity denies', async () => {
  const a = world(), b = world();
  const ra = await a.observe(), rb = await b.observe();
  assert.equal(ra.ok, true); assert.equal(rb.ok, true);
  assert.equal((await b.controller.handle('observe_read', { obsId: ra.obsId })).ok, false);
  await a.controller.handle('observe_revoke');
  assert.equal((await b.controller.handle('observe_read', { obsId: rb.obsId })).ok, true);
  const before = b.state.calls;
  assert.equal((await b.controller.handle('observe', { tabId: 1, owner: 'other' })).error.code, 'E_OBS_BAD_ARGS');
  assert.equal(b.state.calls, before);
  b.state.unknown = true;
  assert.equal((await b.observe()).ok, false);
  a.controller.close(); b.controller.close();
});

test('forget and auth withdrawal fence pending captures and final return', async () => {
  for (const transition of ['forget', 'denial', 'close']) {
    const w = world(); let release;
    w.state.hold = new Promise(resolve => { release = resolve; });
    const pending = w.observe();
    while (!w.state.calls) await new Promise(resolve => setImmediate(resolve));
    if (transition === 'forget') await w.controller.handle('observe_revoke');
    if (transition === 'denial') w.state.allowed = false;
    if (transition === 'close') w.controller.close();
    release();
    const result = await pending;
    assert.equal(result.ok, false); assert.equal(result.error.code, 'E_OBS_UNAVAILABLE');
    assert.equal(result.text, undefined);
    w.controller.close();
  }
});

// P3 reviewer probe: the capture binding validated mode/proven/main/epoch but
// did NOT require a non-empty observation.revision equal to identity.revision.
// The production AX producer publishes BOTH from the same cdp.navRevision value
// (lib/ax.js `identity.revision: revEnd`, lib/tools/inspect.js `revision`), so a
// fixture carrying only one of them was not the real wire shape.
const REVISION = '1:0:0:1';

function revisionWorld(options = {}) {
  const state = { calls: 0, now: 1000 };
  // Object.hasOwn keys let a probe omit the property entirely rather than
  // defaulting `undefined` back to the valid revision (a default parameter
  // would silently swallow the "missing" case).
  const observationRevision = Object.hasOwn(options, 'observationRevision') ? options.observationRevision : REVISION;
  const identityRevision = Object.hasOwn(options, 'identityRevision') ? options.identityRevision : REVISION;
  const bridge = {
    connected: true,
    listBrowsers: async () => [{ id: 'browser1', label: 'Chrome' }],
    async callToolExact(name, args, browser) {
      assert.equal(name, 'snapshot'); assert.equal(browser, 'browser1');
      state.calls++;
      return { text: 'Snapshot #1\ntrusted page text', data: {
        browserId: browser, tabId: args.tabId, url: 'https://example.test/page', title: 'Example', truncated: false,
        observation: {
          revision: observationRevision,
          epoch: 1,
          identity: { mode: 'proven', revision: identityRevision,
            main: { frameId: 'MAIN', loaderId: 'L1', attachEpoch: 1, session: 'root' }, frames: {} },
        },
      } };
    },
  };
  const controller = createObservationController({ bridge, authorize: () => true, clock: () => state.now });
  return { state, controller, observe: () => controller.handle('observe', { tabId: 1, maxChars: 1024 }) };
}

test('capture binds observation.revision to identity.revision (real AX shape retains)', async () => {
  const w = revisionWorld();
  const r = await w.observe();
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.match(r.text, /trusted page text/);
  w.controller.close();
});

test('missing or mismatched revision is a negative: no retained text', async () => {
  for (const [label, options] of [
    ['observation.revision missing', { observationRevision: undefined }],
    ['observation.revision empty', { observationRevision: '' }],
    ['identity.revision missing', { identityRevision: undefined }],
    ['identity.revision empty', { identityRevision: '' }],
    ['revisions differ', { observationRevision: '1:0:0:1', identityRevision: '2:0:0:1' }],
    ['identity.revision not a string', { identityRevision: 7 }],
  ]) {
    const w = revisionWorld(options);
    const r = await w.observe();
    assert.equal(r.ok, false, `${label}: must not retain text`);
    assert.equal(r.error.code, 'E_OBS_UNAVAILABLE', `${label}: must be unavailable`);
    assert.equal(r.text, undefined, `${label}: no text may be returned`);
    w.controller.close();
  }
});

test('different current capture cannot return previous retained text as fresh', async () => {
  const w = world();
  assert.equal((await w.observe()).ok, true);
  w.state.text = 'Updated content '.repeat(240);
  const changed = await w.observe();
  assert.equal(changed.ok, true, JSON.stringify(changed)); assert.equal(changed.cache.hit, false);
  assert.match(changed.text, /Updated content/); assert.doesNotMatch(changed.text, /trusted capture/);
  w.controller.close();
});

// The production composition constructs ONE crawl controller for the lifetime of
// the owner (observation-controller L51) and `clear()` only replaces the store,
// view and citation reader. A forget must therefore reset the owner generation
// of that shared crawl controller rather than permanently killing it; only
// `close()` is terminal.
test('owner-wide forget resets the shared crawl controller instead of killing it', async () => {
  const w = world();
  const before = await w.controller.handle('crawl_cancel', { crawlId: 'probe' });
  assert.deepEqual(before, { ok: true, cancelled: false }, 'crawl surface is live before forget');
  const forgot = await w.controller.handle('observe_revoke');
  assert.equal(forgot.ok, true);
  const after = await w.controller.handle('crawl_cancel', { crawlId: 'probe' });
  assert.deepEqual(after, { ok: true, cancelled: false }, 'forget is reuse, not permanent death');
  // Ordinary observation still works against the replaced store, and a second
  // forget keeps the same guarantees.
  assert.equal((await w.observe()).ok, true);
  assert.equal((await w.controller.handle('observe_revoke')).ok, true);
  assert.deepEqual(await w.controller.handle('crawl_cancel', { crawlId: 'probe' }), { ok: true, cancelled: false });
  w.controller.close();
});

test('close is the permanent terminal state for the crawl surface', async () => {
  const w = world();
  w.controller.close();
  assert.equal((await w.controller.handle('crawl_cancel', { crawlId: 'probe' })).ok, false);
  assert.equal((await w.controller.handle('observe', { tabId: 1, maxChars: 1024 })).ok, false);
  assert.equal(w.state.calls, 0, 'a closed controller never reaches the bridge');
});
