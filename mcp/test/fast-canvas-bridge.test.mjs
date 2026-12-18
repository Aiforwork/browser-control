import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { decodeImagePixels } from "../src/draw/image-decode.mjs";
import { createDrawController } from "../src/draw/draw-controller.mjs";
import { withDrawTarget } from "./draw-target-fixture.mjs";
import { confirmKlekiImportModal } from "../src/draw/ui-adapters.mjs";
import {
  buildDirectCanvasInjectExpr,
  buildDropImageExpr,
  buildExcalidrawApiInjectExpr,
  buildPasteImageExpr,
  encodeRgbaToPngBase64,
  encodeRgbaToPngBuffer,
  executeFastDraw,
  prepareScaledPng,
  splitRgbaIntoLayers,
} from "../src/draw/fast-canvas-bridge.mjs";

function makeSampleRgba(w = 24, h = 18) {
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const border = x === 0 || y === 0 || x === w - 1 || y === h - 1;
      const darkLine = y === Math.floor(h / 2) && x >= 4 && x <= w - 5;
      rgba[i] = darkLine ? 18 : border ? 250 : 230;
      rgba[i + 1] = darkLine ? 16 : border ? 250 : 120;
      rgba[i + 2] = darkLine ? 22 : border ? 250 : 90;
      rgba[i + 3] = 255;
    }
  }
  return rgba;
}

test("encodeRgbaToPngBuffer creates a valid PNG that decodes back cleanly via image-decode.mjs", async () => {
  const rgba = makeSampleRgba(20, 16);
  const pngBuf = encodeRgbaToPngBuffer(rgba, 20, 16);
  assert.equal(pngBuf[0], 0x89);
  assert.equal(pngBuf.subarray(1, 4).toString("ascii"), "PNG");
  assert.equal(pngBuf.readUInt32BE(16), 20);
  assert.equal(pngBuf.readUInt32BE(20), 16);

  const decoded = await decodeImagePixels({ imageBase64: pngBuf.toString("base64") });
  assert.equal(decoded.width, 20);
  assert.equal(decoded.height, 16);
  assert.equal(decoded.rgba[0], 250);
  assert.equal(decoded.rgba[(8 * 20 + 8) * 4], 18);
});

test("splitRgbaIntoLayers separates base color from transparent lineart and prepareScaledPng scales layers", async () => {
  const rgba = makeSampleRgba(32, 24);
  const { baseColorRgba, lineartRgba } = splitRgbaIntoLayers(rgba, 32, 24);
  assert.equal(baseColorRgba.length, rgba.length);
  assert.equal(lineartRgba[3], 0); // light corner stays transparent in lineart layer
  assert.equal(lineartRgba[(12 * 32 + 10) * 4 + 3], 255); // dark center line preserved

  const b64 = encodeRgbaToPngBase64(rgba, 32, 24);
  const prepped = await prepareScaledPng({
    imageBase64: b64,
    targetRect: { x: 0, y: 0, width: 64, height: 48 },
    tightCrop: false,
    layerSplit: true,
  });
  assert.equal(prepped.width, 64);
  assert.equal(prepped.height, 48);
  assert.equal(prepped.layers.length, 2);
  assert.equal(prepped.layers[0].phase, "base_color");
  assert.equal(prepped.layers[1].phase, "lineart");
});

test("executeFastDraw enforces opt-in guard on canvas_inject and dispatches paste, drop, file_input, and app_api", async () => {
  const rgba = makeSampleRgba(16, 12);
  const b64 = encodeRgbaToPngBase64(rgba, 16, 12);

  await assert.rejects(
    () => executeFastDraw({
      bridge: { callTool: async () => ({ data: {} }) },
      imageBase64: b64,
      strategy: "canvas_inject",
      canvasRect: { x: 0, y: 0, width: 100, height: 80 },
    }),
    /allowJsInjection:true/,
  );

  // Paste + Kleki modal auto-confirm
  const calls = [];
  let createdTempFile = null;
  const mockBridge = {
    callTool: async (name, args) => {
      calls.push({ name, args });
      if (name === "evaluate" && args.expression === "location.href") {
        return { data: { value: "https://kleki.com/?lang=vi" } };
      }
      if (name === "evaluate" && args.expression.includes("ClipboardEvent")) {
        assert.ok(buildPasteImageExpr("AA==").includes("ClipboardEvent"));
        return { data: { value: { ok: true, method: "paste_event", prevented: true, bytes: 120 } } };
      }
      if (name === "evaluate" && args.expression.includes("làm")) {
        return { data: { value: { confirmed: true, selectedMode: "As layer", okText: "OK" } } };
      }
      if (name === "evaluate" && args.expression.includes("dragenter")) {
        return { data: { value: { ok: true, method: "drop_event", prevented: true } } };
      }
      if (name === "evaluate" && args.expression.includes("drawImage")) {
        return { data: { value: { ok: true, method: "canvas_inject" } } };
      }
      if (name === "cdp_raw" && args.method === "DOM.getDocument") {
        return { data: { root: { nodeId: 1 } } };
      }
      if (name === "cdp_raw" && args.method === "DOM.querySelector") {
        return { data: { nodeId: 42 } };
      }
      if (name === "cdp_raw" && args.method === "DOM.setFileInputFiles") {
        createdTempFile = args.params.files[0];
        assert.equal(existsSync(createdTempFile), true);
        return { data: { ok: true } };
      }
      return { data: { value: null } };
    },
  };

  const pasteRes = await executeFastDraw({
    bridge: mockBridge,
    imageBase64: b64,
    strategy: "paste",
    canvasRect: { x: 10, y: 10, width: 320, height: 240 },
    layerSplit: true,
  });
  assert.equal(pasteRes.ok, true);
  assert.equal(pasteRes.layerCount, 2);
  assert.equal(pasteRes.layers[0].klekiModal.confirmed, true);

  const dropRes = await executeFastDraw({
    bridge: mockBridge,
    imageBase64: b64,
    strategy: "drop",
    canvasRect: { x: 10, y: 10, width: 320, height: 240 },
  });
  assert.equal(dropRes.ok, true);
  assert.equal(dropRes.layers[0].method, "drop_event");

  const fileRes = await executeFastDraw({
    bridge: mockBridge,
    imageBase64: b64,
    strategy: "file_input",
    canvasRect: { x: 10, y: 10, width: 320, height: 240 },
  });
  assert.equal(fileRes.ok, true);
  assert.equal(fileRes.layers[0].nodeId, 42);
  assert.equal(existsSync(createdTempFile), false); // temp directory cleaned up in finally

  const injectRes = await executeFastDraw({
    bridge: mockBridge,
    imageBase64: b64,
    strategy: "canvas_inject",
    allowJsInjection: true,
    canvasRect: { x: 10, y: 10, width: 320, height: 240 },
  });
  assert.equal(injectRes.ok, true);
  assert.match(injectRes.layers[0].warning, /Undo\/Layer/);

  assert.ok(buildDropImageExpr("AA==").includes("dragover"));
  assert.ok(buildExcalidrawApiInjectExpr("AA==").includes("addFiles"));
  assert.ok(buildDirectCanvasInjectExpr("AA==").includes("drawImage"));

  const modalConfirm = await confirmKlekiImportModal(mockBridge.callTool, { tabId: 1 });
  assert.equal(modalConfirm.confirmed, true);

  // Excalidraw paste keeps central 65% safe box & moves mouse pointer to center before Ctrl+V
  const exCalls = [];
  const exBridge = {
    callTool: async (name, args) => {
      exCalls.push({ name, args });
      if (name === "evaluate" && args.expression === "location.href") {
        return { data: { value: "https://excalidraw.com/" } };
      }
      if (name === "evaluate" && args.expression.includes("ClipboardEvent")) {
        return { data: { value: { ok: true, method: "paste_event", prevented: false, bytes: 100 } } };
      }
      return { data: { ok: true, value: true } };
    },
  };
  const exRes = await executeFastDraw({
    bridge: exBridge,
    imageBase64: b64,
    strategy: "paste",
    canvasRect: { x: 0, y: 0, width: 1000, height: 600 },
  });
  assert.equal(exRes.app, "excalidraw");
  assert.ok(exRes.size.width <= 650 && exRes.size.height <= 372);
  assert.ok(exCalls.some((c) => c.name === "cdp_raw" && c.args.method === "Input.dispatchMouseEvent" && c.args.params?.x === 500 && c.args.params?.y === 300));
});

test("createDrawController detects canvasRect zoom/scroll drift and re-anchors subsequent steps", async () => {
  let inspectCount = 0;
  const strokeTargets = [];
  const dc = createDrawController({
    bridge: withDrawTarget({
      callTool: async (name, args) => {
        if (name === "canvas_inspect") {
          inspectCount++;
          // Simulate user zooming/resizing window on second inspect
          const rect = inspectCount === 1
            ? { x: 10, y: 20, width: 500, height: 400 }
            : { x: 10, y: 20, width: 700, height: 560 };
          return { data: { primary: { drawBounds: rect }, recommendedPointerMode: "pen" } };
        }
        if (name === "stroke_path") {
          strokeTargets.push(args.canvasRect);
          return { data: { stopped: false, strokesCompleted: args.strokes.length, pointsDispatched: 10, measuredMs: 5 } };
        }
        return { data: {} };
      },
    }),
  });

  const scene = JSON.parse((await dc.handlePageAction("draw_plan_scene", {
    aspectRatio: 1.25,
    chunkSize: 1,
    layers: [
      {
        phase: "lineart",
        color: "#000000",
        items: [
          { kind: "polyline", points: [[0.1, 0.1], [0.9, 0.1]] },
          { kind: "polyline", points: [[0.1, 0.9], [0.9, 0.9]] },
        ],
      },
    ],
  })).content[0].text);
  assert.equal(scene.ok, true);

  // This geometry test assumes manually established style; style evidence has
  // its own controller suite and must not be faked by an empty evaluate reply.
  const step1 = JSON.parse((await dc.executeStep({ drawPlanId: scene.drawPlanId, applyStyle: false })).content[0].text);
  assert.equal(step1.zoomDriftDetected, false);
  assert.ok(step1.targetRect.width > 400 && step1.targetRect.width <= 500);

  const step2 = JSON.parse((await dc.executeStep({ drawPlanId: scene.drawPlanId, checkCanvasDrift: true, applyStyle: false })).content[0].text);
  assert.equal(step2.zoomDriftDetected, true);
  assert.equal(step2.reAnchoredCanvasRect.width, 700);
  assert.ok(strokeTargets[1].width > strokeTargets[0].width);
});

test("createDrawController supports selectable hybrid mode (base_color paste + Bezier lineart CDP strokes)", async () => {
  const rgba = makeSampleRgba(40, 30);
  const b64 = encodeRgbaToPngBase64(rgba, 40, 30);
  const bridgeCalls = [];
  const dc = createDrawController({
    bridge: {
      callTool: async (name, args) => {
        bridgeCalls.push({ name, args });
        if (name === "canvas_inspect") {
          return { data: { primary: { drawBounds: { x: 0, y: 0, width: 400, height: 300 } }, recommendedPointerMode: "pen" } };
        }
        if (name === "evaluate" && args.expression === "location.href") {
          return { data: { value: "https://kleki.com/?lang=vi" } };
        }
        if (name === "evaluate" && args.expression.includes("ClipboardEvent")) {
          return { data: { value: { ok: true, method: "paste_event", prevented: true } } };
        }
        if (name === "evaluate" && args.expression.includes("làm")) {
          return { data: { value: { confirmed: true, selectedMode: "As layer", okText: "OK" } } };
        }
        if (name === "stroke_path") {
          return { data: { stopped: false, strokesCompleted: args.strokes.length, pointsDispatched: 20, measuredMs: 5 } };
        }
        return { data: { value: null } };
      },
    },
  });

  const planRes = JSON.parse((await dc.handlePageAction("draw_plan_image", {
    imageBase64: b64,
    mode: "hybrid",
    tightCrop: false,
  })).content[0].text);
  assert.equal(planRes.ok, true);
  assert.equal(planRes.hybrid, true);
  assert.equal(planRes.mode, "hybrid");
  assert.equal(planRes.basePaste.ok, true);
  assert.equal(planRes.basePaste.layerCount, 1);
  assert.equal(planRes.groups.every((g) => g.phase === "lineart" || g.phase === "highlights"), true);
  assert.ok(bridgeCalls.some((c) => c.name === "evaluate" && c.args.expression.includes("base_color.png")));
});
