// test/unit/visual-state.test.mjs — T55: session persistence + maskRects.
//
// Baseline bytes live in chrome.storage.session (in-memory per browser profile),
// bounded by a per-item and a total budget. A service-worker restart only drops
// the JS heap, so a new visual store must lazily restore from the same area.
// maskRects cover regions that have no selector and must be applied to capture
// AND compare, then removed in a finally block even when the capture fails.

import test from "node:test";
import assert from "node:assert/strict";
import { registerVisualTools } from "../../lib/tools-visual.js";
import { createVisualStore, VISUAL_STORAGE_PREFIX } from "../../lib/visual-store.js";
import { encodePng, base64FromBytes } from "../../lib/png.js";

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

/** Minimal chrome.storage.session double with a real quota. */
function fakeArea({ quotaBytes = Infinity } = {}) {
  const map = new Map();
  const calls = { get: 0, set: 0, remove: 0 };
  const entrySize = (k, v) => k.length + JSON.stringify(v).length;
  const total = () => [...map].reduce((n, [k, v]) => n + entrySize(k, v), 0);
  const area = {
    map,
    calls,
    failSet: false,
    total,
    async get(key) {
      calls.get++;
      if (key == null) return Object.fromEntries(map);
      const keys = Array.isArray(key) ? key : [key];
      const out = {};
      for (const k of keys) if (map.has(k)) out[k] = map.get(k);
      return out;
    },
    async set(obj) {
      calls.set++;
      if (area.failSet) throw new Error("QUOTA_BYTES quota exceeded");
      const next = new Map(map);
      for (const [k, v] of Object.entries(obj)) next.set(k, v);
      const projected = [...next].reduce((n, [k, v]) => n + entrySize(k, v), 0);
      if (projected > quotaBytes) throw new Error("QUOTA_BYTES quota exceeded");
      for (const [k, v] of Object.entries(obj)) map.set(k, v);
    },
    async remove(keys) {
      calls.remove++;
      for (const k of Array.isArray(keys) ? keys : [keys]) map.delete(k);
    },
  };
  return area;
}

function setup({ area = fakeArea(), storeOptions = {} } = {}) {
  let current = [10, 20, 30];
  let size = { width: 2, height: 2 };
  let url = "https://a.test/";
  const viewport = { width: 1024, height: 768 };
  const events = [];
  let failCapture = 0;

  const captureScreenshot = async () => {
    events.push({ type: "capture" });
    if (failCapture > 0) {
      failCapture--;
      throw new Error("capture boom");
    }
    const png = await encodePng(img(size.width, size.height, current));
    return {
      data: { base64: base64FromBytes(png), format: "png", bytes: png.length, url, ref: "e1", warning: null },
    };
  };

  const cdp = {
    sent: [],
    events,
    async send(tabId, method, params = {}) {
      const expr = String(params.expression ?? "");
      const type = expr.includes("innerWidth")
        ? "viewport"
        : expr.includes("createElement")
          ? "rect-add"
          : expr.includes("data-oc-mask-rect")
            ? "rect-remove"
            : expr.includes("marked")
              ? "sel-add"
              : expr.includes("data-oc-mask-tokens")
                ? "sel-remove"
                : "eval";
      events.push({ type, expr });
      this.sent.push({ tabId, method, params });
      if (type === "viewport") return { result: { value: { ...viewport } } };
      return { result: { value: { count: 1 } } };
    },
  };

  function register(overrides = {}) {
    const TOOLS = new Map();
    const store = createVisualStore({ area, ...storeOptions, ...overrides });
    const visual = registerVisualTools(TOOLS, {
      requireTab: async () => 1,
      captureScreenshot,
      cdp,
      visualStore: store,
    });
    const call = (args) =>
      TOOLS.get("visual_diff")({ tabId: 1, settleDelayMs: 0, settleAttempts: 1, ...args });
    return { TOOLS, store, visual, call };
  }

  const first = register();

  return {
    ...first,
    area,
    cdp,
    events,
    register,
    setColor: (c) => { current = c; },
    setSize: (s) => { size = s; },
    setUrl: (u) => { url = u; },
    failNextCapture: (n = 1) => { failCapture = n; },
  };
}

const types = (events) => events.map((e) => e.type);

test("baseline bytes + metadata persist in session storage and lazy-restore after restart", async () => {
  const v = setup();
  const cap = await v.call({ action: "capture", name: "hero", __clientId: "c1" });
  assert.equal(cap.data.persisted, true);

  const keys = [...v.area.map.keys()];
  assert.equal(keys.length, 1);
  assert.ok(keys[0].startsWith(VISUAL_STORAGE_PREFIX));
  assert.match(keys[0], /c1/, "key includes clientId");
  assert.match(keys[0], /hero/, "key includes name");
  assert.match(keys[0], /:1:/, "key includes tabId");

  const restarted = v.register();
  assert.equal(restarted.store.status().loaded, false, "restore is lazy");
  const list = await restarted.call({ action: "list", __clientId: "c1" });
  assert.equal(restarted.store.status().loaded, true, "first visual call restores");
  assert.equal(list.data.count, 1);
  assert.equal(list.data.storage.provider, "chrome.storage.session");

  const cmp = await restarted.call({ action: "compare", name: "hero", __clientId: "c1" });
  assert.equal(cmp.data.identical, true);
  assert.equal(cmp.data.fingerprintBefore, cap.data.fingerprint);
});

test("list responses carry metadata only, before and after restore", async () => {
  const v = setup();
  await v.call({ action: "capture", name: "meta", __clientId: "c1" });
  const fresh = await v.call({ action: "list", __clientId: "c1" });
  const restarted = v.register();
  const restored = await restarted.call({ action: "list", __clientId: "c1" });

  for (const res of [fresh, restored]) {
    assert.equal(res.data.count, 1);
    const item = res.data.baselines[0];
    for (const forbidden of ["bytes", "png", "base64", "decoded", "data"]) {
      assert.ok(!(forbidden in item), `list leaked ${forbidden}`);
    }
    assert.equal(typeof item.fingerprint, "string");
    assert.equal(item.width, 2);
    assert.equal(item.height, 2);
  }
  for (const item of await restarted.visual.listAll()) {
    for (const forbidden of ["bytes", "png", "base64", "decoded", "data"]) {
      assert.ok(!(forbidden in item), `popup list leaked ${forbidden}`);
    }
  }
});

test("per-item budget rejects explicitly and stores nothing", async () => {
  const v = setup({ storeOptions: { maxItemBytes: 64 } });
  await assert.rejects(
    () => v.call({ action: "capture", name: "big", __clientId: "c1" }),
    (e) => e.code === "E_UNSUPPORTED" && /baseline/.test(e.message) && /64/.test(e.message),
  );
  assert.equal(v.area.map.size, 0);
  assert.equal((await v.call({ action: "list", __clientId: "c1" })).data.count, 0);
});

test("storage.session quota failure is explicit, not a silent success", async () => {
  const v = setup();
  v.area.failSet = true;
  await assert.rejects(
    () => v.call({ action: "capture", name: "quota", __clientId: "c1" }),
    (e) => e.code === "E_UNSUPPORTED" && /storage\.session/.test(e.message),
  );
  assert.equal(v.area.map.size, 0);
  assert.equal((await v.call({ action: "list", __clientId: "c1" })).data.count, 0);
});

test("oldest baseline is evicted when the total budget would overflow", async () => {
  const v = setup();
  await v.call({ action: "capture", name: "one", __clientId: "c1" });
  const oneBytes = v.store.status().bytes;
  assert.ok(oneBytes > 0);

  // Budget fits one item (+ a little slack), never two.
  const tight = v.register({ maxTotalBytes: oneBytes + 16 });
  const two = await tight.call({ action: "capture", name: "two", __clientId: "c1" });
  assert.ok(two.data.evicted.includes("one"), `expected one evicted, got ${two.data.evicted}`);
  const names = (await tight.call({ action: "list", __clientId: "c1" })).data.baselines.map((b) => b.name);
  assert.deepEqual(names, ["two"]);
  assert.equal([...v.area.map.keys()].length, 1, "eviction also removes the stored key");

  const restarted = v.register();
  const after = await restarted.call({ action: "list", __clientId: "c1" });
  assert.deepEqual(after.data.baselines.map((b) => b.name), ["two"]);
});

test("maskRects are injected before capture and removed after success", async () => {
  const v = setup();
  const cap = await v.call({
    action: "capture",
    name: "rect",
    __clientId: "c1",
    maskRects: [{ x: 10, y: 20, width: 30, height: 40 }],
  });
  const seen = types(v.events);
  const add = seen.indexOf("rect-add");
  const shot = seen.indexOf("capture");
  const remove = seen.lastIndexOf("rect-remove");
  assert.ok(add >= 0, "overlay injected");
  assert.ok(add < shot, "overlay injected before capture");
  assert.ok(remove > shot, "overlay restored after capture");
  assert.deepEqual(cap.data.mask.rects, [{ x: 10, y: 20, width: 30, height: 40 }]);
  assert.equal(cap.data.mask.rectCount, 1);
});

test("maskRects are restored when the capture throws", async () => {
  const v = setup();
  v.failNextCapture(1);
  await assert.rejects(
    () =>
      v.call({
        action: "capture",
        name: "boom",
        __clientId: "c1",
        maskRects: [{ x: 0, y: 0, width: 5, height: 5 }],
      }),
    /capture boom/,
  );
  const seen = types(v.events);
  assert.ok(seen.includes("rect-add"));
  assert.equal(seen.at(-1), "rect-remove", "finally restored the overlay");
});

test("maskRects clamp to the viewport", async () => {
  const v = setup();
  const cap = await v.call({
    action: "capture",
    name: "clamp",
    __clientId: "c1",
    maskRects: [
      { x: -10, y: -20, width: 100, height: 200 },
      { x: 1000, y: 700, width: 100, height: 100 },
    ],
  });
  assert.deepEqual(cap.data.mask.rects, [
    { x: 0, y: 0, width: 90, height: 180 },
    { x: 1000, y: 700, width: 24, height: 68 },
  ]);
  assert.equal(cap.data.mask.rectCount, 2);
});

test("maskRects validation: bounds, shape, and off-viewport", async () => {
  const v = setup();
  const bad = [
    { label: "not-an-array", rects: "#hero" },
    { label: "too-many", rects: Array.from({ length: 21 }, () => ({ x: 0, y: 0, width: 1, height: 1 })) },
    { label: "zero-width", rects: [{ x: 0, y: 0, width: 0, height: 5 }] },
    { label: "nan", rects: [{ x: "a", y: 0, width: 5, height: 5 }] },
    { label: "off-viewport", rects: [{ x: 2000, y: 2000, width: 10, height: 10 }] },
  ];
  for (const item of bad) {
    await assert.rejects(
      () => v.call({ action: "capture", name: item.label, __clientId: "c1", maskRects: item.rects }),
      (e) => e.code === "E_BAD_ARGS" && /maskRects/.test(e.message),
      item.label,
    );
  }
  assert.equal((await v.call({ action: "list", __clientId: "c1" })).data.count, 0);
});

test("compare reuses baseline maskRects and rejects a mismatch", async () => {
  const v = setup();
  const rects = [{ x: 4, y: 6, width: 12, height: 10 }];
  await v.call({ action: "capture", name: "same", __clientId: "c1", maskRects: rects });

  const before = types(v.events).filter((t) => t === "rect-add").length;
  const cmp = await v.call({ action: "compare", name: "same", __clientId: "c1" });
  assert.equal(cmp.data.identical, true);
  const after = types(v.events).filter((t) => t === "rect-add").length;
  assert.equal(after - before, 1, "compare injected the baseline rects");

  await assert.rejects(
    () =>
      v.call({
        action: "compare",
        name: "same",
        __clientId: "c1",
        maskRects: [{ x: 4, y: 6, width: 20, height: 10 }],
      }),
    (e) => e.code === "E_BAD_ARGS" && /maskRects/.test(e.message),
  );

  await v.call({ action: "capture", name: "plain", __clientId: "c1" });
  await assert.rejects(
    () => v.call({ action: "compare", name: "plain", __clientId: "c1", maskRects: rects }),
    (e) => e.code === "E_BAD_ARGS" && /maskRects/.test(e.message),
  );
});

test("compare accepts the same requested maskRects after viewport clamping", async () => {
  const v = setup();
  // Request deliberately overflows the viewport; baseline stores the request,
  // the overlay is clamped per capture, and the same request must still match.
  const rects = [{ x: -10, y: -5, width: 100, height: 50 }];
  await v.call({ action: "capture", name: "clip", __clientId: "c1", maskRects: rects });
  const cmp = await v.call({ action: "compare", name: "clip", __clientId: "c1", maskRects: rects });
  assert.equal(cmp.data.identical, true);
  assert.deepEqual(cmp.data.mask.rects, [{ x: 0, y: 0, width: 90, height: 45 }]);
});

test("maskSelectors and maskRects compose and both restore", async () => {
  const v = setup();
  await v.call({
    action: "capture",
    name: "both",
    __clientId: "c1",
    maskSelectors: ["#clock"],
    maskRects: [{ x: 1, y: 2, width: 3, height: 4 }],
  });
  const seen = types(v.events);
  assert.equal(seen.filter((t) => t === "sel-add").length, 1);
  assert.equal(seen.filter((t) => t === "sel-remove").length, 1);
  assert.equal(seen.filter((t) => t === "rect-add").length, 1);
  assert.equal(seen.filter((t) => t === "rect-remove").length, 1);
  assert.ok(seen.indexOf("rect-remove") < seen.indexOf("sel-remove"), "restored in reverse order");
});

test("clear removes baselines from storage as well as memory", async () => {
  const v = setup();
  await v.call({ action: "capture", name: "gone", __clientId: "c1" });
  const cleared = await v.call({ action: "clear", name: "gone", __clientId: "c1" });
  assert.equal(cleared.data.removed, 1);
  assert.equal(v.area.map.size, 0);
  const restarted = v.register();
  assert.equal((await restarted.call({ action: "list", __clientId: "c1" })).data.count, 0);
});
