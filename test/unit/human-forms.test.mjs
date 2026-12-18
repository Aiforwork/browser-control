// test/unit/human-forms.test.mjs — human-forms lane.
//
// FakeCdp answers per `functionDeclaration`, like forms.test.mjs, so the test
// proves which page path ran (native focus/blur, aria-checked, native date
// setter, real pointer drag, requestSubmit/reset) and not just the final shape.

import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";
import { normalizeTemporalInput, toIsoDate } from "../../lib/forms.js";

function createPage() {
  return {
    active: null,
    clicks: 0,
    submitted: 0,
    resets: 0,
    submitValid: true,
    invalidFields: [{ tag: "INPUT", type: "number", name: "age", id: "age", message: "Please fill out this field." }],
    nodes: {
      5001: { tag: "input", type: "email", name: "email", id: "email", value: "", valid: false, message: "Please fill out this field." },
      5002: { tag: "div", role: "switch", ariaChecked: "false" },
      5003: { tag: "input", type: "checkbox", name: "terms", id: "terms", checked: false },
      5010: { tag: "input", type: "radio", name: "plan", value: "basic", label: "Basic", checked: false },
      5011: { tag: "input", type: "radio", name: "plan", value: "pro", label: "Pro", checked: false },
      5012: { tag: "input", type: "radio", name: "plan", value: "ultra", label: "Ultra", checked: false },
      5020: { tag: "input", type: "date", name: "start", value: "" },
      5030: { tag: "input", type: "range", min: 0, max: 100, step: 5, value: 0, rect: { x: 100, y: 250, w: 200, h: 20 } },
      5040: { tag: "form", action: "/save", method: "post" },
    },
  };
}

const RANGE = 5030;

function pageHandler(page, tabId, method, params) {
  if (method === "DOM.resolveNode") return { object: { objectId: `obj:node:${params.backendNodeId}` } };
  if (method === "DOM.scrollIntoViewIfNeeded") return {};
  if (method === "Input.dispatchMouseEvent") {
    const range = page.nodes[RANGE];
    if (params.type !== "mouseReleased" && (params.type === "mousePressed" || params.buttons === 1)) {
      const fraction = Math.min(1, Math.max(0, (Number(params.x) - range.rect.x) / range.rect.w));
      const raw = range.min + (fraction * (range.max - range.min)) / range.step;
      range.value = Math.min(range.max, Math.max(range.min, Math.round(raw) * range.step));
    }
    return {};
  }
  if (method === "Runtime.evaluate") {
    if (String(params.expression ?? "") === "window.innerWidth+','+window.innerHeight") {
      return { result: { value: "1280,800" } };
    }
    return { result: { value: null } };
  }
  if (method !== "Runtime.callFunctionOn") return {};

  const decl = String(params.functionDeclaration ?? "");
  const id = Number(String(params.objectId ?? "").split(":").pop());
  const node = page.nodes[id] ?? {};
  const value = (v) => ({ result: { value: v } });

  if (decl.includes("const wasFocused=")) {
    const wasFocused = page.active === id;
    if (wasFocused) page.active = null;
    return value({ ok: true, wasFocused, focused: false, activeTag: null });
  }
  if (decl.includes("const active=doc.activeElement")) {
    if (node.disabled) return value({ error: "Phan tu dang disabled." });
    page.active = id;
    return value({ ok: true, focused: true, tag: node.tag, activeTag: "INPUT", activeId: node.id ?? null });
  }
  if (decl.includes("const flags=")) {
    page.active = null;
    return value({
      ok: true,
      valid: Boolean(node.valid),
      message: node.valid ? "" : String(node.message ?? ""),
      flags: { valueMissing: !node.valid },
      inForm: true,
      invalid: node.valid ? [] : page.invalidFields,
      willValidate: true,
    });
  }
  if (decl.includes("const readState=")) {
    const want = /const want=(true|false);/.exec(decl)?.[1] === "true";
    const isCheckbox = node.tag === "input";
    const before = isCheckbox ? Boolean(node.checked) : node.ariaChecked === "true";
    if (before !== want) {
      page.clicks += 1;
      if (isCheckbox) node.checked = want;
      else node.ariaChecked = String(want);
    }
    const applied = isCheckbox ? Boolean(node.checked) : node.ariaChecked === "true";
    return value({ ok: true, kind: isCheckbox ? "checkbox" : "switch", before, applied, tag: node.tag, type: node.type ?? null, role: node.role ?? null });
  }
  if (decl.includes('input[type="radio"]')) {
    const want = JSON.parse(/const want=("(?:[^"\\]|\\.)*");/.exec(decl)?.[1] ?? '""');
    const group = Object.entries(page.nodes).filter(([, n]) => n.type === "radio" && n.name === "plan");
    const found = group.find(([, n]) => n.value === want) ?? group.find(([, n]) => n.label === want);
    if (!found) return value({ error: `Khong co radio khop "${want}".` });
    const [targetId, target] = found;
    const before = Boolean(target.checked);
    if (!before) {
      page.clicks += 1;
      for (const [, n] of group) n.checked = false;
      target.checked = true;
    }
    return value({ ok: true, group: "plan", value: target.value, label: target.label, before, applied: Boolean(target.checked), checkedValue: page.nodes[targetId].checked ? target.value : null });
  }
  if (decl.includes("const type = tag === 'input'")) {
    return value({ tag: node.tag, type: node.type ?? null, contentEditable: false, disabled: false, readOnly: false, multiple: false, checked: null, hasValue: true, value: String(node.value ?? ""), editable: true, options: null, draggable: false });
  }
  if (decl.includes("const next =") && decl.includes("badInput")) {
    const next = JSON.parse(/const next = ("(?:[^"\\]|\\.)*")/.exec(decl)?.[1] ?? '""');
    const ok = node.type !== "date" || /^\d{4}-\d{2}-\d{2}$/.test(next);
    node.value = ok ? next : "";
    return value({ ok: true, applied: node.value, type: node.type, badInput: !ok, valid: ok });
  }
  if (decl.includes(",next=") && decl.includes("InputEvent('input'")) {
    const next = JSON.parse(/[,(]next=("(?:[^"\\]|\\.)*")/.exec(decl)?.[1] ?? '""');
    node.value = next;
    return value({ ok: true, value: node.value, tag: node.tag });
  }
  if (decl.includes("isRange:")) {
    const range = page.nodes[id];
    return value({ isRange: range.type === "range", min: range.min, max: range.max, step: range.step, value: range.value, disabled: false, box: range.rect });
  }
  if (decl.includes("cx:b.x+b.width/2")) {
    const rect = node.rect ?? page.nodes[RANGE].rect;
    return value({ x: rect.x, y: rect.y, w: rect.w, h: rect.h, cx: rect.x + rect.w / 2, cy: rect.y + rect.h / 2 });
  }
  if (decl.includes("requestSubmit")) {
    page.submitted += 1;
    if (!page.submitValid) {
      return value({ ok: true, path: "requestSubmit", submitted: false, prevented: false, valid: false, invalid: page.invalidFields, method: "post", action: "/save" });
    }
    return value({ ok: true, path: "requestSubmit", submitted: true, prevented: false, valid: true, invalid: [], method: "post", action: "/save" });
  }
  if (decl.includes("form.reset()")) {
    page.resets += 1;
    return value({
      ok: true,
      fired: true,
      count: 2,
      changed: 2,
      events: 4,
      before: [{ name: "email", value: "a@b.c" }, { name: "age", value: "42" }],
      after: [{ name: "email", value: "" }, { name: "age", value: "" }],
    });
  }
  return value({});
}

const ENTRIES = [
  { backendNodeId: 5001, role: "textbox", name: "Email" },
  { backendNodeId: 5002, role: "switch", name: "Dark mode" },
  { backendNodeId: 5003, role: "checkbox", name: "Terms" },
  { backendNodeId: 5010, role: "radio", name: "Basic" },
  { backendNodeId: 5011, role: "radio", name: "Pro" },
  { backendNodeId: 5012, role: "radio", name: "Ultra" },
  { backendNodeId: 5020, role: "date", name: "Start" },
  { backendNodeId: 5030, role: "slider", name: "Volume" },
  { backendNodeId: 5040, role: "form", name: "Save" },
];

function setup() {
  createChromeMock({ tabs: [{ id: 1, title: "Forms", url: "https://forms.test/", active: true, windowId: 10 }] });
  const page = createPage();
  const cdp = new FakeCdp((tabId, method, params) => pageHandler(page, tabId, method, params));
  const store = new SnapshotStore();
  store.set(undefined, 1, { entries: ENTRIES.map((entry) => ({ ...entry })) });
  registerTools({}, cdp, { store, getConfig: () => ({}) });
  return { page, cdp, call: (name, args) => TOOLS.get(name)({ tabId: 1, ...args }) };
}

// ARIA autofill listbox page. Only a trusted CDP click at the option rect can
// accept it; the mock writes the input value on mouseReleased, like a real
// combobox widget. `accept:false` models an option that refuses the pick.
function setupAutofill({ options = [{ label: "Ada Lovelace", rect: { x: 220, y: 280, w: 180, h: 28 } }], accept = true, listbox = true } = {}) {
  createChromeMock({ tabs: [{ id: 1, title: "Autofill", url: "https://autofill.test/", active: true, windowId: 10 }] });
  const page = { value: "", focused: true, options: options.map((o) => ({ ...o, selected: false })), listbox };
  const clicks = [];
  const cdp = new FakeCdp((tabId, method, params) => {
    if (method === "DOM.focus") { page.focused = true; return {}; }
    if (method === "DOM.scrollIntoViewIfNeeded") return {};
    if (method === "DOM.resolveNode") return { object: { objectId: `obj:node:${params.backendNodeId}` } };
    if (method === "Input.dispatchMouseEvent") {
      clicks.push({ ...params, at: Date.now() });
      if (params.type === "mouseReleased" && accept && page.options.length) {
        page.value = page.options[0].label;
        page.options[0].selected = true;
      }
      return {};
    }
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      if (expr.includes("oc-autofill-find")) {
        return { result: { value: { input: { focused: page.focused, value: page.value, tag: "input" }, listbox: { found: page.listbox && page.options.length > 0 }, options: page.options.map((o, i) => ({ ...o, index: i, visible: true, ariaSelected: o.selected ? "true" : "false", rect: { ...o.rect, cx: o.rect.x + o.rect.w / 2, cy: o.rect.y + o.rect.h / 2 } })) } } };
      }
      if (expr.includes("oc-autofill-options")) {
        return { result: { value: { listbox: { found: page.listbox && page.options.length > 0 }, options: page.options.map((o) => ({ label: o.label, visible: true, ariaSelected: o.selected ? "true" : "false" })) } } };
      }
      return { result: { value: null } };
    }
    if (method === "Runtime.callFunctionOn") {
      const decl = String(params.functionDeclaration ?? "");
      if (decl.includes("oc-autofill-find")) {
        return { result: { value: { input: { focused: page.focused, value: page.value, tag: "input" }, listbox: { found: page.listbox && page.options.length > 0 }, options: page.options.map((o, i) => ({ ...o, index: i, visible: true, ariaSelected: o.selected ? "true" : "false", rect: { ...o.rect, cx: o.rect.x + o.rect.w / 2, cy: o.rect.y + o.rect.h / 2 } })) } } };
      }
      if (decl.includes("const type = tag === 'input'")) {
        return { result: { value: { tag: "input", type: "text", contentEditable: false, disabled: false, readOnly: false, multiple: false, checked: null, hasValue: true, value: page.value, editable: true, options: null, draggable: false } } };
      }
      return { result: { value: {} } };
    }
    return {};
  });
  const store = new SnapshotStore();
  store.set(undefined, 1, { entries: [{ backendNodeId: 5001, role: "combobox", name: "Address" }] });
  registerTools({}, cdp, { store, getConfig: () => ({}) });
  return { page, clicks, call: (name, args) => TOOLS.get(name)({ tabId: 1, ...args }) };
}

test("autofill_pick clicks the visible role=option with trusted input and proves aria-selected + value", async () => {
  const { page, clicks, call } = setupAutofill();
  const res = await call("autofill_pick", { ref: "e5001", option: "Ada Lovelace" });
  assert.equal(res.data.via, "cdp");
  assert.equal(res.data.fallbackReason, null);
  assert.equal(res.data.applied.ariaSelected, "true");
  assert.equal(res.data.applied.inputValue, "Ada Lovelace");
  assert.equal(page.value, "Ada Lovelace");
  const press = clicks.find((c) => c.type === "mousePressed");
  const release = clicks.find((c) => c.type === "mouseReleased");
  assert.ok(press && release, "a trusted press/release pair must be sent");
  assert.deepEqual([press.x, press.y], [310, 294], "the click lands on the option rect centre");
  assert.equal(press.buttons, 1);
  assert.equal(press.clickCount, 1);
});

test("autofill_pick is E_NOT_INTERACTIVE when no listbox is open, never a fake pick", async () => {
  const { call } = setupAutofill({ options: [] });
  const err = await call("autofill_pick", { ref: "e5001", option: "Ada Lovelace" }).then(() => null, (e) => e);
  assert.ok(err);
  assert.equal(err.code, "E_NOT_INTERACTIVE");
  assert.equal(err.details.reason, "no_listbox");
});

test("autofill_pick is E_NOT_INTERACTIVE when the label is not in the open listbox", async () => {
  const { call } = setupAutofill();
  const err = await call("autofill_pick", { ref: "e5001", option: "Grace Hopper" }).then(() => null, (e) => e);
  assert.ok(err);
  assert.equal(err.code, "E_NOT_INTERACTIVE");
  assert.equal(err.details.reason, "option_not_found");
});

test("autofill_pick throws when the page rejects the option (no aria-selected, no value)", async () => {
  const { call } = setupAutofill({ accept: false });
  const err = await call("autofill_pick", { ref: "e5001", option: "Ada Lovelace" }).then(() => null, (e) => e);
  assert.ok(err);
  assert.equal(err.code, "E_ASSERTION_FAILED");
  assert.equal(err.details.reason, "option_not_accepted");
  assert.equal(err.details.observed.inputValue, "");
});

test("focus and blur move document.activeElement and report idempotent blur", async () => {
  const { page, call } = setup();
  const focused = await call("focus", { ref: "e5001" });
  assert.equal(focused.data.via, "dom");
  assert.equal(focused.data.focused, true);
  assert.equal(page.active, 5001);

  const blurred = await call("blur", { ref: "e5001" });
  assert.equal(blurred.data.wasFocused, true);
  assert.equal(blurred.data.applied, "blurred");
  assert.equal(page.active, null);

  const again = await call("blur", { ref: "e5001" });
  assert.equal(again.data.wasFocused, false);
});

test("validate blurs first, returns the message and the other invalid fields", async () => {
  const { page, call } = setup();
  const res = await call("validate", { ref: "e5001" });
  assert.equal(res.data.valid, false);
  assert.equal(res.data.messagePresent, true);
  assert.match(res.data.message, /fill out/);
  assert.equal(res.data.invalidCount, 1);
  assert.equal(res.data.invalidFields[0].name, "age");
  assert.equal(page.active, null, "validate must blur before reading validity");

  await assert.rejects(
    () => call("validate", { ref: "e5001", valid: true }),
    (err) => err.code === "E_ASSERTION_FAILED" && err.details.applied === false,
  );
});

test("toggle is idempotent for a checkbox and drives role=switch state", async () => {
  const { page, call } = setup();
  const on = await call("toggle", { ref: "e5003", checked: true });
  assert.equal(on.data.kind, "checkbox");
  assert.equal(on.data.applied, true);

  const twice = await call("toggle", { ref: "e5003", checked: true });
  assert.equal(twice.data.applied, true);
  assert.equal(twice.data.changed, false);
  assert.equal(page.clicks, 1, "second toggle must not click again");

  const switchOn = await call("toggle", { ref: "e5002", value: "true" });
  assert.equal(switchOn.data.kind, "switch");
  assert.equal(page.nodes[5002].ariaChecked, "true");

  await call("toggle", { ref: "e5002", checked: false });
  assert.equal(page.nodes[5002].ariaChecked, "false");
});

test("radio selects by label and by value inside the same group", async () => {
  const { page, call } = setup();
  const byLabel = await call("radio", { ref: "e5011", label: "Pro" });
  assert.equal(byLabel.data.group, "plan");
  assert.equal(byLabel.data.applied, "pro");
  assert.equal(page.nodes[5011].checked, true);
  assert.equal(page.nodes[5010].checked, false);

  const byValue = await call("radio", { ref: "e5011", value: "ultra" });
  assert.equal(byValue.data.applied, "ultra");
  assert.equal(byValue.data.checkedValue, "ultra");
  assert.equal(page.nodes[5011].checked, false);
});

test("date accepts ISO and locale input and writes through the native setter", async () => {
  assert.equal(toIsoDate("2026-10-25"), "2026-10-25");
  assert.equal(toIsoDate("25/10/2026"), "2026-10-25");
  assert.equal(toIsoDate("10/25/2026"), "2026-10-25");
  assert.equal(toIsoDate("31/02/2026"), "", "impossible calendar date is rejected");
  assert.deepEqual(normalizeTemporalInput("25/10/2026 14:30", "datetime-local"), { value: "2026-10-25T14:30", changed: true, format: "locale" });

  const { page, call } = setup();
  const res = await call("date", { ref: "e5020", value: "25/10/2026" });
  assert.equal(res.data.via, "dom");
  assert.equal(res.data.type, "date");
  assert.equal(res.data.changed, true);
  assert.equal(res.data.applied, "2026-10-25");
  assert.equal(page.nodes[5020].value, "2026-10-25");
});

test("slider drags the pointer and lands on the requested value", async () => {
  const { page, cdp, call } = setup();
  const res = await call("slider", { ref: "e5030", value: 60 });
  assert.equal(res.data.via, "cdp");
  assert.equal(res.data.expected, 60);
  assert.equal(res.data.applied, 60);
  assert.equal(res.data.matched, true);
  assert.ok(res.data.points > 0, "drag must report measured points");
  assert.ok(res.data.durationMs > 0, "drag must report measured duration");
  assert.equal(page.nodes[5030].value, 60);

  const held = cdp.callsOf("Input.dispatchMouseEvent").filter((c) => c.params.type === "mouseMoved" && c.params.buttons === 1);
  assert.ok(held.length > 0, "range must only move while the button is held");

  const before = cdp.calls.length;
  const back = await call("slider", { ref: "e5030", value: 20 });
  assert.equal(back.data.applied, 20);
  const leftward = cdp.calls.slice(before).filter((c) => c.method === "Input.dispatchMouseEvent" && c.params.buttons === 1).map((c) => c.params.x);
  assert.ok(leftward.length > 0 && leftward.at(-1) < leftward[0], "a lower value must drag left, not clamp at distance 10");
});

test("submit reports the requestSubmit path and reset reports cleared fields", async () => {
  const { page, call } = setup();
  const submitted = await call("submit", { ref: "e5040" });
  assert.equal(submitted.data.via, "dom");
  assert.equal(submitted.data.path, "requestSubmit");
  assert.equal(submitted.data.applied.submitted, true);
  assert.equal(page.submitted, 1);

  page.submitValid = false;
  await assert.rejects(
    () => call("submit", { ref: "e5040" }),
    (err) => err.code === "E_NOT_INTERACTIVE" && err.details.invalidCount === 1,
  );

  const reset = await call("reset", { ref: "e5040" });
  assert.equal(reset.data.applied.reset, true);
  assert.equal(reset.data.applied.changed, 2);
  assert.equal(reset.data.applied.events, 4);
  assert.equal(page.resets, 1);
  assert.deepEqual(reset.data.after.map((f) => f.value), ["", ""]);
});

test("clear sends trusted Control+A/Backspace and only falls back to the native setter when the page keeps the value", async () => {
  const { page, cdp, call } = setup();
  page.nodes[5001].value = "a@b.c";
  const res = await call("clear", { ref: "e5001" });
  assert.equal(res.data.via, "dom", "fake page ignores keys, so the declared fallback must run");
  assert.equal(res.data.fallbackReason, "trusted_keys_did_not_clear");
  assert.equal(res.data.before, "a@b.c");
  assert.equal(res.data.applied, "");
  assert.deepEqual(res.data.keys, ["Control+A", "Backspace"]);
  assert.equal(page.nodes[5001].value, "");
  const keys = cdp.calls.filter((c) => c.method === "Input.dispatchKeyEvent").map((c) => c.params.key);
  assert.ok(keys.includes("A") && keys.includes("Backspace"), `trusted keys must be attempted first, got ${keys.join(",")}`);
});
