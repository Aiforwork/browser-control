// test/live/frame-client-identity.mjs — BR10 packaged-core adapter probe (OPT-IN, root-run only).
//
// SCOPE: the SHIPPED core, unpacked from a verified release ZIP, driven through a host
// adapter with REAL Chrome CDP. NOT the bridge, NOT an MCP relay session, NOT an
// installed extension; no relay isolation is claimed. Registered `click` on a real
// cross-site OOPIF child frame, plus two real logical client IDs.
//
// Default invocation refuses: status NOT_RUN, startups 0, nothing spawned, no ZIP read.
// `--live` needs the probe SHA (this file), the artifact SHA, a clean release manifest
// matching the ZIP bytes/sha, and --budget=1.
//
//   node test/live/frame-client-identity.mjs
//   node test/live/frame-client-identity.mjs --live --harness-sha=<hex> --zip-sha=<hex> --budget=1
//
// Identity changes come from a REAL child Page.navigate seen through REAL flattened
// session events; no docDocs mutation and no synthesized geometry. If the real OOPIF
// pipeline is unobservable, report a blocker instead of faking a child or relaxing the
// contract.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = resolve(import.meta.dirname, "../..");
const PROBE_PATH = resolve(import.meta.dirname, "frame-client-identity.mjs");
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const LIMITS = { cmdMs: 8000, settleMs: 15000, pollMs: 20, closeMs: 2000, frameMs: 12000 };
const ZIP_NAME = "opencode-browser-control-v2.43.0.zip";
const PROFILE_PREFIX = "br10-frame-client-identity-";
const WORK_PREFIX = "br10-frame-client-identity-work-";
// Exactly these IDs, no extras and no duplicates, must be present and pass.
const CASE_IDS = [
  "unchanged-child-click",
  "child-box-interleave-stale",
  "child-post-nav-fresh-positive",
  "two-client-baseline-separation",
  "foreign-client-refresh-cannot-validate",
];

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
  const probeSha = argValue("harness-sha"); // pins THIS probe file, not the adapter harness
  const zipSha = argValue("zip-sha");
  if (!/^[a-f0-9]{64}$/.test(String(probeSha))) refuse("missing-expected-harness-sha");
  if (!/^[a-f0-9]{64}$/.test(String(zipSha))) refuse("missing-expected-zip-sha");
  const actualProbe = sha256(readFileSync(PROBE_PATH));
  if (actualProbe !== probeSha) refuse("probe-sha-mismatch", { expected: probeSha, actual: actualProbe });
  // The adapter harness is pinned separately and recorded in evidence.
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

const childMarkup = (key) => `<!doctype html><meta charset="utf-8"><title>BR10 child ${key}</title>
<body style="margin:0;background:#eef"><button id="child-target" style="position:absolute;left:0;top:0;width:200px;height:60px">Child ${key}</button>
<script>document.getElementById('child-target').addEventListener('click',async()=>{await fetch('/count?doc=${key}',{method:'POST'});});</script></body>`;

/** Real default dependencies. Tests inject fakes at these seams; main passes defaults. */
const DEFAULTS = {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  spawn,
  createServer,
  processKill: (pid, signal) => process.kill(pid, signal),
};

/**
 * Allocate owned resources with a DURABLE receipt after EACH path. `receipt(key, path)` is
 * called the moment a path exists; if it fails, no further allocation happens and the
 * partial set is returned. This is what makes an early failure survivable: the receipt is
 * on disk before the next resource is touched.
 */
function allocateOwned({ base = tmpdir(), stamp, deps = DEFAULTS, receipt = null } = {}) {
  const owned = { profile: null, work: null, unpackDir: null, allocatedAt: new Date().toISOString(), allocations: [] };
  const steps = [
    ["profile", () => deps.mkdtempSync(join(base, PROFILE_PREFIX))],
    ["work", () => deps.mkdtempSync(join(base, WORK_PREFIX))],
    [
      "unpackDir",
      () => {
        const dir = join(owned.work, "unpacked");
        deps.mkdirSync(dir, { recursive: true });
        return dir;
      },
    ],
  ];
  for (const [key, allocate] of steps) {
    let path;
    try {
      path = allocate();
    } catch (error) {
      return { ok: false, owned, failedAt: key, stage: "allocate", error: String(error?.message ?? error) };
    }
    owned[key] = path;
    const record = { key, path, at: new Date().toISOString() };
    owned.allocations.push(record);
    if (receipt) {
      const written = receipt(key, path, owned);
      if (!written?.ok) {
        // Stop the NEXT resource operation: the durable receipt is what fails here.
        return {
          ok: false,
          owned,
          failedAt: key,
          stage: "receipt",
          error: String(written?.error ?? "receipt failed"),
        };
      }
    }
  }
  return { ok: true, owned };
}

/** Ledger with an explicit result per write. Callers MUST gate the next operation on it. */
function createLedger({ distDir, ledgerPath, deps = DEFAULTS } = {}) {
  const writes = [];
  const flush = (phase, body = {}) => {
    const payload = { phase, writtenAt: new Date().toISOString(), ...body };
    try {
      if (distDir) deps.mkdirSync(distDir, { recursive: true });
      deps.writeFileSync(ledgerPath, JSON.stringify(payload, null, 2));
      writes.push({ phase, ok: true, at: payload.writtenAt });
      return { ok: true };
    } catch (error) {
      const message = String(error?.message ?? error);
      writes.push({ phase, ok: false, error: message, at: payload.writtenAt });
      return { ok: false, error: message };
    }
  };
  return { flush, writes };
}

/**
 * Early failure report: no Chrome was allocated. Only PROVED own paths may be removed,
 * under containment. Anything not provably ours is retained with a reason. Never claims
 * a cleanup PASS, never deletes an unproven path, never reports success silently.
 */
function earlyFailureReport({ owned, deps = DEFAULTS, base = tmpdir() } = {}) {
  const removed = {};
  const retained = [];
  for (const [name, dir, prefix] of [
    ["profile", owned.profile, PROFILE_PREFIX],
    ["work", owned.work, WORK_PREFIX],
  ]) {
    if (!dir) {
      removed[name] = "not-created";
      continue;
    }
    const contained = resolve(dir).startsWith(resolve(base) + sep) && basename(dir).startsWith(prefix);
    if (!contained) {
      removed[name] = "retained-uncontained";
      retained.push({ name, path: dir, reason: "uncontained-or-unprefixed" });
      continue;
    }
    try {
      deps.rmSync(dir, { recursive: true, force: true });
      removed[name] = true;
    } catch (error) {
      removed[name] = "retained-remove-failed";
      retained.push({ name, path: dir, reason: String(error?.message ?? error) });
    }
  }
  return {
    startups: 0,
    chromeAllocated: false,
    cleanupPassClaimed: false,
    removed,
    retained,
    retainedPaths: retained.map((r) => r.path),
  };
}

/**
 * Bounded fallback stop for OUR OWN recorded child only. Used when the browser was
 * allocated but never became usable. Records kill intent separately from settlement,
 * awaits the child's own exit and pid absence. A forced stop never qualifies as a
 * natural PASS.
 */
async function stopOwnedChild({ child, pid, limits = LIMITS, deps = DEFAULTS } = {}) {
  if (!child || !Number.isInteger(pid)) return { attempted: false, reason: "no-owned-child" };
  if (child.exitCode !== null || child.signalCode !== null) {
    return { attempted: false, alreadyExited: true, exitCode: child.exitCode, signalCode: child.signalCode };
  }
  let forcedStop = false;
  try {
    forcedStop = child.kill() !== false; // "intent", not settlement
  } catch {
    forcedStop = false;
  }
  const exited = await withDeadline(
    new Promise((r) => child.once("exit", (code, signal) => r({ code, signal }))),
    limits.settleMs,
    "forced stop settle",
  ).catch(() => null);
  let pidGone = null;
  try {
    deps.processKill(pid, 0);
    pidGone = false;
  } catch (error) {
    pidGone = error?.code === "ESRCH";
  }
  return {
    attempted: true,
    forcedStop,
    killIntent: true,
    observedExit: Boolean(exited),
    exitCode: exited ? exited.code : null,
    signalCode: exited ? exited.signal : null,
    pidGone,
    settled: Boolean(exited) && pidGone === true,
    naturalPassEligible: false,
  };
}

/**
 * Start servers that must not leak on partial failure. Each server is retained BEFORE
 * listen, gets an error listener, has a bounded startup, and on any failure every
 * already-allocated server is closed.
 */
async function startServers({ specs, deps = DEFAULTS, limits = LIMITS } = {}) {
  const allocated = [];
  const closeAll = async () => {
    for (const server of allocated) {
      try {
        server.closeAllConnections?.();
      } catch {}
      await withDeadline(new Promise((r) => server.close(r)), limits.cmdMs, "server close").catch(() => {});
    }
  };
  try {
    for (const spec of specs) {
      const server = deps.createServer(spec.handler);
      allocated.push(server); // retained before listen: a later failure can still close it
      server.on("error", () => {});
      await withDeadline(
        new Promise((resolve, reject) => {
          server.once("error", reject);
          server.listen(0, spec.host, () => resolve());
        }),
        limits.cmdMs,
        `listen ${spec.label}`,
      );
      const port = server.address()?.port;
      if (!Number.isInteger(port) || port <= 0) throw new Error(`listen ${spec.label} gave no port`);
    }
    return { ok: true, servers: allocated };
  } catch (error) {
    await closeAll();
    return { ok: false, servers: allocated, error: String(error?.message ?? error), closedAll: true };
  }
}
/**
 * Unzip with an OWNED child. The PID is flushed durably BEFORE awaiting, kill intent is
 * recorded but is NOT settlement, and settlement requires an OBSERVED exit.
 */
async function unzipOwned({ zipPath, destDir, owned, deps = DEFAULTS, limits = LIMITS, flushLedger } = {}) {
  for (const p of [zipPath, destDir]) if (String(p).includes("'")) throw new Error("refusing quoted path");
  const child = deps.spawn(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", `Expand-Archive -LiteralPath '${zipPath}' -DestinationPath '${destDir}' -Force`],
    { windowsHide: true, stdio: "ignore" },
  );
  let spawnError = null;
  child.on("error", (error) => {
    spawnError = error;
  });
  owned.psChild = { pid: child.pid ?? null, spawnedAt: new Date().toISOString(), killIntent: false, settled: false, exitCode: null };
  // Durable PID BEFORE the await: a parent timeout must still find this PID on disk.
  const pidWrite = flushLedger ? flushLedger("unzip-spawned") : { ok: true };
  if (!pidWrite.ok) {
    owned.psChild.killIntent = true;
    try {
      child.kill();
    } catch {}
    const settled = await withDeadline(
      new Promise((r) => child.once("exit", (code) => r({ code }))),
      limits.cmdMs,
      "unzip settle after ledger failure",
    ).catch(() => null);
    owned.psChild.settled = Boolean(settled);
    throw new Error("ledger-write-failed before unzip await; refused to continue");
  }
  const exited = new Promise((r) => child.once("exit", (code, signal) => r({ code, signal })));
  let outcome;
  try {
    outcome = await withDeadline(exited, limits.cmdMs, "Expand-Archive");
  } catch (error) {
    if (spawnError) throw new Error(`Expand-Archive spawn failed: ${spawnError.message}`);
    owned.psChild.killIntent = true; // intent only, not settlement
    try {
      child.kill();
    } catch {}
    const settled = await withDeadline(exited, limits.cmdMs, "Expand-Archive settle").catch(() => null);
    // Settlement is an OBSERVED exit, never the kill intent flag.
    owned.psChild.settled = Boolean(settled);
    owned.psChild.exitCode = settled ? settled.code : null;
    if (!owned.psChild.settled) throw new Error(`Expand-Archive ${error.message}; owned child NEVER settled`);
    throw new Error(`Expand-Archive ${error.message}; owned child killed, exit=${settled.code}`);
  }
  owned.psChild.exitCode = outcome.code;
  owned.psChild.signalCode = outcome.signal;
  owned.psChild.settled = true;
  if (spawnError) throw new Error(`Expand-Archive spawn failed: ${spawnError.message}`);
  if (outcome.code !== 0) throw new Error(`Expand-Archive exit ${outcome.code}`);
}

/** Final persistence must be able to deny PASS: a failed write is a failed run. */
function persistFinal({ deps = DEFAULTS, ledger, evidencePath, evidence, finalBody = {} } = {}) {
  const ledgerWrite = ledger.flush("final", { ...finalBody, status: evidence.status });
  let evidenceWrite;
  try {
    deps.mkdirSync(join(ROOT, "dist"), { recursive: true });
    deps.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
    evidenceWrite = { ok: true };
  } catch (error) {
    evidenceWrite = { ok: false, error: String(error?.message ?? error) };
  }
  const ok = ledgerWrite.ok && evidenceWrite.ok;
  return { ok, ledgerWrite, evidenceWrite };
}

/**
 * Two real origins on distinct loopback IPs: root 127.0.0.1, child 127.0.0.2. For IP
 * literals the site IS the address, so site-per-process gives the child its own
 * target (OOPIF), with no DNS or ::1-vs-127.0.0.1 resolution flake.
 */
async function startFixture(deps = DEFAULTS) {
  const counts = { child1: 0, child2: 0 };
  const childHandler = (req, res) => {
    const url = new URL(req.url, "http://127.0.0.2");
    if (req.method === "POST" && url.pathname === "/count") {
      const doc = url.searchParams.get("doc") === "child2" ? "child2" : "child1";
      counts[doc] += 1;
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ doc, count: counts[doc] }));
    }
    const key = url.pathname === "/child2" ? "child2" : url.pathname === "/child1" ? "child1" : null;
    if (!key) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return res.end(childMarkup(key));
  };
  // The root handler needs the child origin, so decide the port first.
  let childOrigin = null;
  const rootHandler = (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname !== "/" && url.pathname !== "/root") return res.writeHead(404).end();
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return res.end(`<!doctype html><meta charset="utf-8"><title>BR10 root</title><body style="margin:0">
<iframe id="child" src="${childOrigin}/child1" style="position:absolute;left:0;top:0;width:400px;height:200px;border:0"></iframe>
</body>`);
  };
  const started = await startServers({
    specs: [
      { label: "child", host: "127.0.0.2", handler: childHandler },
      { label: "root", host: "127.0.0.1", handler: rootHandler },
    ],
    deps,
  });
  if (!started.ok) return { ok: false, error: started.error, closedAll: started.closedAll };
  const [childServer, rootServer] = started.servers;
  childOrigin = `http://127.0.0.2:${childServer.address().port}`;
  const origin = `http://127.0.0.1:${rootServer.address().port}`;
  return {
    ok: true,
    counts,
    root: `${origin}/root`,
    childOrigin,
    close: async () => {
      for (const s of [rootServer, childServer]) {
        try {
          s.closeAllConnections?.();
        } catch {}
        await withDeadline(new Promise((r) => s.close(r)), LIMITS.cmdMs, "fixture close").catch(() => {});
      }
    },
  };
}

/**
 * Discover a real child frame from the manager's own frame list.
 *
 * Behaviour: poll `listFrames`; MATCH session and URL first, then require both a real
 * frameId and a proven document identity. Either one may be missing for a late-attached
 * session (registerFrame stores `frameId:null` until sessionFrames is populated), so a
 * matching frame missing either is bootstrapped via `manager.bootstrapIdentity(tabId,
 * sessionId)`, after which frameIdFor and docIdentity are RE-READ from the manager.
 *
 * The manager's identityProbe is keyed per TAB, so a probe held for another session makes
 * bootstrapIdentity resolve `false` without proving this session. Those transient
 * failed/busy results are retried on later passes until the discovery deadline, instead of
 * being suppressed once. A frame is never returned without an actual frameId and a known
 * identity: if the deadline expires, discovery returns null (fail closed).
 */
async function discoverChildFrame({
  manager,
  tabId,
  matchUrl,
  timeoutMs = LIMITS.frameMs,
  pollMs = LIMITS.pollMs,
  bootstrap = null,
  now = () => Date.now(),
  sleepFn = sleep,
} = {}) {
  const until = now() + timeoutMs;
  while (now() < until) {
    for (const f of manager.listFrames(tabId)) {
      // Match session + URL BEFORE any bootstrap: an excluded frame must not be probed.
      if (!f.sessionId) continue;
      if (!String(f.url ?? "").includes(matchUrl)) continue;
      // A late session can have NO frameId yet, and a late document can have an unknown
      // identity. Both require bootstrapping this exact session first.
      let fid = manager.frameIdFor(tabId, f.alias);
      const knownBefore = fid ? Boolean(manager.docIdentity(tabId, fid)?.known) : false;
      if (!fid || !knownBefore) {
        if (typeof bootstrap === "function") {
          try {
            await bootstrap(tabId, f.sessionId); // a throw is a failed attempt, not a proof
          } catch {}
        }
        // RE-READ the real frame id and the real identity after the await.
        fid = manager.frameIdFor(tabId, f.alias);
        if (!fid) continue; // still no real frame id: never fabricate one
        if (!manager.docIdentity(tabId, fid)?.known) continue; // still unknown: never fabricate
      }
      // Return shape is unchanged: callers and the preserved RED test depend on it.
      return { alias: f.alias, sessionId: f.sessionId, frameId: fid };
    }
    await sleepFn(pollMs);
  }
  return null;
}

/**
 * Private fixture-interception failure. Deliberately has NO public `E_*` code: it is an
 * apparatus fault, not a product denial. Because it carries no code, getViewportBox's
 * catch absorbs it and the product reports its ordinary E_NOT_INTERACTIVE — which is why
 * the record must be observed by the test, not inferred from the product error.
 */
class FixtureInterceptionError extends Error {
  constructor(stage, cause) {
    super(`fixture-interception failed at ${stage}: ${String(cause?.message ?? cause)}`);
    this.name = "FixtureInterceptionError";
    this.fixture = true; // internal marker only
    this.stage = stage;
    this.causeMessage = String(cause?.message ?? cause);
  }
}

/** Ledger record for one intercepted box read. `entered` is set before any await. */
function createInterceptionRecord({ sessionId = null, capturedSessionId = null, identityBefore = null } = {}) {
  return {
    entered: false,
    sessionId: sessionId ?? null,
    capturedSessionId: capturedSessionId ?? null,
    routedToCapturedChild: Boolean(sessionId) && sessionId === capturedSessionId,
    identityBefore: identityBefore ?? null,
    identityAfter: null,
    boxRead: null,
    fixtureStage: null,
    fixtureError: null,
    refreshed: null,
    completed: false,
  };
}

/**
 * Run one intercepted box read. Records `entered` BEFORE awaiting so an early
 * precondition throw is still observable, captures a fixture stage/error explicitly, and
 * records routing plus identity before/after. The thrown error is a private fixture error.
 */
async function runInterceptedBoxRead({
  record,
  realSend,
  navigate = null,
  navigateUrl = null,
  refresh = null,
  identityOf = null,
  onCompleted = null,
} = {}) {
  record.entered = true; // before ANY await: an early throw still counts as entered
  const box = await realSend(); // the real read happens first
  record.boxRead = "ok";
  if (typeof identityOf === "function") record.identityAfter = identityOf();
  if (navigate) {
    try {
      await navigate(navigateUrl);
    } catch (error) {
      record.fixtureStage = "navigate";
      record.fixtureError = String(error?.message ?? error);
      throw new FixtureInterceptionError("navigate", error);
    }
  }
  if (refresh) {
    try {
      record.refreshed = await refresh();
    } catch (error) {
      record.fixtureStage = "refresh";
      record.fixtureError = String(error?.message ?? error);
      throw new FixtureInterceptionError("refresh", error);
    }
  }
  record.completed = true;
  if (typeof identityOf === "function") record.identityAfter = identityOf();
  if (typeof onCompleted === "function") onCompleted(record);
  return box;
}

/** Routing ledger for EVERY candidate box read, whether or not it is intercepted. */
function noteBoxRouting(reads, { sessionId = null, capturedSessionId = null } = {}) {
  const entry = {
    sessionId: sessionId ?? null,
    capturedSessionId: capturedSessionId ?? null,
    routedToCapturedChild: Boolean(sessionId) && sessionId === capturedSessionId,
    at: new Date().toISOString(),
  };
  reads.push(entry);
  return entry;
}

async function main() {
  const gate = preflight(process.argv.includes("--live"));
  const startups = [];
  const startedAt = Date.now();
  const evidence = {
    scope:
      "packaged core via host adapter with real Chrome CDP; NOT bridge, NOT MCP relay isolation, NOT installed extension, not all D04",
    adapterNote: "Chrome tab 1 is the real target; the product sees tabId 1 only through chrome.* mock. Real AX, geometry and Page/DOM events.",
    relayIsolationClaimed: false,
    browser: null,
    artifact: { zip: ZIP_NAME, bytes: gate.bytes, sha256: gate.zipSha, sourceCommit: gate.manifest.source.commit },
    probeSha256: gate.probeSha,
    adapterHarnessSha256: gate.adapterHarnessSha256,
    requiredCases: CASE_IDS,
    cases: [],
  };

  // The ledger exists BEFORE the first allocation, so each path can be receipted durably
  // the moment it is created — before the next resource is touched.
  const stamp = new Date().toISOString().replaceAll(":", "-").replaceAll(".", "-");
  const evidencePath = join(ROOT, "dist", `br10-frame-client-identity-${stamp}.json`);
  const ledgerPath = join(ROOT, "dist", `br10-frame-client-identity-${stamp}.ledger.json`);
  const ledger = createLedger({ distDir: join(ROOT, "dist"), ledgerPath });
  const owned = {
    profile: null,
    work: null,
    unpackDir: null,
    evidence: evidencePath,
    ledger: ledgerPath,
    allocations: [],
    psChild: null,
    chromeChild: null,
    allocatedAt: new Date().toISOString(),
  };
  const ledgerBody = () => ({
    scope: "packaged core via host adapter; not bridge/MCP relay; not installed extension; not all D04",
    ownership: owned,
    startups,
    artifact: { zip: ZIP_NAME, bytes: gate.bytes, sha256: gate.zipSha, sourceCommit: gate.manifest.source.commit },
    probeSha256: gate.probeSha,
    adapterHarnessSha256: gate.adapterHarnessSha256,
  });
  const flushLedger = (phase, extra = {}) => ledger.flush(phase, { ...ledgerBody(), ...extra });

  // A durable receipt per allocated path; a failed receipt stops the next allocation.
  const alloc = allocateOwned({
    stamp: Date.now(),
    receipt: (key, path) => flushLedger("allocated-path", { path: { key, path } }),
  });
  Object.assign(owned, { profile: alloc.owned.profile, work: alloc.owned.work, unpackDir: alloc.owned.unpackDir });
  owned.allocations = alloc.owned.allocations;
  evidence.ownership = owned;
  let ledgerAtAllocation = alloc.ok;
  let ledgerWithPid = false;

  if (!alloc.ok) {
    const report = earlyFailureReport({ owned });
    const body = {
      status: "NOT_PASS",
      decision: alloc.stage === "receipt" ? "LEDGER_RECEIPT_FAILED" : "ALLOCATION_FAILED",
      ran: false,
      failedAt: alloc.failedAt,
      stage: alloc.stage,
      error: alloc.error,
      owned: owned.allocations,
      ledgerWrites: ledger.writes,
      ...report,
      cases: [],
    };
    try {
      writeFileSync(evidencePath, JSON.stringify(body, null, 2));
      body.evidenceWritten = true;
    } catch {
      body.evidenceWritten = false;
    }
    console.log(JSON.stringify(body, null, 2));
    process.exit(1);
  }
  const { profile, work, unpackDir } = owned;

  // The allocation summary itself must be durable before any unzip or spawn.
  const firstWrite = flushLedger("allocated");
  if (!firstWrite.ok) {
    const report = earlyFailureReport({ owned });
    const body = {
      status: "NOT_PASS",
      decision: "LEDGER_WRITE_FAILED",
      ran: false,
      phase: "allocated",
      error: firstWrite.error,
      owned: owned.allocations,
      ...report,
      cases: [],
    };
    try {
      writeFileSync(evidencePath, JSON.stringify(body, null, 2));
      body.evidenceWritten = true;
    } catch {
      body.evidenceWritten = false;
    }
    console.log(JSON.stringify(body, null, 2));
    process.exit(1);
  }

  let child = null;
  let socket = null;
  let fixture = null;
  const pending = new Map(); // hoisted so finally can settle it after a socket close
  try {
    await unzipOwned({ zipPath: gate.zipPath, destDir: unpackDir, owned, flushLedger });
    const unzippedWrite = flushLedger("unzipped");
    if (!unzippedWrite.ok) throw new Error(`ledger write failed (unzipped): ${unzippedWrite.error}; refusing to spawn`);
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
    const started = await startFixture();
    if (!started.ok) throw new Error(`fixture startup failed: ${started.error} (closedAll=${started.closedAll})`);
    fixture = started;

    const allocation = { allocatedAt: new Date().toISOString(), pid: null, chrome: CHROME };
    startups.push(allocation); // counted at allocation, before spawn can succeed
    const allocatingWrite = flushLedger("chrome-allocating");
    if (!allocatingWrite.ok) throw new Error(`ledger write failed (chrome-allocating): ${allocatingWrite.error}; refusing to spawn`);
    child = spawn(
      CHROME,
      ["--headless=new", "--no-first-run", "--no-default-browser-check", "--disable-background-networking",
        "--site-per-process", "--remote-debugging-port=0", `--user-data-dir=${profile}`, fixture.root],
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
    const pidWrite = flushLedger("chrome-spawned");
    ledgerWithPid = pidWrite.ok;
    if (!pidWrite.ok) throw new Error(`ledger write failed (chrome-spawned): ${pidWrite.error}`);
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
    let seam = null; // { mode, fired, childLoaderBefore, childLoaderAfter, refreshed }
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
      // Forward REAL flattened session events (including OOPIF) into the harness mock so
      // the real CdpManager tracks child identity.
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
      tabs: [{ id: mockTab, title: "BR10", url: fixture.root, active: true, windowId: 10 }],
    });
    const manager = new CdpManager({ callTimeoutMs: LIMITS.cmdMs });
    manager.init();
    const sent = []; // { method, params, sessionId }
    const boxRouting = []; // every candidate box read: session vs captured child session
    evidence.boxRouting = boxRouting;

    // Wait for the REAL flattened OOPIF child to be observed by the manager. A late
    // session is bootstrapped by discovery itself, so it must not be pre-filtered here.
    const awaitChildFrame = () =>
      discoverChildFrame({
        manager,
        tabId: mockTab,
        matchUrl: "127.0.0.2",
        bootstrap: (tab, session) => manager.bootstrapIdentity(tab, session),
      });

    let childFrame = null;
    const childLoader = () => (childFrame ? manager.docIdentity(mockTab, childFrame.frameId)?.loaderId ?? null : null);

    // Real child navigation, then wait until the manager observes the REAL loader change.
    const navigateChildAndAwaitLoader = async (url) => {
      const active = seam ?? { mode: null, fired: false, childLoaderBefore: null, childLoaderAfter: null };
      const before = childLoader();
      if (!before) throw new Error("no observed child loader before navigation");
      await realSend("Page.navigate", { url }, LIMITS.cmdMs, childFrame.sessionId);
      const until = Date.now() + LIMITS.cmdMs;
      while (Date.now() < until) {
        const now = childLoader();
        if (now && now !== before) {
          Object.assign(active, { fired: true, childLoaderBefore: before, childLoaderAfter: now });
          return;
        }
        await sleep(LIMITS.pollMs);
      }
      throw new Error("real child loader never changed");
    };

    // The intercepted read runs FOR REAL FIRST; the real child navigation then lands
    // while the click still awaits it, and the original result is released afterwards.
    // Every candidate box read is recorded in the routing ledger, intercepted or not.
    manager.rawSend = async (tabId, method, params = {}, timeoutMs, sessionId = null) => {
      sent.push({ method, params, sessionId });
      const decl = String(params.functionDeclaration ?? "");
      const inBox = method === "Runtime.callFunctionOn" && decl.includes("getBoundingClientRect") && !decl.includes("elementsFromPoint");
      if (inBox) noteBoxRouting(boxRouting, { sessionId, capturedSessionId: childFrame?.sessionId ?? null });
      if (seam?.mode === "box" && !seam.fired && inBox && sessionId === childFrame?.sessionId) {
        const record = createInterceptionRecord({
          sessionId,
          capturedSessionId: childFrame?.sessionId ?? null,
          identityBefore: childFrame ? manager.docIdentity(mockTab, childFrame.frameId) : null,
        });
        seam.record = record;
        return await runInterceptedBoxRead({
          record,
          realSend: () => realSend(method, params, timeoutMs, sessionId),
          identityOf: () => (childFrame ? manager.docIdentity(mockTab, childFrame.frameId) : null),
          navigate: navigateChildAndAwaitLoader,
          navigateUrl: `${fixture.childOrigin}/child2?nonce=${seam.nonce}`,
          refresh: seam?.refreshClient
            ? async () => {
                const refreshed = await call("snapshot", { tabId: mockTab, frames: true, maxFrames: 3 }, seam.refreshClient);
                return { clientId: seam.refreshClient, ok: refreshed.error === undefined };
              }
            : null,
          onCompleted: (done) => {
            if (seam) {
              Object.assign(seam, {
                fired: true,
                childLoaderBefore: done.identityBefore?.loaderId ?? null,
                childLoaderAfter: done.identityAfter?.loaderId ?? null,
                // Preserve the previous seam contract for the refresh case.
                refreshed: done.refreshed ?? null,
              });
            }
          },
        });
      }
      return await realSend(method, params, timeoutMs, sessionId);
    };

    const rpc = new RpcServer();
    const store = new SnapshotStore();
    registerTools(rpc, manager, { store, leases: new TabLeases(), getConfig: () => ({ allowRawCdp: true }) });
    registerDispatcher(rpc, {
      getIdentity: () => ({ instanceId: "br10-packaged-core" }),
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

    await manager.ensureAttached(mockTab);
    await realSend("Page.enable");
    await realSend("DOM.enable");
    // A child that finished loading before attach has no recorded identity yet. Bootstrap
    // via the real frame-tree probe (no docDocs mutation) so identity is genuinely proven.
    for (const f of manager.listFrames(mockTab)) {
      if (!f.sessionId) continue;
      if (manager.frameIdFor(mockTab, f.alias)) continue;
      await manager.bootstrapIdentity(mockTab, f.sessionId).catch(() => {});
    }
    childFrame = await awaitChildFrame();
    if (!childFrame) {
      // Honest blocker: no real OOPIF child was observed. Do not fabricate one.
      evidence.blocker = {
        code: "oopif-child-not-observed",
        detail: "no flattened iframe session with a 127.0.0.2 URL reached a known frame identity",
        frames: manager.listFrames(mockTab).map((f) => ({ alias: f.alias, sessionId: f.sessionId ?? null, url: f.url ?? "" })),
      };
      evidence.status = "NOT_PASS";
      evidence.cases = [];
      evidence.startups = startups.length;
      flushLedger("blocked", { blocker: evidence.blocker });
      throw new Error("BLOCKER: real OOPIF child frame was never observed");
    }
    evidence.childFrame = { alias: childFrame.alias, sessionId: childFrame.sessionId, frameId: childFrame.frameId };
    const rootLoaderBefore = manager.docIdentity(mockTab)?.loaderId ?? null;
    evidence.rootLoader = rootLoaderBefore;
    assert.ok(rootLoaderBefore, "root identity must be proven before any case");

    const childRefFrom = (rec) => {
      const entry = rec.entries.find((e) => e.frame === childFrame.alias && e.backendNodeId != null);
      return entry ? { ref: entry.ref, index: entry.index } : null;
    };
    const snapshotChild = async (clientId) => {
      const snap = await call("snapshot", { tabId: mockTab, frames: true, maxFrames: 3 }, clientId);
      if (snap.error) throw new Error(`snapshot(${clientId}) failed: ${JSON.stringify(snap.error)}`);
      const rec = store.get(clientId, mockTab);
      const proof = rec?.identity?.frames?.[childFrame.frameId] ?? null;
      const pick = childRefFrom(rec ?? { entries: [] });
      if (!pick || !proof) {
        throw new Error(`snapshot(${clientId}) did not capture the child proof (frames=${JSON.stringify(rec?.frameDocs ?? [])})`);
      }
      return { snap, rec, ref: pick.ref, index: pick.index, proof };
    };
    const inputSince = (mark) => sent.slice(mark).filter((c) => /^Input\./.test(c.method));
    const pressSince = (mark) =>
      sent.slice(mark).filter((c) => c.method === "Input.dispatchMouseEvent" && c.params?.type === "mousePressed");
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
        await withDeadline(body(entry), LIMITS.cmdMs * 3, id);
        entry.ok = true;
      } catch (error) {
        entry.failure = String(error?.message ?? error).slice(0, 500);
      }
      evidence.cases.push(entry);
    };

    const first = await snapshotChild("c1");
    let current = first; // the freshest c1 capture; refs are generation-scoped
    evidence.capture = {
      clientId: "c1",
      generation: first.rec.generation,
      childAlias: childFrame.alias,
      childFrameId: childFrame.frameId,
      childLoader: first.proof.loaderId,
    };

    // CASE 1 — independent real positive: unchanged child document still clicks for real.
    await runCase("unchanged-child-click", async (entry) => {
      const before = fixture.counts.child1;
      const mark = sent.length;
      const res = await call("click", { tabId: mockTab, ref: first.ref, human: false }, "c1");
      assert.equal(res.error, undefined, `unexpected error: ${JSON.stringify(res.error)}`);
      const pressed = pressSince(mark);
      assert.equal(pressed.length, 1, `exactly one press expected: ${JSON.stringify(pressed.map((c) => c.params?.type))}`);
      assert.equal(pressed[0].sessionId, childFrame.sessionId, "the press must target the child session");
      entry.sessionId = pressed[0].sessionId;
      entry.countDelta = (await waitCountAtLeast("child1", before + 1)) - before;
      assert.equal(entry.countDelta, 1, "the child endpoint must observe exactly one real click");
      entry.rootLoaderStable = (manager.docIdentity(mockTab)?.loaderId ?? null) === rootLoaderBefore;
      assert.equal(entry.rootLoaderStable, true, "the root document must be untouched");
    });

    // CASE 2 — real child navigation while the child box read is awaited.
    await runCase("child-box-interleave-stale", async (entry) => {
      const mark = sent.length;
      const landedBefore = fixture.counts.child2;
      const mine = (seam = { mode: "box", fired: false, childLoaderBefore: null, childLoaderAfter: null, nonce: "a", refreshClient: null, record: null });
      const res = await call("click", { tabId: mockTab, ref: first.ref, human: false }, "c1");
      seam = null;
      entry.seamFired = mine.fired;
      entry.interception = mine.record;
      entry.routing = boxRouting.slice();
      // Surface an apparatus fault EXPLICITLY: a fixture error that the product absorbed
      // must never be reported as if it were a product denial.
      assert.equal(
        mine.record?.fixtureError ?? null,
        null,
        `FIXTURE FAILURE (${mine.record?.fixtureStage}): ${mine.record?.fixtureError} — absorbed by the product, not a product result`,
      );
      entry.childLoader = { before: mine.childLoaderBefore, after: mine.childLoaderAfter };
      entry.code = res.error?.data?.code ?? null;
      entry.denied = Boolean(res.error);
      entry.inputDelta = inputSince(mark).length;
      assert.equal(mine.fired, true, "FIXTURE: the child interleave seam was never reached");
      assert.notEqual(mine.childLoaderAfter, mine.childLoaderBefore, "the real child loader must have changed");
      assert.ok(res.error, "a click across a real child navigation must not report success");
      assert.equal(res.error.data?.code, "E_STALE_REF", `expected E_STALE_REF, got ${JSON.stringify(res.error)}`);
      assert.equal(entry.inputDelta, 0, "no Input may run after the child identity change");
      entry.newDocClickDelta = fixture.counts.child2 - landedBefore;
      assert.equal(entry.newDocClickDelta, 0, "no click may land in the navigated child document");
      entry.rootLoaderStable = (manager.docIdentity(mockTab)?.loaderId ?? null) === rootLoaderBefore;
      assert.equal(entry.rootLoaderStable, true, "root loader precondition: stable throughout");
    });

    // CASE 3 — after that real child navigation, a fresh child snapshot is clickable.
    await runCase("child-post-nav-fresh-positive", async (entry) => {
      const fresh = await snapshotChild("c1");
      entry.newChildLoader = fresh.proof.loaderId;
      assert.notEqual(fresh.proof.loaderId, first.proof.loaderId, "the fresh proof must describe the new child document");
      const before = fixture.counts.child2;
      const mark = sent.length;
      const res = await call("click", { tabId: mockTab, ref: fresh.ref, human: false }, "c1");
      assert.equal(res.error, undefined, JSON.stringify(res.error));
      entry.sessionId = pressSince(mark)[0]?.sessionId ?? null;
      assert.equal(pressSince(mark).length, 1, "exactly one press for the fresh child ref");
      entry.countDelta = (await waitCountAtLeast("child2", before + 1)) - before;
      assert.equal(entry.countDelta, 1, "the new child document must observe exactly one real click");
    });

    // CASE 4 — two real logical clients keep separate baselines; no baseline means no action.
    await runCase("two-client-baseline-separation", async (entry) => {
      const c2 = await snapshotChild("c2");
      const c1Now = await snapshotChild("c1"); // re-capture: refs are generation-scoped
      const c1rec = c1Now.rec;
      entry.generations = { c1: c1rec.generation, c2: c2.rec.generation };
      entry.separateRecords = c1rec !== c2.rec;
      assert.notEqual(c1rec.generation, c2.rec.generation, "each client must own its own generation");
      assert.equal(entry.separateRecords, true, "each client must own its own record");
      // A client that never snapshotted this tab cannot act on the shared ref string.
      const mark = sent.length;
      const res = await call("click", { tabId: mockTab, ref: c2.ref, human: false }, "c3");
      entry.foreignRef = { code: res.error?.data?.code ?? null, denied: Boolean(res.error) };
      assert.ok(res.error, "a client without a snapshot must be refused");
      assert.equal(res.error.data?.code, "E_NEED_SNAPSHOT", `expected E_NEED_SNAPSHOT, got ${JSON.stringify(res.error)}`);
      entry.foreignInputDelta = inputSince(mark).length;
      assert.equal(entry.foreignInputDelta, 0, "no Input for a client without its own baseline");
      // Keep the freshest c1 capture for the next case.
      current = c1Now;
    });

    // CASE 5 — another client's refreshed VALID snapshot cannot validate the in-flight proof.
    await runCase("foreign-client-refresh-cannot-validate", async (entry) => {
      const c1Before = store.get("c1", mockTab);
      const mark = sent.length;
      const landedBefore = fixture.counts.child2;
      const mine = (seam = {
        mode: "box",
        fired: false,
        childLoaderBefore: null,
        childLoaderAfter: null,
        nonce: "b",
        refreshClient: "c2",
        refreshed: null,
        record: null,
      });
      const res = await call("click", { tabId: mockTab, ref: current.ref, human: false }, "c1");
      seam = null;
      entry.seamFired = mine.fired;
      entry.interception = mine.record;
      entry.routing = boxRouting.slice();
      assert.equal(
        mine.record?.fixtureError ?? null,
        null,
        `FIXTURE FAILURE (${mine.record?.fixtureStage}): ${mine.record?.fixtureError} — absorbed by the product, not a product result`,
      );
      entry.refreshed = mine.refreshed;
      entry.code = res.error?.data?.code ?? null;
      entry.denied = Boolean(res.error);
      entry.inputDelta = inputSince(mark).length;
      assert.equal(mine.fired, true, "FIXTURE: the refresh interleave seam was never reached");
      assert.equal(mine.refreshed?.ok, true, "another client really did refresh a valid baseline");
      const c2Rec = store.get("c2", mockTab);
      assert.equal(
        c2Rec.identity?.frames?.[childFrame.frameId]?.loaderId,
        mine.childLoaderAfter,
        "the refreshed baseline must be genuinely current",
      );
      assert.ok(res.error, "a refreshed foreign baseline must not validate the captured proof");
      assert.equal(res.error.data?.code, "E_STALE_REF", `expected E_STALE_REF, got ${JSON.stringify(res.error)}`);
      assert.equal(entry.inputDelta, 0, "no Input may run");
      entry.newDocClickDelta = fixture.counts.child2 - landedBefore;
      assert.equal(entry.newDocClickDelta, 0, "no click may land in the navigated child document");
      entry.ownBaselineUntouched = store.get("c1", mockTab).generation === c1Before.generation;
      assert.equal(entry.ownBaselineUntouched, true, "c1 must not be silently re-snapshotted");
    });
  } catch (error) {
    evidence.fatal = String(error?.stack ?? error).slice(0, 1500);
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
      for (const p of pending.values()) p.reject?.(new Error("socket closed before reply"));
      pending.clear();
    } catch {}
    try {
      socket?.close();
    } catch {}
    // 3. Wait for natural exit, then prove the PID is gone.
    // 3. Wait for natural exit, then prove the PID is gone. If the browser was allocated
    // but never became usable (WS never opened / setup failed), stop ONLY our own recorded
    // child with a bounded fallback so no headless Chrome is left running silently.
    const pid = child?.pid ?? null;
    if (child && child.exitCode === null) {
      await withDeadline(new Promise((r) => child.once("exit", r)), LIMITS.settleMs, "natural exit").catch(() => {});
    }
    let forcedStop = null;
    if (child && child.exitCode === null && child.signalCode === null) {
      forcedStop = await stopOwnedChild({ child, pid });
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
    // 5. Bounded fixture shutdown (two servers).
    try {
      await withDeadline(fixture?.close?.() ?? Promise.resolve(), LIMITS.cmdMs, "fixture close").catch(() => {});
    } catch {}
    const cleanup = {
      exitCode,
      signalCode,
      pidGone,
      closeDispatched,
      settledCleanly,
      forcedStop,
      // A forced stop can never be read as a natural PASS.
      naturalPassEligible: !forcedStop?.attempted,
      removed,
      retained: Object.entries(removed).filter(([, v]) => v !== true).map(([k]) => k),
      // Settlement requires an OBSERVED exit; kill intent is never settlement.
      psChildSettled: owned.psChild ? owned.psChild.settled === true && Number.isInteger(owned.psChild.exitCode) : false,
      psChildKillIntent: owned.psChild?.killIntent === true,
    };
    evidence.startups = startups.length;
    evidence.startupLedger = startups;
    evidence.cleanup = cleanup;
    evidence.ledgerWrites = { atAllocation: ledgerAtAllocation, withChromePid: ledgerWithPid };
    evidence.passed = evidence.cases.filter((c) => c.ok).length;
    evidence.failed = evidence.cases.filter((c) => !c.ok).length;
    // Strict verdict shape: exactly the required IDs, no duplicates, no extras.
    const seen = evidence.cases.map((c) => c.id);
    evidence.caseIdDuplicates = [...new Set(seen.filter((id, i) => seen.indexOf(id) !== i))];
    evidence.missingCases = CASE_IDS.filter((id) => !seen.includes(id));
    evidence.extraCases = seen.filter((id) => !CASE_IDS.includes(id));
    evidence.durationMs = Date.now() - startedAt;
    evidence.hygieneOk =
      evidence.startups === 1 &&
      closeDispatched === true &&
      settledCleanly &&
      cleanup.naturalPassEligible === true &&
      removed.profile === true &&
      removed.work === true &&
      ledgerAtAllocation === true &&
      ledgerWithPid === true &&
      cleanup.psChildSettled === true;
    evidence.status =
      evidence.fatal ||
      evidence.blocker ||
      evidence.failed ||
      evidence.caseIdDuplicates.length ||
      evidence.missingCases.length ||
      evidence.extraCases.length ||
      !evidence.hygieneOk
        ? "NOT_PASS"
        : "PASS_SCOPED";
    // Final persistence is part of the verdict: if either write fails, PASS is void.
    const persisted = persistFinal({
      ledger,
      evidencePath,
      evidence,
      finalBody: {
        cleanup,
        caseIds: seen,
        passed: evidence.passed,
        failed: evidence.failed,
        missingCases: evidence.missingCases,
        extraCases: evidence.extraCases,
        caseIdDuplicates: evidence.caseIdDuplicates,
        blocker: evidence.blocker ?? null,
      },
    });
    evidence.ledgerWrites.final = persisted.ledgerWrite;
    evidence.evidenceWrite = persisted.evidenceWrite;
    if (!persisted.ok) {
      // Do not print a PASS line over a failed write. Report the failure explicitly.
      evidence.status = "NOT_PASS";
      evidence.persistenceFailure = {
        ledger: persisted.ledgerWrite.ok ? null : persisted.ledgerWrite.error,
        evidence: persisted.evidenceWrite.ok ? null : persisted.evidenceWrite.error,
      };
    }
    console.log(JSON.stringify(evidence, null, 2));
    if (evidence.status !== "PASS_SCOPED") process.exitCode = 1;
  }
}

/**
 * Module guard: importing this file must never run main, never refuse, never exit, and
 * never start a browser. Only a direct CLI invocation runs the probe.
 */
const invokedDirectly = (() => {
  try {
    return Boolean(process.argv[1]) && resolve(process.argv[1]) === resolve(PROBE_PATH);
  } catch {
    return false;
  }
})();

export {
  allocateOwned,
  createLedger,
  startServers,
  startFixture,
  unzipOwned,
  persistFinal,
  earlyFailureReport,
  stopOwnedChild,
  discoverChildFrame,
  FixtureInterceptionError,
  createInterceptionRecord,
  runInterceptedBoxRead,
  noteBoxRouting,
  main,
  withDeadline,
  CASE_IDS,
  PROFILE_PREFIX,
  WORK_PREFIX,
};

if (invokedDirectly) await main();
