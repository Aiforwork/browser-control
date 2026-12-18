import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock } from "../harness.mjs";
import { E } from "../../lib/errors.js";

// The Input guard keyed only on chrome.tabs.get(tabId).active had a hole,
// measured on Chrome 2026-11-25:
//
//   tab.active === true  AND  document.visibilityState === "hidden"
//   Input.dispatchMouseEvent: 5026, 5012, 5013 ms
//
// That combination occurs when the tab is the active tab of its window but the
// window is not the focused OS window. chrome.windows.get(windowId).focused is
// the missing signal, so the guard now refuses when either reading is false.
//
// Unknown readings are not a supported input state: the foreground check must
// fail closed before the Input domain can queue a command.

function makeManager({ active = true, focused = true, windowsAvailable = true } = {}) {
  createChromeMock({ tabs: [{ id: 1, title: "T", url: "https://t/", active, windowId: 7 }] });

  globalThis.chrome.tabs.get = async (id) => ({ id, active, windowId: 7 });
  if (windowsAvailable) {
    globalThis.chrome.windows = { get: async (id) => ({ id, focused }) };
  } else {
    delete globalThis.chrome.windows;
  }

  const sent = [];
  globalThis.chrome.debugger.sendCommand = async (target, method) => {
    sent.push(method);
    return { result: { value: "visible" } };
  };
  return { sent };
}

async function loadManager(opts) {
  const harness = makeManager(opts);
  const mod = await import("../../lib/cdp.js");
  const mgr = new mod.CdpManager({ callTimeoutMs: 300 });
  mgr.init();
  return { mgr, sent: harness.sent };
}

test("BR-WINFOCUS-01: Input is refused when the window is not focused", async () => {
  const { mgr, sent } = await loadManager({ active: true, focused: false });

  await assert.rejects(
    async () => {
      await mgr.rawSend(1, "Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
    },
    (err) => {
      assert.equal(err.code, E.TAB_BACKGROUND, "an unfocused window must be refused");
      assert.match(String(err.message), /windowFocused=false/);
      return true;
    }
  );
  assert.ok(!sent.includes("Input.dispatchMouseEvent"), "the command must never reach CDP");
});

test("BR-WINFOCUS-02: Input is allowed when the tab is active and the window focused", async () => {
  const { mgr, sent } = await loadManager({ active: true, focused: true });

  await mgr.rawSend(1, "Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
  assert.ok(sent.includes("Input.dispatchMouseEvent"), "the normal path must still work");
});

test("BR-WINFOCUS-03: missing chrome.windows is unknown and refuses Input", async () => {
  const { mgr, sent } = await loadManager({ active: true, focused: true, windowsAvailable: false });

  await assert.rejects(
    () => mgr.rawSend(1, "Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 }),
    (err) => {
      assert.equal(err.code, E.TAB_BACKGROUND);
      assert.equal(err.details.active, true);
      assert.equal(err.details.windowFocused, null);
      assert.equal(err.details.effectState, "not_sent");
      return true;
    },
  );
  assert.ok(!sent.includes("Input.dispatchMouseEvent"), "unknown focus must fail before Input dispatch");
});

test("BR-WINFOCUS-04: a background tab is still refused", async () => {
  const { mgr } = await loadManager({ active: false, focused: true });

  await assert.rejects(
    async () => {
      await mgr.rawSend(1, "Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
    },
    (err) => {
      assert.equal(err.code, E.TAB_BACKGROUND);
      assert.match(String(err.message), /active=false/);
      return true;
    }
  );
});
