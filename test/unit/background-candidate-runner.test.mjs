import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import {
  ROOT, RUNNER, ANCHORS, AUTH_FIXTURE_STATES, LIMITS, sha256, sourceDigest, inventorySource, isDScoped,
  preflight, stageCandidate, verifyStaged, settleOwnedChild, createCdp,
  verifyWorkerSources, selectPausedCandidateWorker, selectRestartedCandidateWorker, rememberCandidateWorker, classifyExtensionWebSocketHandshake, fixtureToolCallParams, releaseOwnedLease, waitForLeaseExpiry, waitForPendingMutation, assertRestartMutationPostcondition, seedCandidateStorage, classifyObservation, classifyMissingFileNavigation, matchesRequestedWindowState, shouldRunLocalFileProbe, main,
} from "../live/background-control-candidate.mjs";

const pin = "a".repeat(64), runner = "b".repeat(64);
const argv = ["--live", "--budget=1", `--source-sha=${pin}`, `--runner-sha=${runner}`, "--chrome=D:/test/chrome.exe", "--state=inactive", "--repetitions=10"];
const io = { exists: () => true, hash: () => runner, inventory: () => ({ sha256: pin, entries: [] }) };

test("default preflight does not read filesystem, allocate or start Chrome", async () => {
  const noIo = new Proxy({}, { get() { throw new Error("default must not touch IO"); } });
  assert.deepEqual(preflight([], noIo), { ok: false, status: "NOT_RUN", reason: "missing-live-opt-in", startups: 0 });
  const report = await main([]);
  assert.equal(report.status, "NOT_RUN");
  assert.equal(report.startups, 0);
});

test("opt-in requires two pins, root budget, bounded repeats, state and D drive", () => {
  assert.equal(preflight(argv, io).ok, true);
  assert.equal(preflight(argv, io).options.scenario, "matrix");
  const restartOnly = [...argv, "--scenario=worker-restart"].map(arg => arg === "--state=inactive" ? "--state=foreground" : arg);
  assert.equal(preflight([...restartOnly, "--allow-test-focus"], io).options.scenario, "worker-restart");
  assert.equal(preflight([...argv, "--scenario=worker-restart"], io).reason, "scenario-requires-foreground");
  const twoBrowsers = [...argv, "--scenario=two-browsers"].map(arg => arg === "--state=inactive" ? "--state=foreground" : arg);
  assert.equal(preflight([...twoBrowsers, "--allow-test-focus"], io).options.scenario, "two-browsers");
  assert.equal(preflight([...argv, "--wait-for-port"], io).options.waitForPort, true);
  assert.equal(preflight(argv, io).options.waitForPort, false);
  for (const [needle, reason] of [["--budget=1", "budget-must-be-1"], [`--source-sha=${pin}`, "missing-source-or-runner-pin"], [`--runner-sha=${runner}`, "missing-source-or-runner-pin"], ["--state=inactive", "state-must-be-explicit"], ["--repetitions=10", "repetitions-must-be-10-or-30"]]) {
    assert.equal(preflight(argv.filter(arg => arg !== needle), io).reason, reason);
  }
  assert.equal(preflight([...argv, "--budget=1"], io).reason, "unknown-or-duplicate-option");
  assert.equal(preflight([...argv, "--work-root=C:/small-disk"], io).reason, "owned-data-must-stay-on-D");
  assert.equal(preflight([...argv, "--allow-primary-reload"], io).reason, "unknown-or-duplicate-option");
});

test("foreground control has an explicit focus opt-in; UNC executables refused", () => {
  const foreground = argv.map(arg => arg === "--state=inactive" ? "--state=foreground" : arg);
  assert.equal(preflight(foreground, io).reason, "foreground-requires-focus-opt-in");
  assert.equal(preflight([...foreground, "--allow-test-focus"], io).ok, true);
  for (const state of ["inactive", "active-unfocused", "minimized"]) {
    const candidate = argv.map(arg => arg === "--state=inactive" ? `--state=${state}` : arg);
    assert.equal(preflight(candidate, io).ok, true, state);
  }
  const inactiveFocused = argv.map(arg => arg === "--state=inactive" ? "--state=inactive-focused" : arg);
  assert.equal(preflight(inactiveFocused, io).reason, "inactive-focused-requires-focus-opt-in");
  assert.equal(preflight([...inactiveFocused, "--allow-test-focus"], io).ok, true);
  assert.equal(preflight(argv.map(arg => arg.startsWith("--chrome=") ? "--chrome=\\\\server\\share\\chrome.exe" : arg), io).reason, "chrome-executable-missing");
  assert.equal(isDScoped("D:/safe/probe"), true);
  for (const path of ["D:/", "D:relative", "C:/probe", "D:/../", "\\\\server\\D$\\probe"]) assert.equal(isDScoped(path), false, path);
});

test("requested window-state classifier requires the exact tab, focus, and minimized state", () => {
  const valid = {
    foreground: { targetActive: true, windowFocused: true, windowState: "normal" },
    inactive: { targetActive: false, windowFocused: false, windowState: "normal" },
    "inactive-focused": { targetActive: false, windowFocused: true, windowState: "normal" },
    "active-unfocused": { targetActive: true, windowFocused: false, windowState: "normal" },
    minimized: { targetActive: true, windowFocused: false, windowState: "minimized" },
  };
  for (const [state, observed] of Object.entries(valid)) assert.equal(matchesRequestedWindowState(state, observed), true, state);
  assert.equal(matchesRequestedWindowState("inactive", valid.foreground), false);
  assert.equal(matchesRequestedWindowState("minimized", { ...valid.minimized, windowState: "normal" }), false);
  assert.equal(matchesRequestedWindowState("unsupported", valid.foreground), false);
});

test("local-file open/type probe runs only in the foreground control row", () => {
  assert.equal(shouldRunLocalFileProbe("foreground"), true);
  for (const state of ["inactive", "inactive-focused", "active-unfocused", "minimized"]) {
    assert.equal(shouldRunLocalFileProbe(state), false, state);
  }
});

test("source or runner drift denies launch before staging", () => {
  assert.equal(preflight(argv, { ...io, hash: () => pin }).reason, "runner-source-drift");
  assert.equal(preflight(argv, { ...io, inventory: () => ({ sha256: runner }) }).reason, "candidate-source-drift");
});

function makeSource(t) {
  const dir = mkdtempSync(join(ROOT, "test/.candidate-runner-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const path of ["lib", "icons", "test/fixtures"]) mkdirSync(join(dir, path), { recursive: true });
  for (const path of ["background.js", "manifest.json", "popup.html", "popup.css", "popup.js", "lib/dispatch.js", "icons/icon.png", "test/fixtures/background-control.html", "test/fixtures/background-control.mjs", "test/fixtures/extension-storage-seed.html"]) writeFileSync(join(dir, path), `fixture:${path}`);
  return dir;
}

test("staging pins bytes, verifies per-file identity and detects later edits", t => {
  const source = makeSource(t), inventory = inventorySource(source);
  const destination = join(source, "staged");
  stageCandidate({ root: source, destination, inventory });
  assert.equal(verifyStaged(destination, inventory), inventory.sha256);
  assert.deepEqual(readFileSync(join(destination, "background.js")), readFileSync(join(source, "background.js")));
  assert.throws(() => stageCandidate({ root: source, destination, inventory }), /stage-already-exists/);
  const path = join(destination, "lib/dispatch.js");
  chmodSync(path, 0o666); writeFileSync(path, "changed");
  assert.throws(() => verifyStaged(destination, inventory), /staged-source-drift/);
});

test("source mutation during staging is rejected without using mixed bytes", t => {
  const source = makeSource(t), inventory = inventorySource(source);
  writeFileSync(join(source, "background.js"), "late writer");
  assert.throws(() => stageCandidate({ root: source, destination: join(source, "staged"), inventory }), /source-changed-during-copy:background.js/);
});

test("oversized candidate file refuses staging inventory before allocating its bytes", t => {
  const source = makeSource(t);
  writeFileSync(join(source, "popup.js"), Buffer.alloc(LIMITS.fileBytes + 1));
  assert.throws(() => inventorySource(source), /source-budget-exceeded/);
});

test("source digest is order-stable and changes for any byte/name drift", () => {
  const entries = [{ path: "b", bytes: 1, sha256: pin }, { path: "a", bytes: 2, sha256: runner }];
  assert.equal(sourceDigest(entries), sourceDigest([...entries].reverse()));
  assert.notEqual(sourceDigest(entries), sourceDigest([{ ...entries[0], path: "other" }, entries[1]]));
});

test("source parent junction is refused instead of traversed", t => {
  const source = makeSource(t), linked = join(source, "foreign");
  mkdirSync(linked);
  writeFileSync(join(linked, "background-control.html"), "outside");
  writeFileSync(join(linked, "background-control.mjs"), "outside");
  rmSync(join(source, "test/fixtures"), { recursive: true });
  symlinkSync(linked, join(source, "test/fixtures"), process.platform === "win32" ? "junction" : "dir");
  assert.throws(() => inventorySource(source), /source-link-refused/);
});

test("loaded MV3 module bytes and load receipt must match pinned candidate", () => {
  const id = "a".repeat(32);
  const scripts = ANCHORS.map(path => ({ url: `chrome-extension://${id}/${path}`, source: `source:${path}` }));
  const inventory = { sha256: pin, entries: ANCHORS.map((path, i) => ({ path, bytes: scripts[i].source.length, sha256: sha256(scripts[i].source) })) };
  assert.equal(verifyWorkerSources({ extensionId: id, loadId: id, scripts, inventory }).verifiedFiles.length, ANCHORS.length);
  assert.throws(() => verifyWorkerSources({ extensionId: id, loadId: "b".repeat(32), scripts, inventory }), /load-identity-mismatch/);
  assert.throws(() => verifyWorkerSources({ extensionId: id, loadId: id, scripts: scripts.slice(1), inventory }), /loaded-source-unverified:background.js/);
  assert.throws(() => verifyWorkerSources({ extensionId: id, loadId: id, scripts: [{ ...scripts[0], source: "different" }, ...scripts.slice(1)], inventory }), /loaded-source-mismatch/);
});

test("runtime source verification accounts for Chrome stripping a UTF-8 BOM", () => {
  const id = "e".repeat(32), source = "\uFEFFexport const value = 1;";
  const scripts = ANCHORS.map(path => ({ url: `chrome-extension://${id}/${path}`, source: `source:${path}` }));
  scripts[0] = { url: `chrome-extension://${id}/${ANCHORS[0]}`, source: source.replace(/^\uFEFF/, "") };
  const entries = ANCHORS.map((path, i) => {
    const runtimeText = i === 0 ? source.replace(/^\uFEFF/, "") : scripts[i].source;
    return { path, bytes: Buffer.byteLength(i === 0 ? source : scripts[i].source), sha256: sha256(i === 0 ? source : scripts[i].source), runtimeSha256: sha256(runtimeText) };
  });
  assert.equal(verifyWorkerSources({ extensionId: id, loadId: id, scripts, inventory: { sha256: pin, entries } }).verifiedFiles.length, ANCHORS.length);
});

test("cleanup waits for acknowledged close and exact child exit before removing profile", async () => {
  const order = [];
  let resolveExit;
  const exited = new Promise(resolve => { resolveExit = resolve; });
  const cleanup = settleOwnedChild({ close: () => { order.push("close"); }, exited, terminate: () => order.push("kill"), removeProfile: () => order.push("remove"), timeoutMs: 100 });
  await Promise.resolve();
  assert.deepEqual(order, ["close"]);
  resolveExit();
  const result = await cleanup;
  assert.equal(result.settled, true); assert.equal(result.forced, false); assert.equal(result.profileRemoved, true);
  assert.deepEqual(order, ["close", "remove"]);
});

test("unsettled or forcibly killed browser retains profile; kill is not settlement proof", async () => {
  let removed = 0, kills = 0;
  const result = await settleOwnedChild({ close: async () => {}, exited: new Promise(() => {}), terminate: () => { kills++; }, removeProfile: () => { removed++; }, timeoutMs: 2 });
  assert.equal(result.settled, false); assert.equal(result.forced, true); assert.equal(removed, 0); assert.equal(kills, 1);
  let settle;
  const exited = new Promise(resolve => { settle = resolve; });
  const killed = await settleOwnedChild({ close: async () => {}, exited, terminate: () => settle(), removeProfile: () => { removed++; }, timeoutMs: 2 });
  assert.equal(killed.settled, true); assert.equal(killed.profileRemoved, false); assert.equal(removed, 0);
});

test("failed close with natural exit still retains profile rather than assuming tree settled", async () => {
  const result = await settleOwnedChild({ close: () => { throw new Error("close failed"); }, exited: Promise.resolve(), terminate: () => assert.fail("already exited"), removeProfile: () => assert.fail("no close receipt"), timeoutMs: 5 });
  assert.equal(result.closeAcknowledged, false); assert.equal(result.settled, true); assert.equal(result.profileRemoved, false);
});

class Socket extends EventTarget {
  sent = [];
  send(raw) { this.sent.push(JSON.parse(raw)); }
  receive(value) { this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(value) })); }
}

test("CDP timeout removes request and ignores late replies instead of declaring completion", async () => {
  const socket = new Socket(), cdp = createCdp(socket, { timeoutMs: 2 });
  const request = cdp.send("Extensions.loadUnpacked", { path: "D:/owned/stage" });
  assert.equal(cdp.pendingCount(), 1);
  await assert.rejects(request, /cdp-timeout:Extensions.loadUnpacked/);
  assert.equal(cdp.pendingCount(), 0);
  socket.receive({ id: 1, result: { id: "a".repeat(32) } });
  assert.equal(cdp.pendingCount(), 0);
});

test("CDP rejects protocol failures and disconnects without losing request identity", async () => {
  const socket = new Socket(), cdp = createCdp(socket, { timeoutMs: 30 });
  const failed = cdp.send("Extensions.loadUnpacked");
  socket.receive({ id: 1, error: { code: -32601, message: "unsupported" } });
  await assert.rejects(failed, /cdp:-32601:unsupported/);
  const pending = cdp.send("Runtime.evaluate", {}, "worker-session");
  assert.equal(socket.sent[1].sessionId, "worker-session");
  socket.dispatchEvent(new Event("close"));
  await assert.rejects(pending, /cdp-socket-closed/);
  assert.equal(cdp.pendingCount(), 0);
});

test("candidate worker selection ignores unrelated workers and requires one paused background", () => {
  const id = "c".repeat(32), unrelated = "d".repeat(32);
  const worker = (extensionId, waitingForDebugger) => ({
    waitingForDebugger,
    targetInfo: { type: "service_worker", url: `chrome-extension://${extensionId}/background.js` },
  });
  const attached = new Map([
    ["unrelated", worker(unrelated, false)],
    ["candidate-running", worker(id, false)],
    ["candidate-paused", worker(id, true)],
  ]);
  assert.deepEqual(selectPausedCandidateWorker(attached, id), { sessionId: "candidate-paused", params: worker(id, true) });
  assert.equal(selectPausedCandidateWorker(new Map([["unrelated", worker(unrelated, true)]]), id), null);
  assert.equal(selectPausedCandidateWorker(new Map([["candidate-running", worker(id, false)]]), id), null);
  assert.equal(selectPausedCandidateWorker(new Map([["first", worker(id, true)], ["second", worker(id, true)]]), id), null);
  assert.equal(selectPausedCandidateWorker(attached, "invalid-id"), null);
  assert.deepEqual(selectRestartedCandidateWorker(attached, id, "candidate-old"), selectPausedCandidateWorker(attached, id));
  assert.equal(selectRestartedCandidateWorker(attached, id, "candidate-paused"), null);
  const replacement = worker(id, true);
  assert.equal(rememberCandidateWorker(attached, "candidate-restarted", replacement), true);
  assert.equal(attached.has("candidate-paused"), false);
  assert.deepEqual(selectRestartedCandidateWorker(attached, id, "candidate-paused"), { sessionId: "candidate-restarted", params: replacement });
});

test("sentinel attributes extension bridge attempts to the candidate ID", () => {
  const candidate = "a".repeat(32), other = "b".repeat(32);
  assert.equal(classifyExtensionWebSocketHandshake(`GET / HTTP/1.1\r\nOrigin: chrome-extension://${candidate}\r\n\r\n`, candidate), "candidate");
  assert.equal(classifyExtensionWebSocketHandshake(`GET / HTTP/1.1\r\nOrigin: chrome-extension://${other}\r\n\r\n`, candidate), "other-extension");
  assert.equal(classifyExtensionWebSocketHandshake("GET / HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n", candidate), "unknown");
});

test("fixture bridge keeps two logical W5 callers distinct and W7 states are finite", () => {
  assert.deepEqual(fixtureToolCallParams("click", { tabId: 7 }, "w5-owner"), {
    name: "click", arguments: { tabId: 7 }, clientId: "w5-owner",
  });
  assert.notEqual(fixtureToolCallParams("snapshot", {}, "w5-owner").clientId, fixtureToolCallParams("snapshot", {}, "w5-contender").clientId);
  assert.deepEqual(AUTH_FIXTURE_STATES, ["logged_out", "authenticated", "expired", "wrong_password", "mfa_required"]);
});

test("W5 lease cleanup targets the exact browser identity that acquired it", async () => {
  const calls = [];
  const result = await releaseOwnedLease(async (...args) => { calls.push(args); return { released: true }; }, {
    tabId: 17, browserId: "primary-browser-identity", clientId: "w5-owner",
  });
  assert.deepEqual(result, { released: true, tabId: 17, browserId: "primary-browser-identity" });
  assert.deepEqual(calls, [["tabs_lease", { tabId: 17, action: "unlease", browser: "primary-browser-identity" }, "w5-owner"]]);
  await assert.rejects(releaseOwnedLease(async () => assert.fail("must not dispatch"), {
    tabId: 17, browserId: "", clientId: "w5-owner",
  }), /lease-release-identity-required/);
});

test("W5 expiry waiter requires a list readback without the target lease", async () => {
  let reads = 0;
  const expired = await waitForLeaseExpiry(async (name, args, clientId) => {
    assert.equal(name, "tabs_lease");
    assert.deepEqual(args, { action: "list", browser: "second-browser" });
    assert.equal(clientId, "new-owner");
    reads++;
    return { data: { leases: reads < 2 ? [{ tabId: 9, clientId: "old-owner" }] : [] } };
  }, { tabId: 9, browserId: "second-browser", clientId: "new-owner", timeoutMs: 150 });
  assert.deepEqual(expired, { expired: true, tabId: 9, browserId: "second-browser" });
  assert.equal(reads, 2);
  await assert.rejects(waitForLeaseExpiry(async () => ({ data: { leases: {} } }), {
    tabId: 9, browserId: "second-browser", clientId: "new-owner", timeoutMs: 100,
  }), /lease-expiry-readback-invalid/);
});

test("W4 restart barrier requires persisted in-flight fence and a live unresolved page mutation", async () => {
  let reads = 0;
  const result = await waitForPendingMutation({
    timeoutMs: 200,
    readFence: async () => ({ status: "in_flight", tool: "evaluate" }),
    readPage: async () => { reads++; return reads < 2 ? { started: false, completed: false } : { started: true, completed: false }; },
  });
  assert.deepEqual(result, { fenceObserved: true, mutationPending: true });
  assert.ok(reads >= 2, "barrier must observe the page mutation, not infer it from elapsed time");
  await assert.rejects(waitForPendingMutation({ timeoutMs: 70,
    readFence: async () => ({ status: "unknown", tool: "evaluate" }),
    readPage: async () => ({ started: true, completed: false }),
  }), /w4-inflight-mutation-barrier-timeout/);
});

test("W4 restart postcondition requires the delayed click exactly once and confirmed by the fixture", () => {
  const pageState = { started: true, completed: true, clicked: true };
  assert.deepEqual(assertRestartMutationPostcondition({ beforeCount: 4, afterCount: 5, pageState }), {
    clickedExactlyOnce: true, beforeCount: 4, afterCount: 5,
  });
  for (const candidate of [
    { beforeCount: 4, afterCount: 4, pageState },
    { beforeCount: 4, afterCount: 6, pageState },
    { beforeCount: 4, afterCount: 5, pageState: { ...pageState, clicked: false } },
    { beforeCount: 4, afterCount: 5, pageState: { ...pageState, completed: false } },
    { beforeCount: -1, afterCount: 0, pageState },
  ]) assert.throws(() => assertRestartMutationPostcondition(candidate), /w4-restart-late-effect-postcondition-failed/);
});

test("W7 handoff lease is explicitly released before the W1 action matrix", () => {
  const source = readFileSync(RUNNER, "utf8");
  const release = source.indexOf('await bridge.call("tabs_lease", { tabId: tabs.tabId, action: "unlease" }, "w7-auth-flow")');
  const matrix = source.indexOf('for (const action of ["snapshot", "click", "type", "scroll", "navigate"])');
  assert.ok(release >= 0 && matrix > release, "MFA user-handoff ownership must not leak into later capability screening");
});

test("candidate configuration is seeded from an extension page before worker execution", async () => {
  const calls = [];
  const cdp = { async send(method, params, sessionId) {
    calls.push({ method, params, sessionId });
    if (method === "Target.createTarget") return { targetId: "seed-target" };
    if (method === "Target.attachToTarget") return { sessionId: "seed-session" };
    if (method === "Runtime.evaluate") return { result: { value: true } };
    return {};
  } };
  assert.deepEqual(await seedCandidateStorage({ cdp, extensionId: "a".repeat(32), bridgeUrl: "ws://127.0.0.1:44444", origin: "http://127.0.0.1:33333", token: "test-token" }), { seeded: true });
  assert.equal(calls[0].params.url, `chrome-extension://${"a".repeat(32)}/test/fixtures/extension-storage-seed.html`);
  const evaluate = calls.find(call => call.method === "Runtime.evaluate");
  assert.match(evaluate.params.expression, /opencodeChromeConfig/);
  assert.ok(evaluate.params.expression.includes("ws://127.0.0.1:44444"));
  assert.ok(calls.some(call => call.method === "Target.closeTarget" && call.params.targetId === "seed-target"));
});

test("screen verdict refuses false success, focus changes and partial effects", () => {
  const before = { ready: true, clickCount: 0, fieldLength: 0, fieldValue: "", nested: 0, url: "http://127.0.0.1/", eventCount: 0 };
  const state = { activeId: 2, windowFocused: false };
  const run = extra => classifyObservation({ action: "click", before, after: before, stateBefore: state, stateAfter: state, ...extra });
  assert.equal(run({}).status, "inconclusive");
  assert.equal(run({ after: { ...before, clickCount: 1 } }).status, "supported");
  assert.equal(run({ error: { code: "E_TAB_BACKGROUND" } }).status, "refused");
  assert.equal(run({ error: { code: "E_TAB_BACKGROUND" }, after: { ...before, eventCount: 1 } }).reason, "error-with-observed-effect");
  assert.equal(run({ action: "snapshot", toolResultValid: false }).reason, "tool-response-not-verified");
  assert.equal(run({ after: { ...before, clickCount: 1 }, stateAfter: { activeId: 1, windowFocused: true } }).reason, "chrome-tab-or-window-focus-changed");
});

test("missing local-file navigation is screened only when failure and user response agree", () => {
  const standard = classifyMissingFileNavigation({
    observed: { failed: true, failureCode: "net::ERR_FILE_NOT_FOUND", url: "file:///D:/private/missing.html", title: "File not found", loaded: false },
    responseText: "Open failed: net::ERR_FILE_NOT_FOUND",
  });
  assert.equal(standard.status, "SCREENED");
  assert.equal(standard.urlKind, "file");
  assert.equal(standard.titleKind, "file-missing");
  assert.equal(standard.localPathRecorded, false);
  assert.doesNotMatch(JSON.stringify(standard), /private|missing\.html|file:\/\//i);

  const chromeErrorPage = classifyMissingFileNavigation({
    observed: { failed: true, failureCode: "CONNECTION_ERROR_PAGE", url: "chrome-error://chromewebdata/", timedOut: false },
    responseText: "Navigation failed: CONNECTION_ERROR_PAGE",
  });
  assert.equal(chromeErrorPage.status, "SCREENED");
  assert.equal(chromeErrorPage.urlKind, "chrome-error");

  const falseSuccess = classifyMissingFileNavigation({
    observed: { failed: true, failureCode: "net::ERR_FILE_NOT_FOUND", url: "file:///D:/private/missing.html" },
    responseText: "Opened file successfully",
  });
  assert.equal(falseSuccess.status, "INCONCLUSIVE");
  assert.equal(falseSuccess.observed.replyKind, "success");
  assert.doesNotMatch(JSON.stringify(falseSuccess), /private|missing\.html|file:\/\//i);

  const unknownFailure = classifyMissingFileNavigation({
    observed: { failed: true, failureCode: "D:/private/missing.html", url: "file:///D:/private/missing.html" },
    responseText: "Open failed: unknown",
  });
  assert.equal(unknownFailure.status, "INCONCLUSIVE");
  assert.equal(unknownFailure.observed.failureCode, null);
  assert.doesNotMatch(JSON.stringify(unknownFailure), /private|missing\.html|file:\/\//i);
});

test("worker restart control is scoped to the disposable candidate profile", () => {
  const source = readFileSync(RUNNER, "utf8");
  assert.doesNotMatch(source, /from\s+["'][^"']*harness|require\(["'][^"']*harness/);
  assert.match(source, /profile = join\(runRoot, "profile"\)/);
  assert.match(source, /`--user-data-dir=\$\{profile\}`/);
  assert.match(source, /`chrome-extension:\/\/\$\{candidateExtensionId\}\/test\/fixtures\/extension-storage-seed\.html`/);
  assert.match(source, /ServiceWorker\.stopWorker/);
  assert.match(source, /waitForPendingMutation\(\{ readFence, readPage/);
  assert.match(source, /chrome\.storage\.session\.get\(key\)/);
  assert.match(source, /globalThis\.__restartProbe\.completed/);
  assert.match(source, /globalThis\.__restartProbe\.clicked/);
  assert.match(source, /assertRestartMutationPostcondition\(\{ beforeCount: beforeRestart\.count, afterCount: afterLateWindow, pageState: finalPageState \}\)/);
  assert.match(source, /chrome\.runtime\.sendMessage\(\{type:'oc:get-status'\}\)\.catch\(\(\)=>\{\}\);true/);
  assert.doesNotMatch(source, /chrome\.runtime\.sendMessage\(\{type:'oc:get-status'\}\)\.then/);
  assert.ok(source.indexOf('Target.detachFromTarget", { sessionId: oldSessionId }') < source.indexOf('ServiceWorker.stopWorker'), "release the old debugger session before stopping its worker");
  assert.match(source, /chrome\.runtime\.sendMessage\(\{type:'oc:get-status'\}\)/);
  assert.doesNotMatch(source, /--allow-primary-reload/);
});
