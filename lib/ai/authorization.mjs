import { E, ToolError } from "../errors.js";
import { checkPolicy } from "../policy.js";

const finiteTabId = (value) => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id >= 0 ? id : null;
};

function fileAccessError(url) {
  const extensionId = String(globalThis.chrome?.runtime?.id || "");
  return new ToolError(E.UNSUPPORTED, "Chrome has not confirmed permission to access this local file.", {
    hint: "Enable Allow access to file URLs for this extension, then retry.",
    details: {
      capability: "file_scheme_access",
      available: false,
      reason: "file_access_disabled_or_unknown",
      needsUserAction: true,
      ...(extensionId ? { settingsUrl: `chrome://extensions/?id=${encodeURIComponent(extensionId)}` } : {}),
      effectState: "not_sent",
      stage: "authorization"
    }
  });
}

export function actionPolicy(tool, args) {
  const name = String(tool || "ai_page_mutation");
  if (name === "chat_email_compose") return { tool: "submit", args: { submit: true } };
  // Chat file selection only attaches a user-selected file to AI context. The
  // host-page DOM.setFileInputFiles path remains the separately confirmed
  // upload_file action.
  if (name === "chat_file_upload" || name === "skill_file_upload") return { tool: "ai_context_upload", args: {} };
  if (name === "chat_page_file_upload") return { tool: "upload_file", args: { selector: args?.selector } };
  if (name === "chat_word_edit" || name === "skill_word_edit" || name === "word_edit") return { tool: "chat_word_edit", args: {} };
  if (name === "chat_ppt_create" || name === "skill_ppt_create" || name === "ppt_create") return { tool: "chat_ppt_create", args: {} };
  if (name === "chat_agi_feature") {
    const featureId = Number(args?.featureId);
    if (featureId === 1) return { tool: "upload_file", args: { selector: args?.selector } };
    if (featureId === 2) return { tool: "submit", args: { submit: true } };
    if (featureId === 9) return { tool: "chat_ppt_create", args: {} };
    if (featureId === 10) return { tool: "chat_word_edit", args: {} };
    return null;
  }
  if (name === "chat_browser_action") {
    const action = args?.action && typeof args.action === "object" ? args.action : {};
    const type = String(action.type || "").toLowerCase();
    // AI selectors are opaque until the page is resolved. Treat every AI click
    // as potentially consequential so a submit button cannot evade approval.
    if (type === "click") return { tool: "click", args: { selector: action.selector, text: action.targetText, submit: true } };
    if (type === "fill") return { tool: "fill_form", args: { submit: Boolean(action.submit) } };
    if (type === "press_key") return { tool: "type", args: { submit: Boolean(action.submit) || String(action.key || "").toLowerCase() === "enter" } };
    if (type === "navigate") return { tool: "navigate", args: { url: action.url } };
  }
  return { tool: name, args: {} };
}

function assertPolicy(policy, call) {
  const decision = checkPolicy(policy, call);
  if (!decision.ok) {
    throw new ToolError(decision.code, decision.message, {
      hint: decision.hint,
      details: { ...decision.details, effectState: "not_sent", stage: "authorization" }
    });
  }
}

export function createAiMutationAuthorizer({
  leases,
  getPolicy,
  getTab = async (tabId) => globalThis.chrome?.tabs?.get?.(tabId),
  hasFileAccess = async () => {
    const check = globalThis.chrome?.extension?.isAllowedFileSchemeAccess;
    if (typeof check !== "function") return null;
    try { return await check(); } catch { return null; }
  }
} = {}) {
  if (typeof getPolicy !== "function") throw new TypeError("getPolicy is required");
  return async ({ tabId, clientId = "extension_chat", tool = "ai_page_mutation", args = {}, confirm = false } = {}) => {
    const id = finiteTabId(tabId);
    if (id === null) throw new ToolError(E.NO_TAB, "Choose a browser tab before running an AI page action.", {
      details: { reason: "tab_required", effectState: "not_sent", stage: "authorization" }
    });

    if (typeof leases?.ensureLoaded === "function") await leases.ensureLoaded();
    if (typeof leases?.assertOwnerMayDispatch === "function") {
      leases.assertOwnerMayDispatch(id, clientId, { readOnly: false, mutating: true });
    } else if (typeof leases?.assertAccess === "function") {
      leases.assertAccess(id, clientId);
    }

    let tab;
    try { tab = await getTab(id); } catch { tab = null; }
    if (!tab || Number(tab.id ?? id) !== id) {
      throw new ToolError(E.NO_TAB, "The target tab is no longer available.", {
        details: { tabId: id, effectState: "not_sent", stage: "authorization" }
      });
    }

    const pageUrl = String(tab.url || "");
    if (/^file:/i.test(pageUrl) && await hasFileAccess() !== true) throw fileAccessError(pageUrl);

    const policy = await getPolicy();
    // Check the current document explicitly, then check the concrete AI action.
    assertPolicy(policy, {
      tool: "navigate",
      args: { url: pageUrl },
      tabUrl: pageUrl,
      currentDocument: true,
      clientId
    });

    const mapped = actionPolicy(tool, args);
    if (!mapped) {
      throw new ToolError(E.UNSUPPORTED, "This AI feature is not enabled for browser mutation until it has an explicit action and verification contract.", {
        details: { tool, featureId: Number(args?.featureId) || null, effectState: "not_sent", stage: "authorization" },
        hint: "Use a supported, action-specific browser tool or choose a feature with a verified effect contract."
      });
    }
    if (mapped.tool === "upload_file" && !String(mapped.args?.selector || "").trim()) {
      throw new ToolError(E.BAD_ARGS, "Choose one specific file input selector before uploading to the page.", {
        details: { effectState: "not_sent", stage: "validation", action: "upload_file", reason: "target_selector_required" }
      });
    }
    if (mapped.tool === "navigate" && /^file:/i.test(String(mapped.args.url || "")) && await hasFileAccess() !== true) {
      throw fileAccessError(mapped.args.url);
    }
    assertPolicy(policy, {
      tool,
      args: { ...args, confirm: confirm === true },
      tabUrl: pageUrl,
      currentDocument: true,
      clientId
    });
    assertPolicy(policy, {
      tool: mapped.tool,
      args: { ...mapped.args, confirm: confirm === true },
      tabUrl: pageUrl,
      currentDocument: true,
      clientId
    });
    return { tabId: id, url: pageUrl, clientId: String(clientId || "default") };
  };
}

export function createAiPageReadAuthorizer({
  leases,
  getPolicy,
  getTab = async (tabId) => globalThis.chrome?.tabs?.get?.(tabId),
  hasFileAccess = async () => {
    const check = globalThis.chrome?.extension?.isAllowedFileSchemeAccess;
    if (typeof check !== "function") return null;
    try { return await check.call(globalThis.chrome.extension); } catch { return null; }
  }
} = {}) {
  if (typeof getPolicy !== "function") throw new TypeError("getPolicy is required");
  return async ({ tabId, clientId = "extension_chat" } = {}) => {
    const id = finiteTabId(tabId);
    if (id === null) throw new ToolError(E.NO_TAB, "Choose a browser tab before reading page context.", {
      details: { reason: "tab_required", effectState: "not_sent", stage: "authorization" }
    });
    if (typeof leases?.ensureLoaded === "function") await leases.ensureLoaded();
    if (typeof leases?.assertOwnerMayDispatch === "function") {
      leases.assertOwnerMayDispatch(id, clientId, { readOnly: true, mutating: false });
    } else if (typeof leases?.assertAccess === "function") {
      leases.assertAccess(id, clientId);
    }

    let tab;
    try { tab = await getTab(id); } catch { tab = null; }
    if (!tab || Number(tab.id ?? id) !== id) {
      throw new ToolError(E.NO_TAB, "The target tab is no longer available.", {
        details: { tabId: id, effectState: "not_sent", stage: "authorization" }
      });
    }

    const pageUrl = String(tab.url || "");
    if (/^file:/i.test(pageUrl) && await hasFileAccess() !== true) throw fileAccessError(pageUrl);
    const policy = await getPolicy();
    assertPolicy(policy, {
      tool: "navigate",
      args: { url: pageUrl },
      tabUrl: pageUrl,
      currentDocument: true,
      clientId
    });
    assertPolicy(policy, {
      tool: "read_text",
      args: { tabId: id },
      tabUrl: pageUrl,
      currentDocument: true,
      clientId
    });
    return { tabId: id, url: pageUrl, clientId: String(clientId || "default"), readOnly: true };
  };
}
