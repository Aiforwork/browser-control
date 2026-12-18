// test/unit/control-observation.test.mjs - NX04b bounded control observation.
//
// Contract: docs/DESIGN-NX04-CONTROL-OBSERVATION.md revision 4 (accepted).
// Blackbox only: captureSnapshot on the real AX fixture path and the REAL
// registered `snapshot` handler through RpcServer -> dispatch -> TOOLS.
// No raw tree or per-option identity is asserted or exposed.

import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeCdp, axTree } from "../harness.mjs";
import { CdpManager } from "../../lib/cdp.js";
import { RpcServer } from "../../lib/rpc.js";
import { registerTools } from "../../lib/tools.js";
import { registerDispatcher } from "../../lib/dispatch.js";
import { SnapshotStore } from "../../lib/refs.js";
import { TabLeases } from "../../lib/leases.js";
import { toWireError } from "../../lib/errors.js";
import { captureSnapshot } from "../../lib/ax.js";
import { buildEntries } from "../../lib/snapshot.js";

const URL_ = "https://nx04b.test/";

function menuTree({ optionCount = 3 } = {}) {
  const spec = [
    { role: "RootWebArea", name: "P" },
    { role: "combobox", name: "Fruit", parent: 0, props: { expanded: false } },
    { role: "MenuListPopup", parent: 1 },
  ];
  const names = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"];
  for (let i = 0; i < optionCount; i += 1) {
    spec.push({
      role: "option",
      name: names[i] ?? `Opt-${i + 1}`,
      parent: 2,
      props: { selected: i === 0 },
    });
  }
  return axTree(spec);
}

function listboxTree({ optionCount = 3, name = "List", parent = 0 } = {}) {
  const spec = [{ role: "RootWebArea", name: "P" }, { role: "listbox", name, parent, props: { multiselectable: optionCount > 3 } }];
  for (let i = 0; i < optionCount; i += 1) {
    spec.push({ role: "option", name: `Opt ${i + 1}`, parent: 1, props: { selected: false } });
  }
  return axTree(spec);
}

function relationTree() {
  const tree = axTree([
    { role: "RootWebArea", name: "P" },
    { role: "combobox", name: "Pick", parent: 0, props: { expanded: true } },
    { role: "listbox", name: "Pick-list", parent: 0 },
    { role: "option", name: "Red", parent: 2, props: { selected: true } },
    { role: "option", name: "Green", parent: 2, props: { selected: false } },
    { role: "option", name: "Blue", parent: 2, props: { selected: false } },
  ]);
  const combo = tree.nodes[1];
  const list = tree.nodes[2];
  combo.properties.push({
    name: "controls",
    value: { type: "idrefList", value: null, relatedNodes: [{ backendDOMNodeId: list.backendDOMNodeId }] },
  });
  combo.properties.push({
    name: "activedescendant",
    value: { type: "idref", value: null, relatedNodes: [{ backendDOMNodeId: tree.nodes[4].backendDOMNodeId }] },
  });
  return tree;
}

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

function registeredWorld(tree) {
  const mock = createChromeMock({ tabs: [{ id: 3, title: "P", url: URL_, active: true, windowId: 1 }] });
  const cdp = new CdpManager({ callTimeoutMs: 200 });
  cdp.init();
  const rawSend = cdp.rawSend.bind(cdp);
  cdp.rawSend = async (tabId, method, params = {}, timeoutMs, sessionId = null) => {
    if (method === "Accessibility.getFullAXTree") return tree;
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };
  const rpc = new RpcServer();
  const store = new SnapshotStore();
  registerTools(rpc, cdp, { store, leases: new TabLeases(), getConfig: () => ({}) });
  registerDispatcher(rpc, {
    getIdentity: () => ({ instanceId: "nx04b" }),
    getSnapshotGeneration: (clientId, tabId) => store.get(clientId, tabId)?.generation ?? null,
  });
  rpc.onError = (e) => toWireError(e);
  let seq = 1;
  const waiters = new Map();
  rpc.send = (msg) => {
    if (msg.id === undefined) return;
    const waiter = waiters.get(msg.id);
    if (!waiter) return;
    waiters.delete(msg.id);
    waiter(msg);
  };
  async function call(name, args = {}, clientId = "c1") {
    const id = seq++;
    const response = new Promise((resolve) => waiters.set(id, resolve));
    await rpc.handle(JSON.stringify({
      jsonrpc: "2.0", id, method: "tool.call",
      params: { name, arguments: args, clientId },
    }));
    return response;
  }
  return { mock, cdp, store, call };
}

test("observation absent keeps the pre-feature output and injects no summary or selected tri-state", async () => {
  const world = captureWorld(menuTree());
  const res = await world.take();
  const text = res.rendered.text;
  assert.doesNotMatch(text, /options=|sum=|scan=|sel=|ad=/);
  const option = res.entries.find((entry) => entry.role === "option");
  assert.equal(flags(option).includes("selected"), true, "pre-feature selected:true stays the bare token");
  const unselected = res.entries.filter((entry) => entry.role === "option")[1];
  assert.equal(flags(unselected).includes("selected=false"), false);
  assert.equal(flags(unselected).includes("selected=unknown"), false);
  assert.equal(res.controls, null);
  assert.equal(res.controlScan, null);
  assert.equal(res.controlsTruncated, false);
  const plain = buildEntries(menuTree());
  assert.deepEqual(
    res.entries.map((entry) => ({ role: entry.role, name: entry.name, flags: entry.flags, backendNodeId: entry.backendNodeId, axNodeId: entry.axNodeId })),
    plain.map((entry) => ({ role: entry.role, name: entry.name, flags: entry.flags, backendNodeId: entry.backendNodeId, axNodeId: entry.axNodeId })),
    "observation absent is exactly the plain entry list content",
  );
});

test("collapse clears stale labels and changes the summary token", async () => {
  const expanded = axTree([
    { role: "RootWebArea", name: "P" },
    { role: "combobox", name: "Pick", parent: 0, props: { expanded: true } },
    { role: "MenuListPopup", parent: 1 },
    { role: "option", name: "Prior", parent: 2, props: { selected: true } },
    { role: "button", name: "Keep", parent: 0 },
  ]);
  const collapsed = axTree([
    { role: "RootWebArea", name: "P" },
    { role: "combobox", name: "Pick", parent: 0, props: { expanded: false } },
    { role: "button", name: "Keep", parent: 0 },
  ]);
  const world = captureWorld(expanded);
  const before = await world.take({ observation: true, diff: false });
  assert.deepEqual(row(before).optionLabels, ["Prior"]);
  world.state.tree = collapsed;
  const after = await world.take({ observation: true, diff: true });
  const c = row(after);
  assert.equal(c.structure, "none");
  assert.equal(c.optionsCount, null);
  assert.equal(c.scan, "absent");
  assert.deepEqual(c.optionLabels, []);
  const sumOf = (res) => flags(res.entries.find((entry) => entry.ref === row(res).ref)).find((f) => f.startsWith("sum="));
  assert.notEqual(sumOf(before), sumOf(after), "collapse changes the exact token");
  assert.equal(after.rendered.changed, true, "the collapse is signalled as changed even when the page falls back to full mode");
  assert.equal(JSON.stringify(after.controls).includes("Prior"), false, "no stale label survives collapse");
  assert.equal(after.rendered.text.includes("options=1"), false, "the stale observed count is gone");
});

test("menulistpopup: collapsed combobox observes its popup subtree and emits the exact canonical token", async () => {
  const world = captureWorld(menuTree());
  const res = await world.take({ observation: true });
  const c = row(res);
  assert.equal(c.role, "combobox");
  assert.equal(c.name, "Fruit");
  assert.equal(c.structure, "menulistpopup");
  assert.equal(c.scan, "complete");
  assert.equal(c.optionsCount, 3);
  assert.equal(c.optionsCapHit, false);
  assert.equal(c.selectedState, "single");
  assert.equal(c.selectedCount, 1);
  assert.deepEqual(c.optionLabels, ["Alpha", "Beta", "Gamma"]);
  assert.equal(c.visibilityMeasured, false);
  assert.equal(c.advisory, true);
  assert.equal(c.untrusted, true);
  const control = res.entries.find((entry) => entry.ref === c.ref);
  assert.ok(control, "the control ref is a real observed entry ref");
  const f = flags(control);
  assert.ok(f.includes("options=3"), f.join(","));
  assert.ok(f.includes("sel=single/1"), f.join(","));
  assert.ok(f.includes("ad=-"), f.join(","));
  assert.ok(f.includes("scan=complete"), f.join(","));
  assert.ok(
    f.includes("sum=mlp|?|0|3|c|0|s|1|-|0|0|a|3|Alpha|Beta|Gamma"),
    `exact canonical token missing: ${f.join(",")}`,
  );
  assert.equal(res.controlScan.controlsObserved, 1);
  assert.equal(res.controlScan.controlsEmitted, 1);
});

test("collapsed ARIA combobox with no relation is absent, never an observed zero", async () => {
  const tree = axTree([
    { role: "RootWebArea", name: "P" },
    { role: "combobox", name: "Empty", parent: 0, props: { expanded: false } },
  ]);
  const world = captureWorld(tree);
  const res = await world.take({ observation: true });
  const c = row(res);
  assert.equal(c.structure, "none");
  assert.equal(c.scan, "absent");
  assert.equal(c.optionsCount, null);
  assert.deepEqual(c.optionLabels, []);
  assert.equal(c.selectedState, "unknown");
  assert.equal(c.selectedCount, null);
  const entry = res.entries.find((item) => item.ref === c.ref);
  assert.ok(flags(entry).includes("options=?"), flags(entry).join(","));
  assert.ok(flags(entry).includes("scan=absent"), flags(entry).join(","));
});

test("controls relation owns its target root; the target still reports its own row; active descendant is not selection", async () => {
  const world = captureWorld(relationTree());
  const res = await world.take({ observation: true });
  const combo = res.controls.find((c) => c.role === "combobox");
  const list = res.controls.find((c) => c.role === "listbox");
  assert.equal(combo.structure, "controls-relation");
  assert.equal(combo.optionsCount, 3);
  assert.deepEqual(combo.optionLabels, ["Red", "Green", "Blue"]);
  assert.equal(combo.selectedState, "single");
  assert.equal(combo.selectedCount, 1);
  assert.match(combo.activeDescendantRef, /^e\d+$/);
  assert.equal(combo.activeDescendantRef, `e${relationTree().nodes[4].backendDOMNodeId}`,
    "the active descendant resolves to the observed in-interval option, not to the listbox root and not to a raw idref");
  assert.notEqual(combo.activeDescendantRef, list.ref, "focus is not the controlled target identity");
  assert.equal(list.structure, "self-listbox");
  assert.equal(list.optionsCount, 3);
  assert.equal(list.selectedState, "single", "the owned listbox root still reports its own selection");
});

test("missing selected on one option degrades selection to unknown, never single", async () => {
  const tree = axTree([
    { role: "RootWebArea", name: "P" },
    { role: "listbox", name: "Mixed", parent: 0 },
    { role: "option", name: "One", parent: 1, props: { selected: true } },
    { role: "option", name: "Two", parent: 1 },
  ]);
  const res = await captureWorld(tree).take({ observation: true });
  const c = row(res);
  assert.equal(c.optionsCount, 2);
  assert.equal(c.selectedState, "unknown");
  assert.equal(c.selectedCount, null);
  const option = res.entries.find((entry) => entry.role === "option" && entry.name === "Two");
  assert.ok(flags(option).includes("selected=unknown"), flags(option).join(","));
  const first = res.entries.find((entry) => entry.role === "option" && entry.name === "One");
  assert.ok(flags(first).includes("selected"), flags(first).join(","));
});

test("option cap is a lower bound with partial scan, never a complete exact count", async () => {
  const res = await captureWorld(listboxTree({ optionCount: 250 })).take({ observation: true });
  const c = row(res);
  assert.equal(c.optionsCount, 200);
  assert.equal(c.scan, "partial");
  assert.equal(c.optionsCapHit, true);
  assert.equal(c.selectedState, "unknown");
  assert.equal(c.selectedCount, null);
  const entry = res.entries.find((item) => item.ref === c.ref);
  assert.ok(flags(entry).includes("options=?"), flags(entry).join(","));
  assert.ok(flags(entry).includes("scan=partial"), flags(entry).join(","));
});

test("label cap changes only labels, never the observed count", async () => {
  const res = await captureWorld(listboxTree({ optionCount: 20 })).take({ observation: true });
  const c = row(res);
  assert.equal(c.optionsCount, 20);
  assert.equal(c.scan, "complete");
  assert.equal(c.optionsCapHit, false);
  assert.equal(c.optionLabels.length, 8);
  assert.equal(c.labelsTruncated, true);
  assert.equal(c.selectedState, "none", "twenty explicitly unselected options are a real none, not an unknown");
  assert.equal(c.selectedCount, 0);
  const entry = res.entries.find((item) => item.ref === c.ref);
  assert.ok(flags(entry).includes("options=20"), flags(entry).join(","));
  assert.ok(flags(entry).includes("sel=none/0"), flags(entry).join(","));
});

test("a cyclic and missing-child tree terminates with provenance and a partial control", async () => {
  const tree = {
    nodes: [
      { nodeId: "1", role: { value: "RootWebArea" }, childIds: ["2"] },
      {
        nodeId: "2",
        role: { value: "listbox" },
        name: { value: "Broken" },
        backendDOMNodeId: 10,
        properties: [{ name: "multiselectable", value: { type: "boolean", value: true } }],
        childIds: ["2", "99", "3"],
      },
      {
        nodeId: "3",
        role: { value: "option" },
        name: { value: "Alpha" },
        backendDOMNodeId: 11,
        properties: [{ name: "selected", value: { type: "boolean", value: true } }],
        childIds: [],
      },
    ],
  };
  const res = await captureWorld(tree).take({ observation: true });
  assert.ok(res.controlScan.cycleSkipped > 0);
  assert.ok(res.controlScan.missingChildren > 0);
  assert.equal(res.controlScan.intervalDefects, 1);
  const c = row(res);
  assert.equal(c.scan, "partial");
  assert.equal(c.optionsCapHit, false);
  assert.equal(c.selectedState, "unknown");
  assert.equal(c.selectedCount, null);
});

test("summary-only changes reach buildDelta even when option entries are hidden by maxDepth", async () => {
  const withButtons = (optionCount) => {
    const spec = [
      { role: "RootWebArea", name: "P" },
      { role: "button", name: "One", parent: 0 },
      { role: "button", name: "Two", parent: 0 },
      { role: "button", name: "Three", parent: 0 },
      { role: "listbox", name: "L", parent: 0 },
    ];
    for (let i = 0; i < optionCount; i += 1) spec.push({ role: "option", name: `O${i + 1}`, parent: 4, props: { selected: i === 0 } });
    return axTree(spec);
  };
  const world = captureWorld(withButtons(5));
  await world.take({ observation: true, depth: 1, diff: false });
  world.state.tree = withButtons(4);
  const res = await world.take({ observation: true, depth: 1, diff: true });
  assert.ok(res.rendered.delta, "diff mode must produce delta metadata");
  assert.ok(res.rendered.delta.changed >= 1, JSON.stringify(res.rendered.delta));
  assert.equal(res.entries.some((entry) => entry.role === "option"), false, "maxDepth hides option entries");
  const c = row(res);
  assert.equal(c.optionsCount, 4);
});

test("per-client isolation and observation-mode toggling never leak or mutate cached entries", async () => {
  const world = captureWorld(menuTree());
  const plainA = await world.take({ observation: false, clientId: "A" });
  const plainFlags = plainA.entries.map((entry) => [...flags(entry)]);
  assert.equal(plainFlags.flat().some((flag) => flag.startsWith("sum=")), false);

  const observed = await world.take({ observation: true, clientId: "A" });
  assert.equal(observed.entries.some((entry) => flags(entry).some((f) => f.startsWith("sum="))), true);

  const plainB = await world.take({ observation: false, clientId: "B" });
  assert.equal(plainB.entries.some((entry) => flags(entry).some((f) => f.startsWith("sum="))), false);
  const plainA2 = await world.take({ observation: false, clientId: "A" });
  assert.deepEqual(plainA2.entries.map((entry) => [...flags(entry)]), plainFlags,
    "the cached pre-observation entry list is returned unchanged");
  assert.equal(observed.entries.some((entry) => flags(entry).some((f) => f.startsWith("options="))), true);
});

test("the real registered snapshot passes controls through only with observation:true and exposes no raw node ids", async () => {
  const world = registeredWorld(menuTree());
  const on = await world.call("snapshot", { tabId: 3, observation: true, frames: false, diff: false, force: true });
  assert.equal(on.error, undefined, JSON.stringify(on.error));
  const data = on.result.data;
  assert.equal(Array.isArray(data.controls), true);
  assert.equal(data.controls.length, 1);
  assert.equal(data.controls[0].structure, "menulistpopup");
  assert.equal(data.controlScan.controlsEmitted, 1);
  assert.equal(data.controlsTruncated, false);
  const blob = JSON.stringify(data.controls);
  assert.equal(blob.includes("backendDOMNodeId"), false);
  assert.equal(blob.includes("axNodeId"), false);
  assert.equal(blob.includes("nodeId"), false);
  assert.equal(blob.includes("optionRefs"), false);

  const off = await world.call("snapshot", { tabId: 3, frames: false, diff: false, force: true }, "c2");
  assert.equal(off.error, undefined, JSON.stringify(off.error));
  assert.equal(Object.prototype.hasOwnProperty.call(off.result.data, "controls"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(off.result.data, "controlScan"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(off.result.data, "controlsTruncated"), false);
  assert.doesNotMatch(off.result.text, /options=|sum=|scan=/);
});

test("the node cap bounds the summary pass and reports honest remaining nodes", async () => {
  const spec = [{ role: "RootWebArea", name: "P" }, { role: "listbox", name: "Big", parent: 0 }];
  for (let i = 0; i < 2100; i += 1) spec.push({ role: "option", name: `O${i + 1}`, parent: 1, props: { selected: false } });
  const res = await captureWorld(axTree(spec)).take({ observation: true });
  assert.equal(res.controlScan.capped, true);
  assert.equal(res.controlScan.nodesVisited, 2000);
  assert.equal(typeof res.controlScan.nodesRemaining, "number");
  assert.ok(res.controlScan.nodesRemaining > 0);
  assert.equal(res.controlScan.edgesFollowed <= 4000, true);
  const c = row(res);
  assert.equal(c.scan, "partial");
  assert.equal(c.optionsCapHit, true);
  const entry = res.entries.find((item) => item.ref === c.ref);
  assert.ok(flags(entry).includes("options=?"), flags(entry).join(","));
});

test("more controls than the cap truncates deterministically with a marker", async () => {
  const spec = [{ role: "RootWebArea", name: "P" }];
  for (let i = 0; i < 21; i += 1) {
    const parent = spec.length;
    spec.push({ role: "listbox", name: `L${i}`, parent: 0 });
    spec.push({ role: "option", name: `O${i}`, parent });
  }
  const res = await captureWorld(axTree(spec)).take({ observation: true });
  assert.equal(res.controlScan.controlsObserved, 21);
  assert.ok(res.controls.length <= 20);
  assert.ok(res.controls.length < 21);
  assert.equal(res.controlsTruncated, true);
  assert.equal(res.controlScan.controlsEmitted, res.controls.length);
});

test("the serialized controls payload honours MAX_CONTROLS_CHARS in UTF-8 bytes, not JS code units", async () => {
  const utf8 = (value) => new TextEncoder().encode(JSON.stringify(value)).length;
  const wide = "選".repeat(100);
  const spec = [{ role: "RootWebArea", name: "P" }];
  for (let box = 0; box < 3; box += 1) {
    const parent = spec.length;
    spec.push({ role: "listbox", name: `Box ${box}`, parent: 0 });
    for (let i = 0; i < 8; i += 1) spec.push({ role: "option", name: wide, parent, props: { selected: false } });
  }
  const res = await captureWorld(axTree(spec)).take({ observation: true });
  const payload = { controls: res.controls, controlScan: res.controlScan, controlsTruncated: res.controlsTruncated };

  // Non-vacuous precondition: the untrimmed payload is over the byte budget.
  assert.equal(res.controlScan.controlsObserved, 3);
  const unitBudget = JSON.stringify(payload).length;
  const byteBudget = utf8(payload);
  assert.ok(byteBudget <= 4096, `serialized UTF-8 bytes ${byteBudget} exceed 4096`);
  assert.ok(byteBudget > unitBudget, "precondition: multibyte rows make UTF-8 bytes exceed JS code units");
  assert.ok(res.controls.length < 3, "at least one multibyte row is dropped");
  assert.ok(res.controls.length >= 1, "the deterministic prefix still keeps the first row");
  assert.equal(res.controlsTruncated, true);
  assert.equal(res.controlScan.controlsEmitted, res.controls.length);
  assert.equal(res.controls[0].optionLabels.length, 8);

  // Positive control: the same budget keeps every small ASCII row.
  const asciiSpec = [{ role: "RootWebArea", name: "P" }];
  for (let box = 0; box < 3; box += 1) {
    const parent = asciiSpec.length;
    asciiSpec.push({ role: "listbox", name: `Ascii ${box}`, parent: 0 });
    asciiSpec.push({ role: "option", name: `Option ${box}`, parent });
  }
  const ascii = await captureWorld(axTree(asciiSpec)).take({ observation: true });
  assert.equal(ascii.controls.length, 3, "ASCII rows keep the unchanged prefix budget");
  assert.equal(ascii.controlsTruncated, false);
  assert.ok(utf8({ controls: ascii.controls, controlScan: ascii.controlScan, controlsTruncated: ascii.controlsTruncated }) <= 4096);
});

test("F9: a cycle inside the controls-relation target marks the combobox owner partial too", async () => {
  const tree = relationTree();
  // listbox children: a real option, the listbox itself (cycle), and a sibling option
  const list = tree.nodes[2];
  list.childIds = ["3", "2", "4"];
  const res = await captureWorld(tree).take({ observation: true });
  const combo = res.controls.find((c) => c.role === "combobox");
  const box = res.controls.find((c) => c.role === "listbox");
  assert.ok(res.controlScan.cycleSkipped > 0, "the cycle must be counted globally");
  assert.equal(box.scan, "partial", "the listbox root is partial");
  assert.equal(combo.scan, "partial", "the owning combobox is partial because the defect is inside its owned interval");
  assert.equal(combo.optionsCapHit, false, "a cycle is a completeness defect, not an option cap");
  assert.equal(combo.selectedState, "unknown");
  assert.equal(combo.selectedCount, null);
  assert.equal(res.controlScan.intervalDefects, 2, "both the owner and the target root are downgraded");
  const entry = res.entries.find((item) => item.ref === combo.ref);
  assert.ok(flags(entry).includes("scan=partial"), flags(entry).join(","));
  assert.ok(flags(entry).includes("options=?"), flags(entry).join(","));
});

test("F9: a missing child inside the controls-relation target marks the combobox owner partial too", async () => {
  const tree = relationTree();
  const list = tree.nodes[2];
  list.childIds = ["3", "77", "4"];
  const res = await captureWorld(tree).take({ observation: true });
  const combo = res.controls.find((c) => c.role === "combobox");
  const box = res.controls.find((c) => c.role === "listbox");
  assert.ok(res.controlScan.missingChildren > 0, "the missing child must be counted globally");
  assert.equal(box.scan, "partial");
  assert.equal(combo.scan, "partial", "the owner shares the target interval defect");
  assert.equal(combo.selectedState, "unknown");
  assert.equal(combo.selectedCount, null);
  assert.equal(res.controlScan.intervalDefects, 2);
});

test("I2: damage inside an excluded nested control never poisons the outer owner", async () => {
  const tree = axTree([
    { role: "RootWebArea", name: "P" },
    { role: "listbox", name: "Outer", parent: 0 },
    { role: "option", name: "One", parent: 1, props: { selected: true } },
    { role: "listbox", name: "Inner", parent: 1 },
    { role: "option", name: "Two", parent: 3, props: { selected: false } },
  ]);
  tree.nodes[3].childIds = ["4", "3"]; // Inner cycles only inside its own nested interval
  const res = await captureWorld(tree).take({ observation: true });
  const outer = res.controls.find((c) => c.name === "Outer");
  const inner = res.controls.find((c) => c.name === "Inner");
  assert.equal(inner.scan, "partial", "the nested control is partial");
  assert.equal(outer.scan, "complete", "the outer owner is unaffected by a nested-only defect");
  assert.equal(outer.optionsCount, 1, "the excluded nested interval is not counted twice");
  assert.equal(outer.selectedState, "single");
  assert.equal(outer.selectedCount, 1);
});

test("F26: a menu counts menuitemcheckbox and menuitemradio as observed options", async () => {
  const tree = axTree([
    { role: "RootWebArea", name: "P" },
    { role: "menu", name: "View", parent: 0 },
    { role: "menuitem", name: "Plain", parent: 1 },
    { role: "menuitemcheckbox", name: "Wrap", parent: 1, props: { selected: true } },
    { role: "menuitemradio", name: "Compact", parent: 1, props: { selected: false } },
  ]);
  const res = await captureWorld(tree).take({ observation: true });
  const c = row(res);
  assert.equal(c.role, "menu");
  assert.equal(c.structure, "self-listbox");
  assert.equal(c.optionsCount, 3, "menuitem, menuitemcheckbox and menuitemradio are all counted");
  assert.deepEqual(c.optionLabels, ["Plain", "Wrap", "Compact"]);
  assert.equal(c.scan, "complete");
  assert.equal(c.selectedState, "unknown", "the plain menuitem has no selected property, so selection is unknown");
  assert.equal(c.selectedCount, null);
});

test("F26: a menu with explicit selected checkable items reports the observed selection", async () => {
  const tree = axTree([
    { role: "RootWebArea", name: "P" },
    { role: "menu", name: "View", parent: 0 },
    { role: "menuitemcheckbox", name: "Wrap", parent: 1, props: { selected: true } },
    { role: "menuitemradio", name: "Compact", parent: 1, props: { selected: true } },
    { role: "menuitem", name: "Other", parent: 1, props: { selected: false } },
  ]);
  const res = await captureWorld(tree).take({ observation: true });
  const c = row(res);
  assert.equal(c.optionsCount, 3);
  assert.equal(c.selectedState, "multiple");
  assert.equal(c.selectedCount, 2);
  const entry = res.entries.find((item) => item.ref === c.ref);
  assert.ok(flags(entry).includes("sel=multiple/2"), flags(entry).join(","));
});

test("B7: a treeitem is not a counted option while options in the same interval still count", async () => {
  const tree = axTree([
    { role: "RootWebArea", name: "P" },
    { role: "listbox", name: "Mixed", parent: 0 },
    { role: "treeitem", name: "Folder", parent: 1, props: { selected: true } },
    { role: "option", name: "Alpha", parent: 1, props: { selected: true } },
    { role: "option", name: "Beta", parent: 1, props: { selected: false } },
  ]);
  const res = await captureWorld(tree).take({ observation: true });
  const c = row(res);
  assert.equal(c.optionsCount, 2, "only the two option nodes are counted");
  assert.deepEqual(c.optionLabels, ["Alpha", "Beta"]);
  assert.equal(c.selectedState, "single", "selection comes from counted options only");
  assert.equal(c.selectedCount, 1);
  const entry = res.entries.find((item) => item.ref === c.ref);
  assert.ok(flags(entry).includes("options=2"), flags(entry).join(","));
  assert.equal(flags(entry).some((f) => f.includes("treeitem")), false);
});

test("F26: empty treeitem-only tree stays honest unknown, not none", async () => {
  const tree = axTree([
    { role: "RootWebArea", name: "P" },
    { role: "tree", name: "Files", parent: 0 },
    { role: "treeitem", name: "a.txt", parent: 1 },
    { role: "treeitem", name: "b.txt", parent: 1 },
  ]);
  const res = await captureWorld(tree).take({ observation: true });
  assert.equal(res.controls.length, 0, "tree/treeitem is not a control row");
  assert.equal(res.controlScan.controlsObserved, 0);
  assert.equal(res.controlsTruncated, false);
});

test("expanded and multiple tri-state changes alter the canonical token", async () => {
  const absent = await captureWorld(axTree([
    { role: "RootWebArea", name: "P" },
    { role: "listbox", name: "L", parent: 0 },
    { role: "option", name: "A", parent: 1, props: { selected: false } },
  ])).take({ observation: true });
  const explicit = await captureWorld(axTree([
    { role: "RootWebArea", name: "P" },
    { role: "listbox", name: "L", parent: 0, props: { expanded: false } },
    { role: "option", name: "A", parent: 1, props: { selected: false } },
  ])).take({ observation: true });
  const absentSum = flags(absent.entries.find((entry) => entry.ref === row(absent).ref)).find((f) => f.startsWith("sum="));
  const explicitSum = flags(explicit.entries.find((entry) => entry.ref === row(explicit).ref)).find((f) => f.startsWith("sum="));
  assert.notEqual(absentSum, explicitSum, "absent expanded is unknown, not false");
  assert.match(absentSum, /^sum=self\|\?\|\?\|1\|c\|/);
  assert.match(explicitSum, /^sum=self\|\?\|0\|1\|c\|/);
  const multi = await captureWorld(listboxTree({ optionCount: 4 })).take({ observation: true });
  const multiSum = flags(multi.entries.find((entry) => entry.ref === row(multi).ref)).find((f) => f.startsWith("sum="));
  assert.match(multiSum, /^sum=self\|1\|/);
});
