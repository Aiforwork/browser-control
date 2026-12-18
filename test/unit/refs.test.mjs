import test from "node:test";
import assert from "node:assert/strict";
import { SnapshotStore, makeRef, parseRef } from "../../lib/refs.js";

const entry = (backendNodeId, name, role = "button") => ({ backendNodeId, name, role });

function seed(store, clientId, tabId, entries, { url = "https://a.test/", epoch = 0 } = {}) {
  return store.set(clientId, tabId, { url, title: "t", entries, epoch, source: "test" });
}

test("two clients get independent snapshot stores for the same tab", () => {
  const store = new SnapshotStore();
  const a = seed(store, "c1", 7, [entry(100, "Alpha")]);
  const b = seed(store, "c2", 7, [entry(200, "Zeta")]);

  assert.equal(a.byIndex.get(0).name, "Alpha");
  assert.equal(b.byIndex.get(0).name, "Zeta");
  assert.equal(store.get("c1", 7).byIndex.get(0).name, "Alpha");
});

test("a client's ref keeps pointing at its own node after another client snapshots", () => {
  const store = new SnapshotStore();
  const a = seed(store, "c1", 7, [entry(100, "Alpha"), entry(101, "Beta")]);
  const alphaRef = [...a.byRef.keys()][0];

  seed(store, "c2", 7, [entry(200, "Zeta"), entry(100, "Alpha")]);

  const { entry: resolved } = store.resolve("c1", 7, { ref: alphaRef });
  assert.equal(resolved.name, "Alpha");
  assert.equal(resolved.backendNodeId, 100);
});

test("ref from another client is rejected, not silently remapped", () => {
  const store = new SnapshotStore();
  seed(store, "c1", 7, [entry(100, "Alpha")]);
  const b = seed(store, "c2", 7, [entry(200, "Zeta")]);
  const bRef = [...b.byRef.keys()][0];

  assert.throws(
    () => store.resolve("c1", 7, { ref: bRef }),
    (e) => e.code === "E_REF_NOT_FOUND",
  );
});

test("element_index is resolved inside the caller's snapshot", () => {
  const store = new SnapshotStore();
  seed(store, "c1", 7, [entry(100, "Alpha"), entry(101, "Beta")]);
  seed(store, "c2", 7, [entry(200, "Zeta")]);
  assert.equal(store.resolve("c1", 7, { element_index: 1 }).entry.name, "Beta");
  assert.equal(store.resolve("c2", 7, { element_index: 0 }).entry.name, "Zeta");
});

test("missing snapshot yields E_NEED_SNAPSHOT", () => {
  const store = new SnapshotStore();
  assert.throws(
    () => store.resolve("c1", 7, { ref: "e100" }),
    (e) => e.code === "E_NEED_SNAPSHOT" && /snapshot/.test(e.hint),
  );
});

test("out-of-range index yields an actionable error", () => {
  const store = new SnapshotStore();
  seed(store, "c1", 7, [entry(100, "Alpha")]);
  assert.throws(
    () => store.resolve("c1", 7, { element_index: 9 }),
    (e) => e.code === "E_REF_NOT_FOUND" && e.details.count === 1,
  );
});

test("invalidateTab removes snapshots of every client but keeps other tabs", () => {
  const store = new SnapshotStore();
  seed(store, "c1", 7, [entry(100, "A")]);
  seed(store, "c2", 7, [entry(200, "B")]);
  seed(store, "c1", 8, [entry(300, "C")]);
  store.invalidateTab(7);
  assert.equal(store.get("c1", 7), null);
  assert.equal(store.get("c2", 7), null);
  assert.ok(store.get("c1", 8));
});

test("invalidateClient only drops that client", () => {
  const store = new SnapshotStore();
  seed(store, "c1", 7, [entry(100, "A")]);
  seed(store, "c2", 7, [entry(200, "B")]);
  store.invalidateClient("c1");
  assert.equal(store.get("c1", 7), null);
  assert.ok(store.get("c2", 7));
});

test("ref hints survive navigation invalidate but not tab close", () => {
  const store = new SnapshotStore();
  const snap = seed(store, "c1", 7, [entry(100, "Alpha")]);
  const ref = [...snap.byRef.keys()][0];
  assert.equal(store.hintFor("c1", ref).name, "Alpha");

  store.invalidateTab(7);
  assert.equal(store.get("c1", 7), null);
  assert.equal(store.hintFor("c1", ref).role, "button");

  store.forgetTab(7);
  assert.equal(store.hintFor("c1", ref), null);
});

test("ref hints are isolated per client and expire", () => {
  const store = new SnapshotStore({ hintTtlMs: 10 });
  const snap = seed(store, "c1", 7, [entry(100, "Alpha")]);
  const ref = [...snap.byRef.keys()][0];
  assert.equal(store.hintFor("c2", ref), null);
  return new Promise((resolve) => {
    setTimeout(() => {
      assert.equal(store.hintFor("c1", ref), null);
      resolve();
    }, 25);
  });
});

test("refs for nodes without backendNodeId are generation-scoped", () => {
  const store = new SnapshotStore();
  const a = seed(store, "c1", 7, [{ name: "text-only", role: "text" }]);
  const ref = a.byIndex.get(0).ref;
  assert.match(ref, /^s\d+i0$/);
});

test("frame refs use the f<alias> prefix and parse back", () => {
  assert.equal(makeRef({ backendNodeId: 123, frame: "f1", role: "button" }, 1), "f1e123");
  assert.deepEqual(parseRef("f1e123"), { frame: "f1", backendNodeId: 123 });
  assert.deepEqual(parseRef("e9"), { frame: null, backendNodeId: 9 });
  assert.equal(parseRef("nope"), null);
});

test("frame entries are stored and resolved with their alias", () => {
  const store = new SnapshotStore();
  const snap = seed(store, "c1", 7, [
    { backendNodeId: 100, name: "top", role: "button" },
    { backendNodeId: 200, name: "in-frame", role: "button", frame: "f2" },
  ]);
  assert.ok(snap.byRef.has("e100"));
  assert.ok(snap.byRef.has("f2e200"));
  assert.equal(store.resolve("c1", 7, { ref: "f2e200" }).entry.frame, "f2");
});

test("stats and memory cap stay bounded", () => {
  const store = new SnapshotStore({ maxEntries: 3 });
  for (let i = 0; i < 6; i++) seed(store, `c${i}`, 1, [entry(100 + i, `n${i}`)]);
  assert.equal(store.stats().entries, 3);
});

test("ref hints persist to session storage and lazy-hydrate after MV3 worker restart", async () => {
  const sessionData = {};
  const area = {
    get: async () => ({ ...sessionData }),
    set: async (obj) => Object.assign(sessionData, obj),
    remove: async (keys) => {
      for (const k of Array.isArray(keys) ? keys : [keys]) delete sessionData[k];
    },
  };
  const store1 = new SnapshotStore({ area });
  const snap = seed(store1, "c1", 7, [entry(100, "Alpha")]);
  const ref = [...snap.byRef.keys()][0];
  await new Promise((r) => setTimeout(r, 5));

  // Simulate MV3 service worker restart: fresh SnapshotStore with empty memory, same session storage.
  const store2 = new SnapshotStore({ area });
  assert.equal(store2.hintFor("c1", ref), null, "memory is initially cold");
  const hydrated = await store2.hintForAsync("c1", ref);
  assert.ok(hydrated);
  assert.equal(hydrated.name, "Alpha");
  assert.equal(hydrated.role, "button");
  assert.equal(hydrated.tabId, 7);

  // forgetTab removes hints from both memory and session storage
  store2.forgetTab(7);
  await new Promise((r) => setTimeout(r, 5));
  const store3 = new SnapshotStore({ area });
  assert.equal(await store3.hintForAsync("c1", ref), null);
});


// REFS_NX01B_SLOT

// ------------------------------------------------------- NX01b ref identity
// A known loaderId change invalidates refs; a legacy epoch-only record stays
// compatible until a proven loader change; an unknown identity is a miss.

test("a proven loader change invalidates refs with E_STALE_REF", () => {
  const store = new SnapshotStore();
  const snap = store.set("c1", 3, {
    url: "https://id.test/",
    title: "t",
    entries: [entry(100, "Alpha")],
    epoch: 1,
    source: "test",
    doc: { loaderId: "L-1", attachEpoch: 1 },
  });
  const ref = [...snap.byRef.keys()][0];

  assert.throws(
    () => store.resolve("c1", 3, { ref, current: { loaderId: "L-2", known: true, attachEpoch: 1 } }),
    (e) => e.code === "E_STALE_REF" && /loader/i.test(String(e.details?.reason ?? e.message)),
  );
  assert.ok(store.resolve("c1", 3, { ref, current: { loaderId: "L-1", known: true, attachEpoch: 1 } }));
});

test("unknown document identity is a miss, not a silent accept", () => {
  const store = new SnapshotStore();
  const snap = store.set("c1", 4, {
    url: "https://id.test/",
    title: "t",
    entries: [entry(100, "Alpha")],
    epoch: 1,
    source: "test",
    doc: { loaderId: "L-1", attachEpoch: 1 },
  });
  const ref = [...snap.byRef.keys()][0];

  assert.throws(
    () => store.resolve("c1", 4, { ref, current: { known: false, loaderId: null } }),
    (e) => e.code === "E_STALE_REF",
  );
});

test("legacy epoch-only records remain usable until a proven loader change", () => {
  const store = new SnapshotStore();
  const snap = store.set("c1", 5, { url: "https://id.test/", title: "t", entries: [entry(100, "Alpha")], epoch: 2, source: "test" });
  const ref = [...snap.byRef.keys()][0];

  assert.ok(store.resolve("c1", 5, { ref }), "no doc identity supplied => legacy compatibility");
  assert.ok(store.resolve("c1", 5, { ref, current: { known: true, loaderId: "L-x" } }), "legacy record has no loader to compare");
});

// REFS_R2_SLOT

// --------------------------------------------------- NX01b R2 proof persistence
// The store must carry the whole-capture proof, frozen, and the action gate must
// be able to reason about a child's own frame rather than falling back to main.

const proven = (over = {}) => ({
  mode: "proven",
  revision: "1:1:0:1",
  main: { frameId: "MAIN", loaderId: "L-main", attachEpoch: 1, session: "root" },
  frames: { f1: { frameId: "CHILD", loaderId: "L-c1", attachEpoch: 1, session: "S1" } },
  ...over,
});

test("SnapshotStore persists identity and frameDocs as frozen clones", () => {
  const store = new SnapshotStore();
  const identity = proven();
  const frameDocs = [{ alias: "f1", frameId: "CHILD", loaderId: "L-c1", attachEpoch: 1, session: "S1" }];
  const rec = store.set("c1", 9, { url: "u", title: "t", entries: [entry(100, "Alpha")], epoch: 1, source: "snapshot", identity, frameDocs });

  assert.deepEqual(rec.identity.main, identity.main);
  assert.deepEqual(rec.frameDocs, frameDocs);
  assert.equal(Object.isFrozen(rec.identity), true, "persisted proof must be a frozen clone");
  assert.equal(Object.isFrozen(rec.frameDocs), true, "persisted frameDocs must be a frozen clone");
  assert.equal(Object.isFrozen(rec.frameDocs[0]), true);

  // Mutating the caller's objects afterwards cannot rewrite history.
  identity.main.loaderId = "L-REWRITTEN";
  frameDocs[0].loaderId = "L-REWRITTEN";
  assert.equal(rec.identity.main.loaderId, "L-main");
  assert.equal(rec.frameDocs[0].loaderId, "L-c1");
});

test("a runtime capture with no proof is not silently downgraded to legacy", () => {
  const store = new SnapshotStore();
  const snap = store.set("c1", 10, {
    url: "u", title: "t", entries: [entry(100, "Alpha")], epoch: 1, source: "snapshot", identity: { mode: "unstable" },
  });
  const ref = [...snap.byRef.keys()][0];
  assert.throws(
    () => store.resolve("c1", 10, { ref, current: { known: true, loaderId: "L-main", attachEpoch: 1 } }),
    (e) => e.code === "E_STALE_REF" && (e.details?.reason === "capture_unstable" || e.details?.reason === "identity_unknown"),
  );
});

test("an explicit legacy record stays readable and action-authorisable", () => {
  const store = new SnapshotStore();
  const snap = store.set("c1", 11, { url: "u", title: "t", entries: [entry(100, "Alpha")], epoch: 1, source: "manual" });
  const ref = [...snap.byRef.keys()][0];
  assert.ok(store.resolve("c1", 11, { ref }));
  assert.ok(store.resolve("c1", 11, { ref, current: { known: true, loaderId: "L-x", attachEpoch: 1 } }), "legacy has no proof to compare");
});

test("a proven capture is accepted when the live identity matches", () => {
  const store = new SnapshotStore();
  const snap = store.set("c1", 12, {
    url: "u", title: "t", entries: [entry(100, "Alpha")], epoch: 1, source: "snapshot", identity: proven(),
  });
  const ref = [...snap.byRef.keys()][0];
  const current = { known: true, frameId: "MAIN", loaderId: "L-main", attachEpoch: 1 };
  assert.ok(store.resolve("c1", 12, { ref, current }));
});

// R2FIX3_SLOT

// ------------------------------------- ER-NX01B-R2-03 recursive proof freezing

test("R2-03: nested frame proof values are recursively frozen", () => {
  const store = new SnapshotStore();
  const identity = {
    mode: "proven",
    revision: "1:1:0:1",
    main: { frameId: "MAIN", loaderId: "L-main", attachEpoch: 1, session: "root" },
    frames: { F: { frameId: "F", loaderId: "L-c1", attachEpoch: 1, session: "S1" } },
  };
  const frameDocs = [{ alias: "f1", frameId: "F", loaderId: "L-c1", attachEpoch: 1 }];
  const rec = store.set("c1", 20, { url: "u", title: "t", entries: [entry(100, "A")], epoch: 1, identity, frameDocs });

  assert.equal(Object.isFrozen(rec.identity.frames.F), true, "nested frame proof must be frozen");
  assert.equal(Object.isFrozen(rec.identity.main), true);

  // Retained-record mutation must fail (strict mode throws) and not rewrite history.
  let threw = false;
  try {
    rec.identity.frames.F.loaderId = "L-NEW";
  } catch {
    threw = true;
  }
  assert.equal(threw, true, "mutating a retained proof must throw in strict mode");
  assert.equal(rec.identity.frames.F.loaderId, "L-c1", "retained proof must be unchanged");

  // Control: caller-side mutation is also isolated.
  identity.frames.F.loaderId = "L-CALLER";
  assert.equal(rec.identity.frames.F.loaderId, "L-c1");
});

// R2BIND_SLOT

// ------------------- ER-NX01B R2-09 / R2-10 captured-alias binding (refs seam)
// resolve() runs the binding check AFTER the real entry is resolved. A child
// requires its OWN frameDocs record, proof.frames[capturedFrameId], and
// capturedFrameId === current.frameId. Only MAIN may use proof.main.

const bindRec = () => ({
  url: "u",
  title: "t",
  entries: [
    { backendNodeId: 11, name: "m", role: "button" },
    { backendNodeId: 22, name: "k", role: "button", frame: "f1" },
  ],
  epoch: 1,
  source: "snapshot",
  identity: {
    mode: "proven",
    main: { frameId: "MAIN", loaderId: "SHARED", attachEpoch: 1 },
    frames: {
      FC: { frameId: "FC", loaderId: "SHARED", attachEpoch: 1, session: "S1" },
      FG: { frameId: "FG", loaderId: "SHARED", attachEpoch: 1, session: "S2" },
    },
  },
  frameDocs: [
    { alias: "f1", frameId: "FC", loaderId: "SHARED", attachEpoch: 1, session: "S1" },
    { alias: "f2", frameId: "FG", loaderId: "SHARED", attachEpoch: 1, session: "S2" },
  ],
});

const tryResolve = (store, args) => {
  try {
    store.resolve("c1", 7, args);
    return { ok: true };
  } catch (e) {
    return { ok: false, code: e.code, reason: e.details?.reason };
  }
};

test("R2-09 refs: a child with no captured frameDocs record is denied", () => {
  const store = new SnapshotStore();
  store.set("c1", 7, {
    ...bindRec(),
    identity: { mode: "proven", main: { frameId: "MAIN", loaderId: "SHARED", attachEpoch: 1 }, frames: {} },
    frameDocs: [],
  });
  const r = tryResolve(store, { ref: "f1e22", current: { known: true, frameId: "FC", loaderId: "SHARED", attachEpoch: 1 } });
  assert.equal(r.ok, false, "missing captured child proof must deny");
  assert.equal(r.code, "E_STALE_REF");
  assert.equal(r.reason, "identity_unknown");
});

test("R2-10 refs: capturedFrameId must equal current.frameId for a child", () => {
  const store = new SnapshotStore();
  store.set("c1", 7, bindRec());
  const rebound = tryResolve(store, { ref: "f1e22", current: { known: true, frameId: "FG", loaderId: "SHARED", attachEpoch: 1 } });
  assert.equal(rebound.ok, false, "a rebind must deny even when proof.frames[live] exists via f2");
  assert.equal(rebound.reason, "identity_unknown");

  const own = tryResolve(store, { ref: "f1e22", current: { known: true, frameId: "FC", loaderId: "SHARED", attachEpoch: 1 } });
  assert.equal(own.ok, true, "the alias's own captured frame still resolves");
});

test("refs: element_index uses the same captured-alias binding as ref", () => {
  const store = new SnapshotStore();
  store.set("c1", 7, bindRec());
  const r = tryResolve(store, { element_index: 1, current: { known: true, frameId: "FG", loaderId: "SHARED", attachEpoch: 1 } });
  assert.equal(r.ok, false, "element_index must be bound the same way");
  assert.equal(r.reason, "identity_unknown");
});

test("refs: MAIN may use proof.main, and a missing current.frameId still denies a child", () => {
  const store = new SnapshotStore();
  store.set("c1", 7, bindRec());
  const main = tryResolve(store, { ref: "e11", current: { known: true, frameId: "MAIN", loaderId: "SHARED", attachEpoch: 1 } });
  assert.equal(main.ok, true, "MAIN uses proof.main");

  const noFrame = tryResolve(store, { ref: "f1e22", current: { known: true, loaderId: "SHARED", attachEpoch: 1 } });
  assert.equal(noFrame.ok, false, "a child without a live frame id cannot be bound");
  assert.equal(noFrame.reason, "identity_unknown");
});

test("refs: legacy no-capability and no-current compatibility are preserved", () => {
  const legacy = new SnapshotStore();
  legacy.set("c1", 7, { url: "u", title: "t", entries: [{ backendNodeId: 22, name: "k", role: "button", frame: "f1" }], epoch: 1, source: "manual" });
  assert.equal(tryResolve(legacy, { ref: "f1e22" }).ok, true, "legacy child resolves with no current");

  const provenStore = new SnapshotStore();
  provenStore.set("c1", 7, bindRec());
  assert.equal(tryResolve(provenStore, { ref: "f1e22" }).ok, true, "no-current proven refs keep compatibility");
});
