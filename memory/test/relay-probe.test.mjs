import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { createNativeWebSocketTransport, createRelayProbe, RelayProbeError } from "../bench/relay-probe.mjs";

const execFileAsync = promisify(execFile);
const cliPath = fileURLToPath(new URL("../bench/relay-probe.mjs", import.meta.url));
const GRANT = {
  grantId: "grant-wm02",
  browserId: "oc10f7a8bbd2b8",
  tabId: 667600437,
  origin: "http://127.0.0.1:52873",
};
const LIMITS = { timeoutMs: 250, maxResponseBytes: 65536, maxChars: 800 };
const GOOD_INVENTORY = [{ id: GRANT.browserId, label: "Chrome fixture", userAgent: "UA", brands: [], connectedAt: "2026-11-04T00:00:00.000Z" }];
const FRAME = {
  id: "FRAME-1",
  loaderId: "LOADER-1",
  url: "http://127.0.0.1:52873/fixture",
  securityOrigin: "http://127.0.0.1:52873",
  mimeType: "text/html",
};

function fakeTransport() {
  const messageHandlers = new Set();
  const closeHandlers = new Set();
  const sent = [];
  const counts = { close: 0, send: 0 };
  const transport = {
    sent,
    counts,
    onSend: null,
    send(text) {
      counts.send += 1;
      const parsed = JSON.parse(text);
      sent.push(parsed);
      queueMicrotask(() => transport.onSend?.(parsed, transport));
    },
    onMessage(handler) {
      messageHandlers.add(handler);
      return () => messageHandlers.delete(handler);
    },
    onClose(handler) {
      closeHandlers.add(handler);
      return () => closeHandlers.delete(handler);
    },
    close() {
      counts.close += 1;
    },
    emit(value) {
      const frame = typeof value === "string" || value instanceof Uint8Array ? value : JSON.stringify(value);
      for (const handler of [...messageHandlers]) handler(frame);
    },
    emitClose() {
      for (const handler of [...closeHandlers]) handler({ code: 1006 });
    },
    listenerCounts() {
      return { message: messageHandlers.size, close: closeHandlers.size };
    },
  };
  return transport;
}

function cdpResult(options = {}) {
  const shape = options.shape ?? "data.result";
  const frame = options.frame ?? FRAME;
  const tabId = options.tabId ?? GRANT.tabId;
  const browserId = options.browserId ?? GRANT.browserId;
  const method = options.method ?? "Page.getFrameTree";
  const data = { tabId, method, browserId, ms: 3 };
  if (shape === "data.result" || shape === "both") data.result = { frameTree: { frame } };
  if (shape === "data.frameTree" || shape === "both") data.frameTree = { frame };
  return { text: "CDP Page.getFrameTree\n{}", data };
}

function readResult(options = {}) {
  const text = options.text ?? "Xin chào 😀\nDòng hai";
  const tabId = options.tabId ?? GRANT.tabId;
  const browserId = options.browserId ?? GRANT.browserId;
  const result = {
    text,
    data: {
      tabId,
      length: options.length ?? text.length,
      totalChars: options.totalChars ?? text.length,
      truncated: options.truncated ?? false,
      promptInjectionSanitizedCount: options.sanitized ?? 0,
      selector: null,
      frame: null,
      browserId,
    },
  };
  for (const key of options.missing ?? []) delete result.data[key];
  return result;
}

function coreTruncateShape(source, maxChars, label = "read_text") {
  if (source.length <= maxChars) {
    return {
      text: source,
      data: { length: source.length, totalChars: source.length, truncated: false, promptInjectionSanitizedCount: 0 },
    };
  }
  const text = `${source.slice(0, maxChars)}\n... [da cat ${source.length - maxChars} ky tu cua ${label}; tong ${source.length}]`;
  return {
    text,
    data: { length: text.length, totalChars: source.length, truncated: true, promptInjectionSanitizedCount: 0 },
  };
}

function attachRelay(transport, options = {}) {
  const asFactory = (value, fallback) => (typeof value === "function" ? value : () => value ?? fallback());
  const state = {
    inventory: options.inventory ?? GOOD_INVENTORY,
    welcome: options.welcome ?? { clientId: "c1", protocol: 2 },
    cdp: asFactory(options.cdp, () => cdpResult()),
    read: asFactory(options.read, () => readResult()),
    onHello: options.onHello ?? null,
    onBrowsers: options.onBrowsers ?? null,
    onTool: options.onTool ?? null,
  };
  transport.onSend = (message, socket) => {
    if (message.method === "hello") {
      if (state.onHello) return state.onHello(message, socket);
      socket.emit({ jsonrpc: "2.0", method: "bridge.welcome", params: state.welcome });
      return;
    }
    if (message.method === "browsers") {
      if (state.onBrowsers) return state.onBrowsers(message, socket);
      socket.emit({ jsonrpc: "2.0", id: message.id, result: state.inventory });
      return;
    }
    if (message.method === "tool.call") {
      if (state.onTool) return state.onTool(message, socket);
      if (message.params?.name === "cdp_raw") {
        socket.emit({ jsonrpc: "2.0", id: message.id, result: state.cdp(message) });
        return;
      }
      if (message.params?.name === "read_text") {
        socket.emit({ jsonrpc: "2.0", id: message.id, result: state.read(message) });
        return;
      }
      socket.emit({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "unknown", data: { code: "E_UNSUPPORTED" } } });
    }
  };
  return state;
}

function setup(options = {}) {
  const transport = fakeTransport();
  const state = attachRelay(transport, options);
  const probe = createRelayProbe({
    transport,
    grant: options.grant ?? GRANT,
    limits: options.limits ?? LIMITS,
    ...(options.signal ? { signal: options.signal } : {}),
  });
  return { transport, state, probe };
}

async function rejection(promise) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  assert.fail("expected the promise to reject");
}

async function expectRejection(promise, code) {
  const error = await rejection(promise);
  assert.ok(error instanceof RelayProbeError);
  assert.equal(error.code, code);
  return error;
}

async function until(predicate, attempts = 100) {
  for (let index = 0; index < attempts; index += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  assert.fail("condition was not reached");
}

function sentToolCalls(transport) {
  return transport.sent.filter((message) => message.method === "tool.call");
}

async function opened(options = {}) {
  const context = setup(options);
  await context.probe.open();
  return context;
}

test("import is inert and the probe exposes no capture or storage surface", () => {
  assert.equal(typeof createRelayProbe, "function");
  assert.equal(typeof RelayProbeError, "function");
  const { probe, transport } = setup();
  assert.deepEqual(Object.keys(probe).sort(), ["close", "open", "readDocumentIdentity", "readText"]);
  assert.equal(probe.captureStable, undefined);
  assert.equal(probe.call, undefined);
  assert.equal(probe.invoke, undefined);
  assert.equal(probe.send, undefined);
  assert.equal(probe.store, undefined);
  assert.equal(probe.cache, undefined);
  assert.equal(transport.counts.send, 0);
  assert.equal(transport.counts.close, 0);
});

test("the module exposes only the probe factory, error, and native transport adapter", async () => {
  const module = await import("../bench/relay-probe.mjs");
  assert.deepEqual(Object.keys(module).sort(), ["RelayProbeError", "createNativeWebSocketTransport", "createRelayProbe"]);
  assert.equal(module.TOOLS, undefined);
  assert.equal(module.chrome, undefined);
});

test("the native adapter fails closed without a WebSocket implementation", () => {
  const original = globalThis.WebSocket;
  try {
    delete globalThis.WebSocket;
    assert.throws(
      () => createNativeWebSocketTransport("ws://127.0.0.1:18760"),
      (error) => error instanceof RelayProbeError && error.code === "E_WS_UNAVAILABLE",
    );
  } finally {
    if (original !== undefined) globalThis.WebSocket = original;
  }
});

function fakeNativeSocket() {
  const handlers = new Map();
  const sent = [];
  const counts = { send: 0, close: 0 };
  return {
    binaryType: "blob",
    sent,
    counts,
    send(frame) {
      counts.send += 1;
      sent.push(frame);
    },
    close() {
      counts.close += 1;
    },
    addEventListener(type, handler) {
      if (!handlers.has(type)) handlers.set(type, new Set());
      handlers.get(type).add(handler);
    },
    fire(type, event = {}) {
      for (const handler of [...(handlers.get(type) ?? [])]) handler(event);
    },
  };
}

function withNativeSocket(socket, run) {
  const original = globalThis.WebSocket;
  globalThis.WebSocket = function FakeWebSocket() {
    return socket;
  };
  try {
    return run();
  } finally {
    if (original === undefined) delete globalThis.WebSocket;
    else globalThis.WebSocket = original;
  }
}

test("the native adapter sends queued frames only after a real open", () => {
  const socket = fakeNativeSocket();
  withNativeSocket(socket, () => {
    const transport = createNativeWebSocketTransport("ws://127.0.0.1:18760");
    transport.send("a");
    assert.equal(socket.counts.send, 0);
    socket.fire("open");
    assert.deepEqual(socket.sent, ["a"]);
    transport.send("b");
    assert.deepEqual(socket.sent, ["a", "b"]);
    transport.close();
    assert.equal(socket.counts.close, 1);
  });
});

test("the native adapter drops queued frames when close precedes the open event", () => {
  const socket = fakeNativeSocket();
  withNativeSocket(socket, () => {
    const transport = createNativeWebSocketTransport("ws://127.0.0.1:18760");
    transport.send("queued-before-open");
    transport.close();
    socket.fire("open");
    assert.equal(socket.counts.send, 0);
    assert.equal(socket.counts.close, 1);
    assert.throws(() => transport.send("after-close"), /socket closed/);
    assert.equal(socket.counts.send, 0);
  });
});

test("a native error without a close event closes the socket once and notifies once", () => {
  const socket = fakeNativeSocket();
  withNativeSocket(socket, () => {
    const transport = createNativeWebSocketTransport("ws://127.0.0.1:18760");
    let notifications = 0;
    transport.onClose(() => {
      notifications += 1;
    });
    transport.send("queued-before-error");
    socket.fire("error", {});
    assert.equal(socket.counts.close, 1);
    assert.equal(notifications, 1);
    transport.close();
    assert.equal(socket.counts.close, 1);
    socket.fire("close", { code: 1006 });
    assert.equal(socket.counts.close, 1);
    assert.equal(notifications, 1);
    socket.fire("open");
    assert.equal(socket.counts.send, 0);
    assert.throws(() => transport.send("after-error"), /socket closed/);
  });
});

test("the native adapter coalesces racing error and close events", () => {
  const socket = fakeNativeSocket();
  withNativeSocket(socket, () => {
    const transport = createNativeWebSocketTransport("ws://127.0.0.1:18760");
    let notifications = 0;
    transport.onClose(() => {
      notifications += 1;
    });
    socket.fire("error", {});
    socket.fire("error", {});
    socket.fire("close", { code: 1006 });
    assert.equal(notifications, 1);
    assert.equal(socket.counts.close, 1);
  });
});

test("missing transport is disabled and performs no I/O", () => {
  assert.throws(
    () => createRelayProbe({ grant: GRANT }),
    (error) => error instanceof RelayProbeError && error.code === "E_DISABLED",
  );
});

test("invalid grants and limits fail with E_CONFIG", async (t) => {
  const badGrants = [
    null,
    { ...GRANT, grantId: "" },
    { ...GRANT, browserId: "" },
    { ...GRANT, tabId: 0 },
    { ...GRANT, tabId: "667600437" },
    { ...GRANT, origin: "http://127.0.0.1:52873/path" },
    { ...GRANT, origin: "javascript:alert(1)" },
    { ...GRANT, maxChars: 100 },
    { ...GRANT, token: "secret" },
  ];
  for (const grant of badGrants) {
    await t.test(`grant ${JSON.stringify(grant)}`, () => {
      const transport = fakeTransport();
      assert.throws(
        () => createRelayProbe({ transport, grant }),
        (error) => error.code === "E_CONFIG",
      );
      assert.equal(transport.counts.send, 0);
    });
  }
  const badLimits = [
    { timeoutMs: 10 },
    { maxResponseBytes: 100 },
    { maxChars: 100 },
    { timeoutMs: 1.5 },
    { unknown: 1 },
  ];
  for (const limits of badLimits) {
    await t.test(`limits ${JSON.stringify(limits)}`, () => {
      const transport = fakeTransport();
      assert.throws(
        () => createRelayProbe({ transport, grant: GRANT, limits }),
        (error) => error.code === "E_CONFIG",
      );
      assert.equal(transport.counts.send, 0);
    });
  }
  await t.test("grant maxChars over limits", () => {
    const transport = fakeTransport();
    assert.throws(
      () => createRelayProbe({ transport, grant: { ...GRANT, maxChars: 900 }, limits: { maxChars: 800 } }),
      (error) => error.code === "E_CONFIG",
    );
    assert.equal(transport.counts.send, 0);
  });
  assert.throws(
    () => createRelayProbe({ transport: { send() {} }, grant: GRANT }),
    (error) => error.code === "E_CONFIG",
  );
});

test("unknown configuration keys never echo the supplied key", async (t) => {
  const hostile = "<img src=x onerror=alert(1)>";
  const cases = [
    {
      name: "grant",
      build: (transport) => () => createRelayProbe({ transport, grant: { ...GRANT, [hostile]: true } }),
    },
    {
      name: "limits",
      build: (transport) => () => createRelayProbe({ transport, grant: GRANT, limits: { [hostile]: true } }),
    },
    {
      name: "options",
      build: (transport) => () => createRelayProbe({ transport, grant: GRANT, [hostile]: true }),
    },
  ];
  for (const item of cases) {
    await t.test(item.name, () => {
      const transport = fakeTransport();
      let error = null;
      try {
        item.build(transport)();
      } catch (thrown) {
        error = thrown;
      }
      assert.ok(error, "expected E_CONFIG");
      assert.equal(error.code, "E_CONFIG");
      assert.equal(error.message.includes(hostile), false);
      assert.equal(error.message.includes("onerror"), false);
      assert.equal(transport.counts.send, 0);
      assert.equal(transport.counts.close, 0);
    });
  }
});

test("hello is probe-specific and token-free, and inventory uses the exact browsers method", async () => {
  const { probe, transport } = await opened();
  assert.deepEqual(transport.sent[0], {
    jsonrpc: "2.0",
    method: "hello",
    params: { client: "opencode-chrome-memory-probe" },
  });
  assert.equal(JSON.stringify(transport.sent[0]).includes("token"), false);
  assert.deepEqual(transport.sent[1], {
    jsonrpc: "2.0",
    id: 1,
    method: "browsers",
    params: {},
  });
  assert.equal(transport.sent.filter((message) => message.method === "hello").length, 1);
  assert.equal(transport.sent.filter((message) => message.method === "tool.call").length, 0);
  probe.close();
});

test("welcome protocol mismatch and timeout fail closed", async (t) => {
  await t.test("protocol mismatch", async () => {
    const context = setup({ welcome: { clientId: "c1", protocol: 1 } });
    await expectRejection(context.probe.open(), "E_PROTOCOL_MISMATCH");
    assert.equal(context.transport.counts.close, 1);
    assert.deepEqual(context.transport.listenerCounts(), { message: 0, close: 0 });
  });
  await t.test("welcome timeout", async () => {
    const context = setup({ limits: { ...LIMITS, timeoutMs: 50 }, onHello: () => {} });
    await expectRejection(context.probe.open(), "E_HELLO_TIMEOUT");
    assert.equal(context.transport.counts.close, 1);
    assert.deepEqual(context.transport.listenerCounts(), { message: 0, close: 0 });
  });
  await t.test("welcome with an id", async () => {
    const context = setup({
      onHello: (message, socket) => socket.emit({ jsonrpc: "2.0", id: message.id ?? 1, method: "bridge.welcome", params: { clientId: "c1", protocol: 2 } }),
    });
    await expectRejection(context.probe.open(), "E_PROTOCOL_MISMATCH");
  });
  await t.test("welcome without a client id", async () => {
    const context = setup({ welcome: { protocol: 2 } });
    await expectRejection(context.probe.open(), "E_METADATA_UNPROVEN");
  });
});

test("bridge rejection is mapped to a safe grant error", async () => {
  const context = setup({
    onHello: (message, socket) => socket.emit({
      jsonrpc: "2.0",
      method: "bridge.rejected",
      params: { code: "E_AUTH", message: "secret page content" },
    }),
  });
  const error = await expectRejection(context.probe.open(), "E_GRANT_DENIED");
  assert.equal(error.message.includes("secret"), false);
  assert.equal(context.transport.counts.close, 1);
});

test("inventory requires one exact browser and no label collision", async (t) => {
  const cases = [
    { name: "absent", inventory: [], code: "E_BROWSER_NOT_FOUND" },
    { name: "label only", inventory: [{ id: "other", label: `Chrome ${GRANT.browserId}` }], code: "E_GRANT_DENIED" },
    { name: "duplicate exact", inventory: [GOOD_INVENTORY[0], { ...GOOD_INVENTORY[0] }], code: "E_BROWSER_AMBIGUOUS" },
    { name: "other label includes id", inventory: [GOOD_INVENTORY[0], { id: "other", label: `profile ${GRANT.browserId.toUpperCase()}` }], code: "E_GRANT_DENIED" },
    { name: "other label equals id", inventory: [GOOD_INVENTORY[0], { id: "other", label: GRANT.browserId }], code: "E_GRANT_DENIED" },
  ];
  for (const item of cases) {
    await t.test(item.name, async () => {
      const context = setup({ inventory: item.inventory });
      await expectRejection(context.probe.open(), item.code);
      assert.equal(context.transport.counts.close, 1);
    });
  }
  await t.test("unrelated second browser", async () => {
    const context = setup({ inventory: [GOOD_INVENTORY[0], { id: "other", label: "CocCoc" }] });
    const openedProbe = await context.probe.open();
    assert.equal(openedProbe.browserCount, 2);
    assert.equal(openedProbe.clientId, undefined);
  });
});

test("a later inventory collision blocks the tool call during preflight", async () => {
  const context = await opened();
  context.state.inventory = [GOOD_INVENTORY[0], { id: "other", label: `copy of ${GRANT.browserId.toUpperCase()}` }];
  await expectRejection(context.probe.readDocumentIdentity(), "E_GRANT_DENIED");
  assert.equal(sentToolCalls(context.transport).length, 0);
  assert.deepEqual(context.transport.sent.at(-1), {
    jsonrpc: "2.0",
    id: 2,
    method: "browsers",
    params: {},
  });
  assert.equal(context.transport.counts.close, 1);
  await expectRejection(context.probe.readDocumentIdentity(), "E_CLOSED");
});

test("metadata trust failures fail closed", async () => {
  const context = await opened({ cdp: cdpResult({ frame: { ...FRAME, url: "http://127.0.0.1:9999/fixture" } }) });
  await expectRejection(context.probe.readDocumentIdentity(), "E_TAB_MISMATCH");
  assert.equal(context.transport.counts.close, 1);
  assert.deepEqual(context.transport.listenerCounts(), { message: 0, close: 0 });
  await expectRejection(context.probe.readText(), "E_CLOSED");
});

test("malformed inventory fails closed", async (t) => {
  await t.test("not an array", async () => {
    const context = setup({ inventory: { id: GRANT.browserId } });
    await expectRejection(context.probe.open(), "E_PROTOCOL_MISMATCH");
  });
  await t.test("entry without a label", async () => {
    const context = setup({ inventory: [{ id: GRANT.browserId }] });
    await expectRejection(context.probe.open(), "E_METADATA_UNPROVEN");
  });
  await t.test("entry without an id", async () => {
    const context = setup({ inventory: [{ label: "Chrome" }] });
    await expectRejection(context.probe.open(), "E_METADATA_UNPROVEN");
  });
});

test("identity accepts only the two relay envelopes and records the wrapper kind", async (t) => {
  await t.test("data.result.frameTree", async () => {
    const { probe } = await opened({ cdp: cdpResult({ shape: "data.result" }) });
    const identity = await probe.readDocumentIdentity();
    assert.equal(identity.wrapperKind, "data.result.frameTree");
    assert.equal(identity.frameId, FRAME.id);
    assert.equal(identity.loaderId, FRAME.loaderId);
    assert.equal(identity.url, FRAME.url);
    assert.equal(identity.origin, GRANT.origin);
  });
  await t.test("data.frameTree", async () => {
    const { probe } = await opened({ cdp: cdpResult({ shape: "data.frameTree" }) });
    const identity = await probe.readDocumentIdentity();
    assert.equal(identity.wrapperKind, "data.frameTree");
  });
  await t.test("both envelopes", async () => {
    const { probe } = await opened({ cdp: cdpResult({ shape: "both" }) });
    await expectRejection(probe.readDocumentIdentity(), "E_METADATA_UNPROVEN");
  });
  await t.test("neither envelope", async () => {
    const { probe } = await opened({ cdp: cdpResult({ shape: "none" }) });
    await expectRejection(probe.readDocumentIdentity(), "E_METADATA_UNPROVEN");
  });
  await t.test("missing frame", async () => {
    const { probe } = await opened({ cdp: { text: "CDP Page.getFrameTree", data: { tabId: GRANT.tabId, method: "Page.getFrameTree", browserId: GRANT.browserId, result: { frameTree: {} } } } });
    await expectRejection(probe.readDocumentIdentity(), "E_METADATA_UNPROVEN");
  });
});

test("identity verifies the browser and tab echo", async (t) => {
  await t.test("browser mismatch", async () => {
    const { probe } = await opened({ cdp: cdpResult({ browserId: "other" }) });
    await expectRejection(probe.readDocumentIdentity(), "E_BROWSER_MISMATCH");
  });
  await t.test("tab mismatch", async () => {
    const { probe } = await opened({ cdp: cdpResult({ tabId: 1 }) });
    await expectRejection(probe.readDocumentIdentity(), "E_TAB_MISMATCH");
  });
  await t.test("method mismatch", async () => {
    const { probe } = await opened({ cdp: cdpResult({ method: "Runtime.evaluate" }) });
    await expectRejection(probe.readDocumentIdentity(), "E_METADATA_UNPROVEN");
  });
  await t.test("missing data object", async () => {
    const { probe } = await opened({ cdp: { text: "CDP Page.getFrameTree" } });
    await expectRejection(probe.readDocumentIdentity(), "E_METADATA_UNPROVEN");
  });
  await t.test("missing browser echo", async () => {
    const result = cdpResult();
    delete result.data.browserId;
    const { probe } = await opened({ cdp: result });
    await expectRejection(probe.readDocumentIdentity(), "E_BROWSER_MISMATCH");
  });
  await t.test("missing tab echo", async () => {
    const result = cdpResult();
    delete result.data.tabId;
    const { probe } = await opened({ cdp: result });
    await expectRejection(probe.readDocumentIdentity(), "E_TAB_MISMATCH");
  });
  await t.test("numeric string tab echo", async () => {
    const { probe } = await opened({ cdp: cdpResult({ tabId: String(GRANT.tabId) }) });
    await expectRejection(probe.readDocumentIdentity(), "E_TAB_MISMATCH");
  });
});

test("identity pins the granted origin", async (t) => {
  await t.test("wrong url origin", async () => {
    const { probe } = await opened({ cdp: cdpResult({ frame: { ...FRAME, url: "http://127.0.0.1:9999/fixture" } }) });
    const error = await expectRejection(probe.readDocumentIdentity(), "E_TAB_MISMATCH");
    assert.equal(error.message.includes("127.0.0.1"), false);
    assert.equal(error.message.includes("9999"), false);
    assert.equal(error.message.includes(FRAME.loaderId), false);
  });
  await t.test("malformed url", async () => {
    const { probe } = await opened({ cdp: cdpResult({ frame: { ...FRAME, url: "not a url" } }) });
    await expectRejection(probe.readDocumentIdentity(), "E_TAB_MISMATCH");
  });
  await t.test("wrong security origin", async () => {
    const { probe } = await opened({ cdp: cdpResult({ frame: { ...FRAME, securityOrigin: "http://127.0.0.1:9999" } }) });
    await expectRejection(probe.readDocumentIdentity(), "E_TAB_MISMATCH");
  });
  await t.test("missing security origin still validates the url", async () => {
    const frame = { ...FRAME };
    delete frame.securityOrigin;
    const { probe } = await opened({ cdp: cdpResult({ frame }) });
    const identity = await probe.readDocumentIdentity();
    assert.equal(identity.securityOrigin, null);
    assert.equal(identity.origin, GRANT.origin);
  });
  await t.test("about:blank url", async () => {
    const { probe } = await opened({ cdp: cdpResult({ frame: { ...FRAME, url: "about:blank", securityOrigin: "null" } }) });
    await expectRejection(probe.readDocumentIdentity(), "E_TAB_MISMATCH");
  });
});

test("readText requires an open probe and a fresh identity before every read", async () => {
  const context = setup();
  await expectRejection(context.probe.readText(), "E_PRECONDITION");
  await context.probe.open();
  await expectRejection(context.probe.readText(), "E_PRECONDITION");
  await context.probe.readDocumentIdentity();
  const read = await context.probe.readText();
  assert.equal(read.text, "Xin chào 😀\nDòng hai");
  await expectRejection(context.probe.readText(), "E_PRECONDITION");
  await context.probe.readDocumentIdentity();
  await context.probe.readText();
});

test("readText sends only fixed read-only arguments and ignores caller overrides", async () => {
  const context = await opened({ grant: { ...GRANT, maxChars: 600 } });
  await context.probe.readDocumentIdentity({ method: "Runtime.evaluate", params: { expression: "document.cookie" }, tabId: 1, browser: "other" });
  const read = await context.probe.readText({ mode: "article", maxChars: 999999, method: "Runtime.evaluate", args: { expression: "1" } });
  assert.equal(read.text.length > 0, true);
  assert.equal(Object.isFrozen(read), true);
  const calls = sentToolCalls(context.transport);
  assert.deepEqual(calls[0].params, {
    name: "cdp_raw",
    arguments: { method: "Page.getFrameTree", params: {}, tabId: GRANT.tabId, browser: GRANT.browserId },
  });
  assert.deepEqual(calls[1].params, {
    name: "read_text",
    arguments: { mode: "text", maxChars: 600, tabId: GRANT.tabId, browser: GRANT.browserId },
  });
  const serialized = JSON.stringify(context.transport.sent);
  assert.equal(serialized.includes("Runtime.evaluate"), false);
  assert.equal(serialized.includes("document.cookie"), false);
  assert.equal(serialized.includes("article"), false);
  assert.equal(serialized.includes("999999"), false);
});

test("open is idempotent and concurrent work is rejected while busy", async () => {
  const context = setup();
  const first = await context.probe.open();
  const second = await context.probe.open();
  assert.deepEqual(first, second);
  assert.equal(context.transport.sent.filter((message) => message.method === "hello").length, 1);
  context.state.onBrowsers = () => {};
  const pending = context.probe.readDocumentIdentity();
  await expectRejection(context.probe.open(), "E_BUSY");
  await expectRejection(context.probe.readText(), "E_BUSY");
  context.probe.close();
  await expectRejection(pending, "E_CLOSED");
});

test("readText preserves text exactly and reports metadata", async (t) => {
  await t.test("vietnamese and astral characters", async () => {
    const text = `${"a".repeat(798)}😀`;
    assert.equal(text.length, 800);
    const context = await opened({ read: readResult({ text }) });
    await context.probe.readDocumentIdentity();
    const read = await context.probe.readText();
    assert.equal(read.text, text);
    assert.equal(read.length, 800);
    assert.equal(read.totalChars, 800);
    assert.equal(read.truncated, false);
    assert.equal(read.partial, false);
    assert.equal(read.promptInjectionSanitizedCount, 0);
    assert.equal(read.scope, "main-frame-loaded-text-prefix");
  });
  await t.test("vietnamese nfc at the cap boundary", async () => {
    const unit = "Tiếng Việt có dấu";
    const text = unit.repeat(Math.floor(LIMITS.maxChars / unit.length) + 1).slice(0, LIMITS.maxChars);
    assert.equal(text.length, LIMITS.maxChars);
    assert.equal(text.normalize("NFC"), text);
    const context = await opened({ read: readResult({ text }) });
    await context.probe.readDocumentIdentity();
    const read = await context.probe.readText();
    assert.equal(read.text, text);
    assert.equal(read.truncated, false);
    assert.equal(read.totalChars, LIMITS.maxChars);
  });
  await t.test("utf8 byte length may exceed the code unit cap", async () => {
    const text = "😀".repeat(LIMITS.maxChars / 2);
    assert.equal(text.length, LIMITS.maxChars);
    const context = await opened({ read: readResult({ text }) });
    await context.probe.readDocumentIdentity();
    const read = await context.probe.readText();
    assert.equal(read.text, text);
    assert.equal(read.truncated, false);
  });
  await t.test("core truncate marker makes length exceed maxChars", async () => {
    const maxChars = LIMITS.maxChars;
    const source = "a".repeat(maxChars + 500);
    const shaped = coreTruncateShape(source, maxChars);
    assert.equal(shaped.data.truncated, true);
    assert.equal(shaped.data.length, shaped.text.length);
    assert.equal(shaped.data.length > maxChars, true);
    assert.equal(shaped.data.totalChars, source.length);
    const context = await opened({ read: { text: shaped.text, data: { ...shaped.data, tabId: GRANT.tabId, browserId: GRANT.browserId } } });
    await context.probe.readDocumentIdentity();
    const read = await context.probe.readText();
    assert.equal(read.text, shaped.text);
    assert.equal(read.length, shaped.data.length);
    assert.equal(read.totalChars, source.length);
    assert.equal(read.truncated, true);
    assert.equal(read.partial, true);
  });
  await t.test("extractor length that disagrees with the text is unproven", async () => {
    const context = await opened({ read: readResult({ text: "abc", length: 2, totalChars: 3 }) });
    await context.probe.readDocumentIdentity();
    const error = await expectRejection(context.probe.readText(), "E_METADATA_UNPROVEN");
    assert.equal(error.message.includes("abc"), false);
  });
  await t.test("length must equal the delivered text length", async () => {
    const context = await opened({ read: readResult({ text: "abc", length: 4, totalChars: 3 }) });
    await context.probe.readDocumentIdentity();
    await expectRejection(context.probe.readText(), "E_METADATA_UNPROVEN");
  });
  await t.test("truncated marker keeps a length above maxChars", async () => {
    const maxChars = LIMITS.maxChars;
    const source = "a".repeat(maxChars + 1);
    const shaped = coreTruncateShape(source, maxChars);
    assert.equal(shaped.data.length, shaped.text.length);
    assert.equal(shaped.text.length > maxChars, true);
    assert.equal(shaped.data.length > shaped.data.totalChars, true);
    const context = await opened({ read: { text: shaped.text, data: { ...shaped.data, tabId: GRANT.tabId, browserId: GRANT.browserId } } });
    await context.probe.readDocumentIdentity();
    const read = await context.probe.readText();
    assert.equal(read.length, shaped.text.length);
    assert.equal(read.totalChars, source.length);
    assert.equal(read.truncated, true);
    assert.equal(read.length > read.totalChars, true);
  });
  await t.test("truncated totalChars must exceed the cap", async () => {
    const context = await opened({ read: readResult({ text: "abc", length: 3, totalChars: 3, truncated: true }) });
    await context.probe.readDocumentIdentity();
    await expectRejection(context.probe.readText(), "E_METADATA_UNPROVEN");
  });
  await t.test("empty extractor output fails closed instead of caching fallback text", async () => {
    const context = await opened({ read: readResult({ text: "(khong co text)", length: 0, totalChars: 0 }) });
    await context.probe.readDocumentIdentity();
    const error = await expectRejection(context.probe.readText(), "E_METADATA_UNPROVEN");
    assert.equal(error.message.includes("khong co text"), false);
  });
});

test("readText rejects inconsistent or missing metadata", async (t) => {
  const cases = [
    { name: "missing totalChars", result: readResult({ missing: ["totalChars"] }), code: "E_METADATA_UNPROVEN" },
    { name: "missing length", result: readResult({ missing: ["length"] }), code: "E_METADATA_UNPROVEN" },
    { name: "missing truncated", result: readResult({ missing: ["truncated"] }), code: "E_METADATA_UNPROVEN" },
    { name: "missing sanitized count", result: readResult({ missing: ["promptInjectionSanitizedCount"] }), code: "E_METADATA_UNPROVEN" },
    { name: "non boolean truncated", result: readResult({ truncated: "yes" }), code: "E_METADATA_UNPROVEN" },
    { name: "untruncated over cap", result: readResult({ text: "a".repeat(900), totalChars: 900 }), code: "E_METADATA_UNPROVEN" },
    { name: "truncated under cap", result: readResult({ text: "a".repeat(400), truncated: true, totalChars: 400 }), code: "E_METADATA_UNPROVEN" },
    { name: "text over marker allowance", result: readResult({ text: "a".repeat(1100), truncated: true, totalChars: 1100 }), code: "E_RESPONSE_TOO_LARGE" },
    { name: "non string text", result: { text: 42, data: { tabId: GRANT.tabId, length: 2, totalChars: 2, truncated: false, promptInjectionSanitizedCount: 0, browserId: GRANT.browserId } }, code: "E_METADATA_UNPROVEN" },
    { name: "subframe read", result: { ...readResult(), data: { ...readResult().data, frame: "f2" } }, code: "E_METADATA_UNPROVEN" },
    { name: "selector scoped read", result: { ...readResult(), data: { ...readResult().data, selector: "#main" } }, code: "E_METADATA_UNPROVEN" },
    { name: "browser echo mismatch", result: readResult({ browserId: "other" }), code: "E_BROWSER_MISMATCH" },
    { name: "tab echo mismatch", result: readResult({ tabId: 1 }), code: "E_TAB_MISMATCH" },
  ];
  for (const item of cases) {
    await t.test(item.name, async () => {
      const context = await opened({ read: item.result });
      await context.probe.readDocumentIdentity();
      const error = await expectRejection(context.probe.readText(), item.code);
      assert.equal(error.message.includes("a".repeat(20)), false);
    });
  }
});

test("remote tool errors expose only an allowed code and no remote text", async (t) => {
  const toolError = (error) => (message, socket) => {
    if (message.params?.name === "cdp_raw") {
      socket.emit({ jsonrpc: "2.0", id: message.id, result: cdpResult() });
      return;
    }
    socket.emit({ jsonrpc: "2.0", id: message.id, error });
  };
  await t.test("allowed remote code", async () => {
    const context = await opened({
      onTool: toolError({ code: -32000, message: "E_DEBUGGER_BUSY: document.cookie=secret", data: { code: "E_DEBUGGER_BUSY", hint: "read the secret page", details: { html: "secret" } } }),
    });
    await context.probe.readDocumentIdentity();
    const error = await expectRejection(context.probe.readText(), "E_DEBUGGER_BUSY");
    assert.equal(error.message.includes("secret"), false);
    assert.equal(error.message.includes("document.cookie"), false);
    assert.equal(error.data, undefined);
    assert.equal(error.hint, undefined);
    assert.equal(context.transport.counts.close, 0);
  });
  await t.test("unknown remote code", async () => {
    const context = await opened({
      onTool: toolError({ code: -32000, message: "<script>secret</script>", data: { code: "<script>secret</script>" } }),
    });
    await context.probe.readDocumentIdentity();
    const error = await expectRejection(context.probe.readText(), "E_REMOTE");
    assert.equal(error.message.includes("script"), false);
  });
  await t.test("missing remote code", async () => {
    const context = await opened({
      onTool: toolError({ code: -32000, message: "raw secret" }),
    });
    await context.probe.readDocumentIdentity();
    const error = await expectRejection(context.probe.readText(), "E_REMOTE");
    assert.equal(error.message.includes("raw secret"), false);
  });
  await t.test("socket remains usable for a new identity", async () => {
    const context = await opened({
      onTool: (message, socket) => {
        if (message.params?.name === "read_text") {
          socket.emit({ jsonrpc: "2.0", id: message.id, error: { code: -32000, message: "boom", data: { code: "E_DEBUGGER_BUSY" } } });
          return;
        }
        socket.emit({ jsonrpc: "2.0", id: message.id, result: cdpResult() });
      },
    });
    await context.probe.readDocumentIdentity();
    await expectRejection(context.probe.readText(), "E_DEBUGGER_BUSY");
    const identity = await context.probe.readDocumentIdentity();
    assert.equal(identity.frameId, FRAME.id);
  });
});

test("response bounds are enforced in UTF-8 bytes before JSON parsing", async (t) => {
  const limits = { ...LIMITS, maxResponseBytes: 1024 };
  await t.test("invalid json over the byte cap", async () => {
    const context = setup({ limits, onBrowsers: (message, socket) => socket.emit("x".repeat(1500)) });
    await expectRejection(context.probe.open(), "E_RESPONSE_TOO_LARGE");
    assert.equal(context.transport.counts.close, 1);
  });
  await t.test("multibyte text over the byte cap", async () => {
    const context = setup({ limits, onBrowsers: (message, socket) => socket.emit({ jsonrpc: "2.0", method: "bridge.unknown", params: { blob: "é".repeat(600) } }) });
    await expectRejection(context.probe.open(), "E_RESPONSE_TOO_LARGE");
  });
  await t.test("valid json over the byte cap", async () => {
    const context = setup({ limits, onBrowsers: (message, socket) => socket.emit({ jsonrpc: "2.0", id: message.id, result: [{ id: GRANT.browserId, label: "x".repeat(1200) }] }) });
    await expectRejection(context.probe.open(), "E_RESPONSE_TOO_LARGE");
  });
  await t.test("under the cap reaches the parser", async () => {
    const context = setup({ limits, onBrowsers: (message, socket) => socket.emit("{") });
    await expectRejection(context.probe.open(), "E_PROTOCOL_MISMATCH");
  });
});

test("invalid and unknown frames fail closed or stay inert", async (t) => {
  await t.test("invalid json", async () => {
    const context = setup({ onBrowsers: (message, socket) => socket.emit("{") });
    await expectRejection(context.probe.open(), "E_PROTOCOL_MISMATCH");
    assert.equal(context.transport.counts.close, 1);
    assert.deepEqual(context.transport.listenerCounts(), { message: 0, close: 0 });
  });
  await t.test("method with an id", async () => {
    const context = setup({ onBrowsers: (message, socket) => socket.emit({ jsonrpc: "2.0", id: message.id, method: "bridge.welcome", params: { clientId: "c1", protocol: 2 } }) });
    await expectRejection(context.probe.open(), "E_PROTOCOL_MISMATCH");
  });
  await t.test("response without id or method", async () => {
    const context = setup({ onBrowsers: (message, socket) => socket.emit({ jsonrpc: "2.0" }) });
    await expectRejection(context.probe.open(), "E_PROTOCOL_MISMATCH");
  });
  await t.test("unknown notification is ignored", async () => {
    const context = setup({
      onHello: (message, socket) => {
        socket.emit({ jsonrpc: "2.0", method: "bridge.welcome", params: { clientId: "c1", protocol: 2 } });
        socket.emit({ jsonrpc: "2.0", method: "bridge.unknown", params: { secret: "page" } });
      },
      onBrowsers: (message, socket) => {
        socket.emit({ jsonrpc: "2.0", method: "bridge.unknown", params: {} });
        socket.emit({ jsonrpc: "2.0", id: message.id, result: GOOD_INVENTORY });
      },
    });
    const result = await context.probe.open();
    assert.equal(result.browserCount, 1);
  });
  await t.test("unknown response id is ignored", async () => {
    const context = setup({
      onBrowsers: (message, socket) => {
        socket.emit({ jsonrpc: "2.0", id: message.id + 100, result: [] });
        socket.emit({ jsonrpc: "2.0", id: message.id, result: GOOD_INVENTORY });
      },
    });
    const result = await context.probe.open();
    assert.equal(result.browserCount, 1);
  });
  await t.test("response with result and error", async () => {
    const context = setup({ onBrowsers: (message, socket) => socket.emit({ jsonrpc: "2.0", id: message.id, result: GOOD_INVENTORY, error: { code: -1, message: "x" } }) });
    await expectRejection(context.probe.open(), "E_PROTOCOL_MISMATCH");
  });
  await t.test("binary frame", async () => {
    const context = setup({ onBrowsers: (message, socket) => socket.emit(new Uint8Array([1, 2, 3])) });
    await expectRejection(context.probe.open(), "E_PROTOCOL_MISMATCH");
  });
});

test("timeouts reject once, close once, and never retry", async () => {
  const context = await opened({ limits: { ...LIMITS, timeoutMs: 50 } });
  context.state.onBrowsers = () => {};
  const error = await expectRejection(context.probe.readDocumentIdentity(), "E_TIMEOUT");
  assert.equal(error.message.includes("secret"), false);
  assert.equal(context.transport.counts.close, 1);
  assert.deepEqual(context.transport.listenerCounts(), { message: 0, close: 0 });
  const sentAtTimeout = context.transport.counts.send;
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(context.transport.counts.send, sentAtTimeout);
  await expectRejection(context.probe.readDocumentIdentity(), "E_CLOSED");
});

test("abort closes once and reports a local abort without claiming server cancellation", async () => {
  const controller = new AbortController();
  const context = await opened({ signal: controller.signal, limits: { ...LIMITS, timeoutMs: 50 } });
  context.state.onBrowsers = () => {};
  const pending = context.probe.readDocumentIdentity();
  await until(() => context.transport.sent.at(-1)?.method === "browsers");
  controller.abort();
  const error = await expectRejection(pending, "E_ABORTED");
  assert.equal(error.remoteCancelled, false);
  assert.equal(error.message.includes("cancel"), true);
  assert.equal(context.transport.counts.close, 1);
  assert.deepEqual(context.transport.listenerCounts(), { message: 0, close: 0 });
  context.transport.emit({ jsonrpc: "2.0", id: 99, result: [] });
  await new Promise((resolve) => setTimeout(resolve, 60));
});

test("abort before open performs no send and closes the transport once", async () => {
  const controller = new AbortController();
  controller.abort();
  const context = setup({ signal: controller.signal });
  await expectRejection(context.probe.open(), "E_ABORTED");
  await expectRejection(context.probe.readDocumentIdentity(), "E_ABORTED");
  assert.equal(context.transport.counts.send, 0);
  assert.equal(context.transport.counts.close, 1);
});

test("abort during the handshake closes once and clears listeners", async () => {
  const controller = new AbortController();
  const context = setup({ signal: controller.signal, onHello: () => {} });
  const pending = context.probe.open();
  await until(() => context.transport.sent.length === 1);
  controller.abort();
  const error = await expectRejection(pending, "E_ABORTED");
  assert.equal(error.remoteCancelled, false);
  assert.equal(context.transport.counts.close, 1);
  assert.deepEqual(context.transport.listenerCounts(), { message: 0, close: 0 });
});

test("close is idempotent, rejects an in-flight request, and unsubscribes", async () => {
  const context = await opened();
  context.state.onBrowsers = () => {};
  const pending = context.probe.readDocumentIdentity();
  await until(() => context.transport.sent.at(-1)?.method === "browsers");
  context.probe.close();
  context.probe.close();
  await expectRejection(pending, "E_CLOSED");
  assert.equal(context.transport.counts.close, 1);
  assert.deepEqual(context.transport.listenerCounts(), { message: 0, close: 0 });
  await expectRejection(context.probe.readDocumentIdentity(), "E_CLOSED");
});

test("peer close rejects pending work and does not close the transport again", async () => {
  const context = await opened();
  context.state.onBrowsers = () => {};
  const pending = context.probe.readDocumentIdentity();
  await until(() => context.transport.sent.at(-1)?.method === "browsers");
  context.transport.emitClose();
  await expectRejection(pending, "E_SOCKET_CLOSED");
  assert.equal(context.transport.counts.close, 0);
  assert.deepEqual(context.transport.listenerCounts(), { message: 0, close: 0 });
});

test("json rpc ids are monotonic and preflight runs before every tool call", async () => {
  const context = await opened();
  await context.probe.readDocumentIdentity();
  await context.probe.readText();
  const ids = context.transport.sent.filter((message) => message.id !== undefined).map((message) => message.id);
  assert.deepEqual(ids, [1, 2, 3, 4, 5]);
  assert.deepEqual(
    context.transport.sent.filter((message) => message.method === "browsers").length,
    3,
  );
  assert.deepEqual(
    context.transport.sent.filter((message) => message.method === "tool.call").map((message) => message.params.name),
    ["cdp_raw", "read_text"],
  );
});

test("default limits and grant maxChars bound the read request", async () => {
  const transport = fakeTransport();
  attachRelay(transport);
  const probe = createRelayProbe({ transport, grant: { ...GRANT, maxChars: 600 } });
  await probe.open();
  await probe.readDocumentIdentity();
  await probe.readText();
  const readCall = sentToolCalls(transport).find((message) => message.params.name === "read_text");
  assert.equal(readCall.params.arguments.maxChars, 600);
  assert.equal(readCall.params.arguments.mode, "text");
  probe.close();
});

test("no caller path can widen the two fixed wire methods", async () => {
  const context = await opened();
  await context.probe.readDocumentIdentity();
  await context.probe.readText();
  const tools = new Set(sentToolCalls(context.transport).map((message) => message.params.name));
  assert.deepEqual([...tools].sort(), ["cdp_raw", "read_text"]);
  const cdpCalls = sentToolCalls(context.transport).filter((message) => message.params.name === "cdp_raw");
  for (const call of cdpCalls) {
    assert.deepEqual(Object.keys(call.params.arguments).sort(), ["browser", "method", "params", "tabId"]);
    assert.equal(call.params.arguments.method, "Page.getFrameTree");
    assert.deepEqual(call.params.arguments.params, {});
  }
  const readCalls = sentToolCalls(context.transport).filter((message) => message.params.name === "read_text");
  for (const call of readCalls) {
    assert.deepEqual(Object.keys(call.params.arguments).sort(), ["browser", "maxChars", "mode", "tabId"]);
    assert.equal(call.params.arguments.mode, "text");
  }
});

test("the grant is copied at construction and cannot be widened later", async () => {
  const transport = fakeTransport();
  attachRelay(transport);
  const grant = { ...GRANT, maxChars: 600 };
  const probe = createRelayProbe({ transport, grant });
  grant.browserId = "other";
  grant.tabId = 1;
  grant.origin = "http://evil.example";
  grant.maxChars = 9999;
  await probe.open();
  await probe.readDocumentIdentity();
  await probe.readText();
  const calls = sentToolCalls(transport);
  for (const call of calls) {
    assert.equal(call.params.arguments.browser, GRANT.browserId);
    assert.equal(call.params.arguments.tabId, GRANT.tabId);
  }
  assert.equal(calls[1].params.arguments.maxChars, 600);
  probe.close();
});

test("CLI help performs no live probe and documents the explicit flags", async () => {
  const { stdout, stderr } = await execFileAsync(process.execPath, [cliPath, "--help"], { timeout: 10000, windowsHide: true });
  assert.equal(stderr, "");
  assert.match(stdout, /--live/);
  assert.match(stdout, /--i-own-this-tab/);
  assert.match(stdout, /--origin/);
  assert.match(stdout, /read-only/i);
  assert.match(stdout, /no token/i);
});

test("CLI refuses incomplete live flags and unsafe endpoints before connecting", async (t) => {
  await t.test("missing flags", async () => {
    const error = await rejection(execFileAsync(process.execPath, [cliPath, "--live", "--url", "ws://127.0.0.1:18760"], { timeout: 10000, windowsHide: true }));
    assert.equal(error.code, 2);
    assert.match(error.stderr, /--browser/);
  });
  await t.test("non loopback url", async () => {
    const error = await rejection(execFileAsync(process.execPath, [
      cliPath,
      "--live",
      "--url",
      "ws://example.com:18760",
      "--browser",
      GRANT.browserId,
      "--tab",
      String(GRANT.tabId),
      "--origin",
      GRANT.origin,
      "--i-own-this-tab",
    ], { timeout: 10000, windowsHide: true }));
    assert.equal(error.code, 2);
    assert.match(error.stderr, /loopback/i);
  });
  await t.test("token flag", async () => {
    const error = await rejection(execFileAsync(process.execPath, [
      cliPath,
      "--live",
      "--url",
      "ws://127.0.0.1:18760",
      "--browser",
      GRANT.browserId,
      "--tab",
      String(GRANT.tabId),
      "--origin",
      GRANT.origin,
      "--i-own-this-tab",
      "--token",
      "secret",
    ], { timeout: 10000, windowsHide: true }));
    assert.equal(error.code, 2);
    assert.match(error.stderr, /--token/);
  });
  await t.test("origin with a path is rejected before connecting", async () => {
    const error = await rejection(execFileAsync(process.execPath, [
      cliPath,
      "--live",
      "--url",
      "ws://127.0.0.1:18760",
      "--browser",
      GRANT.browserId,
      "--tab",
      String(GRANT.tabId),
      "--origin",
      "http://127.0.0.1:52873/fixture",
      "--i-own-this-tab",
    ], { timeout: 10000, windowsHide: true }));
    assert.equal(error.code, 2);
    assert.match(error.stderr, /--origin/);
  });
});
