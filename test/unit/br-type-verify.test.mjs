import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";
import { TabLeases } from "../../lib/leases.js";
import { E } from "../../lib/errors.js";

// type() dispatched Input.insertText and reported "Da go N ky tu" without ever
// reading the field back. Verified on real Chrome 2026-11-25: a textbox whose
// input handler clears itself still produced "Da go 15 ky tu" with the field
// empty. Same class as the disabled-click and scroll bugs: reporting the intent
// instead of the effect.
//
// The fix reads the field after typing and refuses when the value did not land.

function setup({ fieldAccepts = true, priorValue = "", afterValue = null } = {}) {
  createChromeMock({
    tabs: [{ id: 1, title: "Probe", url: "https://probe.test/", active: true, windowId: 1 }],
  });

  let reads = 0;
  const cdp = new FakeCdp((tabId, method, params = {}) => {
    if (method === "Runtime.evaluate") {
      return { result: { value: "visible" } };
    }
    if (method === "DOM.resolveNode") return { object: { objectId: "obj:1" } };
    if (method === "Runtime.callFunctionOn") {
      const fn = String(params.functionDeclaration || "");
      // inspectField reads tag/type/value. Report an editable text input whose
      // value is either what was typed or stubbornly empty.
      if (fn.includes("isContentEditable") || fn.includes("readOnly")) {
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
              value: reads++ === 0 ? priorValue : (afterValue ?? (fieldAccepts ? "hello" : "")),
              editable: true,
            },
          },
        };
      }
      return { result: { value: { ok: true } } };
    }
    return {};
  });

  cdp.pageEpoch = () => 0;
  cdp.mainFrameId = () => "ROOT";
  cdp.docIdentity = () => ({ known: true, frameId: "ROOT", loaderId: "L1", attachEpoch: 0, epoch: 0 });

  const store = new SnapshotStore();
  registerTools({}, cdp, { store, leases: new TabLeases(), getConfig: () => ({}) });
  return { store, cdp };
}

function seedField(store) {
  const rec = store.set("default", 1, {
    url: "https://probe.test/",
    epoch: 0,
    doc: { loaderId: "L1" },
    identity: { mode: "proven", main: { frameId: "ROOT", loaderId: "L1", attachEpoch: 0 } },
    entries: [{ backendNodeId: 50, role: "textbox", name: "Text", frame: null }],
  });
  return rec.entries[0].ref;
}

test("BR-TYPE-01: typing into a field that keeps the value reports success", async () => {
  const { store } = setup({ fieldAccepts: true });
  const ref = seedField(store);

  const res = await TOOLS.get("type")({ tabId: 1, ref, text: "hello", __clientId: "default" });
  assert.match(String(res.text), /Da go 5 ky tu/);
  assert.equal(res.data.landed, true, "a value that landed must be reported as landed");
});

test("BR-TYPE-02: typing into a field that ends up holding something else refuses", async () => {
  // This mirrors the live probe: a textbox whose input handler rewrites the
  // value. The field is readable and reports text that is neither what was
  // typed nor what it held before, so the write went elsewhere.
  const { store } = setup({ fieldAccepts: false, priorValue: "prior", afterValue: "[masked]" });
  const ref = seedField(store);

  await assert.rejects(
    async () => {
      await TOOLS.get("type")({ tabId: 1, ref, text: "hello", __clientId: "default" });
    },
    (err) => {
      assert.equal(err.code, E.NOT_INTERACTIVE, "a write that landed elsewhere must be refused");
      assert.match(String(err.message), /khong giu duoc text/i);
      return true;
    }
  );
});

test("BR-TYPE-03: an unchanged but readable value is unproven, not a failure", async () => {
  // Masking inputs, async commits and normalisation all keep the pre-write
  // value visible. Accusing them would be a false failure, so the tool reports
  // landed:null and still returns.
  const { store } = setup({ fieldAccepts: false, priorValue: "prior", afterValue: "prior" });
  const ref = seedField(store);

  const res = await TOOLS.get("type")({ tabId: 1, ref, text: "hello", __clientId: "default" });
  assert.equal(res.data.landed, null, "an unchanged value must be reported as unproven");
  assert.match(String(res.text), /Da go 5 ky tu/);
});
