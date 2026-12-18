// test/live/click-identity.mjs — BR09 packaged-core adapter probe (OPT-IN, root-run only).
//
// SCOPE: the SHIPPED core, unpacked from a verified release ZIP, driven through a host
// adapter. NOT the installed extension, NOT the bridge, NOT an MCP session, NOT all of
// D04. Only the registered `click` tool with `ref` on the main frame.
//
// Default invocation refuses: status NOT_RUN, startups 0, nothing spawned, no ZIP read.
// `--live` additionally needs a root harness SHA, the artifact SHA, a clean release
// manifest whose bytes/sha match the ZIP, and --budget=1.
//
//   node test/live/click-identity.mjs
//   node test/live/click-identity.mjs --live --harness-sha=<hex> --zip-sha=<hex> --budget=1
//
// Identity changes always come from a REAL Page.navigate observed through REAL frame
// events; nothing mutates docDocs and no geometry is synthesized.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = resolve(import.meta.dirname, "../..");
const PROBE_PATH = resolve(import.meta.dirname, "click-identity.mjs");
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const LIMITS = { cmdMs: 8000, settleMs: 15000, pollMs: 20, closeMs: 2000 };
const ZIP_NAME = "opencode-browser-control-v2.43.0.zip";
const PROFILE_PREFIX = "br09-click-identity-";
const WORK_PREFIX = "br09-click-identity-work-";
// Exactly these four IDs, no extras and no duplicates, must be present and pass.
const CASE_IDS = ["unchanged-real-click", "box-interleave-stale", "post-nav-stale-ref-denied", "movement-interleave-no-press"];

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function argValue(name) {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit === undefined ? null : hit.slice(name.length + 3);
}

function withDeadline(promise, ms, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} exceeded ${ms}ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

function refuse(reason, detail = {}) {
  console.log(
    JSON.stringify({ status: "NOT_RUN", decision: "REFUSED", ran: false, startups: 0, reason, ...detail, cases: [] }, null, 2),
  );
  process.exit(0); // a refusal is a successful no-op, never a product result
}

function preflight(live) {
  if (!live) refuse("missing --live");
  if (!existsSync(CHROME)) refuse("chrome-missing", { chrome: CHROME });
  if (argValue("budget") !== "1") refuse("budget-must-be-exactly-1", { budget: argValue("budget") });
  const probeSha = argValue("harness-sha"); // pins THIS probe file (not the adapter)
  const zipSha = argValue("zip-sha");
  if (!/^[a-f0-9]{64}$/.test(String(probeSha))) refuse("missing-expected-harness-sha");
  if (!/^[a-f0-9]{64}$/.test(String(zipSha))) refuse("missing-expected-zip-sha");
  const actualProbe = sha256(readFileSync(PROBE_PATH));
  if (actualProbe !== probeSha) refuse("probe-sha-mismatch", { expected: probeSha, actual: actualProbe });
  // The adapter harness is pinned separately and recorded in evidence; it is not the
  // file the --harness-sha flag describes.
  const adapterHarnessSha256 = sha256(readFileSync(join(ROOT, "test/harness.mjs")));

  const manifestPath = join(ROOT, "dist/release-manifest.json");
  const zipPath = join(ROOT, "dist", ZIP_NAME);
  if (!existsSync(manifestPath)) refuse("release-manifest-missing", { manifest: "dist/release-manifest.json" });
  if (!existsSync(zipPath)) refuse("artifact-missing", { zip: `dist/${ZIP_NAME}` });
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch (error) {
    refuse("release-manifest-unreadable", { message: String(error?.message ?? error).slice(0, 200) });
  }
  if (manifest.zip !== ZIP_NAME) refuse("manifest-zip-name-mismatch", { manifestZip: manifest.zip, expected: ZIP_NAME });
  if (manifest.source?.dirty !== false) refuse("manifest-source-not-clean", { dirty: manifest.source?.dirty ?? null });
  if (!/^[a-f0-9]{40}$/.test(String(manifest.source?.commit ?? ""))) refuse("manifest-source-commit-missing");

  const buf = readFileSync(zipPath);
  const actual = { bytes: buf.length, sha256: sha256(buf) };
  if (manifest.bytes !== actual.bytes) refuse("manifest-bytes-drift", { manifest: manifest.bytes, actual: actual.bytes });
  if (manifest.sha256 !== actual.sha256) refuse("manifest-sha-drift", { manifest: manifest.sha256, actual: actual.sha256 });
  if (actual.sha256 !== zipSha) refuse("expected-zip-sha-mismatch", { expected: zipSha, actual: actual.sha256 });
  return { manifest, zipPath, probeSha, zipSha, adapterHarnessSha256, bytes: actual.bytes };
}

async function httpJson(url, ms = LIMITS.cmdMs) {
  const res = await fetch(url, { signal: AbortSignal.timeout(ms), headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${new URL(url).pathname}`);
  return await res.json();
}

const pageMarkup = (key) => `<!doctype html><meta charset="utf-8"><title>BR09 ${key}</title><body style="margin:0">
<main><h1>BR09 ${key}</h1><button id="target" style="position:absolute;left:0;top:0;width:200px;height:60px">Target</button><p id="hits">0</p></main>
<script>document.getElementById('target').addEventListener('click',async()=>{const r=await fetch('/count?doc=${key}',{method:'POST'});document.getElementById('hits').textContent=String((await r.json()).count);});</script></body>`;

/** Own ephemeral fixture: two documents, per-document real click counter. */
async function startFixture() {
  const counts = { a: 0, b: 0 };
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (req.method === "POST" && url.pathname === "/count") {
      const doc = url.searchParams.get("doc") === "b" ? "b" : "a";
      counts[doc] += 1;
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ doc, count: counts[doc] }));
    }
    const doc = url.pathname === "/b" ? "b" : url.pathname === "/" || url.pathname === "/a" ? "a" : null;
    if (!doc) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(pageMarkup(doc));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return { counts, a: `${origin}/a`, b: `${origin}/b`, server, close: () => new Promise((r) => server.close(r)) };
}

/** One shell command, no moves, no deletion: Expand-Archive into a pre-created container.
 *  Owned-child settlement: the PowerShell child is tracked and, on deadline, ONLY that
 *  child is terminated and awaited before any work path could be removed. */
async function unzip(zipPath, destDir, owned) {
  for (const p of [zipPath, destDir]) if (String(p).includes("'")) throw new Error("refusing quoted path");
  const child = spawn(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", `Expand-Archive -LiteralPath '${zipPath}' -DestinationPath '${destDir}' -Force`],
    { windowsHide: true, stdio: "ignore" },
  );
  // Immediate error listener: a spawn failure must not surface as an unhandled 'error'.
  let spawnError = null;
  child.on("error", (error) => {
    spawnError = error;
  });
  owned.psChild = { pid: child.pid ?? null, allocatedAt: new Date().toISOString(), terminated: false };
  const exited = new Promise((r) => child.once("exit", (code, signal) => r({ code, signal })));
  let outcome;
  try {
    outcome = await withDeadline(exited, LIMITS.cmdMs, "Expand-Archive");
  } catch (error) {
    if (spawnError) throw new Error(`Expand-Archive spawn failed: ${spawnError.message}`);
    // Deadline: terminate only this owned child, then await its own settlement.
    owned.psChild.terminated = true;
    try {
      child.kill();
    } catch {}
    const settled = await withDeadline(exited, LIMITS.cmdMs, "Expand-Archive settle").catch(() => null);
    owned.psChild.settledAfterKill = Boolean(settled);
    throw new Error(`Expand-Archive ${error.message}; owned child killed, settled=${owned.psChild.settledAfterKill}`);
  }
  owned.psChild.exitCode = outcome.code;
  owned.psChild.signalCode = outcome.signal;
  if (spawnError) throw new Error(`Expand-Archive spawn failed: ${spawnError.message}`);
  if (outcome.code !== 0) throw new Error(`Expand-Archive exit ${outcome.code}`);
}

async function main() {
  const gate = preflight(process.argv.includes("--live"));
  const startups = [];
  const startedAt = Date.now();
  const evidence = {
    scope: "packaged core via host adapter (not installed extension / not bridge / not MCP live; not all D04)",
    adapterNote: "Chrome tab 1 is the real target; the product sees tabId 1 only through chrome.* mock. No synthetic AX.",
    browser: null,
    artifact: { zip: ZIP_NAME, bytes: gate.bytes, sha256: gate.zipSha, sourceCommit: gate.manifest.source.commit },
    probeSha256: gate.probeSha,
    adapterHarnessSha256: gate.adapterHarnessSha256,
    requiredCases: CASE_IDS,
    cases: [],
  };

  const profile = mkdtempSync(join(tmpdir(), PROFILE_PREFIX));
  const work = mkdtempSync(join(tmpdir(), WORK_PREFIX));
  const unpackDir = join(work, "unpacked");
  mkdirSync(unpackDir, { recursive: true });
  const stamp = new Date().toISOString().replaceAll(":", "-").replaceAll(".", "-");
  const evidencePath = join(ROOT, "dist", `br09-click-identity-${stamp}.json`);
  const ledgerPath = join(ROOT, "dist", `br09-click-identity-${stamp}.ledger.json`);
  // Durable ownership ledger: written to disk BEFORE unzip/spawn so a parent timeout
  // still leaves exact paths + PID provenance on disk (dist/ is gitignored).
  const owned = {
    profile,
    work,
    unpackDir,
    evidence: evidencePath,
    ledger: ledgerPath,
    psChild: null,
    chromeChild: null,
    allocatedAt: new Date().toISOString(),
  };
  const flushLedger = (phase, extra = {}) => {
    const body = {
      scope: "packaged core via host adapter; not installed extension/bridge/MCP live; not all D04",
      phase,
      writtenAt: new Date().toISOString(),
      ownership: owned,
      startups,
      artifact: { zip: ZIP_NAME, bytes: gate.bytes, sha256: gate.zipSha, sourceCommit: gate.manifest.source.commit },
      probeSha256: gate.probeSha,
      adapterHarnessSha256: gate.adapterHarnessSha256,
      ...extra,
    };
    try {
      mkdirSync(join(ROOT, "dist"), { recursive: true });
      writeFileSync(ledgerPath, JSON.stringify(body, null, 2));
      return true;
    } catch {
      return false;
    }
  };
  evidence.ownership = owned;
  let ledgerAtAllocation = false;
  let ledgerWithPid = false;
  ledgerAtAllocation = flushLedger("allocated");

  let child = null;
  let socket = null;
  let fixture = null;
  const pending = new Map(); // hoisted so finally can settle it after a socket close
  try {
    await unzip(gate.zipPath, unpackDir, owned);
    flushLedger("unzipped");
    const lib = (name) => pathToFileURL(join(unpackDir, "lib", name)).href;
    if (!existsSync(join(unpackDir, "lib", "tools.js"))) throw new Error("unpacked core missing lib/tools.js");
    const { registerTools } = await import(lib("tools.js"));
    const { CdpManager } = await import(lib("cdp.js"));
    const { RpcServer } = await import(lib("rpc.js"));
    const { registerDispatcher } = await import(lib("dispatch.js"));
    const { SnapshotStore } = await import(lib("refs.js"));
    const { TabLeases } = await import(lib("leases.js"));
    const { toWireError } = await import(lib("errors.js"));
    const { createChromeMock } = await import(pathToFileURL(join(ROOT, "test/harness.mjs")).href);
    fixture = await startFixture();

    const allocation = { allocatedAt: new Date().toISOString(), pid: null, chrome: CHROME };
    startups.push(allocation); // counted at allocation, before spawn can succeed
    flushLedger("chrome-allocating");
    child = spawn(
      CHROME,
      ["--headless=new", "--no-first-run", "--no-default-browser-check", "--disable-background-networking",
        "--remote-debugging-port=0", `--user-data-dir=${profile}`, fixture.a],
      { windowsHide: true, stdio: "ignore" },
    );
    // Immediate error listener BEFORE any pid check: a failed spawn emits 'error'
    // asynchronously and would otherwise be an unhandled rejection/crash.
    let chromeSpawnError = null;
    child.on("error", (error) => {
      chromeSpawnError = error;
    });
    allocation.pid = child.pid ?? null;
    owned.chromeChild = { pid: allocation.pid, chrome: CHROME, allocatedAt: allocation.allocatedAt };
    // Durable PID provenance immediately after allocation, still before any await.
    ledgerWithPid = flushLedger("chrome-spawned");
    if (!Number.isInteger(allocation.pid)) {
      throw new Error(`chrome reported no pid${chromeSpawnError ? `: ${chromeSpawnError.message}` : ""}`);
    }

    const portFile = join(profile, "DevToolsActivePort");
    const untilPort = Date.now() + LIMITS.cmdMs;
    while (!existsSync(portFile)) {
      if (Date.now() > untilPort) throw new Error("DevToolsActivePort never appeared");
      await sleep(LIMITS.pollMs);
    }
    const port = Number(readFileSync(portFile, "utf8").split("\n")[0]);
    if (!Number.isInteger(port) || port <= 0) throw new Error("DevToolsActivePort is not a port");
    const page = (await httpJson(`http://127.0.0.1:${port}/json/list`)).find((t) => t.type === "page");
    if (!page?.webSocketDebuggerUrl) throw new Error("no page target exposed");

    const mockTab = 1;
    let mock = null;
    let seam = null; // { mode, fired, loaderBefore, loaderAfter }
    socket = new WebSocket(page.webSocketDebuggerUrl);
    await withDeadline(
      new Promise((r, j) => {
        socket.onopen = r;
        socket.onerror = () => j(new Error("page websocket error"));
      }),
      LIMITS.cmdMs,
      "ws open",
    );
    let seq = 0;
    socket.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id !== undefined) {
        const p = pending.get(msg.id);
        if (!p) return;
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message));
        else p.resolve(msg.result);
        return;
      }
      // Forward REAL page events into the harness mock so the real CdpManager tracks them.
      mock?.emitDebuggerEvent(mockTab, msg.method, msg.params ?? {}, msg.sessionId ?? null);
    };
    const realSend = (method, params = {}, timeoutMs = LIMITS.cmdMs, sessionId = null) =>
      withDeadline(
        new Promise((resolveP, rejectP) => {
          const id = ++seq;
          pending.set(id, { resolve: resolveP, reject: rejectP });
          socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
        }),
        Number(timeoutMs) || LIMITS.cmdMs,
        method,
      );
    evidence.browser = (await realSend("Browser.getVersion")).product;

    // Host adapter: only chrome.* is mocked; the mock's CDP seam stays unused. Product
    // code is the real unpacked CdpManager with rawSend redirected to real CDP.
    mock = createChromeMock({
      tabs: [{ id: mockTab, title: "BR09", url: fixture.a, active: true, windowId: 10 }],
    });
    const manager = new CdpManager({ callTimeoutMs: LIMITS.cmdMs });
    manager.init();
    const sent = [];

    // Real navigation, then wait for the REAL loader change to be observed by the manager.
    const navigateAndAwaitLoader = async (url) => {
      const active = seam ?? { mode: null, fired: false, loaderBefore: null, loaderAfter: null };
      const before = manager.docIdentity(mockTab)?.loaderId ?? null;
      if (!before) throw new Error("no proven loader before navigation");
      await realSend("Page.navigate", { url });
      const until = Date.now() + LIMITS.cmdMs;
      while (Date.now() < until) {
        const now = manager.docIdentity(mockTab)?.loaderId ?? null;
        if (now && now !== before) {
          Object.assign(active, { fired: true, loaderBefore: before, loaderAfter: now });
          return;
        }
        await sleep(LIMITS.pollMs);
      }
      throw new Error("real loader never changed");
    };

    // The intercepted read/event runs FOR REAL FIRST; the real navigation then lands
    // while the tool still awaits it, and the original result is released afterwards.
    manager.rawSend = async (tabId, method, params = {}, timeoutMs, sessionId = null) => {
      sent.push({ method, params, sessionId });
      const decl = String(params.functionDeclaration ?? "");
      const inBox = method === "Runtime.callFunctionOn" && decl.includes("getBoundingClientRect") && !decl.includes("elementsFromPoint");
      if (seam?.mode === "box" && !seam.fired && inBox) {
        const box = await realSend(method, params, timeoutMs, sessionId);
        await navigateAndAwaitLoader(fixture.b);
        return box;
      }
      if (seam?.mode === "move" && !seam.fired && method === "Input.dispatchMouseEvent" && params?.type === "mouseMoved") {
        const moved = await realSend(method, params, timeoutMs, sessionId);
        await navigateAndAwaitLoader(fixture.a);
        return moved;
      }
      return await realSend(method, params, timeoutMs, sessionId);
    };

    const rpc = new RpcServer();
    const store = new SnapshotStore();
    registerTools(rpc, manager, { store, leases: new TabLeases(), getConfig: () => ({ allowRawCdp: true }) });
    registerDispatcher(rpc, {
      getIdentity: () => ({ instanceId: "br09-packaged-core" }),
      getSnapshotGeneration: (c, t) => store.get(c, t)?.generation ?? null,
    });
    rpc.onError = (e) => toWireError(e);
    let rpcSeq = 1;
    const waiters = new Map();
    rpc.send = (msg) => {
      if (msg.id === undefined) return;
      const done = waiters.get(msg.id);
      if (!done) return;
      waiters.delete(msg.id);
      done(msg);
    };
    const call = async (name, args = {}, clientId = "c1") => {
      const id = rpcSeq++;
      const p = new Promise((r) => waiters.set(id, r));
      await rpc.handle(
        JSON.stringify({ jsonrpc: "2.0", id, method: "tool.call", params: { name, arguments: args, clientId } }),
      );
      return p;
    };
    const freshRef = async () => {
      const snap = await call("snapshot", { tabId: mockTab, frames: false, force: true });
      if (snap.error) throw new Error(`snapshot failed: ${snap.error.message}`);
      const found = /button "Target" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
      if (!found) throw new Error(`fixture button missing: ${snap.result.text.slice(0, 300)}`);
      return found;
    };

    await manager.ensureAttached(mockTab);
    await realSend("Page.enable");
    await realSend("DOM.enable");
    const ref = await freshRef();
    assert.equal(manager.docIdentity(mockTab)?.known, true, "real identity must be proven before any case");

    const inputSince = (mark) => sent.slice(mark).filter((c) => /^Input\./.test(c.method));
    const typesSince = (mark) => inputSince(mark).filter((c) => c.method === "Input.dispatchMouseEvent").map((c) => c.params?.type);
    // Poll for a counter delta instead of a fixed sleep: the page POST is real async I/O.
    const waitCountAtLeast = async (key, want) => {
      const until = Date.now() + 3000;
      while (Date.now() < until) {
        if (fixture.counts[key] >= want) return fixture.counts[key];
        await sleep(LIMITS.pollMs);
      }
      return fixture.counts[key];
    };
    const runCase = async (id, body) => {
      const entry = { id, ok: false };
      try {
        await withDeadline(body(entry), LIMITS.cmdMs, id);
        entry.ok = true;
      } catch (error) {
        entry.failure = String(error?.message ?? error).slice(0, 400);
      }
      evidence.cases.push(entry);
    };

    // CASE 1 — independent real positive: unchanged document still clicks for real.
    await runCase("unchanged-real-click", async (entry) => {
      const before = fixture.counts.a;
      const mark = sent.length;
      const res = await call("click", { tabId: mockTab, ref, human: false });
      assert.equal(res.error, undefined, `unexpected error: ${JSON.stringify(res.error)}`);
      const types = typesSince(mark);
      assert.equal(types.filter((t) => t === "mousePressed").length, 1, `presses: ${types}`);
      assert.equal(types.filter((t) => t === "mouseReleased").length, 1, `releases: ${types}`);
      entry.countDelta = (await waitCountAtLeast("a", before + 1)) - before;
      assert.equal(entry.countDelta, 1, "the fixture endpoint must observe exactly one real click");
    });

    // CASE 2 — identity changes while the box read is awaited by the click.
    await runCase("box-interleave-stale", async (entry) => {
      const mark = sent.length;
      const landedBefore = fixture.counts.b;
      const mine = (seam = { mode: "box", fired: false, loaderBefore: null, loaderAfter: null });
      const res = await call("click", { tabId: mockTab, ref, human: false });
      seam = null;
      entry.loader = { before: mine.loaderBefore, after: mine.loaderAfter };
      assert.equal(mine.fired, true, "FIXTURE: the interleave seam was never reached");
      assert.notEqual(mine.loaderAfter, mine.loaderBefore, "real loader must have changed");
      assert.ok(res.error, "a click across a real navigation must not report success");
      entry.code = res.error.data?.code ?? null;
      assert.equal(res.error.data?.code, "E_STALE_REF", `expected E_STALE_REF, got ${JSON.stringify(res.error)}`);
      assert.equal(inputSince(mark).length, 0, `no Input after the change: ${typesSince(mark)}`);
      // Safety property independent of which guard fired: nothing may land in the new doc.
      // No fixed sleep is needed; the only way a click could arrive is through Input above.
      entry.pressLandedDelta = fixture.counts.b - landedBefore;
      assert.equal(entry.pressLandedDelta, 0, "no click may land in the navigated document");
      entry.mechanism = "identity-fence-or-node-resolution (not distinguished; safety holds either way)";
    });

    // CASE 3 — after that real navigation the old ref is refused by the normal guard;
    // a fresh snapshot then proves the new document is genuinely clickable.
    await runCase("post-nav-stale-ref-denied", async (entry) => {
      const mark = sent.length;
      const res = await call("click", { tabId: mockTab, ref, human: false });
      assert.ok(res.error, "the pre-navigation ref must be refused");
      assert.equal(res.error.data?.code, "E_STALE_REF", `expected E_STALE_REF, got ${JSON.stringify(res.error)}`);
      assert.equal(inputSince(mark).length, 0, "a refused ref must not dispatch Input");
      const before = fixture.counts.b;
      const ok = await call("click", { tabId: mockTab, ref: await freshRef(), human: false });
      assert.equal(ok.error, undefined, JSON.stringify(ok.error));
      entry.positiveCountDelta = (await waitCountAtLeast("b", before + 1)) - before;
      assert.equal(entry.positiveCountDelta, 1, "the post-navigation document must still click");
    });

    // CASE 4 — identity changes after the movement but before the press.
    await runCase("movement-interleave-no-press", async (entry) => {
      const current = await freshRef();
      const before = fixture.counts.a;
      const mark = sent.length;
      const mine = (seam = { mode: "move", fired: false, loaderBefore: null, loaderAfter: null });
      const res = await call("click", { tabId: mockTab, ref: current, human: false });
      seam = null;
      entry.loader = { before: mine.loaderBefore, after: mine.loaderAfter };
      assert.equal(mine.fired, true, "FIXTURE: the movement seam was never reached");
      const types = typesSince(mark);
      entry.moved = types.filter((t) => t === "mouseMoved").length;
      assert.ok(entry.moved >= 1, `the pre-press movement must be real: ${types}`);
      assert.ok(res.error, "a press after a real identity change must not report success");
      assert.equal(res.error.data?.code, "E_STALE_REF", `expected E_STALE_REF, got ${JSON.stringify(res.error)}`);
      assert.equal(types.filter((t) => t === "mousePressed").length, 0, `no press may follow: ${types}`);
      // No fixed sleep: zeroInput/no-press plus the endpoint counter is the whole claim.
      entry.pressLandedDelta = fixture.counts.a - before;
      assert.equal(entry.pressLandedDelta, 0, "no click may land in the new document");
    });
  } catch (error) {
    evidence.fatal = String(error?.stack ?? error).slice(0, 1200);
  } finally {
    // 1. Dispatch Browser.close and record truthfully whether it actually went out.
    let closeDispatched = false;
    try {
      if (socket?.readyState === 1) {
        const closed = new Promise((r) => (socket.onclose = r));
        socket.send(JSON.stringify({ id: 999999, method: "Browser.close", params: {} }));
        closeDispatched = true;
        // Do not require an ACK: a close may race the reply. Bound the wait only.
        await withDeadline(closed, LIMITS.closeMs, "Browser.close").catch(() => {});
      }
    } catch {
      closeDispatched = false; // socket already closed / send threw: report it honestly
    }
    // 2. Settle pending commands locally so nothing hangs on a closed socket.
    try {
      for (const p of pending?.values?.() ?? []) p.reject?.(new Error("socket closed before reply"));
      pending?.clear?.();
    } catch {}
    try {
      socket?.close();
    } catch {}
    // 3. Wait for natural exit, then prove the PID is gone.
    const pid = child?.pid ?? null;
    if (child && child.exitCode === null) {
      await withDeadline(new Promise((r) => child.once("exit", r)), LIMITS.settleMs, "natural exit").catch(() => {});
    }
    const exitCode = child?.exitCode ?? null;
    const signalCode = child?.signalCode ?? null;
    let pidGone = null;
    if (Number.isInteger(pid)) {
      try {
        process.kill(pid, 0);
        pidGone = false;
      } catch (error) {
        pidGone = error?.code === "ESRCH";
      }
    }
    // 4. Remove owned paths ONLY after natural exit 0 with no signal AND pidGone.
    const settledCleanly = exitCode === 0 && signalCode === null && pidGone === true;
    const removed = {};
    for (const [name, dir, prefix] of [["profile", profile, PROFILE_PREFIX], ["work", work, WORK_PREFIX]]) {
      const contained = resolve(dir).startsWith(resolve(tmpdir()) + sep) && basename(dir).startsWith(prefix);
      if (!contained) {
        removed[name] = "refused-uncontained";
        continue;
      }
      if (!settledCleanly) {
        // Never delete an active profile: retain the path and say so.
        removed[name] = `retained:${exitCode === 0 ? "no-pid-proof" : "exit-not-clean"}`;
        continue;
      }
      let ok = false;
      for (let attempt = 0; attempt < 20 && !ok; attempt++) {
        try {
          rmSync(dir, { recursive: true, force: true });
          ok = true;
        } catch {
          await sleep(50);
        }
      }
      removed[name] = ok;
    }
    // 5. Bounded fixture shutdown: stop new connections, then close.
    try {
      fixture?.server?.closeAllConnections?.();
      await withDeadline(fixture?.close?.() ?? Promise.resolve(), LIMITS.cmdMs, "fixture close").catch(() => {});
    } catch {}
    const cleanup = {
      exitCode,
      signalCode,
      pidGone,
      closeDispatched,
      settledCleanly,
      removed,
      retained: Object.entries(removed).filter(([, v]) => v !== true).map(([k]) => k),
      // Owned PowerShell child must have settled by itself or by our own kill+await.
      psChildSettled: owned.psChild
        ? Number.isInteger(owned.psChild.exitCode) || owned.psChild.terminated === true
        : false,
    };
    evidence.startups = startups.length;
    evidence.startupLedger = startups;
    evidence.cleanup = cleanup;
    evidence.ledgerWrites = { atAllocation: ledgerAtAllocation, withChromePid: ledgerWithPid };
    evidence.passed = evidence.cases.filter((c) => c.ok).length;
    evidence.failed = evidence.cases.filter((c) => !c.ok).length;
    // Strict verdict shape: exactly the 4 required IDs, no duplicates, no extras.
    const seen = evidence.cases.map((c) => c.id);
    evidence.caseIdDuplicates = [...new Set(seen.filter((id, i) => seen.indexOf(id) !== i))];
    evidence.missingCases = CASE_IDS.filter((id) => !seen.includes(id));
    evidence.extraCases = seen.filter((id) => !CASE_IDS.includes(id));
    evidence.durationMs = Date.now() - startedAt;
    evidence.hygieneOk =
      evidence.startups === 1 &&
      closeDispatched === true &&
      settledCleanly &&
      removed.profile === true &&
      removed.work === true &&
      ledgerAtAllocation === true &&
      ledgerWithPid === true;
    evidence.status =
      evidence.fatal ||
      evidence.failed ||
      evidence.caseIdDuplicates.length ||
      evidence.missingCases.length ||
      evidence.extraCases.length ||
      !evidence.hygieneOk
        ? "NOT_PASS"
        : "PASS_SCOPED";
    // Durable final ledger write: survives a parent timeout and records the verdict.
    const ledgerFinal = flushLedger("final", {
      status: evidence.status,
      cleanup,
      caseIds: seen,
      passed: evidence.passed,
      failed: evidence.failed,
      missingCases: evidence.missingCases,
      extraCases: evidence.extraCases,
      caseIdDuplicates: evidence.caseIdDuplicates,
    });
    evidence.ledgerWrites.final = ledgerFinal;
    try {
      mkdirSync(join(ROOT, "dist"), { recursive: true });
      writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
    } catch {}
    console.log(JSON.stringify(evidence, null, 2));
    if (evidence.status !== "PASS_SCOPED") process.exitCode = 1;
  }
}

await main();
