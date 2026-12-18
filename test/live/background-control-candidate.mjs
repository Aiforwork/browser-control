// Opt-in installed-candidate screening. Never imports the chrome mock/harness.
// Default: no filesystem allocation, socket, browser, or product action.
// Root first obtains inventorySource().sha256 and hashFile(import.meta.filename), then:
// node test/live/background-control-candidate.mjs --live --budget=1 \
//   --source-sha=<sha256> --runner-sha=<sha256> --chrome=<absolute executable> \
//   --repetitions=10|30 --state=inactive|inactive-focused|active-unfocused|foreground|minimized
// Foreground control additionally requires --allow-test-focus. All owned data is on D:.
// This is screening, NOT W1/W8 acceptance: no native user-input/minimized/restart proof.

import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep, win32 } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const ROOT = resolve(import.meta.dirname, "../..");
export const RUNNER = fileURLToPath(import.meta.url);
export const ANCHORS = Object.freeze(["background.js", "lib/dispatch.js", "lib/tools.js", "lib/cdp.js", "lib/policy.js", "lib/effect-fence.js", "lib/trace.js"]);
export const AUTH_FIXTURE_STATES = Object.freeze(["logged_out", "authenticated", "expired", "wrong_password", "mfa_required"]);
export const LIMITS = Object.freeze({ commandMs: 8000, startupMs: 20000, settleMs: 5000, portWaitMs: 60000, responseBytes: 2_000_000, sourceFiles: 2048, sourceBytes: 32_000_000, fileBytes: 2_000_000 });
const FIXED = ["background.js", "manifest.json", "popup.html", "popup.css", "popup.js"];
const FIXTURES = ["test/fixtures/background-control.html", "test/fixtures/background-control.mjs", "test/fixtures/extension-storage-seed.html"];
const BRIDGE_FIXTURES = ["test/fixtures/background-control.html", "test/fixtures/background-control.mjs"];
const HEX = /^[0-9a-f]{64}$/;
export const sha256 = value => createHash("sha256").update(value).digest("hex");
export const hashFile = path => sha256(readFileSync(path));

export function sourceDigest(entries) {
  return sha256(JSON.stringify(entries.map(({ path, bytes, sha256: hash }) => ({ path, bytes, sha256: hash })).sort((a, b) => a.path.localeCompare(b.path, "en"))));
}

/** lstat every component: neither source symlinks nor junctions enter a candidate. */
export function inventorySource(root = ROOT) {
  const entries = [];
  let totalBytes = 0;
  if (lstatSync(root).isSymbolicLink()) throw new Error("source-root-link-refused");
  const walk = path => {
    let parent = root;
    for (const component of path.split("/")) {
      parent = join(parent, component);
      if (lstatSync(parent).isSymbolicLink()) throw new Error(`source-link-refused:${path}`);
    }
    const absolute = join(root, path);
    const st = lstatSync(absolute);
    if (st.isSymbolicLink()) throw new Error(`source-link-refused:${path}`);
    if (st.isDirectory()) {
      for (const name of readdirSync(absolute).sort()) walk(`${path}/${name}`);
    } else if (st.isFile()) {
      totalBytes += st.size;
      if (st.size > LIMITS.fileBytes || totalBytes > LIMITS.sourceBytes || entries.length >= LIMITS.sourceFiles) throw new Error("source-budget-exceeded");
      const data = readFileSync(absolute);
      const runtimeText = data.toString("utf8").replace(/^\uFEFF/, "");
      entries.push({ path, bytes: data.length, sha256: sha256(data), runtimeSha256: sha256(runtimeText) });
    } else throw new Error(`source-type-refused:${path}`);
  };
  for (const path of [...FIXED, "lib", "icons", ...FIXTURES]) walk(path);
  entries.sort((a, b) => a.path.localeCompare(b.path, "en"));
  return { entries, sha256: sourceDigest(entries) };
}

export function isDScoped(path) {
  if (typeof path !== "string" || /[\x00-\x1f]/.test(path)) return false;
  const normalized = win32.normalize(path);
  return /^D:\\/i.test(normalized) && normalized.length > 3 && !normalized.startsWith("\\\\");
}

export function preflight(argv = [], io = { exists: existsSync, hash: hashFile, inventory: inventorySource }) {
  const refuse = reason => ({ ok: false, reason, status: "NOT_RUN", startups: 0 });
  if (!argv.includes("--live")) return refuse("missing-live-opt-in");
  const values = new Map();
  const switches = new Set(["--live", "--allow-test-focus", "--wait-for-port"]);
  for (const arg of argv) {
    if (switches.has(arg)) continue;
    const match = /^--(budget|source-sha|runner-sha|chrome|repetitions|state|scenario|work-root)=(.+)$/.exec(arg);
    if (!match || values.has(match[1])) return refuse("unknown-or-duplicate-option");
    values.set(match[1], match[2]);
  }
  if (values.get("budget") !== "1") return refuse("budget-must-be-1");
  if (!HEX.test(values.get("source-sha") ?? "") || !HEX.test(values.get("runner-sha") ?? "")) return refuse("missing-source-or-runner-pin");
  const state = values.get("state");
  if (!["foreground", "inactive", "inactive-focused", "active-unfocused", "minimized"].includes(state)) return refuse("state-must-be-explicit");
  const scenario = values.get("scenario") ?? "matrix";
  if (!["matrix", "worker-restart", "two-browsers"].includes(scenario)) return refuse("scenario-must-be-supported");
  if (["worker-restart", "two-browsers"].includes(scenario) && state !== "foreground") return refuse("scenario-requires-foreground");
  if (state === "foreground" && !argv.includes("--allow-test-focus")) return refuse("foreground-requires-focus-opt-in");
  if (state === "inactive-focused" && !argv.includes("--allow-test-focus")) return refuse("inactive-focused-requires-focus-opt-in");
  const repetitions = Number(values.get("repetitions"));
  if (![10, 30].includes(repetitions)) return refuse("repetitions-must-be-10-or-30");
  const workRoot = values.get("work-root") ?? "D:/T3Data/browser-probes";
  if (!isDScoped(workRoot)) return refuse("owned-data-must-stay-on-D");
  const chrome = values.get("chrome");
  if (!chrome || !/^[a-z]:[\\/]/i.test(chrome) || !win32.isAbsolute(chrome) || !io.exists(chrome)) return refuse("chrome-executable-missing");
  if (io.hash(RUNNER) !== values.get("runner-sha")) return refuse("runner-source-drift");
  const inventory = io.inventory(ROOT);
  if (inventory.sha256 !== values.get("source-sha")) return refuse("candidate-source-drift");
  return { ok: true, options: { chrome, workRoot, state, scenario, repetitions, waitForPort: argv.includes("--wait-for-port"), sourceSha: inventory.sha256, runnerSha: values.get("runner-sha") }, inventory };
}

/** Copy only pinned bytes, never transform or instrument production modules. */
export function stageCandidate({ root = ROOT, destination, inventory }) {
  if (existsSync(destination)) throw new Error("stage-already-exists");
  mkdirSync(destination, { recursive: false });
  for (const entry of inventory.entries) {
    if (!/^[\w./-]+$/.test(entry.path) || entry.path.split("/").includes("..")) throw new Error("invalid-stage-entry");
    const bytes = readFileSync(join(root, entry.path));
    if (bytes.length !== entry.bytes || sha256(bytes) !== entry.sha256) throw new Error(`source-changed-during-copy:${entry.path}`);
    const target = join(destination, entry.path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes, { flag: "wx" });
    chmodSync(target, 0o444);
  }
  verifyStaged(destination, inventory);
}

export function verifyStaged(destination, inventory) {
  const staged = inventorySource(destination);
  if (staged.sha256 !== inventory.sha256) throw new Error("staged-source-drift");
  return staged.sha256;
}

export function assertOwnedPath(runRoot, path) {
  const child = relative(resolve(runRoot), resolve(path));
  if (!isDScoped(runRoot) || !child || child.startsWith(`..${sep}`) || child === ".." || child.startsWith(sep) || lstatSync(path).isSymbolicLink()) throw new Error("unsafe-owned-cleanup-path");
  return true;
}

export async function bounded(promise, ms, reason) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(reason)), ms); })]).finally(() => clearTimeout(timer));
}

async function until(read, ms, reason) {
  const deadline = Date.now() + ms;
  do {
    const value = await read();
    if (value) return value;
    if (Date.now() >= deadline) break;
    await new Promise(resolveWait => setTimeout(resolveWait, 25));
  } while (true);
  throw new Error(reason);
}

/** No cleanup or second browser when the exact owned child has not settled. */
export async function settleOwnedChild({ close, exited, terminate, removeProfile, timeoutMs = LIMITS.settleMs }) {
  const result = { closeAcknowledged: false, graceful: false, forced: false, settled: false, profileRemoved: false };
  try { await bounded(Promise.resolve().then(close), timeoutMs, "browser-close-timeout"); result.closeAcknowledged = true; } catch { /* no proof of graceful shutdown */ }
  try { await bounded(exited, timeoutMs, "browser-exit-timeout"); result.graceful = true; result.settled = true; }
  catch {
    result.forced = true;
    try { await terminate(); } catch { /* do not infer settlement from kill */ }
    try { await bounded(exited, timeoutMs, "forced-browser-still-running"); result.settled = true; } catch { return result; }
  }
  // A killed parent or failed Browser.close does not prove all Chrome child work
  // settled. Retain the profile for explicit operator recovery in either case.
  if (!result.forced && result.closeAcknowledged) {
    try { await removeProfile(); result.profileRemoved = true; } catch { result.cleanupError = "profile-remove-failed"; }
  }
  return result;
}

export function createCdp(socket, { timeoutMs = LIMITS.commandMs, onEvent = () => {} } = {}) {
  const pending = new Map();
  let sequence = 0;
  socket.addEventListener("message", event => {
    if (String(event.data).length > LIMITS.responseBytes) return;
    let msg; try { msg = JSON.parse(String(event.data)); } catch { return; }
    if (msg.id !== undefined) {
      const item = pending.get(msg.id); if (!item) return;
      pending.delete(msg.id); clearTimeout(item.timer);
      if (msg.error) item.reject(new Error(`cdp:${msg.error.code}:${msg.error.message}`)); else item.resolve(msg.result ?? {});
    } else onEvent(msg);
  });
  socket.addEventListener("close", () => {
    for (const item of pending.values()) { clearTimeout(item.timer); item.reject(new Error("cdp-socket-closed")); }
    pending.clear();
  });
  return { send(method, params = {}, sessionId) {
    const id = ++sequence;
    return new Promise((resolveCall, reject) => {
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`cdp-timeout:${method}`)); }, timeoutMs);
      pending.set(id, { resolve: resolveCall, reject, timer });
      try { socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); }
      catch (error) { clearTimeout(timer); pending.delete(id); reject(error); }
    });
  }, pendingCount: () => pending.size };
}

async function verifyDefaultBridgeIsolation(cdp) {
  const target = await cdp.send("Target.createTarget", { url: "about:blank", background: true });
  if (!target?.targetId) throw new Error("loopback-isolation-probe-target-missing");
  let sessionId;
  try {
    sessionId = (await cdp.send("Target.attachToTarget", { targetId: target.targetId, flatten: true }))?.sessionId;
    if (!sessionId) throw new Error("loopback-isolation-probe-session-missing");
    await cdp.send("Runtime.enable", {}, sessionId);
    const expression = `new Promise(resolve=>{let settled=false;const finish=value=>{if(settled)return;settled=true;clearTimeout(timer);try{ws.close()}catch{};resolve(value)};let ws;try{ws=new WebSocket('ws://127.0.0.1:18760/')}catch{return 'blocked'};const timer=setTimeout(()=>finish('timeout'),900);ws.addEventListener('open',()=>finish('reachable'),{once:true});ws.addEventListener('error',()=>finish('blocked'),{once:true})})`;
    const result = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (result.exceptionDetails || result.result?.value !== "blocked") throw new Error("default-bridge-not-proven-blocked");
    return true;
  } finally {
    if (sessionId) await cdp.send("Target.detachFromTarget", { sessionId }).catch(() => {});
    await cdp.send("Target.closeTarget", { targetId: target.targetId }).catch(() => {});
  }
}

/** Ignore unrelated service workers and require the candidate background to be paused. */
export function selectPausedCandidateWorker(attachedWorkers, extensionId) {
  if (!/^[a-p]{32}$/.test(extensionId)) return null;
  const expectedUrl = `chrome-extension://${extensionId}/background.js`;
  const matches = [...attachedWorkers].filter(([, params]) =>
    params?.targetInfo?.type === "service_worker" &&
    params.targetInfo.url === expectedUrl &&
    params.waitingForDebugger === true
  );
  return matches.length === 1 ? { sessionId: matches[0][0], params: matches[0][1] } : null;
}

export function selectRestartedCandidateWorker(attachedWorkers, extensionId, previousSessionId) {
  const selected = selectPausedCandidateWorker(attachedWorkers, extensionId);
  return selected && selected.sessionId !== previousSessionId ? selected : null;
}

export function rememberCandidateWorker(attachedWorkers, sessionId, params) {
  const info = params?.targetInfo;
  if (info?.type !== "service_worker" || typeof info.url !== "string") return false;
  for (const [previousSessionId, previous] of attachedWorkers) {
    if (previousSessionId !== sessionId && previous?.targetInfo?.url === info.url) attachedWorkers.delete(previousSessionId);
  }
  attachedWorkers.set(sessionId, params);
  return true;
}

export function classifyExtensionWebSocketHandshake(rawHeaders, extensionId) {
  if (!/^[a-p]{32}$/.test(extensionId)) return "unknown";
  const origin = /^origin:\s*chrome-extension:\/\/([a-p]{32})\s*$/im.exec(String(rawHeaders ?? ""))?.[1];
  if (!origin) return "unknown";
  return origin === extensionId ? "candidate" : "other-extension";
}

export function fixtureToolCallParams(name, args = {}, clientId = "candidate-screening") {
  return { name, arguments: args, clientId: String(clientId) };
}

/** Release only the lease owned through the browser instance that acquired it. */
export async function releaseOwnedLease(call, { tabId, browserId, clientId }) {
  if (!Number.isSafeInteger(tabId) || typeof browserId !== "string" || browserId.length === 0 || typeof clientId !== "string" || clientId.length === 0) {
    throw new Error("lease-release-identity-required");
  }
  await call("tabs_lease", { tabId, action: "unlease", browser: browserId }, clientId);
  return { released: true, tabId, browserId };
}

/** Wait until the real lease registry stops returning the expired tab lease. */
export async function waitForLeaseExpiry(call, { tabId, browserId, clientId, timeoutMs = LIMITS.commandMs }) {
  if (!Number.isSafeInteger(tabId) || typeof browserId !== "string" || !browserId || typeof clientId !== "string" || !clientId) {
    throw new Error("lease-expiry-identity-required");
  }
  return until(async () => {
    const result = await call("tabs_lease", { action: "list", browser: browserId }, clientId);
    const leases = result?.data?.leases;
    if (!Array.isArray(leases)) throw new Error("lease-expiry-readback-invalid");
    return leases.some(lease => Number(lease?.tabId) === tabId) ? null : { expired: true, tabId, browserId };
  }, timeoutMs, "w5-lease-expiry-not-observed");
}

/** Wait for both the durable fence and an actually running fixture mutation. */
export async function waitForPendingMutation({ readFence, readPage, timeoutMs = LIMITS.commandMs }) {
  return until(async () => {
    const [fence, page] = await Promise.all([readFence(), readPage()]);
    if (fence?.status === "in_flight" && fence.tool === "evaluate" && page?.started === true && page?.completed === false) {
      return { fenceObserved: true, mutationPending: true };
    }
    return null;
  }, timeoutMs, "w4-inflight-mutation-barrier-timeout");
}

/** A restarted delayed mutation is only verified if its intended click happened once. */
export function assertRestartMutationPostcondition({ beforeCount, afterCount, pageState }) {
  if (!Number.isSafeInteger(beforeCount) || beforeCount < 0 ||
      !Number.isSafeInteger(afterCount) || afterCount !== beforeCount + 1 ||
      pageState?.started !== true || pageState?.completed !== true || pageState?.clicked !== true) {
    throw new Error("w4-restart-late-effect-postcondition-failed");
  }
  return { clickedExactlyOnce: true, beforeCount, afterCount };
}

/** Seed isolated extension storage from an extension-origin page before worker execution. */
export async function seedCandidateStorage({ cdp, extensionId, bridgeUrl, origin, token }) {
  if (!/^[a-p]{32}$/.test(extensionId)) throw new Error("invalid-seed-extension-id");
  const page = await cdp.send("Target.createTarget", {
    url: `chrome-extension://${extensionId}/test/fixtures/extension-storage-seed.html`,
    background: true,
  });
  if (!page?.targetId) throw new Error("seed-page-target-missing");
  let sessionId;
  try {
    const attached = await cdp.send("Target.attachToTarget", { targetId: page.targetId, flatten: true });
    sessionId = attached?.sessionId;
    if (!sessionId) throw new Error("seed-page-session-missing");
    await cdp.send("Runtime.enable", {}, sessionId);
    const expression = `(async()=>{await chrome.storage.local.set({opencodeChromeConfig:{bridgeUrl:${JSON.stringify(bridgeUrl)},token:${JSON.stringify(token)},preventFocusSteal:true,focusPolicy:'smart',autoAllowDownloads:false,traceEnabled:false},opencodeChromePolicy:{allowedOrigins:[${JSON.stringify(origin)},'file://'],denied:[],requireConfirm:[]}});const s=await chrome.storage.local.get('opencodeChromeConfig');return s.opencodeChromeConfig?.bridgeUrl===${JSON.stringify(bridgeUrl)}&&s.opencodeChromeConfig?.token===${JSON.stringify(token)}})()`;
    const result = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (result.exceptionDetails) throw new Error("seed-page-storage-evaluation-failed");
    if (result.result?.value !== true) throw new Error("seed-page-storage-readback-failed");
    return { seeded: true };
  } finally {
    try { if (sessionId) await cdp.send("Target.detachFromTarget", { sessionId }); } catch { /* closing the target also detaches */ }
    await cdp.send("Target.closeTarget", { targetId: page.targetId }).catch(() => {});
  }
}

export function verifyWorkerSources({ extensionId, loadId, scripts, inventory }) {
  if (!/^[a-p]{32}$/.test(extensionId) || extensionId !== loadId) throw new Error("extension-load-identity-mismatch");
  const actual = new Map();
  const prefix = `chrome-extension://${extensionId}/`;
  for (const script of scripts) {
    if (!script.url.startsWith(prefix)) continue;
    const path = script.url.slice(prefix.length);
    const expected = inventory.entries.find(entry => entry.path === path);
    if (!expected) throw new Error(`loaded-source-unpinned:${path}`);
    const actualHash = sha256(script.source);
    const expectedRuntimeHash = expected.runtimeSha256 ?? expected.sha256;
    if (actualHash !== expectedRuntimeHash) throw new Error(`loaded-source-mismatch:${path}:${actualHash.slice(0, 12)}:${expectedRuntimeHash.slice(0, 12)}`);
    actual.set(path, expected.sha256);
  }
  for (const path of ANCHORS) if (!actual.has(path)) throw new Error(`loaded-source-unverified:${path}`);
  return { extensionId, verifiedFiles: [...actual.keys()].sort(), anchors: [...ANCHORS], sha256: inventory.sha256 };
}

async function listen(server, port, host = "127.0.0.1") {
  await new Promise((resolveListen, reject) => {
    const failed = error => { server.off("listening", resolveListen); reject(error); };
    server.once("error", failed);
    server.once("listening", () => { server.off("error", failed); resolveListen(); });
    server.listen({ host, port, exclusive: true });
  });
  return server.address().port;
}

async function startFixtureBridge(stage, token) {
  const require = createRequire(join(ROOT, "mcp/package.json"));
  const { WebSocket } = require("ws");
  const fixtures = new Map(BRIDGE_FIXTURES.map(path => [`/${path.split("/").at(-1)}`, readFileSync(join(stage, path))]));
  const server = createServer((request, response) => {
    const path = new URL(request.url, "http://127.0.0.2").pathname;
    const body = fixtures.get(path);
    if (request.method !== "GET" || !body) { response.writeHead(404); response.end(); return; }
    response.writeHead(200, { "Content-Type": path.endsWith(".html") ? "text/html;charset=utf-8" : "text/javascript;charset=utf-8", "Cache-Control": "no-store" });
    response.end(body);
  });
  const fixturePort = await listen(server, 0, "127.0.0.2");
  const priorToken = process.env.OPENCODE_CHROME_TOKEN;
  process.env.OPENCODE_CHROME_TOKEN = token;
  let Bridge;
  try { ({ Bridge } = await import(pathToFileURL(join(ROOT, "mcp/src/bridge.js")).href)); }
  finally {
    if (priorToken === undefined) delete process.env.OPENCODE_CHROME_TOKEN;
    else process.env.OPENCODE_CHROME_TOKEN = priorToken;
  }
  const relayBridge = new Bridge();
  relayBridge.host = "127.0.0.2";
  relayBridge.port = 0;
  relayBridge.log = () => {};
  await relayBridge.startServer();
  const port = relayBridge.http.address().port;
  const relayUrl = `ws://127.0.0.2:${port}`;
  const extensionRelayUrl = `ws://127.0.0.1:${port}`;
  const relays = new Map();
  let requestSequence = 0;
  async function openRelay(label) {
    const ws = new WebSocket(relayUrl);
    const pending = new Map();
    let clientId = null;
    let readyResolve;
    const ready = new Promise(resolveReady => { readyResolve = resolveReady; });
    ws.on("error", () => {});
    ws.on("message", raw => {
      let msg; try { msg = JSON.parse(String(raw)); } catch { return; }
      if (msg.method === "bridge.welcome") { clientId = msg.params?.clientId ?? null; readyResolve(clientId); return; }
      if (msg.id === undefined) return;
      const item = pending.get(msg.id);
      if (!item) return;
      pending.delete(msg.id); clearTimeout(item.timer);
      if (msg.error) {
        const error = new Error(msg.error.message ?? "tool-error");
        error.code = msg.error.data?.code ?? msg.error.data?.details?.code ?? /\bE_[A-Z0-9_]+\b/.exec(String(msg.error.message ?? ""))?.[0];
        error.effectState = msg.error.data?.details?.effectState;
        item.reject(error);
      } else item.resolve(msg.result);
    });
    await bounded(new Promise((resolveOpen, rejectOpen) => {
      ws.once("open", resolveOpen); ws.once("error", rejectOpen);
    }), LIMITS.commandMs, "mcp-relay-open-timeout");
    ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "opencode-chrome-mcp", pid: process.pid, label } }));
    await bounded(ready, LIMITS.commandMs, "mcp-relay-welcome-timeout");
    const relay = {
      ws,
      get clientId() { return clientId; },
      call(name, args) {
        const id = ++requestSequence;
        return new Promise((resolveCall, rejectCall) => {
          const timer = setTimeout(() => { pending.delete(id); rejectCall(new Error(`tool-timeout:${name}`)); }, LIMITS.commandMs);
          pending.set(id, { resolve: resolveCall, reject: rejectCall, timer });
          try { ws.send(JSON.stringify({ jsonrpc: "2.0", id, method: "tool.call", params: { name, arguments: args, timeoutMs: LIMITS.commandMs } })); }
          catch (error) { clearTimeout(timer); pending.delete(id); rejectCall(error); }
        });
      },
    };
    relays.set(label, relay);
    return relay;
  }
  await openRelay("candidate-screening");
  return {
    origin: `http://127.0.0.1:${fixturePort}`, bridgeUrl: extensionRelayUrl,
    acceptId(id) { this.expectedId = id; },
    ready: () => relayBridge.extension?.info ?? null,
    browserInstances: () => relayBridge.browsers(),
    relayClientId: label => relays.get(label)?.clientId ?? null,
    relayClientIdsDistinct: () => new Set([...relays.values()].map(relay => relay.clientId)).size === relays.size,
    call: async (name, args, clientId = "candidate-screening") => {
      const relay = relays.get(clientId) ?? await openRelay(clientId);
      return relay.call(name, args);
    },
    async close() {
      for (const relay of relays.values()) relay.ws.close();
      await relayBridge.stop();
      if (server.listening) await new Promise(resolveClose => server.close(resolveClose));
    },
  };
}

export function classifyObservation({ action, before, after, error, expectedValue, stateBefore, stateAfter, toolResultValid = true }) {
  const focusStable = stateBefore.activeId === stateAfter.activeId && stateBefore.windowFocused === stateAfter.windowFocused;
  const changed = before.clickCount !== after.clickCount || before.fieldLength !== after.fieldLength || before.fieldValue !== after.fieldValue || before.nested !== after.nested || before.pageY !== after.pageY || before.url !== after.url || before.eventCount !== after.eventCount;
  if (!focusStable) return { status: "inconclusive", reason: "chrome-tab-or-window-focus-changed" };
  if (error) {
    if (error.code === "E_TAB_BACKGROUND" && !changed) return { status: "refused", reason: error.code };
    return { status: "inconclusive", reason: changed ? "error-with-observed-effect" : error.code ?? "transport-or-tool-error" };
  }
  if (!toolResultValid) return { status: "inconclusive", reason: "tool-response-not-verified" };
  const matched = action === "click" ? after.clickCount === before.clickCount + 1
    : action === "type" ? after.fieldValue === expectedValue
    : action === "scroll" ? after.nested > before.nested || after.pageY > before.pageY
    : action === "navigate" ? after.url === expectedValue
    : action === "snapshot" ? Boolean(after.ready) : false;
  return { status: matched ? "supported" : "inconclusive", reason: matched ? "fixture-postcondition-observed" : "postcondition-not-observed" };
}

export function classifyMissingFileNavigation({ observed = {}, responseText = "" } = {}) {
  const rawFailureCode = String(observed.failureCode ?? "");
  const failureCode = ["net::ERR_FILE_NOT_FOUND", "CONNECTION_ERROR_PAGE"].includes(rawFailureCode) ? rawFailureCode : null;
  const fileUrl = String(observed.url ?? "");
  const title = String(observed.title ?? "").toLowerCase();
  const text = String(responseText).toLowerCase();
  const outcome = {
    failed: observed.failed === true,
    failureCode,
    failureReason: typeof observed.failureReason === "string" && /^[a-z_]{1,48}$/.test(observed.failureReason) ? observed.failureReason : null,
    timedOut: observed.timedOut === true,
    loaded: observed.loaded === true,
    urlKind: fileUrl.startsWith("chrome-error:") ? "chrome-error" : fileUrl.startsWith("file:") ? "file" : "other",
    titleKind: /file not found|could not be found|no such file/i.test(title) ? "file-missing" : /this site can.?t be reached|connection refused/i.test(title) ? "site-unreachable" : /error|failed/i.test(title) ? "error" : title ? "other" : "empty",
    replyKind: / failed:/.test(text) ? "failure" : /^(opened|reused)\b/.test(text) ? "success" : "other",
  };
  if (outcome.failed && outcome.replyKind === "failure" && failureCode) {
    return { status: "SCREENED", ...outcome, localPathRecorded: false };
  }
  return { status: "INCONCLUSIVE", reason: "missing-file-navigation-outcome-not-preserved", observed: outcome };
}

export function matchesRequestedWindowState(state, observed) {
  if (!observed || typeof observed !== "object") return false;
  const normal = observed.windowState === "normal";
  switch (state) {
    case "foreground": return observed.targetActive === true && observed.windowFocused === true && normal;
    case "inactive": return observed.targetActive === false && observed.windowFocused === false && normal;
    case "inactive-focused": return observed.targetActive === false && observed.windowFocused === true && normal;
    case "active-unfocused": return observed.targetActive === true && observed.windowFocused === false && normal;
    case "minimized": return observed.targetActive === true && observed.windowFocused === false && observed.windowState === "minimized";
    default: return false;
  }
}
export const shouldRunLocalFileProbe = state => state === "foreground";

async function runScreen({ options, bridge, workerEval, defaultAttempts, record, filePermission }) {
  const fixture = `${bridge.origin}/background-control.html`;
  const focused = options.state === "foreground" || options.state === "inactive-focused";
  const tabs = await workerEval(`(async()=>{const w=await chrome.windows.create({url:${JSON.stringify(fixture)},focused:${focused}});const first=w.tabs[0];${["inactive", "inactive-focused"].includes(options.state) ? `const target=await chrome.tabs.create({windowId:w.id,url:${JSON.stringify(fixture)},active:false});` : "const target=first;"}${options.state === "minimized" ? `await chrome.windows.update(w.id,{state:"minimized"});` : ""}return {tabId:target.id,windowId:w.id};})()`);
  const state = () => workerEval(`(async()=>{const t=await chrome.tabs.get(${tabs.tabId});const w=await chrome.windows.get(t.windowId);const a=await chrome.tabs.query({windowId:w.id,active:true});return {activeId:a[0]?.id,windowFocused:w.focused,targetActive:t.active,windowState:w.state};})()`);
  const initial = await state();
  if (!matchesRequestedWindowState(options.state, initial)) throw new Error(`${options.state}-control-not-established`);
  const readTab = targetTabId => workerEval(`(async()=>{const r=await chrome.debugger.sendCommand({tabId:${Number(targetTabId)}},"Runtime.evaluate",{expression:"(()=>{const s=globalThis.__backgroundFixture?.snapshot();const f=globalThis.__backgroundFixture?.readField('plain-input',{includeValue:true});const b=document.querySelector('#scroll-box').getBoundingClientRect();return {ready:!!s,runId:s?.runId,submitCount:s?.submitCount,ackCount:s?.ackCount,pendingSubmits:s?.pendingSubmits,acknowledgementId:s?.navigation?.acknowledgementId,clickCount:s?.clickCount,eventCount:s?.eventCount,fieldLength:f?.length,fieldValue:f?.value,nested:s?.scroll?.nested,pageY:s?.scroll?.y,url:location.href,authState:s?.authState??null,authFlow:s?.authFlow??null,scrollBox:{x:b.x,y:b.y,width:b.width,height:b.height},events:s?.events}})()",returnByValue:true});if(r.exceptionDetails)throw new Error('fixture-readback-failed');return r.result.value;})()`);
  const read = () => readTab(tabs.tabId);
  // The actual production snapshot attaches chrome.debugger; no host CDP page session.
  await bridge.call("snapshot", { tabId: tabs.tabId, maxNodes: 10 });
  await until(async () => (await read())?.ready, LIMITS.commandMs, "fixture-not-ready");
  const cases = [];
  let firstInconclusive = null;
  const beforeContent = await read();
  let leaseOwned = false;
  let w5Stage = "lease-acquire";
  try {
    const lease = await bridge.call("tabs_lease", { tabId: tabs.tabId, action: "lease", ttlMs: 60000, confirm: true }, "w5-owner");
    leaseOwned = true;
    if (!bridge.relayClientId?.("w5-owner") || lease?.data?.clientId !== bridge.relayClientId("w5-owner")) throw new Error("w5-lease-owner-readback-mismatch");
    w5Stage = "contender-action";
    let contenderError = null;
    try { await bridge.call("click", { tabId: tabs.tabId, selector: "#click-target" }, "w5-contender"); }
    catch (error) { contenderError = error; }
    const afterContender = await read();
    if (contenderError?.code !== "E_TAB_LEASED" || afterContender.clickCount !== beforeContent.clickCount) throw new Error("w5-contender-was-not-blocked-before-effect");
    w5Stage = "owner-action";
    await bridge.call("click", { tabId: tabs.tabId, selector: "#click-target" }, "w5-owner");
    const afterOwner = await read();
    if (afterOwner.clickCount !== beforeContent.clickCount + 1) throw new Error("w5-owner-action-postcondition-missing");
    if (!bridge.relayClientIdsDistinct?.()) throw new Error("w5-relay-client-identities-not-distinct");
    cases.push({ group: "W5", scenario: "two-independent-mcp-sockets-same-tab", status: "supported", relayClientIdentitiesDistinct: true, contenderCode: contenderError.code, wrongClientEffects: 0, ownerClickObserved: true, separateBrowserInstances: false });
  } catch (error) {
    const code = String(error?.code ?? /\bE_[A-Z0-9_]+\b/.exec(String(error?.message ?? ""))?.[0] ?? "");
    throw new Error(`w5-${w5Stage}:${/^(E_[A-Z0-9_]+)$/.test(code) ? code : "unmapped"}`);
  } finally {
    if (leaseOwned) await bridge.call("tabs_lease", { tabId: tabs.tabId, action: "unlease", confirm: true }, "w5-owner").catch(() => {});
  }
  let w2 = { status: "not-tested", reason: shouldRunLocalFileProbe(options.state) ? "file-permission-unavailable" : "foreground-only-to-preserve-window-state" };
  let w2PolicyDenial = { status: "not-tested", reason: "foreground-local-file-probe-not-run" };
  let w2MissingFile = { status: "not-tested", reason: "foreground-local-file-probe-not-run" };
  // Local-file type verification deliberately focuses its own target. Keep it
  // in the foreground control run so it cannot invalidate a background row.
  if (filePermission === true && shouldRunLocalFileProbe(options.state)) {
    let fileTabId = null;
    let missingFileTabId = null;
    try {
      const fileUrl = pathToFileURL(join(ROOT, "test/fixtures/background-control.html")).href;
      const opened = await bridge.call("tabs_open", { url: fileUrl, newTab: true, active: true, focusWindow: true, waitUntil: "load", timeoutMs: 5000, confirm: true }, "w2-file-access");
      fileTabId = Number(opened?.data?.tabId);
      if (!Number.isSafeInteger(fileTabId) || opened?.data?.failed) throw new Error("w2-file-open-failed");
      const policy = await workerEval("(async()=>{const s=await chrome.storage.local.get('opencodeChromePolicy');return s.opencodeChromePolicy??null})()", "w2-file-policy-readback");
      if (!policy || !Array.isArray(policy.allowedOrigins) || !policy.allowedOrigins.includes("file://")) {
        w2PolicyDenial = { status: "INCONCLUSIVE", reason: "file-allowlist-not-present-in-test-profile" };
      } else {
        const deniedPolicy = { ...policy, allowedOrigins: policy.allowedOrigins.filter(origin => origin !== "file://") };
        try {
          await workerEval(`chrome.storage.local.set({opencodeChromePolicy:${JSON.stringify(deniedPolicy)}})`, "w2-file-policy-deny");
          let denial = null;
          try { await bridge.call("snapshot", { tabId: fileTabId, maxNodes: 20 }, "w2-file-policy-denial"); }
          catch (error) { denial = error; }
          if (denial?.code !== "E_POLICY_DENIED") {
            w2PolicyDenial = { status: "INCONCLUSIVE", reason: "local-file-read-was-not-denied-by-policy" };
          } else {
            w2PolicyDenial = { status: "SCREENED", code: "E_POLICY_DENIED", effectState: denial?.details?.effectState ?? null, stage: denial?.details?.stage ?? null, localPathRecorded: false };
          }
        } finally {
          await workerEval(`chrome.storage.local.set({opencodeChromePolicy:${JSON.stringify(policy)}})`, "w2-file-policy-restore");
        }
      }
      const snapshot = await bridge.call("snapshot", { tabId: fileTabId, maxNodes: 20 }, "w2-file-access");
      if (!/Background control fixture/i.test(String(snapshot?.text ?? ""))) throw new Error("w2-file-snapshot-missing");
      const fileBefore = await until(async () => { const value = await readTab(fileTabId).catch(() => null); return value?.ready && value.url?.startsWith("file:") ? value : null; }, LIMITS.startupMs, "w2-file-dom-not-ready");
      await bridge.call("click", { tabId: fileTabId, selector: "#click-target" }, "w2-file-access");
      await bridge.call("type", { tabId: fileTabId, selector: "#plain-input", text: "local-file-dummy", clear: true, confirm: true }, "w2-file-access");
      const fileAfter = await readTab(fileTabId);
      if (fileAfter.clickCount !== fileBefore.clickCount + 1 || fileAfter.fieldValue !== "local-file-dummy") throw new Error("w2-file-dom-input-readback-mismatch");
      w2 = { status: "SCREENED", permissionReadback: true, open: true, snapshot: true, clickReadback: true, typeReadback: true, localPathRecorded: false };
      const missingUrl = pathToFileURL(join(ROOT, "test/fixtures/w2-file-does-not-exist.html")).href;
      try {
        const missing = await bridge.call("tabs_open", { url: missingUrl, newTab: true, active: true, focusWindow: true, waitUntil: "load", timeoutMs: 5000, confirm: true }, "w2-missing-file");
        missingFileTabId = Number(missing?.data?.tabId);
        w2MissingFile = classifyMissingFileNavigation({ observed: missing?.data ?? {}, responseText: missing?.text ?? "" });
      } catch (error) {
        const code = String(error?.code ?? "");
        w2MissingFile = { status: "INCONCLUSIVE", reason: /^(E_[A-Z0-9_]+)$/.test(code) ? code : "missing-file-call-failed" };
      }
    } catch (error) {
      w2 = { status: "INCONCLUSIVE", permissionReadback: true, reason: /^(E_[A-Z0-9_]+)$/.test(String(error?.code ?? "")) ? error.code : "file-open-or-postcondition-failed" };
      if (!firstInconclusive) firstInconclusive = "w2-file-live-probe-inconclusive";
    } finally {
      const disposableFileTabs = [fileTabId, missingFileTabId].filter(Number.isSafeInteger);
      if (disposableFileTabs.length) {
        await workerEval(`(async()=>{await Promise.all(${JSON.stringify(disposableFileTabs)}.map(id=>chrome.tabs.remove(id).catch(()=>{})));await chrome.tabs.update(${tabs.tabId},{active:true}).catch(()=>{});await chrome.windows.update(${tabs.windowId},{focused:true}).catch(()=>{});return true})()`).catch(() => {});
      }
    }
  }
  if (w2.status === "not-tested" && filePermission !== true) w2 = { status: "blocked-permission", permissionReadback: filePermission, needsUserAction: true };
  cases.push({ group: "W2", scenario: "permitted-local-html-open-snapshot-click-type", ...w2 });
  cases.push({ group: "W2", scenario: "local-file-read-without-file-allowlist", ...w2PolicyDenial });
  cases.push({ group: "W2", scenario: "missing-local-file-navigation-outcome", ...w2MissingFile });
  for (const authState of AUTH_FIXTURE_STATES) {
    const expression = `(()=>{const select=document.querySelector('#auth-state');if(!select)throw new Error('dummy-auth-select-missing');select.value=${JSON.stringify(authState)};select.dispatchEvent(new Event('change',{bubbles:true}));return document.querySelector('#auth-result')?.textContent??''})()`;
      try { await bridge.call("evaluate", { tabId: tabs.tabId, expression, confirm: true, redactSecrets: true, timeoutMs: 5000 }, "w7-auth-flow"); }
    catch (error) { throw new Error(`w7-tool:${authState}:${/^(E_[A-Z0-9_]+)$/.test(String(error?.code ?? "")) ? error.code : "unexpected"}`); }
    const observed = await read();
    if (observed.authState !== authState) throw new Error(`w7-fixture-state-readback-failed:${authState}`);
    cases.push({ group: "W7", scenario: "dummy-auth-state-transition", authState, status: "observed", providerLogin: false, secretsSubmitted: false });
  }
    let w7Stage = "redirect-click";
    try {
      await bridge.call("click", { tabId: tabs.tabId, selector: "#auth-start" }, "w7-auth-flow");
      w7Stage = "redirect-readback";
    const mfa = await until(async () => { const value = await read(); return value?.authState === "mfa_required" ? value : null; }, LIMITS.commandMs, "w7-dummy-redirect-to-mfa-timeout");
    if (new URL(mfa.url).searchParams.get("auth") !== "mfa" || mfa.authFlow?.stage !== "mfa_required") throw new Error("w7-dummy-redirect-readback-mismatch");
    cases.push({ group: "W7", scenario: "same-origin-dummy-redirect-to-mfa", status: "observed", destination: "dummy-mfa-page", credentials: false });
    let handoff = null;
      w7Stage = "user-handoff-wait";
      try { await bridge.call("wait_for", { tabId: tabs.tabId, mfaResolved: true, timeoutMs: 350, pollMs: 40 }, "w7-auth-flow"); }
    catch (error) { handoff = error; }
    const paused = await read();
    if (handoff?.code !== "E_TIMEOUT" || paused?.authState !== "mfa_required") throw new Error("w7-mfa-handoff-did-not-pause");
    cases.push({ group: "W7", scenario: "mfa-wait-pauses-for-user", status: "observed", waitCode: handoff.code, fixtureStatePreserved: true, credentials: false });
    let reconciliation = null;
      w7Stage = "fence-reconcile-baseline";
      try { await bridge.call("tabs_lease", { tabId: tabs.tabId, action: "reconcile_effect", confirm: true, timeoutMs: 1000 }, "w7-auth-flow"); }
    catch (error) { reconciliation = error; }
    if (reconciliation?.code !== "E_ACTION_UNCERTAIN") throw new Error("w7-mfa-timeout-fence-not-preserved");
      const postSettlement = await bridge.call("snapshot", { tabId: tabs.tabId, maxNodes: 10 }, "w7-auth-flow");
      w7Stage = "fence-reconcile-second-snapshot";
      await bridge.call("snapshot", { tabId: tabs.tabId, maxNodes: 10 }, "w7-auth-flow");
    if (!Number.isSafeInteger(postSettlement?.data?.generation)) throw new Error("w7-mfa-reconciliation-generation-missing");
      const reconciled = await bridge.call("tabs_lease", { tabId: tabs.tabId, action: "reconcile_effect", confirm: true, timeoutMs: 1000, observedGeneration: postSettlement.data.generation }, "w7-auth-flow");
    if (reconciled?.data?.cleared !== true) throw new Error("w7-mfa-fence-reconciliation-failed");
    cases.push({ group: "W7", scenario: "mfa-timeout-reconcile-before-user-resume", status: "observed", fenceClearedAfterTwoPostSettlementSnapshots: true });
      w7Stage = "mfa-user-completion-click";
      await bridge.call("click", { tabId: tabs.tabId, selector: "#auth-complete-mfa" }, "w7-auth-flow");
      w7Stage = "resume-readback";
      const resumed = await until(async () => { const value = await read().catch(() => null); return value?.authState === "authenticated" && value?.authFlow?.checkpointVerified === true ? value : null; }, LIMITS.startupMs, "w7-dummy-mfa-resume-timeout");
    if (new URL(resumed.url).searchParams.get("auth") !== "resume" || resumed.authFlow?.stage !== "resumed") throw new Error("w7-dummy-resume-readback-mismatch");
      w7Stage = "resume-tool-verification";
      const verified = await bridge.call("wait_for", { tabId: tabs.tabId, mfaResolved: true, timeoutMs: 2500, pollMs: 40 }, "w7-auth-flow");
    if (verified?.data?.value?.state !== "authenticated") throw new Error("w7-resume-tool-verification-mismatch");
    cases.push({ group: "W7", scenario: "dummy-mfa-handoff-resume", status: "observed", checkpointVerified: true, sameFixtureIdentity: true, providerLogin: false, secretsSubmitted: false });
    // The handoff lease protects only the user-controlled MFA pause. Release
    // it before the W1 action matrix so later actions are not blocked by W7.
    await bridge.call("tabs_lease", { tabId: tabs.tabId, action: "unlease" }, "w7-auth-flow");
  } catch (error) {
      if (w7Stage === "resume-readback") {
        const final = await read().catch(() => null);
        const authState = ["logged_out", "authenticated", "expired", "wrong_password", "mfa_required"].includes(final?.authState) ? final.authState : "unreadable";
        const authStage = ["idle", "mfa_required", "resumed", "resume_rejected", "handoff_unavailable"].includes(final?.authFlow?.stage) ? final.authFlow.stage : "unknown";
        let authParam = "unknown";
        try { authParam = ["mfa", "resume"].includes(new URL(final?.url).searchParams.get("auth")) ? new URL(final.url).searchParams.get("auth") : "none"; } catch {}
        throw new Error(`w7-resume-observed-${authState}-${authStage}-${authParam}-${final?.authFlow?.checkpointVerified === true}`);
      }
      throw new Error(`w7-${w7Stage}:${/^(E_[A-Z0-9_]+)$/.test(String(error?.code ?? "")) ? error.code : "unexpected"}`);
  }
  if (options.state === "foreground") {
    await workerEval(`(async()=>{await chrome.windows.update(${tabs.windowId},{focused:true});await chrome.tabs.update(${tabs.tabId},{active:true});return true})()`);
    await until(async () => {
      const observed = await state();
      return matchesRequestedWindowState(options.state, observed) ? observed : null;
    }, LIMITS.commandMs, "foreground-control-not-restored-before-submit");
  }
  const afterSetup = await state();
  if (!matchesRequestedWindowState(options.state, afterSetup)) {
    firstInconclusive = "requested-window-state-not-preserved-by-prechecks";
    cases.push({ group: "W1", scenario: "requested-state-after-prechecks", status: "inconclusive", reason: firstInconclusive });
    record({ phase: "observed", group: "W1", scenario: "requested-state-after-prechecks", status: "inconclusive", reason: firstInconclusive, chrome: afterSetup });
    return { state: options.state, tabId: tabs.tabId, cases, status: "INCONCLUSIVE", reason: firstInconclusive, w2, w5: { status: "SCREENED", scope: "two independent MCP WebSocket client connections through the real bridge to one isolated candidate browser", independentConnections: true, separateBrowserInstances: false }, w7: { status: "SCREENED", scope: "dummy auth states plus same-origin redirect, MFA handoff and checkpoint resume", realProviderLogin: false, credentialsSubmitted: false } };
  }
  if (options.scenario === "matrix") actions: for (const action of ["snapshot", "click", "type", "scroll", "navigate"]) {
    for (let iteration = 0; iteration < options.repetitions; iteration++) {
      if (defaultAttempts() > 0) throw new Error("default-bridge-traffic-observed");
      const before = await read(), stateBefore = await state();
      if (!matchesRequestedWindowState(options.state, stateBefore)) {
        firstInconclusive = "requested-window-state-not-established-before-action";
        const observed = { action, iteration, status: "inconclusive", reason: firstInconclusive, chrome: stateBefore };
        cases.push(observed);
        record({ phase: "observed", ...observed });
        break actions;
      }
      const text = `dummy-${iteration}`, url = `${fixture}?navigation=${iteration}`;
      const args = action === "snapshot" ? { maxNodes: 10 }
        : action === "click" ? { selector: "#click-target" }
        : action === "type" ? { selector: "#plain-input", text, clear: true }
        : action === "scroll" ? { x: Math.round(before.scrollBox.x + before.scrollBox.width / 2), y: Math.round(before.scrollBox.y + before.scrollBox.height / 2), delta_y: 35 }
        : { url, waitUntil: "load", timeoutMs: 4000 };
      const started = performance.now();
      record({ phase: "before-dispatch", action, iteration, chrome: stateBefore });
      let error = null, result = null;
      try { result = await bridge.call(action, { ...args, tabId: tabs.tabId }); } catch (caught) { error = caught; }
      if (!error && action === "navigate") await until(async () => (await read())?.ready, LIMITS.commandMs, "navigated-fixture-not-ready");
      const after = await read(), stateAfter = await state();
      const toolResultValid = action !== "snapshot" || /Background control fixture/i.test(String(result?.text ?? ""));
      const statePreserved = matchesRequestedWindowState(options.state, stateAfter);
      const verdict = statePreserved
        ? classifyObservation({ action, before, after, error, expectedValue: action === "type" ? text : url, stateBefore, stateAfter, toolResultValid })
        : { status: "inconclusive", reason: "requested-window-state-changed" };
      const observed = { action, iteration, ...verdict, elapsedMs: Math.round(performance.now() - started), chrome: stateAfter, via: ["dom", "cdp", "touch"].includes(result?.data?.via) ? result.data.via : null, hiddenFallback: result?.data?.hiddenFallback === true, fieldLength: after.fieldLength, pageY: after.pageY, nestedScrollTop: after.nested, clicks: after.clickCount, trustedClicks: after.events?.filter(event => event.type === "click" && event.isTrusted).length ?? 0 };
      cases.push(observed);
      record({ phase: "observed", ...observed });
      if (verdict.status === "inconclusive" && !firstInconclusive) firstInconclusive = verdict.reason;
      if (!statePreserved) break actions;
    }
  }
  if (options.state === "foreground" && options.scenario === "matrix") {
    await workerEval(`(async()=>{await chrome.windows.update(${tabs.windowId},{focused:true});await chrome.tabs.update(${tabs.tabId},{active:true});return true})()`);
    await until(async () => {
      const observed = await state();
      return observed.targetActive === true && observed.windowFocused === true ? observed : null;
    }, LIMITS.commandMs, "foreground-control-not-restored-before-submit");
    for (let iteration = 0; iteration < options.repetitions; iteration++) {
      const before = await read(), chromeBefore = await state();
      const missing = [
        !before?.ready && "fixture-not-ready",
        !Number.isSafeInteger(before?.runId) && "run-id-unavailable",
        !chromeBefore.targetActive && "target-not-active",
        !chromeBefore.windowFocused && "window-not-focused",
      ].filter(Boolean);
      if (missing.length) throw new Error(`w6-submit-control-state-not-established:${missing.join(",")}`);
      const expectedAck = `${before.runId}:1`;
      const started = performance.now();
      record({ phase: "before-dispatch", group: "W6", action: "exactly-once-submit", iteration, chrome: chromeBefore });
      let error = null;
      try { await bridge.call("click", { tabId: tabs.tabId, selector: "#submit-target", confirm: true }); } catch (caught) { error = caught; }
      if (error) throw new Error(`w6-submit-dispatch:${/^(E_[A-Z0-9_]+)$/.test(String(error?.code ?? "")) ? error.code : "unexpected"}`);
      const after = await until(async () => {
        const value = await read().catch(() => null);
        if (!value || value.acknowledgementId !== expectedAck || value.submitCount !== 0 || value.ackCount !== 0 || value.pendingSubmits !== 0) return null;
        try { const url = new URL(value.url); return url.searchParams.get("ack") === expectedAck ? value : null; } catch { return null; }
      }, LIMITS.startupMs, "w6-submit-acknowledgement-timeout");
      await new Promise(resolveWait => setTimeout(resolveWait, 200));
      const stable = await read();
      if (stable.acknowledgementId !== expectedAck || stable.url !== after.url) throw new Error("w6-submit-acknowledgement-was-duplicated-or-changed");
      const observation = { group: "W6", scenario: "exactly-once-submit-ack", iteration, status: "supported", acknowledgementId: expectedAck, duplicateAcknowledgement: false, elapsedMs: Math.round(performance.now() - started) };
      cases.push(observation);
      record({ phase: "observed", ...observation });
    }
  }
  return { state: options.state, tabId: tabs.tabId, cases, status: firstInconclusive ? "INCONCLUSIVE" : "SCREENED", reason: firstInconclusive ?? "bounded-fixture-screening-only", w2, w5: { status: "SCREENED", scope: "two independent MCP WebSocket client connections through the real bridge to one isolated candidate browser", independentConnections: true, separateBrowserInstances: false }, w7: { status: "SCREENED", scope: "dummy auth states plus same-origin redirect, MFA handoff and checkpoint resume", realProviderLogin: false, credentialsSubmitted: false } };
}

async function runSecondBrowserProbe({ options, runRoot, stage, bridge, extensionId, origin, token, inventory, primaryTabId, primaryWorkerEval }) {
  let primaryBrowserId = null;
  const callAt = async (phase, name, args, clientId) => {
    try { return await bridge.call(name, args, clientId); }
    catch (error) {
      const code = String(error?.code ?? /\bE_[A-Z0-9_]+\b/.exec(String(error?.message ?? ""))?.[0] ?? "unknown");
      const message = String(error?.message ?? "").replace(/[A-Za-z]:[\\/][^\s]*/g, "[local-path]").replace(/\s+/g, " ").slice(0, 100);
      const wrapped = new Error(`${phase}:${/^(E_[A-Z0-9_]+)$/.test(code) ? code : "failed"}:${message || "no-message"}`);
      wrapped.code = code;
      wrapped.effectState = error?.effectState ?? null;
      throw wrapped;
    }
  };
  const connectedBefore = bridge.browserInstances();
  if (connectedBefore.length !== 1) throw new Error("w5-second-browser-primary-count-invalid");
  primaryBrowserId = connectedBefore[0].id;
  const profile = join(runRoot, "profile-second-browser");
  mkdirSync(profile);
  const args = [`--user-data-dir=${profile}`, "--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1", "--enable-unsafe-extension-debugging", "--no-startup-window", "--no-first-run", "--no-default-browser-check", "--disable-background-networking", "--disable-component-update", "--disable-sync", "--disable-default-apps", "--metrics-recording-only", "--host-resolver-rules=MAP 127.0.0.1 127.0.0.2, MAP localhost 127.0.0.2, MAP * ~NOTFOUND, EXCLUDE 127.0.0.2"];
  const child = spawn(options.chrome, args, { windowsHide: true, stdio: "ignore" });
  let exitError = null, cdp = null, socket = null, workerSession = null, leaseOwned = false, leaseReleaseFailed = false;
  let expiringLeaseOwned = false, reacquiredLeaseOwned = false, secondaryOwnerLeaseReleaseFailed = false;
  const exited = new Promise(resolveExit => {
    child.once("exit", (code, signal) => resolveExit({ code, signal }));
    child.once("error", error => { exitError = error; if (!child.pid) resolveExit({ notSpawned: true }); });
  });
  try {
    const portFile = join(profile, "DevToolsActivePort");
    const endpoint = await until(() => {
      if (exitError || child.exitCode !== null) throw new Error("w5-second-browser-start-failed");
      if (!existsSync(portFile)) return null;
      const [port, path] = readFileSync(portFile, "utf8").trim().split(/\r?\n/);
      return /^\d+$/.test(port) && /^\/devtools\/browser\/[\w-]+$/.test(path) ? `ws://127.0.0.1:${port}${path}` : null;
    }, LIMITS.startupMs, "w5-second-browser-endpoint-timeout");
    const { WebSocket } = createRequire(join(ROOT, "mcp/package.json"))("ws");
    socket = new WebSocket(endpoint);
    await bounded(new Promise((resolveOpen, reject) => { socket.addEventListener("open", resolveOpen, { once: true }); socket.addEventListener("error", reject, { once: true }); }), LIMITS.commandMs, "w5-second-browser-cdp-connect-timeout");
    const attachedWorkers = new Map();
    const scripts = new Map();
    let secondaryDefaultBridgeAttempts = 0;
    cdp = createCdp(socket, { onEvent(msg) {
      if (msg.method === "Target.attachedToTarget" && msg.params.targetInfo?.type === "service_worker") rememberCandidateWorker(attachedWorkers, msg.params.sessionId, msg.params);
      if (msg.method === "Target.detachedFromTarget" && msg.params.sessionId) attachedWorkers.delete(msg.params.sessionId);
      if (msg.method === "Target.targetDestroyed" && msg.params.targetId) for (const [sessionId, params] of attachedWorkers) if (params.targetInfo?.targetId === msg.params.targetId) attachedWorkers.delete(sessionId);
      if (msg.method === "Debugger.scriptParsed" && msg.sessionId === workerSession) scripts.set(msg.params.scriptId, msg.params.url);
      if (msg.sessionId === workerSession && msg.method === "Network.webSocketCreated" && /:18760(?:\/|$)/.test(msg.params?.url ?? "")) secondaryDefaultBridgeAttempts++;
    } });
    await cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: "service_worker", exclude: false }] });
    const loadReceipt = await bounded(cdp.send("Extensions.loadUnpacked", { path: stage }), LIMITS.startupMs, "w5-second-browser-extension-load-timeout");
    if (loadReceipt?.id !== extensionId) throw new Error("w5-second-browser-extension-identity-mismatch");
    const selectedWorker = await until(() => selectPausedCandidateWorker(attachedWorkers, extensionId), LIMITS.startupMs, "w5-second-browser-worker-not-paused");
    workerSession = selectedWorker.sessionId;
    await cdp.send("Runtime.enable", {}, workerSession);
    await cdp.send("Debugger.enable", {}, workerSession);
    await cdp.send("Network.enable", {}, workerSession);
    const workerEval = async (expression, phase = "runtime") => {
      const result = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, workerSession);
      if (result.exceptionDetails) {
        const exceptionClass = result.exceptionDetails.exception?.className;
        throw new Error(`w5-second-browser-worker-evaluation-failed:${phase}:${/^[A-Za-z]+$/.test(exceptionClass ?? "") ? exceptionClass : "unknown"}`);
      }
      return result.result?.value;
    };
    await seedCandidateStorage({ cdp, extensionId, bridgeUrl: bridge.bridgeUrl, origin, token });
    await cdp.send("Runtime.runIfWaitingForDebugger", {}, workerSession);
    const secondBrowser = await until(() => bridge.browserInstances().find(instance => instance.id !== primaryBrowserId), LIMITS.startupMs, "w5-second-browser-not-connected");
    const distinctInstances = new Set(bridge.browserInstances().map(instance => instance.id)).size === 2;
    if (!distinctInstances) throw new Error("w5-browser-instances-not-distinct");
    const loadedScripts = await until(() => {
      const urls = [...scripts.values()];
      return ANCHORS.every(path => urls.includes(`chrome-extension://${extensionId}/${path}`)) ? [...scripts].map(([scriptId, url]) => ({ scriptId, url })) : null;
    }, LIMITS.commandMs, "w5-second-browser-sources-not-observed");
    const sourceRecords = [];
    for (const { scriptId, url } of loadedScripts) {
      if (!url.startsWith(`chrome-extension://${extensionId}/`)) continue;
      const { scriptSource } = await cdp.send("Debugger.getScriptSource", { scriptId }, workerSession);
      sourceRecords.push({ url, source: scriptSource });
    }
    const identity = verifyWorkerSources({ extensionId, loadId: loadReceipt.id, scripts: sourceRecords, inventory });
    const secondBrowserDefaultBridgeIsolation = await verifyDefaultBridgeIsolation(cdp);
    if (secondaryDefaultBridgeAttempts !== 0) throw new Error("w5-second-browser-default-bridge-traffic-observed");
    const fixture = `${origin}/background-control.html`;
    const secondTabId = await workerEval(`(async()=>{const w=await chrome.windows.create({url:${JSON.stringify(fixture)},focused:false});return w.tabs[0]?.id??null})()`, "create-window");
    if (!Number.isSafeInteger(secondTabId)) throw new Error("w5-second-browser-fixture-tab-missing");
    await until(async () => {
      const current = await workerEval(`(async()=>{const t=await chrome.tabs.get(${secondTabId});return {url:t.url,status:t.status}})()`, "wait-for-fixture-origin");
      return current?.url === fixture && current.status === "complete" ? current : null;
    }, LIMITS.startupMs, "w5-second-browser-fixture-navigation-not-settled");
    const secondarySnapshot = await callAt("w5-second-browser-snapshot", "snapshot", { tabId: secondTabId, browser: secondBrowser.id, maxNodes: 10 }, "w5-secondary-browser");
    if (!/Background control fixture/i.test(String(secondarySnapshot?.text ?? ""))) throw new Error("w5-second-browser-snapshot-missing");
    const primaryBefore = await primaryWorkerEval(`(async()=>{const r=await chrome.debugger.sendCommand({tabId:${primaryTabId}},"Runtime.evaluate",{expression:"globalThis.__backgroundFixture?.snapshot()",returnByValue:true});return r.result?.value?.clickCount??null})()`);
    const secondBefore = await workerEval(`(async()=>{const r=await chrome.debugger.sendCommand({tabId:${secondTabId}},"Runtime.evaluate",{expression:"globalThis.__backgroundFixture?.snapshot()",returnByValue:true});return r.result?.value?.clickCount??null})()`);
    if (!Number.isSafeInteger(primaryBefore) || !Number.isSafeInteger(secondBefore)) throw new Error("w5-two-browser-initial-readback-failed");
    await callAt("w5-primary-lease-acquire", "tabs_lease", { tabId: primaryTabId, action: "lease", ttlMs: 60000, confirm: true, browser: primaryBrowserId }, "w5-cross-browser-owner");
    leaseOwned = true;
    let contenderError = null, contenderResult = null;
    try { contenderResult = await callAt("w5-primary-contender", "click", { tabId: primaryTabId, selector: "#click-target", browser: primaryBrowserId }, "w5-cross-browser-contender"); }
    catch (error) { contenderError = error; }
    const primaryAfterContender = await primaryWorkerEval(`(async()=>{const r=await chrome.debugger.sendCommand({tabId:${primaryTabId}},"Runtime.evaluate",{expression:"globalThis.__backgroundFixture?.snapshot()",returnByValue:true});return r.result?.value?.clickCount??null})()`);
    const contenderText = Array.isArray(contenderResult?.content) ? contenderResult.content.map(item => String(item?.text ?? "")).join(" ") : "";
    const contenderCode = contenderError?.code ?? contenderResult?.code ?? contenderResult?.data?.code ?? contenderResult?.error?.code ?? contenderResult?.structuredContent?.code ?? /\bE_[A-Z0-9_]+\b/.exec(contenderText)?.[0] ?? null;
    const contenderDenied = contenderError?.code === "E_TAB_LEASED" || (contenderResult?.isError === true && contenderCode === "E_TAB_LEASED");
    if (!contenderDenied || primaryAfterContender !== primaryBefore) {
      const code = String(contenderCode ?? (contenderResult?.isError ? "unclassified-tool-error" : "no-error"));
      throw new Error(`w5-primary-lease-contender-was-not-isolated:${/^(E_[A-Z0-9_]+)$/.test(code) ? code : "unknown"}:${primaryAfterContender === primaryBefore ? "no-effect" : "effect-observed"}`);
    }
    await callAt("w5-second-browser-action", "click", { tabId: secondTabId, selector: "#click-target", browser: secondBrowser.id }, "w5-cross-browser-contender");
    await callAt("w5-primary-owner-action", "click", { tabId: primaryTabId, selector: "#click-target", browser: primaryBrowserId }, "w5-cross-browser-owner");
    const primaryAfter = await primaryWorkerEval(`(async()=>{const r=await chrome.debugger.sendCommand({tabId:${primaryTabId}},"Runtime.evaluate",{expression:"globalThis.__backgroundFixture?.snapshot()",returnByValue:true});return r.result?.value?.clickCount??null})()`);
    const secondAfter = await workerEval(`(async()=>{const r=await chrome.debugger.sendCommand({tabId:${secondTabId}},"Runtime.evaluate",{expression:"globalThis.__backgroundFixture?.snapshot()",returnByValue:true});return r.result?.value?.clickCount??null})()`);
    if (primaryAfter !== primaryBefore + 1 || secondAfter !== secondBefore + 1) throw new Error("w5-two-browser-postcondition-mismatch");
    let leaseExpiryAndReacquisition = null;
    try {
      await callAt("w5-expiring-lease-acquire", "tabs_lease", { tabId: secondTabId, action: "lease", ttlMs: 1000, confirm: true, browser: secondBrowser.id }, "w5-expiring-owner");
      expiringLeaseOwned = true;
      const expiryStart = await workerEval(`(async()=>{const r=await chrome.debugger.sendCommand({tabId:${secondTabId}},"Runtime.evaluate",{expression:"globalThis.__backgroundFixture?.snapshot()",returnByValue:true});return r.result?.value?.clickCount??null})()`);
      let earlyError = null, earlyResult = null;
      try { earlyResult = await callAt("w5-expiry-contender-before", "click", { tabId: secondTabId, selector: "#click-target", browser: secondBrowser.id }, "w5-reacquirer"); }
      catch (error) { earlyError = error; }
      const earlyCode = earlyError?.code ?? earlyResult?.data?.code ?? earlyResult?.code ?? null;
      const earlyDenied = earlyError?.code === "E_TAB_LEASED" || (earlyResult?.isError === true && earlyCode === "E_TAB_LEASED");
      const expiryAfterBlocked = await workerEval(`(async()=>{const r=await chrome.debugger.sendCommand({tabId:${secondTabId}},"Runtime.evaluate",{expression:"globalThis.__backgroundFixture?.snapshot()",returnByValue:true});return r.result?.value?.clickCount??null})()`);
      if (!earlyDenied || expiryAfterBlocked !== expiryStart) throw new Error("w5-expiring-lease-did-not-block-contender");
      const expired = await waitForLeaseExpiry((name, args, clientId) => bridge.call(name, args, clientId), { tabId: secondTabId, browserId: secondBrowser.id, clientId: "w5-reacquirer", timeoutMs: LIMITS.commandMs });
      expiringLeaseOwned = false;
      await callAt("w5-lease-reacquire", "tabs_lease", { tabId: secondTabId, action: "lease", ttlMs: 60000, confirm: true, browser: secondBrowser.id }, "w5-reacquirer");
      reacquiredLeaseOwned = true;
      let staleOwnerError = null, staleOwnerResult = null;
      try { staleOwnerResult = await callAt("w5-stale-owner-after-expiry", "click", { tabId: secondTabId, selector: "#click-target", browser: secondBrowser.id }, "w5-expiring-owner"); }
      catch (error) { staleOwnerError = error; }
      const staleCode = staleOwnerError?.code ?? staleOwnerResult?.data?.code ?? staleOwnerResult?.code ?? null;
      const staleOwnerDenied = staleOwnerError?.code === "E_TAB_LEASED" || (staleOwnerResult?.isError === true && staleCode === "E_TAB_LEASED");
      if (!staleOwnerDenied) throw new Error("w5-expired-owner-was-not-fenced-after-reacquire");
      await callAt("w5-reacquired-owner-action", "click", { tabId: secondTabId, selector: "#click-target", browser: secondBrowser.id }, "w5-reacquirer");
      const afterReacquire = await workerEval(`(async()=>{const r=await chrome.debugger.sendCommand({tabId:${secondTabId}},"Runtime.evaluate",{expression:"globalThis.__backgroundFixture?.snapshot()",returnByValue:true});return r.result?.value?.clickCount??null})()`);
      if (afterReacquire !== expiryStart + 1) throw new Error("w5-reacquired-owner-postcondition-failed");
      leaseExpiryAndReacquisition = { expired: expired.expired, contenderBlockedBeforeExpiry: true, reacquiredByNewOwner: true, staleOwnerBlocked: true, exactlyOneActionAfterReacquire: true };
    } finally {
      if (reacquiredLeaseOwned) {
        try { await releaseOwnedLease((name, args, clientId) => bridge.call(name, args, clientId), { tabId: secondTabId, browserId: secondBrowser.id, clientId: "w5-reacquirer" }); }
        catch { secondaryOwnerLeaseReleaseFailed = true; }
        reacquiredLeaseOwned = false;
      }
      if (expiringLeaseOwned) {
        try { await releaseOwnedLease((name, args, clientId) => bridge.call(name, args, clientId), { tabId: secondTabId, browserId: secondBrowser.id, clientId: "w5-expiring-owner" }); }
        catch { secondaryOwnerLeaseReleaseFailed = true; }
        expiringLeaseOwned = false;
      }
      if (secondaryOwnerLeaseReleaseFailed) throw new Error("w5-secondary-lease-release-failed");
    }
    return { status: "SCREENED", separateBrowserInstances: true, distinctBrowserIds: true, contenderDeniedOnLeasedPrimary: true, secondBrowserActionObserved: true, primaryOwnerActionObserved: true, wrongBrowserEffects: 0, secondBrowserSourceIdentityVerified: identity.sha256 === inventory.sha256, secondBrowserDefaultBridgeIsolation, secondBrowserDefaultBridgeAttempts: secondaryDefaultBridgeAttempts, leaseExpiryAndReacquisition };
  } finally {
    if (leaseOwned) {
      try { await releaseOwnedLease((name, args, clientId) => bridge.call(name, args, clientId), { tabId: primaryTabId, browserId: primaryBrowserId, clientId: "w5-cross-browser-owner" }); }
      catch { leaseReleaseFailed = true; }
    }
    const cleanup = await settleOwnedChild({
      close: () => cdp ? cdp.send("Browser.close") : Promise.reject(new Error("no-second-browser-session")),
      exited, terminate: () => { child.kill(); },
      removeProfile: () => { assertOwnedPath(runRoot, profile); rmSync(profile, { recursive: true, force: false }); },
    });
    if (!cleanup.settled || cleanup.forced || !cleanup.profileRemoved) throw new Error("w5-second-browser-cleanup-incomplete");
    if (leaseReleaseFailed) throw new Error("w5-primary-lease-release-failed");
    try { socket?.close(); } catch {}
  }
}

export async function main(argv = process.argv.slice(2)) {
  let gate;
  try { gate = preflight(argv); } catch { return { status: "NOT_RUN", reason: "preflight-read-failed", startups: 0 }; }
  if (!gate.ok) return gate;
  const { options, inventory } = gate;
  const report = { status: "INCONCLUSIVE", startups: 0, sourceSha: options.sourceSha, runnerSha: options.runnerSha,
    limitations: ["Not release acceptance", "No native OS focus/human input continuity", "Chrome focus is sampled before/after, not continuously", "W5 does not cover user edits during ownership or controlled-editor semantics", "W7 exercises same-origin dummy redirect/MFA/checkpoint handoff; no provider login, real credential, external MFA, popup/new-tab or full chat-turn resume", "File access is tested only on the disposable candidate profile when its permission readback is true", "Loopback resolver isolation blocks the candidate from the user's default bridge port"] };
  let bridge, child, cdp, socket, runRoot, profile, exitPromise, workerSession;
  let defaultTraffic = 0;
  let candidateExtensionId = null;
  let restartControlSession = null;
  let restartServiceWorkerVersions = [];
  try {
    mkdirSync(options.workRoot, { recursive: true });
    runRoot = mkdtempSync(join(options.workRoot, "bg-candidate-"));
    const stage = join(runRoot, "extension");
    profile = join(runRoot, "profile"); mkdirSync(profile);
    stageCandidate({ destination: stage, inventory });
    const stagedManifest = JSON.parse(readFileSync(join(stage, "manifest.json"), "utf8"));
    writeFileSync(join(runRoot, "source-receipt.json"), JSON.stringify(inventory, null, 2), { flag: "wx" });
    const token = randomBytes(24).toString("hex");
    bridge = await startFixtureBridge(stage, token);
    const args = [`--user-data-dir=${profile}`, "--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1", "--enable-unsafe-extension-debugging", "--no-startup-window", "--no-first-run", "--no-default-browser-check", "--disable-background-networking", "--disable-component-update", "--disable-sync", "--disable-default-apps", "--metrics-recording-only", "--host-resolver-rules=MAP 127.0.0.1 127.0.0.2, MAP localhost 127.0.0.2, MAP * ~NOTFOUND, EXCLUDE 127.0.0.2"];
    child = spawn(options.chrome, args, { windowsHide: true, stdio: "ignore" });
    report.startups++;
    let childError = null;
    exitPromise = new Promise(resolveExit => {
      child.once("exit", (code, signal) => resolveExit({ code, signal }));
      child.once("error", error => { childError = error; if (!child.pid) resolveExit({ notSpawned: true }); });
    });
    const portFile = join(profile, "DevToolsActivePort");
    const endpoint = await until(() => {
      if (childError || child.exitCode !== null) throw new Error("owned-browser-start-failed");
      if (!existsSync(portFile)) return null;
      const [port, path] = readFileSync(portFile, "utf8").trim().split(/\r?\n/);
      return /^\d+$/.test(port) && /^\/devtools\/browser\/[\w-]+$/.test(path) ? `ws://127.0.0.1:${port}${path}` : null;
    }, LIMITS.startupMs, "owned-browser-endpoint-timeout");
    socket = new WebSocket(endpoint);
    await bounded(new Promise((resolveOpen, reject) => { socket.addEventListener("open", resolveOpen, { once: true }); socket.addEventListener("error", reject, { once: true }); }), LIMITS.commandMs, "cdp-connect-timeout");
    const scripts = new Map();
    const attachedWorkers = new Map();
    cdp = createCdp(socket, { onEvent(msg) {
      if (msg.method === "Target.attachedToTarget" && msg.params.targetInfo?.type === "service_worker") {
        rememberCandidateWorker(attachedWorkers, msg.params.sessionId, msg.params);
      }
      if (msg.method === "Target.detachedFromTarget" && msg.params.sessionId) {
        attachedWorkers.delete(msg.params.sessionId);
      }
      if (msg.method === "Target.targetDestroyed" && msg.params.targetId) {
        for (const [sessionId, params] of attachedWorkers) {
          if (params.targetInfo?.targetId === msg.params.targetId) attachedWorkers.delete(sessionId);
        }
      }
      if (msg.method === "Debugger.scriptParsed" && msg.sessionId === workerSession) scripts.set(msg.params.scriptId, msg.params.url);
      if (workerSession && msg.sessionId === workerSession && msg.method === "Network.webSocketCreated" && /:18760(?:\/|$)/.test(msg.params?.url ?? "")) defaultTraffic++;
      if (msg.sessionId === restartControlSession && msg.method === "ServiceWorker.workerVersionUpdated") restartServiceWorkerVersions = msg.params?.versions ?? [];
    } });
    report.browser = await cdp.send("Browser.getVersion");
    report.defaultBridgeIsolation = await verifyDefaultBridgeIsolation(cdp);
    await cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: "service_worker", exclude: false }] });
    let loadError = null;
    const loading = cdp.send("Extensions.loadUnpacked", { path: stage }).catch(error => { loadError = error; return null; });
    const loadReceipt = await bounded(loading, LIMITS.startupMs, "extension-load-receipt-timeout");
    if (!loadReceipt?.id || loadError) throw new Error("extension-load-receipt-missing");
    candidateExtensionId = loadReceipt.id;
    const selectedWorker = await until(
      () => selectPausedCandidateWorker(attachedWorkers, loadReceipt.id),
      LIMITS.startupMs,
      "worker-not-paused-before-start"
    );
    workerSession = selectedWorker.sessionId;
    const workerInfo = selectedWorker.params;
    const extensionId = new URL(workerInfo.targetInfo.url).hostname;
    report.extraWorker = [...attachedWorkers.values()].filter(params => params.targetInfo?.url === workerInfo.targetInfo.url).length > 1;
    bridge.acceptId(extensionId);
    await cdp.send("Runtime.enable", {}, workerSession);
    await cdp.send("Debugger.enable", {}, workerSession);
    await cdp.send("Network.enable", {}, workerSession);
    const workerEval = async (expression, phase = "worker-evaluation") => {
      const result = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, workerSession);
      if (result.exceptionDetails) {
        const exceptionClass = result.exceptionDetails.exception?.className;
        throw new Error(`worker-evaluation-failed:${phase}:${/^[A-Za-z]+$/.test(exceptionClass ?? "") ? exceptionClass : "unknown"}`);
      }
      return result.result?.value;
    };
    // Set actual storage before any production JS starts; no new API/mock is installed.
    const seeded = await seedCandidateStorage({ cdp, extensionId, bridgeUrl: bridge.bridgeUrl, origin: bridge.origin, token });
    if (!seeded?.seeded || defaultTraffic) throw new Error("pre-start-config-not-proven");
    await cdp.send("Runtime.runIfWaitingForDebugger", {}, workerSession);
    const hello = await until(() => bridge.ready(), LIMITS.startupMs, "isolated-candidate-bridge-not-connected");
    if (hello.version !== stagedManifest.version) throw new Error("candidate-bridge-version-mismatch");
    const loadedScripts = [];
    for (const [scriptId, url] of scripts) {
      if (!url.startsWith(`chrome-extension://${extensionId}/`)) continue;
      const { scriptSource } = await cdp.send("Debugger.getScriptSource", { scriptId }, workerSession);
      loadedScripts.push({ url, source: scriptSource });
    }
    report.identity = verifyWorkerSources({ extensionId, loadId: loadReceipt.id, scripts: loadedScripts, inventory });
    report.filePermission = await workerEval("new Promise(resolve=>chrome.extension.isAllowedFileSchemeAccess(resolve))", "file-permission-readback");
    if (![true, false].includes(report.filePermission)) throw new Error("file-permission-readback-unknown");
    if (defaultTraffic) throw new Error("default-bridge-traffic-observed");
    report.dispatchLedger = [];
    const record = entry => {
      const safe = { sequence: report.dispatchLedger.length + 1, ...entry };
      // Only fixed action labels, numeric counters and Chrome state are written.
      // No page contents, fields, token or URL paths enter the dispatch ledger.
      writeFileSync(join(runRoot, "dispatch.ndjson"), `${JSON.stringify(safe)}\n`, { flag: "a" });
      report.dispatchLedger.push(safe);
    };
    Object.assign(report, await runScreen({ options, bridge, workerEval, filePermission: report.filePermission, defaultAttempts: () => defaultTraffic, record }));
    if (options.scenario === "two-browsers") {
      report.startups++;
      report.w5TwoBrowsers = await runSecondBrowserProbe({ options, runRoot, stage, bridge, extensionId, origin: bridge.origin, token, inventory, primaryTabId: report.tabId, primaryWorkerEval: workerEval });
      record({ phase: "observed", group: "W5", scenario: "two-independent-chrome-profiles", ...report.w5TwoBrowsers });
    } else if (options.scenario === "worker-restart") {
      const targetTabId = Number.isSafeInteger(report.tabId) ? report.tabId : null;
      if (!targetTabId) throw new Error("w4-restart-target-tab-unavailable");
      let restartStage = "initial-readback";
      report.w4 = { status: "INCONCLUSIVE", stage: restartStage };
      const oldSessionId = workerSession;
      const beforeRestart = await workerEval(`(async()=>{const t=await chrome.tabs.get(${targetTabId});const r=await chrome.debugger.sendCommand({tabId:${targetTabId}},"Runtime.evaluate",{expression:"globalThis.__backgroundFixture?.snapshot()",returnByValue:true});return {count:r.result?.value?.clickCount,url:t.url}})()`);
      if (!Number.isSafeInteger(beforeRestart?.count)) throw new Error("w4-restart-initial-readback-failed");
      restartStage = "dispatch-delayed-mutation"; report.w4.stage = restartStage;
      const mutation = bridge.call("evaluate", {
        tabId: targetTabId,
        expression: `new Promise(resolve=>{globalThis.__restartProbe={started:true,completed:false,clicked:false};setTimeout(()=>{const target=document.querySelector('#click-target');if(!target){globalThis.__restartProbe.completed=true;resolve(null);return}target.click();globalThis.__restartProbe.clicked=true;const count=globalThis.__backgroundFixture?.snapshot()?.clickCount??null;globalThis.__restartProbe.completed=true;resolve(count)},5000)})`,
        confirm: true,
        redactSecrets: true,
        timeoutMs: LIMITS.commandMs,
      }, "w4-worker-restart").then(value => ({ status: "resolved", value }), error => ({ status: "rejected", code: error?.code ?? "unknown", effectState: error?.effectState ?? null }));
      restartStage = "create-control-page"; report.w4.stage = restartStage;
      const reloadTarget = await cdp.send("Target.createTarget", { url: `chrome-extension://${candidateExtensionId}/test/fixtures/extension-storage-seed.html`, background: true });
      if (!reloadTarget?.targetId) throw new Error("w4-restart-control-page-missing");
      const reloadSession = (await cdp.send("Target.attachToTarget", { targetId: reloadTarget.targetId, flatten: true }))?.sessionId;
      if (!reloadSession) throw new Error("w4-restart-control-session-missing");
      restartControlSession = reloadSession;
      await cdp.send("Runtime.enable", {}, reloadSession);
      restartStage = "enable-service-worker-domain"; report.w4.stage = restartStage;
      await cdp.send("ServiceWorker.enable", {}, reloadSession);
      const expectedWorkerUrl = `chrome-extension://${candidateExtensionId}/background.js`;
      const currentVersion = await until(() => restartServiceWorkerVersions.find(version => version.scriptURL === expectedWorkerUrl && version.runningStatus === "running") ?? null, LIMITS.commandMs, "w4-service-worker-version-not-observed");
      const readFence = () => workerEval(`(async()=>{const key="oc_action_effect_fences_v1",raw=await chrome.storage.session.get(key);return raw?.[key]?.records?.[String(${targetTabId})]??null})()`);
      const readPage = () => workerEval(`(async()=>{const r=await chrome.debugger.sendCommand({tabId:${targetTabId}},"Runtime.evaluate",{expression:"globalThis.__restartProbe??null",returnByValue:true});return r.result?.value??null})()`);
      restartStage = "wait-inflight-barrier"; report.w4.stage = restartStage;
      const pendingBarrier = await waitForPendingMutation({ readFence, readPage, timeoutMs: LIMITS.commandMs });
      restartStage = "detach-old-worker-debugger"; report.w4.stage = restartStage;
      await cdp.send("Target.detachFromTarget", { sessionId: oldSessionId });
      attachedWorkers.delete(oldSessionId);
      restartStage = "stop-worker"; report.w4.stage = restartStage;
      const stoppedWorker = await cdp.send("ServiceWorker.stopWorker", { versionId: currentVersion.versionId }, reloadSession);
      if (!stoppedWorker || stoppedWorker.error) throw new Error("w4-restart-stop-worker-refused");
      await until(() => restartServiceWorkerVersions.some(version => version.versionId === currentVersion.versionId && version.runningStatus === "stopped"), LIMITS.commandMs, "w4-service-worker-stop-not-observed");
      const reloadResult = await cdp.send("Runtime.evaluate", { expression: "chrome.runtime.sendMessage({type:'oc:get-status'}).catch(()=>{});true", returnByValue: true }, reloadSession);
      if (reloadResult.exceptionDetails) throw new Error("w4-restart-wake-message-failed");
      restartStage = "wait-restarted-worker"; report.w4.stage = restartStage;
      const restartedWorker = await until(
        () => selectRestartedCandidateWorker(attachedWorkers, candidateExtensionId, oldSessionId),
        LIMITS.startupMs,
        "w4-service-worker-not-restarted"
      );
      workerSession = restartedWorker.sessionId;
      scripts.clear();
      await cdp.send("Runtime.enable", {}, workerSession);
      await cdp.send("Debugger.enable", {}, workerSession);
      await cdp.send("Network.enable", {}, workerSession);
      await cdp.send("Runtime.runIfWaitingForDebugger", {}, workerSession);
      restartStage = "verify-restarted-source"; report.w4.stage = restartStage;
      await until(() => {
        const urls = [...scripts.values()];
        return ANCHORS.every(path => urls.includes(`chrome-extension://${candidateExtensionId}/${path}`));
      }, LIMITS.commandMs, "w4-restarted-worker-sources-not-observed");
      const restartedSources = [];
      for (const [scriptId, url] of scripts) {
        if (!url.startsWith(`chrome-extension://${candidateExtensionId}/`)) continue;
        const { scriptSource } = await cdp.send("Debugger.getScriptSource", { scriptId }, workerSession);
        restartedSources.push({ url, source: scriptSource });
      }
      const restartIdentity = verifyWorkerSources({ extensionId: candidateExtensionId, loadId: candidateExtensionId, scripts: restartedSources, inventory });
      restartStage = "settle-mutation"; report.w4.stage = restartStage;
      await bridge.call("snapshot", { tabId: targetTabId, maxNodes: 10 }, "w4-worker-restart");
      const mutationOutcome = await bounded(mutation, LIMITS.commandMs, "w4-pending-mutation-outcome-not-settled");
      if (mutationOutcome.status !== "rejected") throw new Error("w4-restarted-mutation-did-not-report-uncertain-outcome");
      const finalPageState = await until(readPage, LIMITS.commandMs, "w4-late-mutation-postcondition-not-observed");
      const afterLateWindow = await workerEval(`(async()=>{const r=await chrome.debugger.sendCommand({tabId:${targetTabId}},"Runtime.evaluate",{expression:"globalThis.__backgroundFixture?.snapshot()",returnByValue:true});return r.result?.value?.clickCount??null})()`);
      assertRestartMutationPostcondition({ beforeCount: beforeRestart.count, afterCount: afterLateWindow, pageState: finalPageState });
      let blockedMutation = null;
      try { await bridge.call("click", { tabId: targetTabId, selector: "#click-target" }, "w4-worker-restart"); }
      catch (error) { blockedMutation = error; }
      if (blockedMutation?.code !== "E_ACTION_UNCERTAIN") throw new Error(`w4-restart-fence-not-preserved:${blockedMutation?.code ?? "no-error"}`);
      let baseline = null;
      try { await bridge.call("tabs_lease", { tabId: targetTabId, action: "reconcile_effect", confirm: true, resetAfterRestart: true, timeoutMs: 1000 }, "w4-worker-restart"); }
      catch (error) { baseline = error; }
      if (baseline?.code !== "E_ACTION_UNCERTAIN") throw new Error("w4-restart-settled-baseline-not-required");
      const firstSnapshot = await bridge.call("snapshot", { tabId: targetTabId, maxNodes: 10 }, "w4-worker-restart");
      await bridge.call("snapshot", { tabId: targetTabId, maxNodes: 10 }, "w4-worker-restart");
      if (!Number.isSafeInteger(firstSnapshot?.data?.generation)) throw new Error("w4-restart-snapshot-generation-missing");
      const reconciled = await bridge.call("tabs_lease", { tabId: targetTabId, action: "reconcile_effect", confirm: true, resetAfterRestart: true, observedGeneration: firstSnapshot.data.generation }, "w4-worker-restart");
      if (reconciled?.data?.cleared !== true) throw new Error("w4-restart-fence-reconcile-failed");
      await bridge.call("click", { tabId: targetTabId, selector: "#click-target" }, "w4-worker-restart");
      const afterRecovery = await workerEval(`(async()=>{const r=await chrome.debugger.sendCommand({tabId:${targetTabId}},"Runtime.evaluate",{expression:"globalThis.__backgroundFixture?.snapshot()",returnByValue:true});return r.result?.value?.clickCount??null})()`);
      if (afterRecovery !== afterLateWindow + 1) throw new Error("w4-restart-recovery-action-postcondition-failed");
      record({ phase: "observed", group: "W4", scenario: "service-worker-restart-during-in-flight-mutation", status: "observed", beforeCount: beforeRestart.count, afterLateWindowCount: afterLateWindow, delayedClickExactlyOnce: true, recoveryCount: afterRecovery, pendingOutcome: mutationOutcome.status, pendingError: mutationOutcome.code ?? null, pendingEffectState: mutationOutcome.effectState ?? null, durableFenceObservedBeforeStop: pendingBarrier.fenceObserved, pendingEffectObservedBeforeStop: pendingBarrier.mutationPending, serviceWorkerStopObserved: true, restartedSession: workerSession !== oldSessionId, sourceIdentityVerified: restartIdentity.sha256 === inventory.sha256, subsequentMutationBlocked: true, restartFenceReconciled: true, recoveryMutationVerified: true });
      report.w4 = { status: "SCREENED", scenario: "service-worker-restart-during-in-flight-mutation", pendingOutcome: mutationOutcome.status, pendingError: mutationOutcome.code ?? null, durableFenceObservedBeforeStop: pendingBarrier.fenceObserved, pendingEffectObservedBeforeStop: pendingBarrier.mutationPending, serviceWorkerStopObserved: true, beforeRestartCount: beforeRestart.count, afterLateWindowCount: afterLateWindow, delayedClickExactlyOnce: true, sourceIdentityVerified: restartIdentity.sha256 === inventory.sha256, subsequentMutationBlocked: true, restartFenceReconciled: true, recoveryMutationVerified: true };
      restartControlSession = null;
      await cdp.send("Target.detachFromTarget", { sessionId: reloadSession }).catch(() => {});
      await cdp.send("Target.closeTarget", { targetId: reloadTarget.targetId }).catch(() => {});
    } else {
      report.w4 = { status: "not-tested", reason: "worker-restart-scenario-not-selected" };
    }
    verifyStaged(stage, inventory);
  } catch (error) {
    report.status = "INCONCLUSIVE";
    // Fixed error reasons only; avoid logging runtime contents or local file paths.
    const failure = String(error?.message ?? "runner-failed").replace(/[A-Za-z]:[\\/][^\s]*/g, "[local-path]").slice(0, 220);
    report.reason = report.w4?.status === "INCONCLUSIVE" ? `${report.w4.stage}:${failure}` : failure;
  } finally {
    if (child) {
      report.cleanup = await settleOwnedChild({
        close: () => cdp ? cdp.send("Browser.close") : Promise.reject(new Error("no-browser-session")),
        exited: exitPromise, terminate: () => { child.kill(); },
        removeProfile: () => { assertOwnedPath(runRoot, profile); rmSync(profile, { recursive: true, force: false }); },
      });
      if (!report.cleanup.settled || report.cleanup.forced || !report.cleanup.profileRemoved) { report.status = "INCONCLUSIVE"; report.cleanupRequired = true; }
    }
    try { socket?.close(); } catch { /* owned socket only */ }
    try { await bridge?.close(); } catch { report.status = "INCONCLUSIVE"; report.cleanupRequired = true; }
    report.defaultBridgeAttempts = defaultTraffic;
    if (defaultTraffic) { report.status = "INCONCLUSIVE"; report.reason = "default-bridge-traffic-observed"; }
    if (runRoot) {
      report.artifactDirectory = runRoot;
      try { writeFileSync(join(runRoot, "report.json"), JSON.stringify(report, null, 2), { flag: "wx" }); }
      catch { report.status = "INCONCLUSIVE"; report.reason = "report-persistence-failed"; }
    }
  }
  return report;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().then(report => { console.log(JSON.stringify(report, null, 2)); if (!["NOT_RUN", "SCREENED"].includes(report.status)) process.exitCode = 1; });
}
