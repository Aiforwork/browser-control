// Lifecycle transport fixture; DOM semantics are evaluated in test/live/native-select.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerSelectOption } from '../../lib/tools/forms.js';
import * as dom from '../../lib/dom.js';
import { E, ToolError } from '../../lib/errors.js';

function world({ child = false, capability = true, change = null } = {}) {
  const state = { frameId: child ? 'CHILD' : 'MAIN', loaderId: 'L1', attachEpoch: 1, epoch: 1, known: true };
  const actions = [];
  const manager = {
    mainFrameId: () => state.frameId,
    frameIdFor: () => state.frameId,
    docIdentity: () => capability ? { ...state } : null,
    send: async (_id, method) => {
      if (method === 'DOM.resolveNode') { change?.('resolve', state); return { object: { objectId: 'node' } }; }
      if (method === 'Runtime.callFunctionOn') {
        actions.push(method); change?.('return', state);
        return { result: { value: { ok: true, value: 'b', label: 'B' } } };
      }
      return {};
    },
  };
  const TOOLS = new Map();
  registerSelectOption({ TOOLS, o: async () => 1, Y() {}, te: (c, m, o) => new ToolError(c, m, o), E,
    H: async () => ({ entry: { backendNodeId: 2, ref: child ? 'f1e2' : 'e2', frame: child ? 'f1' : null }, sessionId: child ? 'S1' : null }), dom, M: manager });
  return { run: args => TOOLS.get('select_option')(args ?? { value: 'b' }), actions, state, manager };
}

for (const child of [false, true]) {
  test(`native select preserves matching ${child ? 'child' : 'main'} identity and output shape`, async () => {
    const w = world({ child });
    const r = await w.run();
    assert.deepEqual(r.data, { tabId: 1, ref: child ? 'f1e2' : 'e2', frame: child ? 'f1' : null, value: 'b', label: 'B' });
    assert.equal(w.actions.length, 1);
  });
  for (const stage of ['resolve', 'return']) {
    for (const [field, value] of [['frameId', 'OTHER'], ['loaderId', 'L2'], ['attachEpoch', 2], ['epoch', 2], ['known', false]]) {
      test(`native select denies ${child ? 'child' : 'main'} ${field} change at ${stage}`, async () => {
        const w = world({ child, change: (at, s) => { if (at === stage) s[field] = value; } });
        await assert.rejects(w.run(), { code: E.STALE_REF });
        assert.equal(w.actions.length, stage === 'resolve' ? 0 : 1);
      });
    }
  }
}
test('native select rejects unknown capable identity before dispatch', async () => {
  const w = world(); w.state.known = false;
  await assert.rejects(w.run(), { code: E.STALE_REF });
  assert.equal(w.actions.length, 0);
});
test('native select preserves explicit legacy manager', async () => {
  const w = world({ capability: false });
  assert.equal((await w.run()).data.value, 'b');
});
test('native select preserves manager without identity capability', async () => {
  const w = world(); delete w.manager.docIdentity;
  assert.equal((await w.run()).data.value, 'b');
});
test('native select keeps missing-input error before dispatch', async () => {
  const w = world(); await assert.rejects(w.run({}), { code: E.BAD_ARGS });
  assert.equal(w.actions.length, 0);
});
