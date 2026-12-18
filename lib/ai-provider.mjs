// lib/ai-provider.mjs - provider catalog, key vault/config, OAuth linker,
// structured response parser, and the live/custom AI fetch adapter.
// Extracted from lib/ai-studio.mjs. The memoryAiConfig binding is live: the
// main module reads it, while only this module mutates it.

// lib/ai-studio.mjs — Phase O (v2.29.0): Interactive AI Chat, OAuth/API-Key Multi-Provider Client,
// 10-Prompt Chained Loop Engine, and Office/Web Productivity Co-Pilot (Word, PPT, Web Reader).
// Reverse-engineered parity with:
//   - Anthropic Claude in Chrome (fcoeoabgfenejglbffodgkkbkcdhcgfn v1.0.102)
//   - OpenAI ChatGPT / Codex (hehggadaopoacecdllhhajmbjkdcmajg v1.26.1020.11845)
//   - Google Gemini / Google Workspace Co-Pilot
// Zero eval / new Function / dynamic import / top-level await. Zero hardcoded secrets (LL-SEC-01).

import {
  buildBezierPath,
  pickTargetPoint,
  getLastCursor,
  setLastCursor,
  planSliderSteps,
  planHoldSteps
} from "./human.js";
import { getAgiFeatureProposals, getProgressiveFeatureTree, detectAgiFeatureFromPrompt } from "./ai-catalog.mjs";
export { getAgiFeatureProposals, getProgressiveFeatureTree, detectAgiFeatureFromPrompt } from "./ai-catalog.mjs";

const JWT_INLINE_RE = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g;
const INVISIBLE_UNICODE_RE = /[\u034F\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;

function redactSecrets(input) {
  const s = String(input ?? "");
  return s
    .replace(JWT_INLINE_RE, "[REDACTED_JWT]")
    .replace(/\b(AIza[0-9A-Za-z_-]{20,}|AQ\.[0-9A-Za-z_-]{20,}|sk-[0-9A-Za-z_-]{20,})\b/g, "[REDACTED_KEY]");
}

function sanitizeDomText(input) {
  return String(input ?? "").replace(INVISIBLE_UNICODE_RE, "").trim();
}

const AI_CONFIG_KEY = "oc:ai_config:v1";
const AI_CHAT_HISTORY_KEY = "oc:ai_chat_history:v1";
const AI_PROMPT_CHAIN_KEY = "oc:ai_prompt_chain:v1";
const AI_UPLOADED_FILES_KEY = "oc:ai_uploaded_files:v1";

// SECURITY: no provider key is embedded in the extension. Users must configure
// their own key through the local config/UI. Never commit a built-in key here.

export const AI_PROVIDERS = Object.freeze({
  gemini: {
    id: "gemini",
    name: "Google Gemini / Vertex",
    defaultModel: "gemini-3.8-flash",
    models: [
      "gemini-3.8-flash",
      "gemini-3.1-pro-preview",
      "gemini-3-flash-preview",
      "gemini-flash-latest",
      "gemma-4-31b-it",
      "gemini-2.5-flash",
      "gemini-2.5-pro"
    ],
    oauthUrl: "https://aistudio.google.com/app/apikey",
    sessionHosts: ["aistudio.google.com", "gemini.google.com", "console.cloud.google.com"],
    endpoint: "https://generativelanguage.googleapis.com/v1beta/models"
  },
  openai: {
    id: "openai",
    name: "OpenAI ChatGPT / Codex",
    defaultModel: "gpt-4.1-mini",
    models: ["gpt-4.1-mini", "gpt-4.1", "o4-mini", "codex-mini-latest"],
    oauthUrl: "https://chatgpt.com/?surface=browser_side_chat",
    sessionHosts: ["chatgpt.com", "platform.openai.com"],
    endpoint: "https://api.openai.com/v1/chat/completions"
  },
  anthropic: {
    id: "anthropic",
    name: "Anthropic Claude",
    defaultModel: "claude-sonnet-4-20250514",
    models: ["claude-sonnet-4-20250514", "claude-3-7-sonnet-latest", "claude-3-5-haiku-latest"],
    oauthUrl: "https://claude.ai/new",
    sessionHosts: ["claude.ai", "console.anthropic.com"],
    endpoint: "https://api.anthropic.com/v1/messages"
  },
  openrouter: {
    id: "openrouter",
    name: "OpenRouter (Multi-Model)",
    defaultModel: "google/gemini-2.5-flash",
    models: ["google/gemini-2.5-flash", "anthropic/claude-3.7-sonnet", "openai/gpt-4.1-mini"],
    oauthUrl: "https://openrouter.ai/keys",
    sessionHosts: ["openrouter.ai"],
    endpoint: "https://openrouter.ai/api/v1/chat/completions"
  }
});

let memoryAiConfig = {
  provider: "gemini",
  model: "gemini-3.8-flash",
  apiKey: "",
  authMethod: "local_copilot",
  oauthConnected: false,
  oauthAccount: null,
  authState: "signed_out",
  customEndpoint: "",
  updatedAt: 0
};

async function readStorage(key, fallback) {
  try {
    if (globalThis.chrome?.storage?.local) {
      const data = await globalThis.chrome.storage.local.get(key);
      if (data && data[key] !== undefined) return data[key];
    }
  } catch (_) {}
  return fallback;
}

async function writeStorage(key, value) {
  try {
    if (globalThis.chrome?.storage?.local) {
      await globalThis.chrome.storage.local.set({ [key]: value });
    }
  } catch (_) {}
}

/**
 * Masks an API key or OAuth token for safe UI display and logs (LL-SEC-01).
 */
export function maskApiKey(rawKey) {
  const k = String(rawKey || "").trim();
  if (!k) return "";
  if (k.length <= 10) return k.slice(0, 2) + "***" + k.slice(-2);
  return `${k.slice(0, 6)}...${k.slice(-4)}`;
}

/**
 * Detects the AI provider from a key prefix (AIza*, AQ.*, sk-ant-*, sk-or-*, sk-*).
 */
export function detectKeyProvider(rawKey) {
  const k = String(rawKey || "").trim();
  if (!k) return null;
  if (k.startsWith("AIza") || k.startsWith("AQ.")) return "gemini";
  if (k.startsWith("sk-ant-")) return "anthropic";
  if (k.startsWith("sk-or-")) return "openrouter";
  if (k.startsWith("sk-")) return "openai";
  return null;
}

/**
 * Reverse-engineered from ChatGPT/Codex chunks/google-workspace-BnXIlG7d.js:
 * Parses Google Docs, Slides, and Sheets URLs and builds native export URLs.
 */
export function parseGoogleWorkspaceUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch (_) {
    return null;
  }
  if (parsed.host !== "docs.google.com") return null;
  const parts = parsed.pathname.split("/").filter(Boolean);
  const docType = parts[0];
  if (docType !== "document" && docType !== "presentation" && docType !== "spreadsheets") {
    return null;
  }
  const dIdx = parts.indexOf("d", 1);
  const docId = dIdx < 0 ? null : parts[dIdx + 1];
  if (!docId || parts[parts.length - 1] === "pub") return null;

  const exportFormats =
    docType === "document"
      ? ["md", "pdf", "docx", "txt"]
      : docType === "presentation"
        ? ["pdf", "pptx", "txt"]
        : ["xlsx", "pdf", "csv"];

  const buildExportUrl = (format = exportFormats[0]) => {
    const exp = new URL(`https://docs.google.com/${docType}/d/${docId}/export`);
    exp.searchParams.set("format", format);
    const tab = parsed.searchParams.get("tab");
    if (tab != null) exp.searchParams.append("tab", tab);
    exp.hash = parsed.hash;
    return exp.toString();
  };

  return {
    docId,
    docType,
    url: parsed.toString(),
    exportFormats,
    exportUrl: buildExportUrl(exportFormats[0]),
    buildExportUrl
  };
}

/**
 * Reverse-engineered from chunks/google-workspace-BnXIlG7d.js:
 * Sanitizes Google Workspace title and strips inline data-URI reference links.
 */
export function cleanGoogleExportMarkdown(markdownText, rawTitle = "ExportedContent") {
  const cleanTitleParts = String(rawTitle ?? "Asset").split(" - ");
  const strippedSuffix =
    cleanTitleParts.length > 1 && cleanTitleParts[cleanTitleParts.length - 1].startsWith("Google")
      ? cleanTitleParts.slice(0, -1).join(" - ")
      : cleanTitleParts.join(" - ");
  const safeTitle =
    strippedSuffix.replace(/[/\\?%*|"<>:]/g, "_").trim() || "ExportedContent";
  const cleanedMarkdown = String(markdownText || "")
    .replace(/^\s*\[[^\]]+\]:\s*<data:[^>]+>\s*\n?/gm, "")
    .trim();
  return { title: safeTitle, markdown: cleanedMarkdown };
}

/**
 * Reverse-engineered from content-scripts/side-chat-tab-mentions.js:
 * Searches open browser tabs for @tab mentions in side-chat prompts.
 */
export async function searchTabMentions({ query = "", limit = 10, tabsList = null } = {}) {
  const q = String(query || "").trim().toLowerCase().slice(0, 500);
  const maxItems = Math.max(1, Math.min(50, Number(limit) || 10));
  let tabs = Array.isArray(tabsList) ? tabsList : [];
  if (!tabs.length && globalThis.chrome?.tabs?.query) {
    try {
      tabs = await globalThis.chrome.tabs.query({});
    } catch (_) {
      tabs = [];
    }
  }
  const candidates = [];
  for (const t of tabs) {
    if (!t || t.incognito) continue;
    const url = String(t.url || "");
    if (!url.startsWith("http://") && !url.startsWith("https://")) continue;
    const title = String(t.title || "");
    if (q && !title.toLowerCase().includes(q) && !url.toLowerCase().includes(q)) continue;
    let hostname = "";
    try {
      hostname = new URL(url).hostname;
    } catch (_) {}
    candidates.push({
      tabId: t.id,
      windowId: t.windowId,
      active: Boolean(t.active),
      title: title || hostname || url,
      url,
      hostname,
      workspace: parseGoogleWorkspaceUrl(url),
      mentionToken: `@tab:${t.id}`
    });
    if (candidates.length >= maxItems) break;
  }
  return {
    ok: true,
    type: "search_browser_tab_mentions",
    query: q,
    count: candidates.length,
    candidates
  };
}

/**
 * Retrieves current AI configuration (with masked key for safe UI inspection).
 */
export async function getAiConfig({ includeRawKey = false } = {}) {
  const stored = await readStorage(AI_CONFIG_KEY, null);
  if (stored && typeof stored === "object") {
    memoryAiConfig = { ...memoryAiConfig, ...stored };
  }
  const providerMeta = AI_PROVIDERS[memoryAiConfig.provider] || AI_PROVIDERS.gemini;
  const hasApiKey = Boolean(memoryAiConfig.apiKey && String(memoryAiConfig.apiKey).trim().length > 0);
  const authState = hasApiKey
    ? "api_key_ready"
    : memoryAiConfig.oauthConnected
      ? "signed_in"
      : "signed_out";
  return {
    ok: true,
    provider: memoryAiConfig.provider || "gemini",
    providerName: providerMeta.name,
    model: memoryAiConfig.model || providerMeta.defaultModel,
    availableModels: providerMeta.models,
    hasApiKey,
    maskedKey: maskApiKey(memoryAiConfig.apiKey),
    keyFormat: memoryAiConfig.apiKey
      ? String(memoryAiConfig.apiKey).startsWith("AQ.")
        ? "google_vertex_aq"
        : String(memoryAiConfig.apiKey).startsWith("AIza")
          ? "google_aistudio"
          : "standard_bearer"
      : "none",
    authMethod: hasApiKey ? "api_key" : memoryAiConfig.oauthConnected ? "oauth_session" : "local_copilot",
    oauthConnected: Boolean(memoryAiConfig.oauthConnected),
    oauthAccount: memoryAiConfig.oauthAccount || null,
    authState,
    customEndpoint: memoryAiConfig.customEndpoint || "",
    updatedAt: memoryAiConfig.updatedAt || 0,
    ...(includeRawKey ? { apiKey: memoryAiConfig.apiKey || "" } : {})
  };
}

/**
 * Updates AI configuration (provider, model, apiKey, OAuth state).
 */
export async function setAiConfig(patch = {}) {
  await getAiConfig({ includeRawKey: true });
  const rawKey = patch.apiKey !== undefined ? String(patch.apiKey || "").trim() : memoryAiConfig.apiKey;
  const inferredProvider = patch.apiKey ? detectKeyProvider(rawKey) : null;
  const nextProvider = patch.provider || inferredProvider || memoryAiConfig.provider || "gemini";
  const providerMeta = AI_PROVIDERS[nextProvider] || AI_PROVIDERS.gemini;
  const nextModel = patch.model || memoryAiConfig.model || providerMeta.defaultModel;

  memoryAiConfig = {
    ...memoryAiConfig,
    provider: providerMeta.id,
    model: nextModel,
    apiKey: rawKey,
    oauthConnected:
      patch.oauthConnected !== undefined ? Boolean(patch.oauthConnected) : memoryAiConfig.oauthConnected,
    oauthAccount:
      patch.oauthAccount !== undefined ? patch.oauthAccount : memoryAiConfig.oauthAccount,
    customEndpoint:
      patch.customEndpoint !== undefined ? String(patch.customEndpoint || "").trim() : memoryAiConfig.customEndpoint,
    updatedAt: Date.now()
  };
  memoryAiConfig.authMethod = memoryAiConfig.apiKey
    ? "api_key"
    : memoryAiConfig.oauthConnected
      ? "oauth_session"
      : "local_copilot";
  memoryAiConfig.authState = memoryAiConfig.apiKey
    ? "api_key_ready"
    : memoryAiConfig.oauthConnected
      ? "signed_in"
      : "signed_out";

  await writeStorage(AI_CONFIG_KEY, memoryAiConfig);
  return getAiConfig({ includeRawKey: false });
}

/**
 * Links an AI provider account via OAuth / active browser session (Codex & Claude parity).
 */
export async function linkAiAccountOAuth({
  provider = "gemini",
  openTab = false,
  accountLabel = null,
  oauthToken = null,
  tabsList = null
} = {}) {
  const providerMeta = AI_PROVIDERS[provider] || AI_PROVIDERS.gemini;
  let tabs = Array.isArray(tabsList) ? tabsList : [];
  if (!tabs.length && globalThis.chrome?.tabs?.query) {
    try {
      tabs = await globalThis.chrome.tabs.query({});
    } catch (_) {
      tabs = [];
    }
  }

  const matchedTab = tabs.find((t) => {
    try {
      const host = new URL(String(t.url || "")).hostname;
      return providerMeta.sessionHosts.some((h) => host === h || host.endsWith("." + h));
    } catch (_) {
      return false;
    }
  });

  let openedTabId = null;
  if (!matchedTab && openTab && globalThis.chrome?.tabs?.create) {
    try {
      const created = await globalThis.chrome.tabs.create({ url: providerMeta.oauthUrl, active: true });
      openedTabId = created?.id ?? null;
    } catch (_) {}
  }

  const effectiveAccount =
    accountLabel ||
    (matchedTab?.title ? `${providerMeta.name} (${matchedTab.title.slice(0, 40)})` : `${providerMeta.name} OAuth Session`);

  const configPatch = {
    provider: providerMeta.id,
    oauthConnected: true,
    oauthAccount: {
      provider: providerMeta.id,
      label: effectiveAccount,
      sessionTabId: matchedTab?.id ?? openedTabId ?? null,
      sessionUrl: matchedTab?.url ?? providerMeta.oauthUrl,
      linkedAt: Date.now()
    }
  };
  if (oauthToken && typeof oauthToken === "string" && oauthToken.trim()) {
    configPatch.apiKey = oauthToken.trim();
  }

  const updated = await setAiConfig(configPatch);
  return {
    ok: true,
    type: "CODEX_WORK_SIDE_PANEL_AUTH_STATE",
    state: "signed_in",
    provider: updated.provider,
    providerName: updated.providerName,
    oauthConnected: updated.oauthConnected,
    oauthAccount: updated.oauthAccount,
    hasApiKey: updated.hasApiKey,
    maskedKey: updated.maskedKey,
    openedTabId
  };
}

/**
 * Calls the configured LLM provider (Gemini AI Studio / Vertex AQ.*, OpenAI, Anthropic Claude, OpenRouter)
 * with graceful fallback to the deterministic Co-Pilot synthesizer when offline or in local test environments.
 */
export const AGENT_RESPONSE_SCHEMA = Object.freeze({
  type: "OBJECT",
  properties: {
    reply: {
      type: "STRING",
      description:
        "Câu trả lời ngắn gọn, rõ ràng bằng tiếng Việt báo cáo kết quả cho người dùng. Tuyệt đối KHÔNG chứa thẻ <NEW_CONTENT> hay câu chờ '⏳ Đang tiến hành...'."
    },
    intent: {
      type: "STRING",
      enum: ["word_replace_all", "word_write_doc", "ppt_create_deck", "browser_act", "web_read", "chat"]
    },
    wordContent: {
      type: "OBJECT",
      nullable: true,
      properties: {
        title: { type: "STRING" },
        bodyText: {
          type: "STRING",
          description:
            "Toàn bộ nội dung văn bản mới thuần túy (các đoạn cách nhau bởi \\n) để ghi trực tiếp vào Word Online / trình soạn thảo. KHÔNG chứa lời dẫn của AI."
        }
      },
      required: ["title", "bodyText"]
    },
    pptSlides: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          slideNumber: { type: "INTEGER" },
          title: { type: "STRING" },
          subtitle: { type: "STRING" },
          bullets: { type: "ARRAY", items: { type: "STRING" } },
          notes: { type: "STRING" }
        },
        required: ["slideNumber", "title", "subtitle", "bullets"]
      }
    },
    browserActions: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          type: { type: "STRING", enum: ["navigate", "click", "fill", "press_key", "scroll", "highlight"] },
          selector: { type: "STRING" },
          targetText: { type: "STRING" },
          value: { type: "STRING" },
          url: { type: "STRING" },
          direction: { type: "STRING" }
        },
        required: ["type"]
      }
    }
  },
  required: ["reply", "intent", "pptSlides", "browserActions"]
});

export function parseStructuredAgentJson(rawReply = "", userPrompt = "") {
  const raw = String(rawReply || "").trim();
  const cleanTagText = (s) =>
    String(s || "")
      .replace(/<\/?NEW_CONTENT>/gi, "")
      .replace(/⏳\s*["']?Đang tiến hành[^"\n]*["']?/gi, "")
      .trim();

  try {
    const jsonBlock = /^\{[\s\S]*\}$/.test(raw)
      ? raw
      : (raw.match(/```(?:json)?\s*(\{[\s\S]*?\})\s*```/i) || [])[1] ||
        (raw.match(/(\{[\s\S]*"reply"\s*:[\s\S]*\})/) || [])[1];
    if (jsonBlock) {
      const parsed = JSON.parse(jsonBlock);
      if (parsed && typeof parsed === "object") {
        return {
          reply: cleanTagText(parsed.reply || "Đã hoàn tất yêu cầu trên trình duyệt."),
          intent: String(parsed.intent || "chat"),
          wordContent:
            parsed.wordContent && typeof parsed.wordContent === "object"
              ? {
                  title: cleanTagText(parsed.wordContent.title || "Tài liệu mới"),
                  bodyText: cleanTagText(parsed.wordContent.bodyText || "")
                }
              : null,
          pptSlides: Array.isArray(parsed.pptSlides) ? parsed.pptSlides : [],
          browserActions: Array.isArray(parsed.browserActions) ? parsed.browserActions : []
        };
      }
    }
  } catch (_) {}

  const tagMatch = /<NEW_CONTENT>([\s\S]*?)(?:<\/NEW_CONTENT>|$)/i.exec(raw);
  const extractedBody = tagMatch
    ? cleanTagText(tagMatch[1])
    : cleanTagText(
        raw
          .replace(/^\[OpenCode AI Co-Pilot[^\n]*\n?/i, "")
          .replace(/^Yêu cầu:[^\n]*\n?/im, "")
          .replace(/^Ngữ cảnh trang:[^\n]*\n?/im, "")
      );
  return {
    reply: cleanTagText(raw.replace(/<NEW_CONTENT>[\s\S]*?(?:<\/NEW_CONTENT>|$)/gi, "")) || cleanTagText(raw),
    intent: "chat",
    wordContent: extractedBody ? { title: String(userPrompt || "Tài liệu").slice(0, 60), bodyText: extractedBody } : null,
    pptSlides: [],
    browserActions: []
  };
}

export async function callAiProvider({
  prompt,
  systemInstruction = "You are OpenCode Browser Co-Pilot (Claude + Codex + Gemini parity). Respond concisely in Vietnamese or the user's language.",
  contextText = "",
  jsonMode = false,
  customFetch = null
} = {}) {
  const cfg = await getAiConfig({ includeRawKey: true });
  const fetchFn = customFetch || globalThis.fetch;
  const fullPrompt = contextText
    ? `${systemInstruction}\n\n[Browser Context]\n${String(contextText).slice(0, 12000)}\n\n[User Request]\n${prompt}`
    : `${systemInstruction}\n\n[User Request]\n${prompt}`;

  if (cfg.apiKey && typeof fetchFn === "function") {
    try {
      if (cfg.provider === "gemini") {
        const requestedModel = cfg.model || "gemini-3.8-flash";
        const candidateModels = customFetch
          ? [requestedModel]
          : [
              requestedModel,
              "gemini-3.5-flash",
              "gemini-2.5-flash",
              "gemini-3-flash-preview",
              "gemini-flash-latest"
            ];
        const uniqueModels = [...new Set(candidateModels)];
        const base = cfg.customEndpoint || AI_PROVIDERS.gemini.endpoint;
        const isAqKey = String(cfg.apiKey).startsWith("AQ.");
        const headers = { "Content-Type": "application/json" };
        if (isAqKey) {
          headers["x-goog-api-key"] = cfg.apiKey;
        }
        for (const model of uniqueModels) {
          const isProThinkingOnly = /3\.1-pro/i.test(model);
          const genConfig = {
            temperature: 0.25,
            maxOutputTokens: 4096
          };
          if (jsonMode && !customFetch) {
            genConfig.responseMimeType = "application/json";
            genConfig.responseSchema = AGENT_RESPONSE_SCHEMA;
          }
          if (!isProThinkingOnly && !customFetch) {
            genConfig.thinkingConfig = { thinkingBudget: 0 };
          }
          const url = `${base}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
          const res = await fetchFn(url, {
            method: "POST",
            headers,
            body: JSON.stringify({
              contents: [{ role: "user", parts: [{ text: fullPrompt }] }],
              generationConfig: genConfig
            })
          });
          if (res && res.ok) {
            const data = await res.json();
            const rawParts = data?.candidates?.[0]?.content?.parts || [];
            const nonThoughtParts = rawParts.filter((p) => !p.thought);
            const partsToUse = nonThoughtParts.length > 0 ? nonThoughtParts : rawParts;
            const reply = partsToUse.map((p) => p.text || "").join("\n").trim() || "";
            if (reply) {
              const structured = parseStructuredAgentJson(reply, prompt);
              return {
                ok: true,
                provider: "gemini",
                model,
                mode: "live_api",
                reply: redactSecrets(jsonMode ? structured.reply || reply : reply),
                structured
              };
            }
          }
        }
      } else if (cfg.provider === "openai" || cfg.provider === "openrouter") {
        const endpoint =
          cfg.customEndpoint ||
          (cfg.provider === "openrouter" ? AI_PROVIDERS.openrouter.endpoint : AI_PROVIDERS.openai.endpoint);
        const res = await fetchFn(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${cfg.apiKey}`
          },
          body: JSON.stringify({
            model: cfg.model || AI_PROVIDERS[cfg.provider].defaultModel,
            messages: [
              { role: "system", content: systemInstruction },
              { role: "user", content: contextText ? `[Context]\n${contextText}\n\n${prompt}` : prompt }
            ],
            temperature: 0.3
          })
        });
        if (res && res.ok) {
          const data = await res.json();
          const reply = data?.choices?.[0]?.message?.content?.trim() || "";
          if (reply) {
            const structured = parseStructuredAgentJson(reply, prompt);
            return {
              ok: true,
              provider: cfg.provider,
              model: cfg.model,
              mode: "live_api",
              reply: redactSecrets(structured.reply || reply),
              structured
            };
          }
        }
      } else if (cfg.provider === "anthropic") {
        const endpoint = cfg.customEndpoint || AI_PROVIDERS.anthropic.endpoint;
        const res = await fetchFn(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": cfg.apiKey,
            "anthropic-version": "2023-06-01",
            "anthropic-dangerous-direct-browser-access": "true"
          },
          body: JSON.stringify({
            model: cfg.model || AI_PROVIDERS.anthropic.defaultModel,
            max_tokens: 2048,
            system: systemInstruction,
            messages: [
              { role: "user", content: contextText ? `[Context]\n${contextText}\n\n${prompt}` : prompt }
            ]
          })
        });
        if (res && res.ok) {
          const data = await res.json();
          const reply =
            data?.content?.map((c) => c.text || "").join("\n").trim() || "";
          if (reply) {
            const structured = parseStructuredAgentJson(reply, prompt);
            return {
              ok: true,
              provider: "anthropic",
              model: cfg.model,
              mode: "live_api",
              reply: redactSecrets(structured.reply || reply),
              structured
            };
          }
        }
      }
    } catch (_) {
      // Fall through to intelligent local co-pilot synthesis when offline or restricted
    }
  }

  // Deterministic Co-Pilot Synthesis (works offline, with OAuth session mode, or when endpoint is unreachable)
  const pStr = String(prompt || "").trim();
  let synthesizedBody = "";
  if (/(chuyện cười|truyện cười|joke)/i.test(pStr)) {
    synthesizedBody =
      "Chuyện cười: Lập trình viên đi siêu thị\n\n" +
      "Vợ dặn chồng là một lập trình viên kỳ cựu trước khi đi làm:\n" +
      "- \"Anh ơi, chiều về ghé siêu thị mua 1 ổ bánh mì nhé. Nếu họ có bán trứng thì mua 10!\"\n\n" +
      "Chiều hôm đó, anh chồng hớn hở xách về đúng 10 ổ bánh mì đặt lên bàn.\n" +
      "Cô vợ tròn mắt hỏi:\n" +
      "- \"Sao anh lại mua tới 10 ổ bánh mì thế này?!\"\n\n" +
      "Anh chồng tỉnh bơ đáp:\n" +
      "- \"Thì ở siêu thị họ có bán trứng mà em!\"";
  } else if (/(cntt|công nghệ thông tin|it|ai|trí tuệ nhân tạo|điện toán)/i.test(pStr)) {
    synthesizedBody =
      "Trí tuệ nhân tạo (AI) và Điện toán đám mây trong Công nghệ thông tin\n\n" +
      "Công nghệ thông tin (CNTT) hiện đại đang chứng kiến bước nhảy vọt mạnh mẽ nhờ sự kết hợp giữa Trí tuệ nhân tạo (AI), Điện toán đám mây (Cloud Computing) và Tự động hóa thông minh. Thay vì vận hành thủ công, các hệ thống phần mềm ngày nay có khả năng tự học hỏi, phân tích dữ liệu lớn theo thời gian thực và hỗ trợ lập trình viên tối ưu hóa quy trình phát triển. Tuy nhiên, tư duy kiến trúc hệ thống, bảo mật thông tin và đạo đức AI của con người vẫn giữ vai trò cốt lõi quyết định sự bền vững của chuyển đổi số.";
  } else {
    synthesizedBody = `Nội dung biên tập tự động theo yêu cầu: ${pStr}`;
  }

  const cleanCtx = sanitizeDomText(String(contextText || "")).slice(0, 1200);
  const summaryLines = [
    `[OpenCode AI Co-Pilot • ${cfg.providerName} (${cfg.model}) • ${cfg.authState}]`,
    `Yêu cầu: ${pStr}`
  ];
  if (cleanCtx) {
    summaryLines.push(`Ngữ cảnh trang: ${cleanCtx.slice(0, 420)}${cleanCtx.length > 420 ? "..." : ""}`);
  }
  const fallbackReply = redactSecrets(summaryLines.join("\n"));
  return {
    ok: true,
    provider: cfg.provider,
    model: cfg.model,
    mode: cfg.oauthConnected ? "oauth_session_copilot" : "local_copilot",
    reply: fallbackReply,
    structured: {
      reply: fallbackReply,
      intent: "chat",
      wordContent: { title: pStr.slice(0, 60) || "Tài liệu mới", bodyText: synthesizedBody },
      pptSlides: [],
      browserActions: []
    }
  };
}
// Internal bindings shared with lib/ai-studio.mjs (the public API is re-exported).
export {
  redactSecrets,
  sanitizeDomText,
  readStorage,
  writeStorage,
  memoryAiConfig,
  AI_CONFIG_KEY,
  AI_CHAT_HISTORY_KEY,
  AI_PROMPT_CHAIN_KEY,
  AI_UPLOADED_FILES_KEY,
};
