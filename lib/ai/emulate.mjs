// AI studio emulation dispatcher (T7).
import { parseGoogleWorkspaceUrl, searchTabMentions, getAiConfig, setAiConfig, linkAiAccountOAuth } from "../ai-provider.mjs";
import { getAgiFeatureProposals, getProgressiveFeatureTree } from "../ai-catalog.mjs";
import { runWordEditSkill, runPptCreateSkill, runWebReadSkill } from "./office.mjs";
import { runEmailComposeSkill, runCaptchaVerifySkill, runFileUploadSkill, runModelSwitchSkill } from "./automation.mjs";
import { runUniversalAgiFeatureSkill, runAiChatTurn, runPromptChainLoop, getChatHistory, clearChatHistory, stopAiChat } from "./chat.mjs";
import { runTabGroupSkill, runSidePanelDockSkill } from "./ui.mjs";
import { actionPolicy } from "./authorization.mjs";
import { E, ToolError } from "../errors.js";

const AI_STUDIO_EMULATE_ACTIONS = new Set([
  "ai_chat",
  "ai_config",
  "ai_oauth_link",
  "word_edit",
  "ppt_create",
  "web_read",
  "prompt_chain",
  "tab_mentions",
  "tab_group",
  "email_compose",
  "captcha_verify",
  "file_upload",
  "model_switch",
  "agi_features",
  "agi_feature_exec",
  "feature_tree",
  "google_workspace_parse",
  "sidepanel_dock",
  "reload_extension"
]);

function authorizationError(tool, reason) {
  return new ToolError(E.POLICY_DENIED, `AI action ${tool} requires the registered dispatcher policy before it can run.`, {
    hint: reason,
    details: { tool, effectState: "not_sent", stage: "authorization" }
  });
}

async function authorizeAiAction(ctx, tabId, { tool, args = {}, confirm = false } = {}) {
  const mapped = actionPolicy(tool, args);
  if (!mapped) {
    throw new ToolError(E.UNSUPPORTED, "This AI feature is not enabled until it has an explicit action and verification contract.", {
      details: { tool, featureId: Number(args?.featureId) || null, effectState: "not_sent", stage: "authorization" }
    });
  }
  if (typeof ctx?.policyRunner !== "function") throw authorizationError(tool, "Call this AI action through the registered tool dispatcher.");
  const actionArgs = { ...args, tabId, confirm: confirm === true };
  return ctx.policyRunner(tool, actionArgs, async () => {
    if (mapped.tool === tool) return true;
    return ctx.policyRunner(mapped.tool, { ...mapped.args, tabId, confirm: confirm === true }, async () => true);
  });
}

async function runAuthorizedAiAction(ctx, tabId, request, task) {
  const mapped = actionPolicy(request.tool, request.args || {});
  if (!mapped) {
    throw new ToolError(E.UNSUPPORTED, "This AI feature is not enabled until it has an explicit action and verification contract.", {
      details: { tool: request.tool, featureId: Number(request.args?.featureId) || null, effectState: "not_sent", stage: "authorization" }
    });
  }
  if (typeof ctx?.policyRunner !== "function") throw authorizationError(request.tool, "Call this AI action through the registered tool dispatcher.");
  const confirm = request.confirm === true;
  return ctx.policyRunner(request.tool, { ...(request.args || {}), tabId, confirm }, async () => {
    if (mapped.tool === request.tool) return task();
    return ctx.policyRunner(mapped.tool, { ...mapped.args, tabId, confirm }, task);
  });
}

export async function handleAiStudioEmulate(cdp, tabId, action, args = {}, ctx = {}) {
  const act = String(action || "").toLowerCase();
  if (!AI_STUDIO_EMULATE_ACTIONS.has(act)) return null;
  if (act === "reload_extension") {
    if (typeof chrome !== "undefined" && chrome?.runtime?.reload) {
      setTimeout(() => chrome.runtime.reload(), 120);
    }
    return { text: "Reloading extension", data: { ok: true, action: "reload_extension" } };
  }
  const id = Number(tabId);
  const sessionId = ctx.sessionId ?? null;
  const sendCdp = typeof cdp?.aiTransport === "function"
    ? cdp.aiTransport(id)
    : cdp && typeof cdp.send === "function"
    ? async (tid, method, params) => {
        if (typeof cdp.ensureAttached === "function") {
          await cdp.ensureAttached(tid).catch(() => {});
        }
        return cdp.send(tid, method, params, { sessionId });
      }
    : null;
  if (sendCdp && typeof cdp.sendToTarget === "function") sendCdp.toTarget = (tid, targetId, method, params) => cdp.sendToTarget(tid, targetId, method, params);

  if (act === "ai_config") {
    const res = args.provider || args.apiKey !== undefined || args.model || args.oauthConnected !== undefined
      ? await setAiConfig(args)
      : await getAiConfig({ includeRawKey: false });
    return {
      text: `AI Config: ${res.providerName} (${res.model}) [${res.authState}]`,
      data: { tabId: id, action: "ai_config", ...res }
    };
  }
  if (act === "ai_oauth_link") {
    const res = await linkAiAccountOAuth(args);
    return {
      text: `Linked OAuth Account: ${res.providerName} (${res.state})`,
      data: { tabId: id, action: "ai_oauth_link", ...res }
    };
  }
  if (act === "word_edit") {
    const res = await runAuthorizedAiAction(ctx, id, { tool: "chat_word_edit", args, confirm: args.confirm }, () => runWordEditSkill({ ...args, tabId: id, sendCdp }));
    return {
      text: `Word Co-Pilot (${res.operation}): ${res.fileName} [${res.editorType}]`,
      data: { tabId: id, action: "word_edit", ...res }
    };
  }
  if (act === "ppt_create") {
    const res = await runAuthorizedAiAction(ctx, id, { tool: "chat_ppt_create", args, confirm: args.confirm }, () => runPptCreateSkill({ ...args, tabId: id, sendCdp }));
    return {
      text: `PPT Studio (${res.operation}): ${res.slideCount} slides — ${res.topic}`,
      data: { tabId: id, action: "ppt_create", ...res }
    };
  }
  if (act === "web_read") {
    const res = await runWebReadSkill({ ...args, tabId: id, sendCdp });
    return {
      text: res.markdownSummary,
      data: { tabId: id, action: "web_read", ...res }
    };
  }
  if (act === "prompt_chain") {
    const authorizeMutation = (request) => authorizeAiAction(ctx, id, request);
    const res = await runAuthorizedAiAction(ctx, id, { tool: "chat_prompt_chain", args, confirm: args.confirm }, () => runPromptChainLoop({
      ...args, tabId: id, sendCdp, authorizeMutation, confirm: args.confirm === true, clientId: args.clientId || "default"
    }));
    return {
      text: `Completed ${res.totalSteps}-Prompt Chained Loop: ${res.finalOutput}`,
      data: { tabId: id, action: "prompt_chain", ...res }
    };
  }
  if (act === "tab_mentions") {
    const res = await searchTabMentions(args);
    return {
      text: `Tab mentions (${res.count})`,
      data: { tabId: id, action: "tab_mentions", ...res }
    };
  }
  if (act === "tab_group") {
    const res = await runTabGroupSkill(args);
    return {
      text: `Tab group suggestions: ${res.totalTabs} tabs in ${res.groupCount} groups (no tabs moved).`,
      data: { tabId: id, action: "tab_group", ...res }
    };
  }
  if (act === "email_compose") {
    const res = await runAuthorizedAiAction(ctx, id, { tool: "chat_email_compose", args, confirm: args.confirm }, () => runEmailComposeSkill({ ...args, tabId: id, sendCdp }));
    return {
      text: `Email Compose & Send (${res.targetType}): To=${res.recipient}, autoSent=${res.autoSent}`,
      data: { tabId: id, action: "email_compose", ...res }
    };
  }
  if (act === "captcha_verify") {
    const res = await runCaptchaVerifySkill({ ...args, tabId: id, sendCdp });
    return {
      text: `CAPTCHA Verifier (${res.challengeType}): detected=${res.detected}, verified=${res.verified}`,
      data: { tabId: id, action: "captcha_verify", ...res }
    };
  }
  if (act === "file_upload") {
    const selector = String(args.selector || "").trim();
    if (!selector) throw new ToolError(E.BAD_ARGS, "Choose one specific file input selector before uploading to the page.", {
      details: { effectState: "not_sent", stage: "validation", action: "upload_file", reason: "target_selector_required" }
    });
    const res = await runAuthorizedAiAction(ctx, id, { tool: "chat_page_file_upload", args: { ...args, selector }, confirm: args.confirm }, () => runFileUploadSkill({
      ...args,
      tabId: id,
      sendCdp,
      selector,
      injectToPage: true,
      requirePageUploadConfirmation: true,
      pageUploadConfirmed: args.confirm === true
    }));
    return {
      text: `File Upload (${res.fileName}): injectedToPage=${res.injectedToPage}`,
      data: { tabId: id, action: "file_upload", ...res }
    };
  }
  if (act === "model_switch") {
    const res = await runModelSwitchSkill(args);
    return {
      text: `Model Switch: ${res.providerName} (${res.model})`,
      data: { tabId: id, action: "model_switch", ...res }
    };
  }
  if (act === "agi_features") {
    const res = getAgiFeatureProposals();
    return {
      text: `AGI Features Matrix (${res.totalFeatures} features: ${res.activeCount} active, ${res.roadmapCount} roadmap)`,
      data: { tabId: id, action: "agi_features", ...res }
    };
  }
  if (act === "agi_feature_exec") {
    const authorizeMutation = (request) => authorizeAiAction(ctx, id, request);
    const res = await runUniversalAgiFeatureSkill({ ...args, tabId: id, sendCdp, authorizeMutation, confirm: args.confirm === true, clientId: args.clientId || "default" });
    return {
      text: `AGI Feature ${res.code} (${res.title}): ${res.summary}`,
      data: { tabId: id, action: "agi_feature_exec", ...res }
    };
  }
  if (act === "feature_tree") {
    const res = getProgressiveFeatureTree(args);
    return {
      text: `Progressive Feature Tree (Step ${res.step}, ${res.fidelityTier}): ${res.moduleId || "8 Macro-Modules"}`,
      data: { tabId: id, action: "feature_tree", ...res }
    };
  }
  if (act === "google_workspace_parse") {
    const parsed = parseGoogleWorkspaceUrl(args.url || "");
    return {
      text: parsed ? `Google Workspace ${parsed.docType} (${parsed.docId})` : "Not a Google Workspace URL",
      data: { tabId: id, action: "google_workspace_parse", workspace: parsed }
    };
  }
  if (act === "sidepanel_dock") {
    const res = await runSidePanelDockSkill({ ...args, tabId: id, sendCdp });
    return {
      text: `Side-Panel Dock (${res.mode}): mounted=${res.mounted}`,
      data: { tabId: id, action: "sidepanel_dock", ...res }
    };
  }
  if (act === "ai_chat") {
    if (args.subAction === "history") {
      const h = await getChatHistory();
      return { text: `Chat history (${h.count} turns)`, data: { tabId: id, action: "ai_chat", ...h } };
    }
    if (args.subAction === "clear") {
      const c = await clearChatHistory();
      return { text: "Chat history cleared", data: { tabId: id, action: "ai_chat", ...c } };
    }
    if (args.subAction === "stop") {
      const s = stopAiChat();
      return { text: "Chat stopped", data: { tabId: id, action: "ai_chat", ...s } };
    }
    const authorizeMutation = (request) => authorizeAiAction(ctx, id, request);
    const authorizeRead = () => {
      if (typeof ctx?.policyRunner !== "function") throw authorizationError("chat_context_read", "Call this AI action through the registered tool dispatcher.");
      return ctx.policyRunner("read_text", { tabId: id }, async () => true);
    };
    const res = await runAiChatTurn({ ...args, fileUploadSelector: args.fileUploadSelector || args.selector || "", tabId: id, sendCdp, authorizeMutation, authorizeRead, confirm: args.confirm === true });
    return {
      text: res.reply || res.error || "AI Chat turn completed",
      data: { tabId: id, action: "ai_chat", ...res }
    };
  }
  return null;
}
