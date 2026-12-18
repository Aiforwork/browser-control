// Unit tests for `left_click_drag` human spline mode vs default 3-point drag in lib/claude-parity.mjs.

import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { executeClaudeComputer } from "../../lib/claude-parity.mjs";
import { getCursorPosition } from "../../lib/claude/session.mjs";

test("left_click_drag with human:true emits multi-point spline Input.dispatchMouseEvent sequence (> 3 events)", async () => {
  createChromeMock({
    tabs: [{ id: 42, title: "Canvas Tab", url: "https://example.com/", active: true, windowId: 1 }],
  });

  const mouseEvents = [];
  const cdp = new FakeCdp((_tabId, method, params) => {
    if (method === "Input.dispatchMouseEvent") {
      mouseEvents.push(params);
      return {};
    }
    if (method === "Runtime.evaluate") {
      if (String(params?.expression || "").includes("__ocAgentStopped")) {
        return { result: { value: false } };
      }
      return { result: { value: true } };
    }
    return {};
  });

  const res = await executeClaudeComputer(cdp, 42, {
    computerAction: "left_click_drag",
    start_coordinate: [100, 100],
    coordinate: [180, 140],
    human: true,
  });

  assert.equal(res.data.computerAction, "left_click_drag");
  assert.equal(res.data.human, true);
  assert.deepEqual(res.data.from, [100, 100]);
  assert.deepEqual(res.data.to, [180, 140]);
  assert.match(res.text, /\[human\]/);
  const pos42 = getCursorPosition(42);
  assert.equal(pos42.x, 180);
  assert.equal(pos42.y, 140);

  // Multi-point spline must emit > 3 mouse events: approach mouseMoved + mousePressed + smooth mouseMoveds + mouseReleased
  assert.ok(mouseEvents.length > 10, `expected > 10 mouse events for human spline drag, got ${mouseEvents.length}`);
  assert.equal(mouseEvents[0].type, "mouseMoved");
  assert.equal(mouseEvents[0].buttons, 0);
  assert.equal(mouseEvents[1].type, "mousePressed");
  assert.equal(mouseEvents[1].button, "left");
  assert.equal(mouseEvents[1].buttons, 1);
  assert.equal(mouseEvents[1].x, 100);
  assert.equal(mouseEvents[1].y, 100);

  const draggedMoves = mouseEvents.slice(2, -1);
  assert.ok(draggedMoves.length > 3, `expected > 3 intermediate mouseMoved events, got ${draggedMoves.length}`);
  for (let i = 0; i < draggedMoves.length; i++) {
    assert.equal(draggedMoves[i].type, "mouseMoved");
    assert.equal(draggedMoves[i].buttons, 1);
    if (i > 0) {
      assert.ok(draggedMoves[i].x >= draggedMoves[i - 1].x - 1, "spline X progresses smoothly");
    }
  }

  const last = mouseEvents[mouseEvents.length - 1];
  assert.equal(last.type, "mouseReleased");
  assert.equal(last.button, "left");
  assert.equal(last.buttons, 0);
  assert.equal(last.x, 180);
  assert.equal(last.y, 140);
});

test("left_click_drag with human:false (default) emits standard 3-point drag sequence", async () => {
  createChromeMock({
    tabs: [{ id: 43, title: "Canvas Tab", url: "https://example.com/", active: true, windowId: 1 }],
  });

  const mouseEvents = [];
  const cdp = new FakeCdp((_tabId, method, params) => {
    if (method === "Input.dispatchMouseEvent") {
      mouseEvents.push(params);
    }
    return {};
  });

  const res = await executeClaudeComputer(cdp, 43, {
    computerAction: "left_click_drag",
    start_coordinate: [100, 100],
    coordinate: [300, 200],
    human: false,
  });

  assert.equal(res.data.computerAction, "left_click_drag");
  assert.equal(res.data.human, false);
  assert.ok(!res.text.includes("[human]"));
  const pos43 = getCursorPosition(43);
  assert.equal(pos43.x, 300);
  assert.equal(pos43.y, 200);

  assert.equal(mouseEvents.length, 5);
  assert.deepEqual(
    mouseEvents.map((e) => ({ type: e.type, x: e.x, y: e.y, buttons: e.buttons })),
    [
      { type: "mouseMoved", x: 100, y: 100, buttons: 0 },
      { type: "mousePressed", x: 100, y: 100, buttons: 1 },
      { type: "mouseMoved", x: 200, y: 150, buttons: 1 },
      { type: "mouseMoved", x: 300, y: 200, buttons: 1 },
      { type: "mouseReleased", x: 300, y: 200, buttons: 0 },
    ],
  );
});
