// test/unit/action-frame-client-identity.test.mjs — BR10: captured click identity for
// real child-frame identity and distinct clients, across awaited preparation.
//
// Scope: the REGISTERED `click` tool with `ref` / `element_index`, main frame AND a real
// attached child frame (alias f1, sessionId S1, Frame.id FC). Not coordinate routing
// changes, not selector/heal (no captured proof exists there by design), not all D04.
//
// BR09 landed `recheckIdentity` and it is passed to registerActionTools. It rechecks the
// CAPTURED snapshot (`_cap`) after awaited preparation and before press/DOM dispatch, so
// these BR10 cases are expected GREEN as regression coverage — they prove BR09 holds for
// the child-frame and two-client dimensions, not that a new bug exists. A genuinely
// unsupported route (selector/heal, coordinate) is out of scope rather than broken.
//
// Injection always happens during an awaited read, after identity validation, and each
// negative asserts the seam fired, the exact E_STALE_REF code, and a per-tab/session
// dispatch ledger with no Input and no DOM-click after the mutation.

import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, axTree } from "../harness.mjs";
import { CdpManager } from "../../lib/cdp.js";
import { RpcServer } from "../../lib/rpc.js";
import { registerTools } from "../../lib/tools.js";
import { registerDispatcher } from "../../lib/dispatch.js";
import { SnapshotStore } from "../../lib/refs.js";
import { TabLeases } from "../../lib/leases.js";
import { toWireError } from "../../lib/errors.js";

const TAB = 1;
const URL_ = "https://br10.test/";
const SESSION = "S1";
const SIBLING_SESSION = "S2";
const CHILD_FRAME = "FC";
const SIBLING_FRAME = "FS";

const MAIN_TREE = axTree([
  { role: "RootWebArea", name: "Doc" },
  { role: "main", parent: 0 },
  { role: "button", name: "Alpha", parent: 1, backendNodeId: 5001 },
]);
const CHILD_TREE = axTree([
  { role: "RootWebArea", name: "Child" },
  { role: "main", parent: 0 },
  { role: "button", name: "Child-1", parent: 1, backendNodeId: 6001 },
]);

function world() {
  const state = { arm: null, fired: false, firedCount: 0 };
  // BR10 child Page subscription seam. Undefined keeps every pre-existing behaviour
  // identical (the call falls through to the chrome mock exactly as before).
  //   { mode: "ok" }              -> resolves immediately
  //   { mode: "fail" }            -> rejects as a real enable failure
  //   { mode: "defer" }           -> stays pending until the test settles it
  // `bootstrapChild` optionally answers a session-scoped Page.getFrameTree with a REAL
  // child root tree (child Frame.id + loader), so bootstrap can genuinely record a child
  // loader with NO Page.frameNavigated event ever delivered for that child.
  const pageEnable = { attempts: [], settle: null, state: undefined, bootstrapChild: undefined };
  const mock = createChromeMock({
    tabs: [{ id: TAB, title: "Doc", url: URL_, active: true, windowId: 10 }],
  });
  const cdp = new CdpManager({ callTimeoutMs: 500 });
  cdp.init();
  const rawSend = cdp.rawSend.bind(cdp);
  const sent = []; // { tabId, sessionId, method, params }
  const fire = () => {
    if (!state.arm) return;
    const { fn } = state.arm;
    state.arm = null;
    state.fired = true;
    state.firedCount += 1;
    fn(cdp);
  };

  cdp.rawSend = async (tabId, method, params = {}, timeoutMs, sessionId = null) => {
    sent.push({ tabId, sessionId, method, params });
    // Session-scoped Page.enable goes through the subscription controller when a test
    // opts in. Without an opt-in this block is skipped entirely.
    if (method === "Page.enable" && sessionId && pageEnable.state) {
      pageEnable.attempts.push({ tabId, sessionId, at: Date.now() });
      const mode = pageEnable.state.mode;
      // The promise created at this seam is the very one the runtime chains `.then/.catch`
      // on. Exposing it lets a test await REAL settlement instead of sleeping; because the
      // runtime registered its callbacks first, awaiting it guarantees they have run.
      if (mode === "fail") {
        const rejected = Promise.reject(new Error(`Page.enable failed for ${sessionId.slice(0, 8)}`));
        // Store a HANDLED view: the runtime handles the promise rawSend returns, so keeping
        // the bare rejected promise here would itself be an unhandled rejection.
        pageEnable.settled = rejected.catch(() => "rejected");
        return await rejected;
      }
      if (mode === "defer") {
        const deferred = new Promise((resolve, reject) => {
          pageEnable.settle = { resolve, reject, sessionId };
        });
        pageEnable.settled = deferred;
        return await deferred;
      }
      const acked = Promise.resolve({});
      pageEnable.settled = acked;
      return await acked;
    }
    const decl = String(params.functionDeclaration ?? "");
    // Awaited-preparation seams. Identity was already validated by pointerTarget's
    // captured `l()` path; the mutation lands while the tool waits on this read.
    if (state.arm?.point === "box" && method === "Runtime.callFunctionOn" && decl.includes("getBoundingClientRect")) {
      fire();
    }
    if (method === "Accessibility.getFullAXTree") return sessionId ? CHILD_TREE : MAIN_TREE;
    if (method === "Page.getFrameTree") {
      const roots = cdp.frameDocs.get(TAB);
      const rootLoader = roots?.get("ROOT")?.loaderId ?? "L-ROOT";
      if (sessionId) {
        // A test may model the REAL child-target frame tree (child Frame.id + loader)
        // without emitting any Page.frameNavigated for that child. This is what a real
        // session-scoped getFrameTree returns for an OOPIF child, not the root L-ROOT.
        const seeded = pageEnable.bootstrapChild;
        if (seeded && seeded.sessionId === sessionId) {
          return {
            frameTree: {
              frame: { id: seeded.frameId, parentId: "ROOT", loaderId: seeded.loaderId, url: URL_ },
            },
          };
        }
        // Session-bound bootstrap: answer for whichever frame this session owns.
        const owned = cdp.sessionFrames.get(`${TAB}:${sessionId}`) ?? null;
        const doc = owned ? roots?.get(owned) : null;
        if (!owned || !doc) throw new Error("no child frame doc for this session");
        return {
          frameTree: {
            frame: { id: owned, parentId: "ROOT", loaderId: doc.loaderId, url: URL_ },
          },
        };
      }
      return { frameTree: { frame: { id: "ROOT", loaderId: rootLoader, url: URL_ } } };
    }    if (method === "Runtime.evaluate") {
      const e = String(params.expression ?? "");
      if (e.includes("document.readyState")) {
        return { result: { value: { readyState: "complete", url: URL_, title: "Doc" } } };
      }
      if (e.includes("visibilityState")) return { result: { value: "visible" } };
      if (e.includes("innerWidth")) return { result: { value: "1200,800" } };
      return { result: { value: null } };
    }
    if (method === "DOM.resolveNode") return { object: { objectId: `obj:${sessionId ?? "root"}:${params.backendNodeId}` } };
    if (method === "Runtime.callFunctionOn") {
      if (decl.includes("elementsFromPoint")) {
        return {
          result: {
            value: {
              found: true,
              scrolled: false,
              w: 80,
              h: 24,
              x: 10,
              y: 10,
              style: { display: "block", visibility: "visible", opacity: "1", pointerEvents: "auto" },
              hitTest: [{ free: true }, { free: true }, { free: true }, { free: true }, { free: true }],
              blocker: null,
            },
          },
        };
      }
      if (decl.includes("getBoundingClientRect")) {
        return { result: { value: { x: 10, y: 10, w: 80, h: 24, cx: 50, cy: 22 } } };
      }
      if (decl.includes("elementFromPoint")) return { result: { value: { hit: true } } };
      if (decl.includes("el.innerText")) {
        return { result: { value: { tag: "BUTTON", text: "Alpha", disabled: false, value: null } } };
      }
      return { result: { value: { ok: true } } };
    }
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };

  const rpc = new RpcServer();
  const store = new SnapshotStore();
  registerTools(rpc, cdp, { store, leases: new TabLeases(), getConfig: () => ({ allowRawCdp: true }) });
  registerDispatcher(rpc, {
    getIdentity: () => ({ instanceId: "br10-fixture" }),
    getSnapshotGeneration: (c, t) => store.get(c, t)?.generation ?? null,
  });
  rpc.onError = (e) => toWireError(e);
  let seq = 1;
  const waiters = new Map();
  rpc.send = (msg) => {
    if (msg.id === undefined) return;
    const done = waiters.get(msg.id);
    if (!done) return;
    waiters.delete(msg.id);
    done(msg);
  };
  const call = async (name, args = {}, clientId = "c1") => {
    const id = seq++;
    const p = new Promise((r) => waiters.set(id, r));
    await rpc.handle(
      JSON.stringify({ jsonrpc: "2.0", id, method: "tool.call", params: { name, arguments: args, clientId } }),
    );
    return p;
  };
  return { state, mock, cdp, store, call, sent, pageEnable };
}

/** Main doc + one real attached child frame, both with proven identity. */
async function prepared() {  const w = world();
  await w.cdp.ensureAttached(TAB);
  w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", {
    frame: { id: "ROOT", loaderId: "L-ROOT", url: URL_ },
  });
  // The accepted child attachment starts a REAL Page.enable subscription whose settlement
  // is asynchronous. Under the subscription rule a child is legitimately NOT proven while
  // that enable is pending, so this fixture must order: attribution first, then settlement.
  w.pageEnable.state = { mode: "ok" };
  w.mock.emitDebuggerEvent(TAB, "Target.attachedToTarget", {
    sessionId: SESSION,
    targetInfo: { targetId: "T1", type: "iframe", url: URL_ },
  });
  // Emit the real child frame event BEFORE awaiting settlement, so the frame acquires its
  // owning session and the subscription rule can attribute the pending enable to it.
  w.mock.emitDebuggerEvent(
    TAB,
    "Page.frameNavigated",
    { frame: { id: CHILD_FRAME, parentId: "ROOT", loaderId: "L-CHILD", url: URL_ } },
    SESSION,
  );
  await w.pageEnable.settled;
  // The runtime records subscription success inside `.then`, queued after the inner promise
  // above. Drain microtasks until the EXISTING observable reports the child as proven.
  for (let i = 0; i < 200 && !w.cdp.docIdentity(TAB, CHILD_FRAME)?.known; i += 1) await Promise.resolve();
  assert.equal(w.cdp.docIdentity(TAB, CHILD_FRAME).known, true, "FIXTURE: child identity must be proven");
  assert.equal(w.cdp.docIdentity(TAB).known, true, "FIXTURE: root identity must be proven");

  const snap = await w.call("snapshot", { tabId: TAB, frames: true, maxFrames: 2 });
  assert.equal(snap.error, undefined, JSON.stringify(snap.error));
  const rec = w.store.get("c1", TAB);
  assert.equal(rec.identity?.mode, "proven", "FIXTURE: capture must be proven");
  assert.deepEqual(
    rec.frameDocs.map((d) => [d.alias, d.frameId]),
    [["f1", CHILD_FRAME]],
    "FIXTURE: the child must be captured as alias f1 -> FC",
  );
  assert.ok(rec.identity.frames[CHILD_FRAME], "FIXTURE: child proof must be captured");

  const childEntry = rec.entries.find((e) => e.frame === "f1" && e.backendNodeId === 6001);
  const mainEntry = rec.entries.find((e) => !e.frame && e.backendNodeId === 5001);
  assert.ok(childEntry?.ref, "FIXTURE: child ref required");
  assert.ok(mainEntry?.ref, "FIXTURE: main ref required");
  return { ...w, childRef: childEntry.ref, childIdx: childEntry.index, mainRef: mainEntry.ref };
}

const inputSince = (w, mark) => w.sent.slice(mark).filter((c) => /^Input\./.test(c.method));
const domClickSince = (w, mark) =>
  w.sent.slice(mark).filter(
    (c) =>
      c.method === "Runtime.callFunctionOn" &&
      String(c.params?.functionDeclaration ?? "").includes("if(typeof el.click==='function')el.click()"),
  );

/** Mutation injected during the awaited box read; must deny with exact E_STALE_REF. */
async function expectStale(w, args, mutate, check) {
  const mark = w.sent.length;
  w.state.arm = { point: "box", fn: mutate };
  const res = await w.call("click", { tabId: TAB, ...args });
  assert.equal(w.state.fired, true, "FIXTURE: the awaited-preparation seam was never reached");
  check();
  assert.ok(res.error, "a click across a changed identity must not report success");
  assert.equal(res.error.data?.code, "E_STALE_REF", `expected exactly E_STALE_REF, got ${JSON.stringify(res.error)}`);
  assert.match(String(res.error.message), /E_STALE_REF/);
  assert.equal(w.state.firedCount, 1, "only one mutation may be injected");
  assert.equal(inputSince(w, mark).length, 0, "no Input.* may run after the identity change");
  assert.equal(domClickSince(w, mark).length, 0, "no DOM-click replacement may run either");
  return res;
}

// ---------------------------------------------------------------- child frame cases

test("child loader change during the awaited box read denies the child ref (root stable)", async () => {
  const w = await prepared();
  const epochBefore = w.cdp.pageEpoch(TAB);
  await expectStale(
    w,
    { ref: w.childRef },
    (cdp) => {
      cdp.frameDocs.get(TAB).get(CHILD_FRAME).loaderId = "L-CHILD-2";
    },
    () => {
      assert.equal(w.cdp.docIdentity(TAB, CHILD_FRAME).loaderId, "L-CHILD-2", "child loader must have changed");
      assert.equal(w.cdp.docIdentity(TAB).loaderId, "L-ROOT", "root must stay stable (child-specific case)");
      assert.equal(w.cdp.pageEpoch(TAB), epochBefore, "a child document change must not bump the page epoch");
      assert.equal(w.cdp.frameIdFor(TAB, "f1"), CHILD_FRAME, "the child alias must still point at FC");
    },
  );
});

test("child loader change denies the child element_index as well as the ref", async () => {
  const w = await prepared();
  await expectStale(
    w,
    { element_index: w.childIdx },
    (cdp) => {
      cdp.frameDocs.get(TAB).get(CHILD_FRAME).loaderId = "L-CHILD-2";
    },
    () => {
      assert.equal(w.cdp.docIdentity(TAB, CHILD_FRAME).loaderId, "L-CHILD-2", "child loader must have changed");
    },
  );
});

test("an unrelated sibling frame change does not deny the captured child ref", async () => {
  const w = await prepared();
  // A second, unrelated iframe attaches and then navigates while the click awaits.
  w.mock.emitDebuggerEvent(TAB, "Target.attachedToTarget", {
    sessionId: SIBLING_SESSION,
    targetInfo: { targetId: "T2", type: "iframe", url: URL_ },
  });
  w.mock.emitDebuggerEvent(
    TAB,
    "Page.frameNavigated",
    { frame: { id: SIBLING_FRAME, parentId: "ROOT", loaderId: "L-SIB-1", url: URL_ } },
    SIBLING_SESSION,
  );
  // Same accepted-attachment settlement as prepared(): the sibling's own Page.enable is a
  // REAL subscription whose settlement is asynchronous, so identity is legitimately not
  // proven until it is acknowledged. Event first (attribution), then own settlement, then
  // drain microtasks on the EXISTING observable.
  await w.pageEnable.settled;
  for (let i = 0; i < 200 && !w.cdp.docIdentity(TAB, SIBLING_FRAME)?.known; i += 1) await Promise.resolve();
  assert.equal(w.cdp.docIdentity(TAB, SIBLING_FRAME).known, true, "FIXTURE: sibling must be proven");

  const mark = w.sent.length;
  w.state.arm = {
    point: "box",
    fn: () => {
      // Only the SIBLING frame changes. The captured child (FC) is untouched.
      w.mock.emitDebuggerEvent(
        TAB,
        "Page.frameNavigated",
        { frame: { id: SIBLING_FRAME, parentId: "ROOT", loaderId: "L-SIB-2", url: URL_ } },
        SIBLING_SESSION,
      );
    },
  };
  const res = await w.call("click", { tabId: TAB, ref: w.childRef, human: false });
  assert.equal(w.state.fired, true, "FIXTURE: the sibling-change seam was never reached");
  assert.equal(w.cdp.docIdentity(TAB, SIBLING_FRAME).loaderId, "L-SIB-2", "the sibling really changed");
  assert.equal(w.cdp.docIdentity(TAB, CHILD_FRAME).loaderId, "L-CHILD", "the captured child is unchanged");
  assert.equal(res.error, undefined, `an unrelated sibling change must not deny: ${JSON.stringify(res.error)}`);
  const pressed = w.sent
    .slice(mark)
    .filter((c) => c.method === "Input.dispatchMouseEvent" && c.params?.type === "mousePressed");
  assert.equal(pressed.length, 1, "the captured child click must still land exactly once");
  assert.equal(pressed[0].sessionId, SESSION, "and it must still target the captured child session");
});

test("tab-level re-attach during the awaited box read denies the child ref", async () => {
  const w = await prepared();
  await expectStale(
    w,
    { ref: w.childRef },
    (cdp) => {
      cdp.attachSeqs.set(TAB, cdp.attachEpoch(TAB) + 1);
    },
    () => {
      assert.equal(w.cdp.docIdentity(TAB, CHILD_FRAME).known, false, "a new attach epoch must invalidate the child");
      assert.equal(w.cdp.docIdentity(TAB).known, false, "and the root proof as well");
    },
  );
});

test("a real root navigation during the awaited box read denies the child ref (tab-wide rule)", async () => {
  const w = await prepared();
  const epochBefore = w.cdp.pageEpoch(TAB);
  await expectStale(
    w,
    { ref: w.childRef },
    () => {
      // Realistic root navigation: bumps the page epoch and resets frame docs, exactly
      // as lib/cdp.js does on a parentless Page.frameNavigated. The BR09 tab-wide epoch
      // rule then rejects the child ref; that conservative rule is the existing rule,
      // not a new relaxation.
      w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", {
        frame: { id: "ROOT", loaderId: "L-ROOT-2", url: URL_ + "next" },
      });
    },
    () => {
      assert.equal(w.cdp.pageEpoch(TAB), epochBefore + 1, "a root navigation must bump the page epoch");
      assert.equal(w.cdp.docIdentity(TAB).loaderId, "L-ROOT-2", "root loader must have changed");
    },
  );
});

test("unchanged child document still clicks once with the child session", async () => {
  const w = await prepared();
  const mark = w.sent.length;
  const res = await w.call("click", { tabId: TAB, ref: w.childRef, human: false });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  const after = w.sent.slice(mark);
  const pressed = after.filter((c) => c.method === "Input.dispatchMouseEvent" && c.params?.type === "mousePressed");
  const released = after.filter((c) => c.method === "Input.dispatchMouseEvent" && c.params?.type === "mouseReleased");
  assert.equal(pressed.length, 1, "exactly one press for the child ref");
  assert.equal(released.length, 1, "exactly one release for the child ref");
  assert.equal(pressed[0].sessionId, SESSION, "the child dispatch must target session S1");
  assert.equal(pressed[0].tabId, TAB, "the child dispatch must target tab 1");
  assert.equal(w.state.fired, false, "no mutation was armed");
});

test("a fresh snapshot after the child change makes the new child ref clickable", async () => {
  const w = await prepared();
  // Real child navigation, then a legitimate re-snapshot: the fixture is not broken,
  // it is only the captured proof that must not validate the old ref.
  w.mock.emitDebuggerEvent(
    TAB,
    "Page.frameNavigated",
    { frame: { id: CHILD_FRAME, parentId: "ROOT", loaderId: "L-CHILD-2", url: URL_ } },
    SESSION,
  );
  const stale = await w.call("click", { tabId: TAB, ref: w.childRef, human: false });
  assert.equal(stale.error?.data?.code, "E_STALE_REF", "the old child ref must be refused");

  const fresh = await w.call("snapshot", { tabId: TAB, frames: true, maxFrames: 2 });
  assert.equal(fresh.error, undefined, JSON.stringify(fresh.error));
  const rec = w.store.get("c1", TAB);
  const childEntry = rec.entries.find((e) => e.frame === "f1" && e.backendNodeId === 6001);
  assert.ok(childEntry?.ref, fresh.result.text.slice(0, 300));

  const mark = w.sent.length;
  const ok = await w.call("click", { tabId: TAB, ref: childEntry.ref, human: false });
  assert.equal(ok.error, undefined, JSON.stringify(ok.error));
  assert.equal(
    w.sent.slice(mark).filter((c) => c.method === "Input.dispatchMouseEvent" && c.params?.type === "mousePressed").length,
    1,
    "the fresh child ref must dispatch exactly one press",
  );
});

// --------------------------------------------------------------- two-client isolation

test("two clients keep independent baselines in one store", async () => {
  const w = await prepared();
  const rec1 = w.store.get("c1", TAB);
  const snap2 = await w.call("snapshot", { tabId: TAB, frames: true, maxFrames: 2 }, "c2");
  assert.equal(snap2.error, undefined, JSON.stringify(snap2.error));
  const rec2 = w.store.get("c2", TAB);
  assert.notEqual(rec1.generation, rec2.generation, "FIXTURE: each client must own a separate generation");
  assert.notEqual(rec1, rec2, "each client must own a separate record object");
  assert.ok(rec2.entries.find((e) => e.frame === "f1" && e.backendNodeId === 6001)?.ref, "c2 must capture the child");
  // Refs are minted from backendNodeId, so the identical string legitimately exists in
  // both stores. Isolation therefore lives in the per-client record, not the ref text.
  assert.equal(
    rec2.entries.find((e) => e.frame === "f1" && e.backendNodeId === 6001).ref,
    w.childRef,
    "FIXTURE: ref strings are backendNodeId-derived and intentionally shared",
  );
});

test("a client with no snapshot at all cannot act on another client's ref string", async () => {
  const w = await prepared();
  const mark = w.sent.length;
  // c3 never snapshotted this tab, so the shared ref text must not resolve for it.
  const res = await w.call("click", { tabId: TAB, ref: w.mainRef, human: false }, "c3");
  assert.ok(res.error, "a client without a snapshot must be refused");
  assert.equal(res.error.data?.code, "E_NEED_SNAPSHOT", `expected E_NEED_SNAPSHOT, got ${JSON.stringify(res.error)}`);
  assert.equal(inputSince(w, mark).length, 0, "no Input may run for a client without a snapshot");
});

test("another client's refreshed valid baseline cannot validate the captured proof", async () => {
  const w = await prepared();
  await w.call("snapshot", { tabId: TAB, frames: true, maxFrames: 2 }, "c2");
  const c1Before = w.store.get("c1", TAB);
  await expectStale(
    w,
    { ref: w.childRef },
    (cdp) => {
      // The real child document changes, and c2 refreshes to a genuinely VALID current
      // baseline. c1's captured proof is still the old one and must be the one used.
      cdp.frameDocs.get(TAB).get(CHILD_FRAME).loaderId = "L-CHILD-2";
      const c2 = w.store.get("c2", TAB);
      assert.ok(c2, "FIXTURE: c2 baseline must exist");
      w.store.set("c2", TAB, {
        url: c2.url,
        title: c2.title,
        source: c2.source,
        epoch: cdp.pageEpoch(TAB),
        entries: c2.entries.map((e) => ({
          backendNodeId: e.backendNodeId,
          role: e.role,
          name: e.name,
          value: e.value,
          frame: e.frame ?? null,
        })),
        identity: {
          mode: "proven",
          revision: cdp.navRevision(TAB),
          main: {
            frameId: "ROOT",
            loaderId: cdp.docIdentity(TAB).loaderId,
            attachEpoch: cdp.attachEpoch(TAB),
            session: "root",
          },
          frames: {
            [CHILD_FRAME]: {
              frameId: CHILD_FRAME,
              loaderId: "L-CHILD-2",
              attachEpoch: cdp.attachEpoch(TAB),
              session: SESSION,
            },
          },
        },
        frameDocs: [{ alias: "f1", frameId: CHILD_FRAME, loaderId: "L-CHILD-2", attachEpoch: cdp.attachEpoch(TAB), session: SESSION }],
      });
      // Precondition with the real store API: c2's baseline is a valid current proof.
      const fresh2 = w.store.resolve("c2", TAB, { ref: w.store.get("c2", TAB).entries[0].ref });
      assert.equal(fresh2.snapshot.identity.mode, "proven");
      assert.equal(fresh2.snapshot.identity.frames[CHILD_FRAME].loaderId, "L-CHILD-2");
    },
    () => {
      assert.equal(w.cdp.docIdentity(TAB, CHILD_FRAME).loaderId, "L-CHILD-2", "child must have really changed");
      assert.equal(
        w.store.get("c1", TAB).identity.frames[CHILD_FRAME].loaderId,
        "L-CHILD",
        "c1's captured proof must remain the old one",
      );
    },
  );
  assert.equal(w.store.get("c1", TAB).generation, c1Before.generation, "c1 must not be silently re-snapshotted");
});

test("a mixed sequence: c1 child click is denied while c2's unchanged main-frame click still works", async () => {
  const w = await prepared();
  await w.call("snapshot", { tabId: TAB, frames: true, maxFrames: 2 }, "c2");
  const rec2 = w.store.get("c2", TAB);
  const main2 = rec2.entries.find((e) => !e.frame && e.backendNodeId === 5001);
  assert.ok(main2?.ref, "FIXTURE: c2 main ref required");

  // Child navigates: c1 and c2 captured proofs both become stale for the child only.
  w.mock.emitDebuggerEvent(
    TAB,
    "Page.frameNavigated",
    { frame: { id: CHILD_FRAME, parentId: "ROOT", loaderId: "L-CHILD-2", url: URL_ } },
    SESSION,
  );
  const denied = await w.call("click", { tabId: TAB, ref: w.childRef, human: false }, "c1");
  assert.equal(denied.error?.data?.code, "E_STALE_REF", "c1's child ref must be refused");

  const mark = w.sent.length;
  const stillOk = await w.call("click", { tabId: TAB, ref: main2.ref, human: false }, "c2");
  assert.equal(stillOk.error, undefined, JSON.stringify(stillOk.error));
  assert.equal(
    w.sent.slice(mark).filter((c) => c.method === "Input.dispatchMouseEvent" && c.params?.type === "mousePressed").length,
    1,
    "c2's main-frame ref is unaffected by the child navigation",
  );
});

// ------------------------------------------------------------- coordinate unchanged

test("coordinate-only click is unchanged: no captured proof, press and release still dispatch", async () => {
  const w = await prepared();
  const mark = w.sent.length;
  const res = await w.call("click", { tabId: TAB, x: 40, y: 20, human: false });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  const types = w.sent
    .slice(mark)
    .filter((c) => c.method === "Input.dispatchMouseEvent")
    .map((c) => c.params?.type);
  assert.equal(types.filter((t) => t === "mousePressed").length, 1, `one press expected: ${types}`);
  assert.equal(types.filter((t) => t === "mouseReleased").length, 1, `one release expected: ${types}`);
  assert.equal(w.state.fired, false, "coordinate clicks never arm an identity seam");
});

// ------------------------------------- BR10: real CdpManager child Page subscription
//
// Accepted requirement (root acceptance amendment): child-frame LOADER identity is only
// observable if the real manager receives Page domain events on that child's session, i.e.
// Page must be enabled FOR THAT SESSION. These tests drive the REAL CdpManager: root attach
// happens through the genuine attachOnce path (which is what populates enabledDomains), and
// the child session is registered with a real Target.attachedToTarget event.

test("root attach still enables Page and DOM exactly once on the tab target (unchanged)", async () => {
  const w = world();
  await w.cdp.ensureAttached(TAB);
  const enables = w.sent.filter((c) => c.method.endsWith(".enable"));
  const page = enables.filter((c) => c.method === "Page.enable");
  const dom = enables.filter((c) => c.method === "DOM.enable");
  assert.equal(page.length, 1, `exactly one Page.enable on attach: ${JSON.stringify(enables.map((c) => c.method))}`);
  assert.equal(dom.length, 1, "exactly one DOM.enable on attach");
  assert.equal(page[0].sessionId, null, "the root Page.enable must target the tab, not a session");
  assert.equal(dom[0].sessionId, null, "the root DOM.enable must target the tab, not a session");
  assert.equal(page[0].tabId, TAB);
  // enabledDomains is populated by the real attach path, not by an invented setter.
  assert.ok(w.cdp.enabledDomains(TAB).includes("Page"), "Page must be recorded as enabled for the tab");
  assert.ok(w.cdp.enabledDomains(TAB).includes("DOM"), "DOM must be recorded as enabled for the tab");
});

test("BR10 RED: a real child session must receive Page.enable on that same session", async () => {
  const w = world();
  await w.cdp.ensureAttached(TAB);
  const mark = w.sent.length;
  // Real flattened child attach through the manager's own event listener.
  w.mock.emitDebuggerEvent(TAB, "Target.attachedToTarget", {
    sessionId: SESSION,
    targetInfo: { targetId: "T1", type: "iframe", url: "http://127.0.0.2:1/child1" },
  });
  const afterAttach = w.sent.slice(mark);
  const sessionEnables = afterAttach.filter((c) => c.method.endsWith(".enable") && c.sessionId === SESSION);
  const childPage = sessionEnables.filter((c) => c.method === "Page.enable");
  // Requirement: child loader identity is observable only with Page on the child session.
  // Router and enable both target SESSION, so a session-scoped Page.enable is the contract.
  assert.equal(
    childPage.length,
    1,
    `Page.enable must be sent for the child session ${SESSION}; got session-scoped enables: ${JSON.stringify(
      sessionEnables.map((c) => c.method),
    )}`,
  );
  assert.equal(childPage[0].tabId, TAB);
  assert.equal(childPage[0].sessionId, SESSION);
});

test("child attach does not re-enable Page on the root target (no duplicate tab-level enable)", async () => {
  const w = world();
  await w.cdp.ensureAttached(TAB);
  const mark = w.sent.length;
  w.mock.emitDebuggerEvent(TAB, "Target.attachedToTarget", {
    sessionId: SESSION,
    targetInfo: { targetId: "T1", type: "iframe", url: "http://127.0.0.2:1/child1" },
  });
  const rootPage = w.sent.slice(mark).filter((c) => c.method === "Page.enable" && c.sessionId === null);
  assert.equal(rootPage.length, 0, "the child attach must not re-enable Page on the root target");
  // The child frame must still be registered by the real event path.
  assert.equal(w.cdp.frameSession(TAB, "f1")?.sessionId, SESSION, "the real listener must register the child session");
});

// ------------------------------- amendment controls: subscription state vs identity
//
// The amendment's rule: child identity cannot be known/proven while the owning session's
// Page subscription is pending, absent or failed. These controls assert that RULE using
// ONLY existing observable behaviour: the real rawSend command ledger, a deferred promise
// the test settles itself, and the existing docIdentity().known / loaderId plus root
// stability. No new public accessor, method, result or API is required or assumed.
//
// The subscription rule is now implemented by the runtime owner as private per-session
// state, so these controls are expected to PASS and to fail only if the rule regresses.

const childIdentity = (cdp) => cdp.docIdentity(TAB, CHILD_FRAME);

/**
 * Yield microtasks until `predicate()` holds, bounded. The runtime records subscription
 * success inside `.then(...)` on the promise rawSend returns, which is queued AFTER the
 * inner promise this fixture exposes. Draining microtasks lets those already-queued
 * callbacks run — this is a deterministic scheduling yield, not a sleep or a timeout.
 */
async function until(predicate, hops = 200) {
  for (let i = 0; i < hops; i += 1) {
    if (predicate()) return true;
    await Promise.resolve();
  }
  return predicate();
}

/** Always yields at least one microtask, then up to `hops` more while predicate is false. */
async function drain(hops = 4) {
  for (let i = 0; i < hops; i += 1) await Promise.resolve();
}

test("AMEND: pending child Page subscription must not yield a known child identity", async () => {
  const w = world();
  await w.cdp.ensureAttached(TAB);
  // Real root document identity, so this case can assert "root stays proven" meaningfully.
  w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", {
    frame: { id: "ROOT", loaderId: "L-ROOT", url: URL_ },
  });
  w.pageEnable.state = { mode: "defer" };
  w.mock.emitDebuggerEvent(TAB, "Target.attachedToTarget", {
    sessionId: SESSION,
    targetInfo: { targetId: "T1", type: "iframe", url: URL_ },
  });
  await until(() => w.pageEnable.attempts.length >= 1, 20);

  // The subscription attempt must be a REAL command on the child session.
  const attempts = w.pageEnable.attempts.filter((a) => a.sessionId === SESSION);
  assert.equal(attempts.length, 1, `exactly one Page.enable must target the child session, got ${attempts.length}`);

  // The loader is genuinely recorded by the real event path (not a fake known flip)...
  w.mock.emitDebuggerEvent(
    TAB,
    "Page.frameNavigated",
    { frame: { id: CHILD_FRAME, parentId: "ROOT", loaderId: "L-CHILD-1", url: URL_ } },
    SESSION,
  );
  assert.equal(
    w.cdp.frameDocs.get(TAB)?.get(CHILD_FRAME)?.loaderId ?? null,
    "L-CHILD-1",
    "the real frame event must record the child loader",
  );
  // ...but identity must not be PROVEN until the enable is actually acknowledged.
  assert.notEqual(childIdentity(w.cdp)?.known, true, "identity must not be known while the enable is still pending");
  // Root is unaffected by the child's pending subscription.
  assert.equal(w.cdp.docIdentity(TAB).known, true, "root identity stays proven");

  // Controlled settlement: release the pending enable so nothing hangs.
  w.pageEnable.settle?.resolve({});
  await drain();
});

test("AMEND: a rejected child Page subscription cannot yield a known child identity", async () => {
  const w = world();
  await w.cdp.ensureAttached(TAB);
  w.pageEnable.state = { mode: "fail" };
  w.mock.emitDebuggerEvent(TAB, "Target.attachedToTarget", {
    sessionId: SESSION,
    targetInfo: { targetId: "T1", type: "iframe", url: URL_ },
  });
  await w.pageEnable.settled; // await the REAL rejection rather than a timer

  const attempts = w.pageEnable.attempts.filter((a) => a.sessionId === SESSION);
  assert.equal(attempts.length, 1, `the enable must be attempted before failure is concluded, got ${attempts.length}`);

  // Even with a genuinely recorded loader, a FAILED subscription must not prove identity.
  w.mock.emitDebuggerEvent(
    TAB,
    "Page.frameNavigated",
    { frame: { id: CHILD_FRAME, parentId: "ROOT", loaderId: "L-CHILD-1", url: URL_ } },
    SESSION,
  );
  assert.equal(w.cdp.frameDocs.get(TAB)?.get(CHILD_FRAME)?.loaderId ?? null, "L-CHILD-1", "loader is really recorded");
  assert.notEqual(childIdentity(w.cdp)?.known, true, "a rejected enable must not make the child identity known");
});

test("AMEND: an acknowledged subscription permits a real child loader event, root stable", async () => {
  const w = world();
  await w.cdp.ensureAttached(TAB);
  w.pageEnable.state = { mode: "ok" };
  w.mock.emitDebuggerEvent(TAB, "Target.attachedToTarget", {
    sessionId: SESSION,
    targetInfo: { targetId: "T1", type: "iframe", url: URL_ },
  });
  // Await the REAL acknowledgement, then drain microtasks on the existing observable so the
  // runtime's `.then` has run. Attribution must exist first, so emit the child event next.
  w.mock.emitDebuggerEvent(
    TAB,
    "Page.frameNavigated",
    { frame: { id: CHILD_FRAME, parentId: "ROOT", loaderId: "L-CHILD-2", url: URL_ } },
    SESSION,
  );
  await w.pageEnable.settled;
  await until(() => w.cdp.docIdentity(TAB, CHILD_FRAME)?.known === true);
  const attempts = w.pageEnable.attempts.filter((a) => a.sessionId === SESSION);
  assert.equal(attempts.length, 1, `exactly one acknowledged enable on the child session, got ${attempts.length}`);

  const rootBefore = w.cdp.docIdentity(TAB).loaderId;
  const identity = childIdentity(w.cdp);
  assert.equal(identity.known, true, "a subscribed session must be able to prove child identity");
  assert.equal(identity.loaderId, "L-CHILD-2", "the real child Page.frameNavigated must change the child loader");
  assert.equal(w.cdp.docIdentity(TAB).loaderId, rootBefore, "the root loader must stay stable");
});

test("AMEND: duplicate child attachment sends exactly one Page.enable command", async () => {
  const w = world();
  await w.cdp.ensureAttached(TAB);
  w.pageEnable.state = { mode: "ok" };
  const attach = () =>
    w.mock.emitDebuggerEvent(TAB, "Target.attachedToTarget", {
      sessionId: SESSION,
      targetInfo: { targetId: "T1", type: "iframe", url: URL_ },
    });
  attach();
  await w.pageEnable.settled; // first enable really acknowledged
  attach();
  await until(() => w.pageEnable.attempts.length >= 1, 5);
  const attempts = w.pageEnable.attempts.filter((a) => a.sessionId === SESSION);
  assert.equal(attempts.length, 1, `one actual Page.enable command per session, got ${attempts.length}`);
});

test("AMEND: a late enable settlement after detach must not revalidate the old proof", async () => {
  const w = world();
  await w.cdp.ensureAttached(TAB);
  w.pageEnable.state = { mode: "defer" };
  w.mock.emitDebuggerEvent(TAB, "Target.attachedToTarget", {
    sessionId: SESSION,
    targetInfo: { targetId: "T1", type: "iframe", url: URL_ },
  });
  await until(() => w.pageEnable.attempts.length >= 1, 5);
  const attempts = w.pageEnable.attempts.filter((a) => a.sessionId === SESSION);
  assert.equal(attempts.length, 1, `the enable must be genuinely pending, got ${attempts.length}`);

  // A real child loader was recorded while the enable was outstanding.
  w.mock.emitDebuggerEvent(
    TAB,
    "Page.frameNavigated",
    { frame: { id: CHILD_FRAME, parentId: "ROOT", loaderId: "L-CHILD-1", url: URL_ } },
    SESSION,
  );
  const pending = w.pageEnable.settle;

  // The session goes away, and only then does the old enable settle.
  w.mock.emitDebuggerEvent(TAB, "Page.frameDetached", { frameId: CHILD_FRAME });
  w.mock.emitDebuggerEvent(TAB, "Target.detachedFromTarget", { sessionId: SESSION });
  pending?.resolve({});
  await drain(); // let the late settlement callbacks drain

  assert.notEqual(
    childIdentity(w.cdp)?.known,
    true,
    "a late settlement must not revalidate the detached child proof",
  );
  assert.equal(w.cdp.frameIdFor(TAB, "f1") ?? null, null, "the detached child must not keep a live frameId");
});

// ------------------------- bootstrap-only subscription controls (no child frame event)
//
// These model the case the live runs actually hit: the child session is attached, but NO
// Page.frameNavigated is ever delivered for it. Identity can therefore only come from the
// session-scoped Page.getFrameTree bootstrap. That bootstrap must be a REAL child tree
// (child Frame.id + loader), never the root L-ROOT, and it may record the loader while the
// Page.enable subscription is still pending or has failed — without proving identity.

/** Real child-target frame tree answer for a session-scoped bootstrap. */
const childTreeAnswer = (sessionId = SESSION, loaderId = "L-CHILD-BOOT") => ({
  sessionId,
  frameId: CHILD_FRAME,
  loaderId,
});

/** Attach the child and keep its Page.enable deferred; return the pending gate. */
async function attachWithDeferredEnable(w) {
  w.pageEnable.state = { mode: "defer" };
  w.mock.emitDebuggerEvent(TAB, "Target.attachedToTarget", {
    sessionId: SESSION,
    targetInfo: { targetId: "T1", type: "iframe", url: URL_ },
  });
  await until(() => w.pageEnable.attempts.length >= 1, 20);
  return () => w.pageEnable.settle;
}

test("AMEND: pending subscription + bootstrap-recorded child loader still must not be known", async () => {
  const w = world();
  await w.cdp.ensureAttached(TAB);
  // Real root document identity first: this case asserts root stays proven.
  w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", {
    frame: { id: "ROOT", loaderId: "L-ROOT", url: URL_ },
  });
  w.pageEnable.bootstrapChild = childTreeAnswer();
  const pendingGate = await attachWithDeferredEnable(w);
  try {
    assert.equal(
      w.pageEnable.attempts.filter((a) => a.sessionId === SESSION).length,
      1,
      "exactly one Page.enable must target the child session",
    );

    // Real session-scoped bootstrap: no Page.frameNavigated was ever emitted for the child.
    const bootstrapped = await w.cdp.bootstrapIdentity(TAB, SESSION);
    assert.equal(bootstrapped, true, "the session-scoped bootstrap must succeed against the real child tree");

    // The bootstrap answered the REAL child tree, not the root tree.
    const recorded = w.cdp.frameDocs.get(TAB)?.get(CHILD_FRAME)?.loaderId ?? null;
    assert.equal(recorded, "L-CHILD-BOOT", "frameDocs must record the real child loader from the bootstrap");
    assert.equal(w.cdp.frameIdFor(TAB, "f1"), CHILD_FRAME, "the session must bind to the real child Frame.id");

    // The bootstrap command itself must have been session-scoped and real.
    const bootstrapCalls = w.sent.filter(
      (c) => c.method === "Page.getFrameTree" && c.sessionId === SESSION,
    );
    assert.equal(bootstrapCalls.length, 1, `exactly one session-scoped getFrameTree, got ${bootstrapCalls.length}`);

    // Business rule: recorded loader + PENDING subscription is NOT proven identity.
    assert.notEqual(childIdentity(w.cdp)?.known, true, "a pending subscription must not yield known identity");
    // Root is unaffected.
    assert.equal(w.cdp.docIdentity(TAB).known, true, "root identity stays proven");
  } finally {
    // Controlled settlement so a failing assertion cannot leave the promise unhandled.
    pendingGate()?.resolve({});
    await drain(); // let the late settlement callbacks run
  }
});

test("AMEND: failed subscription + bootstrap-recorded child loader still must not be known", async () => {
  const w = world();
  await w.cdp.ensureAttached(TAB);
  w.pageEnable.bootstrapChild = childTreeAnswer(SESSION, "L-CHILD-BOOT");
  w.pageEnable.state = { mode: "fail" };
  w.mock.emitDebuggerEvent(TAB, "Target.attachedToTarget", {
    sessionId: SESSION,
    targetInfo: { targetId: "T1", type: "iframe", url: URL_ },
  });
  await w.pageEnable.settled; // the real rejection has settled

  assert.equal(
    w.pageEnable.attempts.filter((a) => a.sessionId === SESSION).length,
    1,
    "the enable must be attempted before failure is concluded",
  );
  const bootstrapped = await w.cdp.bootstrapIdentity(TAB, SESSION);
  assert.equal(bootstrapped, true, "the bootstrap itself still succeeds against the real child tree");
  assert.equal(
    w.cdp.frameDocs.get(TAB)?.get(CHILD_FRAME)?.loaderId ?? null,
    "L-CHILD-BOOT",
    "the loader is genuinely recorded even though observability failed",
  );
  // Business rule: a FAILED subscription cannot be converted into proven identity.
  assert.notEqual(childIdentity(w.cdp)?.known, true, "a failed subscription must not yield known identity");
});

test("AMEND: acknowledged subscription + real child-tree bootstrap is known, root stable", async () => {
  const w = world();
  await w.cdp.ensureAttached(TAB);
  w.pageEnable.bootstrapChild = childTreeAnswer(SESSION, "L-CHILD-BOOT");
  w.pageEnable.state = { mode: "ok" };
  w.mock.emitDebuggerEvent(TAB, "Target.attachedToTarget", {
    sessionId: SESSION,
    targetInfo: { targetId: "T1", type: "iframe", url: URL_ },
  });
  // Attribution here comes from the session-scoped bootstrap itself (it writes the child
  // frame doc for this session), so settle the enable first, then bootstrap, then drain
  // microtasks on the EXISTING observable until identity is proven.
  await w.pageEnable.settled;
  const rootBefore = w.cdp.docIdentity(TAB).loaderId;
  assert.equal(await w.cdp.bootstrapIdentity(TAB, SESSION), true, "acknowledged subscription permits bootstrap");
  await until(() => w.cdp.docIdentity(TAB, CHILD_FRAME)?.known === true);
  const identity = childIdentity(w.cdp);
  assert.equal(identity.known, true, "an acknowledged subscription plus a real child tree proves identity");
  assert.equal(identity.loaderId, "L-CHILD-BOOT", "the proven loader must come from the bootstrap answer");
  assert.equal(w.cdp.docIdentity(TAB).loaderId, rootBefore, "the root loader must stay stable");
});
