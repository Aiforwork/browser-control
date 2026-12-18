// human-keyboard lane: key_down/key_up, hotkey, clipboard chords, autocomplete.
//
// Every case asserts the CDP payload (type/key/code/modifiers), not only the
// returned text: a chord that reports success but sends the wrong modifiers is a
// fake pass. FakeCdp is the only test double; no new dependency.

import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";
import { createSessionLog, recordSessionEvent, sessionSummary } from "../../lib/human/session.mjs";

function setup({ clipboard = { ok: true }, visibility = "visible" } = {}) {
  createChromeMock({
    tabs: [{ id: 1, title: "Keys", url: "https://keys.test/", active: true, windowId: 10 }],
  });
  const keys = [];
  const clipboardWrites = [];
  const cdp = new FakeCdp((tabId, method, params) => {
    if (method === "Input.dispatchKeyEvent") {
      keys.push(params);
      return {};
    }
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      if (expr === "document.visibilityState") return { result: { value: visibility } };
      const write = /navigator\.clipboard\.writeText\(("(?:[^"\\]|\\.)*")\)/.exec(expr);
      if (write) {
        clipboardWrites.push(JSON.parse(write[1]));
        return { result: { value: clipboard } };
      }
      return { result: { value: null } };
    }
    return {};
  });
  registerTools({}, cdp, { store: new SnapshotStore(), getConfig: () => ({}) });
  return { cdp, keys, clipboardWrites, call: (name, args) => TOOLS.get(name)(args) };
}

const isDown = (k) => k.type === "keyDown" || k.type === "rawKeyDown";

test("H2.1: key_down holds a key and sends no keyUp", async () => {
  const { keys, call } = setup();
  const res = await call("key_down", { tabId: 1, key: "Shift" });
  assert.equal(keys.length, 1, "only the keyDown is sent");
  assert.equal(keys[0].type, "rawKeyDown");
  assert.equal(keys[0].key, "Shift");
  assert.equal(keys[0].code, "ShiftLeft");
  assert.equal(keys[0].windowsVirtualKeyCode, 16);
  assert.equal(keys[0].modifiers, 8);
  assert.equal(res.data.held, true);
  assert.deepEqual(res.data.heldKeys, ["Shift"]);
  assert.match(res.text, /^Key down "Shift" \(Shift\)/);
});

test("H2.2: key_up releases the held key, drops its modifier bit, then refuses to invent one", async () => {
  const { keys, call } = setup();
  await call("key_down", { tabId: 1, key: "Control" });
  const res = await call("key_up", { tabId: 1, key: "Control" });
  assert.equal(keys.length, 2);
  assert.equal(keys[1].type, "keyUp");
  assert.equal(keys[1].key, "Control");
  assert.equal(keys[1].modifiers, 0, "releasing Control must drop the Control bit");
  assert.equal(res.data.held, true);
  assert.equal(res.data.released, true);
  assert.deepEqual(res.data.heldKeys, []);
  await assert.rejects(
    () => call("key_up", { tabId: 1 }),
    (err) => err.code === "E_BAD_ARGS" && /key_down/.test(err.message),
  );
});

test("H2.3: a held modifier applies to the next key_down (Shift+a types A)", async () => {
  const { keys, call } = setup();
  await call("key_down", { tabId: 1, key: "Shift" });
  const res = await call("key_down", { tabId: 1, key: "a" });
  const down = keys[1];
  assert.equal(down.type, "keyDown");
  assert.equal(down.key, "a");
  assert.equal(down.code, "KeyA");
  assert.equal(down.text, "A", "physical Shift must uppercase the text");
  assert.equal(down.modifiers, 8);
  assert.deepEqual(res.data.heldKeys, ["Shift", "a"]);
  await call("key_up", { tabId: 1, key: "a" });
  await call("key_up", { tabId: 1, key: "Shift" });
  assert.deepEqual(keys.map((k) => k.type), ["rawKeyDown", "keyDown", "keyUp", "keyUp"]);
  assert.equal(keys[3].modifiers, 0, "Shift release must clear the Shift bit");
});

test("H2.3b: key_down/key_up accept an explicit modifiers list", async () => {
  const { keys, call } = setup();
  const res = await call("key_down", { tabId: 1, key: "a", modifiers: ["Control"] });
  assert.equal(res.data.modifiers, 2);
  assert.equal(keys[0].modifiers, 2);
  assert.equal(keys[0].type, "rawKeyDown", "Ctrl+a is a shortcut, not text");
  await call("key_up", { tabId: 1, key: "a" });
  assert.equal(keys[1].type, "keyUp");
  assert.equal(keys[1].key, "a");
  assert.equal(keys[1].modifiers, 2, "the chord keeps Control until Control itself is released");
  await assert.rejects(
    () => call("key_down", { tabId: 1, key: "a", modifiers: ["Bogus"] }),
    (err) => err.code === "E_BAD_ARGS" && /modifiers/.test(err.message),
  );
});

test("H2.4: hotkey takes arrays and strings and orders modifiers deterministically", async () => {
  const fromArray = setup();
  const resA = await fromArray.call("hotkey", { tabId: 1, keys: ["A", "Control"] });
  const fromString = setup();
  const resB = await fromString.call("hotkey", { tabId: 1, keys: "Ctrl+A" });
  for (const res of [resA, resB]) {
    assert.equal(res.data.chord, "Control+A");
    assert.deepEqual(res.data.keys, ["Control", "A"]);
    assert.equal(res.data.modifiers, 2);
    assert.equal(res.data.via, "hotkey");
  }
  assert.deepEqual(fromArray.keys, fromString.keys, "same intent -> identical CDP payloads");
  assert.deepEqual(fromArray.keys.map((k) => k.type), ["rawKeyDown", "keyUp"]);
  assert.equal(fromArray.keys[0].key, "A");
  assert.equal(fromArray.keys[0].code, "KeyA");
  assert.equal(fromArray.keys[0].windowsVirtualKeyCode, 65);
  assert.equal(fromArray.keys[0].text, undefined, "Ctrl+A is a shortcut, never text input");

  const three = setup();
  const resC = await three.call("hotkey", { tabId: 1, keys: ["shift", "ctrl", "a"] });
  assert.equal(resC.data.chord, "Control+Shift+a", "Control before Shift regardless of input order");
  assert.equal(resC.data.modifiers, 10);
  assert.equal(three.keys[0].text, undefined, "Ctrl is a shortcut even with Shift, so no text");
});

test("H2.5: copy/cut/undo/redo/select_all send real Control chords", async () => {
  const cases = [
    ["copy", "C", 67],
    ["cut", "X", 88],
    ["undo", "Z", 90],
    ["redo", "Y", 89],
    ["select_all", "A", 65],
  ];
  for (const [name, key, keyCode] of cases) {
    const { keys, call } = setup();
    const res = await call(name, { tabId: 1 });
    assert.equal(keys.length, 2, `${name} sends exactly one down/up pair`);
    assert.equal(keys[0].type, "rawKeyDown");
    assert.equal(keys[0].key, key);
    assert.equal(keys[0].code, `Key${key}`);
    assert.equal(keys[0].windowsVirtualKeyCode, keyCode);
    assert.equal(keys[0].modifiers, 2);
    assert.equal(keys[1].type, "keyUp");
    assert.equal(res.data.via, "chord");
    assert.equal(res.data.chord, `Control+${key}`);
    assert.match(res.text, new RegExp(`\\(Control\\+${key}\\)`));
  }
});

test("H2.6: paste writes the clipboard under userGesture then sends Control+V", async () => {
  const { cdp, keys, clipboardWrites, call } = setup({ clipboard: { ok: true } });
  const res = await call("paste", { tabId: 1, text: "hello" });
  assert.deepEqual(clipboardWrites, ["hello"], "text is written before the chord");
  const evaluate = cdp.callsOf("Runtime.evaluate").find((c) => String(c.params.expression).includes("writeText"));
  assert.equal(evaluate.params.userGesture, true);
  assert.equal(evaluate.params.awaitPromise, true);
  assert.equal(keys.length, 2);
  assert.equal(keys[0].type, "rawKeyDown");
  assert.equal(keys[0].key, "V");
  assert.equal(keys[0].modifiers, 2);
  assert.equal(res.data.via, "clipboard");
  assert.equal(res.data.clipboard, true);
  assert.equal(res.data.chars, 5);
  assert.equal(cdp.callsOf("Input.insertText").length, 0);
});

test("H2.7: paste falls back to Input.insertText when the clipboard is unavailable", async () => {
  const { cdp, keys, call } = setup({ clipboard: { ok: false, reason: "no_clipboard" } });
  const res = await call("paste", { tabId: 1, text: "fallback text" });
  assert.equal(keys.length, 0, "no Control+V when the clipboard write failed");
  const inserts = cdp.callsOf("Input.insertText");
  assert.equal(inserts.length, 1);
  assert.equal(inserts[0].params.text, "fallback text");
  assert.equal(res.data.via, "insertText");
  assert.equal(res.data.clipboard, false);
  assert.equal(res.data.fallbackReason, "no_clipboard");
  assert.match(res.text, /Input\.insertText/);
});

test("H2.8: paste without text only sends Control+V", async () => {
  const { cdp, keys, call } = setup();
  const res = await call("paste", { tabId: 1 });
  assert.equal(cdp.callsOf("Runtime.evaluate").filter((c) => String(c.params.expression).includes("writeText")).length, 0);
  assert.equal(keys.length, 2);
  assert.equal(keys[0].key, "V");
  assert.equal(res.data.via, "clipboard");
  assert.equal(res.data.chars, 0);
});

test("H2.9: paste with a ref fails loudly instead of typing into an unknown element", async () => {
  const { keys, call } = setup();
  await assert.rejects(
    () => call("paste", { tabId: 1, ref: "e12", text: "x" }),
    (err) => err.code === "E_UNSUPPORTED" && /Focus element/.test(err.hint ?? ""),
  );
  assert.equal(keys.length, 0);
});

test("H2.10: autocomplete sends ArrowDown+Enter or Tab and records the sequence", async () => {
  const down = setup();
  const res = await down.call("autocomplete", { tabId: 1 });
  assert.deepEqual(down.keys.map((k) => k.key), ["ArrowDown", "ArrowDown", "Enter", "Enter"]);
  assert.deepEqual(down.keys.map((k) => k.type), ["rawKeyDown", "keyUp", "keyDown", "keyUp"]);
  assert.deepEqual(res.data.sent, ["ArrowDown", "Enter"]);
  assert.equal(res.data.acceptedWith, "Enter");
  assert.equal(res.data.strategy, "arrowdown");
  assert.equal(res.data.via, "keyboard");

  const tab = setup();
  const resTab = await tab.call("autocomplete", { tabId: 1, strategy: "Tab" });
  assert.deepEqual(resTab.data.sent, ["Tab"]);
  assert.equal(resTab.data.strategy, "tab");
  assert.equal(tab.keys.length, 2);
  assert.equal(tab.keys[0].key, "Tab");
  assert.equal(tab.keys[0].windowsVirtualKeyCode, 9);
});

test("H2.11: press_key keeps its payload, hold, repeat and text (no regression)", async () => {
  const { keys, call } = setup();
  const res = await call("press_key", { tabId: 1, key: "a", repeat: 2, activate: false });
  assert.deepEqual(keys.map((k) => k.type), ["keyDown", "keyUp", "keyDown", "keyUp"]);
  assert.ok(keys.every((k) => isDown(k) === false || (k.key === "a" && k.code === "KeyA")));
  assert.equal(res.data.key, "a");
  assert.equal(res.data.heldMs, 0);
  assert.equal(res.data.repeat, 2);
  assert.equal(res.text, 'Key "a" (a) x2');
});

// ---------------------------------------------------------------- wave3 typing
function setupTyping({ pageEvents = null } = {}) {
  createChromeMock({
    tabs: [{ id: 1, title: "Typing", url: "https://typing.test/", active: true, windowId: 10 }],
  });
  const keys = [];
  const cdp = new FakeCdp((tabId, method, params) => {
    if (method === "Input.dispatchKeyEvent") { keys.push({ ...params, at: Date.now() }); return {}; }
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      if (expr.includes("__ocKeyRec")) {
        if (expr.includes("events.slice")) {
          return { result: { value: pageEvents ? { ok: true, events: pageEvents } : { ok: false } } };
        }
        return { result: { value: { ok: true } } };
      }
      if (expr === "document.visibilityState") return { result: { value: "visible" } };
      return { result: { value: null } };
    }
    return {};
  });
  registerTools({}, cdp, { store: new SnapshotStore(), getConfig: () => ({}) });
  return { cdp, keys, call: (name, args) => TOOLS.get(name)({ tabId: 1, ...args }) };
}

test("T3.1: human type sends keydown/keyup per char and reports measured page timing", async () => {
  const pageEvents = [
    { type: "keydown", key: "a", timeStamp: 1000 },
    { type: "keyup", key: "a", timeStamp: 1046 },
    { type: "keydown", key: "b", timeStamp: 1120 },
    { type: "keyup", key: "b", timeStamp: 1168 },
    { type: "keydown", key: "c", timeStamp: 1250 },
    { type: "keyup", key: "c", timeStamp: 1301 },
  ];
  const { cdp, keys, call } = setupTyping({ pageEvents });
  const res = await call("type", { tabId: 1, text: "abc", human: true, wpm: 400 });
  assert.equal(cdp.callsOf("Input.insertText").length, 0, "human type must not use insertText");
  assert.deepEqual(keys.map((k) => k.type), ["keyDown", "keyUp", "keyDown", "keyUp", "keyDown", "keyUp"]);
  assert.equal(res.data.timing.source, "page");
  assert.equal(res.data.timing.dwell.count, 3);
  assert.equal(res.data.timing.flight.count, 2);
  assert.ok(res.data.timing.dwell.max >= res.data.timing.dwell.min);
  assert.ok(res.data.timing.measuredMs > 0);
});

test("T3.2: correctTypos:false leaves the typo instead of sending Backspace", async () => {
  const { keys, call } = setupTyping();
  const res = await call("type", { tabId: 1, text: "hello", human: true, wpm: 400, typoRate: 1, correctTypos: false });
  assert.equal(res.data.human.typoRate, 1);
  assert.equal(res.data.human.correctTypos, false);
  assert.equal(keys.filter((k) => k.key === "Backspace").length, 0, "no correction keys when correctTypos:false");
});

test("T3.3: thinkPause pauses after a space and reports the measured pause", async () => {
  const { call } = setupTyping();
  const res = await call("type", { tabId: 1, text: "a b", human: true, wpm: 400, thinkPause: true, pauseMs: 30 });
  assert.ok(res.data.timing.thinkPauses >= 1, "space must trigger a think pause");
  assert.ok(res.data.timing.pauseMs >= 25, `measured pause ${res.data.timing.pauseMs}ms`);
});

test("T3.4: press_key autoRepeat holds Backspace with one keyUp after repeated keyDown", async () => {
  const { keys, call } = setup();
  const res = await call("press_key", { tabId: 1, key: "Backspace", repeat: 4, autoRepeat: true, activate: false });
  assert.equal(res.data.autoRepeat, true);
  assert.deepEqual(keys.map((k) => k.type), ["rawKeyDown", "rawKeyDown", "rawKeyDown", "rawKeyDown", "keyUp"]);
  assert.equal(keys.filter((k) => k.autoRepeat === true).length, 3, "repeats carry autoRepeat:true");
  assert.equal(keys[0].autoRepeat, undefined, "the first keyDown is a fresh press");
  assert.equal(keys.filter((k) => k.type === "keyUp").length, 1);
});

function setupAutocomplete({ found = true, accepted = true } = {}) {
  createChromeMock({ tabs: [{ id: 1, title: "AC", url: "https://ac.test/", active: true, windowId: 10 }] });
  const keys = [];
  const cdp = new FakeCdp((tabId, method, params = {}) => {
    if (method === "Input.dispatchKeyEvent") { keys.push(params); return {}; }
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      if (expr === "document.visibilityState") return { result: { value: "visible" } };
      if (expr.includes("oc-autocomplete-click")) {
        return { result: { value: found ? { ok: true, text: "Hanoi", ariaSelected: "true", inputValue: "Hanoi" } : { ok: false, reason: "option_not_found" } } };
      }
      if (expr.includes("oc-autocomplete-verify")) {
        return { result: { value: accepted ? { ariaSelected: "true", selectedText: "Hanoi", inputValue: "Hanoi" } : { ariaSelected: "false", selectedText: "Hanoi", inputValue: "" } } };
      }
      return { result: { value: null } };
    }
    return {};
  });
  registerTools({}, cdp, { store: new SnapshotStore(), getConfig: () => ({}) });
  return { cdp, keys, call: (name, args) => TOOLS.get(name)({ tabId: 1, ...args }) };
}

test("T3.5: autocomplete clicks the option and verifies aria-selected/input value", async () => {
  const { keys, call } = setupAutocomplete();
  const res = await call("autocomplete", { tabId: 1, option: "Hanoi" });
  assert.equal(res.data.via, "dom");
  assert.equal(res.data.strategy, "option_click");
  assert.equal(res.data.applied.clicked, true);
  assert.equal(res.data.applied.ariaSelected, "true");
  assert.equal(res.data.applied.inputValue, "Hanoi");
  assert.equal(keys.length, 0, "option click must not fall back to arrow keys");
});

test("T3.6: autocomplete pick fails loudly when the option or acceptance is missing", async () => {
  const missing = setupAutocomplete({ found: false });
  await assert.rejects(() => missing.call("autocomplete", { tabId: 1, option: "Hanoi" }), (e) => e.code === "E_NOT_INTERACTIVE");
  const rejected = setupAutocomplete({ accepted: false });
  await assert.rejects(() => rejected.call("autocomplete", { tabId: 1, option: "Hanoi" }), (e) => e.code === "E_ASSERTION_FAILED" && e.details.observed.inputValue === "");
});

test("T3.7: ime composes via Input.imeSetComposition then commits once", async () => {
  const { cdp, call } = setupAutocomplete();
  const res = await call("ime", { tabId: 1, text: "xin chào", composition: ["x", "xi", "xin", "xin ch", "xin chà", "xin chào"], activate: false });
  const comps = cdp.callsOf("Input.imeSetComposition").map((c) => c.params.text);
  assert.deepEqual(comps, ["x", "xi", "xin", "xin ch", "xin chà", "xin chào"]);
  assert.equal(cdp.callsOf("Input.insertText").length, 1, "commit is exactly one insertText");
  assert.equal(cdp.callsOf("Input.insertText")[0].params.text, "xin chào");
  assert.equal(res.data.via, "cdp");
  assert.equal(res.data.fallbackReason, null);
  assert.equal(res.data.committed, "xin chào");
});

test("T3.8: ime builds composition steps when none are supplied", async () => {
  const { cdp, call } = setupAutocomplete();
  const res = await call("ime", { tabId: 1, text: "chào", activate: false });
  const comps = cdp.callsOf("Input.imeSetComposition").map((c) => c.params.text);
  assert.ok(comps.length >= 2, `expected intermediate compositions, got ${comps.length}`);
  assert.equal(comps.at(-1), "chào");
  assert.deepEqual(res.data.composed, comps);
});

test("S1: sessionSummary derives pages, dwell, scroll depth, idle/break and cold start from real events", () => {
  const log = createSessionLog({ now: 0 });
  recordSessionEvent(log, "page", { url: "https://a.test/" }, 0);
  recordSessionEvent(log, "move", { x: 10, y: 20 }, 100);
  recordSessionEvent(log, "scroll", { y: 400 }, 300);
  recordSessionEvent(log, "page", { url: "https://b.test/" }, 1000);
  recordSessionEvent(log, "read", { ms: 500 }, 1400);
  recordSessionEvent(log, "scroll", { y: 800, ratio: 0.5 }, 1500);
  recordSessionEvent(log, "key", { key: "a" }, 2000);
  recordSessionEvent(log, "key", { key: "b" }, 2100);
  recordSessionEvent(log, "key", { key: "c" }, 40000); // 37.9s break
  const s = sessionSummary(log, { idleMs: 2000, breakMs: 30000 });
  assert.equal(s.pages.count, 2);
  assert.equal(s.pages.dwell.length, 2);
  assert.equal(s.pages.dwell[0].ms, 1000);
  assert.equal(s.scrollDepth.maxY, 800);
  assert.equal(s.scrollDepth.maxRatio, 0.5);
  assert.ok(s.idleSegments >= 1);
  assert.equal(s.breakCount, 1);
  assert.ok(s.coldStart.firstActionMs >= 0);
  assert.equal(s.fatigue.claim, null, "3 key gaps must not claim fatigue");
  assert.equal(s.circadian, null);
  assert.equal(s.circadianReason, "no_circadian_samples");
});

test("S2: a session with enough key gaps reports a slowing claim; an empty log reports zeros and reasons", () => {
  const log = createSessionLog({ now: 0 });
  let t = 0;
  for (let i = 0; i < 12; i++) { recordSessionEvent(log, "key", { key: "a" }, t); t += 80 + i * 12; }
  const s = sessionSummary(log);
  assert.equal(s.fatigue.samples, 11);
  assert.equal(s.fatigue.claim, "slowing");
  assert.ok(s.fatigue.deltaMs > 0);
  const empty = sessionSummary(createSessionLog({ now: 0 }));
  assert.equal(empty.samples, 0);
  assert.equal(empty.fatigue.reason, "no_samples");
  assert.equal(empty.circadianReason, "no_circadian_samples");
});

test("K9: type returns keystroke metrics with source, sample count, cadence and correction rate", async () => {
  const pageEvents = [
    { type: "keydown", key: "a", timeStamp: 1000 }, { type: "keyup", key: "a", timeStamp: 1060 },
    { type: "keydown", key: "b", timeStamp: 1100 }, { type: "keyup", key: "b", timeStamp: 1155 },
    { type: "keydown", key: "Backspace", timeStamp: 1200 }, { type: "keyup", key: "Backspace", timeStamp: 1240 },
  ];
  createChromeMock({ tabs: [{ id: 1, title: "K", url: "https://k.test/", active: true, windowId: 10 }] });
  const keys = [];
  const cdp = new FakeCdp((tabId, method, params = {}) => {
    if (method === "Input.dispatchKeyEvent") { keys.push(params); return {}; }
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      if (expr.includes("__ocKeyRec")) {
        if (expr.includes("events.slice")) return { result: { value: { ok: true, events: pageEvents } } };
        return { result: { value: { ok: true } } };
      }
      if (expr === "document.visibilityState") return { result: { value: "visible" } };
      return { result: { value: null } };
    }
    return {};
  });
  registerTools({}, cdp, { store: new SnapshotStore(), getConfig: () => ({}) });
  const res = await TOOLS.get("type")({ tabId: 1, text: "ab", human: true, wpm: 400 });
  assert.equal(res.data.metrics.source, "page");
  assert.equal(res.data.metrics.samples, 6);
  assert.equal(res.data.metrics.keys, 3);
  assert.equal(res.data.metrics.dwell.count, 3);
  assert.equal(res.data.metrics.flight.count, 2);
  assert.equal(res.data.metrics.backspaces, 1);
  assert.equal(res.data.metrics.correctionRate, 0.3333);
  assert.ok(res.data.metrics.cadenceKeysPerSec > 0);
  assert.ok(keys.length >= 4, "human typing still dispatches real key events");
});
