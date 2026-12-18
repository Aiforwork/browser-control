// Prompt-chain + chat history (T7.4).
import { AGENT_RESPONSE_SCHEMA, callAiProvider, readStorage, writeStorage, AI_CHAT_HISTORY_KEY, AI_PROMPT_CHAIN_KEY } from "../ai-provider.mjs";
import { runWordEditSkill, runPptCreateSkill, runWebReadSkill } from "./office.mjs";
import { replaceAllContentOnTab, executeBrowserActionsOnTab } from "./automation.mjs";
import { aiState } from "./state.mjs";
import { chatRuntime } from "./chat-state.mjs";
import { E, ToolError } from "../errors.js";

let memoryPromptChains = [];

export async function runPromptChainLoop({
  initialPrompt = "Nâng cấp extension có thể chat, liên kết OAuth/API key, chỉnh sửa Word, tạo PPT, đọc Web theo kiến trúc Claude + Codex + Gemini",
  steps = 10,
  tabId = null,
  sendCdp = null,
  customFetch = null,
  turnId = chatRuntime.turnSequence,
  authorizeMutation = null,
  confirm = false,
  clientId = "extension_chat"
} = {}) {
  const totalSteps = Math.max(1, Math.min(20, Number(steps) || 10));
  const stageBlueprints = [
    { step: 1, role: "Reverse-Engineer Extensions & Root-Cause Audit", task: "Phân tích kiến trúc Claude, ChatGPT/Codex & Gemini; xác định nguyên nhân lỗi cross-tab Office Online và crash WAC iframe" },
    { step: 2, role: "Per-Tab Office Target Isolation", task: "Cô lập đích OOP-Iframe theo từng tab (corrid / wopiGuid / officeApp) giữa Word Online và PowerPoint Online" },
    { step: 3, role: "Gemini 3.5 Flash Structured JSON Router", task: "Thiết lập AGENT_RESPONSE_SCHEMA với gemini-3.5-flash (thinkingBudget: 0, lọc part.thought) để tách bạch reply và nội dung tài liệu" },
    { step: 4, role: "Direct Word Online Co-Pilot", task: "Nâng cấp replaceAllContentOnTab ghi trực tiếp wordContent.bodyText vào #WACViewPanel_EditingElement qua CDP Input" },
    { step: 5, role: "Crash-Free PowerPoint Online Slide Engine", task: "Đọc read-only các vùng giữ chỗ Title/Body trên PowerPoint Online và gõ nội dung slide qua CDP Input.insertText không gây crash" },
    { step: 6, role: "Universal Web DOM Automation", task: "Mở rộng executeBrowserActionsOnTab hỗ trợ click, fill, press_key (Enter/submit), scroll, navigate trên mọi trang web" },
    { step: 7, role: "Non-Obscuring Left Side-Panel Layout Shift", task: "Dịch chuyển đồng bộ html, body và iframe[id^='WacFrame'], #office_frame, #form1 sang phải 340px kèm sự kiện window.resize" },
    { step: 8, role: "Single-Surface Popup-to-Sidepanel Handoff", task: "Tự động đóng Popup khi ghim bảng Chat AI bên trái để không bao giờ xuất hiện 2 khung chat chồng chéo" },
    { step: 9, role: "Autonomous Self-Healing QA & Mistake Ledger", task: "Kiểm증 thực tế trên Word Online, PowerPoint Online, Google Search và ghi nhận lỗi vào LESSONS-LEARNED.md" },
    { step: 10, role: "Final Verification & Release", task: "Tổng hợp kết quả đầu-cuối từ chuỗi 10 Prompt (Output n -> Input n+1) và xuất bản gói kết quả hoàn chỉnh" }
  ];

  const chain = [];
  let previousOutput = String(initialPrompt || "").trim();

  const isTurnActive = () => chatRuntime.activeStopped !== true && Number(chatRuntime.turnSequence) === Number(turnId);
  const stoppedResult = () => ({ ok: false, stopped: true, totalSteps: chain.length, initialPrompt, chain, finalOutput: previousOutput });

  // The chain edits Word at step 6 and creates a deck at step 7. Preflight
  // every planned write before provider calls or earlier chain effects begin.
  if (totalSteps >= 6 && typeof authorizeMutation !== "function") {
    throw new ToolError(E.POLICY_DENIED, "Prompt chains that write to Office require a policy authorizer before starting.", {
      details: { tabId, steps: totalSteps, effectState: "not_sent", stage: "authorization" }
    });
  }
  if (typeof authorizeMutation === "function" && totalSteps >= 6) {
    await authorizeMutation({ tabId, clientId, tool: "chat_word_edit", args: { operation: "write" }, confirm: confirm === true });
    if (!isTurnActive()) return stoppedResult();
    if (totalSteps >= 7) {
      await authorizeMutation({ tabId, clientId, tool: "chat_ppt_create", args: { operation: "create_deck" }, confirm: confirm === true });
      if (!isTurnActive()) return stoppedResult();
    }
  }

  for (let n = 1; n <= totalSteps; n++) {
    if (!isTurnActive()) return stoppedResult();
    const bp = stageBlueprints[(n - 1) % stageBlueprints.length];
    const promptN = `[Prompt ${n}/${totalSteps} • ${bp.role}] Nhiệm vụ: ${bp.task} | Input từ bước ${n - 1}: ${previousOutput.slice(0, 500)}`;

    let stageArtifactSummary = "";
    if (n === 5) {
      const webRes = await runWebReadSkill({ tabId, sendCdp, mode: "summary" });
      if (!isTurnActive()) return stoppedResult();
      stageArtifactSummary = `WebRead(${webRes.title}, ${webRes.wordCount} words, app=${webRes.officeApp || "web"})`;
    } else if (n === 6) {
      if (typeof authorizeMutation === "function") await authorizeMutation({ tabId, clientId, tool: "chat_word_edit", args: { operation: "write" }, confirm: confirm === true });
      if (!isTurnActive()) return stoppedResult();
      const wordRes = await runWordEditSkill({
        tabId,
        sendCdp,
        operation: "write",
        title: `Word-Step-${n}`,
        content: previousOutput
      });
      if (!isTurnActive()) return stoppedResult();
      stageArtifactSummary = `WordEdit(${wordRes.fileName}, ${wordRes.editorType})`;
    } else if (n === 7) {
      if (typeof authorizeMutation === "function") await authorizeMutation({ tabId, clientId, tool: "chat_ppt_create", args: { operation: "create_deck" }, confirm: confirm === true });
      if (!isTurnActive()) return stoppedResult();
      const pptRes = await runPptCreateSkill({
        tabId,
        sendCdp,
        operation: "create_deck",
        topic: `Slide-Deck-Step-${n}`
      });
      if (!isTurnActive()) return stoppedResult();
      stageArtifactSummary = `PptCreate(${pptRes.slideCount} slides, target=${pptRes.targetType || "web"})`;
    } else {
      const aiStep = await callAiProvider({
        prompt: promptN,
        contextText: previousOutput,
        customFetch
      });
      if (!isTurnActive()) return stoppedResult();
      stageArtifactSummary = aiStep.reply.slice(0, 240);
    }

    const outputN = `Output_${n}[${bp.role}]: Hoàn thành "${bp.task}" -> ${stageArtifactSummary} (Kế thừa từ bước ${n - 1})`;
    chain.push({
      step: n,
      role: bp.role,
      inputFromPrevious: previousOutput,
      prompt: promptN,
      output: outputN,
      completedAt: Date.now()
    });
    // Explicitly feed Output of Prompt n as Input of Prompt n+1
    previousOutput = outputN;
  }

  memoryPromptChains = chain;
  await writeStorage(AI_PROMPT_CHAIN_KEY, chain);

  return {
    ok: true,
    totalSteps,
    initialPrompt,
    finalOutput: previousOutput,
    chain
  };
}

export async function getChatHistory() {
  const stored = await readStorage(AI_CHAT_HISTORY_KEY, null);
  if (Array.isArray(stored)) {
    aiState.chatHistory = stored;
  }
  return {
    ok: true,
    count: aiState.chatHistory.length,
    messages: aiState.chatHistory
  };
}

export async function clearChatHistory() {
  aiState.chatHistory = [];
  await writeStorage(AI_CHAT_HISTORY_KEY, []);
  return { ok: true, cleared: true, count: 0 };
}

export function stopAiChat() {
  chatRuntime.activeStopped = true;
  chatRuntime.turnSequence = (Number(chatRuntime.turnSequence) || 0) + 1;
  return { ok: true, stopped: true };
}

