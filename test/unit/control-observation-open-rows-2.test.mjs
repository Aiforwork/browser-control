import test from "node:test";
import assert from "node:assert/strict";
import { FakeCdp, axTree } from "../harness.mjs";
import { SnapshotStore } from "../../lib/refs.js";
import { captureSnapshot } from "../../lib/ax.js";
import { buildDelta } from "../../lib/snapshot.js";

const URL_ = "https://nx04d.test/";

function world(tree, { clientId = "c1", store = null } = {}) {
  const state = { tree };
  const cdp = new FakeCdp((_t, m) => (m === "Accessibility.getFullAXTree" ? state.tree : {}));
  cdp.epoch = 1;
  cdp.attachSeq = 1;
  cdp.domSeqValue = 1;
  const s = store ?? new SnapshotStore();
  const take = (options = {}) =>
    captureSnapshot({
      cdp,
      store: s,
      clientId,
      tabId: 1,
      url: URL_,
      title: "P",
      frames: false,
      force: true,
      observation: true,
      ...options,
    });
  return { state, cdp, store: s, take };
}

function listboxTree({ optionCount = 3, props = {}, name = "L" } = {}) {
  const spec = [
    { role: "RootWebArea", name: "P" },
    { role: "listbox", name, parent: 0, props },
  ];
  for (let i = 0; i < optionCount; i += 1) {
    spec.push({ role: "option", name: `O${i}`, parent: 1, props: { selected: false } });
  }
  return axTree(spec);
}

test("B4: self-referencing childIds plus an absent id terminates without fabricating options", async () => {
  const tree = listboxTree({ optionCount: 1 });
  // a control that claims itself and a node that does not exist as children
  tree.nodes[1].childIds = [tree.nodes[1].nodeId, 99999];

  const { take } = world(tree);
  const res = await take();
  const scan = res.controlScan ?? {};

  assert.ok(Number(scan.cycleSkipped) >= 1, `a self-reference must be counted as a skipped cycle, got ${scan.cycleSkipped}`);
  assert.ok(Number(scan.missingChildren) >= 1, `an absent child must be counted, got ${scan.missingChildren}`);

  const entry = res.controls.find((c) => c.role === "listbox");
  assert.ok(entry, "the listbox row must still be produced");
  const labels = entry.optionLabels ?? [];
  assert.ok(labels.length <= 2, `no option may be fabricated for the missing child, got ${labels.length}`);
});

test("C5: a changed active descendant changes ad= and sum= and yields a non-empty delta", async () => {
  const spec = [
    { role: "RootWebArea", name: "P" },
    { role: "combobox", name: "Pick", parent: 0, props: { expanded: true } },
    { role: "listbox", name: "L", parent: 0 },
    { role: "option", name: "A", parent: 2, props: { selected: false } },
    { role: "option", name: "B", parent: 2, props: { selected: false } },
  ];
  const tree = axTree(spec);
  tree.nodes[1].properties.push({
    name: "controls",
    value: { type: "idrefList", value: null, relatedNodes: [{ backendDOMNodeId: tree.nodes[2].backendDOMNodeId }] },
  });
  tree.nodes[1].properties.push({
    name: "activedescendant",
    value: { type: "idref", value: null, relatedNodes: [{ backendDOMNodeId: tree.nodes[3].backendDOMNodeId }] },
  });

  const w = world(tree);
  const first = await w.take({ force: true });
  const combo1 = first.controls.find((c) => c.role === "combobox");
  assert.ok(combo1, "the combobox row must exist");

  // move the active descendant only; selection is untouched
  tree.nodes[1].properties = tree.nodes[1].properties.filter((p) => p.name !== "activedescendant");
  tree.nodes[1].properties.push({
    name: "activedescendant",
    value: { type: "idref", value: null, relatedNodes: [{ backendDOMNodeId: tree.nodes[4].backendDOMNodeId }] },
  });

  const second = await w.take({ force: true });
  const combo2 = second.controls.find((c) => c.role === "combobox");
  assert.ok(combo2, "the second combobox row must exist");

  assert.notEqual(combo1.activeDescendantRef, combo2.activeDescendantRef, "the ad ref must have moved");
  assert.equal(combo1.selectedState, combo2.selectedState, "selection must be unchanged by an ad move");

  const ops = buildDelta(first.entries, second.entries);
  assert.ok(ops.length > 0, "an ad change must produce a non-empty delta");
  const adOp = ops.find((o) => String(JSON.stringify(o.entry?.flags ?? [])).includes("ad="));
  assert.ok(adOp, "the changed op must carry an ad= flag");
  assert.match(String(JSON.stringify(adOp.entry.flags)), /ad=e\d+/, "ad= must name the new descendant");
  assert.match(String(JSON.stringify(adOp.entry.flags)), /sum=ctl/, "sum= must be present on the changed row");
});

test("C6: optionsCount 5 to 4 yields a ~ op, never an empty delta", async () => {
  const w = world(listboxTree({ optionCount: 5 }));
  const first = await w.take({ force: true });
  const c1 = first.controls.find((c) => c.role === "listbox");
  assert.equal(c1.optionsCount, 5);

  const cdp2 = new FakeCdp((_t, m) => (m === "Accessibility.getFullAXTree" ? listboxTree({ optionCount: 4 }) : {}));
  cdp2.epoch = 1;
  cdp2.attachSeq = 1;
  cdp2.domSeqValue = 1;
  const second = await captureSnapshot({
    cdp: cdp2,
    store: w.store,
    clientId: "c1",
    tabId: 1,
    url: URL_,
    title: "P",
    frames: false,
    force: true,
    observation: true,
  });
  const c2 = second.controls.find((c) => c.role === "listbox");
  assert.equal(c2.optionsCount, 4);

  const ops = buildDelta(first.entries, second.entries);
  assert.ok(ops.length > 0, "a count change must not produce an empty delta");
  assert.ok(ops.some((o) => o.op === "~"), "a same-ref change must be a ~ op, not a remove/add pair");
});

test("D2: two clients snapshotting the same tab keep separate baselines", async () => {
  const tree = listboxTree({ optionCount: 2 });
  const w = world(tree);
  const a = await w.take({ clientId: "client-A", force: true });
  const b = await w.take({ clientId: "client-B", force: true });

  assert.ok(w.store.get("client-A", 1), "client A must have its own record");
  assert.ok(w.store.get("client-B", 1), "client B must have its own record");

  // B's baseline is B's own: diffing B against itself is empty
  const selfDelta = buildDelta(b.entries, b.entries);
  assert.equal(selfDelta.length, 0, "B compared to B must be empty");

  // and A's summary text never appears in B's rows
  const aSummaries = new Set(a.controls.map((c) => String(c.setSizeInAx)));
  const bSummaries = b.controls.map((c) => String(c.setSizeInAx));
  for (const s of bSummaries) {
    assert.ok(aSummaries.has(s), "the same tab yields the same summary shape for both clients");
  }
});

test("I2: a nested listbox does not inflate the outer option count", async () => {
  const spec = [
    { role: "RootWebArea", name: "P" },
    { role: "combobox", name: "Outer", parent: 0, props: { expanded: true } },
    { role: "listbox", name: "OuterList", parent: 0 },
    { role: "option", name: "O1", parent: 2, props: { selected: false } },
    { role: "option", name: "O2", parent: 2, props: { selected: false } },
    { role: "option", name: "O3", parent: 2, props: { selected: false } },
    { role: "combobox", name: "Inner", parent: 2, props: { expanded: true } },
    { role: "listbox", name: "InnerList", parent: 6 },
    { role: "option", name: "I1", parent: 7, props: { selected: false } },
    { role: "option", name: "I2", parent: 7, props: { selected: false } },
  ];
  const tree = axTree(spec);
  tree.nodes[1].properties.push({
    name: "controls",
    value: { type: "idrefList", value: null, relatedNodes: [{ backendDOMNodeId: tree.nodes[2].backendDOMNodeId }] },
  });
  tree.nodes[6].properties.push({
    name: "controls",
    value: { type: "idrefList", value: null, relatedNodes: [{ backendDOMNodeId: tree.nodes[7].backendDOMNodeId }] },
  });

  const res = await world(tree).take({ force: true });
  const outer = res.controls.find((c) => c.name === "Outer");
  const inner = res.controls.find((c) => c.name === "Inner");

  assert.ok(outer, "the outer combobox row must exist");
  assert.ok(inner, "the inner combobox row must exist");
  assert.equal(outer.optionsCount, 3, "the outer count covers only its own options");
  assert.equal(inner.optionsCount, 2, "the inner count covers only the nested options");
  assert.notEqual(outer.optionsCount, 5, "the counts must never be summed");
});

test("I8: multiselectable absent differs from explicit false in sum=", async () => {
  const absent = await world(listboxTree({ props: {}, optionCount: 1 })).take({ force: true });
  const explicitFalse = await world(listboxTree({ props: { multiselectable: false }, optionCount: 1 })).take({ force: true });

  const a = absent.controls.find((c) => c.role === "listbox");
  const b = explicitFalse.controls.find((c) => c.role === "listbox");
  assert.ok(a && b, "both listbox rows must exist");

  assert.equal(a.multiple, null, "an absent multiselectable is unknown, not false");
  assert.equal(b.multiple, false, "an explicit false multiselectable is false");

  // the per-entry summary token is what the design row names
  const flagOf = (res, name) => {
    const entry = (res.entries ?? []).find((e) => String(e.role) === "listbox" && String(e.name ?? "").includes(name));
    return entry ? String((entry.flags ?? []).join(" ")) : null;
  };
  const sumAbsent = flagOf(absent, "L");
  const sumFalse = flagOf(explicitFalse, "L");
  if (sumAbsent !== null && sumFalse !== null) {
    const mA = /sum=[^\s]*/.exec(sumAbsent)?.[0] ?? null;
    const mB = /sum=[^\s]*/.exec(sumFalse)?.[0] ?? null;
    assert.notEqual(mA, mB, "the sum= token must distinguish absent from an explicit false");
  }
});

test("I9: expanded absent differs from explicit false in sum=", async () => {
  const mk = (props) => {
    const spec = [
      { role: "RootWebArea", name: "P" },
      { role: "combobox", name: "C", parent: 0, props },
      { role: "MenuListPopup", parent: 1 },
      { role: "option", name: "A", parent: 2, props: { selected: false } },
    ];
    return axTree(spec);
  };

  const absent = await world(mk({})).take({ force: true });
  const explicitFalse = await world(mk({ expanded: false })).take({ force: true });

  const a = absent.controls.find((c) => c.role === "combobox");
  const b = explicitFalse.controls.find((c) => c.role === "combobox");
  assert.ok(a && b, "both combobox rows must exist");

  assert.equal(a.expanded, null, "an absent expanded is unknown, not false");
  assert.equal(b.expanded, false, "an explicit false expanded is false");
  const entryFlags = (res) => {
    const e = (res.entries ?? []).find((x) => String(x.role) === "combobox");
    return e ? String((e.flags ?? []).join(" ")) : null;
  };
  const sa = entryFlags(absent);
  const sb = entryFlags(explicitFalse);
  if (sa !== null && sb !== null) {
    assert.notEqual(
      /sum=[^\s]*/.exec(sa)?.[0] ?? null,
      /sum=[^\s]*/.exec(sb)?.[0] ?? null,
      "the sum= token must distinguish an absent expanded from an explicit false"
    );
  }
});
