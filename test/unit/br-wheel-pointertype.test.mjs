import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { buildMousePlan } from "../../lib/human/mouse.mjs";

// On real Chrome (2026-11-25) a mouseWheel event dispatched without
// pointerType:"mouse" resolved but did not scroll the page, while the same
// event with it did. lib/tools/scroll.js already sent it; the human plan
// builder did not, so wheel_tilt produced a wheel that could be ignored.
//
// These tests keep every wheel dispatch in lib/ carrying pointerType, so a new
// call site cannot silently reintroduce the silent no-op.

const ROOT = new URL("../..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");

function walk(dir, out = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (e.endsWith(".js") || e.endsWith(".mjs")) out.push(p);
  }
  return out;
}

test("BR-WHEEL-03: wheel_tilt plan carries pointerType on the wheel event", () => {
  const plan = buildMousePlan("wheel_tilt", { x: 100, y: 120, dx: 80 });
  const wheels = plan.events.filter((e) => e.type === "mouseWheel");
  assert.ok(wheels.length >= 1, "wheel_tilt must produce a wheel event");
  for (const w of wheels) {
    assert.equal(w.pointerType, "mouse", "a wheel without pointerType can be ignored by the page");
  }
});

test("BR-WHEEL-04: no wheel dispatch in lib/ is missing pointerType", () => {
  const dir = join(ROOT, "lib");
  const offenders = [];
  for (const f of walk(dir)) {
    const src = readFileSync(f, "utf8");
    src.split(/\r?\n/).forEach((line, i) => {
      if (/type:\s*["']mouseWheel["']/.test(line) && !/pointerType/.test(line)) {
        offenders.push(relative(ROOT, f).replaceAll("\\", "/") + ":" + (i + 1));
      }
    });
  }
  assert.deepEqual(offenders, [], "every mouseWheel dispatch must set pointerType");
});
