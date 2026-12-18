import test from "node:test";
import assert from "node:assert/strict";
import { axTree } from "../harness.mjs";
import { buildEntries, renderSnapshot } from "../../lib/snapshot.js";
import { captureSnapshot } from "../../lib/ax.js";
import { SnapshotStore } from "../../lib/refs.js";

function buttons(count = 2, name = "Save") {
  return axTree([{ role: "RootWebArea" }, ...Array.from({ length: count }, () => ({ role: "button", name, parent: 0 }))]);
}

function previous(entries, options = {}) {
  return { entries, url: "u", title: "t", epoch: 1, generation: 3, ...options };
}

function fixture({ epoch = true, frames = [] } = {}) {
  const state = { tree: buttons(), epoch: 1, failFrame: false };
  const cdp = {
    ...(epoch ? { pageEpoch: () => state.epoch } : {}),
    listFrames: () => frames,
    send: async (_id, method, _params, options = {}) => {
      if (method !== "Accessibility.getFullAXTree") throw new Error("fixture has no geometry");
      if (options.sessionId && state.failFrame) throw new Error("frame unavailable");
      return state.tree;
    },
  };
  const store = new SnapshotStore();
  const take = (options = {}) => captureSnapshot({ cdp, store, clientId: "c1", tabId: 1, url: "u", title: "t", diff: true, force: true, ...options });
  return { state, cdp, store, take };
}

test("duplicate hints count interactive role/name tuples per frame before pagination", () => {
  const main = buildEntries(buttons());
  const frame = buildEntries(buttons(), { frame: "f1" });
  const entries = [...main, ...frame, ...buildEntries(axTree([{ role: "heading", name: "Same" }, { role: "heading", name: "Same" }]))];
  const page = renderSnapshot(entries, { maxNodes: 1, offset: 1 });
  assert.match(page.text, /\[dup=2\/2\]/);
  assert.deepEqual(page.duplicates, [{ frame: null, role: "button", name: "Save", refs: [main[1].ref], count: 2 }]);
  assert.equal(page.duplicatesTruncated, false);
  const out = renderSnapshot(entries);
  assert.equal((out.text.match(/\[dup=1\/2\]/g) ?? []).length, 2);
  assert.equal(out.duplicates.length, 2);
  assert.equal(out.duplicates.some(group => group.role === "heading"), false);
  assert.equal(renderSnapshot(buildEntries(buttons(1))).text.includes("[dup="), false);
  const distinct = buildEntries(axTree([{ role: "button", name: "a\u0001b" }, { role: "button", name: "a" }, { role: "link", name: "a\u0001b" }]));
  assert.deepEqual(renderSnapshot(distinct).duplicates, []);
});

test("duplicate metadata bounds groups and references while keeping true line counts", () => {
  const pairs = Array.from({ length: 41 }, (_, i) => [{ role: "button", name: `name-${i}` }, { role: "button", name: `name-${i}` }]).flat();
  const groups = renderSnapshot(buildEntries(axTree(pairs)), { maxNodes: 1000 });
  assert.equal(groups.duplicates.length, 40);
  assert.equal(groups.duplicatesTruncated, true);
  const refs = renderSnapshot(buildEntries(buttons(205)), { maxNodes: 1000 });
  assert.equal(refs.duplicates[0].refs.length, 200);
  assert.equal(refs.duplicates[0].count, 205);
  assert.equal(refs.duplicatesTruncated, true);
  assert.match(refs.text, /\[dup=205\/205\]/);
});

test("exact unchanged predecessor reuses observation without new ref identities", async () => {
  const f = fixture();
  const one = await f.take();
  const two = await f.take();
  assert.deepEqual(two.rendered.reused, { used: true, reason: "exact_unchanged_predecessor", sourceGeneration: one.record.generation });
  assert.deepEqual(two.entries.map(entry => entry.ref), one.entries.map(entry => entry.ref));
  assert.equal(two.record.byRef.size, one.record.byRef.size);
  assert.equal(two.rendered.changed, false);
  assert.equal(two.rendered.unifiedDiff, "");
  f.state.tree = buttons(3);
  const three = await f.take();
  assert.deepEqual(three.rendered.reused, { used: false });
  assert.equal(three.record.byRef.size, 3);
});

test("reuse refuses changed scope, title, epoch, client, tab, boxes, or missing epoch", async () => {
  for (const change of [{ interactiveOnly: true }, { depth: 2 }, { includeText: false }, { title: "other" }, { url: "other" }, { clientId: "c2" }, { tabId: 2 }, { includeBoxes: true }, { frames: false }, { maxFrames: 1 }]) {
    const f = fixture();
    await f.take();
    assert.deepEqual((await f.take(change)).rendered.reused, { used: false }, JSON.stringify(change));
  }
  const changed = fixture();
  await changed.take();
  changed.state.epoch++;
  assert.deepEqual((await changed.take()).rendered.reused, { used: false });
  const unknown = fixture({ epoch: false });
  await unknown.take();
  assert.deepEqual((await unknown.take()).rendered.reused, { used: false });
  const direct = renderSnapshot(buildEntries(buttons()), { prev: previous(buildEntries(buttons())), diff: true, url: "u", title: "t", epoch: 1 });
  assert.deepEqual(direct.reused, { used: false });
});

test("reuse refuses changed entry evidence and unavailable frame observations", async () => {
  for (const change of [entry => entry.depth++, entry => entry.path.push("changed"), entry => entry.axNodeId += "x", entry => entry.flags.push("required")]) {
    const f = fixture();
    const first = await f.take();
    change(first.record.entries[0]);
    assert.deepEqual((await f.take()).rendered.reused, { used: false });
  }
  const f = fixture({ frames: [{ alias: "f1", sessionId: "child", url: "frame" }] });
  f.state.failFrame = true;
  await f.take();
  assert.deepEqual((await f.take()).rendered.reused, { used: false });
});

test("unified snapshot diff preserves existing delta and records additions and replacements", () => {
  const entries = buildEntries(buttons(3));
  const before = entries.slice(0, 2);
  const out = renderSnapshot(entries, { prev: previous(before), diff: true, url: "u", title: "t", epoch: 1 });
  assert.equal(out.mode, "diff");
  assert.equal(out.delta.added, 1);
  assert.equal(out.changed, true);
  assert.match(out.unifiedDiff, /^--- before snapshot #3\n\+\+\+ after snapshot #0\n/);
  assert.equal(out.unifiedDiff.split("\n").filter(line => line.startsWith("+ ")).length, 1);
  assert.equal(out.unifiedDiffTruncated, false);
  const replacement = entries.map(entry => ({ ...entry }));
  replacement[1].name = "Changed";
  const changed = renderSnapshot(replacement, { prev: previous(entries), diff: true, url: "u", title: "t", epoch: 1 });
  assert.match(changed.unifiedDiff, /- .*Save/);
  assert.match(changed.unifiedDiff, /\+ .*Changed/);
  const singlePage = renderSnapshot(replacement, { prev: previous(entries), diff: true, url: "u", title: "t", epoch: 1, maxNodes: 1 });
  assert.equal(singlePage.shown, 1);
  assert.equal(singlePage.unifiedDiff.split("\n").filter(line => /^[+-] /.test(line)).length, 2);
});

test("unified diff refuses unavailable predecessors and explicitly reports overflow", () => {
  const entries = buildEntries(buttons(100, "x".repeat(160)));
  const before = entries.map(entry => ({ ...entry, name: "y".repeat(160) }));
  const large = renderSnapshot(entries, { prev: previous(before), diff: true, url: "u", title: "t", epoch: 1, maxNodes: 1000 });
  assert.equal(large.unifiedDiff, null);
  assert.equal(large.unifiedDiffTruncated, true);
  assert.equal(large.changed, true);
  const small = renderSnapshot(entries.slice(0, 20), { prev: previous(before.slice(0, 20)), diff: true, url: "u", title: "t", epoch: 1, maxNodes: 10 });
  assert.equal(small.unifiedDiff, null);
  assert.equal(small.unifiedDiffTruncated, true);
  const unknown = renderSnapshot(entries, { diff: true, url: "u" });
  assert.equal(unknown.unifiedDiff, null);
  assert.equal(unknown.changed, null);
});


test("unrepresented structural and signature changes never claim an unchanged diff", () => {
  const base = buildEntries(axTree([{ role: "button", name: "A" }, { role: "button", name: "B" }, { role: "button", name: "C" }]));
  const cases = [
    entries => [entries[1], entries[0], entries[2]],
    entries => { entries[0].depth++; return entries; },
    entries => { entries[0].path = ["new parent"]; return entries; },
    entries => { entries[0].frame = "f2"; return entries; },
    entries => { entries[0].backendNodeId++; return entries; },
    entries => { entries[0].axNodeId += "changed"; return entries; },
  ];
  for (const transform of cases) {
    const after = transform(base.map(entry => ({ ...entry, flags: [...entry.flags], path: [...entry.path] })));
    const out = renderSnapshot(after, { prev: previous(base), diff: true, url: "u", title: "t", epoch: 1 });
    assert.equal(out.changed, true);
    assert.equal(out.mode, "full");
    assert.equal(out.unifiedDiff, null);
    assert.equal(out.reused.used, false);
  }
  const old = base.map(entry => ({ ...entry }));
  old[0].flags = ["a,b"];
  const after = old.map(entry => ({ ...entry }));
  after[0].flags = ["a", "b"];
  const collided = renderSnapshot(after, { prev: previous(old), diff: true, url: "u", title: "t", epoch: 1 });
  assert.equal(collided.changed, true);
  assert.equal(collided.mode, "full");
  assert.equal(collided.unifiedDiff, null);
  const mixed = base.map(entry => ({ ...entry, path: [...entry.path] }));
  mixed[0].path.push("new parent");
  mixed[1].name = "Changed";
  const incomplete = renderSnapshot(mixed, { prev: previous(base), diff: true, url: "u", title: "t", epoch: 1 });
  assert.equal(incomplete.changed, true);
  assert.equal(incomplete.mode, "diff");
  assert.equal(incomplete.delta.changed, 1);
  assert.equal(incomplete.unifiedDiff, null);
});


test("an empty change page cannot claim the whole observation is unchanged", () => {
  const entries = buildEntries(buttons(3));
  const out = renderSnapshot(entries, { prev: previous(entries.slice(0, 2)), diff: true, url: "u", title: "t", epoch: 1, offset: 1 });
  assert.equal(out.shown, 0);
  assert.equal(out.changed, true);
  assert.equal(out.unifiedDiff, null);
  assert.equal(out.unifiedDiffTruncated, false);
});


test("fallback refs remain generation-scoped and prevent exact observation reuse", async () => {
  const f = fixture();
  for (const node of f.state.tree.nodes) delete node.backendDOMNodeId;
  const first = await f.take();
  const second = await f.take();
  assert.deepEqual(second.rendered.reused, { used: false });
  assert.equal(second.record.byRef.size, 2);
  assert.ok(first.entries.every(entry => entry.ref.startsWith(`s${first.record.generation}i`)));
  assert.ok(second.entries.every(entry => entry.ref.startsWith(`s${second.record.generation}i`)));
  assert.notDeepEqual(second.entries.map(entry => entry.ref), first.entries.map(entry => entry.ref));
});
