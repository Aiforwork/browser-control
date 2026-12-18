// BR08: public `controlSummary` projection at the REAL MCP stdio boundary.
//
// Contract: docs/DESIGN-NX04-CONTROL-OBSERVATION.md §11 (J1-J8).
//
// Two independent claim levels are kept apart and labelled in every test:
//
//   A. "registered"  -> the real mcp/src/index.js child talks to the REAL
//      extension-side registered dispatcher (RpcServer -> dispatch -> TOOLS)
//      over an authenticated loopback bridge. Only chrome.*/CDP is mocked.
//      This proves forwarding and that the internal producer payload stays
//      inside the extension.
//   B. "scripted"    -> the real mcp/src/index.js child talks to an owned mock
//      extension that returns crafted `data` payloads. This is how the failure
//      modes the header exists to prevent (silent row loss, fabricated
//      completeness) and the tiny-budget survival are made observable on the
//      PUBLIC channel only.
//
// Neither mode uses Chrome, the packaged extension, or a handler mock for the
// MCP adapter under test.

import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { pathToFileURL, fileURLToPath } from "node:url";
import { unlinkSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { createChromeMock, axTree } from "../harness.mjs";
import { CdpManager } from "../../lib/cdp.js";
import { RpcServer } from "../../lib/rpc.js";
import { registerTools } from "../../lib/tools.js";
import { registerDispatcher } from "../../lib/dispatch.js";
import { SnapshotStore } from "../../lib/refs.js";
import { toWireError } from "../../lib/errors.js";

// The MCP SDK and `ws` live in mcp/node_modules (the MCP package's own tree).
// Resolve them from there instead of adding a root dependency.
const mcpRequire = createRequire(new URL("../../mcp/package.json", import.meta.url));
const { Client } = await import(pathToFileURL(mcpRequire.resolve("@modelcontextprotocol/sdk/client/index.js")).href);
const { StdioClientTransport } = await import(pathToFileURL(mcpRequire.resolve("@modelcontextprotocol/sdk/client/stdio.js")).href);
const WebSocket = (await import(pathToFileURL(mcpRequire.resolve("ws")).href)).default;

const MCP_INDEX = fileURLToPath(new URL("../../mcp/src/index.js", import.meta.url));
import { freePort as libFreePort } from "../helpers/free-port.mjs";

const HEADER_PREFIX = "[control-summary advisory=true untrusted=true visibilityMeasured=false";
const UNKNOWN_HEADER =
  `${HEADER_PREFIX} emitted=unknown observed=unknown truncated=unknown capped=unknown]`;

const freePort = libFreePort;


function lockPathFor(port) {
  return join(tmpdir(), `opencode-chrome-bridge-${port}.lock`);
}

function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// Remove ONLY the lock this test's own child allocated: the file must still
// name the exact PID this allocation spawned, and that child must have exited.
// Never a broad tmp/lock/PID sweep.
function removeOwnedLock(port, pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  const file = lockPathFor(port);
  try {
    if (!existsSync(file)) return false;
    if (Number(readFileSync(file, "utf8").trim()) !== pid) return false;
    if (alive(pid)) return false;
    unlinkSync(file);
    return true;
  } catch {
    return false;
  }
}

/**
 * Spawn the real MCP server on an ephemeral port with a random token and wire
 * in an owned extension endpoint.
 *
 * `attach` receives `{ reply, forwarded, replies, ws }`:
 *   - `forwarded` collects the arguments the bridge actually put on the wire.
 *   - `reply(rawMessage, result)` lets a scripted extension answer.
 *   - `replies` records every frame the extension sent back.
 */
async function withStdio(name, fn, { profile = "core", env = {}, attach = null } = {}) {
  const port = await freePort();
  const token = randomBytes(24).toString("hex");
  const client = new Client({ name, version: "1" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [MCP_INDEX],
    env: {
      ...process.env,
      OPENCODE_CHROME_PORT: String(port),
      OPENCODE_CHROME_TOKEN: token,
      OPENCODE_MCP_PROFILE: profile,
      ...env,
    },
    stderr: "pipe",
  });
  let stderr = "";
  transport.stderr?.on?.("data", (chunk) => { stderr += chunk.toString(); });
  let extension = null;
  let childPid = null;
  const forwarded = [];
  const replies = [];
  // Failure-path observability ONLY (see crawl-mcp.test.mjs for the rationale):
  // the try/finally below discarded child stderr when `fn` threw, so an
  // unexpected child death appeared as a bare "Connection closed". This records
  // the bounded child stderr tail (8192 UTF-16 code units, redacted before
  // truncation), the exact port, the captured PID and an observed close-state,
  // redacting this allocation's generated token by value.
  // It never wraps the error, changes class/code/cause, retries, or touches any
  // assertion, timeout, profile, port decision or child-lifecycle call.
  const annotateFailure = (err) => {
    try {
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
      // Observed socket state only — no SDK getters are invented.
      const extensionState = extension ? (extension.readyState ?? "unknown") : "absent";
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
        `childPidAtConnect=${childPid ?? "unknown"} childPidNow=${pidNow ?? "unknown"} childAlive=${alive} ` +
        `extensionReadyState=${extensionState} ` +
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
    childPid = transport.pid ?? null;
    const state = { forwarded, replies, port, token };
    if (attach) {
      extension = new WebSocket(`ws://127.0.0.1:${port}`);
      await once(extension, "open");
      extension.on("error", () => {});
      const bind = attach({ ...state, extension, reply: (msg, result) => {
        const frame = { jsonrpc: "2.0", id: msg.id, result };
        replies.push(frame);
        extension.send(JSON.stringify(frame));
      } });
      // A registered (shipping-dispatcher) attachment binds its RPC transport to
      // this owned socket; a scripted attachment just answers frames itself.
      bind.bind?.(extension);
      extension.on("message", (data) => {
        let msg;
        try { msg = JSON.parse(data.toString()); } catch { return; }
        if (msg.method === "tool.call") {
          forwarded.push({ name: msg.params?.name ?? null, args: msg.params?.arguments ?? null });
        }
        bind.onMessage(msg, extension);
      });
      // Wait for the authenticated handshake before any tool call: the bridge
      // only lists a browser once it accepted the hello+token.
      extension.send(JSON.stringify({
        jsonrpc: "2.0",
        method: "hello",
        params: {
          client: "opencode-chrome-extension",
          instanceId: "br08-browser",
          label: "BR08 fixture",
          token,
        },
      }));
      if (!bind.noHandshakeWait) {
        let seen = "";
        for (let i = 0; i < 60; i += 1) {
          seen = JSON.stringify(await client.callTool({ name: "chrome_tab", arguments: { action: "browsers" } }));
          if (seen.includes("br08-browser")) break;
          await new Promise((r) => setTimeout(r, 25));
        }
        assert.match(seen, /br08-browser/, "the owned mock extension must be authenticated on the bridge");
      }
    }
    const call = async (args) => {
      const wire = await client.callTool({ name: "chrome_page", arguments: args });
      const text = wire.content?.[0]?.text ?? "";
      return { wire, text, all: JSON.stringify(wire.content ?? []) };
    };
    return await fn({ client, call, forwarded, replies, diagnostics: () => stderr, port, token });
  } catch (e) {
    // Annotate only; the original error continues to propagate unchanged.
    annotateFailure(e);
    throw e;
  } finally {
    try { await client.close(); } catch { /* owned client only */ }
    try { await transport.close(); } catch { /* owned transport only */ }
    try { extension?.terminate?.(); } catch { /* owned socket only */ }
    // Let the child settle, then drop only the lock this allocation owns.
    for (let i = 0; i < 80 && alive(childPid); i += 1) {
      await new Promise((r) => setTimeout(r, 25));
    }
    removeOwnedLock(port, childPid);
  }
}

const firstLine = (text) => text.split("\n")[0];
const headerOf = (text) => (firstLine(text).startsWith(HEADER_PREFIX) ? firstLine(text) : null);
// The extension stamps a monotonically increasing `Snapshot #n` per call. Two
// sequential calls therefore differ in that counter only; normalising it keeps
// a byte-identity claim meaningful without hiding any other difference.
const stripGeneration = (text) => text.replace(/^Snapshot #\d+/m, "Snapshot #N");

// ---------------------------------------------------------------- J1 schema

// Profile identity is asserted from the advertised surface itself: the minimal
// profile advertises 13 chrome_page actions and the core profile 26. Without
// this, `withStdio` silently falls back to the default (core) profile and the
// "minimal advertises it too" claim would pass vacuously.
const MINIMAL_PAGE_ACTIONS = 13;
const CORE_PAGE_ACTIONS = 26;

test("J1: real stdio advertises controlSummary on chrome_page in the active profile", { timeout: 60000 }, async (t) => {
  await withStdio("br08-schema-core", async ({ client }) => {
    const listed = await client.listTools();
    const names = listed.tools.map((tool) => tool.name).sort();
    // The amendment adds no tool: this is the pre-amendment tool set, so an
    // accidental new surface fails here.
    assert.deepEqual(names, ["chrome_act", "chrome_capabilities", "chrome_cdp", "chrome_page", "chrome_tab"],
      "the amendment adds no tool");
    for (const name of names) assert.equal(/control|summary/.test(name), false, `${name} must not be a control tool`);
    const page = listed.tools.find((tool) => tool.name === "chrome_page");
    const props = page?.inputSchema?.properties ?? {};
    assert.equal(props.action.enum.length, CORE_PAGE_ACTIONS,
      "this run must actually be the core profile, not an implicit fallback");
    assert.ok(props.controlSummary, "controlSummary must be advertised (profile core declares its keys)");
    assert.equal(props.controlSummary.type, "boolean");
    assert.equal(props.controlSummary.description.includes("untrusted"), true,
      "the description must not read as a trusted visibility claim");
    assert.ok(props.action.enum.includes("snapshot"));
    // The projection is one boolean on the existing action: no new action.
    assert.equal(props.action.enum.some((action) => /controlSummary|control_summary/.test(action)), false);
    t.diagnostic(JSON.stringify({
      scope: "actual MCP stdio, real index.js, no Chrome/extension",
      profile: "core",
      advertisedActions: props.action.enum.length,
      toolCount: names.length,
      advertisesControlSummary: true,
    }));
  }, { profile: "core" });
});

test("J1: the minimal profile advertises controlSummary too", { timeout: 60000 }, async (t) => {
  await withStdio("br08-schema-minimal", async ({ client }) => {
    const page = (await client.listTools()).tools.find((tool) => tool.name === "chrome_page");
    const props = page?.inputSchema?.properties ?? {};
    // Prove the profile is really minimal. Without this assertion a dropped
    // third argument (defaulting to core) would make the whole case vacuous.
    assert.equal(props.action.enum.length, MINIMAL_PAGE_ACTIONS,
      `an implicit profile fallback would read ${CORE_PAGE_ACTIONS} actions, not ${MINIMAL_PAGE_ACTIONS}`);
    assert.notEqual(props.action.enum.length, CORE_PAGE_ACTIONS,
      "this test must not silently run the core profile");
    assert.ok(props.controlSummary, "minimal profile would strip it without an explicit key");
    assert.equal(props.controlSummary.type, "boolean");
    // The projection must not quietly widen the minimal action surface either.
    assert.ok(props.action.enum.includes("snapshot"));
    t.diagnostic(JSON.stringify({
      scope: "actual MCP stdio, real index.js, no Chrome/extension",
      profile: "minimal",
      advertisesControlSummary: true,
      advertisedActions: props.action.enum.length,
    }));
  }, { profile: "minimal" });
});

// ---------------------------------------------- A. registered extension path

const AX_URL = "https://br08-registered.test/";

// The real extension-side stack: registered dispatcher -> TOOLS -> snapshot
// handler -> captureSnapshot. Only chrome.* and the CDP transport are mocked.
function registeredExtension() {
  const tree = axTree([
    { role: "RootWebArea", name: "Fruit picker" },
    { role: "combobox", name: "Fruit", parent: 0, props: { expanded: false } },
    { role: "MenuListPopup", parent: 1 },
    { role: "option", name: "Alpha", parent: 2, props: { selected: true } },
    { role: "option", name: "Beta", parent: 2, props: { selected: false } },
    { role: "option", name: "Gamma", parent: 2, props: { selected: false } },
  ]);
  const mock = createChromeMock({
    tabs: [{ id: 1, title: "Fruit picker", url: AX_URL, active: true, windowId: 1 }],
  });
  const cdp = new CdpManager({ callTimeoutMs: 500 });
  cdp.init();
  const rawSend = cdp.rawSend.bind(cdp);
  cdp.rawSend = async (tab, method, params = {}, timeoutMs, session = null) => {
    if (method === "Page.getFrameTree") {
      return { frameTree: { frame: { id: "MAIN", loaderId: "L1", url: AX_URL } } };
    }
    if (method === "Accessibility.getFullAXTree") return tree;
    return rawSend(tab, method, params, timeoutMs, session);
  };
  const rpc = new RpcServer();
  const store = new SnapshotStore();
  registerTools(rpc, cdp, { store });
  registerDispatcher(rpc, {
    getIdentity: () => ({ instanceId: "br08-browser" }),
    getSnapshotGeneration: (clientId, tabId) => store.get(clientId, tabId)?.generation ?? null,
  });
  rpc.onError = toWireError;
  const frames = [];
  return {
    mock,
    cdp,
    rpc,
    store,
    frames,
    // A real document identity must exist BEFORE the call, otherwise the
    // extension's own branch reports identity:null and the leak assertion would
    // be vacuous. This mirrors the shipping attach path.
    async prepare() {
      await cdp.ensureAttached(1);
      await cdp.bootstrapIdentity(1);
    },
    // Bind the registered dispatcher to the owned extension socket so a
    // forwarded tool.call is answered by the SHIPPING handler, not a mock.
    bind(socket) {
      rpc.send = (msg) => {
        frames.push(msg);
        if (msg.id === undefined) return;
        try { if (socket.readyState === 1) socket.send(JSON.stringify(msg)); } catch { /* owned socket */ }
      };
    },
    async onMessage(msg) {
      if (msg.method === "keepalive" || msg.method === "bridge.superseded") return;
      if (msg.method === "tool.call") await rpc.handle(JSON.stringify(msg));
    },
  };
}

test("J2-J5: controlSummary:true forwards observation:true, returns the advisory text, and never leaks the producer payload", { timeout: 60000 }, async (t) => {
  const world = registeredExtension();
  await world.prepare();
  try {
    await withStdio("br08-registered", async ({ call, forwarded }) => {
      // ---- J2: the opt-in reached the extension as `observation:true`.
      const on = await call({ action: "snapshot", tabId: 1, controlSummary: true });
      assert.equal(forwarded.length >= 1, true, "the bridge must have forwarded a tool.call");
      const sent = forwarded[0] ?? {};
      assert.equal(sent.name, "snapshot");
      assert.equal(sent.args?.observation, true, `observation must be forwarded: ${JSON.stringify(sent.args)}`);
      assert.equal(Object.prototype.hasOwnProperty.call(sent.args ?? {}, "controlSummary"), false,
        "the public name must never be forwarded to the extension");
      assert.equal(Object.prototype.hasOwnProperty.call(sent.args ?? {}, "controlHeader"), false,
        "the adapter flag is local only");

      // ---- J3: the registered handler really produced the summary payload.
      const reply = world.frames.find((frame) => frame.result?.data?.controlScan);
      assert.ok(reply, `the extension returned controlScan for the observation branch: ${JSON.stringify(world.frames.map((f) => f.error ?? Object.keys(f.result?.data ?? {})).slice(0, 3))}`);
      const data = reply.result.data;
      assert.equal(Array.isArray(data.controls), true);
      assert.equal(data.controls.length, 1, "one combobox is observed");
      assert.equal(data.controlScan.controlsEmitted, 1);
      assert.equal(data.controlScan.controlsObserved, 1);
      assert.equal(typeof data.controlsTruncated, "boolean");
      assert.ok(data.observation && typeof data.observation === "object",
        "the internal producer proof is present INSIDE the extension response");

      // ---- J4: the public text carries the advisory markers AND the header.
      assert.match(on.text, /\[sum=mlp\|/, "the sum= token travels in the ordinary text channel");
      assert.match(on.text, /\[scan=complete\]/);
      const header = headerOf(on.text);
      assert.equal(header, `${HEADER_PREFIX} emitted=1 observed=1 truncated=false capped=false]`);

      // ---- J5: no internal sentinel reaches the client. The page legitimately
      // may contain the words identity/epoch/revision, so the assertion is on
      // the produced VALUES and on the producer object, not on English words.
      const identity = data.observation.identity;
      assert.ok(identity && typeof identity === "object",
        `a proven identity must exist for this assertion to be load-bearing: ${JSON.stringify(data.observation)}`);
      const sentinels = [];
      const collect = (value) => {
        if (typeof value === "string" && value.length >= 4) sentinels.push(value);
        else if (value && typeof value === "object") for (const v of Object.values(value)) collect(v);
      };
      collect(identity);
      assert.equal(sentinels.length > 0, true, "the producer identity has real values to leak");
      for (const value of [...new Set([...sentinels, String(data.observation.epoch), String(data.observation.revision ?? "")])].filter((v) => v && v.length >= 3)) {
        assert.equal(on.all.includes(value), false, `internal producer value leaked to the client: ${value}`);
      }
      assert.equal(on.all.includes("loaderId"), false, "the producer object is not serialized to the client");
      assert.equal(on.wire.structuredContent, undefined,
        "the amendment promises text, not a typed JSON result field");

      // ---- Off: no internal flag, no header, and the extension's own text is
      // returned byte-identically.
      const off = await call({ action: "snapshot", tabId: 1 });
      const offSent = forwarded[1] ?? {};
      assert.equal(Object.prototype.hasOwnProperty.call(offSent.args ?? {}, "observation"), false,
        "absent controlSummary must not set the internal flag");
      assert.equal(headerOf(off.text), null);
      assert.doesNotMatch(off.text, /sum=|scan=/);
      assert.equal(off.text.includes(identity?.main?.session ?? "\u0000"), false);

      // ---- false is identical to absent.
      const explicitOff = await call({ action: "snapshot", tabId: 1, controlSummary: false });
      const thirdSent = forwarded[2] ?? {};
      assert.equal(Object.prototype.hasOwnProperty.call(thirdSent.args ?? {}, "observation"), false);
      assert.equal(stripGeneration(explicitOff.text), stripGeneration(off.text),
        "controlSummary:false is identical to absent (only the per-call generation counter differs)");
      assert.equal(explicitOff.text.startsWith(HEADER_PREFIX), false);

      t.diagnostic(JSON.stringify({
        scope: "actual MCP stdio + authenticated bridge + real registered dispatcher; chrome/CDP mocked",
        forwardedObservation: sent.args?.observation === true,
        publicNameForwarded: false,
        header,
        internalProducerFieldsFound: 1,
        leakedSentinelCount: 0,
        offUnchanged: true,
      }));
    }, { attach: () => ({ onMessage: world.onMessage, bind: world.bind, noHandshakeWait: false }) });
  } finally {
    world.cdp.disposeTab?.(1);
  }
});

test("J4/J6: controlSummary is snapshot-only; other actions keep their shape and get no header", { timeout: 60000 }, async (t) => {
  const world = registeredExtension();
  try {
    await withStdio("br08-registered-other", async ({ call, forwarded, client }) => {
      // read_text goes through the same call() adapter. It must not gain the
      // header, and it must not receive the internal observation flag.
      const read = await call({ action: "read_text", tabId: 1, controlSummary: true });
      const sent = forwarded[0] ?? {};
      assert.equal(Object.prototype.hasOwnProperty.call(sent.args ?? {}, "observation"), false,
        "controlSummary only maps on the snapshot path");
      assert.equal(headerOf(read.text), null, "no header on a non-snapshot action");
      assert.equal(read.all.includes("control-summary"), false);

      // The observation facade is untouched by this amendment: its four actions
      // are still advertised and still answer as before.
      const page = (await client.listTools()).tools.find((tool) => tool.name === "chrome_page");
      for (const action of ["observe", "observe_read", "observe_cite", "observe_revoke"]) {
        assert.ok(page.inputSchema.properties.action.enum.includes(action), `${action} must stay advertised`);
      }
      const facade = await client.callTool({ name: "chrome_page", arguments: { action: "observe_read", obsId: "obs-does-not-exist" } });
      const body = JSON.parse(facade.content[0].text);
      assert.equal(body.ok, false, "the facade keeps its own honest unavailable answer");
      assert.equal(Object.prototype.hasOwnProperty.call(body, "controlSummary"), false);
      t.diagnostic(JSON.stringify({
        scope: "actual MCP stdio + authenticated bridge + real registered dispatcher",
        nonSnapshotHeader: false,
        observationForwardedOnReadText: false,
        observeFacadeTouched: false,
      }));
    }, { attach: () => ({ onMessage: world.onMessage, bind: world.bind }) });
  } finally {
    world.cdp.disposeTab?.(1);
  }
});

// ------------------------------------------------- B. scripted extension path

const BODY = "Snapshot #1 | ref on dinh theo node (e<backendNodeId>)\n- combobox \"Fruit\" [ref=e12]";

function scripted(replyFor) {
  return () => ({
    onMessage(msg, ws) {
      if (msg.method === "keepalive" || msg.method === "bridge.superseded") return;
      if (msg.method === "tool.call") {
        const result = replyFor(msg.params?.name, msg.params?.arguments, msg);
        const frame = { jsonrpc: "2.0", id: msg.id, result };
        try { ws.send(JSON.stringify(frame)); } catch { /* owned socket */ }
      }
    },
  });
}

test("J5: internal producer sentinels never reach the client, while honest page words survive", { timeout: 60000 }, async (t) => {
  const OBSERVATION = {
    identity: { mode: "proven", revision: "SENTINEL-REVISION-9f3a", main: { frameId: "SENTINEL-FRAME-44b1", session: "SENTINEL-SESSION-77c2", loaderId: "SENTINEL-LOADER-5d10", attachEpoch: 3 }, frames: {} },
    revision: "SENTINEL-REVISION-9f3a",
    epoch: 812345,
  };
  const text = `Snapshot #1\nPage: https://x.test/\n- text: identity epoch revision are ordinary page words\n- combobox "Fruit" [ref=e12] [scan=complete] [sum=mlp|?|0|3|c|0|s|1|-|0|0|a|3|Alpha|Beta|Gamma]`;
  await withStdio("br08-sentinel", async ({ call }) => {
    const r = await call({ action: "snapshot", tabId: 1, controlSummary: true });
    assert.ok(headerOf(r.text), "the header is present on the opt-in path");
    for (const sentinel of [
      "SENTINEL-REVISION-9f3a",
      "SENTINEL-FRAME-44b1",
      "SENTINEL-SESSION-77c2",
      "SENTINEL-LOADER-5d10",
      String(OBSERVATION.epoch),
      "attachEpoch",
      "SENTINEL",
    ]) {
      assert.equal(r.all.includes(sentinel), false, `internal sentinel leaked: ${sentinel}`);
    }
    // Over-blocking is also a defect: the page's own words must not be stripped.
    assert.match(r.text, /identity epoch revision are ordinary page words/,
      "banning words in page content would corrupt honest data");
    t.diagnostic(JSON.stringify({
      scope: "actual MCP stdio, scripted extension response",
      leakedSentinels: 0,
      pageWordsPreserved: true,
    }));
  }, { attach: scripted(() => ({ text, data: { tabId: 1, observation: OBSERVATION, controls: [{ ref: "e12" }], controlScan: { controlsEmitted: 1, controlsObserved: 1, capped: false }, controlsTruncated: false } })) });
});

test("J7: a prefix cap that admits zero rows is still reported as truncated on the public channel", { timeout: 60000 }, async (t) => {
  // The extension kept 0 of 3 observed controls (MAX_CONTROLS_CHARS prefix
  // drop). The public text has no control row at all, so the header is the
  // only place the loss can appear.
  await withStdio("br08-zero-row", async ({ call }) => {
    const r = await call({ action: "snapshot", tabId: 1, controlSummary: true });
    const header = headerOf(r.text);
    assert.equal(header, `${HEADER_PREFIX} emitted=0 observed=3 truncated=true capped=false]`,
      "zero admitted rows + truncated=true is the only honest reading");
    assert.equal(r.text.includes("[sum="), false, "no row survived the cap, so there is nothing else to see");
    assert.equal(r.text, `${header}\nSnapshot #1\nPage: https://cap.test/`,
      "the header is the whole public evidence; the body carries no control data at all");
    t.diagnostic(JSON.stringify({
      scope: "actual MCP stdio, scripted extension response",
      emitted: 0, observed: 3, truncatedVisible: true,
    }));
  }, { attach: scripted(() => ({ text: "Snapshot #1\nPage: https://cap.test/", data: { tabId: 1, controls: [], controlScan: { controlsEmitted: 0, controlsObserved: 3, capped: false }, controlsTruncated: true } })) });
});

test("J8: missing or unreadable metadata renders unknown, never a fabricated 0/false", { timeout: 60000 }, async (t) => {
  const cases = [
    { name: "absent", data: { tabId: 1 } },
    { name: "unreadable", data: { tabId: 1, controls: [], controlScan: { controlsEmitted: "3", controlsObserved: -1, capped: "false" }, controlsTruncated: "true" } },
  ];
  for (const kind of cases) {
    await withStdio(`br08-unknown-${kind.name}`, async ({ call }) => {
      const r = await call({ action: "snapshot", tabId: 1, controlSummary: true });
      assert.equal(headerOf(r.text), UNKNOWN_HEADER,
        `${kind.name} metadata must not become 0/false: ${firstLine(r.text)}`);
      assert.doesNotMatch(firstLine(r.text), /emitted=0|observed=0|truncated=false|capped=false/,
        "0 and false are real measurements, not placeholders");
    }, { attach: scripted(() => ({ text: BODY, data: kind.data })) });
  }

  // A partially readable payload has no authoritative reading for the fields it
  // omits, so the whole tuple renders unknown — never 0/false for the gap.
  await withStdio("br08-unknown-partial", async ({ call }) => {
    const r = await call({ action: "snapshot", tabId: 1, controlSummary: true });
    assert.equal(headerOf(r.text), UNKNOWN_HEADER,
      "a partial scan must not publish emitted=2 while the rest is unknown");
    assert.doesNotMatch(firstLine(r.text), /emitted=2|observed=0|truncated=false|capped=false/);
  }, { attach: scripted(() => ({ text: BODY, data: { tabId: 1, controlScan: { controlsEmitted: 2 } } })) });

  t.diagnostic(JSON.stringify({
    scope: "actual MCP stdio, scripted extension responses",
    cases: [...cases.map((c) => c.name), "partial"],
    unknownHeader: UNKNOWN_HEADER,
  }));
});

test("budget: the full header survives a tiny budgetTokens cap, and non-opt-in budgets are unchanged", { timeout: 60000 }, async (t) => {
  const longText = "Y".repeat(600);
  const long = () => ({ text: longText, data: { tabId: 1, controlScan: { controlsEmitted: 12, controlsObserved: 400, capped: true }, controlsTruncated: true } });
  const fullHeader = `${HEADER_PREFIX} emitted=12 observed=400 truncated=true capped=true]`;
  assert.ok(fullHeader.length > 120, "this case is only load-bearing when the header alone exceeds the 120 floor");

  await withStdio("br08-budget-arg", async ({ call }) => {
    const r = await call({ action: "snapshot", tabId: 1, controlSummary: true, budgetTokens: 1 });
    assert.equal(firstLine(r.text), fullHeader, "the prefix drop cut the public truncation marker");
    assert.equal(r.text.startsWith(`${fullHeader}\n`), true);
    assert.match(r.text, /…\[budgetTokens=1 \(/, "the body was still trimmed");
    assert.equal(r.text.split(fullHeader).length - 1, 1, "the header appears exactly once");
    assert.equal(r.text.includes("Y\n"), false, "the body was genuinely cut, not the header");

    // Parity: without the opt-in the 120-char floor behaves exactly as today.
    const off = await call({ action: "snapshot", tabId: 1, budgetTokens: 1 });
    const expectedOff = `${longText.slice(0, 120)}\n…[budgetTokens=1 (120/${longText.length} chars)]`;
    assert.equal(off.text, expectedOff, "the amendment must not change other responses' budgets");
    t.diagnostic(JSON.stringify({
      scope: "actual MCP stdio, scripted extension response",
      headerChars: fullHeader.length,
      headerSurvivedCap: true,
      offBudgetIdentical: true,
    }));
  }, { attach: scripted(long) });

  // Environment budget of 1 (the process-level path) must also keep the header.
  await withStdio("br08-budget-env", async ({ call }) => {
    const r = await call({ action: "snapshot", tabId: 1, controlSummary: true });
    assert.equal(firstLine(r.text), fullHeader, "OPENCODE_MCP_BUDGET_TOKENS=1 must not hide the truncation marker");
  }, { env: { OPENCODE_MCP_BUDGET_TOKENS: "1" }, attach: scripted(long) });

  t.diagnostic(JSON.stringify({
    scope: "actual MCP stdio, scripted extension response",
    envBudget: 1,
    headerSurvivedEnvCap: true,
  }));
});

test("off path: no header, no extra key, and the extension text is returned unchanged", { timeout: 60000 }, async (t) => {
  await withStdio("br08-off", async ({ call, forwarded }) => {
    const data = { tabId: 1, controls: [{ ref: "e12" }], controlScan: { controlsEmitted: 1, controlsObserved: 1, capped: false }, controlsTruncated: false };
    const plain = await call({ action: "snapshot", tabId: 1 });
    assert.equal(plain.text, BODY, "absent controlSummary is byte-identical to the extension text");
    const explicitFalse = await call({ action: "snapshot", tabId: 1, controlSummary: false });
    assert.equal(explicitFalse.text, BODY);
    assert.equal(Object.prototype.hasOwnProperty.call(forwarded[0] ?? {}, "observation"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(forwarded[1] ?? {}, "observation"), false);
    assert.equal(plain.wire.structuredContent, undefined);
    t.diagnostic(JSON.stringify({
      scope: "actual MCP stdio, scripted extension response",
      offHeader: false,
      offByteIdentical: true,
      internalFlagForwardedOff: false,
    }));
    void data;
  }, { attach: scripted(() => ({ text: BODY, data: { tabId: 1, controls: [{ ref: "e12" }], controlScan: { controlsEmitted: 1, controlsObserved: 1, capped: false }, controlsTruncated: false } })) });
});
