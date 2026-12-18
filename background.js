// background.js — service worker cua extension "OpenCode Browser Control"
//
// Vai tro:
//   1. Ket noi WebSocket toi bridge MCP server (mac dinh 127.0.0.1:18760)
//   2. Nhan tool.call {name, arguments, clientId} va thuc thi qua chrome.debugger
//   3. Tra trang thai cho popup + badge
//
// clientId do bridge gan cho TUNG IDE. No quyet dinh kho snapshot nao duoc dung,
// nen hai IDE cung mo mot tab khong con click nham ref cua nhau.

import { RpcServer } from "./lib/rpc.js";
import { BridgeClient } from "./lib/ws-client.js";
import { CdpManager } from "./lib/cdp.js";
import { registerTools, TOOLS } from "./lib/tools.js";
import { registerDispatcher } from "./lib/dispatch.js";
import { EffectFence } from "./lib/effect-fence.js";
import { createAiMutationAuthorizer, createAiPageReadAuthorizer } from "./lib/ai/authorization.mjs";
import { createAiConsoleCommandGate } from "./lib/ai/console-command-gate.mjs";
import { createFileUrlAccessGuard } from "./lib/file-scheme-access.mjs";
import { browserIdentity } from "./lib/browser-id.js";
import { getConfig, setConfig, DEFAULTS, onChange } from "./lib/config.js";
import { APPROVAL_KEY, DEFAULT_NEVER_REMEMBER, firstMatch, getPolicy, setPolicy, normalizePolicy, checkPolicy, clearApprovals, urlOrigin, originAllowed } from "./lib/policy.js";
import { buildWorkflowScenario } from "./lib/workflow.js";
import { PROTOCOL_VERSION, TOOL_NAMES } from "./lib/protocol.js";
import { buildCapabilities } from "./lib/capabilities.js";
import { toWireError } from "./lib/errors.js";
import { waitForLoad } from "./lib/wait.js";
import { captureSnapshot } from "./lib/ax.js";
import { setAutoAllowDownloads } from "./lib/downloads.js";
import { trace } from "./lib/trace.js";
import { LastErrorStore } from "./lib/last-error.js";
import {
  getAiConfig,
  setAiConfig,
  linkAiAccountOAuth,
  runAiChatTurn,
  runWordEditSkill,
  runPptCreateSkill,
  runWebReadSkill,
  runPromptChainLoop,
  runSidePanelDockSkill,
  runModelSwitchSkill,
  runFileUploadSkill,
  getChatHistory,
  clearChatHistory,
  stopAiChat
} from "./lib/ai-studio.mjs";

const rpc = new RpcServer();
const cdp = new CdpManager();
const effectFence = new EffectFence();
const lastError = new LastErrorStore();
let config = { ...DEFAULTS };
let bootReady = false;
let identity = { instanceId: "unknown", label: "Browser" };

cdp.init();
const aiConsoleCommandGate = createAiConsoleCommandGate();
const aiConsoleContextPromises = new Map();
try {
  chrome.tabs?.onRemoved?.addListener((tabId) => {
    aiConsoleCommandGate.clear(tabId);
    aiConsoleContextPromises.delete(Number(tabId));
  });
} catch {}

async function aiConsoleContext(tabId) {
  const current = aiConsoleCommandGate.contextFor(tabId);
  if (current !== null) return current;
  const pending = aiConsoleContextPromises.get(tabId);
  if (pending) return pending;
  const create = (async () => {
    await cdp.send(tabId, "Runtime.enable", {});
    const tree = await cdp.send(tabId, "Page.getFrameTree", {});
    const frameId = tree?.frameTree?.frame?.id;
    if (!frameId) throw new Error("AI panel frame is unavailable.");
    const result = await cdp.send(tabId, "Page.createIsolatedWorld", {
      frameId,
      worldName: "__oc_extension_ai_panel",
      grantUniveralAccess: false
    });
    const executionContextId = Number(result?.executionContextId);
    if (!Number.isSafeInteger(executionContextId) || executionContextId < 0 || !aiConsoleCommandGate.register(tabId, executionContextId)) {
      throw new Error("AI panel isolated context could not be established.");
    }
    return executionContextId;
  })();
  aiConsoleContextPromises.set(tabId, create);
  try { return await create; }
  finally { if (aiConsoleContextPromises.get(tabId) === create) aiConsoleContextPromises.delete(tabId); }
}

function createAiCdpTransport(tabId){
  if(tabId==null)return null;
  const sendCdp=async(tid,method,params)=>{
    await cdp.ensureAttached(tid).catch(()=>{});
    const commandParams = method === "Runtime.evaluate"
      ? { ...params, contextId: params?.contextId ?? await aiConsoleContext(tid) }
      : params;
    return cdp.send(tid,method,commandParams);
  };
  sendCdp.toTarget=(tid,targetId,method,params)=>cdp.sendToTarget(tid,targetId,method,params);
  return sendCdp;
}
cdp.aiTransport = createAiCdpTransport;

// Listen for interactive Right-Pinned Chat AI Side-Panel commands (`__OC_CHAT_CMD__:`)
try {
  chrome.debugger?.onEvent?.addListener((source, method, params) => {
    const accepted = aiConsoleCommandGate.read(source, method, params);
    if (!accepted) return;
    const { tabId, command: cmd } = accepted;
    try {
      const sendCdp = createAiCdpTransport(tabId);
      if (cmd && cmd.type === "chat" && cmd.prompt) {
        void runAiChatTurn({ prompt: cmd.prompt, fileUploadSelector: cmd.fileUploadSelector || cmd.selector || "", tabId, sendCdp, effectFence, effectClientId: "extension_chat", authorizeMutation: authorizeAiMutation, authorizeRead: authorizeAiPageRead }).catch(() => {});
      } else if (cmd && cmd.type === "switch_model") {
        void runModelSwitchSkill({ provider: cmd.provider, model: cmd.model }).catch(() => {});
      } else if (cmd && cmd.type === "upload_file" && cmd.fileName) {
        void (async () => {
          await authorizeAiMutation({
            tabId,
            clientId: "extension_chat",
            tool: "chat_file_upload",
            args: { fileName: cmd.fileName, mimeType: cmd.mimeType, size: cmd.size }
          });
          return effectFence.runMutation(tabId, () => runFileUploadSkill({
            tabId,
            sendCdp,
            fileName: cmd.fileName,
            mimeType: cmd.mimeType,
            base64Content: cmd.base64Content,
            textExcerpt: cmd.textExcerpt,
            size: cmd.size,
            injectToPage: false
          }), { tabId, clientId: "extension_chat", tool: "chat_file_upload", generation: null });
        })().catch(() => {});
      } else if (cmd && cmd.type === "focus_tab" && cmd.tabId) {
        // focus-optin: sidepanel focus_tab gated by config.preventFocusSteal
        if (config.preventFocusSteal !== true || cmd.focusWindow === true) {
          void chrome.tabs.update(Number(cmd.tabId), { active: true }).catch(() => {});
        }
      }
    } catch {
      /* ignore malformed console command */
    }
  });
} catch {
  /* ignore if debugger API unavailable */
}
const { store, visual, leases } = registerTools(rpc, cdp, { getConfig: () => config, effectFence });
Object.defineProperty(TOOLS, Symbol.for("oc.fileUrlAccess"), {
  value: createFileUrlAccessGuard(chrome?.extension),
  configurable: true
});
const authorizeAiMutation = createAiMutationAuthorizer({
  leases,
  getPolicy,
  hasFileAccess: async () => {
    const guard = TOOLS[Symbol.for("oc.fileUrlAccess")];
    if (typeof guard !== "function") return null;
    try { return await guard("file:///"); } catch { return false; }
  }
});
const authorizeAiPageRead = createAiPageReadAuthorizer({
  leases,
  getPolicy,
  hasFileAccess: async () => {
    const guard = TOOLS[Symbol.for("oc.fileUrlAccess")];
    if (typeof guard !== "function") return null;
    try { return await guard("file:///"); } catch { return null; }
  }
});

// ---------------------------------------------------------------- dispatch
registerDispatcher(rpc, {
  getIdentity: () => identity,
  getSnapshotGeneration: (clientId, tabId) => store.get(clientId, tabId)?.generation ?? null,
  getHistoryTargetUrl: async (tabId, entryId) => {
    await cdp.ensureAttached(tabId);
    const history = await cdp.send(tabId, "Page.getNavigationHistory", {});
    return history?.entries?.find((entry) => Number(entry.id) === Number(entryId))?.url ?? null;
  },
  effectFence,
});

// Gan ten tool vao loi truoc khi rpc.handle() goi onError: ToolError tu
// dispatch khong biet ten tool, nhung popup can "tool nao vua loi".
const dispatchToolCall = rpc.handlers.get("tool.call");
if (dispatchToolCall) {
  rpc.handlers.set("tool.call", async (params) => {
    try {
      const out = await dispatchToolCall(params);
      if (params?.name === "release" || (params?.name === "trace" && params?.arguments?.action === "clear")) {
        lastError.clear();
      }
      return out;
    } catch (e) {
      if (e && typeof e === "object") {
        if (!e.tool) e.tool = params?.name ?? null;
        if (!e.details) {
          e.details = {
            tool: params?.name ?? null,
            tabId: params?.arguments?.tabId ?? params?.tabId ?? null,
            selector: params?.arguments?.selector || params?.arguments?.ref || null,
          };
        }
      }
      throw e;
    }
  });
}

rpc.setTransport((msg) => {
  client.send(msg);
});
// RPC error co data.code/hint de agent tu sua (thay cho message tran).
rpc.onError = (err) => {
  lastError.set(err, {
    source: "rpc",
    tool: err?.tool ?? null,
    code: err?.code,
    why: err?.why,
    hint: err?.hint,
    details: err?.details,
  });
  return toWireError(err);
};

const client = new BridgeClient({
  url: config.bridgeUrl,
  token: config.token,
  heartbeatMs: config.heartbeatMs,
});
const connectIfBooted = () => {
  if (!bootReady) return false;
  client.connect();
  return true;
};

client.onMessage = (raw) => {
  rpc.handle(raw).catch((e) => console.error("[bg] rpc error:", e?.message));
};

rpc.onNotification = async (method, params) => {
  if (method === "log") console.log("[bridge]", params?.message);
  if (method === "client.gone" && params?.clientId) {
    // IDE da ngat ket noi -> bo snapshot cua no, khong giu ref mo coi.
    store.invalidateClient(params.clientId);
    clearApprovals(params.clientId).catch(() => {});
    console.log("[bg] client gone:", params.clientId);
  }
};

// ------------------------------------------------------------- set label
const origSetLabel = TOOLS.get("set_browser_label");
if (origSetLabel) {
  TOOLS.set("set_browser_label", async (args) => {
    const res = await origSetLabel(args);
    try {
      identity = await browserIdentity();
      client.identityCache = identity;
      client.sendHello();
    } catch (e) {
      console.error("[bg] khong gui lai hello:", e?.message);
    }
    return res;
  });
}

// ------------------------------------------------------------------ badge
function setBadge(text, color) {
  chrome.action.setBadgeText({ text }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ color }).catch(() => {});
  chrome.action.setTitle({ title: `OpenCode Browser Control — ${text || "off"}` }).catch(() => {});
}

let lastStatus = "disconnected";
const lastDisconnectMeta = { attempt: 0, delayMs: 0, livedMs: 0, everConnected: false };
client.onStatus = (status, detail) => {
  lastStatus = status;
  const bridgeUrl = client.opts?.url || config.bridgeUrl;
  const meta = detail && typeof detail === "object" ? detail : {};
  if (status === "reconnecting") {
    lastDisconnectMeta.attempt = Number(meta.attempt ?? client.attempts ?? 0);
    lastDisconnectMeta.delayMs = Number(meta.delayMs ?? 0);
  }
  // Loi socket duoc giu lai cho popup; ket noi lai thanh cong thi xoa.
  if (status === "connected") {
    lastDisconnectMeta.everConnected = true;
    lastDisconnectMeta.attempt = 0;
    lastError.clear();
  } else if (status === "rejected" || status === "auth_failed") {
    lastError.set(client.lastRejection?.message ?? "Bridge tu choi ket noi (kiem tra pairing token).", {
      source: "socket",
      code: "E_AUTH",
      why: `MCP Bridge tại ${bridgeUrl} từ chối xác thực (token bảo mật OPENCODE_BRIDGE_TOKEN không khớp hoặc sai cấu hình).`,
      hint: "Kiểm tra token trong phần Cài đặt tiện ích khớp với biến môi trường OPENCODE_BRIDGE_TOKEN của MCP server.",
      details: { bridgeUrl, status },
    });
  } else if (status === "stale") {
    lastError.set("Bridge khong tra loi heartbeat; dang ket noi lai.", {
      source: "socket",
      code: "E_BRIDGE_STALE",
      why: `Kết nối WebSocket tới ${bridgeUrl} vẫn mở nhưng không nhận được phản hồi ping/heartbeat (tiến trình bridge bị treo hoặc nghẽn I/O).`,
      hint: "Bấm 'Kết nối lại' hoặc khởi động lại tiến trình MCP server.",
      details: { bridgeUrl, status: "stale" },
    });
  } else if (status === "disconnected" && !client.closed) {
    const livedMs = Number(meta.livedMs ?? lastDisconnectMeta.livedMs ?? 0);
    const attempt = Number(meta.attempt ?? lastDisconnectMeta.attempt ?? 0);
    const delayMs = Number(meta.delayMs ?? lastDisconnectMeta.delayMs ?? 0);
    lastDisconnectMeta.livedMs = livedMs;
    const hadSession = lastDisconnectMeta.everConnected || livedMs > 0;
    let why = meta.reason === "handshake_timeout"
      ? `Bridge tại ${bridgeUrl} không hoàn tất bắt tay WebSocket trong thời hạn; đang thử kết nối lại.`
      : meta.stage === "handshake"
      ? `Không hoàn tất bắt tay WebSocket tới ${bridgeUrl}. Bridge có thể chưa chạy, vừa dừng hoặc từ chối kết nối; API WebSocket không cung cấp nguyên nhân mạng cụ thể.`
      : !hadSession
      ? `Chưa kết nối được MCP Bridge tại ${bridgeUrl}. Kiểm tra tiến trình bridge và cổng lắng nghe.`
      : `Kết nối WebSocket tới ${bridgeUrl} bị đóng đột ngột sau ${Math.round(livedMs / 1000)}s hoạt động (tiến trình MCP bridge vừa dừng, khởi động lại hoặc cổng 18760 bị đóng).`;
    if (attempt || delayMs) {
      why += ` Đang tự động thử kết nối lại (lần #${attempt}, chờ ${delayMs}ms).`;
    }
    const hint =
      "1. Mở IDE (OpenCode / Cursor / Claude) đã cấu hình MCP hoặc chạy 'node mcp/src/index.js' để mở cổng 18760. 2. Bấm nút 'Kết nối lại' bên dưới sau khi server đã chạy.";
    lastError.set(`Mat ket noi bridge (${bridgeUrl}).`, {
      source: "socket",
      code: "E_BRIDGE_DOWN",
      why,
      hint,
      details: {
        bridgeUrl,
        everConnected: lastDisconnectMeta.everConnected,
        attempt,
        delayMs,
        livedMs,
        stage: meta.stage ?? null,
        closeCode: meta.closeCode ?? null,
        reason: meta.reason ?? null,
      },
    });
  }
  if (status === "connected") setBadge("ON", "#16a34a");
  else if (status === "connecting") setBadge("...", "#f59e0b");
  else if (status === "rejected" || status === "auth_failed") setBadge("AUTH", "#ef4444");
  else if (status === "reconnecting" || status === "stale") setBadge("!", "#ef4444");
  else setBadge("", "#6b7280");
  console.log("[bg] bridge status:", status, detail ?? "");
};

// ------------------------------------------------------------ keepalive
// Heartbeat WS (20s) la co che chinh (Chrome 116+). Alarm 30s chi la luoi an
// toan khi socket bi dong han.
chrome.runtime.onInstalled.addListener(() => {
  connectIfBooted();
});
chrome.runtime.onStartup.addListener(() => {
  connectIfBooted();
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (bootReady && alarm.name === "keepalive" && !client.connected) client.connect();
});
try {
  chrome.alarms.create("keepalive", { periodInMinutes: 0.5 });
} catch (e) {
  console.error("[bg] khong tao duoc alarm keepalive:", e?.message);
}

// ------------------------------------------------------------- cleanup
chrome.tabs.onRemoved.addListener((tabId, removeInfo = {}) => {
  const info = removeInfo && typeof removeInfo === "object"
    ? { isWindowClosing: Boolean(removeInfo.isWindowClosing), windowId: removeInfo.windowId ?? null }
    : {};
  store.forgetTab(tabId);
  Promise.resolve(visual?.clearTab?.(tabId)).catch(() => {});
  // Authoritative absence: drop the lease and journal/drop any guard record
  // through one trusted atomic path. This is not an administrative clear.
  // Hydrate first: the durable store may still be unread when an unrelated tab
  // closes, and an empty in-memory map is not evidence that no closing marker
  // exists on disk. A failed read stays fail-closed (the class defers the event
  // until a later successful read) and never wipes markers.
  if (leases._loadedOnce) {
    try { leases.onTabRemoved(tabId, info); } catch {}
    return;
  }
  Promise.resolve(leases.ensureLoaded?.())
    .catch(() => {})
    .then(() => { leases.onTabRemoved(tabId, info); })
    .catch(() => {});
});
const observeUserTabMove = (tabId, info) => {
  if (leases.isOwnMoving?.(tabId)) return;
  if (leases._loadedOnce) {
    try { leases.onTabMoved?.(tabId, info); } catch {}
    return;
  }
  Promise.resolve(leases.ensureLoaded?.())
    .catch(() => {})
    .then(() => { leases.onTabMoved?.(tabId, info); })
    .catch(() => {});
};
chrome.tabs.onMoved?.addListener?.((tabId, info) => observeUserTabMove(tabId, info));
chrome.tabs.onDetached?.addListener?.((tabId, info) => observeUserTabMove(tabId, info));
chrome.tabs.onAttached?.addListener?.((tabId, info) => observeUserTabMove(tabId, info));
chrome.windows.onRemoved?.addListener?.((windowId) => {
  if (leases._loadedOnce) {
    try { leases.onWindowRemoved?.(windowId); } catch {}
    return;
  }
  Promise.resolve(leases.ensureLoaded?.())
    .catch(() => {})
    .then(() => { leases.onWindowRemoved?.(windowId); })
    .catch(() => {});
});

// -------------------------------------------------------------- popup API
async function findActiveHttpTab() {
  const active = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
  const all = await chrome.tabs.query({}).catch(() => []);
  return active.find((t) => /^https?:/.test(t.url ?? "")) ?? all.find((t) => /^https?:/.test(t.url ?? "")) ?? null;
}

async function simulatePolicy(msg = {}) {
  const rawInput = String(msg.tool ?? "").trim() || "click";
  const colonIdx = rawInput.indexOf(":");
  const dotIdx = colonIdx === -1 ? rawInput.indexOf(".") : -1;
  const splitIdx = colonIdx !== -1 ? colonIdx : dotIdx;
  const baseTool = (splitIdx !== -1 ? rawInput.slice(0, splitIdx) : rawInput).trim() || "click";
  const subAction = msg.action
    ? String(msg.action).trim()
    : splitIdx !== -1
      ? rawInput.slice(splitIdx + 1).trim()
      : "";
  const rawUrl = String(msg.url ?? "").trim();
  const origin = rawUrl ? urlOrigin(rawUrl) : null;
  const savedPolicy = await getPolicy();
  let policy;
  try {
    if (msg.draftPolicy) {
      const draft =
        msg.draftPolicy.neverRemember === undefined && savedPolicy.neverRemember !== undefined
          ? { ...msg.draftPolicy, neverRemember: savedPolicy.neverRemember }
          : msg.draftPolicy;
      policy = normalizePolicy(draft);
    } else {
      policy = savedPolicy;
    }
  } catch (e) {
    return {
      ok: true,
      simulation: {
        allowed: false,
        code: "E_POLICY_DENIED",
        reason: "invalid_policy",
        message: e?.message || String(e),
        action: subAction ? `${baseTool}:${subAction}` : baseTool,
        origin,
        requiresConfirm: false,
        neverRemembered: false,
      },
    };
  }
  const args = {};
  if (subAction) {
    args.action = subAction;
    if (baseTool === "webmcp_call") args.name = subAction;
    if ((baseTool === "click" || baseTool === "fill_form" || baseTool === "type") && subAction === "submit") {
      args.submit = true;
    }
    if (baseTool === "cdp_raw") {
      args.method = subAction;
      if (rawUrl) {
        if (subAction === "Network.setCookies" || subAction === "Storage.setCookies") {
          args.params = { cookies: [{ url: rawUrl }] };
        } else {
          args.params = { url: rawUrl };
        }
      }
    }
  }
  if (rawUrl) args.url = rawUrl;
  if (msg.confirm === true) args.confirm = true;

  const actionLabel = subAction ? `${baseTool}:${subAction}` : baseTool;
  if (policy.broken) {
    return {
      ok: true,
      simulation: {
        allowed: false,
        code: "E_POLICY_DENIED",
        reason: "allowlist_broken",
        message: "allowedOrigins có entry không hợp lệ nên policy đang fail closed (chặn mọi origin).",
        action: actionLabel,
        origin,
        requiresConfirm: false,
        neverRemembered: false,
      },
    };
  }

  const d = checkPolicy(policy, { tool: baseTool, args, tabUrl: rawUrl || undefined, dryRun: true });
  if (rawUrl && policy.allowedOrigins?.length && !originAllowed(origin, policy.allowedOrigins)) {
    return {
      ok: true,
      simulation: {
        allowed: false,
        code: "E_POLICY_DENIED",
        reason: "origin_not_allowed",
        message: `Origin ${origin ?? rawUrl} bị chặn bởi allowedOrigins.`,
        action: actionLabel,
        origin,
        requiresConfirm: false,
        neverRemembered: false,
      },
    };
  }
  if (!d.ok) {
    return {
      ok: true,
      simulation: {
        allowed: false,
        code: d.code,
        reason: d.reason,
        message: d.message,
        action: d.details?.action ?? actionLabel,
        origin: d.details?.origin ?? origin,
        requiresConfirm: d.code === "E_CONFIRM_REQUIRED",
        neverRemembered: Boolean(d.neverRemembered),
      },
    };
  }
  return {
    ok: true,
    simulation: {
      allowed: true,
      code: null,
      reason: "allowed",
      message: "Được phép thực thi theo chính sách.",
      action: actionLabel,
      origin,
      requiresConfirm: Boolean(msg.confirm),
      neverRemembered: Boolean(d.neverRemembered),
    },
  };
}

async function inspectActiveTab(kind, requestedTabId = null, requestedUrl = null) {
  const active = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
  const all = await chrome.tabs.query({}).catch(() => []);
  const hasRequested = requestedTabId !== null && requestedTabId !== undefined;
  const candidate =
    (hasRequested
      ? all.find((t) => t.id === Number(requestedTabId)) ?? { id: Number(requestedTabId), url: requestedUrl ?? "" }
      : null) ??
    active.find((t) => /^https?:/.test(t.url ?? "")) ??
    all.find((t) => /^https?:/.test(t.url ?? "")) ??
    active[0] ??
    all[0] ??
    null;
  if (!candidate || (!hasRequested && /^chrome-extension:\/\//i.test(candidate.url ?? ""))) {
    return { ok: false, code: "E_NO_TAB", error: "Khong co tab http(s) nao dang mo de kiem tra." };
  }
  if (!/^https?:/i.test(candidate.url ?? "")) {
    return {
      ok: false,
      code: "E_BLOCKED_PAGE",
      error: `Trang he thong hoac phi HTTP(S) khong cho phep attach debugger: ${candidate.url || "(empty)"}`,
    };
  }
  const tab = candidate;
  const mode = String(kind ?? "webmcp").toLowerCase();
  if (mode === "webmcp") {
    const fn = TOOLS.get("webmcp_list");
    if (!fn) return { ok: false, error: "Tool webmcp_list khong ton tai" };
    try {
      const out = await fn({ tabId: tab.id, __clientId: "popup" });
      return { ok: true, tabId: tab.id, url: tab.url ?? "", kind: "webmcp", result: out?.data ?? out };
    } catch (e) {
      return {
        ok: true,
        tabId: tab.id,
        url: tab.url ?? "",
        kind: "webmcp",
        result: {
          supported: false,
          code: e?.code ?? "E_UNSUPPORTED",
          message: e?.message || String(e),
          hint: e?.hint || "Trang hien tai khong expose document.modelContext / navigator.modelContext.",
          tools: [],
          rejected: [],
        },
      };
    }
  }
  if (mode === "network") {
    return {
      ok: true,
      tabId: tab.id,
      url: tab.url ?? "",
      kind: "network",
      result: {
        tabId: tab.id,
        url: tab.url ?? "",
        events: cdp.networkEventBuffer(tab.id).status(),
        mockRules: cdp.listMockRules(tab.id),
        replay: cdp.replayStatus(tab.id),
        requestsCount: cdp.getRequests(tab.id, 200).length,
        blockedUrls: cdp.getBlockedUrls(tab.id),
      },
    };
  }
  if (mode === "audit") {
    const fn = TOOLS.get("audit");
    if (!fn) return { ok: false, error: "Tool audit khong ton tai" };
    const out = await fn({ tabId: tab.id, __clientId: "popup" });
    return {
      ok: true,
      tabId: tab.id,
      url: tab.url ?? "",
      kind: "audit",
      result: { text: out?.text ?? "", ...(out?.data ?? {}) },
    };
  }
  if (mode === "performance" || mode === "perf") {
    const fn = TOOLS.get("audit");
    if (!fn) return { ok: false, error: "Tool audit khong ton tai" };
    const out = await fn({ tabId: tab.id, mode: "performance", __clientId: "popup" });
    return {
      ok: true,
      tabId: tab.id,
      url: tab.url ?? "",
      kind: "performance",
      result: { text: out?.text ?? "", ...(out?.data ?? {}) },
    };
  }
  if (mode === "auth" || mode === "auth_bot") {
    const fn = TOOLS.get("audit");
    if (!fn) return { ok: false, error: "Tool audit khong ton tai" };
    const authOut = await fn({ tabId: tab.id, mode: "auth_state", __clientId: "popup" });
    const botOut = await fn({ tabId: tab.id, mode: "bot_detection", __clientId: "popup" });
    return {
      ok: true,
      tabId: tab.id,
      url: tab.url ?? "",
      kind: "auth",
      result: {
        auth: authOut?.data ?? {},
        bot: botOut?.data ?? {},
        text: [authOut?.text, botOut?.text].filter(Boolean).join("\n"),
      },
    };
  }
  if (mode === "storage" || mode === "storage_otp") {
    const auditFn = TOOLS.get("audit");
    if (!auditFn) return { ok: false, error: "Tool audit khong ton tai" };
    const storageOut = await auditFn({ tabId: tab.id, mode: "storage", __clientId: "popup" });
    return {
      ok: true,
      tabId: tab.id,
      url: tab.url ?? "",
      kind: "storage",
      result: {
        storage: storageOut?.data ?? {},
        text: storageOut?.text ?? "",
      },
    };
  }
  if (mode === "fingerprint" || mode === "stealth") {
    const auditFn = TOOLS.get("audit");
    if (!auditFn) return { ok: false, error: "Tool audit khong ton tai" };
    const fpOut = await auditFn({ tabId: tab.id, mode: "fingerprint", __clientId: "popup" }).catch(() => null);
    const botOut = await auditFn({ tabId: tab.id, mode: "bot_detection", __clientId: "popup" }).catch(() => null);
    return {
      ok: true,
      tabId: tab.id,
      url: tab.url ?? "",
      kind: "stealth",
      result: {
        fingerprint: fpOut?.data ?? {},
        bot: botOut?.data ?? {},
        text: [fpOut?.text, botOut?.text].filter(Boolean).join("\n"),
      },
    };
  }
  if (mode === "diagnostics" || mode === "diag") {
    const auditFn = TOOLS.get("audit");
    if (!auditFn) return { ok: false, error: "Tool audit khong ton tai" };
    const out = await auditFn({ tabId: tab.id, mode: "diagnostics", __clientId: "popup" });
    return {
      ok: true,
      tabId: tab.id,
      url: tab.url ?? "",
      kind: "diagnostics",
      result: { text: out?.text ?? "", ...(out?.data ?? {}) },
    };
  }
  if (mode === "ui_ux" || mode === "uiux") {
    const auditFn = TOOLS.get("audit");
    if (!auditFn) return { ok: false, error: "Tool audit khong ton tai" };
    const out = await auditFn({ tabId: tab.id, mode: "ui_ux", __clientId: "popup" });
    const data = out?.data ?? (out && typeof out === "object" ? out : {});
    return {
      ok: true,
      tabId: tab.id,
      url: tab.url ?? "",
      kind: "ui_ux",
      tab: { id: tab.id, url: tab.url ?? "", title: tab.title ?? "" },
      result: { text: out?.text ?? "", ...data },
    };
  }
  if (mode === "responsive" || mode === "multiscreen") {
    const auditFn = TOOLS.get("audit");
    if (!auditFn) return { ok: false, error: "Tool audit khong ton tai" };
    const out = await auditFn({ tabId: tab.id, mode: "responsive", captureScreenshots: false, __clientId: "popup" });
    const data = out?.data ?? (out && typeof out === "object" ? out : {});
    return {
      ok: true,
      tabId: tab.id,
      url: tab.url ?? "",
      kind: "responsive",
      tab: { id: tab.id, url: tab.url ?? "", title: tab.title ?? "" },
      result: { text: out?.text ?? "", ...data },
    };
  }
  if (mode === "os_matrix" || mode === "cross_platform") {
    const auditFn = TOOLS.get("audit");
    if (!auditFn) return { ok: false, error: "Tool audit khong ton tai" };
    const out = await auditFn({ tabId: tab.id, mode: "os_matrix", suite: "os_matrix", captureScreenshots: false, __clientId: "popup" });
    const data = out?.data ?? (out && typeof out === "object" ? out : {});
    return {
      ok: true,
      tabId: tab.id,
      url: tab.url ?? "",
      kind: "os_matrix",
      tab: { id: tab.id, url: tab.url ?? "", title: tab.title ?? "" },
      result: { text: out?.text ?? "", ...data },
    };
  }
  if (mode === "auto_fix" || mode === "autofix") {
    const auditFn = TOOLS.get("audit");
    if (!auditFn) return { ok: false, error: "Tool audit khong ton tai" };
    const out = await auditFn({ tabId: tab.id, mode: "auto_fix", persistFix: true, captureScreenshots: false, __clientId: "popup" });
    const data = out?.data ?? (out && typeof out === "object" ? out : {});
    return {
      ok: true,
      tabId: tab.id,
      url: tab.url ?? "",
      kind: "auto_fix",
      tab: { id: tab.id, url: tab.url ?? "", title: tab.title ?? "" },
      result: { text: out?.text ?? "", ...data },
    };
  }
  if (mode === "prompt_injection" || mode === "security" || mode === "guard") {
    const auditFn = TOOLS.get("audit");
    if (!auditFn) return { ok: false, error: "Tool audit khong ton tai" };
    const out = await auditFn({ tabId: tab.id, mode: "prompt_injection", __clientId: "popup" });
    const data = out?.data ?? (out && typeof out === "object" ? out : {});
    return {
      ok: true,
      tabId: tab.id,
      url: tab.url ?? "",
      kind: "prompt_injection",
      tab: { id: tab.id, url: tab.url ?? "", title: tab.title ?? "" },
      result: { text: out?.text ?? "", ...data },
    };
  }
  if (mode === "auto_qa" || mode === "auto_tester") {
    const auditFn = TOOLS.get("audit");
    if (!auditFn) return { ok: false, error: "Tool audit khong ton tai" };
    const out = await auditFn({ tabId: tab.id, mode: "auto_qa", suite: "os_matrix", captureScreenshots: false, __clientId: "popup" });
    const data = out?.data ?? (out && typeof out === "object" ? out : {});
    return {
      ok: true,
      tabId: tab.id,
      url: tab.url ?? "",
      kind: "auto_qa",
      tab: { id: tab.id, url: tab.url ?? "", title: tab.title ?? "" },
      result: { text: out?.text ?? "", ...data },
    };
  }
  return { ok: false, error: `kind inspect-active khong hop le: ${mode}` };
}

async function readApprovalsSummary(policy = null) {
  try {
    const raw = (await chrome.storage?.session?.get?.(APPROVAL_KEY))?.[APPROVAL_KEY];
    if (!raw || typeof raw !== "object") {
      return { clientCount: 0, actionCount: 0, clients: [] };
    }
    const customNever = policy?.neverRemember;
    const clients = [];
    let actionCount = 0;
    for (const [clientId, entries] of Object.entries(raw)) {
      if (!entries || typeof entries !== "object") continue;
      const actions = Object.keys(entries).filter(
        (actKey) =>
          Boolean(actKey) &&
          !firstMatch([actKey], DEFAULT_NEVER_REMEMBER) &&
          !firstMatch([actKey], customNever),
      );
      if (!actions.length) continue;
      actionCount += actions.length;
      clients.push({ clientId, count: actions.length, actions });
    }
    return { clientCount: clients.length, actionCount, clients };
  } catch {
    return { clientCount: 0, actionCount: 0, clients: [] };
  }
}

async function statusPayload() {
  await leases.ensureLoaded?.();
  const tabs = await chrome.tabs.query({}).catch(() => []);
  const traceStatus = trace.status();
  const policy = await getPolicy();
  return {
    connected: client.connected,
    status: lastStatus,
    url: config.bridgeUrl,
    attempts: client.attempts,
    version: chrome.runtime.getManifest().version,
    protocol: PROTOCOL_VERSION,
    identity,
    config,
    policy,
    approvalsSummary: await readApprovalsSummary(policy),
    tabs: tabs.length,
    attached: [...cdp.sessions.keys()],
    dialogs: [...(cdp.dialogs?.keys?.() ?? [])],
    snapshots: store.stats(),
    trace: traceStatus,
    // Client da goi tool (bridge gan clientId cho tung IDE). Trace tat -> 0.
    clients: traceStatus.clientCount,
    lastError: lastError.get(),
    errorHistory: typeof lastError.list === "function" ? lastError.list() : [],
    visualStorage: visual?.status?.() ?? null,
    leasesCount: leases.list().length,
  };
}

/** Tu kiem tra nhanh: co tab, attach duoc, evaluate duoc, snapshot duoc. */
async function selfTest() {
  const steps = [];
  const step = async (name, fn) => {
    const t = Date.now();
    try {
      const detail = await fn();
      steps.push({ name, ok: true, ms: Date.now() - t, detail });
    } catch (e) {
      steps.push({ name, ok: false, ms: Date.now() - t, error: e?.message || String(e) });
    }
  };

  await step("bridge", async () => ({ connected: client.connected, url: config.bridgeUrl }));
  await step("tabs", async () => ({ count: (await chrome.tabs.query({})).length }));

  const tab = await findActiveHttpTab();
  if (!tab) {
    steps.push({ name: "tab", ok: false, error: "Khong co tab http(s) nao de test." });
  } else {
    await step("attach+evaluate", async () => {
      const r = await cdp.send(tab.id, "Runtime.evaluate", { expression: "1+1", returnByValue: true });
      if (r?.result?.value !== 2) throw new Error(`Ket qua la ${r?.result?.value}, mong doi 2`);
      return { tabId: tab.id, url: tab.url };
    });
    await step("snapshot", async () => {
      const snap = await captureSnapshot({
        cdp,
        store,
        clientId: "selftest",
        tabId: tab.id,
        url: tab.url ?? "",
        title: tab.title ?? "",
        maxNodes: 10,
      });
      return { nodes: snap.record.entries.length, preview: snap.rendered.text.split("\n").slice(0, 3) };
    });
    await step("load state", async () => {
      const s = await waitForLoad(cdp, tab.id, { timeoutMs: 3000, waitUntil: "domcontentloaded" });
      return { readyState: s.state?.readyState, waitedMs: s.waitedMs };
    });
  }

  const ok = steps.every((s) => s.ok || s.name === "bridge");
  if (ok) lastError.clear();
  return { ok, steps, at: new Date().toISOString() };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    if (String(msg?.type ?? "").startsWith("oc:")) {
      const badId = Boolean(sender?.id && chrome.runtime?.id && sender.id !== chrome.runtime.id);
      const senderUrl = String(sender?.url ?? sender?.tab?.url ?? "");
      const isOwnExtPage = !badId && /^chrome-extension:\/\//i.test(senderUrl);
      if (badId || (sender?.tab && !isOwnExtPage)) {
        return {
          ok: false,
          code: "E_FORBIDDEN",
          error: "oc:* messages are restricted to extension UI contexts",
        };
      }
    }
    switch (msg?.type) {
      case "oc:get-status":
        if (bootReady && !client.connected && lastStatus === "superseded") {
          client.closed = false;
          client.attempts = 0;
          client.connect();
        }
        return { ok: true, status: await statusPayload() };
      case "oc:clear-error":
        lastError.clear();
        return { ok: true, status: await statusPayload() };
      case "oc:reconnect":
        if (!bootReady) return { ok: false, error: "bridge-config-not-ready" };
        client.reconnect();
        return { ok: true };
      case "oc:set-label": {
        const fn = TOOLS.get("set_browser_label");
        if (!fn) return { ok: false, error: "Tool set_browser_label khong ton tai" };
        const out = await fn({ label: msg.label });
        identity = await browserIdentity();
        client.identityCache = identity;
        client.sendHello();
        return { ok: true, ...out };
      }
      case "oc:set-config": {
        const next = await setConfig(msg.config ?? {});
        if (msg.config?.preventFocusSteal !== undefined) next.preventFocusSteal = Boolean(msg.config.preventFocusSteal);
        if (msg.config?.reuseExistingTab !== undefined) next.reuseExistingTab = Boolean(msg.config.reuseExistingTab);
        config = next;
        cdp.autoDismissDialogs = Boolean(next.autoDismissDialogs);
        trace.setEnabled(next.traceEnabled !== false);
        client.updateConfig({ url: next.bridgeUrl, token: next.token, heartbeatMs: next.heartbeatMs });
        const downloads = await applyAutoDownload(next);
        return { ok: true, config: next, downloads };
      }
      case "oc:set-policy": {
        const policy = await setPolicy(msg.policy ?? {});
        return { ok: true, policy };
      }
      case "oc:clear-approvals": {
        const targetClientId =
          typeof msg?.clientId === "string" && msg.clientId.trim() ? msg.clientId.trim() : null;
        await clearApprovals(targetClientId);
        return { ok: true, cleared: true };
      }
      case "oc:simulate-policy":
        return await simulatePolicy(msg);
      case "oc:trace-dump":
        return {
          ok: true,
          trace: trace.dump({ all: true, limit: msg?.limit ?? 300 }),
          status: trace.status(),
        };
      case "oc:trace-clear":
        lastError.clear();
        return { ok: true, removed: trace.clear({ all: true }), status: trace.status() };
      case "oc:trace-replay-dryrun":
        return {
          ok: true,
          plan: trace.plan({ all: true, clientId: msg?.clientId, limit: msg?.limit ?? 20 }),
        };
      case "oc:trace-otel":
        return {
          ok: true,
          otel: trace.otel({ all: true, clientId: msg?.clientId, limit: msg?.limit ?? 100 }),
        };
      case "oc:trace-workflow": {
        const dumped = trace.dump({ all: true, clientId: msg?.clientId, limit: msg?.limit ?? 50 });
        const workflow = buildWorkflowScenario(dumped.entries, { name: msg?.name || "popup-scenario" });
        return { ok: true, workflow, scenario: workflow.scenario };
      }
      case "oc:trace-export": {
        const format = msg?.format === "playwright" ? "playwright" : "workflow";
        const action = format === "playwright" ? "export_playwright" : "export_workflow";
        const traceFn = TOOLS.get("trace");
        if (traceFn) {
          try {
            const out = await traceFn({
              action,
              all: true,
              limit: msg?.limit ?? 50,
              name: msg?.name || "popup-scenario",
              __clientId: "popup",
            });
            const data = out?.data ?? {};
            return {
              ok: true,
              format,
              ...data,
              text: out?.text ?? "",
              code: data.code ?? data.playwright ?? out?.text ?? "",
              scenario: data.scenario ?? data.workflow?.scenario ?? null,
            };
          } catch {
            /* fallback to local trace dump + workflow/Playwright builder */
          }
        }
        const dumped = trace.dump({ all: true, clientId: msg?.clientId, limit: msg?.limit ?? 50 });
        const workflow = buildWorkflowScenario(dumped.entries, { name: msg?.name || "popup-scenario" });
        const scenario = workflow.scenario;
        if (format === "playwright") {
          const lines = [
            `import { test, expect } from "@playwright/test";`,
            ``,
            `test(${JSON.stringify(scenario.name || "popup-scenario")}, async ({ page }) => {`,
          ];
          if (scenario.url) lines.push(`  await page.goto(${JSON.stringify(scenario.url)});`);
          for (const st of scenario.steps ?? []) {
            const a = st.args ?? {};
            if (st.tool === "navigate" && a.url) lines.push(`  await page.goto(${JSON.stringify(a.url)});`);
            else if (st.tool === "click" && a.selector) lines.push(`  await page.locator(${JSON.stringify(a.selector)}).click();`);
            else if ((st.tool === "type" || st.tool === "set_value") && a.selector)
              lines.push(`  await page.locator(${JSON.stringify(a.selector)}).fill(${JSON.stringify(String(a.text ?? a.value ?? ""))});`);
            else if (st.tool === "press_key" && a.key) lines.push(`  await page.keyboard.press(${JSON.stringify(a.key)});`);
            else if (st.tool === "assert" && a.selector) lines.push(`  await expect(page.locator(${JSON.stringify(a.selector)})).toBeVisible();`);
            else if (st.tool === "emulate" && (a.width || a.device || a.os))
              lines.push(`  await page.setViewportSize({ width: ${Number(a.width) || 375}, height: ${Number(a.height) || 812} }); // OS/Device: ${a.device || a.os || "custom"}`);
            else if (st.tool === "audit")
              lines.push(`  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true); // audit:${a.mode || "auto_qa"}`);
          }
          lines.push(`});`);
          const code = lines.join("\n");
          return { ok: true, format, workflow, scenario, code, text: code };
        }
        return { ok: true, format, workflow, scenario, text: JSON.stringify(scenario, null, 2) };
      }
      case "oc:tool": {
        const fn = TOOLS.get(String(msg?.name ?? ""));
        if (!fn) return { ok: false, error: `Tool ${msg?.name} khong ton tai` };
        const tab = await findActiveHttpTab();
        const args = { ...(msg?.args ?? {}), __clientId: "popup" };
        if (args.tabId === undefined && tab?.id) args.tabId = tab.id;
        const out = await fn(args);
        lastError.clear();
        return { ok: true, result: out?.data ?? out };
      }
      case "oc:capabilities":
        return {
          ok: true,
          capabilities: buildCapabilities({
            version: chrome.runtime.getManifest().version,
            toolNames: TOOL_NAMES,
          }),
        };
      case "oc:inspect-active":
        return await inspectActiveTab(msg?.kind, msg?.tabId ?? null, msg?.url ?? null);
      case "oc:clean-tabs": {
        const leaseFn = TOOLS.get("tabs_lease");
        if (leaseFn) {
          try {
            const out = await leaseFn({ action: "cleanup_duplicates", __clientId: "popup" });
            const data = out?.data ?? out ?? {};
            if (typeof data.closedCount === "number" || Array.isArray(data.closed)) {
              return {
                ok: true,
                ...data,
                closedCount: data.closedCount ?? (Array.isArray(data.closed) ? data.closed.length : 0),
                keptCount: data.keptCount ?? data.remainingCount ?? (Array.isArray(data.kept) ? data.kept.length : 0),
              };
            }
          } catch {
            /* fallback to direct tab cleanup */
          }
        }
        const allTabs = await chrome.tabs.query({}).catch(() => []);
        const seenUrls = new Set();
        const toClose = [];
        let keptCount = 0;
        for (const t of allTabs) {
          const url = String(t.url ?? "").trim();
          if (t.active || t.pinned || /zalo\.me/i.test(url) || url.includes("popup.html?view=dashboard")) {
            if (url && !/^about:blank$/i.test(url) && !/^chrome:\/\/newtab/i.test(url)) seenUrls.add(url);
            keptCount++;
          }
        }
        for (const t of allTabs) {
          const url = String(t.url ?? "").trim();
          if (t.active || t.pinned || /zalo\.me/i.test(url) || url.includes("popup.html?view=dashboard")) continue;
          const isBlank = !url || /^about:blank$/i.test(url) || /^chrome:\/\/newtab/i.test(url);
          if (isBlank || seenUrls.has(url)) {
            if (t.id !== undefined) toClose.push(t.id);
          } else {
            seenUrls.add(url);
            keptCount++;
          }
        }
        for (const id of toClose) await chrome.tabs.remove(id).catch(() => {});
        return { ok: true, closedCount: toClose.length, closed: toClose, keptCount };
      }
      case "oc:release-all": {
        const fn = TOOLS.get("release");
        const out = fn ? await fn({ __clientId: "popup" }) : null;
        for (const l of leases.list()) leases.release(l.tabId, l.clientId);
        return { ok: true, detached: true, result: out?.data ?? null };
      }
      case "oc:leases": {
        await leases.ensureLoaded?.();
        const action = String(msg.action ?? "list").toLowerCase();
        if (action === "list") {
          const list = leases.list().map((l) => leases.constructor?.redact?.(l) ?? l);
          return { ok: true, leases: list, count: list.length };
        }
        const parseLeaseTabId = (raw) => {
          if (typeof raw === "boolean" || raw === null || raw === undefined) return null;
          if (typeof raw === "string" && !raw.trim()) return null;
          const n = Number(raw);
          return Number.isInteger(n) && n > 0 ? n : null;
        };
        if (action === "borrow_mint") {
          const tabId = parseLeaseTabId(msg.tabId);
          if (tabId === null) return { ok: false, error: `tabId khong hop le: ${msg.tabId}` };
          const requesterClientId = String(msg.requesterClientId ?? "").trim();
          if (!requesterClientId) return { ok: false, error: "requesterClientId khong hop le." };
          const lease = leases.list().find((l) => l.tabId === tabId) ?? null;
          if (!lease) return { ok: false, error: `Tab ${tabId} chua co lease active.`, tabId };
          if (lease.closing) return { ok: false, error: `Tab ${tabId} dang dong.`, tabId };
          if (leases.guardActive?.(tabId)) return { ok: false, error: `Tab ${tabId} dang co crawl guard.`, tabId };
          if (lease.borrow && !lease.borrow.forfeited && !lease.borrow.movedObserved && Number(lease.borrow.expiresAt) > Date.now()) {
            return { ok: false, error: `Tab ${tabId} dang duoc muon boi ${lease.borrow.clientId}.`, tabId };
          }
          try {
            const minted = leases.mintBorrowGrant({
              tabId,
              requesterClientId,
              ownerGen: lease.gen,
              ownerClientId: lease.clientId,
              ttlMs: msg.ttlMs,
            });
            const { ownerGen: _og, ...grant } = minted.grant;
            return { ok: true, tabId, grant, administrative: true };
          } catch (e) {
            return { ok: false, error: String(e?.message ?? e), tabId };
          }
        }
        if (action === "release-all") {
          const active = leases.list();
          let releasedCount = 0;
          for (const l of active) {
            const out = leases.release(l.tabId, l.clientId);
            if (out?.released) releasedCount++;
          }
          return { ok: true, releasedCount, administrative: true };
        }
        if (action !== "release") return { ok: false, error: `action leases khong hop le: ${action}` };
        const tabId = parseLeaseTabId(msg.tabId);
        if (tabId === null) return { ok: false, error: `tabId khong hop le: ${msg.tabId}` };
        const lease = leases.list().find((l) => l.tabId === tabId) ?? null;
        if (!lease) return { ok: true, released: false, reason: "none", tabId, owner: null, administrative: true };
        // Popup la local control: thu hoi duoc lease cua BAT KY client nao,
        // nen truyen dung owner hien tai thay vi mot clientId gia.
        const out = leases.release(tabId, lease.clientId);
        return {
          ok: true,
          released: out.released,
          reason: out.reason ?? null,
          tabId,
          owner: lease.clientId,
          administrative: true,
        };
      }
      case "oc:baselines": {
        const action = String(msg.action ?? "list").toLowerCase();
        if (action === "list") {
          const list = (await visual?.listAll?.()) ?? [];
          return { ok: true, baselines: list, count: list.length, storage: visual?.status?.() ?? null };
        }
        if (action === "clear") {
          const removed = (await visual?.clearAll?.()) ?? 0;
          return { ok: true, removed, baselines: [], count: 0, storage: visual?.status?.() ?? null };
        }
        if (action === "capture") {
          const tab = await findActiveHttpTab();
          if (!tab) return { ok: false, error: "Khong co tab http(s) nao dang mo de chup baseline." };
          const fn = TOOLS.get("visual_diff");
          if (!fn) return { ok: false, error: "Tool visual_diff khong ton tai" };
          const out = await fn({
            action: "capture",
            tabId: tab.id,
            name: msg.name || "popup-check",
            __clientId: "popup",
          });
          const list = (await visual?.listAll?.()) ?? [];
          return {
            ok: true,
            captured: out?.data ?? null,
            baselines: list,
            count: list.length,
            storage: visual?.status?.() ?? null,
          };
        }
        return { ok: false, error: `action baselines khong hop le: ${action}` };
      }
      case "oc:selftest":
        return { ok: true, result: await selfTest() };
      case "oc:chat-config": {
        const hasPatch =
          msg.provider !== undefined ||
          msg.model !== undefined ||
          msg.apiKey !== undefined ||
          msg.oauthConnected !== undefined ||
          msg.customEndpoint !== undefined;
        const cfg = hasPatch ? await setAiConfig(msg) : await getAiConfig({ includeRawKey: false });
        return { ok: true, config: cfg };
      }
      case "oc:oauth-link": {
        const res = await linkAiAccountOAuth({
          provider: msg.provider || "gemini",
          openTab: Boolean(msg.openTab),
          accountLabel: msg.accountLabel || null,
          oauthToken: msg.oauthToken || null
        });
        return { ok: true, ...res };
      }
      case "oc:chat-history":
        return await getChatHistory();
      case "oc:chat-clear":
        return await clearChatHistory();
      case "oc:chat-stop":
        return stopAiChat();
      case "oc:sidepanel-dock": {
        const tab = await findActiveHttpTab();
        const tabId = msg.tabId ?? tab?.id ?? null;
        const sendCdp = createAiCdpTransport(tabId);
        await authorizeAiMutation({ tabId, clientId: msg.clientId || "extension_chat", tool: "chat_sidepanel_dock" });
        return await effectFence.runMutation(tabId, () => runSidePanelDockSkill({
          tabId,
          sendCdp,
          mode: msg.mode || "chat",
          side: msg.side || "right",
          open: msg.open !== false
        }), { tabId, clientId: msg.clientId || "extension_chat", tool: "chat_sidepanel_dock", generation: null });
      }
      case "oc:chat-send": {
        const tab = await findActiveHttpTab();
        const tabId = msg.tabId ?? tab?.id ?? null;
        const sendCdp = createAiCdpTransport(tabId);
        return await runAiChatTurn({
          prompt: msg.prompt,
          fileUploadSelector: msg.fileUploadSelector || msg.selector || "",
          tabId,
          sendCdp,
          skillHint: msg.skillHint || null,
          effectFence,
          effectClientId: msg.clientId || "extension_chat",
          authorizeMutation: authorizeAiMutation,
          authorizeRead: authorizeAiPageRead,
          confirm: msg.confirm === true
        });
      }
      case "oc:skill-run": {
        const tab = await findActiveHttpTab();
        const tabId = msg.tabId ?? tab?.id ?? null;
        const sendCdp = createAiCdpTransport(tabId);
        const skill = String(msg.skill || "web_read").toLowerCase();
        const runPageMutation = (tool, task, args = {}) => effectFence.runMutation(tabId, async () => {
          await authorizeAiMutation({ tabId, clientId: msg.clientId || "extension_chat", tool, args, confirm: msg.confirm === true });
          return task();
        }, { tabId, clientId: msg.clientId || "extension_chat", tool, generation: null });
        if (skill === "word_edit") return await runPageMutation("skill_word_edit", () => runWordEditSkill({ ...msg, tabId, sendCdp }));
        if (skill === "ppt_create") return await runPageMutation("skill_ppt_create", () => runPptCreateSkill({ ...msg, tabId, sendCdp }));
        if (skill === "prompt_chain") return await runPageMutation("skill_prompt_chain", () => runPromptChainLoop({
          ...msg,
          tabId,
          sendCdp,
          authorizeMutation: authorizeAiMutation,
          clientId: msg.clientId || "extension_chat"
        }));
        return await runWebReadSkill({ ...msg, tabId, sendCdp });
      }
      case "oc:reload":
        setTimeout(() => chrome.runtime.reload(), 120);
        return { ok: true };
      default:
        return { ok: false, error: `Unknown message: ${msg?.type}` };
    }
  })()
    .then(sendResponse)
    .catch((e) => sendResponse({ ok: false, error: e?.message || String(e) }));
  return true;
});

// -------------------------------------------------------------- bootstrap
// B-9: tat checkbox phai that su thu hoi "allow" da dat truoc do. Luon goi
// set() voi ca hai trang thai, va bao loi ra lastError thay vi console.warn.
async function applyAutoDownload(cfg) {
  const enabled = Boolean(cfg?.autoAllowDownloads);
  try {
    const r = await setAutoAllowDownloads(enabled, "<all_urls>");
    console.log("[bg] automaticDownloads:", r.setting, r.pattern);
    return { ok: true, ...r };
  } catch (e) {
    const message = `Khong dat duoc automaticDownloads=${enabled ? "allow" : "ask"}: ${e?.message || e}`;
    lastError.set(message, { source: "config", code: "E_DOWNLOAD_SETTING" });
    console.warn("[bg]", message);
    return { ok: false, setting: enabled ? "allow" : "ask", error: message };
  }
}

async function boot() {
  config = await getConfig();
  cdp.autoDismissDialogs = Boolean(config.autoDismissDialogs);
  trace.setEnabled(config.traceEnabled !== false);
  client.opts.url = config.bridgeUrl;
  client.opts.token = config.token;
  client.opts.heartbeatMs = config.heartbeatMs;
  await applyAutoDownload(config);
  try {
    identity = await browserIdentity();
    client.identityCache = identity;
  } catch {
    /* ignore */
  }

  onChange(async (next) => {
    try {
      config = await getConfig();
      cdp.autoDismissDialogs = Boolean(config.autoDismissDialogs);
      trace.setEnabled(config.traceEnabled !== false);
      client.updateConfig({ url: config.bridgeUrl, token: config.token, heartbeatMs: config.heartbeatMs });
      console.log("[bg] config changed ->", { ...next, token: next.token ? "***" : "" });
    } catch (e) {
      console.error("[bg] config change error:", e?.message);
    }
  });

  bootReady = true;
  client.connect();
}

boot().catch((e) => {
  console.error("[bg] boot error:", e?.message);
});
