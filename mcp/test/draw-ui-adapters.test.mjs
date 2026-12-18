// Unit tests for Multi-Site Adaptive Canvas UI Adapters (Kleki, JS Paint, Excalidraw, Photopea, Generic).

import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {
  applyAdaptiveToolStyle,
  applyKlekiToolStyle,
  buildExcalidrawUiCommands,
  buildGenericCanvasUiCommands,
  buildJsPaintUiCommands,
  buildKlekiUiCommands,
  clickBucketAt,
  detectCanvasApp,
} from "../src/draw/ui-adapters.mjs";

function runDomExpr(expr, elements, extra = {}) {
  const events = [];
  const clicked = [];
  const nativeSetCalls = [];

  class FakeEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles);
    }
  }

  class FakeHTMLInputElement {
    constructor(spec) {
      const { value: initialValue, ...rest } = spec;
      Object.assign(this, rest);
      this._value = initialValue ?? "";
      this.tagName = "INPUT";
      this.style = spec.style ?? {};
      this.children = spec.children ?? [];
      this.labels = spec.labels ?? [];
      this.parentElement = spec.parentElement ?? null;
      this.attrs = spec.attrs ?? {};
    }
    get value() {
      return this._value;
    }
    set value(v) {
      nativeSetCalls.push({ el: this, value: String(v) });
      this._value = String(v);
    }
    getAttribute(k) {
      return this.attrs[k] ?? this[k] ?? null;
    }
    getBoundingClientRect() {
      return this.rect ?? { x: 10, y: 10, width: 120, height: 24 };
    }
    dispatchEvent(ev) {
      events.push({ el: this, type: ev.type, bubbles: ev.bubbles });
      return true;
    }
    click() {
      clicked.push(this);
    }
    closest(sel) {
      if (sel === "label" && this.parentElement?.tagName === "LABEL") return this.parentElement;
      return null;
    }
  }

  function makeEl(spec) {
    if (spec.tagName === "INPUT" || spec.type === "color" || spec.type === "range" || spec.type === "text") {
      return new FakeHTMLInputElement(spec);
    }
    return {
      ...spec,
      tagName: spec.tagName ?? "DIV",
      style: spec.style ?? {},
      children: (spec.children ?? []).map(makeEl),
      attrs: spec.attrs ?? {},
      getAttribute(k) {
        return this.attrs[k] ?? this[k] ?? null;
      },
      getBoundingClientRect() {
        return this.rect ?? { x: 10, y: 10, width: 24, height: 24 };
      },
      querySelectorAll(sel) {
        return queryAll(this.children, sel);
      },
      click() {
        clicked.push(this);
      },
      closest() {
        return null;
      },
    };
  }

  const allNodes = [];
  function collect(list) {
    for (const item of list) {
      allNodes.push(item);
      if (item.children?.length) collect(item.children);
    }
  }
  const roots = elements.map(makeEl);
  collect(roots);

  function matchesSimple(el, singleSel) {
    const s = singleSel.trim();
    if (!s) return false;
    if (s === 'input[type="color"]') return el.tagName === "INPUT" && el.type === "color";
    if (s === 'input[type="range"]') return el.tagName === "INPUT" && el.type === "range";
    if (s === 'input[type="text"]') return el.tagName === "INPUT" && el.type === "text";
    if (s === "input:not([type])") return el.tagName === "INPUT" && !el.type;
    if (s === ".color-picker__input") return String(el.className || "").includes("color-picker__input");
    if (s === ".color-picker-key") return String(el.className || "").includes("color-picker-key");
    if (s === ".choose-stroke-size") return String(el.className || "").includes("choose-stroke-size");
    if (s === ".palette .swatch" || s === ".swatch") return String(el.className || "").includes("swatch");
    if (s === ".tools .tool") return String(el.className || "").includes("tool");
    if (s === '[data-color]') return el.getAttribute("data-color") != null;
    if (s === '[style*="background"]' || s === 'button[style*="background"]') {
      return (s.startsWith("button") ? el.tagName === "BUTTON" : true) && Boolean(el.style?.backgroundColor || el.style?.background);
    }
    if (s === "[data-tool]") return el.getAttribute("data-tool") != null;
    if (s === "[data-size]") return el.getAttribute("data-size") != null;
    if (s === "[aria-label]") return el.getAttribute("aria-label") != null;
    if (s === "[title]") return el.getAttribute("title") != null;
    if (s === '[role="button"]') return el.getAttribute("role") === "button";
    if (s === "button") return el.tagName === "BUTTON";
    if (s === "div" || s === "span" || s === "li" || s === "canvas") return el.tagName === s.toUpperCase();
    const attrEq = s.match(/^\[([a-zA-Z0-9_-]+)="([^"]+)"\]$/);
    if (attrEq) return el.getAttribute(attrEq[1]) === attrEq[2];
    const attrContains = s.match(/\[([a-zA-Z0-9_-]+)\*="([^"]+)"(?:\s+i)?\]/);
    if (attrContains) {
      const val = String(el.getAttribute(attrContains[1]) || "");
      return val.toLowerCase().includes(attrContains[2].toLowerCase());
    }
    const clsAttr = s.match(/^\.([a-zA-Z0-9_-]+)\s+\.([a-zA-Z0-9_-]+)\[title\*="([^"]+)"\]$/);
    if (clsAttr) {
      const val = String(el.getAttribute("title") || "");
      return String(el.className || "").includes(clsAttr[2]) && val.toLowerCase().includes(clsAttr[3].toLowerCase());
    }
    const forMatch = s.match(/^label\[for="([^"]+)"\]$/);
    if (forMatch) return el.tagName === "LABEL" && el.getAttribute("for") === forMatch[1];
    return false;
  }

  function queryAll(pool, selector) {
    const parts = selector.split(",").map((p) => p.trim()).filter(Boolean);
    const out = [];
    for (const el of pool) {
      if (parts.some((p) => matchesSimple(el, p))) out.push(el);
    }
    return out;
  }

  const sandbox = {
    window: { HTMLInputElement: FakeHTMLInputElement },
    Event: FakeEvent,
    document: {
      querySelectorAll: (sel) => queryAll(allNodes, sel),
      querySelector: (sel) => queryAll(allNodes, sel)[0] ?? null,
    },
    getComputedStyle: (el) => ({
      display: el.hidden ? "none" : "block",
      visibility: "visible",
      opacity: "1",
      backgroundColor: el.computedBg ?? el.style?.backgroundColor ?? "",
    }),
    ...extra,
  };

  const rawResult = vm.runInNewContext(expr, sandbox);
  const result = rawResult === undefined ? undefined : JSON.parse(JSON.stringify(rawResult));
  return { result, events, clicked, nativeSetCalls, roots, allNodes };
}

test("detectCanvasApp recognizes kleki, jspaint, excalidraw, photopea, and generic", () => {
  assert.equal(detectCanvasApp("https://kleki.com/"), "kleki");
  assert.equal(detectCanvasApp("https://jspaint.app/"), "jspaint");
  assert.equal(detectCanvasApp("https://98.js.org/programs/jspaint/"), "jspaint");
  assert.equal(detectCanvasApp("https://excalidraw.com/"), "excalidraw");
  assert.equal(detectCanvasApp("https://app.excalidraw.com/#room=1"), "excalidraw");
  assert.equal(detectCanvasApp("https://www.photopea.com/"), "photopea");
  assert.equal(detectCanvasApp("https://example.com/whiteboard"), "generic");
  assert.equal(detectCanvasApp(""), "generic");
  assert.equal(detectCanvasApp(null), "generic");
});

test("buildGenericCanvasUiCommands emits React native setter expressions for color/size/opacity and swatch fallback", () => {
  const cmds = buildGenericCanvasUiCommands({
    color: "#2288ff",
    brushSizePx: 18,
    opacity: 0.75,
    toolHint: "brush",
  });
  assert.equal(cmds.app, "generic");
  assert.equal(cmds.desiredHex, "#2288ff");
  assert.match(cmds.setColorExpr, /HTMLInputElement\.prototype/);
  assert.match(cmds.setColorExpr, /new Event\('input'/);
  assert.match(cmds.setColorExpr, /new Event\('change'/);
  assert.match(cmds.setSizeExpr, /size\|width\|thickness\|radius/);
  assert.match(cmds.setOpacityExpr, /opacity\|alpha/);

  // 1. Visible <input type="color"> + <input type="range"> for size & opacity (with 0-100 scale)
  const domRunColor = runDomExpr(cmds.setColorExpr, [
    { type: "color", attrs: { "aria-label": "Stroke color" }, value: "#000000" },
  ]);
  assert.deepEqual(domRunColor.result, { mode: "color-input", applied: "#2288ff" });
  assert.equal(domRunColor.nativeSetCalls.length, 1);
  assert.equal(domRunColor.nativeSetCalls[0].value, "#2288ff");
  assert.deepEqual(domRunColor.events.map((e) => e.type), ["input", "change"]);

  const domRunSize = runDomExpr(cmds.setSizeExpr, [
    { tagName: "LABEL", attrs: { for: "brush-thickness" }, textContent: "Brush Thickness" },
    { type: "range", id: "brush-thickness", min: "1", max: "50", value: "5" },
    { type: "range", id: "layer-alpha", attrs: { "aria-label": "Layer Opacity" }, min: "0", max: "100", value: "100" },
  ]);
  assert.deepEqual(domRunSize.result, { applied: 18 });
  assert.equal(domRunSize.nativeSetCalls[0].value, "18");

  const domRunOpacity = runDomExpr(cmds.setOpacityExpr, [
    { type: "range", id: "brush-thickness", attrs: { "aria-label": "Brush Radius" }, min: "1", max: "50", value: "5" },
    { type: "range", id: "layer-alpha", attrs: { name: "opacity" }, min: "0", max: "100", value: "100" },
  ]);
  assert.deepEqual(domRunOpacity.result, { applied: 75 });
  assert.equal(domRunOpacity.nativeSetCalls[0].value, "75");

  // 2. Fallback to swatch RGB distance when no <input type="color"> exists
  const swatchRun = runDomExpr(cmds.setColorExpr, [
    { tagName: "BUTTON", attrs: { "data-color": "#ff0000", "aria-label": "Red" } },
    { tagName: "BUTTON", style: { backgroundColor: "rgb(30, 140, 250)" }, attrs: { "aria-label": "Sky" } },
    { tagName: "BUTTON", attrs: { "aria-label": "green" } },
  ]);
  assert.equal(swatchRun.result.mode, "swatch");
  assert.equal(swatchRun.clicked.length, 1);
  assert.equal(swatchRun.clicked[0].attrs["aria-label"], "Sky");
});

test("buildJsPaintUiCommands maps tools, picks closest palette swatch, and clicks stroke size", () => {
  const brush = buildJsPaintUiCommands({ color: "#00ff00", brushSizePx: 12, toolHint: "brush" });
  const pencil = buildJsPaintUiCommands({ toolHint: "pencil" });
  const bucket = buildJsPaintUiCommands({ toolHint: "bucket" });
  const eraser = buildJsPaintUiCommands({ toolHint: "eraser" });

  assert.equal(brush.desiredTitle, "Brush");
  assert.equal(pencil.desiredTitle, "Pencil");
  assert.equal(bucket.desiredTitle, "Fill With Color");
  assert.equal(eraser.desiredTitle, "Eraser");

  const toolRun = runDomExpr(bucket.selectToolExpr, [
    { tagName: "BUTTON", className: "tool", attrs: { title: "Brush" } },
    { tagName: "BUTTON", className: "tool", attrs: { title: "Fill With Color" } },
  ]);
  assert.equal(toolRun.result.selected, "Fill With Color");
  assert.equal(toolRun.clicked.length, 1);

  const colorRun = runDomExpr(brush.setColorExpr, [
    { tagName: "DIV", className: "palette swatch", style: { backgroundColor: "rgb(255, 0, 0)" } },
    { tagName: "DIV", className: "palette swatch", style: { backgroundColor: "rgb(0, 240, 10)" } },
    { tagName: "DIV", className: "palette swatch", style: { backgroundColor: "rgb(0, 0, 255)" } },
  ]);
  assert.equal(colorRun.result.mode, "swatch");
  assert.equal(colorRun.clicked[0].style.backgroundColor, "rgb(0, 240, 10)");

  const sizeRun = runDomExpr(brush.setSizeExpr, [
    {
      tagName: "DIV",
      className: "choose-stroke-size",
      children: [
        { tagName: "DIV", attrs: { "data-size": "2" } },
        { tagName: "DIV", attrs: { "data-size": "6" } },
        { tagName: "DIV", attrs: { "data-size": "12" } },
      ],
    },
  ]);
  assert.equal(sizeRun.result.applied, "12");
  assert.equal(sizeRun.clicked[0].attrs["data-size"], "12");
});

test("buildExcalidrawUiCommands handles freedraw/eraser shortcuts, React `#` hex input, and swatch fallback", () => {
  const draw = buildExcalidrawUiCommands({ color: "#1e90ff", brushSizePx: 10, toolHint: "brush" });
  const eraser = buildExcalidrawUiCommands({ toolHint: "eraser" });

  assert.equal(draw.toolShortcut, "p");
  assert.equal(eraser.toolShortcut, "e");
  assert.match(draw.selectToolExpr, /tool-freedraw/);
  assert.match(draw.selectToolExpr, /Draw/);

  // `#` input with maxLength=6 (Excalidraw style) receives hex without '#' via React setter
  const hexRun = runDomExpr(draw.setColorExpr, [
    {
      tagName: "INPUT",
      type: "text",
      className: "color-picker__input",
      maxLength: 6,
      value: "000000",
      parentElement: { textContent: "#" },
    },
  ]);
  assert.deepEqual(hexRun.result, { mode: "hex-input", applied: "1e90ff" });
  assert.equal(hexRun.nativeSetCalls[0].value, "1e90ff");
  assert.deepEqual(hexRun.events.map((e) => e.type), ["input", "change"]);

  // Swatch button fallback when no hex input exists
  const swatchRun = runDomExpr(draw.setColorExpr, [
    { tagName: "BUTTON", className: "color-picker-key", style: { backgroundColor: "rgb(200, 30, 30)" } },
    { tagName: "BUTTON", className: "color-picker-key", style: { backgroundColor: "rgb(30, 144, 255)" } },
  ]);
  assert.equal(swatchRun.result.mode, "swatch");
  assert.equal(swatchRun.clicked[0].style.backgroundColor, "rgb(30, 144, 255)");
});

test("applyAdaptiveToolStyle dispatches cleanly across kleki, jspaint, excalidraw, photopea, and generic + clickBucketAt", async () => {
  // 1. Kleki dispatch preserves applyKlekiToolStyle behavior
  const klekiCalls = [];
  const klekiRes = await applyAdaptiveToolStyle(
    async (name, args) => {
      klekiCalls.push({ name, args });
      if (name === "evaluate" && args.expression === "location.href") return { data: { value: "https://kleki.com/" } };
      if (name === "evaluate" && args.expression.includes("color-picker-preview-button")) return { data: { value: { x: 100, y: 200 } } };
      if (name === "evaluate" && args.expression.includes("closePt")) return { data: { value: { closePt: { x: 120, y: 220 } } } };
      return { data: { value: null } };
    },
    { tabId: 1 },
    { color: "#334455", toolHint: "brush", delay: async () => {} },
  );
  assert.equal(klekiRes.app, "kleki");
  assert.ok(klekiCalls.some((c) => c.name === "type" && c.args.text === "#334455"));

  // Backwards-compatibility check for buildKlekiUiCommands + applyKlekiToolStyle
  assert.equal(buildKlekiUiCommands({ color: "abcdef" }).desiredHex, "#abcdef");
  assert.equal(typeof applyKlekiToolStyle, "function");

  // 2. JS Paint dispatch
  const jspaintCalls = [];
  const jspaintRes = await applyAdaptiveToolStyle(
    async (name, args) => {
      jspaintCalls.push({ name, args });
      if (name === "evaluate" && args.expression === "location.href") return { data: { value: "https://jspaint.app/" } };
      return { data: { value: { ok: true } } };
    },
    { tabId: 2 },
    { color: "#ff0000", brushSizePx: 8, toolHint: "pencil", delay: async () => {} },
  );
  assert.equal(jspaintRes.app, "jspaint");
  assert.ok(jspaintCalls.some((c) => c.name === "evaluate" && c.args.expression.includes("Pencil")));
  assert.ok(jspaintCalls.some((c) => c.name === "evaluate" && c.args.expression.includes(".palette .swatch")));
  assert.ok(jspaintCalls.some((c) => c.name === "evaluate" && c.args.expression.includes(".choose-stroke-size")));

  // 3. Excalidraw dispatch (falls back to shortcut "p" when DOM selector returns null)
  const excalCalls = [];
  const excalRes = await applyAdaptiveToolStyle(
    async (name, args) => {
      excalCalls.push({ name, args });
      if (name === "evaluate" && args.expression === "location.href") return { data: { value: "https://excalidraw.com/" } };
      if (name === "evaluate" && args.expression.includes("tool-freedraw")) return { data: { value: { selected: null } } };
      return { data: { value: {} } };
    },
    { tabId: 3 },
    { color: "#112233", brushSizePx: 6, toolHint: "brush", delay: async () => {} },
  );
  assert.equal(excalRes.app, "excalidraw");
  assert.ok(excalCalls.some((c) => c.name === "press_key" && c.args.key === "p"));
  assert.ok(excalCalls.some((c) => c.name === "evaluate" && c.args.expression.includes("color-picker__input")));

  // 4. Photopea dispatch (hotkey + generic inputs)
  const photoCalls = [];
  const photoRes = await applyAdaptiveToolStyle(
    async (name, args) => {
      photoCalls.push({ name, args });
      if (name === "evaluate" && args.expression === "location.href") return { data: { value: "https://www.photopea.com/" } };
      return { data: { value: {} } };
    },
    { tabId: 4 },
    { color: "#abcdef", brushSizePx: 10, opacity: 0.5, toolHint: "eraser", delay: async () => {} },
  );
  assert.equal(photoRes.app, "photopea");
  assert.ok(photoCalls.some((c) => c.name === "press_key" && c.args.key === "e"));

  // 5. Generic dispatch + clickBucketAt
  const genericCalls = [];
  const genericRes = await applyAdaptiveToolStyle(
    async (name, args) => {
      genericCalls.push({ name, args });
      if (name === "evaluate" && args.expression === "location.href") return { data: { value: "https://example.org/sketchpad" } };
      return { data: { value: {} } };
    },
    { tabId: 5 },
    { color: "#00aa88", brushSizePx: 16, opacity: 0.6, toolHint: "brush", delay: async () => {} },
  );
  assert.equal(genericRes.app, "generic");
  assert.ok(genericCalls.some((c) => c.name === "evaluate" && c.args.expression.includes('input[type="color"]')));
  assert.ok(genericCalls.some((c) => c.name === "evaluate" && c.args.expression.includes('input[type="range"]')));

  const bucketCalls = [];
  const bucketRes = await clickBucketAt(
    async (name, args) => {
      bucketCalls.push({ name, args });
      if (name === "evaluate" && args.expression === "location.href") return { data: { value: "https://jspaint.app/" } };
      return { data: { value: { selected: "Fill With Color" } } };
    },
    { tabId: 6 },
    { x: 100, y: 50, width: 400, height: 200 },
    [0.5, 0.25],
    { color: "#ff00ff", delay: async () => {} },
  );
  assert.equal(bucketRes.app, "jspaint");
  assert.equal(bucketRes.x, 300);
  assert.equal(bucketRes.y, 100);
  assert.ok(bucketCalls.some((c) => c.name === "evaluate" && c.args.expression.includes("Fill With Color")));
  assert.ok(bucketCalls.some((c) => c.name === "click" && c.args.x === 300 && c.args.y === 100));
});
