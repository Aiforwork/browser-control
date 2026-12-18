import test from "node:test";
import assert from "node:assert/strict";
import { waitForNavigation, waitForFunction } from "../../lib/wait.js";

/** Fake CDP voi pageState/epoch dieu khien duoc. */
function fakeCdp({ states = [], epoch = () => 0, dialog = () => null, evalResult = null } = {}) {
  let i = 0;
  return {
    sends: [],
    getDialog: dialog,
    pageEpoch: epoch,
    async send(_tabId, method, params) {
      this.sends.push({ method, params });
      if (method === "Runtime.evaluate") {
        if (evalResult !== null) return { result: { value: evalResult } };
        const s = states[Math.min(i++, states.length - 1)] ?? { readyState: "complete", url: "" };
        return { result: { value: s } };
      }
      return {};
    },
  };
}

test("does NOT accept the outgoing document as a completed navigation", async () => {
  const cdp = fakeCdp({
    states: [{ readyState: "complete", url: "https://old.test/", title: "", visibility: "visible" }],
  });
  const r = await waitForNavigation(cdp, 1, {
    epochBefore: 0,
    targetUrl: "https://new.test/",
    timeoutMs: 150,
    pollMs: 20,
  });
  assert.equal(r.timedOut, true);
  assert.equal(r.navigated, false);
  assert.equal(r.urlMatched, false);
});

test("accepts when the main-frame epoch advances", async () => {
  let epoch = 0;
  const cdp = fakeCdp({
    epoch: () => epoch,
    states: [{ readyState: "complete", url: "https://new.test/" }],
  });
  setTimeout(() => (epoch = 1), 40);
  const r = await waitForNavigation(cdp, 1, {
    epochBefore: 0,
    // URL khac dich => chi epoch moi lam no hop le.
    targetUrl: "https://elsewhere.test/",
    timeoutMs: 1000,
    pollMs: 10,
  });
  assert.equal(r.timedOut, undefined);
  assert.equal(r.navigated, true);
  assert.ok(r.waitedMs >= 30);
});

test("accepts an exact URL match even if the epoch event was missed", async () => {
  const cdp = fakeCdp({
    states: [{ readyState: "complete", url: "https://new.test/path" }],
  });
  const r = await waitForNavigation(cdp, 1, {
    epochBefore: 0,
    targetUrl: "https://new.test/path",
    timeoutMs: 300,
    pollMs: 10,
  });
  assert.equal(r.timedOut, undefined);
  assert.equal(r.urlMatched, true);
});

test("treats a trailing slash as the same URL", async () => {
  const cdp = fakeCdp({ states: [{ readyState: "complete", url: "https://new.test/" }] });
  const r = await waitForNavigation(cdp, 1, {
    targetUrl: "https://new.test",
    timeoutMs: 200,
    pollMs: 10,
  });
  assert.equal(r.urlMatched, true);
});

test("stops early when a JavaScript dialog blocks the load", async () => {
  const cdp = fakeCdp({ dialog: () => ({ type: "alert", message: "hi" }) });
  const r = await waitForNavigation(cdp, 1, { targetUrl: "https://x.test/", timeoutMs: 500 });
  assert.equal(r.dialogOpen, true);
});

test("surfaces Chrome's connection error document as a failed navigation", async () => {
  const cdp = fakeCdp({
    states: [{ readyState: "complete", url: "chrome-error://chromewebdata/", title: "This site can’t be reached" }],
  });
  const r = await waitForNavigation(cdp, 1, {
    epochBefore: 0,
    targetUrl: "http://127.0.0.1:5197/",
    timeoutMs: 200,
    pollMs: 10,
  });
  assert.equal(r.failed, true);
  assert.equal(r.failureCode, "CONNECTION_ERROR_PAGE");
  assert.equal(r.failureReason, "browser_error_page");
  assert.notEqual(r.navigated, true);
});

test("waitUntil=none returns immediately", async () => {
  const cdp = fakeCdp();
  const r = await waitForNavigation(cdp, 1, { waitUntil: "none" });
  assert.equal(r.skipped, true);
  assert.equal(r.waitedMs, 0);
});

test("waitForFunction returns the elapsed time measured in the page", async () => {
  const cdp = fakeCdp({ evalResult: { ok: true, value: { id: 7 }, elapsedMs: 1234 } });
  const r = await waitForFunction(cdp, 1, "() => true", { timeoutMs: 5000 });
  assert.equal(r.elapsedMs, 1234);
  assert.deepEqual(r.value, { id: 7 });
  const sent = cdp.sends.find((s) => s.method === "Runtime.evaluate");
  assert.equal(sent.params.awaitPromise, true, "must use one in-page promise, not extension polling");
});

test("waitForFunction timeout is E_TIMEOUT with a hint", async () => {
  const cdp = fakeCdp({ evalResult: { ok: false, timeout: true, elapsedMs: 5000, lastError: "x" } });
  await assert.rejects(
    () => waitForFunction(cdp, 1, "() => false", { timeoutMs: 5000 }),
    (e) => e.code === "E_TIMEOUT" && e.details.elapsedMs === 5000,
  );
});
