import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createChromeMock, FakeCdp, axTree } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";
import { TabLeases } from "../../lib/leases.js";

const TREE = axTree([
  { role: "RootWebArea" },
  { role: "main", parent: 0 },
  { role: "button", name: "HoldMe", parent: 1 },
  { role: "textbox", name: "Editor", parent: 1 },
]);

function setup({ evalResult = null, fieldText = "Hello world from Codex" } = {}) {
  const mock = createChromeMock({
    tabs: [
      { id: 1, title: "Pull Request #12", url: "https://github.com/org/repo/pull/12", active: true, windowId: 10 },
      { id: 2, title: "Scratch Tab", url: "https://example.com/scratch", active: false, windowId: 10 },
      { id: 3, title: "Handoff Checkout", url: "https://shop.example.com/checkout", active: false, windowId: 10 },
    ],
  });
  let currentFieldText = fieldText;
  const cdp = new FakeCdp((tabId, method, params) => {
    if (method === "Accessibility.getFullAXTree") return TREE;
    if (method === "DOM.resolveNode") return { object: { objectId: `obj:${params.backendNodeId}` } };
    if (method === "DOM.describeNode") return { node: { backendNodeId: 102, nodeName: "BUTTON" } };
    if (method === "Runtime.callFunctionOn") {
      const decl = String(params.functionDeclaration ?? "");
      if (decl.includes("const type = tag === 'input'")) {
        return {
          result: {
            value: {
              tag: "input",
              type: "text",
              contentEditable: false,
              disabled: false,
              readOnly: false,
              multiple: false,
              checked: null,
              hasValue: true,
              value: currentFieldText,
              editable: true,
              options: null,
              draggable: false,
            },
          },
        };
      }
      if (decl.includes("const needle = pfx + txt + sfx;")) {
        const txt = JSON.parse(/const txt = ("(?:[^"\\]|\\.)*")/.exec(decl)?.[1] ?? '""');
        const pfx = JSON.parse(/const pfx = ("(?:[^"\\]|\\.)*")/.exec(decl)?.[1] ?? '""');
        const sfx = JSON.parse(/const sfx = ("(?:[^"\\]|\\.)*")/.exec(decl)?.[1] ?? '""');
        const selType = JSON.parse(/const selType = ("(?:[^"\\]|\\.)*")/.exec(decl)?.[1] ?? '"select"');
        const needle = pfx + txt + sfx;
        const idx = currentFieldText.indexOf(needle);
        if (idx < 0) return { result: { value: { notFound: true, fullLength: currentFieldText.length } } };
        const matchStart = idx + pfx.length;
        const matchEnd = matchStart + txt.length;
        const start = selType === "after" ? matchEnd : matchStart;
        const end = selType === "before" ? matchStart : matchEnd;
        return {
          result: {
            value: { selected: true, selectionType: selType, start, end, matchStart, matchEnd, text: txt },
          },
        };
      }
      if (decl.includes("const tagName = (el.tagName || '').toLowerCase();")) {
        return {
          result: {
            value: {
              tagName: "button",
              tag: "BUTTON",
              id: "hold-btn",
              role: "button",
              name: "HoldMe",
              testId: "cta-hold",
              selector: "#hold-btn",
              box: { x: 10, y: 20, width: 100, height: 30 },
              attributes: { id: "hold-btn", "data-testid": "cta-hold", class: "primary" },
            },
          },
        };
      }
      if (decl.includes("getBoundingClientRect")) {
        return { result: { value: { x: 10, y: 20, w: 100, h: 30, cx: 60, cy: 35 } } };
      }
      if (decl.includes("elementFromPoint")) return { result: { value: { hit: true } } };
      if (decl.includes("el.innerText")) {
        return { result: { value: { tag: "BUTTON", type: null, text: "HoldMe", disabled: false, value: null } } };
      }
      return { result: { value: { ok: true, value: currentFieldText, tag: "INPUT" } } };
    }
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      if (evalResult && typeof evalResult === "function") {
        const custom = evalResult(expr);
        if (custom !== undefined) return { result: { value: custom } };
      }
      if (expr.includes("visibilityState")) return { result: { value: "visible" } };
      if (expr.includes("innerWidth")) return { result: { value: "1200,800" } };
      if (expr.includes("document.elementFromPoint(")) {
        return {
          result: {
            value: {
              tagName: "a",
              tag: "A",
              id: "nav-home",
              role: "link",
              name: "Home",
              testId: "home-link",
              selector: "#nav-home",
              box: { x: 120, y: 40, width: 80, height: 24 },
              attributes: { id: "nav-home", href: "/home", "data-testid": "home-link" },
            },
          },
        };
      }
      return { result: { value: true } };
    }
    return {};
  });
  const store = new SnapshotStore();
  const leases = new TabLeases();
  registerTools({}, cdp, { store, leases, getConfig: () => ({ allowRawCdp: true }) });
  return { mock, cdp, store, leases };
}

const call = (name, args) => TOOLS.get(name)(args);

test("T72.1: tabs_lease supports claim snapshot guard (expectedUrl / expectedTitle), mark, and turn-end cleanup", async () => {
  const { mock } = setup();

  await assert.rejects(
    () =>
      call("tabs_lease", {
        action: "claim",
        tabId: 1,
        expectedUrl: "https://wrong.example.com",
        __clientId: "agent-1",
      }),
    (err) => err.code === "E_BAD_ARGS" && /mismatch/i.test(err.message),
  );

  await assert.rejects(
    () =>
      call("tabs_lease", {
        action: "claim",
        tabId: 1,
        expectedTitle: "Wrong Title",
        __clientId: "agent-1",
      }),
    (err) => err.code === "E_BAD_ARGS" && /mismatch/i.test(err.message),
  );

  const claimed = await call("tabs_lease", {
    action: "claim",
    tabId: 1,
    expectedUrl: "github.com/org/repo/pull/12",
    expectedTitle: "Pull Request #12",
    mark: "deliverable",
    __clientId: "agent-1",
  });
  assert.equal(claimed.data.tabId, 1);
  assert.equal(claimed.data.mark, "deliverable");

  const markedEphemeral = await call("tabs_lease", {
    action: "mark",
    tabId: 2,
    mark: "ephemeral",
    __clientId: "agent-1",
  });
  assert.equal(markedEphemeral.data.mark, "ephemeral");

  const markedHandoff = await call("tabs_lease", {
    action: "mark",
    tabId: 3,
    mark: "handoff",
    __clientId: "agent-1",
  });
  assert.equal(markedHandoff.data.mark, "handoff");

  const cleaned = await call("tabs_lease", { action: "cleanup", __clientId: "agent-1" });
  assert.deepEqual(cleaned.data.closed, [2]);
  assert.deepEqual(cleaned.data.kept.sort(), [1, 3]);
  assert.deepEqual(cleaned.data.released.sort(), [1, 3]);

  const removedCalls = mock.callsOf("tabs.remove");
  assert.equal(removedCalls.length, 1);
  assert.equal(removedCalls[0].args[0], 2);
});

test("T72.2: click and press_key support holdMs and duration and return heldMs", async () => {
  setup();
  await call("snapshot", { tabId: 1 });

  const clickRes = await call("click", { tabId: 1, ref: "e1002", holdMs: 80 });
  assert.equal(clickRes.data.heldMs, 80);

  const keyRes = await call("press_key", { tabId: 1, key: "Space", duration: 0.05 });
  assert.equal(keyRes.data.heldMs, 50);
});

test("T72.3: type and set_value support selectText (select, before, after, prefix/suffix)", async () => {
  setup({ fieldText: "Hello world, hello world!" });
  await call("snapshot", { tabId: 1 });

  const selOnly = await call("type", {
    tabId: 1,
    ref: "e1003",
    selectText: { text: "world", prefix: "hello ", suffix: "!", selectionType: "select" },
  });
  assert.equal(selOnly.data.selected, true);
  assert.equal(selOnly.data.selectionType, "select");
  assert.equal(selOnly.data.start, 19);
  assert.equal(selOnly.data.end, 24);

  const selAfter = await call("set_value", {
    tabId: 1,
    ref: "e1003",
    selectText: { text: "Hello", selectionType: "after" },
  });
  assert.equal(selAfter.data.selected, true);
  assert.equal(selAfter.data.selectionType, "after");
  assert.equal(selAfter.data.start, 5);
  assert.equal(selAfter.data.end, 5);
});

test("T72.4: audit supports mode=assets and mode=bot_detection while preserving mode=a11y", async () => {
  setup({
    evalResult: (expr) => {
      if (expr.includes("inlineSvgs")) {
        return {
          pageUrl: "https://github.com/org/repo",
          assets: [
            { url: "https://github.com/logo.png", kind: "image", source: "dom", alt: "Logo" },
            { url: "https://github.com/app.css", kind: "stylesheet", source: "dom" },
          ],
          inlineSvgs: [{ index: 0, id: "icon-1", viewBox: "0 0 16 16", width: 16, height: 16, markup: "<svg></svg>" }],
          summary: {
            totalCount: 2,
            inlineSvgCount: 1,
            byKind: { image: 1, stylesheet: 1, script: 0, font: 0, video: 0, other: 0 },
          },
        };
      }
      if (expr.includes("cloudflare_challenge")) {
        return {
          mode: "bot_detection",
          blocked: true,
          reason: "challenge_loop",
          provider: "cloudflare",
          evidence: ["cloudflare_challenge"],
          url: "https://github.com/org/repo",
          title: "Just a moment...",
        };
      }
      return undefined;
    },
  });

  const assetsRes = await call("audit", { tabId: 1, mode: "assets" });
  assert.equal(assetsRes.data.mode, "assets");
  assert.equal(assetsRes.data.summary.totalCount, 2);
  assert.equal(assetsRes.data.summary.inlineSvgCount, 1);
  assert.equal(assetsRes.data.assets[0].kind, "image");

  const botRes = await call("audit", { tabId: 1, mode: "bot_detection" });
  assert.equal(botRes.data.mode, "bot_detection");
  assert.equal(botRes.data.blocked, true);
  assert.equal(botRes.data.reason, "challenge_loop");
  assert.equal(botRes.data.provider, "cloudflare");
});

test("T72.5: assert and read_text return elementInfo at (x, y) point or ref target", async () => {
  setup();
  await call("snapshot", { tabId: 1 });

  const byPoint = await call("assert", { tabId: 1, kind: "element_info", x: 140, y: 50 });
  assert.equal(byPoint.data.pass, true);
  assert.equal(byPoint.data.tagName, "a");
  assert.equal(byPoint.data.id, "nav-home");
  assert.equal(byPoint.data.testId, "home-link");
  assert.equal(byPoint.data.attributes.href, "/home");

  const byRef = await call("read_text", { tabId: 1, ref: "e1002", elementInfo: true });
  assert.equal(byRef.data.tagName, "button");
  assert.equal(byRef.data.id, "hold-btn");
  assert.equal(byRef.data.role, "button");
  assert.equal(byRef.data.testId, "cta-hold");
});

test("T73: MCP server schema exposes all Phase C & Codex Parity actions and parameters", () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const mcpSrc = readFileSync(resolve(root, "mcp/src/index.js"), "utf8");

  for (const act of ["claim:", "mark:", "cleanup:"]) {
    assert.ok(mcpSrc.includes(act), `mcp/src/index.js missing TAB_ACTIONS entry ${act}`);
  }
  for (const param of [
    "expectedUrl:",
    "expectedTitle:",
    "mark:",
    "elementInfo:",
    "mode:",
    "maskRects:",
    "strict:",
    "paste:",
    "selectText:",
    "holdMs:",
    "duration:",
    "dragTo:",
  ]) {
    assert.ok(mcpSrc.includes(param), `mcp/src/index.js missing Zod parameter ${param}`);
  }
  assert.ok(mcpSrc.includes('"element_info"'), 'mcp/src/index.js missing kind="element_info"');
  assert.ok(mcpSrc.includes('"bot_detection"'), 'mcp/src/index.js missing mode="bot_detection"');
});
