import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeCdp, axTree } from "../harness.mjs";
import { SnapshotStore } from "../../lib/refs.js";
import { captureSnapshot } from "../../lib/ax.js";

const URL_ = "https://nx04c.test/";

function world(tree) {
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
      observation: true,
      ...options,
    });
  return { state, cdp, store, take };
}

function listbox({ optionCount = 3, name = "List", selectedFn = () => false, multiselectable = false } = {}) {
  const spec = [
    { role: "RootWebArea", name: "P" },
    { role: "listbox", name, parent: 0, props: { multiselectable } },
  ];
  for (let i = 0; i < optionCount; i += 1) {
    spec.push({ role: "option", name: `Opt ${i + 1}`, parent: 1, props: { selected: selectedFn(i) } });
  }
  return axTree(spec);
}

test("A2 falsifying half: controls pointing at a node outside the tree yields no relation", async () => {
  const tree = listbox({ optionCount: 3 });
  const combo = { role: "combobox", name: "Pick", parent: 0, props: { expanded: true } };
  const spec = [
    { role: "RootWebArea", name: "P" },
    combo,
    { role: "listbox", name: "L", parent: 0 },
    { role: "option", name: "One", parent: 2, props: { selected: true } },
    { role: "option", name: "Two", parent: 2, props: { selected: false } },
    { role: "option", name: "Three", parent: 2, props: { selected: false } },
  ];
  const t = axTree(spec);
  const cb = t.nodes[1];
  cb.properties.push({
    name: "controls",
    value: { type: "idrefList", value: null, relatedNodes: [{ backendDOMNodeId: 999999 }] },
  });

  const { take } = world(t);
  const res = await take();
  const entry = res.controls?.[0] ?? null;

  assert.ok(entry, "the control row must exist for this predicate to be observable");
  {
    assert.notEqual(entry.structure, "controls-relation", "an absent target must not produce a controls relation");
  }
});

test("B5: an option without a backend id gets no ref and is counted separately", async () => {
  const spec = [
    { role: "RootWebArea", name: "P" },
    { role: "listbox", name: "L", parent: 0 },
    { role: "option", name: "Has id", parent: 1, props: { selected: true } },
    { role: "option", name: "No id", parent: 1, props: { selected: false } },
  ];
  const t = axTree(spec);
  t.nodes[3].backendDOMNodeId = 0;

  const { take } = world(t);
  const res = await take();
  const entry = res.controls?.[0] ?? null;

  assert.ok(entry, "the control row must exist for this predicate to be observable");
  {
    assert.ok(!/No id/.test(String(entry.summary ?? "")), "an option with no backend id must not appear as an option identity");
  }
});

test("C4: a capped option scan reports selectedState unknown, never multiple", async () => {
  const tree = listbox({ optionCount: 250, selectedFn: () => true, multiselectable: true });
  const { take } = world(tree);
  const res = await take();
  const entry = res.controls.find((c) => c.role === "listbox");

  assert.ok(entry, "the listbox control row must exist");
  assert.equal(entry.optionsCapHit, true, "250 options must exceed the observation cap");
  assert.equal(entry.selectedState, "unknown", "a capped scan cannot know the selection state");
  assert.equal(entry.selectedCount, null, "a capped scan cannot report a selected count");

  // control: the same shape without the cap does report a real state
  const small = listbox({ optionCount: 3, selectedFn: () => true, multiselectable: true });
  const { take: smallTake } = world(small);
  const smallRes = await smallTake();
  const smallEntry = smallRes.controls.find((c) => c.role === "listbox");
  assert.ok(smallEntry, "the small listbox row must exist");
  assert.equal(smallEntry.optionsCapHit, false, "3 options must not hit the cap");
  assert.equal(smallEntry.selectedState, "multiple", "an uncapped multi-selection is multiple");
  assert.equal(smallEntry.selectedCount, 3);
});

test("C7: changing the option scan mode changes the control summary", async () => {
  const spec = [
    { role: "RootWebArea", name: "P" },
    { role: "listbox", name: "L", parent: 0 },
  ];
  for (let i = 0; i < 4; i += 1) {
    spec.push({ role: "option", name: `O${i}`, parent: 1, props: { selected: false } });
  }

  const { take } = world(axTree(spec));
  const complete = await take();
  const capped = await take({ maxOptions: 2 });

  const a = complete.controls.find((c) => c.role === "listbox");
  const b = capped.controls.find((c) => c.role === "listbox");

  assert.ok(a && b, "both captures must produce a listbox row");
  assert.equal(a.scan, "complete", "an uncapped option scan is complete");
  if (b.optionsCapHit === true) {
    assert.equal(b.scan, "partial", "a capped option scan must report partial");
    assert.notEqual(String(a.summary ?? ""), String(b.summary ?? ""), "the summary must change with the scan mode");
  } else {
    assert.equal(b.scan, a.scan, "when the cap does not hit, the scan mode is unchanged");
  }
});

test("I5: a non-boolean selected value reports unknown and is never coerced", async () => {
  const spec = [
    { role: "RootWebArea", name: "P" },
    { role: "listbox", name: "L", parent: 0 },
    { role: "option", name: "A", parent: 1, props: {} },
  ];
  const t = axTree(spec);
  t.nodes[2].properties = t.nodes[2].properties.filter((p) => p.name !== "selected");
  t.nodes[2].properties.push({ name: "selected", value: { type: "string", value: "true" } });

  const { take } = world(t);
  const res = await take();
  const entry = res.controls?.[0] ?? null;

  assert.ok(entry, "the control row must exist for this predicate to be observable");
  {
    const text = String(entry.summary ?? "") + " " + JSON.stringify(entry.flags ?? []);
    assert.ok(!/\bselected\b/.test(text) || /unknown/.test(text), "a string 'true' must not be read as selected");
  }
});

test("I4: an activedescendant outside the owned interval resolves to null", async () => {
  const spec = [
    { role: "RootWebArea", name: "P" },
    { role: "combobox", name: "Pick", parent: 0, props: { expanded: true } },
    { role: "listbox", name: "L", parent: 0 },
    { role: "option", name: "In", parent: 2, props: { selected: false } },
    { role: "option", name: "Out", parent: 0, props: { selected: false } },
  ];
  const t = axTree(spec);
  t.nodes[1].properties.push({
    name: "activedescendant",
    value: { type: "idref", value: null, relatedNodes: [{ backendDOMNodeId: t.nodes[4].backendDOMNodeId }] },
  });
  t.nodes[1].properties.push({
    name: "controls",
    value: { type: "idrefList", value: null, relatedNodes: [{ backendDOMNodeId: t.nodes[2].backendDOMNodeId }] },
  });

  const { take } = world(t);
  const res = await take();
  const entry = res.controls?.[0] ?? null;

  assert.ok(entry, "the control row must exist for this predicate to be observable");
  {
    const text = String(entry.summary ?? "");
    assert.ok(!/\bad=e\d+/.test(text) || /ad=null/.test(text), "an activedescendant outside the interval must not resolve");
  }
});

test("I1: a nested combobox owning the popup leaves the outer structure at none", async () => {
  const spec = [
    { role: "RootWebArea", name: "P" },
    { role: "combobox", name: "Outer", parent: 0, props: { expanded: true } },
    { role: "listbox", name: "Outer list", parent: 0 },
    { role: "option", name: "O1", parent: 2, props: { selected: false } },
    { role: "combobox", name: "Inner", parent: 2, props: { expanded: true } },
    { role: "MenuListPopup", parent: 4 },
  ];
  for (let i = 0; i < 3; i += 1) spec.push({ role: "option", name: `I${i + 1}`, parent: 5, props: { selected: false } });

  const t = axTree(spec);
  t.nodes[4].properties.push({
    name: "controls",
    value: { type: "idrefList", value: null, relatedNodes: [{ backendDOMNodeId: t.nodes[5].backendDOMNodeId }] },
  });

  const { take } = world(t);
  const res = await take();
  const outer = (res.controls ?? []).find((c) => /Outer/.test(String(c.summary ?? c.name ?? ""))) ?? res.controls?.[0] ?? null;

  assert.ok(outer, "the outer control row must exist for this predicate to be observable");
  {
    const count = Number(outer.optionsCount ?? -1);
    assert.ok(count <= 3, `outer must not absorb the nested popup options, got ${count}`);
  }
});

test("G3: the control section reports observed and emitted counts, and caps options separately", async () => {
  const spec = [
    { role: "RootWebArea", name: "P" },
    { role: "combobox", name: "Pick", parent: 0, props: { expanded: true } },
    { role: "listbox", name: "L", parent: 0 },
  ];
  for (let i = 0; i < 21; i += 1) {
    spec.push({ role: "option", name: `O${i} ${"x".repeat(180)}`, parent: 2, props: { selected: false } });
  }
  const t = axTree(spec);
  t.nodes[1].properties.push({
    name: "controls",
    value: { type: "idrefList", value: null, relatedNodes: [{ backendDOMNodeId: t.nodes[2].backendDOMNodeId }] },
  });

  const { take } = world(t);
  const res = await take({ maxChars: 4096 });

  const scan = res.controlScan ?? {};
  assert.ok(Number(scan.controlsObserved) >= 2, `both controls must be observed, got ${scan.controlsObserved}`);
  assert.ok(Number(scan.controlsEmitted) >= 2, `both controls must be emitted at this size, got ${scan.controlsEmitted}`);
  assert.equal(scan.controlsEmitted <= scan.controlsObserved, true, "emitted can never exceed observed");

  const combo = res.controls.find((c) => c.role === "combobox");
  assert.ok(combo, "the combobox must produce a control row");
  assert.equal(combo.optionsCount, 21, "the option count is reported before any byte cap");
  assert.equal(typeof combo.optionsCapHit, "boolean", "the option cap must be reported as a boolean");
});
