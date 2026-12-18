// test/unit/network-events.test.mjs — T54
//
// Bat WS frame / SSE event co gioi han + redaction, va replay HAR qua Fetch
// mock. Dieu quan trong nhat: mot replay KHONG duoc tao request that ra origin.

import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock } from "../harness.mjs";
import { CdpManager } from "../../lib/cdp.js";
import { ToolTrace } from "../../lib/trace.js";
import {
  NETWORK_EVENT_LIMITS,
  NetworkEventBuffer,
  harToRules,
  redactPayload,
} from "../../lib/network-events.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function setupCdp() {
  const mock = createChromeMock({ cdp: () => ({}) });
  const cdp = new CdpManager({ callTimeoutMs: 80 });
  cdp.init();
  return { mock, cdp };
}

// --------------------------------------------------------------- redaction

test("redacts token/cookie/authorization fields in JSON frames", () => {
  const payload = JSON.stringify({
    type: "auth",
    authorization: "Bearer super-secret-token",
    nested: { access_token: "tok-123456", keep: "visible" },
    cookie: "sid=abc123",
    password: "hunter2",
    user: "alice",
  });
  const r = redactPayload(payload, 4096);
  assert.equal(r.truncated, false);
  assert.ok(r.redacted >= 4, `expected >=4 redactions, got ${r.redacted}`);
  assert.ok(!/super-secret-token|tok-123456|sid=abc123|hunter2/.test(r.text), r.text);
  assert.match(r.text, /\[redacted\]/);
  assert.match(r.text, /visible/);
  assert.match(r.text, /alice/);
});

test("redacts secret query parameters and header text in non-JSON frames", () => {
  const raw =
    "GET /socket?token=secret-query-value&x=1 HTTP/1.1\r\n" +
    "Authorization: Bearer header-secret\r\n" +
    "Cookie: sid=cookie-secret\r\n";
  const r = redactPayload(raw, 4096);
  assert.ok(!/secret-query-value|header-secret|cookie-secret/.test(r.text), r.text);
  assert.match(r.text, /x=1/);
});

test("B-15: redacts double-encoded JSON-in-string and URL-encoded secrets inside JSON frames", () => {
  const inner = JSON.stringify({ token: "nested-json-secret", auth: "Bearer nested-bearer-secret" });
  const outer = JSON.stringify({
    event: "message",
    data: inner,
    query: "foo=1&access_token%3Durl-encoded-secret&bar=2",
  });
  const r = redactPayload(outer, 4096);
  assert.ok(r.redacted >= 3, `expected >=3 redactions, got ${r.redacted}`);
  assert.ok(!/nested-json-secret|nested-bearer-secret|url-encoded-secret/.test(r.text), r.text);
  assert.match(r.text, /foo=1/);
  assert.match(r.text, /bar=2/);
});

test("truncates oversized payloads and reports it", () => {
  const r = redactPayload("x".repeat(500), 100);
  assert.equal(r.truncated, true);
  assert.ok(r.text.length <= 100 + 16, `length=${r.text.length}`);
});

// ------------------------------------------------------------------ buffers

test("frame buffer enforces frame and byte caps without keeping secrets", () => {
  const buf = new NetworkEventBuffer({ maxFrames: 3, maxBytes: 120, maxFrameChars: 40 });
  for (let i = 0; i < 6; i++) {
    buf.pushFrame({
      dir: i % 2 ? "sent" : "received",
      requestId: "ws-1",
      opcode: 1,
      payload: `{"i":${i},"token":"secret-${i}"}`,
    });
  }
  const ev = buf.getEvents({ limit: 10 });
  assert.equal(ev.counts.frames.total, 6);
  assert.equal(ev.frames.length, 3, "count cap keeps only 3 frames");
  assert.ok(ev.counts.frames.dropped >= 3, JSON.stringify(ev.counts));
  assert.ok(ev.bytes.frames <= 120, `bytes=${ev.bytes.frames}`);
  assert.ok(!/secret-\d/.test(JSON.stringify(ev)), "stored frames must not contain secrets");
  assert.equal(ev.counts.frames.redacted, 6);
});

test("SSE buffer caps events and redacts data", () => {
  const buf = new NetworkEventBuffer({ maxSseEvents: 2, maxSseBytes: 60, maxSseChars: 20 });
  buf.pushSse({ requestId: "sse-1", eventName: "message", data: '{"token":"sse-secret","n":1}' });
  buf.pushSse({ requestId: "sse-1", eventName: "message", data: '{"token":"sse-secret","n":2}' });
  buf.pushSse({ requestId: "sse-1", eventName: "message", data: '{"token":"sse-secret","n":3}' });
  const ev = buf.getEvents({ kind: "sse", limit: 10 });
  assert.equal(ev.counts.sse.total, 3);
  assert.equal(ev.sse.length, 2);
  assert.ok(ev.counts.sse.dropped >= 1);
  assert.ok(!/sse-secret/.test(JSON.stringify(ev)));
  assert.equal(ev.counts.sse.truncated, 3, "per-event char cap");
});

test("clear drops captured events and counts", () => {
  const buf = new NetworkEventBuffer();
  buf.addSocket("ws-1", "https://a.test/socket?token=secret");
  buf.pushFrame({ dir: "received", requestId: "ws-1", opcode: 1, payload: "hello" });
  assert.equal(buf.getEvents({ limit: 5 }).count, 1);
  assert.ok(!/secret/.test(JSON.stringify(buf.getEvents({ limit: 5 }).sockets)));

  buf.clear();
  const ev = buf.getEvents({ limit: 5 });
  assert.equal(ev.count, 0);
  assert.equal(ev.frames.length, 0);
  assert.equal(ev.sockets.length, 0);
  assert.equal(ev.counts.frames.total, 0);
});

// --------------------------------------------------------------------- HAR

const HAR = {
  log: {
    version: "1.2",
    entries: [
      {
        request: { method: "GET", url: "https://app.test/api/orders?x=1" },
        response: {
          status: 201,
          headers: [
            { name: "content-type", value: "application/json" },
            { name: "x-recorded", value: "yes" },
          ],
          content: { mimeType: "application/json", text: '{"orders":[]}' },
        },
      },
      {
        request: { method: "POST", url: "https://app.test/api/login" },
        response: {
          status: 200,
          headers: [{ name: "content-type", value: "application/octet-stream" }],
          content: { encoding: "base64", text: "AAECAw==" },
        },
      },
    ],
  },
};

test("harToRules keeps the exact URL (query included) and base64 bodies", () => {
  const out = harToRules(HAR);
  assert.equal(out.rules.length, 2);
  assert.equal(out.rules[0].urlExact, "https://app.test/api/orders?x=1");
  assert.equal(out.rules[0].status, 201);
  assert.equal(out.rules[0].headers["x-recorded"], "yes");
  assert.equal(out.rules[1].bodyBase64, "AAECAw==");
  assert.equal(out.bodyBytes, 19, "13 text bytes + 6 decoded base64 bytes");
});

test("harToRules rejects a document without entries", () => {
  assert.throws(() => harToRules({ log: { entries: [] } }), /entries/i);
  assert.throws(() => harToRules({ nope: true }), /HAR/i);
});

test("HAR replay fulfills recorded responses and never forwards unmatched requests", async () => {
  const { mock, cdp } = setupCdp();
  await cdp.ensureAttached(1);
  const info = await cdp.startHarReplay(1, HAR);
  assert.equal(info.rules, 2);
  assert.equal(info.strict, true);

  mock.emitDebuggerEvent(1, "Fetch.requestPaused", {
    requestId: "p1",
    request: { url: "https://app.test/api/orders?x=1", method: "GET" },
  });
  mock.emitDebuggerEvent(1, "Fetch.requestPaused", {
    requestId: "p2",
    request: { url: "https://app.test/api/login", method: "POST" },
  });
  mock.emitDebuggerEvent(1, "Fetch.requestPaused", {
    requestId: "p3",
    request: { url: "https://app.test/api/not-recorded", method: "GET" },
  });
  await sleep(50);

  const cmds = mock.callsOf("debugger.sendCommand").map((c) => c.args[1]);
  assert.ok(cmds.includes("Fetch.fulfillRequest"));
  assert.ok(cmds.includes("Fetch.failRequest"), "unmatched replay request must be blocked");
  assert.equal(cmds.includes("Fetch.continueRequest"), false, "replay must not hit the network");

  const fulfilled = mock
    .callsOf("debugger.sendCommand")
    .filter((c) => c.args[1] === "Fetch.fulfillRequest");
  assert.equal(fulfilled.length, 2);
  assert.equal(fulfilled[0].args[2].responseCode, 201);
  assert.equal(Buffer.from(fulfilled[0].args[2].body, "base64").toString(), '{"orders":[]}');
  assert.equal(fulfilled[1].args[2].body, "AAECAw==", "base64 HAR body is passed through");
  const blocked = mock
    .callsOf("debugger.sendCommand")
    .find((c) => c.args[1] === "Fetch.failRequest");
  assert.equal(blocked.args[2].errorReason, "BlockedByClient");

  const stats = cdp.mockStatsOf(1);
  assert.equal(stats.fulfilled, 2);
  assert.equal(stats.blocked, 1);
  assert.equal(stats.continued, 0);
});

test("stopping a replay restores pass-through for later requests", async () => {  const { mock, cdp } = setupCdp();
  await cdp.ensureAttached(1);
  await cdp.startHarReplay(1, HAR);
  const stopped = await cdp.stopHarReplay(1);
  assert.equal(stopped.stopped, true);
  assert.equal(cdp.replayStatus(1).active, false);

  mock.emitDebuggerEvent(1, "Fetch.requestPaused", {
    requestId: "p9",
    request: { url: "https://app.test/real", method: "GET" },
  });
  await sleep(30);
  const cont = mock
    .callsOf("debugger.sendCommand")
    .find((c) => c.args[1] === "Fetch.continueRequest");
  assert.ok(cont, "after replay_stop requests flow normally again");
});

test("detaching cancels strict replay instead of claiming false isolation", async () => {
  const { cdp } = setupCdp();
  await cdp.ensureAttached(1);
  await cdp.startHarReplay(1, HAR);
  assert.equal(cdp.replayStatus(1).active, true);
  await cdp.detach(1);
  assert.equal(cdp.replayStatus(1).active, false, "detach loses Fetch interception");
  assert.equal(cdp.listMockRules(1).length, 0, "stale HAR rules are removed");

  // Reattach must not resurrect strict mode without an explicit replay.
  await cdp.ensureAttached(1);
  assert.equal(cdp.replayStatus(1).active, false);
});

// ------------------------------------------------------------ CDP capture

test("captures WS frames and SSE events from CDP with redaction", async () => {
  const { mock, cdp } = setupCdp();
  mock.emitDebuggerEvent(1, "Network.webSocketCreated", {
    requestId: "ws-1",
    url: "https://app.test/socket?token=ws-url-secret",
  });
  mock.emitDebuggerEvent(1, "Network.webSocketFrameReceived", {
    requestId: "ws-1",
    timestamp: 12,
    response: { opcode: 1, payloadData: '{"authorization":"Bearer ws-secret"}' },
  });
  mock.emitDebuggerEvent(1, "Network.webSocketFrameSent", {
    requestId: "ws-1",
    timestamp: 13,
    response: { opcode: 1, payloadData: '{"token":"sent-secret"}' },
  });
  mock.emitDebuggerEvent(1, "Network.eventSourceMessageReceived", {
    requestId: "sse-1",
    timestamp: 14,
    eventName: "tick",
    eventId: "7",
    data: '{"access_token":"sse-secret"}',
  });

  const ev = cdp.getNetworkEvents(1, { limit: 10 });
  assert.equal(ev.counts.frames.total, 2);
  assert.equal(ev.counts.sse.total, 1);
  assert.equal(ev.frames[0].dir, "received");
  assert.equal(ev.frames[1].dir, "sent");
  assert.equal(ev.sse[0].eventName, "tick");
  assert.equal(ev.sse[0].eventId, "7");
  assert.ok(!/ws-secret|sent-secret|sse-secret|ws-url-secret/.test(JSON.stringify(ev)));
  assert.equal(ev.sockets.length, 1);
  assert.match(ev.sockets[0].url, /^https:\/\/app\.test\/socket$/);
});

test("event buffers are per tab, bounded, and cleared", async () => {
  const { mock, cdp } = setupCdp();
  mock.emitDebuggerEvent(1, "Network.webSocketFrameReceived", {
    requestId: "a",
    response: { opcode: 1, payloadData: "tab-one" },
  });
  mock.emitDebuggerEvent(2, "Network.webSocketFrameReceived", {
    requestId: "b",
    response: { opcode: 1, payloadData: "tab-two" },
  });
  assert.equal(cdp.getNetworkEvents(1, { limit: 10 }).count, 1);
  assert.equal(cdp.getNetworkEvents(2, { limit: 10 }).count, 1);

  cdp.clearNetworkEvents(1);
  assert.equal(cdp.getNetworkEvents(1, { limit: 10 }).count, 0);
  assert.equal(cdp.getNetworkEvents(2, { limit: 10 }).count, 1);
});

test("GET events is bounded by the requested limit and reports totals", async () => {
  const { mock, cdp } = setupCdp();
  const total = NETWORK_EVENT_LIMITS.maxFrames + 20;
  for (let i = 0; i < total; i++) {
    mock.emitDebuggerEvent(1, "Network.webSocketFrameReceived", {
      requestId: "ws",
      response: { opcode: 1, payloadData: `n${i}` },
    });
  }
  const ev = cdp.getNetworkEvents(1, { limit: 25 });
  assert.equal(ev.frames.length, 25);
  assert.equal(ev.total, NETWORK_EVENT_LIMITS.maxFrames, "buffer itself is bounded");
  assert.equal(ev.truncated, true);
});

// ------------------------------------------------------------------- trace

test("trace records only counts for network events and drops HAR payloads", () => {
  const t = new ToolTrace();
  t.record({
    tool: "network",
    args: { action: "events", tabId: 1 },
    clientId: "c",
    result: {
      data: {
        tabId: 1,
        count: 3,
        events: [{ payload: "super-secret-token" }],
        frames: [{ payload: "super-secret-token" }],
        counts: { frames: { total: 3 } },
      },
    },
  });
  const evEntry = t.entries.at(-1);
  assert.equal(evEntry.result.count, 3);
  assert.equal(evEntry.result.events, undefined);
  assert.equal(evEntry.result.frames, undefined);
  assert.ok(!/super-secret-token/.test(JSON.stringify(evEntry)));

  t.record({
    tool: "network",
    args: { action: "replay", har: { log: { entries: [{ request: { url: "https://x/?token=har-secret" } }] } } },
    clientId: "c",
    result: { data: { tabId: 1, ruleCount: 1, strict: true } },
  });
  const replayEntry = t.entries.at(-1);
  assert.equal(replayEntry.args.har, "[dropped]");
  assert.ok(!/har-secret/.test(JSON.stringify(replayEntry)));
});
