import test from 'node:test';
import assert from 'node:assert/strict';
import { Bridge } from '../src/bridge.js';
import { createDrawController } from '../src/draw/draw-controller.mjs';

function fixture({ disappear = false, missingTab = false, wrongTab = false } = {}) {
  const bridge = new Bridge(), calls = [];
  bridge.mode = 'server'; bridge.log = () => {};
  const a = { id: 'draw-browser-a', label: 'Chrome', at: 20, ws: { readyState: 1 } };
  const b = { id: 'draw-browser-b', label: 'Chrome', at: 10, ws: { readyState: 1 } };
  bridge.extensions.set(a.ws, a); bridge.extensions.set(b.ws, b);
  bridge.forwardToOne = async (ws, { name, arguments: args }) => {
    const selected = ws === a.ws ? a : b;
    calls.push({ browser: selected.id, name, args });
    let data = { tabId: 7 };
    if (name === 'canvas_inspect') data.primary = { drawBounds: { x: 0, y: 0, width: 100, height: 100 } };
    if (name === 'evaluate') data.value = args.expression === 'location.href' ? 'https://jspaint.app/' :
      args.expression.includes('const titleNeedle') ? { selected: 'Brush' } : { applied: true };
    if (name === 'stroke_path') data = { ...data, stopped: false, strokesCompleted: args.strokes.length };
    if (calls.length === 1) {
      b.at = 30; // another browser connects after the initial read
      if (disappear) { bridge.extensions.delete(a.ws); a.ws.readyState = 3; }
      if (missingTab) delete data.tabId;
      if (wrongTab) data.tabId = 8;
    }
    return { ok: true, value: { text: 'fixture', data } };
  };
  const controller = createDrawController({ bridge });
  const plan = controller.store.savePlan({ aspectRatio: 1, analyzedSize: { width: 100, height: 100 },
    groups: [{ color: '#112233', brushSizePx: 2, strokes: [{ points: [[0.1, 0.1], [0.9, 0.9]] }] }] });
  return { calls, controller, args: { drawPlanId: plan.drawPlanId, canvasRect: { x: 0, y: 0, width: 100, height: 100 } } };
}

for (const explicitTab of [false, true]) {
  test(`draw binds the observed browser and ${explicitTab ? 'explicit' : 'implicit'} tab for all setup and stroke calls`, async () => {
    const f = fixture();
    const wire = await f.controller.executeStep({ ...f.args, ...(explicitTab ? { tabId: 7 } : {}) });
    const result = JSON.parse(wire.content[0].text);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(f.calls[0].browser, 'draw-browser-a');
    assert.ok(f.calls.slice(1).every(c => c.browser === 'draw-browser-a' && c.args.tabId === 7));
    assert.equal(f.calls.at(-1).name, 'stroke_path');
  });
}

test('a lost exact draw browser never falls back to a second browser with the same tab id', async () => {
  const f = fixture({ disappear: true });
  const result = JSON.parse((await f.controller.executeStep(f.args)).content[0].text);
  assert.equal(result.ok, false);
  assert.equal(f.calls.length, 1, 'no setup or stroke may reach the replacement browser');
});

test('missing observed draw tab identity refuses before style mutations', async () => {
  const f = fixture({ missingTab: true });
  const result = JSON.parse((await f.controller.executeStep(f.args)).content[0].text);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'E_DRAW_TARGET_UNVERIFIED');
  assert.equal(f.calls.length, 1);
});

test('a mismatched explicit draw tab is refused before style mutations', async () => {
  const f = fixture({ wrongTab: true });
  const result = JSON.parse((await f.controller.executeStep({ ...f.args, tabId: 7 })).content[0].text);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'E_DRAW_TARGET_UNVERIFIED');
  assert.equal(f.calls.length, 1);
});
