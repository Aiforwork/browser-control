// test/unit/human-eval-contract.test.mjs — the live runner must only call tools
// that exist, and must name its transport from one closed enum.
//
// A phantom tool name used to reach the runner and only failed at live time
// with E_SCHEMA_DRIFT. This test reads the runner statically, so the failure is
// local and fast. Note: drag_and_drop, media, resize_window and activate_window
// have since landed in the runtime registry, so a phantom must now be a name
// that is absent from TOOL_NAMES.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { TOOL_NAMES } from "../../lib/protocol.js";
import { HUMAN_VIAS, REQUIRED_STEPS } from "../../scripts/human-eval.mjs";

const RUNNER = fileURLToPath(new URL("../live/human-interaction.mjs", import.meta.url));
const SOURCE = readFileSync(RUNNER, "utf8");

// Single mapping table: how the runner may record `via`, mapped onto the
// closed enum owned by scripts/human-eval.mjs (HUMAN_VIAS).
export const VIA_RULES = {
  runtime: "cdp", // tool.call -> extension -> chrome.debugger Input.*
  page: "dom",    // explicit page-DOM fallback, always with fallbackReason
  touch: "touch", // touch emulation path
};

export function toolCalls(text) {
  return [...String(text).matchAll(/\bT\(\s*["']([A-Za-z0-9_]+)["']/g)].map((m) => m[1]);
}

export function phantomTools(text, names = TOOL_NAMES) {
  const known = new Set(names);
  return [...new Set(toolCalls(text))].filter((name) => !known.has(name));
}

export function viaLiterals(text) {
  return [...new Set([...String(text).matchAll(/\bvia:\s*["']([a-z]+)["']/g)].map((m) => m[1]))];
}

test("every T() tool in the live runner exists in TOOL_NAMES", () => {
  assert.deepEqual(phantomTools(SOURCE), [], `phantom tools: ${phantomTools(SOURCE).join(",")}`);
  assert.ok(toolCalls(SOURCE).length > 20, "runner extraction found too few calls");
});

test("the phantom detector fails a synthetic phantom name", () => {
  const synthetic = 'await T("click", {});\nawait T("not_a_real_tool", {});\n';
  assert.deepEqual(toolCalls(synthetic), ["click", "not_a_real_tool"]);
  assert.deepEqual(phantomTools(synthetic), ["not_a_real_tool"]);
});

test("the late-landed actions are real tools, so the runner may call them", () => {
  // These four were phantoms when this test was written. They are registered
  // now (drag_and_drop is exercised live), so the invariant is the opposite:
  // they must stay in TOOL_NAMES and the runner still may not call anything
  // outside the registry.
  for (const name of ["drag_and_drop", "media", "resize_window", "activate_window", "ime", "place_caret", "marquee", "select_range", "tab_order", "drag_handle", "exit_intent", "autofill_pick", "snap_window", "alt_tab", "orientation", "tilt", "shake", "permission", "voice", "biometric"]) {
    assert.ok(TOOL_NAMES.includes(name), `${name} must be declared in protocol.js`);
  }
  assert.deepEqual(phantomTools(SOURCE), [], "the runner only calls registered tools");
});

test("via values use the documented closed enum", () => {
  assert.deepEqual([...new Set(Object.values(VIA_RULES))].sort(), [...HUMAN_VIAS].sort());
  const used = viaLiterals(SOURCE);
  assert.ok(used.length > 0, "runner records no via value");
  for (const via of used) assert.ok(HUMAN_VIAS.has(via), `unknown via "${via}"`);
});

test("every required step id exists in the runner source", () => {
  for (const step of Object.values(REQUIRED_STEPS).flat()) {
    assert.ok(SOURCE.includes(`"${step}"`), `required step ${step} is not in the runner`);
  }
});
