import test from "node:test";
import assert from "node:assert/strict";
import { FakeCdp } from "../harness.mjs";
import { hitTest, getViewportBox } from "../../lib/dom.js";

test("hit-test accepts only the node itself or its descendants", async () => {
  const cdp = new FakeCdp((_t, method) => {
    if (method === "DOM.resolveNode") return { object: { objectId: "o1" } };
    if (method === "Runtime.callFunctionOn") return { result: { value: { hit: true } } };
    return {};
  });
  await hitTest(cdp, 1, 100, 10, 10);
  const decl = cdp.calls.find((c) => c.method === "Runtime.callFunctionOn").params.functionDeclaration;
  assert.match(decl, /el\.contains\(hit\)/);
  // Bug cu: chap nhan ca CHA cua node (hit.contains(el)) -> click sai phan tu.
  assert.doesNotMatch(decl, /hit\.contains\(el\)/);
});

test("hit-test propagates a failed hit and its reason", async () => {
  const cdp = new FakeCdp((_t, method) => {
    if (method === "DOM.resolveNode") return { object: { objectId: "o1" } };
    if (method === "Runtime.callFunctionOn") return { result: { value: { hit: false, why: "DIV.overlay" } } };
    return {};
  });
  const r = await hitTest(cdp, 1, 100, 10, 10);
  assert.equal(r.ok, false);
  assert.equal(r.why, "DIV.overlay");
});

test("viewport box marks elements that fall outside the viewport after clamping", async () => {
  const cdp = new FakeCdp((_t, method) => {
    if (method === "DOM.resolveNode") return { object: { objectId: "o1" } };
    if (method === "Runtime.callFunctionOn") {
      return { result: { value: { x: 5000, y: 10, w: 100, h: 30, cx: 5050, cy: 25 } } };
    }
    if (method === "Runtime.evaluate") return { result: { value: "1200,800" } };
    return {};
  });
  const box = await getViewportBox(cdp, 1, 100);
  assert.equal(box.insideViewport, false, "clamping must not silently move the click target");
  assert.equal(box.cx, 1199);
});

test("viewport box stays usable when the element is inside the viewport", async () => {
  const cdp = new FakeCdp((_t, method) => {
    if (method === "DOM.resolveNode") return { object: { objectId: "o1" } };
    if (method === "Runtime.callFunctionOn") {
      return { result: { value: { x: 100, y: 100, w: 50, h: 20, cx: 125, cy: 110 } } };
    }
    if (method === "Runtime.evaluate") return { result: { value: "1200,800" } };
    return {};
  });
  const box = await getViewportBox(cdp, 1, 100);
  assert.equal(box.insideViewport, true);
  assert.equal(box.cx, 125);
});
