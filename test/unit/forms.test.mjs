// test/unit/forms.test.mjs — advanced forms: contenteditable, date/time,
// multi-file, drag/drop, paste.
//
// FakeCdp tra loi theo `functionDeclaration` ma production code gui xuong. Nho
// vay test khang dinh duoc DUNG con duong da dung (native setter, DragEvent,
// DataTransfer, FileList verification) chu khong chi nhin vao ket qua cuoi.

import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";
import * as dom from "../../lib/dom.js";
import * as forms from "../../lib/forms.js";

const BASE_FIELD = {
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

/**
 * FakeCdp voi "page model" toi thieu. Moi option co the la gia tri hoac ham
 * nhan objectId (de phan biet nhieu field trong cung mot lan goi).
 */
function pageCdp(opts = {}) {
  const {
    field = {},
    temporal = { applied: "2026-10-25", badInput: false },
    editable = { applied: "hello", selected: true },
    paste = { ok: true, prevented: false, clipboard: true },
    pasteValue = "hello",
    files = null,
    drag = { accepted: true },
    onCall = null,
  } = opts;

  const pick = (value, objectId) => (typeof value === "function" ? value(objectId) : value);
  const nodeIds = new Map();
  const keyById = new Map();
  const nodeIdFor = (key) => {
    if (!nodeIds.has(key)) nodeIds.set(key, 5000 + nodeIds.size);
    return nodeIds.get(key);
  };
  let lastFiles = [];

  const cdp = new FakeCdp((tabId, method, params) => {
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      if (expr.includes("document.querySelector(")) {
        const sel = /document\.querySelector\((.*)\)$/.exec(expr)?.[1] ?? "?";
        return { result: { objectId: `obj:sel:${sel}`, subtype: "node" } };
      }
      return { result: { value: true } };
    }
    if (method === "DOM.describeNode") {
      const key = String(params.objectId);
      const id = nodeIdFor(key);
      keyById.set(id, key);
      return { node: { backendNodeId: id, nodeName: "DIV" } };
    }
    if (method === "DOM.resolveNode") {
      return {
        object: { objectId: `obj:node:${params.backendNodeId}|${keyById.get(Number(params.backendNodeId)) ?? ""}` },
      };
    }
    if (method === "DOM.setFileInputFiles") {
      lastFiles = Array.isArray(params.files) ? params.files.slice() : [];
      return {};
    }
    if (method !== "Runtime.callFunctionOn") return {};

    const decl = String(params.functionDeclaration ?? "");
    const objectId = String(params.objectId ?? "");
    if (onCall) {
      const out = onCall({ decl, params, objectId });
      if (out !== undefined) return out;
    }
    if (decl.includes("const type = tag === 'input'")) {
      const spec = pick(field, objectId);
      return { result: { value: { ...BASE_FIELD, ...(typeof spec === "function" ? spec(objectId) : spec) } } };
    }
    if (decl.includes("const fl = el.files")) {
      const list = files === null ? lastFiles : pick(files, objectId);
      return {
        result: {
          value: {
            ok: true,
            count: list.length,
            names: list.map((f) => String(f).split(/[\\/]/).pop()),
            sizes: list.map(() => 12),
            multiple: true,
          },
        },
      };
    }
    if (decl.includes("ClipboardEvent")) {
      const spec = pick(paste, objectId);
      return {
        result: {
          value: {
            ok: spec.ok !== false,
            prevented: Boolean(spec.prevented),
            clipboard: spec.clipboard !== false,
            reason: spec.reason ?? "khong dispatch duoc",
          },
        },
      };
    }
    if (decl.includes("selectNodeContents") && decl.includes("addRange")) {
      const spec = pick(editable, objectId);
      return { result: { value: { ok: true, selected: spec.selected !== false, tag: "DIV" } } };
    }
    if (decl.includes("el.blur()")) {
      const spec = pick(editable, objectId);
      return { result: { value: { ok: true, applied: spec.applied, change: true, blur: true } } };
    }
    if (decl.includes("const txt = el.value")) {
      return { result: { value: { ok: true, value: pick(pasteValue, objectId), tag: "INPUT" } } };
    }
    if (decl.includes("badInput")) {
      const spec = pick(temporal, objectId);
      return {
        result: {
          value: {
            ok: true,
            applied: spec.applied,
            type: spec.type ?? "date",
            badInput: Boolean(spec.badInput),
            valid: true,
          },
        },
      };
    }
    if (decl.includes("new DragEvent")) {
      const spec = pick(drag, objectId);
      const accepted = spec.accepted !== false;
      return {
        result: {
          value: {
            ok: true,
            accepted,
            events: {
              dragstart: false,
              dragenter: false,
              dragover: accepted,
              drop: accepted,
              dragend: false,
            },
            draggable: spec.draggable !== false,
            targetDraggable: false,
            dataTypes: ["text/plain"],
          },
        },
      };
    }
    if (decl.includes("el.checked !== ")) {
      const want = /el\.checked !== (true|false)/.exec(decl)?.[1] === "true";
      return { result: { value: { ok: true, checked: want } } };
    }
    if (decl.includes("el.options")) {
      return { result: { value: { ok: true, value: "b", label: "B" } } };
    }
    if (decl.includes("const next =")) {
      const next = JSON.parse(/const next = ("(?:[^"\\]|\\.)*")/.exec(decl)?.[1] ?? '""');
      return { result: { value: { ok: true, value: next, tag: "INPUT" } } };
    }
    return { result: { value: {} } };
  });
  cdp.lastFiles = () => lastFiles;
  return cdp;
}

function setup(opts = {}) {
  createChromeMock({
    tabs: [{ id: 1, title: "Form", url: "https://form.test/", active: true, windowId: 10 }],
  });
  const cdp = pageCdp(opts);
  registerTools({}, cdp, { store: new SnapshotStore(), getConfig: () => ({ allowRawCdp: true }) });
  return cdp;
}

const call = (name, args) => TOOLS.get(name)(args);

// -------------------------------------------------------------- pure helpers
test("temporal format gate rejects non-ISO strings with an example", () => {
  assert.equal(forms.checkTemporalFormat("date", "2026-10-25"), null);
  assert.equal(forms.checkTemporalFormat("date", "25/10/2026").format, "YYYY-MM-DD, vd 2026-10-25");
  assert.equal(forms.checkTemporalFormat("week", "2026-10").format, "YYYY-Www (ISO week), vd 2026-W43");
  assert.equal(forms.checkTemporalFormat("time", "09:30:15.500"), null);
  assert.equal(forms.checkTemporalFormat("datetime-local", "2026-10-25T09:30"), null);
  assert.equal(forms.checkTemporalFormat("text", "anything"), null);
});

test("text comparison ignores nbsp/trailing newlines but not content changes", () => {
  assert.equal(forms.normalizeText("a\u00a0b\n\n"), "a b");
  assert.notEqual(forms.normalizeText("a"), forms.normalizeText("b"));
  assert.equal(forms.asBoolean("TRUE"), true);
  assert.equal(forms.asBoolean("off"), false);
  assert.equal(forms.asBoolean("maybe"), null);
});

// ------------------------------------------------------------------- temporal
test("date input is set through the native setter and verified", async () => {
  const cdp = pageCdp({ field: { type: "date" } });
  const res = await forms.setFieldValue(cdp, 1, 100, "2026-10-25", { field: "start date" });
  assert.equal(res.path, "temporal");
  assert.equal(res.applied, "2026-10-25");
  assert.equal(res.normalized, false);
  const decl = cdp.callsOf("Runtime.callFunctionOn").at(-1).params.functionDeclaration;
  assert.match(decl, /HTMLInputElement\.prototype/);
  assert.match(decl, /new InputEvent\('input'/);
  assert.match(decl, /new Event\('change'/);
});

test("date input rejected by the browser fails with E_BAD_ARGS + field", async () => {
  const cdp = pageCdp({ field: { type: "date" }, temporal: { applied: "" } });
  await assert.rejects(
    () => forms.setFieldValue(cdp, 1, 100, "2026-02-30", { field: "start date" }),
    (e) =>
      e.code === "E_BAD_ARGS" &&
      e.details.field === "start date" &&
      e.details.expected === "2026-02-30" &&
      e.details.format === "YYYY-MM-DD, vd 2026-10-25",
  );
});

test("date format is validated before touching the page", async () => {
  const cdp = pageCdp({ field: { type: "date" } });
  await assert.rejects(
    () => forms.setFieldValue(cdp, 1, 100, "25/10/2026", { field: "start date" }),
    (e) => e.code === "E_BAD_ARGS" && e.details.field === "start date",
  );
  assert.equal(cdp.callsOf("Runtime.callFunctionOn").filter((c) => /HTMLInputElement\.prototype/.test(c.params.functionDeclaration)).length, 0);
});

test("browser-normalised time value is reported, not hidden", async () => {
  const cdp = pageCdp({ field: { type: "time" }, temporal: { applied: "09:30" } });
  const res = await forms.setFieldValue(cdp, 1, 100, "09:30", { field: "at" });
  assert.equal(res.path, "temporal");
  assert.equal(res.normalized, false);

  const cdp2 = pageCdp({ field: { type: "time" }, temporal: { applied: "09:30" } });
  const r2 = await forms.setFieldValue(cdp2, 1, 100, "9:30", { field: "at" }).catch((e) => e);
  assert.equal(r2.code, "E_BAD_ARGS", "non padded time is rejected by the format gate");
});

// ------------------------------------------------------------ contenteditable
test("set_value '' clears contenteditable with a real Backspace", async () => {
  const cdp = pageCdp({ field: { tag: "div", contentEditable: true }, editable: { applied: "" } });
  const res = await forms.setFieldValue(cdp, 1, 100, "", { field: "note editor" });
  assert.equal(res.path, "contenteditable");
  const keys = cdp
    .callsOf("Input.dispatchKeyEvent")
    .filter((c) => ["keyDown", "rawKeyDown"].includes(c.params.type));
  assert.equal(keys.length, 1);
  assert.equal(keys[0].params.key, "Backspace");
  assert.equal(keys[0].params.windowsVirtualKeyCode, 8);
  assert.equal(cdp.callsOf("Input.insertText").length, 0, "empty insertText would not replace the selection");
});

test("contenteditable: focus, select all, real insert, change/blur, assert text", async () => {
  const cdp = pageCdp({ field: { tag: "div", contentEditable: true }, editable: { applied: "Xin chao" } });
  const res = await forms.setFieldValue(cdp, 1, 100, "Xin chao", { field: "note editor" });
  assert.equal(res.path, "contenteditable");
  assert.equal(res.applied, "Xin chao");
  assert.deepEqual(res.events, { beforeinput: "native", input: "native", change: true, blur: true });

  const focusCalls = cdp.callsOf("DOM.focus");
  assert.equal(focusCalls.length, 1, "must focus the element before inserting");
  assert.equal(focusCalls[0].params.backendNodeId, 100);
  const insert = cdp.callsOf("Input.insertText");
  assert.equal(insert.length, 1);
  assert.equal(insert[0].params.text, "Xin chao");

  const decls = cdp.callsOf("Runtime.callFunctionOn").map((c) => c.params.functionDeclaration);
  assert.ok(decls.some((d) => /selectNodeContents/.test(d) && /removeAllRanges/.test(d)), "select-all before insert");
  assert.ok(decls.some((d) => /new Event\('change'/.test(d) && /el\.blur\(\)/.test(d)), "change + blur after insert");
});

test("contenteditable mismatch is a failure, not a silent success", async () => {  const cdp = pageCdp({ field: { tag: "div", contentEditable: true }, editable: { applied: "khac" } });
  await assert.rejects(
    () => forms.setFieldValue(cdp, 1, 100, "mong doi", { field: "note editor" }),
    (e) =>
      e.code === "E_NOT_INTERACTIVE" &&
      e.details.field === "note editor" &&
      e.details.expected === "mong doi" &&
      e.details.applied === "khac",
  );
});

test("type writes contenteditable through the same verified path", async () => {
  const cdp = setup({ field: { tag: "div", contentEditable: true }, editable: { applied: "hello" } });
  const res = await call("type", { tabId: 1, selector: "#editor", text: "hello" });
  assert.equal(res.data.via, "contenteditable");
  assert.equal(res.data.applied, "hello");
  assert.equal(res.data.submitted, false);
  assert.equal(cdp.callsOf("Input.insertText").length, 1);
});

test("type refuses a disabled field instead of pretending to type", async () => {
  setup({ field: { disabled: true } });
  await assert.rejects(
    () => call("type", { tabId: 1, selector: "#name", text: "x" }),
    (e) => e.code === "E_NOT_INTERACTIVE" && /disabled/.test(e.message),
  );
});

// ------------------------------------------------------------------- multi-file
test("multi-file upload verifies the FileList count", async () => {
  const cdp = setup({ field: { type: "file", multiple: true } });
  const res = await call("upload_file", {
    tabId: 1,
    selector: "#docs",
    files: ["C:/tmp/a.pdf", "C:/tmp/b.png"],
  });
  const sent = cdp.callsOf("DOM.setFileInputFiles")[0];
  assert.deepEqual(sent.params.files, ["C:/tmp/a.pdf", "C:/tmp/b.png"]);
  assert.equal(res.data.count, 2);
  assert.deepEqual(res.data.names, ["a.pdf", "b.png"]);
  assert.equal(res.data.multiple, true);
});

test("upload rejects >1 file for a single-file input before calling CDP", async () => {
  const cdp = setup({ field: { type: "file", multiple: false } });
  await assert.rejects(
    () => call("upload_file", { tabId: 1, selector: "#avatar", files: ["C:/a.png", "C:/b.png"] }),
    (e) => e.code === "E_BAD_ARGS" && e.details.count === 2 && /multiple/.test(e.message),
  );
  assert.equal(cdp.callsOf("DOM.setFileInputFiles").length, 0);
});

test("upload fails when the browser keeps fewer files than requested", async () => {
  const cdp = setup({ field: { type: "file", multiple: true }, files: ["only-one.txt"] });
  await assert.rejects(
    () => call("upload_file", { tabId: 1, selector: "#docs", files: ["C:/a.txt", "C:/b.txt"] }),
    (e) => e.code === "E_INTERNAL" && e.details.expected === 2 && e.details.applied === 1 && Boolean(e.details.field),
  );
  assert.equal(cdp.callsOf("DOM.setFileInputFiles").length, 1);
});

test("upload refuses a non-file target with E_NOT_INTERACTIVE + field", async () => {
  setup();
  await assert.rejects(
    () => call("upload_file", { tabId: 1, selector: "#name", files: ["C:/a.txt"] }),
    (e) => e.code === "E_NOT_INTERACTIVE" && Boolean(e.details.field) && e.details.tag === "input",
  );
});

// ---------------------------------------------------------------------- paste
test("paste dispatches ClipboardEvent with text/plain then inserts via real input", async () => {
  const cdp = setup({ paste: { prevented: false }, pasteValue: "pasted text" });
  const res = await call("type", { tabId: 1, selector: "#name", text: "pasted text", paste: true });
  assert.equal(res.data.via, "paste");
  assert.equal(res.data.preventedByPage, false);
  const decls = cdp.callsOf("Runtime.callFunctionOn").map((c) => c.params.functionDeclaration);
  assert.ok(decls.some((d) => /ClipboardEvent\('paste'/.test(d) && /setData\('text\/plain'/.test(d)));
  assert.equal(cdp.callsOf("Input.insertText").length, 1);
});

test("paste respects a page preventDefault and never double-inserts", async () => {
  const cdp = setup({ paste: { prevented: true }, pasteValue: "page handled" });
  const res = await call("type", { tabId: 1, selector: "#name", text: "page handled", paste: true });
  assert.equal(res.data.preventedByPage, true);
  assert.equal(cdp.callsOf("Input.insertText").length, 0, "page handled paste; extension must not insert twice");
});

test("paste fails when the text never lands in the field", async () => {
  setup({ paste: { prevented: false }, pasteValue: "" });
  await assert.rejects(
    () => call("type", { tabId: 1, selector: "#name", text: "lost", paste: true }),
    (e) => e.code === "E_NOT_INTERACTIVE" && e.details.expected === "lost" && Boolean(e.details.field),
  );
});

test("paste on a non-editable element fails explicitly", async () => {
  setup({ field: { tag: "div", contentEditable: false, editable: false } });
  await assert.rejects(
    () => call("type", { tabId: 1, selector: "#label", text: "x", paste: true }),
    (e) => e.code === "E_NOT_INTERACTIVE" && /khong phai o nhap/.test(e.message),
  );
});

// ----------------------------------------------------------------- drag/drop
test("drag/drop resolves the target node and dispatches DragEvent + DataTransfer", async () => {
  const cdp = pageCdp({ drag: { accepted: true } });
  const res = await dom.dragDropBetween(cdp, 1, 100, 200, { text: "card-1" });
  assert.equal(res.accepted, true);
  assert.equal(res.source, "e100");
  assert.equal(res.target, "e200");
  const callFn = cdp.callsOf("Runtime.callFunctionOn")[0];
  assert.match(callFn.params.arguments[0].objectId, /^obj:node:200/, "target node passed as argument, no coordinates");
  assert.match(callFn.params.functionDeclaration, /new DragEvent\(type/);
  assert.match(callFn.params.functionDeclaration, /'dragover'/);
  assert.match(callFn.params.functionDeclaration, /'drop'/);
  assert.match(callFn.params.functionDeclaration, /new DataTransfer\(\)/);
  assert.equal(cdp.callsOf("Runtime.releaseObject").length, 2, "source + target objects released");
});

test("drag/drop reports accepted:false when the target ignores dragover", async () => {
  const cdp = pageCdp({ drag: { accepted: false } });
  const res = await dom.dragDropBetween(cdp, 1, 100, 200);
  assert.equal(res.accepted, false);
  assert.equal(res.events.dragover, false);
  assert.equal(res.events.drop, false);
});

test("drag/drop refuses the same node and cross-document targets", async () => {
  const cdp = pageCdp();
  await assert.rejects(() => dom.dragDropBetween(cdp, 1, 100, 100), (e) => e.code === "E_BAD_ARGS");

  const failing = new FakeCdp((_t, method) => {
    if (method === "DOM.resolveNode") throw new Error("No node with given id");
    return {};
  });
  await assert.rejects(
    () => dom.dragDropBetween(failing, 1, 100, 200),
    (e) => e.code === "E_UNSUPPORTED" && e.details.stage === "resolve",
  );
  assert.equal(failing.callsOf("Runtime.callFunctionOn").length, 0, "khong cham vao page khi khong resolve duoc dich");
});

test("click with dragTo is a bounded drag, not a mouse click", async () => {
  const cdp = setup({ drag: { accepted: true } });
  const res = await call("click", { tabId: 1, selector: "#card", dragTo: "#column" });
  assert.equal(res.data.via, "drag");
  assert.equal(res.data.accepted, true);
  assert.match(res.data.source, /#card/);
  assert.match(res.data.target, /#column/);
  assert.equal(cdp.callsOf("Input.dispatchMouseEvent").length, 0, "no coordinate guessing");
});

test("click drag refuses coordinates and reports unsupported drop targets", async () => {
  setup();
  await assert.rejects(
    () => call("click", { tabId: 1, selector: "#card", dragTo: "#column", x: 10, y: 20 }),
    (e) => e.code === "E_BAD_ARGS" && /toa do/.test(e.message),
  );

  setup({ drag: { accepted: false } });
  await assert.rejects(
    () => call("click", { tabId: 1, selector: "#card", dragTo: "#column" }),
    (e) => e.code === "E_UNSUPPORTED" && e.details.stage === "dragover",
  );
});

// ------------------------------------------------------------------- fill_form
test("fill_form handles contenteditable + date rejection without silent success", async () => {
  const cdp = setup({
    field: (objectId) =>
      /#editor/.test(objectId) ? { tag: "div", contentEditable: true } : /#date/.test(objectId) ? { type: "date" } : {},
    editable: { applied: "note body" },
    temporal: { applied: "" },
  });
  const res = await call("fill_form", {
    tabId: 1,
    fields: [
      { selector: "#editor", value: "note body" },
      { selector: "#date", value: "2026-02-30" },
      { selector: "#name", value: "Nguyen" },
    ],
  });
  assert.equal(res.data.total, 3);
  assert.equal(res.data.okCount, 2);
  assert.equal(res.data.failed, 1);
  assert.equal(res.data.allOk, false);
  assert.match(res.text, /LOI/);
  assert.match(res.text, /E_BAD_ARGS/);
  assert.equal(res.data.results[0].path, "contenteditable");
  assert.equal(res.data.results[1].ok, false);
  assert.equal(res.data.results[1].code, "E_BAD_ARGS");
  assert.equal(cdp.callsOf("Input.insertText").length, 1);
});

test("fill_form refuses 'files' on a field that is not a file input", async () => {
  setup();
  const res = await call("fill_form", {
    tabId: 1,
    fields: [{ selector: "#name", value: "x", files: ["C:/tmp/a.txt"] }],
  });
  assert.equal(res.data.okCount, 0);
  assert.equal(res.data.results[0].code, "E_BAD_ARGS");
  assert.match(res.data.results[0].error, /files/);
});

test("paste on a date input is refused with a hint to use set_value", async () => {
  setup({ field: { type: "date" } });
  await assert.rejects(
    () => call("type", { tabId: 1, selector: "#date", text: "2026-10-25", paste: true }),
    (e) => e.code === "E_NOT_INTERACTIVE" && /paste/.test(e.message),
  );
});

test("fill_form refuses a mismatched explicit kind", async () => {  setup({ field: { type: "date" } });
  const res = await call("fill_form", {
    tabId: 1,
    fields: [{ selector: "#date", value: "2026-10-25", kind: "text" }],
  });
  assert.equal(res.data.okCount, 0);
  assert.equal(res.data.results[0].code, "E_BAD_ARGS");
  assert.match(res.data.results[0].error, /kind='text'/);
});

test("set_value supports contenteditable and date but routes select/file to the right tool", async () => {
  setup({ field: { tag: "div", contentEditable: true }, editable: { applied: "abc" } });
  const res = await call("set_value", { tabId: 1, selector: "#editor", value: "abc" });
  assert.equal(res.data.path, "contenteditable");
  assert.equal(res.data.applied, "abc");

  setup({ field: { type: "date" } });
  const date = await call("set_value", { tabId: 1, selector: "#date", value: "2026-10-25" });
  assert.equal(date.data.path, "temporal");

  setup({ field: { type: "file" } });
  await assert.rejects(
    () => call("set_value", { tabId: 1, selector: "#docs", value: "C:/a.pdf" }),
    (e) => e.code === "E_BAD_ARGS" && /upload_file|files/.test(e.message),
  );

  setup({ field: { type: "checkbox" } });
  const box = await call("set_value", { tabId: 1, selector: "#agree", value: "yes" });
  assert.equal(box.data.path, "checkbox");
  assert.equal(box.data.applied, true);
});
