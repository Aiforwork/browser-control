import test from "node:test";
import assert from "node:assert/strict";
import { axTree } from "../harness.mjs";
import { buildEntries, renderSnapshot } from "../../lib/snapshot.js";
import { SnapshotStore } from "../../lib/refs.js";

/** root > banner > link; root > main > heading, paragraph(text), button */
function page(extra = []) {
  return axTree([
    { role: "RootWebArea", name: "Test" },
    { role: "banner", parent: 0 },
    { role: "link", name: "Home", parent: 1 },
    { role: "main", parent: 0 },
    { role: "heading", name: "Welcome", props: { level: 1 }, parent: 3 },
    { role: "paragraph", parent: 3 },
    { role: "StaticText", name: "Hello world", parent: 5 },
    { role: "button", name: "Alpha", props: { disabled: true }, parent: 3 },
    { role: "button", name: "Beta", parent: 3 },
    ...extra,
  ]);
}

test("keeps document order instead of interactive-first", () => {
  const entries = buildEntries(page());
  const names = entries.map((e) => e.name);
  assert.deepEqual(names, ["Home", "Welcome", "Hello world", "Alpha", "Beta"]);
});

test("assigns stable refs by backendNodeId", () => {
  const entries = buildEntries(page());
  const alpha = entries.find((e) => e.name === "Alpha");
  assert.equal(alpha.ref, `e${alpha.backendNodeId}`);
  assert.equal(new Set(entries.map((e) => e.ref)).size, entries.length);
});

test("renders flags, refs and text nodes", () => {
  const entries = buildEntries(page());
  const out = renderSnapshot(entries, {
    url: "https://example.test/",
    title: "Test",
    generation: 3,
    maxNodes: 50,
  });
  assert.match(out.text, /- button "Alpha" \[disabled\] \[ref=e\d+\]/);
  assert.match(out.text, /- text: Hello world/);
  assert.match(out.text, /Snapshot #3/);
  assert.equal(out.nextOffset, null);
});

test("interactiveOnly drops text and structure", () => {
  const entries = buildEntries(page(), { interactiveOnly: true });
  assert.deepEqual(entries.map((e) => e.role), ["link", "button", "button"]);
});

test("maxDepth prunes deep nodes", () => {
  const deep = axTree([
    { role: "RootWebArea" },
    { role: "main", parent: 0 },
    { role: "region", parent: 1 },
    { role: "button", name: "Deep", parent: 2 },
  ]);
  const entries = buildEntries(deep, { maxDepth: 2 });
  assert.equal(entries.find((e) => e.name === "Deep"), undefined);
});

test("pagination reports offset and nextOffset honestly", () => {
  const entries = buildEntries(page());
  const out = renderSnapshot(entries, { generation: 1, maxNodes: 2, offset: 2, url: "u" });
  assert.equal(out.shown, 2);
  assert.equal(out.nextOffset, 4);
  assert.match(out.text, /offset=4/);
  assert.match(out.text, /hien 3-4\/5/);
});

test("diff prints only changes when the page is mostly stable", () => {
  const store = new SnapshotStore();
  const first = buildEntries(page());
  const prev = store.set("c1", 1, { url: "u", title: "t", entries: first });

  const second = buildEntries(page());
  // Doi ten Beta -> Beta 2 bang cach sua truc tiep entry da build
  const idx = second.findIndex((e) => e.name === "Beta");
  second[idx] = { ...second[idx], name: "Beta 2" };

  const out = renderSnapshot(second, {
    prev,
    diff: true,
    url: "u",
    generation: 2,
    maxNodes: 50,
  });
  assert.equal(out.mode, "diff");
  assert.match(out.text, /Diff vs snapshot #1/);
  assert.match(out.text, /~ button "Beta 2"/);
  assert.doesNotMatch(out.text, /- button "Alpha"/);
});

test("diff falls back to full snapshot when most of the page changed", () => {
  const store = new SnapshotStore();
  const prev = store.set("c1", 1, { url: "u", title: "t", entries: buildEntries(page()) });
  const other = buildEntries(
    axTree([
      { role: "RootWebArea" },
      { role: "main", parent: 0 },
      { role: "button", name: "X", parent: 1 },
      { role: "button", name: "Y", parent: 1 },
    ]),
  );
  const out = renderSnapshot(other, { prev, diff: true, url: "u", generation: 2 });
  assert.equal(out.mode, "full");
  assert.match(out.text, /- button "X"/);
});

test("ignored wrapper nodes still expose their children", () => {
  const tree = axTree([
    { role: "RootWebArea" },
    { role: "generic", ignored: true, parent: 0 },
    { role: "button", name: "Inside ignored", parent: 1 },
  ]);
  const entries = buildEntries(tree);
  assert.equal(entries.some((e) => e.name === "Inside ignored"), true);
});

test("empty page renders a header and no nodes", () => {
  const out = renderSnapshot([], { url: "about:blank", generation: 1 });
  assert.match(out.text, /Page: about:blank/);
  assert.match(out.text, /0 node/);
});

test("iframe entries keep the f<alias> ref prefix and a frame header", () => {
  const entries = buildEntries(page(), { frame: "f1" });
  assert.ok(entries.length > 0);
  assert.ok(entries.every((e) => e.ref.startsWith("f1e")));
  const out = renderSnapshot(entries, {
    url: "https://top.test/",
    generation: 1,
    frames: new Map([["f1", { url: "https://frame.test/" }]]),
  });
  assert.match(out.text, /- iframe \[frame=f1\] https:\/\/frame\.test\//);
  assert.match(out.text, /Frames \(1\): f1=https:\/\/frame\.test\//);
  assert.match(out.text, /\[ref=f1e\d+\]/);
});
