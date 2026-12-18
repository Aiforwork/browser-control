import test from "node:test";
import assert from "node:assert/strict";
import { registerVisualTools } from "../../lib/tools-visual.js";
import { encodePng, decodePng, base64FromBytes } from "../../lib/png.js";

function img(width, height, color) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = color[0];
    data[i * 4 + 1] = color[1];
    data[i * 4 + 2] = color[2];
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

async function setup(initial = [10, 20, 30]) {
  const TOOLS = new Map();
  let current = initial;
  let size = { width: 2, height: 2 };
  let url = "https://a.test/";
  const captureScreenshot = async () => {
    const png = await encodePng(img(size.width, size.height, current));
    return {
      data: { base64: base64FromBytes(png), format: "png", bytes: png.length, url, ref: "e1", warning: null },
    };
  };
  const cdp = {
    sent: [],
    async send(tabId, method, params) {
      this.sent.push({ tabId, method, params });
      return { result: { value: { count: 1 } } };
    },
  };
  const visual = registerVisualTools(TOOLS, { requireTab: async () => 1, captureScreenshot, cdp });
  const call = (args) => TOOLS.get("visual_diff")({ tabId: 1, settleDelayMs: 0, ...args });
  return {
    call,
    visual,
    cdp,
    setColor: (c) => { current = c; },
    setSize: (s) => { size = s; },
    setUrl: (u) => { url = u; },
  };
}

test("visual capture + compare identical -> ratio 0", async () => {
  const v = await setup();
  const cap = await v.call({ action: "capture", name: "hero", __clientId: "a" });
  assert.equal(cap.data.width, 2);
  assert.equal(cap.data.settled, true);
  assert.match(cap.text, /Da luu baseline/);
  const cmp = await v.call({ action: "compare", name: "hero", __clientId: "a" });
  assert.equal(cmp.data.identical, true);
  assert.equal(cmp.data.ratio, 0);
  assert.equal(cmp.data.changed, 0);
  assert.equal(cmp.data.warning, null);
});

test("visual compare detects color change and returns diff PNG", async () => {
  const v = await setup([0, 0, 0]);
  await v.call({ action: "capture", name: "box", __clientId: "a" });
  v.setColor([255, 0, 0]);
  const cmp = await v.call({
    action: "compare",
    name: "box",
    __clientId: "a",
    threshold: 0.1,
    includeDiff: true,
  });
  assert.equal(cmp.data.changed, 4);
  assert.equal(cmp.data.total, 4);
  assert.equal(cmp.data.ratio, 1);
  assert.deepEqual(cmp.data.bbox, { x: 0, y: 0, w: 2, h: 2 });
  assert.ok(cmp.data.diffBase64);
  const decoded = await decodePng(cmp.data.diffBase64);
  assert.equal(decoded.width, 2);
  assert.equal(decoded.height, 2);
});

test("visual compare threshold can ignore a small delta", async () => {
  const v = await setup([100, 100, 100]);
  await v.call({ action: "capture", name: "t", __clientId: "a" });
  v.setColor([110, 110, 110]);
  const ignored = await v.call({ action: "compare", name: "t", __clientId: "a", threshold: 0.1 });
  assert.equal(ignored.data.changed, 0);
  const caught = await v.call({ action: "compare", name: "t", __clientId: "a", threshold: 0.01 });
  assert.equal(caught.data.changed, 4);
});

test("visual baseline is isolated per client and missing -> E_NO_BASELINE", async () => {
  const v = await setup();
  await v.call({ action: "capture", name: "isolated", __clientId: "a" });
  await assert.rejects(
    () => v.call({ action: "compare", name: "isolated", __clientId: "b" }),
    (e) => e.code === "E_NO_BASELINE",
  );
  const listA = await v.call({ action: "list", __clientId: "a" });
  const listB = await v.call({ action: "list", __clientId: "b" });
  assert.equal(listA.data.count, 1);
  assert.equal(listB.data.count, 0);
});

test("visual dimension mismatch is E_BAD_ARGS with hint", async () => {
  const v = await setup();
  await v.call({ action: "capture", name: "size", __clientId: "a" });
  v.setSize({ width: 3, height: 2 });
  await assert.rejects(
    () => v.call({ action: "compare", name: "size", __clientId: "a" }),
    (e) => e.code === "E_BAD_ARGS" && /Kich thuoc/.test(e.message) && /cung vung/.test(e.hint),
  );
});

test("visual clear removes one or all baselines", async () => {
  const v = await setup();
  await v.call({ action: "capture", name: "one", __clientId: "a" });
  await v.call({ action: "capture", name: "two", __clientId: "a" });
  const one = await v.call({ action: "clear", name: "one", __clientId: "a" });
  assert.equal(one.data.removed, 1);
  const rest = await v.call({ action: "clear", all: true, __clientId: "a" });
  assert.equal(rest.data.removed, 1);
  assert.equal((await v.call({ action: "list", __clientId: "a" })).data.count, 0);
});

test("visual rejects a baseline from a different URL (tab id reuse)", async () => {
  const v = await setup();
  await v.call({ action: "capture", name: "url", __clientId: "a" });
  v.setUrl("https://b.test/other");
  await assert.rejects(
    () => v.call({ action: "compare", name: "url", __clientId: "a" }),
    (e) => e.code === "E_STALE_BASELINE" && /URL khac/.test(e.message),
  );
});

test("visual clearTab drops only that tab's baselines", async () => {
  const v = await setup();
  await v.call({ action: "capture", name: "tab1", __clientId: "a" });
  assert.equal(await v.visual.clearTab(1), 1);
  assert.equal((await v.call({ action: "list", __clientId: "a" })).data.count, 0);
});

test("visual listAll/clearAll spans clients for the popup control center", async () => {
  const v = await setup();
  await v.call({ action: "capture", name: "a1", __clientId: "a" });
  await v.call({ action: "capture", name: "b1", __clientId: "b" });
  const all = await v.visual.listAll();
  assert.equal(all.length, 2);
  assert.deepEqual(all.map((b) => b.name).sort(), ["a1", "b1"]);
  assert.ok(all.every((b) => b.tabId === 1 && b.width === 2 && b.height === 2));
  assert.ok(all.every((b) => typeof b.at === "string" && !("bytes" in b)));
  assert.equal(await v.visual.clearAll(), 2);
  assert.equal((await v.visual.listAll()).length, 0);
});

test("visual mask is stored, reused on compare, and restored", async () => {
  const v = await setup();
  const cap = await v.call({ action: "capture", name: "mask", maskSelectors: ["#clock"], __clientId: "a" });
  assert.equal(cap.data.mask.count, 1);
  assert.deepEqual(cap.data.mask.selectors, ["#clock"]);
  const callsAfterCapture = v.cdp.sent.length;
  assert.equal(callsAfterCapture, 2, "one hide + one restore");
  const cmp = await v.call({ action: "compare", name: "mask", __clientId: "a" });
  assert.equal(cmp.data.mask.count, 1);
  assert.equal(cmp.data.changed, 0);
});

test("visual compare rejects a different mask than baseline", async () => {
  const v = await setup();
  await v.call({ action: "capture", name: "nomask", __clientId: "a" });
  await assert.rejects(
    () => v.call({ action: "compare", name: "nomask", maskSelectors: ["#clock"], __clientId: "a" }),
    (e) => e.code === "E_BAD_ARGS" && /maskSelectors/.test(e.message),
  );
});
