// Screenshot redaction (T47) — khong can Chrome that: FakeCdp tra loi
// Runtime.evaluate nhu trang that va ghi lai thu tu mask -> capture -> restore.

import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";
import {
  DEFAULT_SENSITIVE_SELECTORS,
  MAX_MASK_SELECTORS,
  normalizeMaskSelectors,
  sensitiveSelectors,
} from "../../lib/mask.js";

const IMAGE = Buffer.from("fake-image-bytes").toString("base64");

function makeCdp(opts = {}) {
  let captures = 0;
  const cdp = new FakeCdp(async (tabId, method, params) => {
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      if (expr.includes("const marked = new Set()")) {
        if (opts.maskError) throw new Error(opts.maskError);
        return {
          result: {
            value: {
              count: opts.maskCount ?? 0,
              matched: opts.maskCount ?? 0,
              unverified: opts.maskUnverified ?? 0,
            },
          },
        };
      }
      if (expr.includes("data-oc-mask-tokens")) {
        if (opts.restoreError) throw new Error(opts.restoreError);
        return { result: { value: { restored: true } } };
      }
      return { result: { value: true } };
    }
    if (method === "Page.captureScreenshot") {
      captures++;
      if (opts.capture) return opts.capture(captures);
      return { data: IMAGE };
    }
    return {};
  });
  cdp.captureCount = () => captures;
  return cdp;
}

function setup(opts = {}) {
  const mock = createChromeMock({
    tabs: [{ id: 1, title: "A", url: "https://a.test/", active: true, windowId: 10 }],
  });
  const cdp = makeCdp(opts);
  registerTools({}, cdp, { store: new SnapshotStore(), getConfig: () => ({ allowRawCdp: true }) });
  return {
    mock,
    cdp,
    call: (args = {}) => TOOLS.get("screenshot")({ tabId: 1, ...args }),
  };
}

const maskCalls = (cdp) =>
  cdp.callsOf("Runtime.evaluate").filter((c) => String(c.params?.expression).includes("const marked = new Set()"));
const restoreCalls = (cdp) =>
  cdp
    .callsOf("Runtime.evaluate")
    .filter(
      (c) =>
        String(c.params?.expression).includes("data-oc-mask-tokens") &&
        !String(c.params?.expression).includes("const marked = new Set()"),
    );

test("screenshot applies the default sensitive selectors and reports unique count", async () => {
  const { cdp, call } = setup({ maskCount: 3 });
  const res = await call();

  assert.equal(res.data.redacted, true);
  assert.equal(res.data.redactedCount, 3);
  assert.match(res.text, /\[redacted\] Da an 3 phan tu nhay cam/);
  assert.ok(res.data.base64.length > 0);

  const applied = maskCalls(cdp);
  assert.equal(applied.length, 1, "one mask evaluation before capture");
  const expr = String(applied[0].params.expression);
  assert.ok(expr.includes("input[type="), "password input");
  assert.ok(expr.includes("[autocomplete^="), "credit-card autocomplete");
  assert.ok(expr.includes("data-sensitive"), "explicit data-sensitive hook");
  assert.equal((expr.match(/data-sensitive/g) ?? []).length, 1, "no duplicate selectors");
});

test("redactSensitive:false opts out of the mask entirely", async () => {
  const { cdp, call } = setup({ maskCount: 3 });
  const res = await call({ redactSensitive: false });

  assert.equal(res.data.redacted, false);
  assert.equal(res.data.redactedCount, 0);
  assert.equal(maskCalls(cdp).length, 0);
  assert.equal(restoreCalls(cdp).length, 0);
  assert.ok(res.data.base64.length > 0);
  assert.doesNotMatch(res.text, /\[redacted\]/);
});

test("extra sensitiveSelectors merge with defaults, dedupe, and cap at 20", async () => {
  assert.deepEqual(sensitiveSelectors(["#totp", DEFAULT_SENSITIVE_SELECTORS[0], "#totp", 42, "  "]), [
    ...DEFAULT_SENSITIVE_SELECTORS,
    "#totp",
  ]);
  const many = normalizeMaskSelectors(Array.from({ length: 30 }, (_, i) => `#x${i}`));
  assert.equal(many.length, MAX_MASK_SELECTORS);

  const { cdp, call } = setup({ maskCount: 5 });
  const res = await call({ sensitiveSelectors: ["#totp", "#totp", 'input[type="password"]'] });

  assert.equal(res.data.redactedCount, 5, "count comes from the page, not the selector list");
  const expr = String(maskCalls(cdp)[0].params.expression);
  assert.ok(expr.includes("#totp"), "extra selector applied");
  assert.equal((expr.match(/#totp/g) ?? []).length, 1, "deduped with defaults");
  assert.equal((expr.match(/input\[type=/g) ?? []).length, 1, "default not duplicated by an extra");
});

test("mask is applied before capture and restored afterwards in order", async () => {
  const { cdp, call } = setup({ maskCount: 2 });
  await call({});

  const sequence = cdp.calls.map((c) => {
    if (c.method === "Page.captureScreenshot") return "capture";
    const expr = String(c.params?.expression ?? "");
    if (expr.includes("const marked = new Set()")) return "mask";
    if (expr.includes("data-oc-mask-tokens")) return "restore";
    return c.method;
  });
  assert.deepEqual(sequence, ["mask", "capture", "restore"]);
});

test("restore still runs when capture fails", async () => {
  const { cdp, call } = setup({
    maskCount: 1,
    capture: () => {
      throw new Error("capture exploded");
    },
  });

  await assert.rejects(() => call(), /capture exploded/);
  assert.equal(maskCalls(cdp).length, 1);
  assert.equal(cdp.captureCount(), 1);
  assert.equal(restoreCalls(cdp).length, 1, "restore in finally");
  assert.equal(cdp.calls.at(-1).method, "Runtime.evaluate", "restore is the last CDP call");
});

test("restore covers both attempts of the clip-retry path", async () => {
  const { cdp, call } = setup({
    maskCount: 1,
    capture: (n) => {
      if (n === 1) throw new Error("clip capture failed");
      return { data: IMAGE };
    },
  });

  const res = await call({ clip: { x: 0, y: 0, width: 10, height: 10 } });
  assert.equal(cdp.captureCount(), 2);
  assert.match(res.data.warning, /da chup toan viewport/);
  assert.equal(restoreCalls(cdp).length, 1);
  const restoreIndex = cdp.calls.indexOf(restoreCalls(cdp)[0]);
  const lastCaptureIndex = cdp.calls.lastIndexOf(cdp.callsOf("Page.captureScreenshot").at(-1));
  assert.ok(restoreIndex > lastCaptureIndex, "restore happens after the retry capture");
});

test("mask evaluation error fails closed: no image is captured or returned", async () => {
  const { cdp, call } = setup({ maskError: "Runtime.evaluate blocked by the page" });

  await assert.rejects(
    () => call({}),
    (e) => e.code === "E_INTERNAL" && /nhay cam/.test(e.message) && /redaction loi/.test(e.hint),
  );
  assert.equal(cdp.callsOf("Page.captureScreenshot").length, 0, "must not capture after a failed mask");
  assert.equal(restoreCalls(cdp).length, 1, "cleanup still attempted");
});

test("B-6: mask uses !important and verifies computed visibility in the page", async () => {
  const { cdp, call } = setup({ maskCount: 1 });
  const res = await call();
  assert.equal(res.data.redacted, true);

  const expr = String(maskCalls(cdp)[0].params.expression);
  assert.match(expr, /setProperty\('visibility', 'hidden', 'important'\)/);
  assert.match(expr, /getComputedStyle\(el\)\.visibility/);
  assert.match(expr, /unverified/);
});

test("B-6: an element still visible after mask fails closed without a screenshot", async () => {
  const { cdp, call } = setup({ maskCount: 0, maskUnverified: 1 });

  await assert.rejects(
    () => call(),
    (e) => e.code === "E_INTERNAL" && /van hien sau khi mask/.test(e.message),
  );
  assert.equal(cdp.callsOf("Page.captureScreenshot").length, 0, "cannot claim redacted while visible");
  assert.equal(restoreCalls(cdp).length, 1, "partial hide is restored in finally");
});

test("B-6: restore clears the priority it set and keeps the old inline value", async () => {
  const { cdp, call } = setup({ maskCount: 1 });
  await call();
  const expr = String(restoreCalls(cdp)[0].params.expression);
  assert.match(expr, /data-oc-mask-visibility/);
  assert.match(expr, /removeProperty\('visibility'\)/);
  assert.match(expr, /setProperty\('visibility', value, priority\)/);
});

test("PNG and JPEG still return base64 and a valid size", async () => {
  const { call } = setup({ maskCount: 0 });

  const png = await call({ format: "png" });
  assert.equal(png.data.format, "png");
  assert.ok(png.data.base64.length > 0);
  assert.equal(png.data.bytes, Math.round((png.data.base64.length * 3) / 4));
  assert.ok(png.data.bytes > 0);

  const jpeg = await call({ format: "jpeg", quality: 70 });
  assert.equal(jpeg.data.format, "jpeg");
  assert.ok(jpeg.data.base64.length > 0);
  assert.equal(jpeg.data.bytes, Math.round((jpeg.data.base64.length * 3) / 4));
  assert.ok(jpeg.data.bytes > 0);
});
