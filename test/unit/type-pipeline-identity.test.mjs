// test/unit/type-pipeline-identity.test.mjs — BR11 captured `type` identity across awaits.
//
// Scope (docs/DESIGN-BR11-TYPE-IDENTITY.md): the REGISTERED `type` tool with `ref` or
// `element_index`, main frame only, driven through the real CdpManager + SnapshotStore +
// RpcServer + dispatcher. Not click, not ime/checkbox/select/form/upload/drag, not
// selector identity leasing, not renderer-event atomicity.
//
// Fixture honesty
//  * The DOM node stays CONNECTED for every call: the stub never returns {__stale:true},
//    so `runOnElement`'s isConnected shortcut can never be the reason a test passes.
//  * Dispatch is read from the real rawSend ledger (`sent`), never from the chrome mock,
//    so a "zero Input" assertion cannot be vacuous.
//  * Every stale case asserts `state.fired`, so a seam that never ran fails loudly
//    instead of passing as "nothing happened".
//  * `after` is the ledger slice strictly AFTER the mutation-triggering call, i.e. exactly
//    "writes dispatched after the identity change". The mutating call itself is excluded:
//    for the focus seam the focus is legitimate and must stay recorded.
//
// Anticipated REDs on 5286eea: `type` validates identity once at resolve and then
// focuses / clears / inserts across awaits without re-validating. Positives are expected
// GREEN already; the stale cases are expected to FAIL until the fence lands.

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
// Read-only use, no execution path of the product: proves the rollover fixture text
// really produces a deferred key-up, so the human seam is not vacuous.
import { buildTypingSchedule } from "../../lib/human/typing.mjs";

const TAB = 1;
const NODE_ID = 5001;
const URL_ = "https://br11.test/";
const TREE = axTree([
  { role: "RootWebArea", name: "Doc" },
  { role: "main", parent: 0 },
  { role: "textbox", name: "Field", parent: 1, backendNodeId: NODE_ID },
]);

// Unique body markers. `runOnElement` wraps every body in the same prologue, so these
// strings identify the helper call without matching the prologue itself.
//   * MARK_INSPECT  — forms.inspectField body only (lib/forms.js).
//   * MARK_SETTER   — dom.setNativeValue body only (lib/dom.js); forms.js has its own
//                     `inputType:'insertText'` setters, so the InputEvent string alone
//                     would not isolate the DOM helper this slice must fence.
const MARK_INSPECT = "draggable:Boolean(el.draggable)";
const MARK_SETTER = "HTMLTextAreaElement.prototype:(el instanceof HTMLInputElement";
// Third-party helper markers (lib/forms.js only), needed so the paste / contenteditable
// submit-suffix probes can tell "the real text helper already finished" apart from
// "the helper is still running". These are body strings, not path shortcuts: the
// registered tool still has to drive the helper itself.
const MARK_PASTE_PREPARED = "prevented:el.dispatchEvent(new ClipboardEvent";
const MARK_EDIT_SELECTED = "selected:Boolean(sel),tag:el.tagName";
const MARK_EDIT_APPLIED = "el.dispatchEvent(new Event('change',{bubbles:true}));let blurred";

const INSPECT_VALUE = {
  tag: "input",
  type: "text",
  contentEditable: false,
  disabled: false,
  readOnly: false,
  multiple: false,
  checked: null,
  hasValue: true,
  value: "",
  editable: true,
  options: null,
  draggable: false,
};

function world() {
  const state = {
    arm: null,
    fired: false,
    firedCount: 0,
    // sent.length immediately after the mutation-triggering call was recorded.
    afterIndex: null,
    focusSeen: false,
    helperResolved: false,
    keyDowns: 0,
    // BR11 addendum seam counter: the first real key-down of a call, whatever path
    // produced it (snippet expansion or the human schedule). Each addendum test drives
    // exactly one path, so a single counter is unambiguous.
    firstDowns: 0,
    // Submit-suffix probes: flip when the real text helper has finished, so the seam can
    // fire during the later awaited activation instead of inside the helper.
    pastePrepared: false,
    editApplied: false,
    // Optional per-test inspectField result. null keeps the frozen default exactly.
    inspectOverride: null,
    // Counter of real forms.inspectField dispatches in this call. The registered `type`
    // inspects once itself; a paste helper inspects again. The gap under review is the
    // helper's own inspect -> focus window, so the seam keys on the SECOND occurrence.
    inspectSeen: 0,
    // Faithful one-field DOM text model: the stub records what the helper actually
    // inserted and answers the helper's own read-back with it, so the registered path
    // can complete without inventing a shortcut.
    domText: "",
    visibility: "visible",
  };
  const sent = [];
  const mock = createChromeMock({
    tabs: [{ id: TAB, title: "Doc", url: URL_, active: true, windowId: 10 }],
  });
  const cdp = new CdpManager({ callTimeoutMs: 500 });
  cdp.init();
  const rawSend = cdp.rawSend.bind(cdp);

  const fire = () => {
    if (!state.arm) return;
    const { fn } = state.arm;
    state.arm = null;
    state.fired = true;
    state.firedCount += 1;
    state.afterIndex = sent.length;
    fn(cdp);
  };

  cdp.rawSend = async (tabId, method, params = {}, timeoutMs, sessionId = null) => {
    sent.push({ tabId, method, params, sessionId });
    const decl = String(params?.functionDeclaration ?? "");
    const expr = String(params?.expression ?? "");
    const point = state.arm?.point ?? null;

    if (method === "Accessibility.getFullAXTree") return TREE;
    if (method === "Page.getFrameTree") {
      // Mirror live identity so a re-bootstrap cannot silently restore the old loader.
      const loader = cdp.frameDocs.get(TAB)?.get("ROOT")?.loaderId ?? "L-1";
      return { frameTree: { frame: { id: "ROOT", loaderId: loader, url: URL_ } } };
    }

    // ------------------------------------------------ seam points (post-record)
    // 1. after the awaited field inspection read, before any focus or write
    if (point === "inspect" && method === "Runtime.callFunctionOn" && decl.includes(MARK_INSPECT)) fire();
    // 2. the focus itself already dispatched; mutate right after it
    if (point === "focus" && method === "DOM.focus") fire();
    // 3. inside the page-context pacing sleep that follows the focus
    if (point === "postfocus" && method === "Runtime.evaluate" && expr.includes("document.hidden") && state.focusSeen) {
      fire();
    }
    // 4. a DOM helper is resolving its node, before the effect it will dispatch
    if (point === "helper" && method === "DOM.resolveNode" && state.focusSeen && !state.helperResolved) {
      state.helperResolved = true;
      fire();
    }
    // 5. mid multi-step typing: the Nth key-down already went out
    if (point === "key" && method === "Input.dispatchKeyEvent" && params?.type === "keyDown") {
      state.keyDowns += 1;
      if (state.keyDowns === 3) fire();
    }
    // 6. BR11 addendum: the FIRST key-down of the call has already been dispatched.
    //    Used for the snippet-expansion and human-rollover ordering probes.
    if (point === "firstdown" && method === "Input.dispatchKeyEvent" && params?.type === "keyDown") {
      state.firstDowns += 1;
      if (state.firstDowns === 1) fire();
    }
    // 7. Submit-suffix seam: the real text helper has already completed and the tool is
    //    now awaiting its activation check (P() reads document.visibilityState). This is
    //    exactly the gap the review named: the captured-proof fence precedes the helper,
    //    but nothing re-validates after this await and before the Enter dispatch.
    if (
      point === "submit" &&
      method === "Runtime.evaluate" &&
      expr.includes("visibilityState") &&
      (state.pastePrepared || state.editApplied)
    ) {
      fire();
    }
    if (method === "DOM.focus") state.focusSeen = true;
    // 8. Helper-internal inspect seam: forms.inspectField is dispatched a SECOND time by
    //    the paste helper (the first belongs to the registered tool itself). The helper
    //    then awaits DOM.focus BEFORE it ever reaches its forwarded beforeCall, so a
    //    mutation here tests the "before focus" clause rather than the "before write" one.
    if (method === "Runtime.callFunctionOn" && decl.includes(MARK_INSPECT)) {
      state.inspectSeen += 1;
      if (point === "helperinspect" && state.inspectSeen === 2) fire();
    }
    // Faithful text model + helper-completion tracking, driven only by real dispatches.
    if (method === "Input.insertText") {
      state.domText = String(params?.text ?? "");
      if (point === "submitfocusloss") fire();
    }

    if (method === "Runtime.evaluate") {
      if (expr.includes("document.readyState")) {
        return { result: { value: { readyState: "complete", url: URL_, title: "Doc" } } };
      }
      if (expr.includes("visibilityState")) return { result: { value: state.visibility } };
      if (expr.includes("window.innerWidth")) return { result: { value: "1200,800" } };
      // pageSleep: report "already elapsed" so the pacing wait settles immediately.
      if (expr.includes("document.hidden")) return { result: { value: true } };
      if (expr.includes("document.querySelector")) return { result: { objectId: "obj:sel", subtype: "node" } };
      if (expr.includes("scrollX")) return { result: { value: { x: 0, y: 0 } } };
      return { result: { value: null } };
    }
    if (method === "DOM.describeNode") return { node: { backendNodeId: NODE_ID } };
    if (method === "DOM.resolveNode") return { object: { objectId: `obj:${params.backendNodeId}` } };
    if (method === "Runtime.callFunctionOn") {
      if (decl.includes(MARK_INSPECT)) {
        return { result: { value: { ...(state.inspectOverride ?? INSPECT_VALUE) } } };
      }
      // pasteText's own read-back helper (forms.js `h`).
      if (decl.includes("const txt = el.value!==undefined")) {
        return { result: { value: { ok: true, value: state.domText, tag: "INPUT" } } };
      }
      // setEditableText's applied/change/blur probe (forms.js).
      if (decl.includes(MARK_EDIT_APPLIED)) {
        return { result: { value: { ok: true, applied: state.domText, change: true, blur: true } } };
      }
      // setEditableText's selection probe; marks the helper as having really run.
      if (decl.includes(MARK_EDIT_SELECTED)) {
        state.editApplied = true;
        return { result: { value: { ok: true, selected: true, tag: "DIV" } } };
      }
      // pasteText's ClipboardEvent preparation; marks the helper as having really run.
      if (decl.includes(MARK_PASTE_PREPARED)) {
        state.pastePrepared = true;
        return { result: { value: { ok: true, prevented: false, clipboard: true, tag: "INPUT" } } };
      }
      if (decl.includes(MARK_SETTER)) return { result: { value: { ok: true } } };
      if (decl.includes("getBoundingClientRect")) {
        return { result: { value: { x: 10, y: 10, w: 120, h: 24, cx: 70, cy: 22 } } };
      }
      if (decl.includes("elementsFromPoint")) {
        return {
          result: {
            value: {
              found: true,
              scrolled: false,
              w: 120,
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
      // Deliberately never {__stale:true}: connectivity is not the fence under test.
      return { result: { value: { ok: true } } };
    }
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };

  const rpc = new RpcServer();
  const store = new SnapshotStore();
  registerTools(rpc, cdp, { store, leases: new TabLeases(), getConfig: () => ({ allowRawCdp: true }) });
  registerDispatcher(rpc, {
    getIdentity: () => ({ instanceId: "br11-fixture" }),
    getSnapshotGeneration: (c, t) => store.get(c, t)?.generation ?? null,
  });
  rpc.onError = (e) => toWireError(e);
  let seq = 1;
  const waiters = new Map();
  rpc.send = (msg) => {
    if (msg.id === undefined) return;
    const resolve = waiters.get(msg.id);
    if (!resolve) return;
    waiters.delete(msg.id);
    resolve(msg);
  };
  const call = async (name, args = {}, clientId = "c1") => {
    const id = seq++;
    const p = new Promise((resolve) => waiters.set(id, resolve));
    await rpc.handle(
      JSON.stringify({ jsonrpc: "2.0", id, method: "tool.call", params: { name, arguments: args, clientId } }),
    );
    return p;
  };
  return { state, mock, cdp, store, call, sent };
}

async function prepared() {
  const w = world();
  await w.cdp.ensureAttached(TAB);
  w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", {
    frame: { id: "ROOT", loaderId: "L-1", url: URL_ },
  });
  const snap = await w.call("snapshot", { tabId: TAB, frames: false });
  assert.equal(snap.error, undefined, JSON.stringify(snap.error));
  const ref = /textbox "Field" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
  assert.ok(ref, `fixture textbox missing from snapshot:\n${snap.result.text}`);
  const rec = w.store.get("c1", TAB);
  const index = rec.entries.findIndex((e) => e.backendNodeId === NODE_ID);
  assert.ok(index >= 0, "fixture textbox must also have a legacy element_index");
  assert.equal(w.cdp.docIdentity(TAB)?.known, true, "identity must be proven before any case");
  return { ...w, ref, index };
}

// ---------------------------------------------------------------- ledgers
const inputAll = (list) => list.filter((c) => /^Input\./.test(String(c.method ?? "")));
const keyDownsOf = (list) => list.filter((c) => c.method === "Input.dispatchKeyEvent" && c.params?.type === "keyDown");
// Addendum-only ledger helper: a press is either a text key ("keyDown") or a non-text
// key such as Backspace ("rawKeyDown"). Kept separate so the 14 original tests keep
// exactly the assertion semantics they were frozen with.
const pressesOf = (list) =>
  list.filter(
    (c) => c.method === "Input.dispatchKeyEvent" && ["keyDown", "rawKeyDown"].includes(String(c.params?.type ?? "")),
  );
const keyUpsOf = (list) => list.filter((c) => c.method === "Input.dispatchKeyEvent" && c.params?.type === "keyUp");
const insertsOf = (list) => list.filter((c) => c.method === "Input.insertText");
const focusesOf = (list) => list.filter((c) => c.method === "DOM.focus");
const helperWritesOf = (list) =>
  list.filter(
    (c) => c.method === "Runtime.callFunctionOn" && String(c.params?.functionDeclaration ?? "").includes(MARK_SETTER),
  );
const inspectCallsOf = (list) =>
  list.filter(
    (c) => c.method === "Runtime.callFunctionOn" && String(c.params?.functionDeclaration ?? "").includes(MARK_INSPECT),
  );
// Anything able to re-target the action at a different element.
const reTargetCallsOf = (list) =>
  list.filter(
    (c) =>
      c.method === "Accessibility.getFullAXTree" ||
      (c.method === "Runtime.callFunctionOn" &&
        /heal|querySelectorAll|getElementsBy/i.test(String(c.params?.functionDeclaration ?? ""))),
  );

const assertStale = (res) => {
  assert.ok(
    res.error,
    `a type whose identity changed mid-flight must not report success: ${JSON.stringify(res.result ?? null)}`,
  );
  assert.equal(res.error.data?.code, "E_STALE_REF", `expected exactly E_STALE_REF, got ${JSON.stringify(res.error)}`);
  assert.equal(res.result, undefined, "a stale operation must not return a success payload");
};

// Positive controls must not silently degrade into an error path.
const assertStaleNever = (res) => {
  assert.equal(res.error, undefined, `positive control must not error: ${JSON.stringify(res.error)}`);
  assert.ok(res.result, "positive control must return a result payload");
};

const arm = (w, point, fn) => {
  w.state.arm = { point, fn };
};
const loaderMutation = () => (cdp) => {
  cdp.frameDocs.get(TAB).get("ROOT").loaderId = "L-2";
};

// =============================================================== positives

test("POSITIVE: unchanged ref still focuses once and inserts text once", async () => {
  const w = await prepared();
  const mark = w.sent.length;
  const res = await w.call("type", { tabId: TAB, ref: w.ref, text: "abc" });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  const after = w.sent.slice(mark);
  assert.equal(insertsOf(after).length, 1, "plain path must commit exactly one insertText");
  assert.equal(focusesOf(after).length, 1, "the field is focused exactly once");
  assert.equal(w.cdp.docIdentity(TAB).loaderId, "L-1", "positive control must not move identity");
  assert.match(String(res.result?.text ?? ""), /3/, "success text must report the typed length");
});

test("POSITIVE: unchanged element_index still inserts text once", async () => {
  const w = await prepared();
  const mark = w.sent.length;
  const res = await w.call("type", { tabId: TAB, element_index: w.index, text: "abc" });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  assert.equal(insertsOf(w.sent.slice(mark)).length, 1);
});

test("POSITIVE: selector target keeps typing without a captured snapshot", async () => {
  const w = await prepared();
  const mark = w.sent.length;
  const res = await w.call("type", { tabId: TAB, selector: "#field", text: "abc" });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  assert.equal(insertsOf(w.sent.slice(mark)).length, 1, "selector typing must still perform its effect");
});

test("POSITIVE: human multi-step typing emits real key events", async () => {
  const w = await prepared();
  const mark = w.sent.length;
  const res = await w.call("type", { tabId: TAB, ref: w.ref, text: "abc", human: true });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  const downs = keyDownsOf(w.sent.slice(mark)).length;
  assert.ok(downs >= 3, `human typing must emit real key-downs, saw ${downs}`);
  assert.equal(keyUpsOf(w.sent.slice(mark)).length >= 3, true, "every key-down must be paired with a key-up");
});

// ================================================== pre-effect identity

test("STALE: loader change on the awaited inspect read refuses a ref before focus", async () => {
  const w = await prepared();
  const epoch = w.cdp.pageEpoch(TAB);
  arm(w, "inspect", loaderMutation());
  const mark = w.sent.length;
  const res = await w.call("type", { tabId: TAB, ref: w.ref, text: "abc" });
  assert.equal(w.state.fired, true, "FIXTURE: the inspect seam was never reached");
  assert.equal(w.cdp.docIdentity(TAB).loaderId, "L-2", "loader mutation must be visible");
  assert.equal(w.cdp.pageEpoch(TAB), epoch, "loader-only case must not move the page epoch");
  assertStale(res);
  const after = w.sent.slice(w.state.afterIndex);
  assert.equal(focusesOf(w.sent.slice(mark)).length, 0, "no focus may be dispatched when identity is already stale");
  assert.equal(inputAll(after).length, 0, "no Input.* may be dispatched after the identity change");
  assert.equal(helperWritesOf(after).length, 0, "no DOM text write may be dispatched after the identity change");
});

test("STALE: loader change on the awaited inspect read refuses a legacy element_index", async () => {
  const w = await prepared();
  arm(w, "inspect", loaderMutation());
  const mark = w.sent.length;
  const res = await w.call("type", { tabId: TAB, element_index: w.index, text: "abc" });
  assert.equal(w.state.fired, true, "FIXTURE: the inspect seam was never reached");
  assertStale(res);
  assert.equal(focusesOf(w.sent.slice(mark)).length, 0);
  assert.equal(inputAll(w.sent.slice(w.state.afterIndex)).length, 0);
});

test("STALE: a main-frame navigation event during the inspect read refuses the ref", async () => {
  const w = await prepared();
  const loader = w.cdp.docIdentity(TAB).loaderId;
  const epoch = w.cdp.pageEpoch(TAB);
  arm(w, "inspect", () => {
    // Real public event path, main frame, SAME loaderId as the captured snapshot. The
    // manager bumps the page epoch on a parent-less frameNavigated; identity is then no
    // longer provable for the old ref. No geometry, no docDocs mutation.
    w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: loader, url: URL_ } });
  });
  const mark = w.sent.length;
  const res = await w.call("type", { tabId: TAB, ref: w.ref, text: "abc" });
  assert.equal(w.state.fired, true, "FIXTURE: the inspect seam was never reached");
  assert.equal(w.cdp.pageEpoch(TAB), epoch + 1, "the page epoch must move");
  assertStale(res);
  assert.equal(inputAll(w.sent.slice(mark)).length, 0, "no Input.* may follow a navigation event");
});

test("STALE: change after a legitimate focus keeps that focus but allows no later write", async () => {
  const w = await prepared();
  arm(w, "focus", loaderMutation());
  const mark = w.sent.length;
  const res = await w.call("type", { tabId: TAB, ref: w.ref, text: "abc" });
  assert.equal(w.state.fired, true, "FIXTURE: the focus seam was never reached");
  assertStale(res);
  // The focus that already dispatched is legitimate and must remain on the ledger.
  assert.equal(focusesOf(w.sent.slice(mark)).length, 1, "the focus issued before the change stays recorded");
  const after = w.sent.slice(w.state.afterIndex);
  assert.equal(inputAll(after).length, 0, "no key/insert may follow the change");
  assert.equal(helperWritesOf(after).length, 0, "no DOM text write may follow the change");
  assert.equal(focusesOf(after).length, 0, "no second focus may follow the change");
});

test("STALE: change during the post-focus pacing sleep allows no text write", async () => {
  const w = await prepared();
  arm(w, "postfocus", loaderMutation());
  const mark = w.sent.length;
  const res = await w.call("type", { tabId: TAB, ref: w.ref, text: "abc" });
  assert.equal(w.state.fired, true, "FIXTURE: the post-focus seam was never reached");
  assertStale(res);
  assert.equal(focusesOf(w.sent.slice(mark)).length, 1, "the earlier legitimate focus is preserved");
  const after = w.sent.slice(w.state.afterIndex);
  assert.equal(insertsOf(after).length, 0, "insertText must not run after the change");
  assert.equal(inputAll(after).length, 0);
});

// ==================================================== DOM helper resolve

test("STALE: clear path blocks the DOM write when identity changes during node resolve", async () => {
  const w = await prepared();
  arm(w, "helper", loaderMutation());
  const mark = w.sent.length;
  const res = await w.call("type", { tabId: TAB, ref: w.ref, text: "abc", clear: true });
  assert.equal(w.state.fired, true, "FIXTURE: the helper-resolve seam was never reached");
  assertStale(res);
  const after = w.sent.slice(w.state.afterIndex);
  assert.equal(helperWritesOf(after).length, 0, "the native-setter helper must not dispatch after the change");
  assert.equal(insertsOf(w.sent.slice(mark)).length, 0, "no insert may follow a blocked clear");
});

test("POSITIVE: clear path still clears then inserts on an unchanged ref", async () => {
  const w = await prepared();
  const mark = w.sent.length;
  const res = await w.call("type", { tabId: TAB, ref: w.ref, text: "abc", clear: true });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  const after = w.sent.slice(mark);
  assert.equal(helperWritesOf(after).length, 1, "an unchanged ref must still run the clear helper once");
  assert.equal(insertsOf(after).length, 1, "and then insert the new text once");
  const setterAt = after.findIndex(
    (c) => c.method === "Runtime.callFunctionOn" && String(c.params?.functionDeclaration ?? "").includes(MARK_SETTER),
  );
  const insertAt = after.findIndex((c) => c.method === "Input.insertText");
  assert.ok(setterAt >= 0 && insertAt > setterAt, "clear must precede insert");
});

// ================================================= refreshed store baseline

test("STALE: a refreshed store baseline must not validate the in-flight ref", async () => {
  const w = await prepared();
  const old = w.store.get("c1", TAB);
  const capturedRef = w.ref;
  arm(w, "inspect", (cdp) => {
    cdp.frameDocs.get(TAB).get("ROOT").loaderId = "L-2";
    // A genuinely CURRENT baseline for the same client/tab is written while the older
    // operation is still awaiting. Every proof field comes from the live manager.
    const revision = cdp.navRevision(TAB);
    const epoch = cdp.pageEpoch(TAB);
    const mainIdent = cdp.docIdentity(TAB);
    assert.equal(mainIdent.known, true, "fixture baseline must be valid at write time");
    w.store.set("c1", TAB, {
      url: old.url,
      title: old.title,
      source: old.source,
      epoch,
      entries: old.entries.map((e) => ({
        backendNodeId: e.backendNodeId,
        role: e.role,
        name: e.name,
        value: e.value,
        frame: e.frame ?? null,
      })),
      identity: {
        mode: "proven",
        revision,
        main: {
          frameId: mainIdent.frameId,
          loaderId: mainIdent.loaderId,
          attachEpoch: mainIdent.attachEpoch,
          session: "root",
        },
        frames: {},
      },
      frameDocs: [
        {
          alias: "root",
          frameId: mainIdent.frameId,
          loaderId: mainIdent.loaderId,
          attachEpoch: mainIdent.attachEpoch,
          session: null,
        },
      ],
    });
    const refreshed = w.store.get("c1", TAB);
    const fresh = w.store.resolve("c1", TAB, { ref: capturedRef });
    assert.equal(fresh.snapshot.identity.mode, "proven", "the refreshed baseline must itself be provable");
    assert.equal(fresh.snapshot.identity.main.loaderId, mainIdent.loaderId);
    // The refreshed baseline really does carry the captured ref, so a fence that reads
    // the live store instead of the captured proof would wrongly accept it.
    assert.ok(refreshed.byRef.has(capturedRef), "refreshed baseline must contain the same ref key");
  });
  const mark = w.sent.length;
  const res = await w.call("type", { tabId: TAB, ref: capturedRef, text: "abc" });
  assert.equal(w.state.fired, true, "FIXTURE: the inspect seam was never reached");
  assert.equal(w.store.get("c1", TAB).identity.main.loaderId, "L-2", "a current baseline exists in the store");
  assertStale(res);
  assert.equal(inputAll(w.sent.slice(mark)).length, 0, "a current baseline must not authorise the older operation");
});

// =========================================================== multi-step

test("STALE: mid-key change allows the matching key-up but no new key-down or insert", async () => {
  const w = await prepared();
  arm(w, "key", loaderMutation());
  const mark = w.sent.length;
  const res = await w.call("type", { tabId: TAB, ref: w.ref, text: "abcde", slowly: true, delayMs: 1 });
  assert.equal(w.state.fired, true, "FIXTURE: the mid-key seam was never reached");
  assertStale(res);
  const before = w.sent.slice(mark, w.state.afterIndex);
  const downsBefore = keyDownsOf(before);
  assert.equal(downsBefore.length, 3, `the fixture must have issued 3 key-downs before the change, saw ${downsBefore.length}`);
  const pressedBefore = new Set(downsBefore.map((c) => String(c.params?.key ?? "")));
  const after = w.sent.slice(w.state.afterIndex);
  const downsAfter = keyDownsOf(after);
  const upsAfter = keyUpsOf(after);
  assert.equal(downsAfter.length, 0, `no new key-down may run after the change, saw ${downsAfter.length}`);
  // Cleanup tolerance, not cleanup obligation: a key-up for an already-issued key-down
  // may complete (the design forbids a test that bans that cleanup). What is forbidden is
  // a key-up that has no matching press, i.e. a NEW key event created after the change.
  assert.ok(
    upsAfter.length <= downsBefore.length,
    `cleanup key-ups (${upsAfter.length}) may never exceed the presses already issued (${downsBefore.length})`,
  );
  for (const up of upsAfter) {
    assert.ok(
      pressedBefore.has(String(up.params?.key ?? "")),
      `cleanup key-up "${up.params?.key}" has no matching key-down issued before the change`,
    );
  }
  assert.equal(insertsOf(after).length, 0, "no insertText may run after the change");
});

test("STALE: confirmRetry cannot heal or retry a mid-flight identity failure", async () => {
  const w = await prepared();
  arm(w, "inspect", loaderMutation());
  const mark = w.sent.length;
  const res = await w.call("type", {
    tabId: TAB,
    ref: w.ref,
    text: "abc",
    confirmRetry: true,
    healRole: "textbox",
    healName: "Field",
  });
  assert.equal(w.state.fired, true, "FIXTURE: the inspect seam was never reached");
  assertStale(res);
  assert.equal(
    res.error.data?.attempts,
    1,
    `a mid-flight identity failure must not be retried, got attempts=${res.error.data?.attempts}`,
  );
  assert.equal(
    reTargetCallsOf(w.sent.slice(mark)).length,
    0,
    "no AX re-read or heal re-resolution may target a replacement element",
  );
  assert.equal(inspectCallsOf(w.sent.slice(mark)).length, 1, "inspect runs once, not once per attempt");
  assert.equal(inputAll(w.sent.slice(mark)).length, 0);
});

// ============================== addendum: snippet trigger / human rollover
//
// Accepted rule (DESIGN-BR11-TYPE-IDENTITY.md): no NEW text-changing write after a
// detected identity change; a key-up matching an already-issued key-down is cleanup and
// MAY complete. It is never required. These tests therefore forbid new key-downs,
// inserts and setter writes, and merely tolerate a matching clean-up key-up.

const SNIPPET_TRIGGER = "ab";
const SNIPPET_TEXT = "Hello";

test("POSITIVE: unchanged snippet expansion still runs trigger, deletions and final text", async () => {
  const w = await prepared();
  const mark = w.sent.length;
  const res = await w.call("type", {
    tabId: TAB,
    ref: w.ref,
    text: SNIPPET_TEXT,
    expandFrom: SNIPPET_TRIGGER,
  });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  assertStaleNever(res);
  const after = w.sent.slice(mark);
  const downs = pressesOf(after);
  const ups = keyUpsOf(after);
  // The trigger characters are typed first, then each one is deleted, all through the
  // real CDP ledger: 2 down/up pairs for the trigger and 2 for the Backspaces.
  assert.equal(downs.length, SNIPPET_TRIGGER.length * 2, `expected trigger+delete key-downs, saw ${downs.length}`);
  assert.equal(ups.length, downs.length, "every snippet key-down must be paired with its key-up");
  const backspaces = downs.filter((c) => String(c.params?.key ?? "") === "Backspace").length;
  assert.equal(backspaces, SNIPPET_TRIGGER.length, `expected one Backspace per trigger char, saw ${backspaces}`);
  const triggerKeys = downs.slice(0, SNIPPET_TRIGGER.length).map((c) => String(c.params?.key ?? ""));
  assert.deepEqual(triggerKeys, SNIPPET_TRIGGER.split(""), "trigger characters must be typed verbatim, in order");
  assert.equal(insertsOf(after).length, 1, "the expanded text is committed with exactly one insertText");
  assert.equal(helperWritesOf(after).length, 0, "no clear helper runs on the snippet path");
  assert.match(String(res.result?.text ?? ""), new RegExp(`\\b${SNIPPET_TEXT.length}\\b`), "success text reports the final length");
  assert.equal(w.cdp.docIdentity(TAB).loaderId, "L-1", "positive control must not move identity");
});

test("STALE: snippet trigger change on the first trigger key-down forbids later key-downs", async () => {
  const w = await prepared();
  arm(w, "firstdown", loaderMutation());
  const mark = w.sent.length;
  const res = await w.call("type", {
    tabId: TAB,
    ref: w.ref,
    text: SNIPPET_TEXT,
    expandFrom: SNIPPET_TRIGGER,
  });
  assert.equal(w.state.fired, true, "FIXTURE: the snippet first-key seam was never reached");
  assert.equal(w.state.firstDowns, 1, "FIXTURE: the seam must fire on the first trigger key-down");
  assertStale(res);
  const before = w.sent.slice(mark, w.state.afterIndex);
  const downsBefore = pressesOf(before);
  assert.equal(downsBefore.length, 1, `exactly the first trigger key-down may precede the change, saw ${downsBefore.length}`);
  const pressedBefore = new Set(downsBefore.map((c) => String(c.params?.key ?? "")));
  const after = w.sent.slice(w.state.afterIndex);
  assert.equal(
    pressesOf(after).length,
    0,
    `no further trigger or Backspace key-down may run after the change, saw ${pressesOf(after).length}`,
  );
  // Cleanup tolerance only: a key-up for the already-pressed key may complete.
  for (const up of keyUpsOf(after)) {
    assert.ok(
      pressedBefore.has(String(up.params?.key ?? "")),
      `cleanup key-up "${up.params?.key}" has no matching key-down issued before the change`,
    );
  }
  assert.equal(insertsOf(after).length, 0, "the expanded text must not be inserted after the change");
  assert.equal(helperWritesOf(after).length, 0, "no DOM setter may run after the change");
});

test("POSITIVE: unchanged 'the' rollover typing sends every scheduled key through CDP", async () => {
  const w = await prepared();
  // Fixture honesty: the schedule for this exact input must contain a deferred key-up,
  // otherwise the rollover path would not be exercised at all. `rng` is pinned so the
  // precondition cannot flip between runs; the rollover structure is digram-driven
  // ("th", "he") and therefore independent of timing randomness.
  const schedule = buildTypingSchedule("the", {
    wpm: 68,
    profile: "realistic",
    typoRate: 0,
    rollover: true,
    correctTypos: true,
    rng: () => 0.5,
  });
  assert.ok(
    schedule.some((f) => f.rolloverNext === true),
    `FIXTURE: 'the' at wpm 68 must produce a rollover entry, schedule=${JSON.stringify(schedule)}`,
  );
  const mark = w.sent.length;
  const res = await w.call("type", { tabId: TAB, ref: w.ref, text: "the", human: true, wpm: 68, typoRate: 0, rollover: true });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  assertStaleNever(res);
  const after = w.sent.slice(mark);
  const downs = keyDownsOf(after);
  assert.equal(downs.length, 3, `one key-down per scheduled character, saw ${downs.length}`);
  assert.deepEqual(
    downs.map((c) => String(c.params?.key ?? "")),
    ["t", "h", "e"],
    "the three characters must be dispatched in order",
  );
  // Rollover defers an up, so a down can be interleaved before an up; the total count
  // must still match and the final state must not leave the last key pressed.
  assert.equal(keyUpsOf(after).length, 3, "all three key-ups must eventually be dispatched");
  // Non-vacuity of the rollover path: with "the" the scheduler defers at least one key-up,
  // so at least one down must appear BEFORE the up of a previous key. Plain non-rollover
  // typing is strictly down/up alternating, so this ordering cannot occur by accident.
  const ordered = after
    .filter((c) => c.method === "Input.dispatchKeyEvent")
    .map((c) => String(c.params?.type ?? ""));
  const firstUp = ordered.indexOf("keyUp");
  const downsBeforeFirstUp = ordered.slice(0, firstUp).filter((t) => t === "keyDown").length;
  assert.ok(
    firstUp > 0 && downsBeforeFirstUp >= 2,
    `FIXTURE: rollover must interleave two downs before the first up, saw ${JSON.stringify(ordered)}`,
  );
  assert.equal(insertsOf(after).length, 0, "the human path types keys, it must not also insertText");
});

test("STALE: human rollover change on the first key-down forbids new key-downs", async () => {
  const w = await prepared();
  arm(w, "firstdown", loaderMutation());
  const mark = w.sent.length;
  const res = await w.call("type", {
    tabId: TAB,
    ref: w.ref,
    text: "the",
    human: true,
    wpm: 68,
    typoRate: 0,
    rollover: true,
  });
  assert.equal(w.state.fired, true, "FIXTURE: the human first-key seam was never reached");
  assert.equal(w.state.firstDowns, 1, "FIXTURE: the seam must fire on the first scheduled key-down");
  assertStale(res);
  const before = w.sent.slice(mark, w.state.afterIndex);
  const downsBefore = pressesOf(before);
  assert.equal(downsBefore.length, 1, `exactly the first key-down may precede the change, saw ${downsBefore.length}`);
  const pressedBefore = new Set(downsBefore.map((c) => String(c.params?.key ?? "")));
  const after = w.sent.slice(w.state.afterIndex);
  const downsAfter = pressesOf(after);
  assert.equal(downsAfter.length, 0, `no new key-down may run after the change, saw ${downsAfter.length}`);
  // The already-issued key-up may or may not be sent; either way it must be a match.
  for (const up of keyUpsOf(after)) {
    assert.ok(
      pressedBefore.has(String(up.params?.key ?? "")),
      `cleanup key-up "${up.params?.key}" has no matching key-down issued before the change`,
    );
  }
  assert.equal(insertsOf(after).length, 0, "no insertText may run after the change");
  assert.equal(helperWritesOf(after).length, 0, "no DOM setter may run after the change");
});

// ==================== addendum 2: submit suffix after the text helper
//
// Source order at candidate actions 5f7d6ed8 (lib/tools-actions.js): the submit suffix in
// the paste block (offset 13065) and in the contenteditable block (offset 13822) is
//   if(D(m.submit,false)){ B=(await w(id,{activate:...})).activated; await sendEnter(id,n); }
// The captured-proof guard runs BEFORE forms.pasteText / forms.setEditableText (and is
// forwarded into the helper as beforeCall), so the awaited activation check is unfenced.
// Only the plain branch's submit (offset 18030) re-checks identity before its Enter.
// These probes target exactly that unguarded suffix.

const PASTE_TEXT = "pasted";
const CE_MARKUP = { ...INSPECT_VALUE, tag: "div", type: null, contentEditable: true, editable: false, hasValue: false };

const enterPresses = (list) => pressesOf(list).filter((c) => String(c.params?.key ?? "") === "Enter");

test("POSITIVE: unchanged paste + submit performs the helper write and exactly one Enter", async () => {
  const w = await prepared();
  const mark = w.sent.length;
  const res = await w.call("type", { tabId: TAB, ref: w.ref, text: PASTE_TEXT, paste: true, submit: true, confirm: true });
  assertStaleNever(res);
  const after = w.sent.slice(mark);
  // The real helper ran: its ClipboardEvent preparation plus one commit of the text.
  assert.equal(
    after.filter((c) => c.method === "Runtime.callFunctionOn" && String(c.params?.functionDeclaration ?? "").includes(MARK_PASTE_PREPARED)).length,
    1,
    "the paste helper must actually run once",
  );
  assert.equal(insertsOf(after).length, 1, "the pasted text must be committed once through insertText");
  assert.equal(String(w.state.domText), PASTE_TEXT, "the committed text must be the requested text");
  assert.equal(enterPresses(after).length, 1, "submit must dispatch exactly one Enter press");
  assert.equal(
    keyUpsOf(after).filter((c) => String(c.params?.key ?? "") === "Enter").length,
    1,
    "the Enter press must be paired with its key-up",
  );
  // Enter comes after the text write, never before it.
  const insertAt = after.findIndex((c) => c.method === "Input.insertText");
  const enterAt = after.findIndex((c) => c.method === "Input.dispatchKeyEvent" && String(c.params?.key ?? "") === "Enter");
  assert.ok(insertAt >= 0 && enterAt > insertAt, "the helper write must precede the submit Enter");
});

test("STALE: paste + submit change during the awaited activation forbids the Enter", async () => {
  const w = await prepared();
  arm(w, "submit", loaderMutation());
  const mark = w.sent.length;
  const res = await w.call("type", { tabId: TAB, ref: w.ref, text: PASTE_TEXT, paste: true, submit: true, confirm: true });
  assert.equal(w.state.fired, true, "FIXTURE: the submit-suffix seam was never reached");
  assert.equal(w.state.pastePrepared, true, "FIXTURE: the paste helper must have completed before the seam");
  assertStale(res);
  const before = w.sent.slice(mark, w.state.afterIndex);
  // The helper's earlier legitimate text write stays on the ledger (it already happened).
  assert.equal(insertsOf(before).length, 1, "the pre-change helper write must remain recorded");
  assert.equal(String(w.state.domText), PASTE_TEXT, "the pre-change text write really carried the requested text");
  const after = w.sent.slice(w.state.afterIndex);
  assert.equal(enterPresses(after).length, 0, `no Enter may be pressed after the change, saw ${enterPresses(after).length}`);
  assert.equal(pressesOf(after).length, 0, "no new key-down of any kind may follow the change");
  assert.equal(insertsOf(after).length, 0, "no further insertText may follow the change");
  assert.equal(helperWritesOf(after).length, 0, "no setter write may follow the change");
  assert.match(String(res.error?.message ?? ""), /E_STALE_REF/);
});

test("PARTIAL: submit focus loss after typing reports unknown instead of not_sent", async () => {
  const w = await prepared();
  arm(w, "submitfocusloss", () => {
    const win = w.mock.state.windows.find((item) => item.id === 10);
    win.focused = false;
  });
  const mark = w.sent.length;
  const res = await w.call("type", { tabId: TAB, ref: w.ref, text: "hello", submit: true, confirm: true });
  assert.equal(w.state.fired, true, "the fixture must switch focus after text insertion");
  assert.equal(res.error?.data?.code, "E_TAB_BACKGROUND");
  assert.equal(res.error?.data?.details?.effectState, "unknown");
  assert.match(res.error.message, /may already have taken effect/i);
  const after = w.sent.slice(mark);
  assert.equal(String(w.state.domText), "hello", "the original text effect remains visible");
  assert.equal(enterPresses(after).length, 0, "the refused Enter is not dispatched");
  assert.equal(insertsOf(after).length, 1, "the action must not duplicate its text");
});

test("POSITIVE: unchanged contenteditable + submit writes text then exactly one Enter", async () => {
  const w = await prepared();
  w.state.inspectOverride = CE_MARKUP;
  const mark = w.sent.length;
  const res = await w.call("type", { tabId: TAB, ref: w.ref, text: "hello", submit: true, confirm: true });
  assertStaleNever(res);
  assert.equal(w.state.editApplied, true, "FIXTURE: the contenteditable helper must have run");
  const after = w.sent.slice(mark);
  assert.equal(insertsOf(after).length, 1, "the editable text must be committed once");
  assert.equal(String(w.state.domText), "hello", "the committed text must be the requested text");
  assert.equal(enterPresses(after).length, 1, "submit must dispatch exactly one Enter press");
  const insertAt = after.findIndex((c) => c.method === "Input.insertText");
  const enterAt = after.findIndex((c) => c.method === "Input.dispatchKeyEvent" && String(c.params?.key ?? "") === "Enter");
  assert.ok(insertAt >= 0 && enterAt > insertAt, "the helper write must precede the submit Enter");
});

test("STALE: contenteditable + submit change during the awaited activation forbids the Enter", async () => {
  const w = await prepared();
  w.state.inspectOverride = CE_MARKUP;
  arm(w, "submit", loaderMutation());
  const mark = w.sent.length;
  const res = await w.call("type", { tabId: TAB, ref: w.ref, text: "hello", submit: true, confirm: true });
  assert.equal(w.state.fired, true, "FIXTURE: the submit-suffix seam was never reached");
  assert.equal(w.state.editApplied, true, "FIXTURE: the contenteditable helper must have completed before the seam");
  assertStale(res);
  const before = w.sent.slice(mark, w.state.afterIndex);
  assert.equal(insertsOf(before).length, 1, "the pre-change editable write must remain recorded");
  assert.equal(String(w.state.domText), "hello", "the pre-change write really carried the requested text");
  const after = w.sent.slice(w.state.afterIndex);
  assert.equal(enterPresses(after).length, 0, `no Enter may be pressed after the change, saw ${enterPresses(after).length}`);
  assert.equal(pressesOf(after).length, 0, "no new key-down of any kind may follow the change");
  assert.equal(insertsOf(after).length, 0, "no further insertText may follow the change");
  assert.equal(helperWritesOf(after).length, 0, "no setter write may follow the change");
  assert.match(String(res.error?.message ?? ""), /E_STALE_REF/);
});

// ============ addendum 3: helper-internal inspect -> focus gap (paste)
//
// Source order at candidate actions 5399f760 (lib/tools-actions.js j):
//   _mk(...); await focusElement(...); await pageSleep(80); _mk(...)   <- outer, legitimate
//   if(Z){ _mk(...); const res = await forms.pasteText(...) }
// and inside lib/forms.js pasteText:
//   await inspectField(...) -> await n.send("DOM.focus") -> await runOnElement(prepared, beforeCall)
// The forwarded beforeCall only runs inside runOnElement, i.e. AFTER the helper's own
// awaited inspect AND after its DOM.focus. Nothing re-validates in that window, so a
// mutation during the helper's SECOND inspectField can still produce a NEW focus.
//
// The outer focus above is legitimate and must stay recorded; the contract's "before
// focus" clause is about focus dispatched AFTER the detected change, not about that one.

test("STALE: mutation during the paste helper's own inspect blocks its later focus and write", async () => {
  const w = await prepared();
  arm(w, "helperinspect", loaderMutation());
  const mark = w.sent.length;
  const res = await w.call("type", { tabId: TAB, ref: w.ref, text: PASTE_TEXT, paste: true });
  assert.equal(w.state.fired, true, "FIXTURE: the helper-internal inspect seam was never reached");
  assert.equal(
    w.state.inspectSeen,
    2,
    `FIXTURE: the seam must be the helper's SECOND inspectField, saw ${w.state.inspectSeen}`,
  );
  assertStale(res);
  const before = w.sent.slice(mark, w.state.afterIndex);
  // `before` includes the seam call itself, so the slice must hold exactly two real
  // inspectField dispatches: the registered tool's own (#1) and the helper's own (#2,
  // the one that fired the seam). That proves the mutation landed in the helper's
  // inspect -> focus window rather than in the tool's earlier inspect.
  assert.equal(
    inspectCallsOf(before).length,
    2,
    "both the tool's inspect and the helper's own inspect must precede the change",
  );
  // The outer, legitimate focus stays recorded: it happened before the detected change.
  assert.equal(focusesOf(before).length, 1, "the outer legitimate focus must remain on the ledger");
  assert.equal(w.cdp.docIdentity(TAB).loaderId, "L-2", "loader mutation must be visible");
  const after = w.sent.slice(w.state.afterIndex);
  assert.equal(focusesOf(after).length, 0, `no NEW DOM.focus may follow the change, saw ${focusesOf(after).length}`);
  assert.equal(insertsOf(after).length, 0, "no insertText may follow the change");
  assert.equal(pressesOf(after).length, 0, "no key-down of any kind may follow the change");
  assert.equal(helperWritesOf(after).length, 0, "no setter write may follow the change");
});
