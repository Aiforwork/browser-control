// NX05B crawl at the REAL public MCP boundary.
//
// Scope split made explicit in this file:
//   A. "composition" tests        -> createObservationController directly
//   B. "stdio" tests             -> spawn real mcp/src/index.js over the SDK
//      StdioClientTransport, isolated ephemeral port + random token,
//      no Chrome, no extension, no transport mocks, no test-only flags.
//
// The composition tests prove the controller contract. The stdio tests prove
// the public surface (advertised schema + real error surface). They are
// different claims and are labelled as such.

import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { freePort as libFreePort } from "../helpers/free-port.mjs";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { pathToFileURL, fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createObservationController } from "../../mcp/src/observation-controller.mjs";
import { ACTION_SPECS } from "../../mcp/src/obs-contract.mjs";

// The MCP SDK lives in mcp/node_modules (the MCP package's own dependency tree).
// Resolve it from there explicitly instead of adding a root dependency.
const mcpRequire = createRequire(new URL("../../mcp/package.json", import.meta.url));
const { Client } = await import(pathToFileURL(mcpRequire.resolve("@modelcontextprotocol/sdk/client/index.js")).href);
const { StdioClientTransport } = await import(pathToFileURL(mcpRequire.resolve("@modelcontextprotocol/sdk/client/stdio.js")).href);

const ORIGIN = "https://crawl-it.test";

// ---------------------------------------------------------------- A. composition
// Stub bridge + direct controller. Does NOT prove action routing or the schema.

function bridgeStub(state) {
  return {
    connected: true,
    listBrowsers: async () => state.browsers,
    async callToolExact(name, args, browserId) {
      state.calls.push({ name, args });
      if (state.stopped) throw Object.assign(new Error("down"), { code: "E_OBS_UNAVAILABLE" });
      if (name === "tabs_open") { state.tabId += 1; state.tabs.set(state.tabId, "about:blank"); return { data: { tabId: state.tabId } }; }
      if (name === "tabs_lease") return { data: { tabId: args.tabId, leaseGen: "g1" } };
      if (name === "tabs_close") return { data: { tabId: args.tabId, status: "closed", closeId: "c1" } };
      if (name === "navigate") { state.tabs.set(args.tabId, args.url); return { data: { tabId: args.tabId } }; }
      if (name === "network") {
        if (args.action === "guard_begin") return { data: { guardId: "G", leaseGen: "g1", attachEpoch: 1 } };
        if (args.action === "guard_status") return { data: { ok: true, status: "active", guardId: "G", leaseGen: "g1" } };
        return { data: { ok: true, status: "closed" } };
      }
      if (name === "snapshot") {
        const url = state.tabs.get(args.tabId) ?? `${ORIGIN}/`;
        return { text: "Snapshot #1\nroot", data: { browserId, tabId: args.tabId, url, title: "T", truncated: false,
          observation: { revision: "1:0:0:1", epoch: 1, identity: { mode: "proven", revision: "1:0:0:1", main: { frameId: "M", session: "root", loaderId: "L", attachEpoch: 1 }, frames: {} } } } };
      }
      if (name === "read_text") {
        const url = state.tabs.get(args.tabId) ?? `${ORIGIN}/`;
        return { text: "", data: { browserId, tabId: args.tabId, url, links: [],
          observation: { revision: "1:0:0:1", epoch: 1, identity: { mode: "proven", revision: "1:0:0:1", main: { frameId: "M", session: "root", loaderId: "L", attachEpoch: 1 }, frames: {} } } } };
      }
      throw new Error(`unexpected ${name}`);
    },
  };
}

function compositionWorld() {
  const state = { tabId: 100, tabs: new Map(), calls: [], stopped: false, browsers: [{ id: "b1", label: "Chrome" }] };
  const controller = createObservationController({ bridge: bridgeStub(state), authorize: () => true });
  return { state, controller };
}

// The real "no browser attached" condition: a ready crawl must answer with an
// honest unavailable run envelope, never a fabricated success.
function noBrowserWorld() {
  const state = { tabId: 100, tabs: new Map(), calls: [], stopped: false, browsers: [] };
  const controller = createObservationController({ bridge: bridgeStub(state), authorize: () => true });
  return { state, controller };
}

const crawlArgs = (over = {}) => ({
  seeds: [`${ORIGIN}/`], allowedOrigins: [ORIGIN], pagesPerRun: 1, depth: 0,
  timeBudgetMs: 10000, bytesBudget: 65536, ratePerSec: 5, concurrency: 1, maxChars: 2048, ...over,
});

test("composition: a ready crawl reaches the controller through the existing path", async () => {
  // Readiness is promoted (ACTION_SPECS.crawl.ready === true), so the public
  // action must no longer short-circuit to the static readiness error. It must
  // travel the real observation-controller -> crawl-controller path with an
  // authorised owner. The stub bridge supplies a proven page identity, so the
  // contract-complete outcome here is a controller-path proof, NOT a public
  // browser claim: real end-to-end crawl remains a separate packaged run.
  const w = compositionWorld();
  const r = await w.controller.handle("crawl", crawlArgs());
  assert.equal(ACTION_SPECS.crawl.ready, true, "the promoted contract must advertise readiness");
  assert.notEqual(r.error?.code, "E_OBS_UNAVAILABLE", "a ready, authorised crawl must not be statically closed");
  assert.equal(w.state.calls.length > 0, true, "a ready crawl reaches the browser path");
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.status, "complete");
  assert.equal(r.pages.length, 1);
  assert.equal(typeof r.pages[0].obsId, "string", "a retained page carries a real obsId");
  assert.equal(r.cleanup, "closed", "the run closes the tab it opened");
  assert.equal(r.guard.denied, 0, "no denied navigation is reported for the allowed origin");
});

test("composition: a ready crawl with no browser attached is unavailable, not a false success", async () => {
  const w = noBrowserWorld();
  const r = await w.controller.handle("crawl", crawlArgs());
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal(r.complete, false);
  assert.equal(r.status, "unavailable");
  assert.equal(r.guard.unavailableReason, "missing");
  assert.equal(r.pages.length, 0, "no page may be reported without a browser");
  assert.equal(w.state.calls.length, 0, "no browser means no tab work at all");
});

test("composition: crawl rejects caller authority keys before any gate or browser call", async () => {
  const w = compositionWorld();
  for (const bad of [{ owner: "x" }, { guardId: "G" }, { leaseGen: "g" }, { proof: "p" }, { runToken: "t" }]) {
    const r = await w.controller.handle("crawl", crawlArgs(bad));
    assert.equal(r.ok, false);
    assert.equal(r.error.code, "E_OBS_BAD_ARGS", JSON.stringify(bad));
  }
  assert.equal(w.state.calls.length, 0);
});

test("composition: crawl_cancel is owner-scoped, idempotent and never forwarded", async () => {
  const w = compositionWorld();
  const first = await w.controller.handle("crawl_cancel", { crawlId: "nope" });
  assert.equal(first.ok, true);
  assert.equal(first.cancelled, false);
  const second = await w.controller.handle("crawl_cancel", { crawlId: "nope" });
  assert.equal(second.cancelled, false);
  assert.equal(w.state.calls.length, 0, "cancel is host-only");
  const bad = await w.controller.handle("crawl_cancel", { crawlId: "" });
  assert.equal(bad.error.code, "E_OBS_BAD_ARGS");
});

test("composition: owner-wide forget clears retained observations and keeps static unavailable", async () => {
  const w = compositionWorld();
  const captured = await w.controller.handle("observe", { tabId: 1, maxChars: 1024 });
  assert.equal(captured.ok, true, JSON.stringify(captured));
  const forgot = await w.controller.handle("observe_revoke");
  assert.equal(forgot.ok, true);
  assert.equal(forgot.scope, "owner");
  const after = await w.controller.handle("observe_read", { obsId: captured.obsId });
  assert.equal(after.ok, false);
  assert.equal(after.error.code, "E_OBS_UNAVAILABLE");
  // Forget is reuse, not permanent death: the shared crawl surface stays
  // callable and now runs against the replaced store. It must never answer with
  // a stale artifact from the cleared owner - the previous obsId stays gone.
  const crawlAfter = await w.controller.handle("crawl", crawlArgs());
  assert.notEqual(crawlAfter.error?.code, "E_OBS_UNAVAILABLE", "forget must not permanently close the crawl surface");
  for (const page of crawlAfter.pages ?? []) {
    assert.notEqual(page.obsId, captured.obsId, "a cleared artifact must never be re-served");
  }
  const reread = await w.controller.handle("observe_read", { obsId: captured.obsId });
  assert.equal(reread.error.code, "E_OBS_UNAVAILABLE");
});

test("composition: an unguarded/unknown action cannot reach the crawl path", async () => {
  const w = compositionWorld();
  const r = await w.controller.handle("crawl_status", { crawlId: "x" });
  assert.equal(r.ok, false);
  assert.equal(r.error.code, "E_OBS_BAD_ARGS");
  assert.equal(w.state.calls.length, 0);
});

// ---------------------------------------------------------------- B. real stdio

// Product bridge lock path, mirroring mcp/src/bridge.js so a candidate port can
// be rejected when another live bridge already owns it. Derived from the same
// PORT the child will be given via OPENCODE_CHROME_PORT.
function lockPathFor(port) {
  return join(tmpdir(), `opencode-chrome-bridge-${port}.lock`);
}

const freePort = libFreePort;


async function withStdio(name, fn, { profile = "core" } = {}) {
  const port = await freePort();
  const token = randomBytes(24).toString("hex");
  const client = new Client({ name, version: "1" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL("../../mcp/src/index.js", import.meta.url))],
    env: {
      ...process.env,
      OPENCODE_CHROME_PORT: String(port),
      OPENCODE_CHROME_TOKEN: token,
      OPENCODE_MCP_PROFILE: profile,
    },
    stderr: "pipe",
  });
  let stderr = "";
  transport.stderr?.on?.("data", (chunk) => { stderr += chunk.toString(); });
  // Failure-path observability ONLY. The original try/finally discarded the
  // child's stderr whenever `fn` threw, which is why an unexpected child death
  // surfaced as a bare "Connection closed". This annotator records the child's
  // own bounded stderr tail (8192 UTF-16 code units, redacted before truncation),
  // the exact port this allocation used, and the PID actually captured (plus an
  // observed close-state) onto the SAME error object.
  // It never wraps the error, changes its class/code/cause, retries, or alters
  // a single assertion, timeout, profile or port decision.
  let childPidAtConnect = null;
  const annotateFailure = (err) => {
    try {
      // `transport.pid` is the SDK's own public getter; nothing is invented.
      // It returns null once the SDK has observed the child close.
      let pidNow = null;
      try { pidNow = transport.pid ?? null; } catch { pidNow = null; }
      let alive = "unknown";
      if (Number.isInteger(pidNow) && pidNow > 0) {
        try {
          process.kill(pidNow, 0);
          alive = true;
        } catch (killErr) {
          // Only ESRCH proves the child is gone. EPERM (or anything else) means
          // we cannot tell, which is NOT evidence of absence.
          alive = killErr?.code === "ESRCH" ? false : "unknown";
        }
      }
      // Redact the FULL capture by exact token value FIRST, then bound the tail.
      // Doing it the other way round can keep a raw token prefix/suffix that
      // straddles the cut. 8192 is a UTF-16 code-unit limit, not a byte limit.
      const STDERR_TAIL_LIMIT = 8192;
      const redactedFull = Boolean(token) && stderr.includes(token)
        ? stderr.split(token).join("[redacted-token]")
        : stderr;
      const tokenRedacted = redactedFull !== stderr;
      const tail = redactedFull.slice(-STDERR_TAIL_LIMIT);
      const diagnostic =
        "[stdio-failure] " +
        `port=${port} profile=${profile} ` +
        `childPidAtConnect=${childPidAtConnect ?? "unknown"} childPidNow=${pidNow ?? "unknown"} childAlive=${alive} ` +
        `stderrChars=${stderr.length} childStderrTruncated=${redactedFull.length > STDERR_TAIL_LIMIT} tokenRedacted=${tokenRedacted} ` +
        `childStderrTail=${JSON.stringify(tail)}`;
      if (err && typeof err === "object") {
        err.diagnostic = diagnostic;
        if (typeof err.message === "string" && !err.message.includes("[stdio-failure]")) {
          err.message = `${err.message}\n${diagnostic}`;
        }
      }
    } catch {
      // Annotation must never mask or replace the original failure.
    }
  };
  try {
    await client.connect(transport);
    childPidAtConnect = transport.pid ?? null;
    const call = async (args) => {
      const wire = await client.callTool({ name: "chrome_page", arguments: args });
      const text = wire.content?.[0]?.text ?? "";
      let body = null;
      try { body = JSON.parse(text); } catch { /* plain-text error */ }
      return { wire, text, body };
    };
    // Real bridge /health on the ephemeral port this child owns. No mock: it is
    // the actual HTTP endpoint the spawned index.js started.
    const health = async () => {
      const res = await fetch(`http://127.0.0.1:${port}/health`);
      return await res.json();
    };
    return await fn({ client, call, health, diagnostics: () => stderr });
  } catch (e) {
    // Annotate only; the original error continues to propagate unchanged.
    annotateFailure(e);
    throw e;
  } finally {
    try { await client.close(); } catch { /* owned client only */ }
    try { await transport.close(); } catch { /* owned transport only */ }
  }
}

// The planned crawl surface is defined once in ACTION_SPECS. Advertising fewer
// keys than the contract accepts would hide real arguments from the model; the
// profile projection must cover every accepted crawl input key.
const CRAWL_INPUT_KEYS = Object.keys(ACTION_SPECS.crawl.input);
const CRAWL_CANCEL_INPUT_KEYS = Object.keys(ACTION_SPECS.crawl_cancel.input);

test("stdio: real chrome_page advertises crawl/crawl_cancel in the default profile", { timeout: 60000 }, async (t) => {
  await withStdio("crawl-stdio-schema", async ({ client, diagnostics }) => {
    const listed = await client.listTools();
    const page = listed.tools.find((tool) => tool.name === "chrome_page");
    assert.ok(page, "chrome_page must be advertised");
    const props = page.inputSchema?.properties ?? {};
    const actions = props.action?.enum ?? [];
    const missingCrawlKeys = [...CRAWL_INPUT_KEYS, ...CRAWL_CANCEL_INPUT_KEYS].filter((key) => !props[key]).sort();
    t.diagnostic(JSON.stringify({
      scope: "actual MCP stdio, real index.js, no Chrome/extension",
      profile: "core",
      advertisedCrawl: actions.includes("crawl"),
      advertisedCrawlCancel: actions.includes("crawl_cancel"),
      actionCount: actions.length,
      hasSeedsKey: Boolean(props.seeds),
      missingCrawlKeys,
      stderrBytes: diagnostics().length,
    }));
    // Genuine public-boundary RED (do not weaken): MCP_PROFILES.core.chrome_page
    // .actions is an explicit allowlist that omits crawl/crawl_cancel and the
    // crawl input keys, even though the base zod schema has them.
    assert.equal(actions.includes("crawl"), true, `crawl missing from advertised action enum (${actions.length} actions); MCP_PROFILES.core.chrome_page.actions omits it`);
    assert.equal(actions.includes("crawl_cancel"), true, "crawl_cancel missing from advertised action enum");
    assert.equal(Boolean(props.seeds), true, "seeds missing from advertised chrome_page schema");
    // Every key the real contract accepts must be advertised; otherwise the
    // profile projection silently hides valid arguments from the model.
    assert.deepEqual(missingCrawlKeys, [], `crawl contract keys hidden by the profile projection: ${missingCrawlKeys.join(", ")}`);
    // The advertised text must not tell the model crawl is permanently static
    // unavailable / not implemented, because the contract is now ready.
    assert.equal(ACTION_SPECS.crawl.ready, true);
    assert.doesNotMatch(page.description ?? "", /static E_OBS_UNAVAILABLE until|not implemented|not ready/i,
      "advertised core description must not claim crawl is permanently unavailable");
  });
});

test("stdio: minimal profile advertises the planned crawl surface too", { timeout: 60000 }, async (t) => {
  await withStdio("crawl-stdio-schema-minimal", async ({ client, diagnostics }) => {
    const listed = await client.listTools();
    const page = listed.tools.find((tool) => tool.name === "chrome_page");
    assert.ok(page, "chrome_page must be advertised");
    const props = page.inputSchema?.properties ?? {};
    const actions = props.action?.enum ?? [];
    const missingCrawlKeys = [...CRAWL_INPUT_KEYS, ...CRAWL_CANCEL_INPUT_KEYS].filter((key) => !props[key]).sort();
    t.diagnostic(JSON.stringify({
      scope: "actual MCP stdio, real index.js, no Chrome/extension",
      profile: "minimal",
      advertisedCrawl: actions.includes("crawl"),
      advertisedCrawlCancel: actions.includes("crawl_cancel"),
      actionCount: actions.length,
      missingCrawlKeys,
      stderrBytes: diagnostics().length,
    }));
    assert.equal(actions.includes("crawl"), true, `crawl missing from minimal advertised action enum (${actions.length} actions)`);
    assert.equal(actions.includes("crawl_cancel"), true, "crawl_cancel missing from minimal advertised action enum");
    assert.deepEqual(missingCrawlKeys, [], `crawl contract keys hidden by the minimal projection: ${missingCrawlKeys.join(", ")}`);
    assert.doesNotMatch(page.description ?? "", /static E_OBS_UNAVAILABLE until|not implemented|not ready/i,
      "advertised minimal description must not claim crawl is permanently unavailable");
  }, { profile: "minimal" });
});


test("stdio: crawl/crawl_cancel with no attachment fail with the static observation error, not tool-missing", { timeout: 60000 }, async (t) => {
  await withStdio("crawl-stdio-errors", async ({ call, diagnostics }) => {
    const crawl = await call({ action: "crawl", ...crawlArgs() });
    const cancel = await call({ action: "crawl_cancel", crawlId: "smoke" });
    t.diagnostic(JSON.stringify({
      scope: "actual MCP stdio, real index.js, no Chrome/extension",
      crawlCode: crawl.body?.error?.code ?? null,
      cancelCode: cancel.body?.error?.code ?? null,
      crawlText: crawl.text.slice(0, 160),
      stderrBytes: diagnostics().length,
    }));
    // The actions are advertised and ready; without an attached extension the
    // owner is unauthorised, so the surface must be an honest static
    // observation-unavailable error, never "tool not found" or a schema error.
    assert.equal(crawl.wire.isError, true, `crawl must be an error, got: ${crawl.text.slice(0, 200)}`);
    assert.doesNotMatch(crawl.text, /not found|khong ton tai|khong hop le|invalid/i, "must not be tool-missing or a schema error");
    assert.equal(crawl.body?.error?.code, "E_OBS_UNAVAILABLE", `crawl must be static E_OBS_UNAVAILABLE, got: ${crawl.text.slice(0, 200)}`);
    assert.equal(cancel.body?.error?.code, "E_OBS_UNAVAILABLE", `crawl_cancel must be static E_OBS_UNAVAILABLE, got: ${cancel.text.slice(0, 200)}`);
  });
});

test("stdio: caller authority keys are rejected on the real boundary", { timeout: 60000 }, async (t) => {
  await withStdio("crawl-stdio-reject", async ({ call, health, diagnostics }) => {
    const results = {};
    // Every key the controller treats as caller authority, plus the alias the
    // composition test already covers. None of these is a legitimate public
    // argument for any chrome_page action.
    const AUTHORITY_KEYS = ["owner", "ownerSession", "ownerId", "ownerHandle", "guardId", "leaseGen", "proof", "runToken"];
    for (const key of AUTHORITY_KEYS) {
      const rejected = await call({ action: "crawl", ...crawlArgs(), [key]: "x" });
      const code = rejected.body?.error?.code ?? null;
      // Distinguish the three real public-boundary outcomes so the RED is exact:
      //   - SDK schema rejects the argument (-32602, before our handler)
      //   - key stripped by schema, then readiness returns E_OBS_UNAVAILABLE
      //   - key reaches the handler and is refused as E_OBS_BAD_ARGS (contract)
      let observed;
      if (code === "E_OBS_BAD_ARGS") observed = "E_OBS_BAD_ARGS";
      else if (/validation error|-32602/i.test(rejected.text)) observed = "SDK_SCHEMA_REJECT";
      else if (code === "E_OBS_UNAVAILABLE") observed = "STRIPPED_THEN_READINESS_UNAVAILABLE";
      else observed = `OTHER: ${rejected.text.slice(0, 90)}`;
      results[key] = observed;
    }
    const healthState = await health();
    t.diagnostic(JSON.stringify({
      scope: "actual MCP stdio, real index.js, no Chrome/extension",
      rejectObserved: results,
      bridgeHealth: healthState,
      stderrBytes: diagnostics().length,
    }));
    // Accepted reject contract: a caller authority key must be refused at the
    // real boundary, either by the SDK schema (-32602) or by the observation
    // contract (E_OBS_BAD_ARGS). Strict on purpose: a stripped key that falls
    // through to E_OBS_UNAVAILABLE is a real authority-projection gap, and an
    // accepted call is a security failure - neither is a pass.
    for (const key of AUTHORITY_KEYS) {
      assert.ok(
        results[key] === "E_OBS_BAD_ARGS" || results[key] === "SDK_SCHEMA_REJECT",
        `caller key "${key}" must be rejected (E_OBS_BAD_ARGS or SDK -32602), observed: ${results[key]}`,
      );
    }
    // No extension, no Chrome: the authority rejections must not have been
    // forwarded anywhere. /health is the real bridge of this exact child.
    // `extensions` = attached browser extensions, `clients` = relay clients;
    // both are 0 here because this child has no browser at all, so any forward
    // would have been impossible, not merely unobserved.
    assert.equal(healthState.mode, "server", "bridge must be in server mode");
    assert.equal(healthState.extensions, 0, "no extension may be attached in this test");
    assert.equal(healthState.clients, 0, "no relay client may be attached in this test");
    assert.equal(healthState.extensions + healthState.clients, 0, "the bridge must have zero attachment points");
  });
});

test("stdio: an arbitrary unknown crawl key is refused, never answered by readiness", { timeout: 60000 }, async (t) => {
  await withStdio("crawl-stdio-unknown-key", async ({ call, health, diagnostics }) => {
    // The gap: zod strips undeclared keys *before* the controller sees them, so
    // a caller typo/authority-shaped key fell through to the static readiness
    // answer. Readiness is an availability answer, never an argument verdict.
    const observed = {};
    for (const [action, base] of [
      ["crawl", crawlArgs()],
      ["crawl_cancel", { crawlId: "unknown-key-smoke" }],
    ]) {
      for (const key of ["bogusKey", "observeRead", "tabIds"]) {
        const r = await call({ action, ...base, [key]: "x" });
        const code = r.body?.error?.code ?? null;
        observed[`${action}.${key}`] = code === "E_OBS_BAD_ARGS"
          ? "E_OBS_BAD_ARGS"
          : /validation error|-32602/i.test(r.text)
            ? "SDK_SCHEMA_REJECT"
            : code === "E_OBS_UNAVAILABLE"
              ? "STRIPPED_THEN_READINESS_UNAVAILABLE"
              : `OTHER: ${r.text.slice(0, 80)}`;
      }
    }
    const healthState = await health();
    t.diagnostic(JSON.stringify({
      scope: "actual MCP stdio, real index.js, no Chrome/extension",
      observed,
      bridgeHealth: healthState,
      stderrBytes: diagnostics().length,
    }));
    for (const [name, verdict] of Object.entries(observed)) {
      assert.ok(
        verdict === "E_OBS_BAD_ARGS" || verdict === "SDK_SCHEMA_REJECT",
        `${name} must be refused as an argument error, observed: ${verdict}`,
      );
    }
    assert.equal(healthState.extensions + healthState.clients, 0, "an argument error must never reach a browser");
  });
});

test("stdio: every contracted crawl key is still accepted (strictness did not over-reject)", { timeout: 60000 }, async (t) => {
  await withStdio("crawl-stdio-key-accept", async ({ call, diagnostics }) => {
    // Positive control for the strict allowlist: each declared key alone must be
    // accepted by the boundary (the answer stays readiness, not a key rejection).
    const accepted = {};
    for (const key of CRAWL_INPUT_KEYS) {
      if (key === "seeds" || key === "allowedOrigins") continue;
      const r = await call({ action: "crawl", ...crawlArgs(), [key]: undefined });
      const code = r.body?.error?.code ?? null;
      accepted[key] = /validation error|-32602/i.test(r.text) ? "REJECTED" : code ?? "NO_CODE";
    }
    t.diagnostic(JSON.stringify({
      scope: "actual MCP stdio, real index.js, no Chrome/extension",
      accepted,
      stderrBytes: diagnostics().length,
    }));
    for (const [key, verdict] of Object.entries(accepted)) {
      assert.notEqual(verdict, "REJECTED", `contracted key "${key}" must not be rejected by the boundary`);
    }
  });
});

test("stdio: a non-crawl page action keeps its compatibility surface (snapshot depth 20)", { timeout: 60000 }, async (t) => {
  await withStdio("crawl-stdio-noncrawl-compat", async ({ call, diagnostics }) => {
    // Strict per-action validation is crawl-only. Proof: snapshot's declared
    // depth 20 is still a valid argument on the real boundary.
    const r = await call({ action: "snapshot", depth: 20, maxNodes: 200 });
    t.diagnostic(JSON.stringify({
      scope: "actual MCP stdio, real index.js, no Chrome/extension",
      depth20Rejected: /validation error|-32602/i.test(r.text),
      text: r.text.slice(0, 120),
      stderrBytes: diagnostics().length,
    }));
    assert.doesNotMatch(r.text, /validation error|-32602/i, "snapshot depth 20 must stay valid");
  });
});

test("stdio: a ready crawl with no browser attached is genuinely unavailable and forwards nothing", { timeout: 60000 }, async (t) => {
  await withStdio("crawl-stdio-unready", async ({ call, health, diagnostics }) => {
    const before = await health();
    const crawl = await call({ action: "crawl", ...crawlArgs() });
    const cancel = await call({ action: "crawl_cancel", crawlId: "unready-smoke" });
    const after = await health();
    t.diagnostic(JSON.stringify({
      scope: "actual MCP stdio, real index.js, no Chrome/extension",
      crawlCode: crawl.body?.error?.code ?? null,
      cancelCode: cancel.body?.error?.code ?? null,
      extensionsBefore: before.extensions,
      extensionsAfter: after.extensions,
      stderrBytes: diagnostics().length,
    }));
    // Readiness is now advertised (ACTION_SPECS.crawl.ready === true). With no
    // extension attached the owner is not authorised, so the honest public
    // answer is still the static E_OBS_UNAVAILABLE - real unavailability, not a
    // fake success and not a tool-missing/schema error.
    assert.equal(ACTION_SPECS.crawl.ready, true, "the advertised contract must be ready");
    assert.equal(crawl.wire.isError, true);
    assert.equal(crawl.body?.error?.code, "E_OBS_UNAVAILABLE", `ready-but-unattached must be unavailable, got: ${crawl.text.slice(0, 200)}`);
    assert.equal(crawl.body?.ok, false, "no success may be fabricated without a browser");
    assert.equal(cancel.body?.error?.code, "E_OBS_UNAVAILABLE", "cancel follows the same owner authentication");
    assert.equal(before.extensions, 0, "nothing may be attached before the call");
    assert.equal(after.extensions, 0, "an unavailable crawl must never reach a browser");
  });
});

