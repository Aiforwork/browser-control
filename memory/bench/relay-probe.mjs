import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

const CLIENT_NAME = "opencode-chrome-memory-probe";
const PROTOCOL_VERSION = 2;
const HELLO_METHOD = "hello";
const WELCOME_METHOD = "bridge.welcome";
const REJECTED_METHOD = "bridge.rejected";
const INVENTORY_METHOD = "browsers";
const TOOL_CALL_METHOD = "tool.call";
const IDENTITY_TOOL = "cdp_raw";
const IDENTITY_CDP_METHOD = "Page.getFrameTree";
const READ_TOOL = "read_text";
const READ_MODE = "text";

const DEFAULT_LIMITS = Object.freeze({
  timeoutMs: 15000,
  maxResponseBytes: 524288,
  maxChars: 8192,
});

const MIN_TIMEOUT_MS = 50;
const MAX_TIMEOUT_MS = 15000;
const MIN_RESPONSE_BYTES = 512;
const MAX_RESPONSE_BYTES = 524288;
const MIN_CHARS = 200;
const MAX_CHARS = 8192;
const TRUNCATION_MARKER_ALLOWANCE = 128;

const ABORT_MESSAGE = "Probe aborted locally; the server was not cancelled.";

const REMOTE_CODES = new Set([
  "E_BAD_ARGS",
  "E_BLOCKED_PAGE",
  "E_CDP_TIMEOUT",
  "E_DEBUGGER_BUSY",
  "E_DIALOG_OPEN",
  "E_NO_TAB",
  "E_POLICY_DENIED",
  "E_TAB_CLOSED",
  "E_TIMEOUT",
  "E_UNSUPPORTED",
]);

const GRANT_KEYS = new Set(["grantId", "browserId", "tabId", "origin", "maxChars"]);
const LIMIT_KEYS = new Set(["timeoutMs", "maxResponseBytes", "maxChars"]);
const PROBE_KEYS = new Set(["transport", "grant", "limits", "signal"]);

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

export class RelayProbeError extends Error {
  constructor(code, message, options = {}) {
    super(message);
    this.name = "RelayProbeError";
    this.code = code;
    this.remoteCancelled = options.remoteCancelled === true;
  }
}

function fail(code, message, options = {}) {
  throw new RelayProbeError(code, message, options);
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nonEmptyString(value) {
  return typeof value === "string" && value.length > 0;
}

function isSafeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function readInteger(value, fallback, min, max, name) {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    fail("E_CONFIG", `${name} must be an integer between ${min} and ${max}.`);
  }
  return value;
}

function normalizeGrant(raw) {
  if (!isObject(raw)) fail("E_CONFIG", "grant must be an object.");
  for (const key of Object.keys(raw)) {
    if (!GRANT_KEYS.has(key)) fail("E_CONFIG", "grant contains an unsupported key.");
  }
  if (!nonEmptyString(raw.grantId)) fail("E_CONFIG", "grant.grantId must be a non-empty string.");
  if (!nonEmptyString(raw.browserId)) fail("E_CONFIG", "grant.browserId must be a non-empty string.");
  if (!Number.isSafeInteger(raw.tabId) || raw.tabId <= 0) fail("E_CONFIG", "grant.tabId must be a positive integer.");
  if (!nonEmptyString(raw.origin)) fail("E_CONFIG", "grant.origin must be a non-empty string.");
  let parsed;
  try {
    parsed = new URL(raw.origin);
  } catch {
    fail("E_CONFIG", "grant.origin must be a valid URL origin.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    fail("E_CONFIG", "grant.origin must use http or https.");
  }
  if (parsed.username || parsed.password) fail("E_CONFIG", "grant.origin must not contain credentials.");
  if (parsed.pathname !== "/" || parsed.search || parsed.hash) {
    fail("E_CONFIG", "grant.origin must not contain a path, query, or fragment.");
  }
  const maxChars = raw.maxChars === undefined
    ? null
    : readInteger(raw.maxChars, null, MIN_CHARS, MAX_CHARS, "grant.maxChars");
  return Object.freeze({
    grantId: raw.grantId,
    browserId: raw.browserId,
    tabId: raw.tabId,
    origin: parsed.origin,
    maxChars,
  });
}

function normalizeLimits(raw) {
  if (raw === undefined) raw = {};
  if (!isObject(raw)) fail("E_CONFIG", "limits must be an object.");
  for (const key of Object.keys(raw)) {
    if (!LIMIT_KEYS.has(key)) fail("E_CONFIG", "limits contains an unsupported key.");
  }
  return Object.freeze({
    timeoutMs: readInteger(raw.timeoutMs, DEFAULT_LIMITS.timeoutMs, MIN_TIMEOUT_MS, MAX_TIMEOUT_MS, "limits.timeoutMs"),
    maxResponseBytes: readInteger(
      raw.maxResponseBytes,
      DEFAULT_LIMITS.maxResponseBytes,
      MIN_RESPONSE_BYTES,
      MAX_RESPONSE_BYTES,
      "limits.maxResponseBytes",
    ),
    maxChars: readInteger(raw.maxChars, DEFAULT_LIMITS.maxChars, MIN_CHARS, MAX_CHARS, "limits.maxChars"),
  });
}

function assertTransport(transport) {
  if (
    typeof transport.send !== "function" ||
    typeof transport.onMessage !== "function" ||
    typeof transport.onClose !== "function" ||
    typeof transport.close !== "function"
  ) {
    fail("E_CONFIG", "transport must provide send, onMessage, onClose, and close.");
  }
}

function assertSignal(signal) {
  if (signal === undefined) return;
  if (
    !signal ||
    typeof signal.aborted !== "boolean" ||
    typeof signal.addEventListener !== "function" ||
    typeof signal.removeEventListener !== "function"
  ) {
    fail("E_CONFIG", "signal must be an AbortSignal.");
  }
}

function byteLength(text) {
  return encoder.encode(text).byteLength;
}

function normalizeFrame(raw) {
  if (typeof raw === "string") return raw;
  if (raw instanceof ArrayBuffer) {
    if (raw.byteLength > MAX_RESPONSE_BYTES) {
      fail("E_RESPONSE_TOO_LARGE", "Relay response exceeds the byte limit.");
    }
    try {
      return decoder.decode(new Uint8Array(raw));
    } catch {
      fail("E_PROTOCOL_MISMATCH", "Relay frame is not valid UTF-8.");
    }
  }
  if (ArrayBuffer.isView(raw)) {
    if (raw.byteLength > MAX_RESPONSE_BYTES) {
      fail("E_RESPONSE_TOO_LARGE", "Relay response exceeds the byte limit.");
    }
    try {
      return decoder.decode(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));
    } catch {
      fail("E_PROTOCOL_MISMATCH", "Relay frame is not valid UTF-8.");
    }
  }
  fail("E_PROTOCOL_MISMATCH", "Relay frame must be text or binary.");
}

function remoteError(error) {
  const code = isObject(error) && isObject(error.data) && typeof error.data.code === "string"
    ? error.data.code
    : null;
  if (code && REMOTE_CODES.has(code)) {
    return new RelayProbeError(code, `Remote read failed with ${code}.`);
  }
  return new RelayProbeError("E_REMOTE", "Remote tool call failed.");
}

function assertResultShape(result) {
  if (!isObject(result)) fail("E_METADATA_UNPROVEN", "Relay result is not an object.");
  if (!isObject(result.data)) fail("E_METADATA_UNPROVEN", "Relay result has no metadata envelope.");
  return result.data;
}

function matchEcho(data, match, grant) {
  if (data.browserId !== match.id) fail("E_BROWSER_MISMATCH", "Relay browser echo does not match the grant.");
  if (data.tabId !== grant.tabId) fail("E_TAB_MISMATCH", "Relay tab echo does not match the grant.");
}

function validateIdentity(result, match, grant) {
  const data = assertResultShape(result);
  matchEcho(data, match, grant);
  if (data.method !== IDENTITY_CDP_METHOD) {
    fail("E_METADATA_UNPROVEN", "Relay identity metadata is not from Page.getFrameTree.");
  }
  const fromResult = isObject(data.result) && isObject(data.result.frameTree) && isObject(data.result.frameTree.frame);
  const fromData = isObject(data.frameTree) && isObject(data.frameTree.frame);
  if (fromResult === fromData) {
    fail("E_METADATA_UNPROVEN", "Relay identity envelope is not one recognized shape.");
  }
  const frame = fromResult ? data.result.frameTree.frame : data.frameTree.frame;
  if (!nonEmptyString(frame.id) || !nonEmptyString(frame.loaderId)) {
    fail("E_METADATA_UNPROVEN", "Relay identity has no frame id or loader id.");
  }
  if (!nonEmptyString(frame.url)) fail("E_METADATA_UNPROVEN", "Relay identity has no frame url.");
  let parsed;
  try {
    parsed = new URL(frame.url);
  } catch {
    fail("E_TAB_MISMATCH", "Relay identity url is not valid.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    fail("E_TAB_MISMATCH", "Relay identity url is not a page url.");
  }
  if (parsed.username || parsed.password) fail("E_TAB_MISMATCH", "Relay identity url contains credentials.");
  if (parsed.origin !== grant.origin) fail("E_TAB_MISMATCH", "Relay identity url is outside the granted origin.");
  const securityOrigin = typeof frame.securityOrigin === "string" ? frame.securityOrigin : null;
  if (securityOrigin !== null && securityOrigin !== grant.origin) {
    fail("E_TAB_MISMATCH", "Relay identity security origin is outside the grant.");
  }
  return Object.freeze({
    frameId: frame.id,
    loaderId: frame.loaderId,
    url: frame.url,
    origin: parsed.origin,
    securityOrigin,
    mimeType: typeof frame.mimeType === "string" ? frame.mimeType : null,
    wrapperKind: fromResult ? "data.result.frameTree" : "data.frameTree",
    observedAt: Date.now(),
  });
}

function validateRead(result, match, grant, maxChars) {
  const data = assertResultShape(result);
  matchEcho(data, match, grant);
  if (typeof result.text !== "string") fail("E_METADATA_UNPROVEN", "Relay read result has no text.");
  if (!isSafeInteger(data.length)) fail("E_METADATA_UNPROVEN", "Relay read result has no length.");
  if (!isSafeInteger(data.totalChars)) fail("E_METADATA_UNPROVEN", "Relay read result has no totalChars.");
  if (typeof data.truncated !== "boolean") fail("E_METADATA_UNPROVEN", "Relay read result has no truncated flag.");
  if (!isSafeInteger(data.promptInjectionSanitizedCount)) {
    fail("E_METADATA_UNPROVEN", "Relay read result has no sanitizer count.");
  }
  if (data.frame !== null && data.frame !== undefined) {
    fail("E_METADATA_UNPROVEN", "Relay read result is not scoped to the main frame.");
  }
  if (data.selector !== null && data.selector !== undefined) {
    fail("E_METADATA_UNPROVEN", "Relay read result was scoped by a selector.");
  }
  const textLength = result.text.length;
  if (data.length !== textLength) {
    fail("E_METADATA_UNPROVEN", "Relay read length does not match the delivered text.");
  }
  if (textLength > maxChars + TRUNCATION_MARKER_ALLOWANCE) {
    fail("E_RESPONSE_TOO_LARGE", "Relay read text exceeds the configured character budget.");
  }
  if (data.truncated) {
    if (data.totalChars <= maxChars) {
      fail("E_METADATA_UNPROVEN", "Relay read truncation flag contradicts totalChars.");
    }
  } else if (data.totalChars > maxChars) {
    fail("E_METADATA_UNPROVEN", "Relay read totalChars exceeds maxChars without a truncation flag.");
  }
  return Object.freeze({
    text: result.text,
    length: data.length,
    totalChars: data.totalChars,
    truncated: data.truncated,
    partial: data.truncated,
    promptInjectionSanitizedCount: data.promptInjectionSanitizedCount,
    scope: "main-frame-loaded-text-prefix",
    maxChars,
    observedAt: Date.now(),
  });
}

function validateInventory(result) {
  if (!Array.isArray(result)) fail("E_PROTOCOL_MISMATCH", "Relay inventory is not a list.");
  for (const entry of result) {
    if (!isObject(entry) || !nonEmptyString(entry.id) || !nonEmptyString(entry.label)) {
      fail("E_METADATA_UNPROVEN", "Relay inventory entry is malformed.");
    }
  }
  return result;
}

function selectBrowser(entries, grant) {
  const requested = grant.browserId.toLowerCase();
  const exact = entries.filter((entry) => entry.id.toLowerCase() === requested);
  if (exact.length > 1) fail("E_BROWSER_AMBIGUOUS", "Relay inventory has duplicate browser ids.");
  if (exact.length === 0) {
    const labelMatch = entries.some((entry) => entry.label.toLowerCase().includes(requested));
    if (labelMatch) fail("E_GRANT_DENIED", "Relay browser routing would accept a label instead of the exact grant.");
    fail("E_BROWSER_NOT_FOUND", "Relay inventory has no browser for the grant.");
  }
  const match = exact[0];
  const collision = entries.some(
    (entry) => entry !== match && entry.label.toLowerCase().includes(requested),
  );
  if (collision) fail("E_GRANT_DENIED", "Relay browser routing could select a label collision.");
  return match;
}

export function createNativeWebSocketTransport(url) {
  if (typeof globalThis.WebSocket !== "function") {
    fail("E_WS_UNAVAILABLE", "This runtime has no native WebSocket.");
  }
  let socket;
  try {
    socket = new globalThis.WebSocket(url);
  } catch {
    fail("E_WS_UNAVAILABLE", "Could not create the bridge WebSocket.");
  }
  if ("binaryType" in socket) socket.binaryType = "arraybuffer";
  const messageHandlers = new Set();
  const closeHandlers = new Set();
  const queue = [];
  let open = false;
  let closed = false;
  let notified = false;
  let socketClosed = false;

  function closeSocketOnce() {
    if (socketClosed) return;
    socketClosed = true;
    try {
      socket.close(1000);
    } catch {}
  }

  function notifyClose() {
    if (notified) return;
    notified = true;
    closed = true;
    open = false;
    queue.length = 0;
    closeSocketOnce();
    for (const handler of [...closeHandlers]) {
      try {
        handler({});
      } catch {}
    }
  }

  socket.addEventListener("open", () => {
    if (closed) {
      queue.length = 0;
      return;
    }
    open = true;
    while (queue.length) {
      if (closed) {
        queue.length = 0;
        return;
      }
      const frame = queue.shift();
      try {
        socket.send(frame);
      } catch {
        notifyClose();
        return;
      }
    }
  });
  socket.addEventListener("message", (event) => {
    for (const handler of [...messageHandlers]) {
      try {
        handler(event.data);
      } catch {}
    }
  });
  socket.addEventListener("close", notifyClose);
  socket.addEventListener("error", notifyClose);

  return {
    send(frame) {
      if (closed) throw new Error("socket closed");
      if (!open) {
        queue.push(frame);
        return;
      }
      socket.send(frame);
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
      closed = true;
      open = false;
      queue.length = 0;
      closeSocketOnce();
    },
  };
}

export function createRelayProbe(options = {}) {
  if (!isObject(options)) fail("E_CONFIG", "options must be an object.");
  if (options.transport === undefined || options.transport === null) {
    fail("E_DISABLED", "Relay probe is disabled without an injected transport.");
  }
  for (const key of Object.keys(options)) {
    if (!PROBE_KEYS.has(key)) fail("E_CONFIG", "options contains an unsupported key.");
  }
  assertTransport(options.transport);
  assertSignal(options.signal);
  const grant = normalizeGrant(options.grant);
  const limits = normalizeLimits(options.limits);
  if (grant.maxChars !== null && grant.maxChars > limits.maxChars) {
    fail("E_CONFIG", "grant.maxChars exceeds limits.maxChars.");
  }

  const transport = options.transport;
  const signal = options.signal;
  let opened = false;
  let closed = false;
  let aborted = false;
  let busy = false;
  let nextId = 1;
  let pending = null;
  let deadlineTimer = null;
  let deadlineKind = "call";
  let openedInfo = null;
  let lastIdentity = null;
  let identityConsumed = true;
  let transportClosed = false;
  let unsubscribers = [];
  let abortHandler = null;

  function clearDeadline() {
    if (deadlineTimer !== null) {
      clearTimeout(deadlineTimer);
      deadlineTimer = null;
    }
  }

  function beginDeadline(kind) {
    clearDeadline();
    deadlineKind = kind;
    const timer = setTimeout(() => {
      if (closed) return;
      if (deadlineKind === "hello") {
        terminate("E_HELLO_TIMEOUT", "Bridge welcome timed out.", true);
      } else {
        terminate("E_TIMEOUT", "Relay call timed out.", true);
      }
    }, limits.timeoutMs);
    timer.unref?.();
    deadlineTimer = timer;
  }

  function endDeadline() {
    clearDeadline();
  }

  function removeAbortHandler() {
    if (signal && abortHandler) {
      try {
        signal.removeEventListener("abort", abortHandler);
      } catch {}
      abortHandler = null;
    }
  }

  function unsubscribeTransport() {
    for (const unsubscribe of unsubscribers) {
      try {
        unsubscribe();
      } catch {}
    }
    unsubscribers = [];
  }

  function closeTransportOnce() {
    if (transportClosed) return;
    transportClosed = true;
    try {
      transport.close();
    } catch {}
  }

  function terminate(code, message, closeTransport, remoteCancelled = false) {
    if (closed) return;
    closed = true;
    opened = false;
    clearDeadline();
    removeAbortHandler();
    unsubscribeTransport();
    const current = pending;
    pending = null;
    lastIdentity = null;
    identityConsumed = true;
    if (closeTransport) closeTransportOnce();
    if (current) {
      try {
        current.reject(new RelayProbeError(code, message, { remoteCancelled }));
      } catch {}
    }
  }

  function onAbort() {
    aborted = true;
    terminate("E_ABORTED", ABORT_MESSAGE, true, false);
  }

  function failFrame(code, message) {
    terminate(code, message, true);
  }

  function onFrame(raw) {
    if (closed) return;
    let text;
    try {
      text = normalizeFrame(raw);
    } catch (error) {
      const code = error instanceof RelayProbeError ? error.code : "E_PROTOCOL_MISMATCH";
      failFrame(code, "Relay frame is not usable.");
      return;
    }
    if (byteLength(text) > limits.maxResponseBytes) {
      failFrame("E_RESPONSE_TOO_LARGE", "Relay response exceeds the byte limit.");
      return;
    }
    let message;
    try {
      message = JSON.parse(text);
    } catch {
      failFrame("E_PROTOCOL_MISMATCH", "Relay frame is not valid JSON.");
      return;
    }
    if (!isObject(message) || message.jsonrpc !== "2.0") {
      failFrame("E_PROTOCOL_MISMATCH", "Relay frame is not JSON-RPC 2.0.");
      return;
    }
    const hasMethod = message.method !== undefined;
    const hasId = message.id !== undefined;
    if (hasMethod) {
      if (hasId) {
        failFrame("E_PROTOCOL_MISMATCH", "Relay method frame must not carry an id.");
        return;
      }
      if (!pending || pending.kind !== "notification") return;
      if (message.method !== WELCOME_METHOD && message.method !== REJECTED_METHOD) return;
      const current = pending;
      pending = null;
      current.resolve(message);
      return;
    }
    if (!hasId) {
      failFrame("E_PROTOCOL_MISMATCH", "Relay frame has neither method nor id.");
      return;
    }
    const hasResult = Object.prototype.hasOwnProperty.call(message, "result");
    const hasError = Object.prototype.hasOwnProperty.call(message, "error");
    if (hasResult === hasError) {
      failFrame("E_PROTOCOL_MISMATCH", "Relay response must carry exactly one of result or error.");
      return;
    }
    if (!pending || pending.kind !== "response" || message.id !== pending.id) return;
    const current = pending;
    pending = null;
    if (hasError) {
      current.reject(remoteError(message.error));
      return;
    }
    current.resolve(message.result);
  }

  function onPeerClose() {
    terminate("E_SOCKET_CLOSED", "Relay socket closed before the call completed.", false);
  }

  unsubscribers.push(transport.onMessage(onFrame));
  unsubscribers.push(transport.onClose(onPeerClose));
  if (signal) {
    abortHandler = onAbort;
    signal.addEventListener("abort", abortHandler, { once: true });
  }

  function assertCallable() {
    if (aborted) fail("E_ABORTED", ABORT_MESSAGE, { remoteCancelled: false });
    if (closed) fail("E_CLOSED", "Probe is closed.");
  }

  function assertOpen() {
    assertCallable();
    if (!opened) fail("E_PRECONDITION", "Probe is not open.");
  }

  function assertNotClosed() {
    if (closed) fail("E_CLOSED", "Probe is closed.");
  }

  function assertNotAborted() {
    if (signal && signal.aborted) {
      onAbort();
      fail("E_ABORTED", ABORT_MESSAGE, { remoteCancelled: false });
    }
  }

  function sendFrame(message) {
    if (closed) fail("E_CLOSED", "Probe is closed.");
    try {
      transport.send(JSON.stringify(message));
    } catch {
      terminate("E_SOCKET_CLOSED", "Transport send failed.", true);
      fail("E_SOCKET_CLOSED", "Transport send failed.");
    }
  }

  function requestResponse(method, params) {
    const id = nextId;
    nextId += 1;
    const promise = new Promise((resolvePromise, rejectPromise) => {
      pending = { kind: "response", id, resolve: resolvePromise, reject: rejectPromise };
    });
    promise.catch(() => {});
    try {
      sendFrame({ jsonrpc: "2.0", id, method, params });
    } catch (error) {
      pending = null;
      throw error;
    }
    return promise;
  }

  function waitNotification() {
    const promise = new Promise((resolvePromise, rejectPromise) => {
      pending = { kind: "notification", resolve: resolvePromise, reject: rejectPromise };
    });
    promise.catch(() => {});
    return promise;
  }

  function trustCheck(validate) {
    try {
      return validate();
    } catch (error) {
      if (error instanceof RelayProbeError && !closed) {
        terminate(error.code, "Probe trust check failed.", true);
      }
      throw error;
    }
  }

  function fetchInventory() {
    return requestResponse(INVENTORY_METHOD, {}).then((result) => {
      const entries = trustCheck(() => validateInventory(result));
      const match = trustCheck(() => selectBrowser(entries, grant));
      return { entries, match };
    });
  }

  async function open() {
    assertCallable();
    if (busy) fail("E_BUSY", "Probe is busy.");
    if (opened) return openedInfo;
    assertNotAborted();
    busy = true;
    beginDeadline("hello");
    try {
      const welcomePromise = waitNotification();
      sendFrame({
        jsonrpc: "2.0",
        method: HELLO_METHOD,
        params: { client: CLIENT_NAME },
      });
      const welcome = await welcomePromise;
      assertNotClosed();
      if (welcome.method === REJECTED_METHOD) {
        fail("E_GRANT_DENIED", "Bridge rejected the relay client.");
      }
      const params = isObject(welcome.params) ? welcome.params : {};
      if (params.protocol !== PROTOCOL_VERSION) {
        fail("E_PROTOCOL_MISMATCH", "Bridge protocol is not version 2.");
      }
      if (!nonEmptyString(params.clientId)) {
        fail("E_METADATA_UNPROVEN", "Bridge welcome has no client id.");
      }
      deadlineKind = "call";
      const inventory = await fetchInventory();
      assertNotClosed();
      opened = true;
      openedInfo = Object.freeze({ protocol: PROTOCOL_VERSION, browserCount: inventory.entries.length });
      return openedInfo;
    } catch (error) {
      if (!closed) {
        terminate(
          error instanceof RelayProbeError ? error.code : "E_INTERNAL",
          "Probe open failed.",
          true,
        );
      }
      throw error;
    } finally {
      busy = false;
      endDeadline();
    }
  }

  function close() {
    if (closed) return;
    terminate("E_CLOSED", "Probe closed.", true);
  }

  async function readDocumentIdentity() {
    assertOpen();
    if (busy) fail("E_BUSY", "Probe is busy.");
    assertNotAborted();
    lastIdentity = null;
    identityConsumed = true;
    busy = true;
    beginDeadline("call");
    try {
      const { match } = await fetchInventory();
      assertNotClosed();
      const result = await requestResponse(TOOL_CALL_METHOD, {
        name: IDENTITY_TOOL,
        arguments: {
          method: IDENTITY_CDP_METHOD,
          params: {},
          tabId: grant.tabId,
          browser: grant.browserId,
        },
      });
      assertNotClosed();
      const identity = trustCheck(() => validateIdentity(result, match, grant));
      lastIdentity = identity;
      identityConsumed = false;
      return identity;
    } finally {
      busy = false;
      endDeadline();
    }
  }

  async function readText() {
    assertOpen();
    if (busy) fail("E_BUSY", "Probe is busy.");
    if (!lastIdentity || identityConsumed) {
      fail("E_PRECONDITION", "Probe requires a fresh readDocumentIdentity before readText.");
    }
    assertNotAborted();
    identityConsumed = true;
    busy = true;
    beginDeadline("call");
    try {
      const { match } = await fetchInventory();
      assertNotClosed();
      const maxChars = grant.maxChars === null ? limits.maxChars : grant.maxChars;
      const result = await requestResponse(TOOL_CALL_METHOD, {
        name: READ_TOOL,
        arguments: {
          mode: READ_MODE,
          maxChars,
          tabId: grant.tabId,
          browser: grant.browserId,
        },
      });
      assertNotClosed();
      return trustCheck(() => validateRead(result, match, grant, maxChars));
    } finally {
      busy = false;
      endDeadline();
    }
  }

  return Object.freeze({
    open,
    close,
    readDocumentIdentity,
    readText,
  });
}

function hash(value) {
  return createHash("sha256").update(String(value)).digest("hex").slice(0, 8);
}

function redactUrl(value) {
  const url = new URL(value);
  const query = url.search ? " query=redacted" : "";
  const fragment = url.hash ? " fragment=redacted" : "";
  return `${url.origin} pathHash=${hash(url.pathname)}${query}${fragment}`;
}

function usage() {
  return [
    "relay-probe: bounded read-only relay spike",
    "",
    "Usage:",
    "  node memory/bench/relay-probe.mjs --help",
    "  node memory/bench/relay-probe.mjs --live --url <ws-loopback> --browser <exact-id> --tab <id> --origin <http-origin> --i-own-this-tab",
    "",
    "The probe is read-only: Page.getFrameTree plus read_text mode=text.",
    "No token is accepted or printed. The bridge URL must be a loopback ws:// endpoint.",
    "Live mode is opt-in and requires --i-own-this-tab. Identifiers and text are hashed.",
  ].join("\n");
}

function cliError(message) {
  const error = new Error(message);
  error.cli = true;
  return error;
}

function validateBridgeUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw cliError("bridge url must be a loopback ws:// endpoint");
  }
  const loopback = url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]";
  if (url.protocol !== "ws:" || !loopback || !url.port) {
    throw cliError("bridge url must be a loopback ws:// endpoint");
  }
  if (url.pathname !== "/" || url.search || url.hash || url.username || url.password) {
    throw cliError("bridge url must be a loopback ws:// endpoint without path, query, fragment, or credentials");
  }
  return url.href;
}

function validatePageOrigin(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw cliError("--origin must be an http(s) origin");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw cliError("--origin must be an http(s) origin");
  }
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw cliError("--origin must not contain credentials, a path, query, or fragment");
  }
  return url.origin;
}

async function runLive(values) {
  const url = validateBridgeUrl(values.url);
  const origin = validatePageOrigin(values.origin);
  if (!/^[1-9][0-9]*$/.test(values.tab)) throw cliError("--tab must be a positive integer");
  const tabId = Number(values.tab);
  if (!Number.isSafeInteger(tabId)) throw cliError("--tab must be a positive integer");
  const browserId = String(values.browser);
  if (!browserId) throw cliError("--browser must be a non-empty exact browser id");
  const grant = { grantId: "cli", browserId, tabId, origin };
  let probe = null;
  let transport = null;
  try {
    transport = createNativeWebSocketTransport(url);
    probe = createRelayProbe({ transport, grant });
  } catch (error) {
    try {
      transport?.close();
    } catch {}
    if (error instanceof RelayProbeError && error.code === "E_CONFIG") {
      throw cliError("invalid live configuration");
    }
    throw error;
  }
  try {
    await probe.open();
    const identityA = await probe.readDocumentIdentity();
    const read = await probe.readText();
    const identityB = await probe.readDocumentIdentity();
    const stable = identityA.loaderId === identityB.loaderId && identityA.url === identityB.url;
    probe.close();
    console.log("probe: " + (stable ? "ok" : "unstable-document"));
    console.log(`wrapperKind: ${identityA.wrapperKind}`);
    console.log(`browserIdHash: ${hash(grant.browserId)}`);
    console.log(`tabIdHash: ${hash(grant.tabId)}`);
    console.log(`frameIdHash: ${hash(identityA.frameId)}`);
    console.log(`loaderIdHash: ${hash(identityA.loaderId)}`);
    console.log(`url: ${redactUrl(identityA.url)}`);
    console.log(`textHash: ${hash(read.text)}`);
    console.log(`length: ${read.length}`);
    console.log(`totalChars: ${read.totalChars}`);
    console.log(`truncated: ${read.truncated}`);
    console.log(`partial: ${read.partial}`);
    console.log(`scope: ${read.scope}`);
    console.log(`promptInjectionSanitizedCount: ${read.promptInjectionSanitizedCount}`);
    console.log(`identityStable: ${stable}`);
    console.log("closed: true");
    return stable ? 0 : 1;
  } finally {
    probe.close();
  }
}

async function runCli(argv) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(usage());
    return 0;
  }
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      strict: true,
      allowPositionals: false,
      options: {
        live: { type: "boolean" },
        url: { type: "string" },
        browser: { type: "string" },
        tab: { type: "string" },
        origin: { type: "string" },
        "i-own-this-tab": { type: "boolean" },
      },
    });
  } catch (error) {
    console.error(`relay-probe: ${error.message}`);
    return 2;
  }
  const values = parsed.values;
  if (!values.live) {
    console.error("relay-probe: live mode is opt-in; pass --live with an explicit grant");
    return 2;
  }
  const missing = [];
  if (!values.url) missing.push("--url");
  if (!values.browser) missing.push("--browser");
  if (!values.tab) missing.push("--tab");
  if (!values.origin) missing.push("--origin");
  if (!values["i-own-this-tab"]) missing.push("--i-own-this-tab");
  if (missing.length) {
    console.error(`relay-probe: missing required flags: ${missing.join(", ")}`);
    return 2;
  }
  try {
    return await runLive(values);
  } catch (error) {
    if (error?.cli) {
      console.error(`relay-probe: ${error.message}`);
      return 2;
    }
    const code = error instanceof RelayProbeError ? error.code : "E_INTERNAL";
    console.error(`probe: error ${code}`);
    return 1;
  }
}

function isDirectInvocation() {
  if (!process.argv[1]) return false;
  const self = fileURLToPath(import.meta.url);
  const candidate = resolve(process.argv[1]);
  if (process.platform === "win32") return candidate.toLowerCase() === self.toLowerCase();
  return candidate === self;
}

if (isDirectInvocation()) {
  runCli(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    () => {
      process.exitCode = 1;
    },
  );
}
