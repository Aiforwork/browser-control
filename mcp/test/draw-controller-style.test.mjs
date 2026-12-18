import test from "node:test";
import assert from "node:assert/strict";
import { Bridge } from "../src/bridge.js";
import { buildKlekiUiCommands } from "../src/draw/ui-adapters.mjs";
import { createDrawController } from "../src/draw/draw-controller.mjs";
import { withDrawTarget } from "./draw-target-fixture.mjs";

const rect = { x: 0, y: 0, width: 200, height: 200 };
const parse = (res) => JSON.parse(res.content[0].text);
const stroke = () => ({ points: [[0.1, 0.1], [0.8, 0.8]] });

function fixture({ groups, intercept, once = false } = {}) {
  const calls = [];
  const dispatch = async (name, args) => {
    calls.push({ name, args });
    const custom = await intercept?.(name, args, calls);
    if (custom !== undefined) return custom;
    if (name === "evaluate" && args.expression === "location.href") return { data: { value: "https://jspaint.app/" } };
    if (name === "evaluate") return { data: { value: args.expression.includes("const titleNeedle") ? { selected: "Brush" } : { applied: true } } };
    if (name === "stroke_path") return { data: { stopped: false, strokesCompleted: args.strokes?.length ?? 0, pointsDispatched: 2 } };
    return { data: { value: null } };
  };
  const bridge = { callTool: dispatch };
  if (once) {
    bridge.callTool = (name, args) => {
      if (name === "stroke_path") return dispatch(name, args);
      throw new Error("retrying bridge path must not be used for style setup");
    };
    bridge.callToolOnce = dispatch;
  }
  const controller = createDrawController({ bridge: withDrawTarget(bridge) });
  const summary = controller.store.savePlan({
    mode: "scene", aspectRatio: 1, analyzedSize: { width: 100, height: 100 },
    groups: groups ?? [{ color: "#112233", brushSizePx: 8, strokes: [stroke(), stroke()] }],
  }, { chunkSize: 1 });
  const execute = (args = {}) => controller.executeStep({ drawPlanId: summary.drawPlanId, tabId: 7, canvasRect: rect, fit: "stretch", ...args });
  return { calls, controller, summary, execute };
}

test("draw steps apply scaled color and brush settings before each canvas stroke", async () => {
  const f = fixture();
  for (let i = 0; i < 2; i++) {
    const start = f.calls.length;
    const result = parse(await f.execute());
    assert.equal(result.ok, true);
    assert.equal(result.effectiveBrushSizePx, 16);
    const calls = f.calls.slice(start);
    const color = calls.findIndex((c) => c.args.expression?.includes("const targetRgb"));
    const size = calls.findIndex((c) => c.args.expression?.includes("const targetSize = 16"));
    const drawing = calls.findIndex((c) => c.name === "stroke_path" && c.args.strokes);
    assert.ok(color >= 0 && size > color && drawing > size, "color and scaled size must precede drawing, even after a previous chunk");
  }
});

test("canvas-space brush sizing remains fixed and applyStyle:false leaves controls alone", async () => {
  const f = fixture({ groups: [{ color: "#112233", brushSizePx: 2, brushSpace: "canvas", strokes: [stroke()] }] });
  const result = parse(await f.execute({ applyStyle: false }));
  assert.equal(result.ok, true);
  assert.equal(result.effectiveBrushSizePx, 2);
  assert.deepEqual(f.calls.map((c) => c.name), ["canvas_inspect", "stroke_path"]);
});

test("brush selection is restored after a bucket group even when its settings match an earlier brush", async () => {
  const f = fixture({ groups: [
    { color: "#112233", brushSizePx: 2, strokes: [stroke()] },
    { toolHint: "bucket", color: "#445566", fillPoint: [0.5, 0.5], strokes: [stroke()] },
    { color: "#112233", brushSizePx: 2, strokes: [stroke()] },
  ] });
  assert.equal(parse(await f.execute()).ok, true);
  assert.equal(parse(await f.execute()).ok, true);
  const start = f.calls.length;
  assert.equal(parse(await f.execute()).ok, true);
  const after = f.calls.slice(start);
  assert.ok(after.some((c) => c.args.expression?.includes('const titleNeedle = "Brush"')));
  assert.ok(after.findIndex((c) => c.args.expression?.includes('const titleNeedle = "Brush"')) < after.findIndex((c) => c.name === "stroke_path"));
});

test("style bridge errors swallowed by the adapter stop further commands and preserve error details", async () => {
  let fail = true;
  const f = fixture({ intercept: (name, args) => {
    if (fail && name === "evaluate" && args.expression.includes("const targetRgb")) {
      const err = Object.assign(new Error("style command timed out"), { code: "E_CDP_TIMEOUT", effectState: "unknown" });
      throw err;
    }
  } });
  const result = parse(await f.execute());
  assert.equal(result.ok, false);
  assert.equal(result.code, "E_CDP_TIMEOUT");
  assert.equal(result.effectState, "unknown");
  assert.equal(result.stage, "style_setup");
  assert.equal(f.calls.at(-1).args.expression.includes("const targetRgb"), true);
  assert.equal(f.calls.some((c) => c.name === "stroke_path"), false);
  assert.equal(f.controller.store.getPlan(f.summary.drawPlanId).groups[0].completedChunks, 0);
  fail = false;
  const start = f.calls.length;
  assert.equal(parse(await f.execute()).ok, true);
  assert.ok(f.calls.slice(start).some((c) => c.args.expression?.includes("const targetRgb")), "failed setup must never populate a style cache");
});

test("a later not_sent style error cannot erase earlier successful setup mutations", async () => {
  const f = fixture({ intercept: (name, args) => {
    if (name === "evaluate" && args.expression.includes("const targetSize")) {
      throw Object.assign(new Error("tab moved before size command"), { code: "E_TAB_BACKGROUND", effectState: "not_sent" });
    }
  } });
  const result = parse(await f.execute());
  assert.equal(result.ok, false);
  assert.equal(result.code, "E_TAB_BACKGROUND");
  assert.equal(result.effectState, "partial_action");
  assert.equal(f.calls.some((c) => c.name === "stroke_path"), false);
});

test("structured style errors block the stroke without being cached as successful setup", async () => {
  const f = fixture({ intercept: (name, args) => {
    if (name === "evaluate" && args.expression.includes("const targetRgb")) {
      return { ok: false, error: { code: "E_ACTION_UNCERTAIN", message: "uncertain prior action", effectState: "unknown" } };
    }
  } });
  const result = parse(await f.execute());
  assert.equal(result.ok, false);
  assert.equal(result.code, "E_ACTION_UNCERTAIN");
  assert.equal(f.calls.some((c) => c.name === "stroke_path"), false);
});

test("MCP content errors retain the underlying code and uncertain effect state", async () => {
  const f = fixture({ intercept: (name, args) => {
    if (name === "evaluate" && args.expression.includes("const targetRgb")) {
      return { isError: true, content: [{ type: "text", text: JSON.stringify({ error: { code: "E_CDP_TIMEOUT", message: "style event is pending", effectState: "unknown" } }) }] };
    }
  } });
  const result = parse(await f.execute());
  assert.equal(result.ok, false);
  assert.equal(result.code, "E_CDP_TIMEOUT");
  assert.equal(result.effectState, "unknown");
  assert.equal(f.calls.some((c) => c.name === "stroke_path"), false);
});

test("unsupported style controls leave the plan pending instead of painting with the wrong settings", async () => {
  const f = fixture({ intercept: (name, args) => {
    if (name === "evaluate" && args.expression.includes("const targetRgb")) return { data: { value: { applied: null, mode: null } } };
  } });
  const result = parse(await f.execute());
  assert.equal(result.ok, false);
  assert.equal(result.code, "E_DRAW_STYLE_UNVERIFIED");
  assert.equal(f.calls.some((c) => c.name === "stroke_path"), false);
  assert.equal(f.controller.store.getPlan(f.summary.drawPlanId).groups[0].completedChunks, 0);
});

test("an explicitly missing tool selector prevents drawing after adapter fallback is exhausted", async () => {
  const f = fixture({ intercept: (name, args) => {
    if (name === "evaluate" && args.expression.includes("const titleNeedle")) return { data: { value: { selected: null } } };
  } });
  const result = parse(await f.execute());
  assert.equal(result.ok, false);
  assert.equal(result.code, "E_DRAW_STYLE_UNVERIFIED");
  assert.equal(f.calls.some((c) => c.name === "stroke_path"), false);
});

test("new style setup uses the single-attempt bridge path when available", async () => {
  const f = fixture({ once: true });
  // Style setup reaches the DOM even though the legacy method rejects setup calls.
  assert.equal(parse(await f.execute()).ok, true);
  assert.ok(f.calls.some((c) => c.args.expression?.includes("const targetRgb")));
});

function klekiFixture(missing = null) {
  const plan = buildKlekiUiCommands({ color: "#112233", brushSizePx: 16, opacity: 1, toolHint: "brush" });
  return fixture({ intercept: (name, args) => {
    if (name !== "evaluate") return undefined;
    const expression = args.expression;
    let value;
    if (expression === "location.href") value = "https://kleki.com/";
    else if ([plan.selectMainBrushToolExpr, plan.selectBrushTabExpr].includes(expression)) value = { selected: "Pen" };
    else if (expression === plan.openHexButtonExpr) value = missing === "hex" ? null : { x: 8, y: 10, domOpened: true };
    else if (expression === plan.hexInputAndCloseExpr) value = missing === "input" ? null : { appliedDom: missing !== "color_ack", closePt: null };
    else if (expression === plan.sliderDragPlanExpr) value = {
      size: missing === "size" ? null : { x: 10, y: 20, w: 180, h: 20 },
      opacity: missing === "opacity" ? null : { x: 10, y: 50, w: 180, h: 20 },
    };
    else value = null; // optional pressure/stabilizer probes
    return { data: { value } };
  } });
}

for (const missing of ["hex", "input", "color_ack", "size", "opacity"]) {
  test(`Kleki missing ${missing} evidence prevents canvas strokes and keeps the chunk pending`, async () => {
    const f = klekiFixture(missing);
    const result = parse(await f.execute());
    assert.equal(result.ok, false);
    assert.equal(result.code, "E_DRAW_STYLE_UNVERIFIED");
    assert.equal(f.calls.some(c => c.name === "stroke_path" && c.args.strokes), false);
    assert.equal(f.controller.store.getPlan(f.summary.drawPlanId).groups[0].completedChunks, 0);
  });
}

test("Kleki positive setup acknowledges color and both slider controls before the canvas stroke", async () => {
  const f = klekiFixture();
  const result = parse(await f.execute());
  assert.equal(result.ok, true);
  const sliders = f.calls.filter(c => c.name === "stroke_path" && c.args.points);
  assert.equal(sliders.length, 2);
  assert.ok(f.calls.at(-1).args.strokes);
});

test("actual Bridge errors retain their data code and partial action state", async () => {
  const f = fixture({ intercept: async (name, args) => {
    if (name === "evaluate" && args.expression.includes("const targetRgb")) {
      return Bridge.prototype._callToolOnce.call({
        mode: "server", extensions: new Map([["fixture", {}]]),
        forwardToExtension: async () => ({ ok: false, error: "tab no longer available",
          data: { code: "E_TAB_BACKGROUND", details: { effectState: "not_sent" } } }),
      }, name, args);
    }
  } });
  const result = parse(await f.execute());
  assert.equal(result.ok, false);
  assert.equal(result.code, "E_TAB_BACKGROUND");
  assert.equal(result.effectState, "partial_action");
  assert.equal(f.calls.some(c => c.name === "stroke_path"), false);
});
