// test/unit/snapshot-cache.test.mjs — T57: AX tree cache + ordered delta
//
// Nguyen tac an toan duoc kiem o day:
//   1. Cache chi song trong MOT generation cua trang (epoch + attach + DOM seq)
//      va trong MOT client. Doi bat ky tin hieu nao -> doc lai.
//   2. Moi snapshot van tao generation moi va tinh lai ref. Ref cua generation
//      cu khong duoc tai su dung mot cach am tham.
//   3. Delta chi in ref dang co trong store hien tai; node da bi go khong in ref.
//   4. Cache bi gioi han va bi xoa khi dong tab / release.

import test from "node:test";
import assert from "node:assert/strict";
import { FakeCdp, axTree, createChromeMock } from "../harness.mjs";
import { captureSnapshot } from "../../lib/ax.js";
import { SnapshotStore } from "../../lib/refs.js";
import { CdpManager } from "../../lib/cdp.js";
import { buildEntries, renderSnapshot } from "../../lib/snapshot.js";

const TAB = 1;
const URL_ = "https://cache.test/";

const IDS = new Map();
/** backendNodeId on dinh theo ten (khong theo vi tri) de ref khong doi khi chen/xoa. */
function idOf(name, base) {
  const key = `${base}:${name}`;
  if (!IDS.has(key)) IDS.set(key, base + IDS.size);
  return IDS.get(key);
}

function tree(names = ["Alpha", "Beta", "Gamma"], base = 1000) {
  const spec = [
    { role: "RootWebArea", name: "Cache" },
    { role: "main", parent: 0 },
  ];
  for (const name of names) {
    spec.push({ role: "button", name, parent: 1, backendNodeId: idOf(name, base) });
  }
  return axTree(spec);
}

/** Bo header generation de so sanh noi dung giua 2 snapshot. */
const stableText = (text) => String(text).replace(/Snapshot #\d+/g, "Snapshot #N");

function world({ names = ["Alpha", "Beta", "Gamma"] } = {}) {
  const state = { tree: tree(names), reads: 0 };
  const cdp = new FakeCdp((_tabId, method) => {
    if (method === "Accessibility.getFullAXTree") {
      state.reads++;
      return state.tree;
    }
    return {};
  });
  cdp.epoch = 1;
  cdp.attachSeq = 1;
  cdp.domSeqValue = 1;
  // FakeCdp is a legacy fixture with no identity capability unless seeded. This
  // world models one stable proven document so the pre-existing cache
  // assertions stay meaningful (production proof cases use the real manager).
  cdp.docDocs.set(`${TAB}:ROOT`, { loaderId: "L-cache-1", parentId: null, url: URL_ });
  const store = new SnapshotStore();
  const snap = (extra = {}) =>
    captureSnapshot({
      cdp,
      store,
      clientId: "c1",
      tabId: TAB,
      url: URL_,
      title: "Cache",
      maxNodes: 50,
      frames: false,
      ...extra,
    });
  return { state, cdp, store, snap };
}

const refsIn = (text) => [...text.matchAll(/\[ref=([^\]]+)\]/g)].map((m) => m[1]);

// --------------------------------------------------------------- cache hits

test("warm snapshot reuses the AX tree and re-derives refs for a new generation", async () => {
  const { cdp, store, snap } = world();
  const first = await snap();
  const second = await snap();

  assert.equal(cdp.callsOf("Accessibility.getFullAXTree").length, 1, "second snapshot must not re-read AX");
  assert.equal(second.record.generation, first.record.generation + 1);
  assert.equal(stableText(second.rendered.text), stableText(first.rendered.text), "cold output is unchanged when the page did not change");
  assert.deepEqual(
    second.entries.map((e) => e.ref),
    first.entries.map((e) => e.ref),
    "same nodes keep the same backendNodeId refs",
  );
  assert.equal(store.axCache.stats().hits, 1);
});

test("snapshot force bypasses a warm AX cache after JS-only DOM mutation", async () => {
  const { cdp, store, snap } = world();
  await snap();
  await snap({ force: true });
  assert.equal(cdp.callsOf("Accessibility.getFullAXTree").length, 2);
  assert.equal(store.axCache.stats().hits, 0, "force must not serve the warm tree");
});

test("the tree cache is per client: another IDE cannot be served stale nodes", async () => {
  const { cdp, store, snap } = world();
  await snap();
  await captureSnapshot({
    cdp,
    store,
    clientId: "c2",
    tabId: TAB,
    url: URL_,
    title: "Cache",
    maxNodes: 50,
    frames: false,
  });
  assert.equal(cdp.callsOf("Accessibility.getFullAXTree").length, 2, "each client gets its own read");
});

test("DOM mutation signal forces a fresh read (no stale warm snapshot)", async () => {
  const { cdp, snap } = world();
  const first = await snap();
  cdp.domSeqValue += 1; // vd DOM.childNodeInserted
  await snap();
  assert.equal(cdp.callsOf("Accessibility.getFullAXTree").length, 2);
  assert.equal(first.record.generation, 1);
});

// ------------------------------------------------------------- invalidation

test("navigation epoch is a miss and old refs are refused, not remapped", async () => {
  const { state, cdp, store, snap } = world();
  const first = await snap();
  const oldRef = first.entries[0].ref;

  state.tree = tree(["Zeta"], 2000);
  cdp.epoch = 2;
  const second = await snap();

  assert.equal(cdp.callsOf("Accessibility.getFullAXTree").length, 2);
  assert.equal(second.entries[0].name, "Zeta");
  assert.equal(store.axCache.stats().entries, 1, "the old generation entry is replaced, not accumulated");
  assert.ok(!second.rendered.text.includes(oldRef), "old ref must not leak into the new page snapshot");
  assert.throws(
    () => store.resolve("c1", TAB, { ref: oldRef }),
    (e) => e.code === "E_REF_NOT_FOUND",
  );
});

test("re-attaching the debugger is a miss (the document may have moved on)", async () => {
  const { cdp, snap } = world();
  await snap();
  cdp.attachSeq += 1;
  await snap();
  assert.equal(cdp.callsOf("Accessibility.getFullAXTree").length, 2);
});

test("invalidateTab (navigate/reload) and forgetTab (tab close) clear the cached tree", async () => {
  const { cdp, store, snap } = world();
  await snap();
  assert.equal(store.axCache.stats().entries, 1);

  store.invalidateTab(TAB);
  assert.equal(store.axCache.stats().entries, 0);
  await snap();
  assert.equal(cdp.callsOf("Accessibility.getFullAXTree").length, 2);

  store.forgetTab(TAB);
  assert.equal(store.axCache.stats().entries, 0);
  assert.equal(store.get("c1", TAB), null);
});

test("release (store.clear) drops every cached tree", async () => {
  const { store, snap } = world();
  await snap();
  assert.ok(store.axCache.stats().entries > 0);
  store.clear();
  assert.equal(store.axCache.stats().entries, 0);
  assert.equal(store.axCache.stats().bytes, 0);
});

test("a writer that does not come from the cache invalidates it", async () => {
  const { store, snap } = world();
  await snap();
  assert.equal(store.axCache.stats().entries, 1);
  // vd mot test/tool ghi thang vao store bang cay khac.
  store.set("c1", TAB, { url: URL_, title: "Cache", entries: [] });
  assert.equal(store.axCache.stats().entries, 0, "foreign store.set must not keep a cached tree");
});

// ---------------------------------------------------------------- cache bound

test("cache entries are bounded (LRU) and never exceed maxEntries", async () => {
  const state = { tree: tree() };
  const cdp = new FakeCdp((_tabId, method) => (method === "Accessibility.getFullAXTree" ? state.tree : {}));
  cdp.epoch = 1;
  const store = new SnapshotStore({ cache: { maxEntries: 2 } });
  for (let tabId = 1; tabId <= 4; tabId++) {
    await captureSnapshot({
      cdp,
      store,
      clientId: "c1",
      tabId,
      url: URL_,
      title: "T",
      maxNodes: 20,
      frames: false,
    });
  }
  const stats = store.axCache.stats();
  assert.equal(stats.entries, 2);
  assert.ok(stats.evictions >= 2);
});

test("cache byte budget refuses an oversized tree but snapshots still work", async () => {
  const state = { tree: tree(["A", "B", "C", "D", "E", "F"]) };
  const cdp = new FakeCdp((_tabId, method) => (method === "Accessibility.getFullAXTree" ? state.tree : {}));
  cdp.epoch = 1;
  const store = new SnapshotStore({ cache: { maxBytes: 200 } });
  const run = () =>
    captureSnapshot({ cdp, store, clientId: "c1", tabId: TAB, url: URL_, title: "T", maxNodes: 20, frames: false });

  const first = await run();
  const second = await run();
  assert.equal(store.axCache.stats().entries, 0, "oversized tree must not be retained");
  assert.equal(store.axCache.stats().bytes, 0);
  assert.equal(stableText(second.rendered.text), stableText(first.rendered.text));
  assert.equal(cdp.callsOf("Accessibility.getFullAXTree").length, 2);
});

test("cache TTL is an upper bound on staleness even when no DOM event arrives", async () => {
  const state = { tree: tree() };
  const cdp = new FakeCdp((_tabId, method) => (method === "Accessibility.getFullAXTree" ? state.tree : {}));
  cdp.epoch = 1;
  cdp.docDocs.set(`${TAB}:ROOT`, { loaderId: "L-ttl-1", parentId: null, url: URL_ });
  let clock = 0;
  const store = new SnapshotStore({ cache: { ttlMs: 100, now: () => clock } });
  const run = () =>
    captureSnapshot({ cdp, store, clientId: "c1", tabId: TAB, url: URL_, title: "T", maxNodes: 20, frames: false });

  await run();
  await run();
  assert.equal(cdp.callsOf("Accessibility.getFullAXTree").length, 1, "fresh entry is reused");
  clock = 500; // event DOM.* bi lo -> TTL phai chan
  await run();
  assert.equal(cdp.callsOf("Accessibility.getFullAXTree").length, 2);
});

// --------------------------------------------------------------------- delta

test("delta keeps document order: a removal is printed before the node that follows it", () => {
  const store = new SnapshotStore();
  const names = ["Alpha", "Beta", ...Array.from({ length: 8 }, (_, i) => `Filler ${i}`)];
  const prevEntries = buildEntries(tree(names));
  const prev = store.set("c1", TAB, { url: URL_, title: "T", entries: prevEntries });
  prev.epoch = 1;

  const current = buildEntries(tree([...names.filter((n) => n !== "Beta"), "Delta"]));
  const out = renderSnapshot(current, {
    prev,
    diff: true,
    url: URL_,
    generation: 2,
    epoch: 1,
    maxNodes: 50,
  });

  assert.equal(out.mode, "diff");
  const lines = out.text.split("\n");
  const removedAt = lines.findIndex((l) => /^- button "Beta"/.test(l));
  const addedAt = lines.findIndex((l) => /^\+ button "Delta"/.test(l));
  assert.ok(removedAt >= 0 && addedAt >= 0);
  assert.ok(removedAt < addedAt, "removed Beta sits before the later added node");
  assert.ok(lines.findIndex((l) => l.includes('"Alpha"')) === -1, "unchanged Alpha is not printed");
  assert.match(out.text, /\+1 -1 ~0/);
});

test("delta never prints a ref for a removed node, and every printed ref resolves", () => {
  const store = new SnapshotStore();
  const names = ["Alpha", "Beta", ...Array.from({ length: 8 }, (_, i) => `Filler ${i}`)];
  const prev = store.set("c1", TAB, {
    url: URL_,
    title: "T",
    entries: buildEntries(tree(names)),
  });
  prev.epoch = 1;

  const current = buildEntries(tree([...names.filter((n) => n !== "Beta"), "Delta"]));
  const record = store.set("c1", TAB, { url: URL_, title: "T", entries: current, epoch: 1 });
  const out = renderSnapshot(record.entries, {
    prev,
    diff: true,
    url: URL_,
    generation: record.generation,
    epoch: 1,
    maxNodes: 50,
  });

  const refs = refsIn(out.text);
  assert.ok(refs.length > 0);
  for (const ref of refs) {
    assert.ok(record.byRef.has(ref), `delta printed ref ${ref} that is not in the current snapshot`);
    assert.equal(store.resolve("c1", TAB, { ref }).entry.ref, ref);
  }
  const removedLines = out.text.split("\n").filter((l) => l.startsWith("- "));
  assert.equal(removedLines.length, 1);
  assert.doesNotMatch(removedLines[0], /\[ref=/);
  assert.match(removedLines[0], /Beta/);
});

test("delta paginates the change list and reports the honest offset", () => {
  const names = Array.from({ length: 12 }, (_, i) => `B${i}`);
  const store = new SnapshotStore();
  const prev = store.set("c1", TAB, { url: URL_, title: "T", entries: buildEntries(tree(names)) });
  prev.epoch = 1;

  // Doi ten 3 node cuoi (giu nguyen backendNodeId -> 3 thay doi "~").
  const current = buildEntries(tree(names));
  for (const idx of [9, 10, 11]) current[idx] = { ...current[idx], name: `X${idx}` };

  const first = renderSnapshot(current, { prev, diff: true, url: URL_, generation: 2, epoch: 1, maxNodes: 2, offset: 0 });
  assert.equal(first.mode, "diff");
  assert.equal(first.shown, 2);
  assert.equal(first.nextOffset, 2);
  assert.equal(first.delta.total, 3);
  assert.match(first.text, /~ button "X9"/);
  assert.match(first.text, /offset=2/);

  const second = renderSnapshot(current, { prev, diff: true, url: URL_, generation: 2, epoch: 1, maxNodes: 2, offset: 2 });
  assert.equal(second.shown, 1);
  assert.equal(second.nextOffset, null);
  assert.match(second.text, /~ button "X11"/);
  assert.doesNotMatch(second.text, /~ button "X9"/);
});

test("an unchanged page produces an empty delta (no node lines, no refs)", () => {
  const store = new SnapshotStore();
  const prev = store.set("c1", TAB, { url: URL_, title: "T", entries: buildEntries(tree()) });
  prev.epoch = 1;
  const out = renderSnapshot(buildEntries(tree()), { prev, diff: true, url: URL_, generation: 2, epoch: 1 });
  assert.equal(out.mode, "diff");
  assert.equal(out.delta.total, 0);
  assert.doesNotMatch(out.text, /\[ref=/);
  assert.match(out.text, /khong doi/);
});

test("delta refuses to run across generations (epoch mismatch falls back to a full snapshot)", () => {
  const store = new SnapshotStore();
  const prev = store.set("c1", TAB, { url: URL_, title: "T", entries: buildEntries(tree(["Alpha"])) });
  prev.epoch = 1;
  const out = renderSnapshot(buildEntries(tree(["Alpha"])), {
    prev,
    diff: true,
    url: URL_,
    generation: 2,
    epoch: 2,
  });
  assert.equal(out.mode, "full");
  assert.match(out.text, /- button "Alpha"/);
});

test("a DOM change seen through captureSnapshot returns an ordered delta with live refs", async () => {
  const names = ["Alpha", "Beta", ...Array.from({ length: 8 }, (_, i) => `Filler ${i}`)];
  const { state, cdp, snap } = world({ names });
  await snap();

  state.tree = tree([...names.map((n) => (n === "Beta" ? "Renamed" : n)), "Delta"]);
  cdp.domSeqValue += 1;
  const out = await snap({ diff: true });

  assert.equal(out.rendered.mode, "diff");
  assert.match(out.rendered.text, /\+ button "Renamed"/);
  assert.match(out.rendered.text, /\+ button "Delta"/);
  for (const ref of refsIn(out.rendered.text)) {
    assert.ok(out.record.byRef.has(ref), `stale ref ${ref} in delta`);
  }
});

// NX01B_SLOT

// --------------------------------------------- NX01b identity business tests
// Run on the real cache path and must demonstrate ACTUAL stale reuse on the
// pre-NX01b baseline, not a missing-method error.

function identityWorld() {
  const state = {
    main: tree(["Alpha", "Beta"]),
    child: axTree([
      { role: "RootWebArea", name: "Child" },
      { role: "main", parent: 0 },
      { role: "button", name: "ChildA", parent: 1 },
    ]),
  };
  const cdp = new FakeCdp((_tabId, method) =>
    method === "Accessibility.getFullAXTree" ? state.main : {},
  );
  cdp.epoch = 1;
  cdp.attachSeq = 1;
  cdp.domSeqValue = 1;
  cdp.docDocs.set(`${TAB}:ROOT`, { loaderId: "L-id-1", parentId: null, url: URL_ });
  const rawSend = cdp.send.bind(cdp);
  cdp.childReads = 0;
  cdp.send = async (tabId, method, params = {}, opts = {}) => {
    if (method === "Accessibility.getFullAXTree" && opts.sessionId) {
      cdp.childReads++;
      return state.child;
    }
    return rawSend(tabId, method, params, opts);
  };
  const store = new SnapshotStore();
  return { state, cdp, store };
}

test("child document change must not be reported reusable (parent aggregate)", async () => {
  const { state, cdp, store } = identityWorld();
  cdp.frames.set(TAB, [
    { alias: "f1", sessionId: "S1", targetId: "T1", frameId: "F-child", url: "https://child.test/", title: "", type: "iframe" },
  ]);
  cdp.docDocs.set(`${TAB}:ROOT`, { loaderId: "L-main-1", parentId: null, url: URL_ });
  cdp.docDocs.set(`${TAB}:F-child`, { loaderId: "L-child-1", parentId: "ROOT", url: "https://child.test/" });
  const snap = (extra = {}) =>
    captureSnapshot({
      cdp,
      store,
      clientId: "c1",
      tabId: TAB,
      url: URL_,
      title: "Cache",
      maxNodes: 50,
      ...extra,
    });

  const first = await snap({ diff: true, frames: true, maxFrames: 1 });
  const childReadsAfterFirst = cdp.childReads;
  state.child = axTree([
    { role: "RootWebArea", name: "Child" },
    { role: "main", parent: 0 },
    { role: "button", name: "ChildB", parent: 1 },
  ]);
  // The child document actually navigated: its loaderId changes.
  cdp.docDocs.set(`${TAB}:F-child`, { loaderId: "L-child-2", parentId: "ROOT", url: "https://child.test/next" });
  const second = await snap({ diff: true, frames: true, maxFrames: 1 });
  const childReadsAfterSecond = cdp.childReads;

  assert.ok(
    childReadsAfterSecond > childReadsAfterFirst,
    "a changed child document must trigger a fresh child AX read, not a stale cache hit",
  );
  assert.equal(
    second.rendered.reused?.used,
    false,
    "parent aggregate observation must not be reported reusable after a child document change",
  );
});

test("same-document URL change must not be reported reusable", async () => {
  const { cdp, store } = identityWorld();
  const snap = (extra = {}) =>
    captureSnapshot({
      cdp,
      store,
      clientId: "c1",
      tabId: TAB,
      url: URL_,
      title: "Cache",
      maxNodes: 50,
      frames: false,
      ...extra,
    });

  const first = await snap({ diff: true });
  cdp.softSeq = 1;
  cdp.currentUrl = URL_ + "#section";
  const second = await snap({ diff: true });

  assert.notEqual(second.rendered.reused?.used, true, "soft navigation must force an observation miss");
  assert.ok(second.record.generation > first.record.generation);
});

// NX01B_EXTRA

// ------------------------------------------ NX01b correction regressions (B1/B3/B5/B7)

test("an unknown child frame is a cache miss, never a root fallback", async () => {
  const { mock, cdp, counts, store } = identityWorldManager();
  await cdp.ensureAttached(TAB);
  mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L-main-1", url: URL_ } });
  // Alias registered, but its Frame.id is still unproven: no session-scoped tree.
  mock.emitDebuggerEvent(TAB, "Target.attachedToTarget", {
    sessionId: "S1",
    targetInfo: { targetId: "T1", type: "iframe", url: "https://child.test/" },
  });

  const snap = () =>
    captureSnapshot({ cdp, store, clientId: "c1", tabId: TAB, url: URL_, title: "C", maxNodes: 50, frames: true, maxFrames: 1, force: true });
  await snap();
  const before = counts.child;
  await snap();
  assert.ok(counts.child > before, "an unproven child must be re-read, never served the root tree");
});

test("a real navigatedWithinDocument event forces a miss even with the same caller URL", async () => {
  const { mock, cdp, store } = identityWorldManager();
  await cdp.ensureAttached(TAB);
  mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L-1", url: URL_ } });

  const snap = () =>
    captureSnapshot({ cdp, store, clientId: "c1", tabId: TAB, url: URL_, title: "C", maxNodes: 50, frames: false, diff: true });

  const first = await snap();
  mock.emitDebuggerEvent(TAB, "Page.navigatedWithinDocument", { frameId: "ROOT", url: URL_ + "#x" });
  const second = await snap();

  assert.notEqual(second.rendered.reused?.used, true, "trusted soft navigation must not report reuse");
  assert.ok(second.record.generation > first.record.generation);
});

test("a first child commit invalidates the parent aggregate even without a prior loader", async () => {
  const { mock, cdp, store } = identityWorldManager();
  await cdp.ensureAttached(TAB);
  mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L-1", url: URL_ } });
  const snap = () =>
    captureSnapshot({ cdp, store, clientId: "c1", tabId: TAB, url: URL_, title: "C", maxNodes: 50, frames: true, maxFrames: 1, diff: true });

  const first = await snap();
  // First-ever commit for this child: no previous loader exists.
  mock.emitDebuggerEvent(TAB, "Target.attachedToTarget", {
    sessionId: "S1",
    targetInfo: { targetId: "T1", type: "iframe", url: "https://child.test/" },
  });
  mock.emitDebuggerEvent(TAB, "Page.frameNavigated", {
    frame: { id: "F-first", parentId: "ROOT", loaderId: "L-c1", url: "https://child.test/" },
  }, "S1");
  const second = await snap();
  assert.notEqual(second.rendered.reused?.used, true, "a first child commit must invalidate the parent aggregate");
  assert.ok(first);
});

test("an absent authoritative loader clears the previous proof instead of keeping it", async () => {
  const { mock, cdp } = identityWorldManager();
  await cdp.ensureAttached(TAB);
  mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L-1", url: URL_ } });
  assert.equal(cdp.docIdentity(TAB).known, true);
  mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", url: URL_ + "no-loader" } });
  const ident = cdp.docIdentity(TAB);
  assert.equal(ident.known, false, "a missing loader must invalidate the old proof");
  assert.equal(ident.loaderId, null);
});

function identityWorldManager() {
  const mock = createChromeMock({ tabs: [{ id: TAB, title: "C", url: URL_, active: true, windowId: 10 }] });
  const cdp = new CdpManager({ callTimeoutMs: 500 });
  cdp.init();
  const counts = { main: 0, child: 0 };
  const rawSend = cdp.rawSend.bind(cdp);
  cdp.rawSend = async (tabId, method, params = {}, timeoutMs, sessionId = null) => {
    if (method === "Accessibility.getFullAXTree") {
      if (sessionId) counts.child++;
      else counts.main++;
      return tree(["Alpha", "Beta"]);
    }
    if (method === "Page.getFrameTree") {
      return { frameTree: { frame: { id: "ROOT", loaderId: "L-1", url: URL_ } } };
    }
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };
  return { mock, cdp, counts, store: new SnapshotStore() };
}
