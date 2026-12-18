// test/harness.mjs — zero-dependency test doubles for the extension.

import { NetworkEventBuffer, harToRules } from "../lib/network-events.js";
//
// The extension talks to three external surfaces:
//   1. chrome.* APIs          -> createChromeMock()
//   2. the WebSocket bridge   -> FakeWebSocket
//   3. chrome.debugger/CDP    -> FakeCdp (or the real CdpManager on the mock)
//
// Everything here is deliberately hand-written so `node --test` works with no
// npm install, matching the "load unpacked, no build step" constraint of MV3.

/** A scriptable WebSocket that never touches the network. */
export class FakeWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static instances = [];

  constructor(url) {
    this.url = url;
    this.readyState = FakeWebSocket.CONNECTING;
    this.sent = [];
    this.closedByUs = false;
    this.onopen = null;
    this.onmessage = null;
    this.onerror = null;
    this.onclose = null;
    FakeWebSocket.instances.push(this);
  }

  /** Simulate the bridge accepting the connection. */
  open() {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.({});
  }

  /** Simulate an inbound frame (string, as the bridge sends JSON). */
  receive(obj) {
    this.onmessage?.({ data: typeof obj === "string" ? obj : JSON.stringify(obj) });
  }

  /** Simulate the socket dying. */
  fail(code = 1006) {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.({ code });
  }

  send(data) {
    if (this.readyState !== FakeWebSocket.OPEN) throw new Error("socket not open");
    this.sent.push(JSON.parse(data));
  }

  close() {
    this.closedByUs = true;
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.({ code: 1000 });
  }

  /** Last JSON message of a given method. */
  last(method) {
    for (let i = this.sent.length - 1; i >= 0; i--) {
      if (this.sent[i].method === method) return this.sent[i];
    }
    return null;
  }

  static reset() {
    FakeWebSocket.instances = [];
  }

  static get lastInstance() {
    return FakeWebSocket.instances[FakeWebSocket.instances.length - 1] ?? null;
  }
}

/**
 * Minimal chrome.* surface used by the extension.
 * Records every API call in `calls` so tests can assert on intent, not effects.
 */
export function createChromeMock({
  tabs = [{ id: 1, title: "Test page", url: "https://example.test/", active: true, windowId: 10 }],
  windows = undefined,
  storage = {},
  sessionStorage = {},
  sessionQuotaBytes = 10 * 1024 * 1024,
  manifest = { version: "2.0.0" },
  cdp = null,
  tabMoveError = null,
} = {}) {
  const calls = [];
  const listeners = {
    tabRemoved: [],
    tabMoved: [],
    tabDetached: [],
    tabAttached: [],
    windowRemoved: [],
    debuggerDetach: [],
    debuggerEvent: [],
    alarm: [],
    message: [],
    installed: [],
    startup: [],
  };

  const attached = new Set();
  const session = { ...sessionStorage };
  const initialWindows = (windows ?? [{ id: 10, focused: true }]).map((w) => ({ ...w }));
  if (windows === undefined) {
    for (const t of tabs) {
      if (Number.isFinite(Number(t.windowId)) && !initialWindows.some((w) => w.id === Number(t.windowId))) {
        initialWindows.push({ id: Number(t.windowId), focused: true });
      }
    }
  }
  const state = {
    tabs: tabs.map((t) => ({ ...t })),
    windows: initialWindows,
    storage: { ...storage },
    session,
    attached,
    tabMoveError,
  };

  const sessionSize = (obj) =>
    Object.entries(obj).reduce((n, [k, v]) => n + k.length + JSON.stringify(v).length, 0);

  const record = (name, args) => {
    calls.push({ name, args });
  };

  const chrome = {
    runtime: {
      getManifest: () => manifest,
      reload: () => record("runtime.reload", []),
      onInstalled: { addListener: (fn) => listeners.installed.push(fn) },
      onStartup: { addListener: (fn) => listeners.startup.push(fn) },
      onMessage: { addListener: (fn) => listeners.message.push(fn) },
      lastError: undefined,
    },
    storage: {
      local: {
        get: async (key) => {
          if (key == null) return { ...state.storage };
          const keys = Array.isArray(key) ? key : [key];
          const out = {};
          for (const k of keys) if (k in state.storage) out[k] = state.storage[k];
          return out;
        },
        set: async (obj) => {
          record("storage.set", [obj]);
          Object.assign(state.storage, obj);
        },
        remove: async (key) => {
          record("storage.remove", [key]);
          delete state.storage[key];
        },
      },
      session: {
        get: async (key) => {
          if (key == null) return { ...state.session };
          const keys = Array.isArray(key) ? key : [key];
          const out = {};
          for (const k of keys) if (k in state.session) out[k] = state.session[k];
          return out;
        },
        set: async (obj) => {
          record("storage.session.set", [obj]);
          const next = { ...state.session, ...obj };
          if (sessionSize(next) > sessionQuotaBytes) throw new Error("QUOTA_BYTES quota exceeded");
          Object.assign(state.session, obj);
        },
        remove: async (key) => {
          record("storage.session.remove", [key]);
          for (const k of Array.isArray(key) ? key : [key]) delete state.session[k];
        },
        clear: async () => {
          record("storage.session.clear", []);
          for (const k of Object.keys(state.session)) delete state.session[k];
        },
      },
    },
    tabs: {
      query: async (q = {}) => {
        record("tabs.query", [q]);
        let out = state.tabs;
        if (q.active) out = out.filter((t) => t.active);
        if (q.currentWindow) out = out.filter((t) => t.windowId === 10);
        if (q.windowId !== undefined) out = out.filter((t) => t.windowId === q.windowId);
        return out.map((t) => ({ ...t }));
      },
      get: async (id) => {
        record("tabs.get", [id]);
        const t = state.tabs.find((x) => x.id === Number(id));
        if (!t) throw new Error(`No tab with given id ${id}.`);
        return { ...t };
      },
      create: async ({ url, active = true }) => {
        record("tabs.create", [{ url, active }]);
        const t = { id: 100 + state.tabs.length, title: url, url, active, windowId: 10 };
        state.tabs.push(t);
        return { ...t };
      },
      update: async (id, props) => {
        record("tabs.update", [id, props]);
        const t = state.tabs.find((x) => x.id === Number(id));
        if (!t) throw new Error(`No tab with given id ${id}.`);
        Object.assign(t, props);
        return { ...t };
      },
      remove: async (id) => {
        record("tabs.remove", [id]);
        const idx = state.tabs.findIndex((t) => t.id === Number(id));
        if (idx === -1) throw new Error(`No tab with given id ${id}.`);
        state.tabs.splice(idx, 1);
      },
      move: async (id, props = {}) => {
        record("tabs.move", [id, props]);
        if (state.tabMoveError) {
          const msg = typeof state.tabMoveError === "string"
            ? state.tabMoveError
            : "Tabs cannot be edited right now (user may be dragging a tab)";
          throw state.tabMoveError instanceof Error ? state.tabMoveError : new Error(msg);
        }
        const idx = state.tabs.findIndex((x) => x.id === Number(id));
        if (idx === -1) throw new Error(`No tab with given id ${id}.`);
        const [t] = state.tabs.splice(idx, 1);
        const oldWindowId = t.windowId;
        const targetWindowId = props?.windowId !== undefined ? Number(props.windowId) : oldWindowId;
        t.windowId = targetWindowId;
        const winTabs = state.tabs.filter((x) => x.windowId === targetWindowId);
        const rawIndex = Number(props?.index);
        if (!Number.isFinite(rawIndex) || rawIndex === -1 || rawIndex >= winTabs.length) {
          const last = winTabs[winTabs.length - 1];
          const insertAt = last ? state.tabs.indexOf(last) + 1 : state.tabs.length;
          state.tabs.splice(insertAt, 0, t);
        } else {
          const pos = Math.max(0, Math.trunc(rawIndex));
          const insertAt = state.tabs.indexOf(winTabs[pos]);
          state.tabs.splice(insertAt, 0, t);
        }
        const reindexWindow = (windowId) => {
          let i = 0;
          for (const tab of state.tabs) {
            if (tab.windowId === windowId) tab.index = i++;
          }
        };
        reindexWindow(targetWindowId);
        if (oldWindowId !== targetWindowId) {
          reindexWindow(oldWindowId);
          if (!state.tabs.some((x) => x.windowId === oldWindowId)) {
            state.windows = state.windows.filter((w) => w.id !== oldWindowId);
            listeners.windowRemoved.forEach((fn) => fn(oldWindowId));
          }
        }
        return { ...t };
      },
      onRemoved: { addListener: (fn) => listeners.tabRemoved.push(fn) },
      onMoved: { addListener: (fn) => listeners.tabMoved.push(fn) },
      onDetached: { addListener: (fn) => listeners.tabDetached.push(fn) },
      onAttached: { addListener: (fn) => listeners.tabAttached.push(fn) },
    },
    windows: {
      get: async (id) => {
        record("windows.get", [id]);
        const w = state.windows.find((x) => x.id === Number(id));
        if (!w) throw new Error(`No window with id: ${id}.`);
        return { ...w };
      },
      getLastFocused: async () => {
        record("windows.getLastFocused", []);
        return { ...state.windows[0] };
      },
      update: async (id, props) => {
        record("windows.update", [id, props]);
        const w = state.windows.find((x) => x.id === Number(id));
        if (!w) throw new Error(`No window with id: ${id}.`);
        Object.assign(w, props);
        return { ...w };
      },
      onRemoved: { addListener: (fn) => listeners.windowRemoved.push(fn) },
    },
    debugger: {
      attach: async (target, version) => {
        record("debugger.attach", [target, version]);
        if (attached.has(target.tabId)) throw new Error("Another debugger is already attached to the tab.");
        attached.add(target.tabId);
      },
      detach: async (target) => {
        record("debugger.detach", [target]);
        if (!attached.has(target.tabId)) throw new Error(`Debugger is not attached to the tab with id: ${target.tabId}.`);
        attached.delete(target.tabId);
      },
      sendCommand: async (target, method, params) => {
        record("debugger.sendCommand", [target, method, params]);
        if (!attached.has(target.tabId)) throw new Error("Debugger is not attached to the tab.");
        if (!cdp) return {};
        return cdp(target.tabId, method, params);
      },
      onDetach: { addListener: (fn) => listeners.debuggerDetach.push(fn) },
      onEvent: { addListener: (fn) => listeners.debuggerEvent.push(fn) },
    },
    action: {
      setBadgeText: async (o) => record("action.setBadgeText", [o]),
      setBadgeBackgroundColor: async (o) => record("action.setBadgeBackgroundColor", [o]),
      setTitle: async (o) => record("action.setTitle", [o]),
    },
    alarms: {
      create: (name, info) => record("alarms.create", [name, info]),
      onAlarm: { addListener: (fn) => listeners.alarm.push(fn) },
    },
    notifications: { create: async () => {} },
    scripting: { executeScript: async () => [{ result: null }] },
    contentSettings: {
      automaticDownloads: {
        set: async (o) => {
          record("contentSettings.automaticDownloads.set", [o]);
          state.autoDownloads = o?.setting ?? null;
        },
        get: async () => ({ setting: state.autoDownloads ?? "ask" }),
      },
    },
  };

  globalThis.chrome = chrome;
  Object.defineProperty(globalThis, "navigator", {
    value: {
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36",
      userAgentData: { brands: [{ brand: "Google Chrome", version: "155" }], platform: "Windows" },
    },
    configurable: true,
    writable: true,
  });

  return {
    chrome,
    state,
    calls,
    listeners,
    /** Fire chrome.debugger.onDetach for a tab. */
    emitDetach(tabId, reason = "target_closed") {
      listeners.debuggerDetach.forEach((fn) => fn({ tabId }, reason));
    },
    /** Fire chrome.tabs.onRemoved. */
    emitTabRemoved(tabId, info = {}) {
      listeners.tabRemoved.forEach((fn) => fn(tabId, info));
    },
    emitTabMoved(tabId, info = {}) {
      listeners.tabMoved.forEach((fn) => fn(tabId, info));
    },
    emitTabDetached(tabId, info = {}) {
      listeners.tabDetached.forEach((fn) => fn(tabId, info));
    },
    emitTabAttached(tabId, info = {}) {
      listeners.tabAttached.forEach((fn) => fn(tabId, info));
    },
    emitWindowRemoved(windowId) {
      listeners.windowRemoved.forEach((fn) => fn(windowId));
    },
    setTabMoveError(err = "Tabs cannot be edited right now (user may be dragging a tab)") {
      state.tabMoveError = err;
    },
    /** Fire chrome.debugger.onEvent. */
    emitDebuggerEvent(tabId, method, params, sessionId = null) {
      listeners.debuggerEvent.forEach((fn) => fn(sessionId ? { tabId, sessionId } : { tabId }, method, params));
    },
    /** Fire a runtime.onMessage. Returns the first truthy response. */
    async sendRuntimeMessage(msg, sender = {}) {
      const responses = [];
      for (const fn of listeners.message) {
        const res = await new Promise((resolve) => {
          let settled = false;
          const finish = (v) => {
            if (settled) return;
            settled = true;
            resolve(v);
          };
          const ret = fn(msg, sender, finish);
          // true = se tra loi bat dong bo qua sendResponse
          if (ret !== true) finish(undefined);
        });
        if (res !== undefined) responses.push(res);
      }
      return responses[0];
    },
    /** All recorded calls for one API name. */
    callsOf(name) {
      return calls.filter((c) => c.name === name);
    },
  };
}

/**
 * Fake CDP endpoint used by tools.js tests.
 * `handler(tabId, method, params)` may return a value or throw.
 * Unknown methods return {} so unrelated housekeeping calls never explode.
 */
export class FakeCdp {
  constructor(handler = () => ({})) {
    this.handler = handler;
    this.calls = [];
    this.sessions = new Map();
    this.console = new Map();
    this.requests = new Map();
    this.blockedUrls = new Map();
    this.downloads = new Map();
    this.trace = new Map();
    this.frames = new Map();
    /** T54: WS/SSE buffer + HAR replay, giong CdpManager de test tool-level. */
    this.networkBuffers = new Map();
    this.replays = new Map();
    this.mockRules = new Map();
    /** Tin hieu ma snapshot cache dung de xac thuc (real CdpManager cung cap). */
    this.epoch = 0;
    this.attachSeq = 0;
    this.domSeqValue = 0;
  }

  init() {}

  /** NX01b: identity state a realistic manager exposes (Frame.id keyed). */
  docDocs = new Map();

  mainFrameId() {
    return "ROOT";
  }

  frameIdFor(tabId, alias) {
    const f = this.listFrames(tabId).find((x) => x.alias === alias);
    return f?.frameId ?? null;
  }

  /**
   * Identity is OPT-IN for this legacy fixture: it reports null until a test
   * seeds docDocs, and a null answer means "no identity capability". Production
   * proof cases use the real CdpManager instead of this stub.
   */
  docIdentity(tabId, frameId = null) {
    if (this.docDocs.size === 0) return null;
    const fid = frameId ?? this.mainFrameId(tabId);
    const rec = this.docDocs.get(`${Number(tabId)}:${fid}`);
    if (!rec) return null;
    const loaderId = rec.loaderId ?? null;
    return {
      known: Boolean(loaderId),
      tabId: Number(tabId),
      frameId: fid,
      loaderId,
      parentId: rec?.parentId ?? null,
      url: rec?.url ?? "",
      epoch: this.pageEpoch(tabId),
      attachEpoch: this.attachEpoch(tabId),
      domSeq: this.domSeq(tabId),
      softSeq: this.softSeq ?? 0,
    };
  }

  pageEpoch() {
    return this.epoch;
  }

  attachEpoch() {
    return this.attachSeq;
  }

  domSeq() {
    return this.domSeqValue;
  }

  async ensureAttached() {}

  listFrames(tabId) {
    return [...(this.frames.get(Number(tabId)) ?? [])];
  }

  frameSession(tabId, alias) {
    return this.listFrames(tabId).find((f) => f.alias === alias) ?? null;
  }

  async settleFrames() {}

  inflightCount() {
    return 0;
  }

  getDownloads(tabId, limit = 20) {
    return (this.downloads.get(Number(tabId)) ?? []).slice(-limit);
  }

  clearDownloads(tabId) {
    this.downloads.delete(Number(tabId));
  }

  traceState(b) {
    return {
      events: b ? b.events.length : 0,
      bytes: b ? b.bytes : 0,
      done: b ? b.done : false,
      stream: b ? b.stream : null,
      truncated: b ? b.truncated : false,
      dropped: b ? b.dropped : 0,
    };
  }

  traceBuffer(tabId) {
    const id = Number(tabId);
    let b = this.trace.get(id);
    if (!b) {
      b = { events: [], bytes: 0, done: false, stream: null, truncated: false, dropped: 0 };
      this.trace.set(id, b);
    }
    return b;
  }

  pushTrace(tabId, events) {
    const b = this.traceBuffer(tabId);
    for (const e of events) {
      b.events.push(e);
      b.bytes += 40;
    }
    return this.traceState(b);
  }

  completeTrace(tabId, stream = null) {
    const b = this.traceBuffer(tabId);
    b.done = true;
    b.stream = stream ?? null;
    return this.traceState(b);
  }

  takeTrace(tabId) {
    const id = Number(tabId);
    const b = this.trace.get(id);
    const s = this.traceState(b);
    if (b) this.trace.delete(id);
    return { ...s, events: b ? b.events : [] };
  }

  traceStats(tabId) {
    return this.traceState(this.trace.get(Number(tabId)));
  }

  async send(tabId, method, params = {}) {
    this.calls.push({ tabId, method, params });
    const out = await this.handler(tabId, method, params);
    return out === undefined ? {} : out;
  }

  /** Convenience: all calls to one method. */
  callsOf(method) {
    return this.calls.filter((c) => c.method === method);
  }

  getConsole(tabId, limit = 50) {
    return (this.console.get(tabId) ?? []).slice(-limit);
  }

  pushConsole(tabId, level, text) {
    if (!this.console.has(Number(tabId))) this.console.set(Number(tabId), []);
    this.console.get(Number(tabId)).push({ level, text: String(text), ts: Date.now() });
  }

  clearConsole(tabId) {
    this.console.delete(Number(tabId));
  }

  pushRequest(tabId, req) {
    if (!this.requests.has(Number(tabId))) this.requests.set(Number(tabId), []);
    this.requests.get(Number(tabId)).push({ ...req, ts: Date.now() });
  }

  clearRequests(tabId) {
    this.requests.delete(Number(tabId));
  }

  getDialog() {
    return null;
  }

  assertNoDialog() {}

  getRequests(tabId, limit = 200) {
    return (this.requests.get(tabId) ?? []).slice(-limit);
  }

  getBlockedUrls(tabId) {
    return this.blockedUrls.get(tabId) ?? [];
  }

  setBlockedUrls(tabId, urls) {
    this.blockedUrls.set(tabId, urls);
  }

  async detach(tabId) {
    this.sessions.delete(tabId);
  }

  async detachAll() {
    this.sessions.clear();
  }

  // ------------------------------------------------------ T54: WS/SSE + replay
  networkEventBuffer(tabId) {
    const id = Number(tabId);
    let buf = this.networkBuffers.get(id);
    if (!buf) {
      buf = new NetworkEventBuffer();
      this.networkBuffers.set(id, buf);
    }
    return buf;
  }

  getNetworkEvents(tabId, opts = {}) {
    return this.networkEventBuffer(tabId).getEvents(opts);
  }

  clearNetworkEvents(tabId) {
    const buf = this.networkBuffers.get(Number(tabId));
    if (buf) buf.clear();
    return true;
  }

  pushWsFrame(tabId, frame) {
    return this.networkEventBuffer(tabId).pushFrame(frame);
  }

  pushSse(tabId, event) {
    return this.networkEventBuffer(tabId).pushSse(event);
  }

  async startHarReplay(tabId, har, opts = {}) {
    const id = Number(tabId);
    const converted = harToRules(har, opts);
    this.mockRules.set(id, converted.rules);
    const info = {
      active: true,
      strict: true,
      startedAt: new Date().toISOString(),
      total: converted.total,
      rules: converted.rules.length,
      skipped: converted.skipped,
      warnings: converted.warnings,
      bodyBytes: converted.bodyBytes,
      bodyOmitted: converted.bodyOmitted,
      stats: { intercepted: 0, fulfilled: 0, continued: 0, blocked: 0, paused: 0 },
    };
    this.replays.set(id, info);
    return info;
  }

  listMockRules(tabId) {
    return [...(this.mockRules.get(Number(tabId)) ?? [])];
  }

  mockStatsOf(tabId) {
    return (this.replays.get(Number(tabId))?.stats ?? {
      intercepted: 0,
      fulfilled: 0,
      continued: 0,
      blocked: 0,
      paused: 0,
    });
  }

  async stopHarReplay(tabId) {
    const id = Number(tabId);
    const had = this.replays.delete(id);
    this.mockRules.delete(id);
    return { stopped: Boolean(had), stats: null };
  }

  replayStatus(tabId) {
    const info = this.replays.get(Number(tabId));
    return info ? { ...info, active: true } : { active: false };
  }
}

/**
 * Build an Accessibility.getFullAXTree payload from a compact spec.
 * Each entry: { role, name, value, props, backendNodeId, parent, ignored }
 */
export function axTree(spec) {
  const nodes = [];
  spec.forEach((s, i) => {
    const nodeId = String(i + 1);
    nodes.push({
      nodeId,
      ignored: Boolean(s.ignored),
      role: s.role ? { type: "role", value: s.role } : undefined,
      name: s.name !== undefined ? { type: "computedString", value: s.name } : undefined,
      value: s.value !== undefined ? { type: "string", value: s.value } : undefined,
      properties: Object.entries(s.props ?? {}).map(([name, value]) => ({
        name,
        value: { type: typeof value === "boolean" ? "boolean" : "string", value },
      })),
      backendDOMNodeId: s.backendNodeId ?? 1000 + i,
      parentId: s.parent !== undefined ? String(s.parent + 1) : undefined,
      childIds: [],
    });
  });
  for (let i = 0; i < spec.length; i++) {
    const p = spec[i].parent;
    if (p !== undefined && nodes[p]) nodes[p].childIds.push(nodes[i].nodeId);
  }
  return { nodes };
}

/** Run a function with fake timers disabled but a hard wall-clock guard. */
export async function withTimeout(promise, ms = 2000, label = "test") {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} did not settle in ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Sleep helper for backoff tests. */
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
