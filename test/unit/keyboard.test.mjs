import test from "node:test";
import assert from "node:assert/strict";
import { parseKey, keyEventPayloads } from "../../lib/keyboard.js";

test("named keys map to key/code/keyCode", () => {
  const enter = parseKey("Enter");
  assert.equal(enter.key, "Enter");
  assert.equal(enter.code, "Enter");
  assert.equal(enter.keyCode, 13);
  assert.equal(enter.text, "\r");

  const esc = parseKey("esc");
  assert.equal(esc.key, "Escape");
  assert.equal(esc.keyCode, 27);

  const space = parseKey(" ");
  assert.equal(space.key, " ");
  assert.equal(space.code, "Space");
  assert.equal(space.keyCode, 32);
  assert.equal(space.text, " ");

  const tab = parseKey("\t");
  assert.equal(tab.key, "Tab");
  assert.equal(tab.code, "Tab");

  const nl = parseKey("\n");
  assert.equal(nl.key, "Enter");
  assert.equal(nl.code, "Enter");
});

test("function keys F1..F24", () => {
  assert.deepEqual(
    { key: parseKey("F5").key, code: parseKey("F5").code, keyCode: parseKey("F5").keyCode },
    { key: "F5", code: "F5", keyCode: 116 },
  );
  assert.equal(parseKey("f24").keyCode, 135);
});

test("letters and digits get physical code", () => {
  const a = parseKey("a");
  assert.equal(a.code, "KeyA");
  assert.equal(a.keyCode, 65);
  assert.equal(a.text, "a");

  const one = parseKey("1");
  assert.equal(one.code, "Digit1");
  assert.equal(one.keyCode, 49);
});

test("chords accumulate modifiers and keep the last key", () => {
  const p = parseKey("Control_L+Shift_L+a");
  assert.equal(p.modifiers, 2 | 8);
  assert.equal(p.key, "a");
  assert.equal(p.code, "KeyA");
  // Shift + chu thuong => text chu hoa, de Input.dispatchKeyEvent chen dung.
  assert.equal(p.text, "A");
});

test("Ctrl+A (uppercase input) stays A", () => {
  const p = parseKey("ctrl+A");
  assert.equal(p.modifiers, 2);
  assert.equal(p.key, "A");
  assert.equal(p.text, "A");
});

test("punctuation that requires shift sets the bit", () => {
  const colon = parseKey(":");
  assert.equal(colon.code, "Semicolon");
  assert.equal(colon.modifiers & 8, 8, "shift bit set");
  assert.equal(colon.key, ":");
});

test("plus key is reachable with Control++", () => {
  const p = parseKey("Control++");
  // "+" nam o phim "=" nen can Shift -> 2 | 8, dung vat ly ban phim US.
  assert.equal(p.modifiers, 2 | 8);
  assert.equal(p.key, "+");
  assert.equal(p.code, "Equal");
});

test("a bare plus is a plus, not Enter (regression)", () => {
  const p = parseKey("+");
  assert.equal(p.key, "+");
  assert.equal(p.code, "Equal");
  assert.notEqual(p.key, "Enter");
});

test("keyEventPayloads sends text for printable keys only", () => {
  const text = keyEventPayloads(parseKey("x"));
  assert.equal(text.down.type, "keyDown");
  assert.equal(text.down.text, "x");
  assert.equal(text.up.type, "keyUp");

  const arrow = keyEventPayloads(parseKey("ArrowDown"));
  assert.equal(arrow.down.type, "rawKeyDown");
  assert.equal(arrow.down.text, undefined);
});

test("empty input is rejected", () => {
  assert.throws(() => parseKey(""), /Thieu ten phim/);
});
