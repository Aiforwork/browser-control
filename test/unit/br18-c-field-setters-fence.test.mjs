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
const NODE_TEXT = 7001;
const NODE_SELECT = 7002;
const NODE_DATE = 7003;
const NODE_FILE = 7004;
const URL_ = "https://br18c.test/";
const TREE = axTree([
  { role: "RootWebArea", name: "Doc" },
  { role: "main", parent: 0 },
  { role: "textbox", name: "TextField", parent: 1, backendNodeId: NODE_TEXT },
  { role: "combobox", name: "SelectField", parent: 1, backendNodeId: NODE_SELECT },
  { role: "textbox", name: "DateField", parent: 1, backendNodeId: NODE_DATE },
  { role: "button", name: "FileField", parent: 1, backendNodeId: NODE_FILE },
]);

const MARK_INSPECT = "draggable:Boolean(el.draggable)";
const MARK_TEXT_SETTER = "HTMLTextAreaElement.prototype:(el instanceof HTMLInputElement";
const MARK_SELECT_SETTER = "opts=Array.from(el.options||[]),opt=opts.find";
const MARK_TEMPORAL_SETTER = "badInput:Boolean(el.validity&&el.validity.badInput)";
const MARK_FILE_READBACK = "const fl = el.files";

const INSPECT_BY_OBJ = {
  [`obj:${NODE_TEXT}`]: {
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
  },
  [`obj:${NODE_SELECT}`]: {
    tag: "select",
    type: null,
    contentEditable: false,
    disabled: false,
    readOnly: false,
    multiple: false,
    checked: null,
    hasValue: true,
    value: "a",
    editable: false,
    options: [
      { value: "a", label: "A" },
      { value: "b", label: "B" },
    ],
    draggable: false,
  },
  [`obj:${NODE_DATE}`]: {
    tag: "input",
    type: "date",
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
  },
  [`obj:${NODE_FILE}`]: {
    tag: "input",
    type: "file",
    contentEditable: false,
    disabled: false,
    readOnly: false,
    multiple: false,
    checked: null,
    hasValue: false,
    value: "",
    editable: false,
    options: null,
    draggable: false,
  },
};

function world() {
  const state = {
    arm: null,
    fired: false,
    afterIndex: null,
    lastFiles: [],
    temporalOverride: null,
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
    state.afterIndex = sent.length;
    fn(cdp);
  };

  cdp.rawSend = async (tabId, method, params = {}, timeoutMs, sessionId = null) => {
    sent.push({ tabId, method, params, sessionId });
    const decl = String(params?.functionDeclaration ?? "");
    const obj = String(params?.objectId ?? "");

    if (method === "Accessibility.getFullAXTree") return TREE;
    if (method === "Page.getFrameTree") {
      const loader = cdp.frameDocs.get(TAB)?.get("ROOT")?.loaderId ?? "L-1";
      return { frameTree: { frame: { id: "ROOT", loaderId: loader, url: URL_ } } };
    }
    if (state.arm?.point === "inspect" && method === "Runtime.callFunctionOn" && decl.includes(MARK_INSPECT)) {
      fire();
    }
    if (method === "DOM.resolveNode") return { object: { objectId: `obj:${params.backendNodeId}` } };
    if (method === "DOM.setFileInputFiles") {
      state.lastFiles = Array.isArray(params.files) ? params.files.slice() : [];
      return {};
    }
    if (method === "Runtime.callFunctionOn") {
      if (decl.includes(MARK_INSPECT)) {
        return { result: { value: { ...INSPECT_BY_OBJ[obj] } } };
      }
      if (decl.includes(MARK_TEXT_SETTER)) {
        const m = /next=([^;]+);/.exec(decl);
        const next = m ? JSON.parse(m[1]) : "";
        return { result: { value: { ok: true, value: next, tag: "INPUT" } } };
      }
      if (decl.includes(MARK_SELECT_SETTER)) {
        const m = /const next = ([^,]+),opts/.exec(decl);
        const next = m ? JSON.parse(m[1]) : "";
        return { result: { value: { ok: true, value: next, label: next.toUpperCase() } } };
      }
      if (decl.includes(MARK_TEMPORAL_SETTER)) {
        const m = /const next = ([^,]+),setter/.exec(decl);
        const next = m ? JSON.parse(m[1]) : "";
        return {
          result: {
            value: {
              ok: true,
              applied: state.temporalOverride ? state.temporalOverride.applied : next,
              type: "date",
              badInput: Boolean(state.temporalOverride?.badInput),
              valid: true,
            },
          },
        };
      }
      if (decl.includes(MARK_FILE_READBACK)) {
        return {
          result: {
            value: {
              ok: true,
              count: state.lastFiles.length,
              names: state.lastFiles.map((f) => String(f).split(/[\\/]/).pop()),
              sizes: state.lastFiles.map(() => 12),
              multiple: false,
            },
          },
        };
      }
      return { result: { value: { ok: true } } };
    }
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };

  const rpc = new RpcServer();
  const store = new SnapshotStore();
  registerTools(rpc, cdp, { store, leases: new TabLeases(), getConfig: () => ({ allowRawCdp: true }) });
  registerDispatcher(rpc, {
    getIdentity: () => ({ instanceId: "br18c-fixture" }),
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
  const rText = /textbox "TextField" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
  const rSelect = /combobox "SelectField" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
  const rDate = /textbox "DateField" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
  const rFile = /button "FileField" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
  assert.ok(rText && rSelect && rDate && rFile, `missing refs in snapshot:\n${snap.result.text}`);
  assert.equal(w.cdp.docIdentity(TAB)?.known, true);
  return { ...w, rText, rSelect, rDate, rFile };
}

const setterCalls = (list, marker) =>
  list.filter((c) => c.method === "Runtime.callFunctionOn" && String(c.params?.functionDeclaration ?? "").includes(marker));
const fileSetCalls = (list) => list.filter((c) => c.method === "DOM.setFileInputFiles");

test("POSITIVE (text): set_value writes native text input once", async () => {
  const w = await prepared();
  const mark = w.sent.length;
  const res = await w.call("set_value", { tabId: TAB, ref: w.rText, value: "hello" });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  assert.equal(res.result.data.path, "native");
  assert.equal(res.result.data.applied, "hello");
  assert.equal(setterCalls(w.sent.slice(mark), MARK_TEXT_SETTER).length, 1);
});

test("POSITIVE (select): set_value writes select option once", async () => {
  const w = await prepared();
  const mark = w.sent.length;
  const res = await w.call("set_value", { tabId: TAB, ref: w.rSelect, value: "b" });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  assert.equal(res.result.data.path, "select");
  assert.equal(res.result.data.applied, "b");
  assert.equal(setterCalls(w.sent.slice(mark), MARK_SELECT_SETTER).length, 1);
});

test("POSITIVE (date): date tool writes normalized temporal value once", async () => {
  const w = await prepared();
  const mark = w.sent.length;
  const res = await w.call("date", { tabId: TAB, ref: w.rDate, value: "25/10/2026" });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  assert.equal(res.result.data.normalized, "2026-10-25");
  assert.equal(res.result.data.applied, "2026-10-25");
  assert.equal(setterCalls(w.sent.slice(mark), MARK_TEMPORAL_SETTER).length, 1);
});

test("POSITIVE (file): upload_file dispatches DOM.setFileInputFiles once", async () => {
  const w = await prepared();
  const mark = w.sent.length;
  const res = await w.call("upload_file", { tabId: TAB, ref: w.rFile, files: ["C:/tmp/doc.pdf"], confirm: true });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  assert.equal(res.result.data.path, "file");
  assert.equal(res.result.data.applied, 1);
  assert.equal(fileSetCalls(w.sent.slice(mark)).length, 1);
});

test("STALE (text): loader change after inspectField refuses set_value with E_STALE_REF and 0 setter calls", async () => {
  const w = await prepared();
  w.state.arm = {
    point: "inspect",
    fn: (cdp) => {
      cdp.frameDocs.get(TAB).get("ROOT").loaderId = "L-2";
    },
  };
  const res = await w.call("set_value", { tabId: TAB, ref: w.rText, value: "hello" });
  assert.equal(w.state.fired, true);
  assert.equal(res.result, undefined);
  assert.equal(res.error?.data?.code, "E_STALE_REF");
  assert.equal(setterCalls(w.sent.slice(w.state.afterIndex), MARK_TEXT_SETTER).length, 0);
});

test("STALE (select): loader change after inspectField refuses set_value select with E_STALE_REF and 0 setter calls", async () => {
  const w = await prepared();
  w.state.arm = {
    point: "inspect",
    fn: (cdp) => {
      cdp.frameDocs.get(TAB).get("ROOT").loaderId = "L-2";
    },
  };
  const res = await w.call("set_value", { tabId: TAB, ref: w.rSelect, value: "b" });
  assert.equal(w.state.fired, true);
  assert.equal(res.result, undefined);
  assert.equal(res.error?.data?.code, "E_STALE_REF");
  assert.equal(setterCalls(w.sent.slice(w.state.afterIndex), MARK_SELECT_SETTER).length, 0);
});

test("STALE (date): loader change after inspectField refuses date tool with E_STALE_REF and 0 setter calls", async () => {
  const w = await prepared();
  w.state.arm = {
    point: "inspect",
    fn: (cdp) => {
      cdp.frameDocs.get(TAB).get("ROOT").loaderId = "L-2";
    },
  };
  const res = await w.call("date", { tabId: TAB, ref: w.rDate, value: "2026-10-25" });
  assert.equal(w.state.fired, true);
  assert.equal(res.result, undefined);
  assert.equal(res.error?.data?.code, "E_STALE_REF");
  assert.equal(setterCalls(w.sent.slice(w.state.afterIndex), MARK_TEMPORAL_SETTER).length, 0);
});

test("STALE (file): loader change after inspectField refuses upload_file with E_STALE_REF and 0 DOM.setFileInputFiles", async () => {
  const w = await prepared();
  w.state.arm = {
    point: "inspect",
    fn: (cdp) => {
      cdp.frameDocs.get(TAB).get("ROOT").loaderId = "L-2";
    },
  };
  const res = await w.call("upload_file", { tabId: TAB, ref: w.rFile, files: ["C:/tmp/doc.pdf"], confirm: true });
  assert.equal(w.state.fired, true);
  assert.equal(res.result, undefined);
  assert.equal(res.error?.data?.code, "E_STALE_REF");
  const after = w.sent.slice(w.state.afterIndex);
  assert.equal(fileSetCalls(after).length, 0);
  assert.equal(setterCalls(after, MARK_FILE_READBACK).length, 0);
});

test("REGRESSION (date): invalid date format refuses with E_BAD_ARGS and 0 setter calls", async () => {
  const w = await prepared();
  const mark = w.sent.length;
  const res = await w.call("date", { tabId: TAB, ref: w.rDate, value: "not-a-date" });
  assert.equal(res.result, undefined);
  assert.equal(res.error?.data?.code, "E_BAD_ARGS");
  assert.equal(setterCalls(w.sent.slice(mark), MARK_TEMPORAL_SETTER).length, 0);
});

test("REGRESSION (date): browser-rejected impossible date refuses with E_BAD_ARGS", async () => {
  const w = await prepared();
  w.state.temporalOverride = { applied: "" };
  const res = await w.call("date", { tabId: TAB, ref: w.rDate, value: "2026-02-30" });
  assert.equal(res.result, undefined);
  assert.equal(res.error?.data?.code, "E_BAD_ARGS");
});
