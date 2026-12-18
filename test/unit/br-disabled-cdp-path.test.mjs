import test from "node:test";
import assert from "node:assert/strict";
import { checkElementActionability } from "../../lib/actionability.js";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";
import { TabLeases } from "../../lib/leases.js";
import { E } from "../../lib/errors.js";

test("BR-DISABLED-05: a disabled element is not actionable", () => {
  const base = {
    w: 90,
    h: 30,
    style: { display: "block", visibility: "visible", opacity: "1", pointerEvents: "auto" },
    hitTest: [{ free: true }, { free: true }, { free: true }],
  };

  const enabled = checkElementActionability({ ...base, disabled: false, ariaDisabled: false });
  assert.equal(enabled.actionable, true);

  const native = checkElementActionability({ ...base, disabled: true, ariaDisabled: false });
  assert.equal(native.actionable, false);
  assert.equal(native.reason, "disabled");

  const aria = checkElementActionability({ ...base, disabled: false, ariaDisabled: true });
  assert.equal(aria.actionable, false);
  assert.equal(aria.reason, "disabled");
});

test("BR-DISABLED-06: the CDP path refuses a disabled element instead of reporting a click", async () => {
  createChromeMock({
    tabs: [{ id: 1, title: "P", url: "https://p.test/", active: true, windowId: 1 }],
  });

  const cdp = new FakeCdp((tabId, method, params = {}) => {
    if (method === "Runtime.evaluate") return { result: { value: "visible" } };
    if (method === "DOM.resolveNode") return { object: { objectId: "obj:1" } };
    if (method === "DOM.scrollIntoViewIfNeeded") return {};
    if (method === "Runtime.callFunctionOn") {
      const fn = String(params.functionDeclaration || "");
      if (fn.includes("getBoundingClientRect")) {
        return {
          result: {
            value: {
              found: true, scrolled: false, w: 90, h: 30, x: 10, y: 10,
              style: { display: "block", visibility: "visible", opacity: "1", pointerEvents: "auto" },
              hitTest: [{ free: true }, { free: true }, { free: true }, { free: true }, { free: true }],
              blocker: null, disabled: true, ariaDisabled: false,
            },
          },
        };
      }
      if (fn.includes("elementFromPoint")) return { result: { value: { hit: true } } };
      return { result: { value: { ok: true } } };
    }
    return {};
  });

  cdp.pageEpoch = () => 0;
  cdp.mainFrameId = () => "ROOT";
  cdp.docIdentity = () => ({ known: true, frameId: "ROOT", loaderId: "L1", attachEpoch: 0, epoch: 0 });

  const store = new SnapshotStore();
  registerTools({}, cdp, { store, leases: new TabLeases(), getConfig: () => ({}) });
  store.set("default", 1, {
    url: "https://p.test/",
    epoch: 0,
    doc: { loaderId: "L1" },
    identity: { mode: "proven", main: { frameId: "ROOT", loaderId: "L1", attachEpoch: 0 } },
    entries: [{ backendNodeId: 100, role: "button", name: "Disabled", frame: null }],
  });

  await assert.rejects(
    async () => {
      await TOOLS.get("click")({ tabId: 1, ref: "e100", __clientId: "default" });
    },
    (err) => {
      assert.equal(err.code, E.NOT_INTERACTIVE);
      assert.match(String(err.message), /disabled|actionable/i);
      return true;
    }
  );
});
