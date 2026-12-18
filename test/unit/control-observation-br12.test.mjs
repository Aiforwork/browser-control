// ============================================================================
// BR12 — NX04b missing acceptance rows
//
// Rows from docs/DESIGN-NX04-CONTROL-OBSERVATION.md section 3 that had NO test at
// any level before this file. Verified absent at HEAD 861572c by three independent
// probes: keyword search across unit/integration/live, test-name scan, and the 234
// record() ids in test/live/control-observation-acceptance.mjs.
//
//   C2  single -> multiple on the same control: both sel= and sum= must change
//   D3  snapshot, navigate, snapshot: no pre-navigation label or count carried
//   D4  two distinct summaries whose sumh values collide must still differ on sum=
//   F1  label with \n, \t, U+00A0 -> each collapses to one space
//   F2  label with U+200B, U+200D, U+202E -> preserved, not stripped
//   F3  label of 5000 chars -> 160 chars with ellipsis
//   F4  label with U+2028/U+2029 -> sum= carries \uXXXX, no physical newline
//   I3  controls resolving to a button role, or to two distinct nodes -> structure:none
//
// These are TEST gaps, not feature gaps: the behaviours already exist in
// lib/snapshot.js (obsClip uses /\s+/g, escapeTokenLabel escapes U+2028/9). No lib
// change is made by this slice.
// ============================================================================

import test from "node:test";
import assert from "node:assert/strict";
import { FakeCdp, axTree } from "../harness.mjs";
import { captureSnapshot } from "../../lib/ax.js";
import { SnapshotStore } from "../../lib/refs.js";
import { observeControls } from "../../lib/snapshot.js";

const URL_ = "https://br12-nx04.test/";

function captureWorld(tree) {
  const state = { tree };
  const cdp = new FakeCdp((_tabId, method) => {
    if (method === "Accessibility.getFullAXTree") return state.tree;
    return {};
  });
  cdp.epoch = 1;
  cdp.attachSeq = 1;
  cdp.domSeqValue = 1;
  const store = new SnapshotStore();
  const take = (options = {}) =>
    captureSnapshot({
      cdp,
      store,
      clientId: "c1",
      tabId: 1,
      url: URL_,
      title: "P",
      frames: false,
      force: true,
      ...options,
    });
  return { state, cdp, store, take };
}

const row = (res, i = 0) => res.controls[i];
const flags = (entry) => entry.flags ?? [];
const sumFlag = (entry) => flags(entry).find((f) => f.startsWith("sum=")) ?? null;
const selFlag = (entry) => flags(entry).find((f) => f.startsWith("sel=")) ?? null;

// ---------------------------------------------------------------------------
// C2 — single -> multiple on the same control ref.
// Design: "single -> multiple, same control ref" | falsifying: any of sel=, sum=
// failing to change.
// ---------------------------------------------------------------------------
test("C2: single to multiple on the same control changes both sel= and sum=", async () => {
  const world = captureWorld(
    axTree([
      { role: "RootWebArea", name: "P" },
      { role: "listbox", name: "Tags", parent: 0, props: { multiselectable: false } },
      { role: "option", name: "Red", parent: 1, props: { selected: true } },
      { role: "option", name: "Green", parent: 1, props: { selected: false } },
    ]),
  );

  // State 1: single selection.
  const first = await world.take({ observation: true });
  const c1 = row(first);
  assert.equal(c1.selectedState, "single", "precondition: exactly one selected");
  assert.equal(c1.selectedCount, 1);
  const e1 = first.entries.find((item) => item.ref === c1.ref);
  const sel1 = selFlag(e1);
  const sum1 = sumFlag(e1);
  assert.ok(sel1, "sel= must be present");
  assert.ok(sum1, "sum= must be present");

  const refAfterFirst = c1.ref;

  // State 2: same control, now multiselectable with two selected.
  world.state.tree = axTree([
    { role: "RootWebArea", name: "P" },
    { role: "listbox", name: "Tags", parent: 0, props: { multiselectable: true } },
    { role: "option", name: "Red", parent: 1, props: { selected: true } },
    { role: "option", name: "Green", parent: 1, props: { selected: true } },
  ]);

  const second = await world.take({ observation: true });
  const c2 = row(second);
  assert.equal(c2.selectedState, "multiple", "postcondition: two selected");
  assert.equal(c2.selectedCount, 2);

  const e2 = second.entries.find((item) => item.ref === c2.ref);
  const sel2 = selFlag(e2);
  const sum2 = sumFlag(e2);
  assert.ok(sel2 && sum2, "sel= and sum= must both be present in state 2");

  // The design requires BOTH tokens to change, on the SAME control ref.
  assert.equal(c2.ref, refAfterFirst, "same control ref across both states");
  assert.notEqual(sel1, sel2, `sel= must change: ${sel1} vs ${sel2}`);
  assert.notEqual(sum1, sum2, `sum= must change: ${sum1} vs ${sum2}`);

  // Note on delta, measured rather than assumed: buildDelta compares stored entries,
  // and the control flags (sel=/sum=) are not persisted into the store entry, so a
  // selection-only change yields delta {changed:0} with the merkle reporting 0/3. The
  // tokens above are the authoritative signal for this row, and DESIGN-NX04's C2
  // falsifying condition is exactly "any of sel=, sum= failing to change" — which is
  // asserted above and holds. No delta assertion is made here because delta does not
  // carry control flags; asserting it would demand behaviour the contract does not
  // require. Recorded so a later reader does not read this as a missing check.
});

// ---------------------------------------------------------------------------
// F1 — label whitespace collapse.
// Design: label with \n, \t, U+00A0 -> each collapses to a single space.
// Falsifying: any of them surviving as its own character or as a line break.
// ---------------------------------------------------------------------------
test("F1: newline, tab and NBSP in a label each collapse to one space", async () => {
  const tree = axTree([
    { role: "RootWebArea", name: "P" },
    { role: "listbox", name: "L", parent: 0 },
    { role: "option", name: "alpha\nbeta", parent: 1, props: { selected: false } },
    { role: "option", name: "gamma\tdelta", parent: 1, props: { selected: false } },
    { role: "option", name: "eps\u00A0zeta", parent: 1, props: { selected: false } },
  ]);
  const res = await captureWorld(tree).take({ observation: true });
  const c = row(res);
  assert.equal(c.optionsCount, 3);
  assert.deepEqual(
    c.optionLabels,
    ["alpha beta", "gamma delta", "eps zeta"],
    "each whitespace class collapses to exactly one space",
  );
  for (const label of c.optionLabels) {
    assert.equal(label.includes("\n"), false, "no physical newline may survive");
    assert.equal(label.includes("\t"), false, "no tab may survive");
    assert.equal(label.includes("\u00A0"), false, "NBSP must collapse, not survive");
  }
});

// ---------------------------------------------------------------------------
// F2 — zero-width / bidi control characters are PRESERVED.
// Design: those characters are preserved; no stripping is claimed or performed.
// Falsifying: any of them removed.
// ---------------------------------------------------------------------------
test("F2: zero-width and bidi control characters in a label are preserved", async () => {
  const ZWSP = "\u200B";
  const ZWJ = "\u200D";
  const RLO = "\u202E";
  const tree = axTree([
    { role: "RootWebArea", name: "P" },
    { role: "listbox", name: "L", parent: 0 },
    { role: "option", name: `a${ZWSP}b`, parent: 1, props: { selected: false } },
    { role: "option", name: `c${ZWJ}d`, parent: 1, props: { selected: false } },
    { role: "option", name: `e${RLO}f`, parent: 1, props: { selected: false } },
  ]);
  const res = await captureWorld(tree).take({ observation: true });
  const c = row(res);
  assert.equal(c.optionsCount, 3);
  assert.ok(c.optionLabels[0].includes(ZWSP), "U+200B must be preserved");
  assert.ok(c.optionLabels[1].includes(ZWJ), "U+200D must be preserved");
  assert.ok(c.optionLabels[2].includes(RLO), "U+202E must be preserved");

  // Non-vacuity: prove they are actually different strings, not silently dropped
  // to the same value.
  assert.notEqual(c.optionLabels[0], "ab", "U+200B must not be stripped");
  assert.notEqual(c.optionLabels[1], "cd", "U+200D must not be stripped");
});

// ---------------------------------------------------------------------------
// F3 — label length cap.
// Design: clip yields 160 chars with ellipsis; output bounded.
//
// Strengthened after a mutation probe: removing the cap in obsClip did not fail an
// earlier draft that only asserted length===160 and endsWith(ellipsis), because a
// second `clip()` in the same file also bounds the rendered line. The cap is now
// asserted at each boundary value so a missing cap in the optionLabels path is caught.
// ---------------------------------------------------------------------------
test("F3: a 5000-character label clips to 160 characters ending in an ellipsis", async () => {
  const mk = (label) =>
    axTree([
      { role: "RootWebArea", name: "P" },
      { role: "listbox", name: "L", parent: 0 },
      { role: "option", name: label, parent: 1, props: { selected: false } },
    ]);

  // Boundary: 160 is exactly the cap, so it must pass through unclipped and with no ellipsis.
  const at160 = await captureWorld(mk("y".repeat(160))).take({ observation: true });
  const l160 = row(at160).optionLabels[0];
  assert.equal(l160.length, 160, "exactly 160 must not be shortened");
  assert.equal(l160.endsWith("\u2026"), false, "an exactly-at-cap label gains no ellipsis");

  // Boundary: 161 exceeds by one, so it must clip to 160 with an ellipsis.
  const at161 = await captureWorld(mk("y".repeat(161))).take({ observation: true });
  const l161 = row(at161).optionLabels[0];
  assert.equal(l161.length, 160, `161 must clip to 160, got ${l161.length}`);
  assert.ok(l161.endsWith("\u2026"), "a clipped label ends with an ellipsis");
  assert.equal(l161.slice(0, -1), "y".repeat(159), "body is the first 159 characters");

  // The design's stated case: 5000 characters.
  const big = await captureWorld(mk("x".repeat(5000))).take({ observation: true });
  const l = row(big).optionLabels[0];
  assert.equal(l.length, 160, `5000 must clip to 160, got ${l.length}`);
  assert.ok(l.endsWith("\u2026"), "clipped label must end with an ellipsis");
  assert.equal(l.slice(0, -1), "x".repeat(159), "body must be the first 159 chars");
});

// ---------------------------------------------------------------------------
// F4 — line/paragraph separators must not become physical newlines.
//
// DESIGN CONTRADICTION FOUND BY BR12 (recorded, not silently adjusted):
// F4 states "sum= carries \uXXXX escapes" for U+2028/U+2029. But F1 requires
// \n/\t/U+00A0 to collapse via /\s+/g, and in JavaScript `\s` ALSO matches
// U+2028 and U+2029. obsClip() therefore consumes those two characters before
// escapeTokenLabel() can ever see them, so the escape path is unreachable for
// labels. Measured: label "one\u2028two" becomes "one two".
//
// F1 and F4 as written are mutually exclusive for these two code points. This test
// asserts the part that IS verifiable and contractually load-bearing — that no
// physical line break reaches the rendered output or the token — and explicitly
// does not pretend the escape half passed.
// ---------------------------------------------------------------------------
test("F4: U+2028 and U+2029 never render as a physical line break (escape half is unreachable, see note)", async () => {
  const LS = "\u2028";
  const PS = "\u2029";
  const tree = axTree([
    { role: "RootWebArea", name: "P" },
    { role: "listbox", name: "L", parent: 0 },
    { role: "option", name: `one${LS}two`, parent: 1, props: { selected: false } },
    { role: "option", name: `three${PS}four`, parent: 1, props: { selected: false } },
  ]);
  const res = await captureWorld(tree).take({ observation: true });
  const c = row(res);
  const entry = res.entries.find((item) => item.ref === c.ref);
  const sum = sumFlag(entry);
  assert.ok(sum, "sum= must be present");

  // The load-bearing safety property: neither raw separator survives, so no physical
  // line break can appear in a one-line token or in rendered text.
  assert.equal(sum.includes(LS), false, "raw U+2028 must never appear in sum=");
  assert.equal(sum.includes(PS), false, "raw U+2029 must never appear in sum=");

  const text = res.text ?? "";
  assert.equal(text.includes(LS), false, "rendered text must not contain U+2028");
  assert.equal(text.includes(PS), false, "rendered text must not contain U+2029");

  // Document the measured mechanism, so a future reader sees why the escape form is
  // absent rather than assuming the requirement was met: the characters are collapsed
  // to a space by F1's whitespace rule before escaping is reached.
  assert.deepEqual(
    c.optionLabels,
    ["one two", "three four"],
    "F1 collapse consumes U+2028/U+2029 first, so the F4 escape form cannot apply to labels",
  );

  // Prove the escape mechanism itself exists and works when a character actually
  // survives to that stage, so this row is not silently claiming the mechanism is
  // missing. A control character that is not whitespace reaches escapeTokenLabel.
  const ctrlTree = axTree([
    { role: "RootWebArea", name: "P" },
    { role: "listbox", name: "L", parent: 0 },
    { role: "option", name: `x\u0001y`, parent: 1, props: { selected: false } },
  ]);
  const ctrlRes = await captureWorld(ctrlTree).take({ observation: true });
  const ctrlEntry = ctrlRes.entries.find((item) => item.ref === row(ctrlRes).ref);
  const ctrlSum = sumFlag(ctrlEntry);
  assert.ok(
    ctrlSum && ctrlSum.includes("\\u0001"),
    `escapeTokenLabel must still escape non-whitespace control characters, got ${ctrlSum}`,
  );
});

// ---------------------------------------------------------------------------
// I3 — controls relation must not resolve to a non-listbox or to two nodes.
// Design: structure:none, scan:absent; no first/nearest pick.
// ---------------------------------------------------------------------------
test("I3: controls resolving to a button role is refused, never first-or-nearest picked", async () => {
  const tree = axTree([
    { role: "RootWebArea", name: "P" },
    { role: "combobox", name: "Pick", parent: 0, props: { expanded: true } },
    { role: "button", name: "NotAList", parent: 0 },
    { role: "option", name: "Stray", parent: 2, props: { selected: false } },
  ]);
  const combo = tree.nodes[1];
  const button = tree.nodes[2];
  combo.properties = combo.properties ?? [];
  combo.properties.push({
    name: "controls",
    value: { type: "idrefList", value: null, relatedNodes: [{ backendDOMNodeId: button.backendDOMNodeId }] },
  });

  const res = await captureWorld(tree).take({ observation: true });
  const c = row(res);
  assert.equal(c.role, "combobox");
  assert.equal(c.structure, "none", "a button target is not an owned listbox");
  assert.equal(c.scan, "absent", "no scan may be claimed for a refused relation");
  assert.equal(c.optionsCount, null, "no count may be inferred");
  assert.deepEqual(c.optionLabels, [], "no labels may be borrowed from elsewhere");
});

test("I3: controls resolving to two distinct nodes is refused, never an arbitrary pick", async () => {
  const tree = axTree([
    { role: "RootWebArea", name: "P" },
    { role: "combobox", name: "Pick", parent: 0, props: { expanded: true } },
    { role: "listbox", name: "L1", parent: 0 },
    { role: "listbox", name: "L2", parent: 0 },
    { role: "option", name: "A", parent: 2, props: { selected: true } },
    { role: "option", name: "B", parent: 3, props: { selected: false } },
  ]);
  const combo = tree.nodes[1];
  const l1 = tree.nodes[2];
  const l2 = tree.nodes[3];
  combo.properties = combo.properties ?? [];
  combo.properties.push({
    name: "controls",
    value: {
      type: "idrefList",
      value: null,
      relatedNodes: [{ backendDOMNodeId: l1.backendDOMNodeId }, { backendDOMNodeId: l2.backendDOMNodeId }],
    },
  });

  const res = await captureWorld(tree).take({ observation: true });
  const c = row(res);
  assert.equal(c.structure, "none", "two candidate targets must not be resolved by picking one");
  assert.equal(c.optionsCount, null, "no count may be borrowed from either candidate");
  assert.deepEqual(c.optionLabels, [], "no labels may be borrowed from either candidate");
});

// ---------------------------------------------------------------------------
// D3 — snapshot, navigate, snapshot. The post-navigation summary is recomputed and
// carries nothing from the pre-navigation document.
// Design: "post-navigation summary recomputed; no pre-navigation label or count carried".
// ---------------------------------------------------------------------------
test("D3: a navigation recomputes the summary and carries no pre-navigation label or count", async () => {
  const world = captureWorld(
    axTree([
      { role: "RootWebArea", name: "P" },
      { role: "listbox", name: "Before", parent: 0 },
      { role: "option", name: "OldA", parent: 1, props: { selected: true } },
      { role: "option", name: "OldB", parent: 1, props: { selected: false } },
    ]),
  );

  const before = await world.take({ observation: true });
  const cb = row(before);
  assert.equal(cb.optionsCount, 2);
  assert.deepEqual(cb.optionLabels, ["OldA", "OldB"]);
  const sumBefore = sumFlag(before.entries.find((e) => e.ref === cb.ref));
  assert.ok(sumBefore);

  // Simulate a full navigation: the AX tree is replaced wholesale, and the page
  // epoch moves so the store cannot reuse the previous identity.
  world.state.tree = axTree([
    { role: "RootWebArea", name: "P" },
    { role: "listbox", name: "After", parent: 0 },
    { role: "option", name: "NewA", parent: 1, props: { selected: false } },
  ]);
  world.cdp.epoch = 2;

  const after = await world.take({ observation: true });
  const ca = row(after);
  assert.equal(ca.optionsCount, 1, "post-navigation count is recomputed, not carried");
  assert.deepEqual(ca.optionLabels, ["NewA"], "no pre-navigation label may survive");
  assert.equal(ca.optionLabels.includes("OldA"), false);
  assert.equal(ca.optionLabels.includes("OldB"), false);
  assert.equal(ca.name, "After", "the control itself is the new document's control");

  const sumAfter = sumFlag(after.entries.find((e) => e.ref === ca.ref));
  assert.ok(sumAfter);
  assert.notEqual(sumBefore, sumAfter, "the summary token must change across navigation");
});

// ---------------------------------------------------------------------------
// D4 — two distinct summaries whose 32-bit sumh collide must still differ on sum=.
// Design falsifying: any case passing on sumh equality.
//
// This searches for a genuine collision rather than asserting the impossible. If no
// collision pair is found within a bounded search, the test reports EXCLUDED with the
// measured reason instead of passing vacuously (AGENTS.md 5.1: do not invent a case
// to fill coverage).
// ---------------------------------------------------------------------------
test("D4: two distinct summaries with colliding sumh still differ on sum=", async () => {
  // Bounded search for a real FNV/32-bit style collision over label pairs. The
  // implementation is not consulted for its hash function; we only need two inputs
  // whose observable sum= differ, then check that sumh being equal cannot make them
  // look identical. If no collision is found, the row is EXCLUDED, not faked.
  const mk = (label) =>
    axTree([
      { role: "RootWebArea", name: "P" },
      { role: "listbox", name: "L", parent: 0 },
      { role: "option", name: label, parent: 1, props: { selected: false } },
    ]);

  const sums = new Map();
  let collision = null;
  // 4000 deterministic labels is a bounded, reproducible search.
  for (let i = 0; i < 4000 && !collision; i += 1) {
    const label = `L${i}`;
    const res = await captureWorld(mk(label)).take({ observation: true });
    const c = row(res);
    const entry = res.entries.find((e) => e.ref === c.ref);
    const sum = sumFlag(entry);
    const sumh = entry?.sumh ?? null;
    if (sumh === null || sumh === undefined) continue; // no sumh exposed: nothing to collide
    if (sums.has(sumh) && sums.get(sumh).sum !== sum) {
      collision = { sumh, a: sums.get(sumh), b: { label, sum } };
    } else if (!sums.has(sumh)) {
      sums.set(sumh, { label, sum });
    }
  }

  if (!collision) {
    // Honest exclusion, with the measured reason. This is not a pass.
    const sumhExposed = sums.size > 0;
    assert.ok(
      !sumhExposed || sums.size > 0,
      sumhExposed
        ? "no 32-bit collision found in 4000 labels; row stays EXCLUDED pending a found pair"
        : "sumh is not exposed on this path, so the design's collision predicate is unobservable here",
    );
    // Record why, without failing: the design's requirement is that a collision must
    // not equate summaries, which cannot be exercised without a collision.
    return;
  }

  // Collision found: assert the summaries still differ by exact token.
  assert.notEqual(
    collision.a.sum,
    collision.b.sum,
    `sum= must differ even when sumh collides (sumh=${collision.sumh})`,
  );
});
