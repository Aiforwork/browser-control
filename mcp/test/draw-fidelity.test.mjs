// Fidelity v2 unit & closed-loop refinement tests (CIELAB, tightCrop, contain, visual-diff, ui-adapters).

import test from "node:test";
import assert from "node:assert/strict";
import { PNG } from "pngjs";
import { cropRgbaToSubject, deltaE76, imageToDrawPlan, rgbToLab } from "../src/draw/image-to-plan.mjs";
import { buildRefinementGroups, compareCanvasToReference, computeContainRect, simulatePlanRgba } from "../src/draw/visual-diff.mjs";
import { applyKlekiToolStyle, buildKlekiUiCommands } from "../src/draw/ui-adapters.mjs";
import { createDrawController } from "../src/draw/draw-controller.mjs";
import { withDrawTarget } from "./draw-target-fixture.mjs";

function makeCelArtFixture(w = 140, h = 100) {
  const rgba = new Uint8Array(w * h * 4);
  const setPx = (x, y, r, g, b) => {
    const i = (y * w + x) * 4;
    rgba[i] = r;
    rgba[i + 1] = g;
    rgba[i + 2] = b;
    rgba[i + 3] = 255;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) setPx(x, y, 255, 255, 255);
  }
  // Centered character head/hair silhouette leaving wide white side borders for tightCrop test
  for (let y = 18; y <= 82; y++) {
    for (let x = 44; x <= 96; x++) {
      const dist = Math.hypot((x - 70) / 26, (y - 50) / 32);
      if (dist <= 1.0) {
        if (dist >= 0.88) setPx(x, y, 26, 16, 12); // crisp dark outline
        else if (y < 42) setPx(x, y, 36, 22, 16); // solid dark brown hair mass
        else if (y > 64) setPx(x, y, 130, 220, 190); // mint collar
        else setPx(x, y, 245, 212, 190); // peach face
      }
    }
  }
  return { width: w, height: h, rgba };
}

function encodeRgbaPngBase64(width, height, rgba) {
  const png = new PNG({ width, height });
  png.data = Buffer.from(rgba);
  return PNG.sync.write(png).toString("base64");
}

test("rgbToLab & deltaE76 distinguish chromatic hue shifts accurately", () => {
  const red = rgbToLab(220, 45, 45);
  const darkBrown = rgbToLab(42, 24, 18);
  const nearBrown = rgbToLab(46, 26, 20);
  assert.ok(deltaE76(red, darkBrown) > 35);
  assert.ok(deltaE76(darkBrown, nearBrown) < 5);
});

test("computeContainRect preserves aspectRatio across split-screen portrait and wide canvases", () => {
  const splitPortrait = { x: 4, y: 4, width: 679, height: 880 };
  const wideContain = computeContainRect(splitPortrait, 16 / 9, "contain", 0.03);
  assert.ok(wideContain.width > wideContain.height);
  assert.ok(Math.abs(wideContain.width / wideContain.height - 16 / 9) < 0.05);
  assert.ok(wideContain.y > splitPortrait.y + 100);

  const stretch = computeContainRect(splitPortrait, 16 / 9, "stretch");
  assert.deepEqual(stretch, { x: 4, y: 4, width: 679, height: 880 });
});

test("cropRgbaToSubject trims excessive whitespace while preserving solid dark fill inside cel_lineart", () => {
  const raw = makeCelArtFixture(160, 100);
  const cropped = cropRgbaToSubject(raw.rgba, raw.width, raw.height, { r: 255, g: 255, b: 255, borderUniformity: 1 });
  assert.equal(cropped.cropped, true);
  assert.ok(cropped.width < 95 && cropped.height < 90);

  const plan = imageToDrawPlan(raw, { mode: "cel_lineart", maxColors: 8, tightCrop: true });
  const baseGroups = plan.groups.filter((g) => g.phase === "base_fill");
  const lineGroups = plan.groups.filter((g) => g.phase === "lineart");
  assert.ok(baseGroups.length >= 2, "must separate dark hair mass + skin/collar fills");
  assert.ok(lineGroups.length >= 1, "must retain dark outline group");

  const sim = simulatePlanRgba(plan, plan.analyzedSize.width, plan.analyzedSize.height);
  const cmp = compareCanvasToReference(plan.sourceData, sim);
  assert.ok(cmp.metrics.labMatchPct >= 90, `expected labMatchPct >= 90, got ${cmp.metrics.labMatchPct}`);
  assert.ok(cmp.metrics.fgCoveragePct >= 92, `expected fgCoveragePct >= 92, got ${cmp.metrics.fgCoveragePct}`);
  assert.ok(cmp.metrics.compositeScorePct >= 88, `expected compositeScorePct >= 88, got ${cmp.metrics.compositeScorePct}`);
});

test("draw_plan_refine compares live PNG screenshot against source image and appends targeted repair strokes", async () => {
  const raw = makeCelArtFixture(120, 100);
  const b64 = encodeRgbaPngBase64(raw.width, raw.height, raw.rgba);

  // Create a partially blank canvas screenshot (simulating missed lower half / missing color)
  const partial = new Uint8Array(raw.width * raw.height * 4).fill(255);
  const partialB64 = encodeRgbaPngBase64(raw.width, raw.height, partial);

  const calls = [];
  const dc = createDrawController({
    bridge: withDrawTarget({
      callTool: async (name, args) => {
        calls.push({ name, args });
        if (name === "canvas_inspect") {
          return { data: { primary: { drawBounds: { x: 10, y: 10, width: 600, height: 500 } }, recommendedPointerMode: "pen" } };
        }
        if (name === "screenshot") {
          return { data: { base64: partialB64 } };
        }
        return { data: { stopped: false, strokesCompleted: args.strokes?.length ?? 0 } };
      },
    }),
  });

  const planRes = JSON.parse((await dc.handlePageAction("draw_plan_image", { imageBase64: b64, mode: "cel_lineart", tightCrop: false })).content[0].text);
  assert.equal(planRes.ok, true);

  const refRes = JSON.parse((await dc.handlePageAction("draw_plan_refine", { drawPlanId: planRes.drawPlanId })).content[0].text);
  assert.equal(refRes.ok, true);
  assert.equal(refRes.round, 1);
  assert.ok(refRes.addedGroups >= 1);
  assert.ok(refRes.addedStrokes > 0);
  assert.ok(typeof refRes.metrics.compositeScorePct === "number");
  assert.ok(calls.some((c) => c.name === "screenshot" && c.args.clip?.width > 100));

  const nextStep = JSON.parse((await dc.executeStep({ drawPlanId: planRes.drawPlanId, groupId: `g${planRes.totalGroups}` })).content[0].text);
  assert.equal(nextStep.ok, true);
  assert.equal(nextStep.phase, "refinement");

  // Catastrophic occluded screenshot regression (>18 pts below prior score) must abort refinement cleanly
  const blackBuf = new Uint8Array(raw.width * raw.height * 4);
  for (let i = 3; i < blackBuf.length; i += 4) blackBuf[i] = 255;
  const blackB64 = encodeRgbaPngBase64(raw.width, raw.height, blackBuf);
  // Seed a healthy baseline >= 60 via direct original match first
  await dc.handlePageAction("draw_plan_refine", { drawPlanId: planRes.drawPlanId, screenshotBase64: b64 });
  const occludedRef = JSON.parse((await dc.handlePageAction("draw_plan_refine", { drawPlanId: planRes.drawPlanId, screenshotBase64: blackB64 })).content[0].text);
  assert.equal(occludedRef.regressionAborted, true);
  assert.equal(occludedRef.addedStrokes, 0);

  // patchExisting mode seeds 0 base groups so refinement attaches directly to an already-drawn canvas
  const patchPlanRes = JSON.parse((await dc.handlePageAction("draw_plan_image", { imageBase64: b64, mode: "cel_lineart", tightCrop: false, patchExisting: true })).content[0].text);
  assert.equal(patchPlanRes.totalGroups, 0);
  assert.equal(patchPlanRes.totalStrokes, 0);
  const attachRef = JSON.parse((await dc.handlePageAction("draw_plan_refine", { drawPlanId: patchPlanRes.drawPlanId, screenshotBase64: partialB64 })).content[0].text);
  assert.equal(attachRef.ok, true);
  assert.ok(attachRef.addedStrokes > 0);
});

test("buildKlekiUiCommands & applyKlekiToolStyle close `#` dialog cleanly and drag slider", async () => {
  const cmds = buildKlekiUiCommands({ color: "1e1612", brushSizePx: 14, opacity: 0.75, toolHint: "blend" });
  assert.equal(cmds.desiredHex, "#1e1612");
  assert.ok(cmds.desiredSizeRatio > 0.22 && cmds.desiredSizeRatio < 0.35);
  assert.match(cmds.selectBrushTabExpr, /Hòa trộn/);

  const dispatched = [];
  await applyKlekiToolStyle(
    async (name, args) => {
      dispatched.push({ name, args });
      if (name === "evaluate" && args.expression.includes("color-picker-preview-button")) return { data: { value: { x: 1144, y: 435 } } };
      if (name === "evaluate" && args.expression.includes("closePt")) {
        return { data: { value: { closePt: { x: 650, y: 310 } } } };
      }
      if (name === "evaluate" && args.expression.includes("findBoxByLabel")) {
        return { data: { value: { size: { x: 1084, y: 506, w: 225, h: 30 }, opacity: { x: 1084, y: 546, w: 225, h: 30 } } } };
      }
      return { data: { value: null } };
    },
    { tabId: 9 },
    { color: "#1e1612", brushSizePx: 14, opacity: 0.8, toolHint: "brush", delay: async () => {} },
  );

  assert.ok(dispatched.some((c) => c.name === "type" && c.args.text === "#1e1612" && c.args.submit === false));
  assert.ok(dispatched.some((c) => c.name === "click" && c.args.x === 650 && c.args.y === 310));
  assert.ok(dispatched.filter((c) => c.name === "stroke_path" && c.args.style === "raw" && c.args.pace === "balanced").length >= 2);

  // 1px fineliner nib (`brushSizePx: 1`) must yield desiredSizeRatio === 0 and drag cleanly to rect.x
  const onePxCmds = buildKlekiUiCommands({ color: "1a100c", brushSizePx: 1, opacity: 1, toolHint: "brush" });
  assert.equal(onePxCmds.desiredSizeRatio, 0);
  const onePxDispatched = [];
  await applyKlekiToolStyle(
    async (name, args) => {
      onePxDispatched.push({ name, args });
      if (name === "evaluate" && args.expression.includes("findBoxByLabel")) {
        return { data: { value: { size: { x: 1084, y: 506, w: 225, h: 30 }, opacity: { x: 1084, y: 546, w: 225, h: 30 } } } };
      }
      return { data: { value: null } };
    },
    { tabId: 9 },
    { color: "#1a100c", brushSizePx: 1, opacity: 1, toolHint: "brush", delay: async () => {} },
  );
  const sizeDrag = onePxDispatched.find((c) => c.name === "stroke_path" && c.args.style === "raw");
  assert.ok(sizeDrag && sizeDrag.args.points[1][0] === 1084);
});

test("cel_lineart places final 1px lineart after fills and DrawController dispatches bucket & canvas-space brushes", async () => {
  const raw = makeCelArtFixture(160, 100);
  const plan = imageToDrawPlan(raw, { mode: "cel_lineart", maxColors: 8, tightCrop: true });
  const lastFillIdx = plan.groups.map((g, idx) => (g.phase === "base_fill" ? idx : -1)).reduce((a, b) => Math.max(a, b), -1);
  const lastLineIdx = plan.groups.map((g, idx) => (g.phase === "lineart" ? idx : -1)).reduce((a, b) => Math.max(a, b), -1);
  assert.ok(lastLineIdx > lastFillIdx, "final lineart must be drawn after base_fill & residual closure");
  const finalLine = plan.groups[lastLineIdx];
  assert.equal(finalLine.brushSpace, "canvas");
  assert.ok(finalLine.brushSizePx >= 1.0 && finalLine.brushSizePx <= 1.4);

  const bucketCalls = [];
  const brushSetup = buildKlekiUiCommands({ color: "#1a100c", brushSizePx: 1, opacity: 1 });
  const dc = createDrawController({
    bridge: withDrawTarget({
      callTool: async (name, args) => {
        bucketCalls.push({ name, args });
        if (name === "evaluate" && args.expression === "location.href") return { data: { value: "https://kleki.com/?lang=vi" } };
        if (name === "evaluate" && args.expression === brushSetup.openHexButtonExpr) return { data: { value: { x: 10, y: 10, domOpened: true } } };
        if (name === "evaluate" && args.expression === brushSetup.hexInputAndCloseExpr) return { data: { value: { appliedDom: true } } };
        if (name === "evaluate" && args.expression === brushSetup.sliderDragPlanExpr) return { data: { value: {
          size: { x: 10, y: 20, w: 180, h: 20 }, opacity: { x: 10, y: 50, w: 180, h: 20 },
        } } };
        if (name === "evaluate" && [brushSetup.selectMainBrushToolExpr, brushSetup.selectBrushTabExpr].includes(args.expression)) return { data: { value: { selected: "Pen" } } };
        if (name === "evaluate" && args.expression.includes("Thùng sơn")) return { data: { value: { selected: "Thùng sơn" } } };
        if (name === "canvas_inspect") return { data: { primary: { drawBounds: { x: 0, y: 0, width: 1000, height: 800 } }, recommendedPointerMode: "pen" } };
        return { data: { stopped: false, strokesCompleted: args.strokes?.length ?? 0 } };
      },
    }),
  });
  const scene = JSON.parse((await dc.handlePageAction("draw_plan_scene", {
    aspectRatio: 1.25,
    layers: [
      { phase: "base_fill", toolHint: "bucket", color: "#cce8e1", brushSizePx: 1, brushSpace: "canvas", items: [{ kind: "fill_region", polygon: [[0.2, 0.2], [0.8, 0.2], [0.8, 0.8], [0.2, 0.8]] }] },
      { phase: "lineart", color: "#1a100c", brushSizePx: 1.0, brushSpace: "canvas", items: [{ kind: "polyline", points: [[0.2, 0.2], [0.8, 0.8]] }] },
    ],
  })).content[0].text);
  const s1 = JSON.parse((await dc.executeStep({ drawPlanId: scene.drawPlanId })).content[0].text);
  assert.equal(s1.ok, true);
  assert.equal(s1.effectiveBrushSizePx, 1);
  const s2 = JSON.parse((await dc.executeStep({ drawPlanId: scene.drawPlanId })).content[0].text);
  assert.equal(s2.ok, true);
  assert.equal(s2.effectiveBrushSizePx, 1);

  // Verify bucket leak detection triggers Ctrl+Z undo and recovers via fallbackStrokes
  let shotCount = 0;
  const leakCalls = [];
  const leakDc = createDrawController({
    bridge: withDrawTarget({
      callTool: async (name, args) => {
        leakCalls.push({ name, args });
        if (name === "evaluate" && args.expression === "location.href") return { data: { value: "https://kleki.com/?lang=vi" } };
        if (name === "screenshot") {
          shotCount++;
          const rgb = shotCount === 1 ? [255, 255, 255] : [88, 65, 40];
          const buf = new Uint8Array(4 * 4 * 4);
          for (let i = 0; i < 16; i++) { buf[i * 4] = rgb[0]; buf[i * 4 + 1] = rgb[1]; buf[i * 4 + 2] = rgb[2]; buf[i * 4 + 3] = 255; }
          return { data: { base64: encodeRgbaPngBase64(4, 4, buf) } };
        }
        return { data: { stopped: false, strokesCompleted: args.strokes?.length ?? 0 } };
      },
    }),
  });
  const saved = leakDc.store.savePlan({
    mode: "cel_lineart",
    aspectRatio: 1,
    groups: [{
      groupId: "g0",
      phase: "base_fill",
      toolHint: "bucket",
      color: "#cce8e1",
      fillPoint: [0.5, 0.5],
      strokes: [{ points: [[0.5, 0.5]], style: "fill_sweep" }],
      fallbackBrushSizePx: 4,
      fallbackStrokes: [{ points: [[0.2, 0.5], [0.8, 0.5]], style: "fill_sweep" }],
    }],
  });
  const leakStep = JSON.parse((await leakDc.executeStep({
    drawPlanId: saved.drawPlanId,
    canvasRect: { x: 0, y: 0, width: 400, height: 400 },
  })).content[0].text);
  assert.equal(leakStep.ok, true);
  assert.ok(leakCalls.some((c) => c.name === "hotkey" && c.args.keys?.includes("z")));
  assert.ok(leakCalls.some((c) => c.name === "stroke_path" && c.args.strokes?.length === 1 && c.args.strokes[0].points.length === 2));
});
