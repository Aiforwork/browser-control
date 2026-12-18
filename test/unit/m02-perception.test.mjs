import test from "node:test";
import assert from "node:assert/strict";
import { checkElementActionability } from "../../lib/actionability.js";
import { SnapshotStore } from "../../lib/refs.js";
import { boxesFor, frameOffset } from "../../lib/ax.js";
import { waitForSettled } from "../../lib/settle.js";
import {
  computeSnapshotMerkleDiff,
  estimateTokens,
  fnv1a,
  splitRegions,
  verifyAndAlignElementActionability,
  buildActionabilityProbeExpression,
} from "../../lib/perception.js";
import { renderSnapshot } from "../../lib/snapshot.js";
import { actionability5 } from "../../lib/dom.js";

// ---------------------------------------------------------------- M02-U1
test("actionability: hidden, zero-size, transparent and pointer-events:none are rejected", () => {
  assert.equal(checkElementActionability({ w: 0, h: 20 }).reason, "zero_size");
  assert.equal(checkElementActionability({ w: 80, h: 30, style: { display: "none" } }).reason, "display_none");
  assert.equal(checkElementActionability({ w: 80, h: 30, style: { visibility: "hidden" } }).reason, "hidden");
  assert.equal(checkElementActionability({ w: 80, h: 30, style: { opacity: "0" } }).reason, "transparent");
  assert.equal(checkElementActionability({ w: 80, h: 30, style: { pointerEvents: "none" } }).reason, "pointer_events_none");
});

test("actionability: 5-point occlusion - blocked only when every point is covered", () => {
  const blocker = { tag: "div", id: "cookie", zIndex: "9999" };
  const covered = checkElementActionability({ w: 80, h: 30, hitTest: [false, false, false, false, false].map((f) => ({ free: f })), blocker });
  assert.equal(covered.actionable, false);
  assert.equal(covered.reason, "occluded");
  assert.deepEqual(covered.blocker, blocker);

  const partial = checkElementActionability({ w: 80, h: 30, hitTest: [{ free: true }, { free: false }, { free: false }, { free: false }, { free: false }] });
  assert.equal(partial.actionable, true);
  assert.equal(partial.hitFree, 1);
  assert.equal(partial.hitTotal, 5);

  const visible = checkElementActionability({ w: 80, h: 30, style: { display: "block", visibility: "visible", opacity: "1" } });
  assert.equal(visible.actionable, true);
});

test("verifyAndAlignElementActionability maps the in-page probe through the verifier", async () => {
  const probe = (value) => async (tabId, method, params) => {
    assert.equal(method, "Runtime.evaluate");
    assert.ok(String(params.expression).includes("elementsFromPoint"));
    return { result: { value } };
  };
  const ok = await verifyAndAlignElementActionability({
    tabId: 1,
    selector: "#go",
    sendCdp: probe({ found: true, scrolled: true, w: 90, h: 32, x: 10, y: 20, style: {}, hitTest: [{ free: true }, { free: true }, { free: true }, { free: true }, { free: true }] }),
  });
  assert.equal(ok.actionable, true);
  assert.equal(ok.scrolled, true);

  const blocked = await verifyAndAlignElementActionability({
    tabId: 1,
    selector: "#go",
    sendCdp: probe({ found: true, w: 90, h: 32, x: 0, y: 0, style: {}, hitTest: [{ free: false }, { free: false }], blocker: { tag: "div" } }),
  });
  assert.equal(blocked.reason, "occluded");

  const missing = await verifyAndAlignElementActionability({ tabId: 1, selector: "#nope", sendCdp: probe({ found: false }) });
  assert.equal(missing.reason, "not_found");
  assert.equal((await verifyAndAlignElementActionability({})).reason, "bad_args");
  assert.ok(buildActionabilityProbeExpression("#x", { autoScroll: false }).includes("false &&"));
});

// ---------------------------------------------------------------- M02-U2
const mk = (n, label = "item") => Array.from({ length: n }, (_, i) => ({ role: "button", name: `${label} ${i}`, ref: `e${i + 1}` }));

test("Generation Guard: explicit stale generation and g<N>: prefixed refs throw E_STALE_REF", () => {
  const store = new SnapshotStore();
  store.set("c1", 1, { url: "u", entries: [{ role: "button", name: "Go", backendNodeId: 5 }] });
  const g1 = store.get("c1", 1).generation;
  store.set("c1", 1, { url: "u", entries: [{ role: "button", name: "Go", backendNodeId: 5 }] });
  const g2 = store.get("c1", 1).generation;
  assert.equal(g2, g1 + 1);

  assert.throws(() => store.resolve("c1", 1, { ref: "e5", generation: g1 }), (e) => e.code === "E_STALE_REF");
  assert.throws(() => store.resolve("c1", 1, { ref: `g${g1}:e5` }), (e) => e.code === "E_STALE_REF");
  // current generation resolves normally
  assert.equal(store.resolve("c1", 1, { ref: "e5", generation: g2 }).entry.name, "Go");
  // contract kept: plain unknown ref is still REF_NOT_FOUND (retry.js remaps on it)
  assert.throws(() => store.resolve("c1", 1, { ref: "e999" }), (e) => e.code === "E_REF_NOT_FOUND");
});

test("Merkle diff: one-node edit -> diff mode with unchanged regions collapsed", () => {
  const regions = (label) => [
    { role: "navigation", name: "Sidebar" }, ...mk(20, "nav"),
    { role: "main", name: label }, ...mk(20, "row"),
  ];
  const prev = regions("Content");
  const next = regions("Content");
  next[25] = { ...next[25], name: "row EDITED" };
  const r = computeSnapshotMerkleDiff(prev, next, { tier: "FULL" });
  assert.equal(r.mode, "diff");
  assert.match(r.text, /= navigation "Sidebar" \[merkle=0x[0-9a-f]+, 21 nodes unchanged\]/);
  assert.match(r.text, /~ main "Content"/);
  assert.ok(r.text.includes("row EDITED"));
  assert.ok(!r.text.includes("nav 3"), "unchanged region contents must be omitted");
  assert.ok(r.stats.unchanged >= 21);
});

test("Merkle diff: navigation-sized change or first snapshot falls back to full", () => {
  const a = [{ role: "main", name: "A" }, ...mk(30, "a")];
  const b = [{ role: "main", name: "B" }, ...mk(30, "b")];
  assert.equal(computeSnapshotMerkleDiff(a, b).mode, "full");
  assert.equal(computeSnapshotMerkleDiff(null, b).mode, "full");
  assert.equal(computeSnapshotMerkleDiff(b, b).mode, "diff");
});

test("ContextCraft tiers: TREE < SIGS < SKEL < FULL token cost", () => {
  const entries = [
    { role: "navigation", name: "Top" },
    ...Array.from({ length: 40 }, (_, i) => ({ role: i % 3 ? "button" : "link", name: `Action number ${i} with a fairly long label`, ref: `e${i}`, value: "v".repeat(30), flags: "focusable" })),
    { role: "main", name: "Body" },
    ...Array.from({ length: 40 }, (_, i) => ({ role: "text", name: `Paragraph ${i} lorem ipsum dolor sit amet consectetur`, ref: `t${i}` })),
  ];
  const cost = (tier) => estimateTokens(computeSnapshotMerkleDiff(null, entries, { tier }).text);
  const [tree, sigs, skel, full] = ["TREE", "SIGS", "SKEL", "FULL"].map(cost);
  assert.ok(tree < sigs, `TREE ${tree} < SIGS ${sigs}`);
  assert.ok(sigs < skel, `SIGS ${sigs} < SKEL ${skel}`);
  assert.ok(skel <= full, `SKEL ${skel} <= FULL ${full}`);
  assert.ok(tree <= full * 0.1, "TREE should be >= 90% cheaper than FULL");
});

test("fnv1a / splitRegions are deterministic", () => {
  assert.equal(fnv1a("abc"), fnv1a("abc"));
  assert.notEqual(fnv1a("abc"), fnv1a("abd"));
  assert.equal(splitRegions([{ role: "navigation", name: "N" }, { role: "button", name: "x" }, { role: "main", name: "M" }, { role: "link", name: "y" }]).length, 2);
});

// ---------------------------------------------------------------- M02-U3
function fakeFrameCdp({ ownerBox = [120, 80, 520, 80, 520, 380, 120, 380], childBox = [10, 20, 60, 20, 60, 50, 10, 50] } = {}) {
  return {
    frameSession: (_t, alias) => (alias === "f1" ? { alias: "f1", sessionId: "S1", targetId: "FRAME1" } : null),
    send: async (_t, method, params, opts = {}) => {
      if (method === "DOM.getFrameOwner") return { backendNodeId: 777 };
      if (method === "DOM.getBoxModel") {
        if (opts.sessionId === "S1") return { model: { border: childBox } };
        return { model: { content: ownerBox, border: ownerBox } };
      }
      return {};
    },
  };
}

test("OOPIF coordinate translation: child-frame boxes are shifted by the iframe owner offset", async () => {
  const cdp = fakeFrameCdp();
  assert.deepEqual(await frameOffset(cdp, 1, "f1"), { x: 120, y: 80 });
  assert.deepEqual(await frameOffset(cdp, 1, null), { x: 0, y: 0 });

  const entries = [
    { ref: "f1e9", frame: "f1", backendNodeId: 9 },
    { ref: "e3", frame: null, backendNodeId: 3 },
  ];
  const boxes = await boxesFor(cdp, 1, entries);
  // child local (10,20) + frame offset (120,80)
  assert.deepEqual(boxes.get("f1e9"), { x: 130, y: 100, w: 50, h: 30 });
  // main-frame element keeps its own coordinates (owner box is the mocked main box here)
  assert.equal(boxes.get("e3").x, 120);
});

test("frameOffset degrades to 0,0 when CDP lacks DOM.getFrameOwner", async () => {
  const cdp = { frameSession: () => ({ alias: "f1", sessionId: "S", targetId: "T" }), send: async () => { throw new Error("nope"); } };
  assert.deepEqual(await frameOffset(cdp, 1, "f1"), { x: 0, y: 0 });
});

// ---------------------------------------------------------------- M02-U4
test("settle reports domSeqDelta and refuses to settle while domSeq keeps moving", async () => {
  let seq = 0;
  const moving = {
    send: async () => ({ result: { value: "complete|https://a.test/|10|100" } }),
    inflightCount: () => 0,
    domSeq: () => seq++,
  };
  await assert.rejects(
    () => waitForSettled(moving, 1, { timeoutMs: 300, quietMs: 60, pollMs: 20 }),
    (e) => e.code === "E_TIMEOUT",
  );

  let s2 = 5;
  const calm = {
    send: async () => ({ result: { value: "complete|https://a.test/|10|100" } }),
    inflightCount: () => 0,
    domSeq: () => s2,
  };
  const r = await waitForSettled(calm, 1, { timeoutMs: 1000, quietMs: 60, pollMs: 20 });
  assert.equal(r.stable, true);
  assert.equal(r.domSeqDelta, 0);
});

// ---------------------------------------------------------------- M02 runtime
test("runtime actionability5 probes 5 points and reports occlusion", async () => {
  const sent = [];
  const cdp = {
    send: async (_tab, method) => {
      sent.push(method);
      if (method === "DOM.resolveNode") return { object: { objectId: "obj-1" } };
      if (method === "Runtime.callFunctionOn") {
        return {
          result: {
            value: {
              found: true, scrolled: false, w: 120, h: 40, x: 10, y: 20,
              style: { display: "block", visibility: "visible", opacity: "1", pointerEvents: "auto" },
              hitTest: [{ free: false }, { free: false }, { free: false }, { free: false }, { free: false }],
              blocker: { tag: "div", id: "modal", className: "overlay", zIndex: "999" },
            },
          },
        };
      }
      return {};
    },
  };
  const r = await actionability5(cdp, 1, 5);
  assert.equal(r.ok, true);
  assert.equal(r.actionable, false);
  assert.equal(r.reason, "occluded");
  assert.equal(r.hitFree, 0);
  assert.equal(r.hitTotal, 5);
  assert.equal(r.blocker.id, "modal");
  assert.ok(sent.includes("Runtime.releaseObject"));
});

test("runtime snapshot diff includes a Merkle region summary by default", () => {
  const prev = [
    { role: "navigation", name: "Sidebar", ref: "e1" },
    { role: "button", name: "Alpha", ref: "e2" },
    { role: "main", name: "Main", ref: "e3" },
    { role: "button", name: "Beta", ref: "e4" },
  ];
  const next = [
    { role: "navigation", name: "Sidebar", ref: "e1" },
    { role: "button", name: "Alpha", ref: "e2" },
    { role: "main", name: "Main", ref: "e3" },
    { role: "button", name: "Gamma", ref: "e4" },
  ];
  const out = renderSnapshot(next, {
    prev: { entries: prev, url: "https://example.test/", generation: 1, epoch: 1 },
    diff: true,
    url: "https://example.test/",
    generation: 2,
    epoch: 1,
    maxNodes: 100,
  });
  assert.equal(out.mode, "diff");
  assert.match(out.text, /Merkle:/);
  assert.ok(out.merkle);
  assert.equal(out.merkle.mode, "diff");
  assert.ok(out.merkle.stats.total >= 4);
});
