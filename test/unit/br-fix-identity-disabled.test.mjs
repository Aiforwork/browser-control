import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";
import { TabLeases } from "../../lib/leases.js";
import { E } from "../../lib/errors.js";

// Two defects found by driving the installed v2.43.0 build against real Chrome
// on 2026-11-25. Both were invisible to the mocks that existed then, and each
// test below closes the specific fidelity gap that hid its defect.
//
// Defect A - select_option refused every call with E_STALE_REF.
//   Real CdpManager.docIdentity returns `epoch`. The old helper assertRefIdentity
//   dropped it, so the fence compared `undefined !== 0` on every call.
//   Gap: other mocks returned no epoch at all, so the comparison looked neutral.
//
// Defect B - click on a disabled control reported success.
//   The page refused the DOM click, but the tool never read the refusal.
//   Gap: no mock ever returned {disabled:true} from the click body.
//
// Each test is written so that reverting the fix makes it fail. Verified by
// reverting both fixes and observing the failures.

function makeCdp({ epoch = 0, disabled = false, hidden = true } = {}) {
  const cdp = new FakeCdp((tabId, method, params = {}) => {
    if (method === "Runtime.evaluate") return { result: { value: hidden ? "hidden" : "visible" } };
    if (method === "DOM.resolveNode") return { object: { objectId: "obj:1" } };
    if (method === "DOM.scrollIntoViewIfNeeded") return {};
    if (method === "DOM.getBoxModel") {
      return { model: { content: [10, 10, 100, 10, 100, 40, 10, 40] } };
    }
    if (method === "Runtime.callFunctionOn") {
      const fn = String(params.functionDeclaration || "");
      if (fn.includes("getBoundingClientRect")) {
        return { result: { value: { x: 10, y: 10, w: 90, h: 30, cx: 55, cy: 25 } } };
      }
      if (fn.includes("elementFromPoint")) return { result: { value: { hit: true } } };
      if (fn.includes("el.click") || fn.includes("MouseEvent")) {
        // Emulate the page: the guard returns disabled only when this element
        // really is disabled. A build without the guard never sees this branch.
        if (fn.includes("el.disabled===true") && disabled) {
          return { result: { value: { ok: false, disabled: true, tag: "BUTTON" } } };
        }
        return { result: { value: { ok: true, tag: "BUTTON", text: "target" } } };
      }
      return { result: { value: { ok: true } } };
    }
    return {};
  });
  cdp.pageEpoch = () => epoch;
  cdp.mainFrameId = () => "ROOT";
  cdp.docIdentity = () => ({ known: true, frameId: "ROOT", loaderId: "L1", attachEpoch: 0, epoch });
  return cdp;
}

function setup(opts = {}) {
  createChromeMock({
    tabs: [{ id: 1, title: "Probe", url: "https://probe.test/", active: true, windowId: 1 }],
  });
  const cdp = makeCdp(opts);
  const store = new SnapshotStore();
  registerTools({}, cdp, { store, leases: new TabLeases(), getConfig: () => ({}) });
  return { store, cdp };
}

function seedEntry(store, entry = {}) {
  const rec = store.set("default", 1, {
    url: "https://probe.test/",
    epoch: 0,
    doc: { loaderId: "L1" },
    identity: { mode: "proven", main: { frameId: "ROOT", loaderId: "L1", attachEpoch: 0 } },
    entries: [{ backendNodeId: 100, role: "combobox", name: "Select", frame: null, ...entry }],
  });
  return rec.entries[0].ref;
}

test("BR-FIX-A1: select_option does not report E_STALE_REF when the document is unchanged", async () => {
  const { store } = setup({ epoch: 0 });
  const ref = seedEntry(store);

  let code = null;
  try {
    await TOOLS.get("select_option")({ tabId: 1, ref, value: "x", __clientId: "default" });
  } catch (err) {
    code = err?.code ?? null;
  }
  // Reverting the epoch fix makes this E_STALE_REF.
  assert.notEqual(code, E.STALE_REF, "an unchanged document must not be reported stale");
});

test("BR-FIX-A2: a genuinely changed epoch is still refused", async () => {
  const { store } = setup({ epoch: 7 }); // live 7, snapshot recorded 0
  const ref = seedEntry(store);

  await assert.rejects(
    async () => {
      await TOOLS.get("select_option")({ tabId: 1, ref, value: "x", __clientId: "default" });
    },
    (err) => {
      assert.equal(err.code, E.STALE_REF, "a real epoch change must still be refused");
      return true;
    }
  );
});

test("BR-FIX-B1: clicking a disabled control refuses instead of reporting success", async () => {
  const { store } = setup({ disabled: true });
  const ref = seedEntry(store, { role: "button", name: "Disabled Two", disabled: true });

  // Two independent refusals are possible for a disabled control: the
  // actionability probe may reject it before dispatch, or the DOM click guard
  // rejects it at the element. Both are correct. What must never happen is a
  // success report for a click the page discarded.
  await assert.rejects(
    async () => {
      await TOOLS.get("click")({ tabId: 1, ref, __clientId: "default", actionability5: false });
    },
    (err) => {
      assert.equal(err.code, E.NOT_INTERACTIVE, "a disabled control must be refused");
      const why = String(err.message) + " " + JSON.stringify(err.details ?? {});
      assert.match(why, /disabled/i);
      return true;
    }
  );
});

test("BR-FIX-B1b: the DOM click guard itself refuses a disabled element", async () => {
  // Isolate the guard from every other check by calling the DOM helper directly.
  const { store } = setup({ disabled: true });
  const { clickElement } = await import("../../lib/dom.js");
  const cdp = makeCdp({ disabled: true });

  const res = await clickElement(cdp, 1, 100, {});
  assert.equal(res?.disabled, true, "clickElement must report the refusal, not success");
  assert.equal(res?.ok, false, "clickElement must not claim ok on a disabled element");
});

test("BR-FIX-B2: clicking an enabled control still reports success", async () => {
  const { store } = setup({ disabled: false });
  const ref = seedEntry(store, { role: "button", name: "Enabled" });

  // Control case: the guard must not break the normal path.
  const res = await TOOLS.get("click")({ tabId: 1, ref, __clientId: "default", actionability5: false });
  assert.equal(res?.data?.via, "dom");
  assert.match(String(res?.text ?? ""), /Da click/);
});
