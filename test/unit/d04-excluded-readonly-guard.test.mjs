// D04 closure: the five ref-bearing tools recorded as EXCLUDED are excluded because they
// cannot mutate the ref's document, not because they were inconvenient. That claim was
// prose in docs/ERROR-REGISTRY.md; this file makes it executable.
//
// If someone later gives one of these tools a write path, the corresponding row starts
// failing and the exclusion must be revisited. That is the point: an EXCLUDED row that
// nothing checks is indistinguishable from a forgotten one.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("../../lib/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");

// Markers that would make a handler able to change page state. Kept deliberately small and
// literal so a reviewer can argue with each entry rather than with a regex.
const WRITE_MARKERS = [
  ["Input.dispatchMouseEvent", /Input\.dispatchMouseEvent/],
  ["Input.dispatchKeyEvent", /Input\.dispatchKeyEvent/],
  ["Input.insertText", /Input\.insertText/],
  ["Input.imeSetComposition", /Input\.imeSetComposition/],
  ["DOM.setFileInputFiles", /DOM\.setFileInputFiles/],
  ["DOM.focus", /"DOM\.focus"/],
  ["Page.navigate", /"Page\.navigate"/],
  ["clickElement helper", /dom\.clickElement\(|_b\.clickElement\(/],
  ["setNativeValue helper", /setNativeValue\(/],
  ["setFieldValue helper", /setFieldValue\(/],
  ["focusElement helper", /focusElement\(/],
];

// The one helper `assert` uses, and the only DOM operations its body performs. If the body
// ever grows a write, this assertion is what catches it.
const ASSERT_BODY_READS_ONLY = [
  "getBoundingClientRect",
  "getComputedStyle",
  "getAttribute",
];

function handlerBody(file, tool) {
  const src = readFileSync(join(ROOT, file), "utf8");
  const i = src.indexOf(`TOOLS.set("${tool}"`);
  assert.ok(i >= 0, `${tool} must be registered in ${file}`);
  const next = src.indexOf('TOOLS.set("', i + 10);
  return src.slice(i, next > 0 ? next : i + 8000);
}

const EXCLUDED = [
  ["assert", "tools-assert.js"],
  ["read_text", "tools/inspect.js"],
  ["highlight", "tools-extras.js"],
  ["media", "tools-actions.js"],
  ["scroll", "tools/scroll.js"],
];

for (const [tool, file] of EXCLUDED) {
  test(`EXCLUDED ${tool}: handler carries no page-mutating primitive`, () => {
    const body = handlerBody(file, tool);
    const found = WRITE_MARKERS.filter(([, re]) => re.test(body)).map(([name]) => name);
    assert.deepEqual(
      found,
      [],
      `${tool} was excluded because it cannot mutate, but now uses: ${found.join(", ")}. ` +
        "Revisit its D04 row: an EXCLUDED classification is void once the tool can write.",
    );
  });
}

test("EXCLUDED assert: its runOnElement body only reads from the element", () => {
  const src = readFileSync(join(ROOT, "tools-assert.js"), "utf8");
  const builder = /function g\(attribute[\s\S]{0,900}?\}/.exec(src)?.[0];
  assert.ok(builder, "the body builder g(attribute) must still exist; the exclusion depends on what it does");

  for (const read of ASSERT_BODY_READS_ONLY) {
    assert.ok(builder.includes(read), `the builder must still be reading via ${read}`);
  }

  const writes = [".click(", ".value=", ".focus(", "dispatchEvent", "setSelectionRange", "scrollIntoView"]
    .filter((w) => builder.includes(w));
  assert.deepEqual(writes, [], `assert's element body must not write, but now contains: ${writes.join(", ")}`);
});
