import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";
import { TabLeases } from "../../lib/leases.js";
import { E } from "../../lib/errors.js";

// Root cause of the "permanently wedged tab", measured on Chrome 156/158,
// 2026-11-25.
//
// A wheel sent to a hidden tab is not refused, it is QUEUED: Chrome answers after
// 5-11 s. Our 4 s timeout abandons the promise but the command stays queued, so
// later timeouts grow (60 s, then 98 s) and the tab looks dead. It is not - once
// the backlog drains, the same tab answers in 21-29 ms. Measured drain: first
// wheel after activation 33997 ms, then 29 ms, then 21 ms. Runtime.evaluate
// stayed at 18-30 ms the whole time, so only the Input domain is affected.
//
// The fix refuses Input on a hidden tab at the single CDP funnel, so no
// abandoned command can pile up behind it.

test("BR-INPUT-01: Input is refused on a hidden tab instead of being queued", async () => {
  createChromeMock({
    tabs: [{ id: 1, title: "Bg", url: "https://probe.test/", active: false, windowId: 1 }],
  });

  const { CdpManager } = await import("../../lib/cdp.js");
  const mgr = new CdpManager({ callTimeoutMs: 500 });
  mgr.init();

  // simulate a hidden document
  mgr.send = mgr.send.bind(mgr);
  const raw = mgr.rawSend.bind(mgr);

  // stub the actual chrome.debugger call so the probe can answer "hidden"
  globalThis.chrome.debugger.sendCommand = async (target, method) => {
    if (method === "Runtime.evaluate") return { result: { value: "hidden" } };
    if (method.startsWith("Input.")) {
      // a real Chrome would hang here for seconds; the guard must prevent this
      const err = new Error("should not be reached");
      err.code = "SHOULD_NOT_REACH";
      throw err;
    }
    return {};
  };

  await assert.rejects(
    async () => {
      await mgr.rawSend(1, "Input.dispatchMouseEvent", { type: "mouseWheel", x: 1, y: 1 });
    },
    (err) => {
      assert.equal(err.code, E.TAB_BACKGROUND, "a hidden tab must be refused, not queued");
      assert.equal(err.details.effectState, "not_sent");
      assert.match(String(err.message), /hidden|throttle/i);
      return true;
    }
  );
});

test("BR-INPUT-02: non-Input commands still work on a hidden tab", async () => {
  createChromeMock({
    tabs: [{ id: 1, title: "Bg", url: "https://probe.test/", active: false, windowId: 1 }],
  });

  const { CdpManager } = await import("../../lib/cdp.js");
  const mgr = new CdpManager({ callTimeoutMs: 500 });
  mgr.init();

  globalThis.chrome.debugger.sendCommand = async (target, method) => {
    if (method === "Runtime.evaluate") return { result: { value: "hidden" } };
    return { ok: true };
  };

  // evaluate must not be blocked by the Input guard
  const res = await mgr.rawSend(1, "Runtime.evaluate", { expression: "1+1" });
  assert.ok(res, "Runtime.evaluate must still run on a hidden tab");
});

test("BR-INPUT-03: unknown foreground state fails closed before Input dispatch", async () => {
  const mock = createChromeMock({
    tabs: [{ id: 1, title: "Unknown", url: "https://probe.test/", active: true, windowId: 1 }],
  });
  mock.chrome.tabs.get = async () => { throw new Error("tab state unavailable"); };

  const { CdpManager } = await import("../../lib/cdp.js");
  const mgr = new CdpManager({ callTimeoutMs: 500 });
  mgr.init();
  let dispatched = false;
  mock.chrome.debugger.sendCommand = async () => { dispatched = true; return {}; };

  await assert.rejects(
    () => mgr.rawSend(1, "Input.insertText", { text: "must-not-send" }),
    (err) => {
      assert.equal(err.code, E.TAB_BACKGROUND);
      assert.equal(err.details.active, null);
      assert.equal(err.details.windowFocused, null);
      assert.equal(err.details.effectState, "not_sent");
      return true;
    },
  );
  assert.equal(dispatched, false, "unknown tab/window state must not reach Chrome Input");
});

test("BR-INPUT-04: an active tab in an unfocused window is still refused", async () => {
  const mock = createChromeMock({
    tabs: [{ id: 1, title: "Unfocused window", url: "https://probe.test/", active: true, windowId: 1 }],
    windows: [{ id: 1, focused: false }],
  });
  const { CdpManager } = await import("../../lib/cdp.js");
  const mgr = new CdpManager({ callTimeoutMs: 500 });
  mgr.init();
  let dispatched = false;
  mock.chrome.debugger.sendCommand = async () => { dispatched = true; return {}; };

  await assert.rejects(
    () => mgr.rawSend(1, "Input.dispatchKeyEvent", { type: "keyDown", key: "a" }),
    (err) => {
      assert.equal(err.code, E.TAB_BACKGROUND);
      assert.equal(err.details.active, true);
      assert.equal(err.details.windowFocused, false);
      assert.equal(err.details.effectState, "not_sent");
      return true;
    },
  );
  assert.equal(dispatched, false, "the non-focused window must not receive CDP Input");
});

test("BR-INPUT-05: a stalled foreground lookup times out as not_sent", async () => {
  const mock = createChromeMock({
    tabs: [{ id: 1, title: "Unverified", url: "https://probe.test/", active: true, windowId: 1 }],
  });
  mock.chrome.tabs.get = () => new Promise(() => {});
  const { CdpManager } = await import("../../lib/cdp.js");
  const mgr = new CdpManager({ callTimeoutMs: 500 });
  mgr.init();
  let dispatched = false;
  mock.chrome.debugger.sendCommand = async () => { dispatched = true; return {}; };

  const started = Date.now();
  await assert.rejects(
    () => mgr.rawSend(1, "Input.insertText", { text: "must-not-send" }),
    (err) => {
      assert.equal(err.code, E.TAB_BACKGROUND);
      assert.equal(err.details.effectState, "not_sent");
      return true;
    },
  );
  assert.ok(Date.now() - started < 1500, "foreground lookup is bounded");
  assert.equal(dispatched, false);
});
