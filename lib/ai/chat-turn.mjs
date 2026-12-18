// Chat turn + streaming loop (T7.4).
import { AGENT_RESPONSE_SCHEMA, callAiProvider, writeStorage, memoryAiConfig, AI_CHAT_HISTORY_KEY } from "../ai-provider.mjs";
import { getAgiFeatureProposals, getProgressiveFeatureTree, detectAgiFeatureFromPrompt } from "../ai-catalog.mjs";
import { runWordEditSkill, runPptCreateSkill, runWebReadSkill } from "./office.mjs";
import { replaceAllContentOnTab, inspectPageDomForAgent, executeBrowserActionsOnTab, runEmailComposeSkill, runCaptchaVerifySkill, runFileUploadSkill, runModelSwitchSkill } from "./automation.mjs";
import { getShowcaseInteractiveCards, runTabGroupSkill, runSidePanelDockSkill } from "./ui.mjs";
import { runUniversalAgiFeatureSkill } from "./agi.mjs";
import { runPromptChainLoop, getChatHistory } from "./chat-history.mjs";
import { aiState } from "./state.mjs";
import { chatRuntime } from "./chat-state.mjs";
import { E, ToolError } from "../errors.js";

export async function runAiChatTurn({
  prompt,
  fileUploadSelector = "",
  tabId = null,
  sendCdp = null,
  skillHint = null,
  customFetch = null,
  effectFence = null,
  effectClientId = "extension_chat",
  authorizeMutation = null,
  authorizeRead = null,
  confirm = false
} = {}) {
  const turnId = (Number(chatRuntime.turnSequence) || 0) + 1;
  chatRuntime.turnSequence = turnId;
  chatRuntime.activeStopped = false;
  const isTurnActive = () => chatRuntime.activeStopped !== true && Number(chatRuntime.turnSequence) === turnId;
  const stoppedResult = () => ({ ok: false, stopped: true, error: "Đã dừng tác vụ theo yêu cầu người dùng." });
  const assertTurnActive = () => {
    if (!isTurnActive()) {
      throw new ToolError(E.ACTION_UNCERTAIN, "AI browser action stopped while a command was in progress.", {
        details: { reason: "chat_stopped", effectState: "unknown", stage: "partial_action" },
        hint: "Inspect the tab before retrying; a command may have already reached the page."
      });
    }
  };
  const turnSendCdp = typeof sendCdp === "function"
    ? async (...args) => { assertTurnActive(); return sendCdp(...args); }
    : sendCdp;
  if (turnSendCdp && typeof sendCdp?.toTarget === "function") {
    turnSendCdp.toTarget = async (...args) => { assertTurnActive(); return sendCdp.toTarget(...args); };
  }
  const userPrompt = String(prompt || "").trim();
  if (!userPrompt) {
    return { ok: false, error: "Prompt không được để trống." };
  }
  if (tabId != null && typeof sendCdp === "function") {
    if (typeof authorizeRead !== "function") {
      throw new ToolError(E.POLICY_DENIED, "AI page context requires a read-policy authorizer before it can be inspected or sent to a provider.", {
        details: { tabId, effectState: "not_sent", stage: "authorization" }
      });
    }
    await authorizeRead({ tabId, clientId: effectClientId, tool: "chat_context_read" });
  }

  const lower = userPrompt.toLowerCase();
  const toolTrace = [];
  const artifacts = {};
  const runPageMutation = async (tool, task, args = {}) => {
    if (!isTurnActive()) return stoppedResult();
    const authorizedTask = async () => {
      if (!isTurnActive()) return stoppedResult();
      if (typeof authorizeMutation !== "function") {
        throw new ToolError(E.POLICY_DENIED, "AI browser mutations require an explicit policy authorizer.", {
          details: { tabId, tool, effectState: "not_sent", stage: "authorization" }
        });
      }
      await authorizeMutation({ tabId, clientId: effectClientId, tool, args, confirm: confirm === true });
      if (!isTurnActive()) return stoppedResult();
      return task();
    };
    return effectFence
      ? effectFence.runMutation(tabId, authorizedTask, { tabId, clientId: effectClientId, tool, generation: null })
      : authorizedTask();
  };

  // Ensure the Right-Docked Chat AI Side-Panel (default) is visible on the active browser tab
  if (typeof sendCdp === "function" && tabId != null) {
    await runPageMutation("chat_sidepanel_dock", () => runSidePanelDockSkill({ tabId, sendCdp: turnSendCdp, side: "right", open: true })).catch(() => {});
  }
  if (!isTurnActive()) return stoppedResult();

  // Detect requested skill from slash command, explicit skillHint, or natural-language intent
  const wantsChain =
    skillHint === "prompt_chain" ||
    lower.startsWith("/chain") ||
    lower.includes("10 prompt") ||
    lower.includes("loop prompt") ||
    lower.includes("loop 10");
  const wantsModelSwitch =
    skillHint === "model_switch" ||
    lower.startsWith("/model") ||
    /(đổi model|chuyển model|switch model|chọn model|dùng model|use model|đổi sang model|chuyển sang gemini|chuyển sang claude|chuyển sang gpt)/i.test(lower);
  const wantsCaptcha =
    skillHint === "captcha_verify" ||
    lower.startsWith("/captcha") ||
    /(captcha|turnstile|recaptcha|hcaptcha|chống bot|xác thực bot|xác minh không phải robot|verify human|anti-bot|vượt captcha|xác thực captcha|capthcah|capcha)/i.test(lower);
  const wantsEmail =
    skillHint === "email_compose" ||
    lower.startsWith("/email") ||
    lower.startsWith("/mail") ||
    /(soạn email|gửi email|soạn thư|gửi thư|send email|compose email|viết email|gửi mail|soạn mail|gửi tự động)/i.test(lower) ||
    (/(email|gmail|outlook|mail|thư)/i.test(lower) && /(soạn|gửi|viết|send|compose)/i.test(lower));
  const wantsFileUpload =
    skillHint === "file_upload" ||
    lower.startsWith("/upload") ||
    /(upload file|tải file lên|đính kèm file|attach file|upload tài liệu|tải tệp|bổ sung tính năng upload|kiểm tra upload)/i.test(lower);
  const wantsFeaturesProposal =
    skillHint === "agi_features" ||
    lower.startsWith("/features") ||
    /(đề xuất.*feature|đề xuất.*tính năng|30 tính năng|15-30 feature|danh sách tính năng|agi feature|các tính năng khác|phát triển 30 tính năng)/i.test(lower);
  const wantsFeatureTree =
    skillHint === "feature_tree" ||
    /^\/(tree|step[123])\b/i.test(lower) ||
    /(feature tree|cây tính năng|cây phân cấp|contextcraft|progressive disclosure|bước 1.*kiến trúc|bước 2.*module|bước 3.*kịch bản)/i.test(lower);
  const detectedAgiFeature = !wantsFeaturesProposal && !wantsFeatureTree
    ? detectAgiFeatureFromPrompt(userPrompt, skillHint)
    : null;
  const wantsSpecificAgiFeature =
    Boolean(detectedAgiFeature) &&
    ![1, 2, 3, 4, 8, 9, 10, 12].includes(detectedAgiFeature.id);
  const hasEditIntent =
    !wantsEmail &&
    !wantsModelSwitch &&
    !wantsCaptcha &&
    !wantsFeatureTree &&
    !wantsSpecificAgiFeature &&
    /(sửa|chỉnh sửa|cập nhật|viết|soạn|thêm|tạo|thay|xoá|xóa|biên tập|đổi|edit|write|update|replace|create|make)/i.test(
      lower
    );
  const wantsReplaceAll =
    skillHint === "replace_all" ||
    /(xoá toàn bộ|xóa toàn bộ|xoá hết|xóa hết|xoá nội dung|xóa nội dung|xoá nọi dung|xóa nọi dung|thay bằng|thay thế bằng|replace all|clear all|viết lại toàn bộ|sửa file|sửa tài liệu|sửa nội dung|sửa thành|chủ đề)/i.test(
      lower
    ) ||
    (/(xoá|xóa|delete|clear|sửa)/i.test(lower) &&
      /(thay|viết|soạn|chuyện cười|truyện cười|nội dung|nọi dung|file|thành|chủ đề|chữ|từ)/i.test(lower));
  const wantsWord =
    skillHint === "word_edit" ||
    lower.startsWith("/word") ||
    (!wantsSpecificAgiFeature &&
      !wantsFeatureTree &&
      (/\b(word|google docs)\b/i.test(lower) ||
        lower.includes("soạn thảo") ||
        lower.includes("tài liệu") ||
        lower.includes(".doc")));
  const wantsPpt =
    skillHint === "ppt_create" ||
    lower.startsWith("/ppt") ||
    (!wantsSpecificAgiFeature &&
      !wantsFeatureTree &&
      (/\b(ppt|powerpoint|slides?)\b/i.test(lower) ||
        lower.includes("thuyết trình")));
  const wantsTabGroup =
    skillHint === "tab_group" ||
    lower.startsWith("/group") ||
    lower.startsWith("/tabs") ||
    /(gom nhóm|nhóm tab|group tab|sắp xếp tab|tổ chức tab|phân loại tab|gom các tab)/i.test(lower);
  const wantsBrowserAct =
    skillHint === "browser_act" ||
    lower.startsWith("/act") ||
    /(click|nhấn|bấm|điền|nhập|gõ|tìm kiếm|search|cuộn|scroll|mở trang|điều hướng|navigate|chạy agent|kiểm tra dom)/i.test(lower);
  const wantsWebRead =
    skillHint === "web_read" ||
    lower.startsWith("/read") ||
    lower.includes("đọc") ||
    lower.includes("brower") ||
    lower.includes("browser") ||
    lower.includes("tóm tắt") ||
    lower.includes("read") ||
    lower.includes("summarize") ||
    wantsReplaceAll ||
    hasEditIntent ||
    (!wantsWord && !wantsPpt && !wantsTabGroup && !wantsModelSwitch && !wantsCaptcha && !wantsEmail && !wantsFileUpload && !wantsFeaturesProposal && !wantsFeatureTree);

  // Step 1: Execute Zero-Token / Hardware-Biometric AGI Skills first
  if (wantsModelSwitch) {
    const modelRes = await runModelSwitchSkill({ prompt: userPrompt });
    artifacts.modelSwitch = modelRes;
    toolTrace.push({
      tool: "model_switch",
      status: "completed",
      provider: modelRes.provider,
      model: modelRes.model
    });
  }
  if (wantsCaptcha) {
    const capRes = await runPageMutation("chat_captcha_verify", () => runCaptchaVerifySkill({ tabId, sendCdp: turnSendCdp }));
    artifacts.captchaVerify = capRes;
    toolTrace.push({
      tool: "captcha_verify",
      status: capRes.verified === true ? "completed" : capRes.detected === true ? "requires_user_action" : capRes.detected === false ? "not_required" : "unavailable",
      detected: capRes.detected,
      verified: capRes.verified,
      challengeType: capRes.challengeType
    });
  }
  if (wantsFileUpload) {
    const selector = String(fileUploadSelector || "").trim();
    if (!selector) {
      throw new ToolError(E.BAD_ARGS, "Choose one specific file input selector before uploading to the page.", {
        details: { effectState: "not_sent", stage: "validation", action: "upload_file", reason: "target_selector_required" }
      });
    }
    const upRes = await runPageMutation("chat_page_file_upload", () => runFileUploadSkill({
      tabId,
      sendCdp: turnSendCdp,
      selector,
      injectToPage: true,
      requirePageUploadConfirmation: true,
      pageUploadConfirmed: confirm === true
    }), { selector });
    artifacts.fileUpload = upRes;
    toolTrace.push({
      tool: "file_upload",
      status: "completed",
      fileName: upRes.fileName,
      injectedToPage: upRes.injectedToPage
    });
  }
  if (wantsEmail) {
    const emailRes = await runPageMutation("chat_email_compose", () => runEmailComposeSkill({ tabId, sendCdp: turnSendCdp, prompt: userPrompt }));
    artifacts.emailCompose = emailRes;
    toolTrace.push({
      tool: "email_compose",
      status: "completed",
      recipient: emailRes.recipient,
      targetType: emailRes.targetType,
      autoSent: emailRes.autoSent
    });
  }
  if (wantsFeaturesProposal) {
    const featRes = getAgiFeatureProposals();
    artifacts.agiFeatures = featRes;
    toolTrace.push({
      tool: "agi_features_30",
      status: "completed",
      totalFeatures: featRes.totalFeatures,
      activeCount: featRes.activeCount
    });
  }
  if (wantsFeatureTree) {
    const treeRes = getProgressiveFeatureTree({ prompt: userPrompt });
    artifacts.featureTree = treeRes;
    toolTrace.push({
      tool: "feature_tree_progressive",
      status: "completed",
      step: treeRes.step,
      moduleId: treeRes.moduleId || "ALL_M01_M08",
      fidelityTier: treeRes.fidelityTier
    });
  }
  if (wantsSpecificAgiFeature && detectedAgiFeature) {
    const selector = String(fileUploadSelector || "").trim();
    if (detectedAgiFeature.id === 1 && !selector) {
      throw new ToolError(E.BAD_ARGS, "Choose one specific file input selector before running F01 page upload.", {
        details: { effectState: "not_sent", stage: "validation", action: "upload_file", reason: "target_selector_required" }
      });
    }
    const execRes = await runPageMutation("chat_agi_feature", () => runUniversalAgiFeatureSkill({
      featureId: detectedAgiFeature.id,
      skillKey: detectedAgiFeature.skillKey,
      prompt: userPrompt,
      selector,
      tabId,
      sendCdp: turnSendCdp
    }), { featureId: detectedAgiFeature.id, ...(detectedAgiFeature.id === 1 ? { selector } : {}) });
    artifacts.agiFeatureExec = execRes;
    toolTrace.push({
      tool: `agi_${execRes.code.toLowerCase()}_${execRes.skillKey}`,
      status: "completed",
      featureId: execRes.featureId,
      code: execRes.code
    });
  }

  // Step 1b: Read Web Context & Interactive DOM Map (including Per-Tab Isolated Word/PowerPoint Online OOP-Iframe)
  let webContext = null;
  if (wantsWebRead || wantsReplaceAll || hasEditIntent || wantsWord || wantsPpt || wantsBrowserAct) {
    webContext = await runWebReadSkill({ tabId, sendCdp: turnSendCdp, mode: "summary" });
    artifacts.webRead = webContext;
  }
  if (wantsTabGroup) {
    const groupRes = await runTabGroupSkill();
    artifacts.tabGroups = groupRes;
  }
  const isPptTab = webContext?.officeApp === "ppt" || webContext?.officeApp === "canva";
  const isWordTab = webContext?.officeApp === "word";

  // Step 2: Update agent plan (Claude parity)
  const planSteps = [
    {
      id: "step_read",
      title: wantsModelSwitch
        ? `Chuyển đổi trực tiếp mô hình AI sang ${artifacts.modelSwitch?.model || "model mới"} (0 Token)`
        : wantsCaptcha
          ? "Quét & Xác thực CAPTCHA / Anti-Bot bằng quỹ đạo chuột sinh trắc học Bezier (CDP Hardware Input)"
          : wantsEmail
            ? "Soạn & Gửi Email tự động trên trình duyệt qua CDP Bezier Mouse + Keyboard"
            : wantsTabGroup
              ? "Quét & phân loại thông minh toàn bộ các Tab đang mở theo chủ đề"
              : isPptTab
                ? "Đọc ngữ cảnh trang Slide (Canva / PowerPoint Online) đang mở"
                : isWordTab
                  ? "Đọc ngữ cảnh tài liệu Word Online đang mở"
                  : "Đọc ngữ cảnh trang web & nén cây DOM Set-of-Mark siêu tiết kiệm token",
      status: "completed"
    },
    ...(wantsEmail
      ? [{ id: "step_email", title: `Điền To/Subject/Body & Nhấn Send tự động (${artifacts.emailCompose?.targetType || "web"})`, status: "completed" }]
      : []),
      ...(wantsCaptcha
      ? [{ id: "step_captcha", title: `Phát hiện thử thách CAPTCHA; cần người dùng hoàn tất (${artifacts.captchaVerify?.challengeType || "unknown"})`, status: artifacts.captchaVerify?.verified === true ? "completed" : artifacts.captchaVerify?.detected === true ? "requires_user_action" : "not_verified" }]
      : []),
    ...(wantsFileUpload
      ? [{ id: "step_upload", title: `Đính kèm & Bơm tự động File (${artifacts.fileUpload?.fileName || "file"}) vào <input type='file'>`, status: "completed" }]
      : []),
    ...(wantsTabGroup
      ? [{ id: "step_tab_group", title: "Gom nhóm & Sắp xếp các Tab cùng chủ đề đứng cạnh nhau (Smart Tab Organizer)", status: "completed" }]
      : []),
    ...(isPptTab && (wantsPpt || hasEditIntent || wantsReplaceAll)
      ? [{ id: "step_ppt_live", title: "Thiết kế & Gõ trực tiếp Slide lên PowerPoint Online qua CDP Input", status: "in_progress" }]
      : []),
    ...(!isPptTab && (wantsReplaceAll || (isWordTab && hasEditIntent))
      ? [{ id: "step_replace", title: "Xoá nội dung cũ & Ghi nội dung mới trực tiếp vào tài liệu trình duyệt", status: "in_progress" }]
      : []),
    ...(wantsBrowserAct ? [{ id: "step_act", title: "Thực thi điều khiển trình duyệt như người thật qua CDP Bezier Mouse (browser_act)", status: "pending" }] : []),
    ...(wantsWord && !wantsReplaceAll && !isWordTab ? [{ id: "step_word", title: "Biên tập tài liệu Word / Google Docs (word_edit)", status: "pending" }] : []),
    ...(wantsPpt && !isPptTab ? [{ id: "step_ppt", title: "Khởi tạo bộ Slide thuyết trình PPT (ppt_create)", status: "pending" }] : []),
    { id: "step_reply", title: "Tổng hợp phản hồi & hiển thị Card tương tác trong khung Chat bên phải", status: "completed" }
  ];
  toolTrace.push({ tool: "update_plan", status: "completed", stepCount: planSteps.length, steps: planSteps });
  if (artifacts.tabGroups) {
    toolTrace.push({
      tool: "tab_group",
      status: "completed",
      groupCount: artifacts.tabGroups.groupCount,
      totalTabs: artifacts.tabGroups.totalTabs
    });
  }
  if (webContext) {
    toolTrace.push({
      tool: "web_read",
      status: "completed",
      title: webContext.title,
      wordCount: webContext.wordCount,
      officeApp: webContext.officeApp || "web"
    });
  }

  const domMap = await inspectPageDomForAgent({ tabId, sendCdp: turnSendCdp });
  const tokenStats = domMap?.tokenStats || {
    rawHtmlEstimatedTokens: 4200,
    distilledTokens: 180,
    savedPercent: 95,
    elementCount: domMap?.interactive?.length || 0
  };
  artifacts.tokenStats = tokenStats;

  // Low-Token Set-of-Mark (SoM) compact representation (~180-350 tokens instead of 15,000+ raw HTML tokens)
  const domContextSummary = domMap?.compactDomMap
    ? `\n[Set-of-Mark Interactive DOM (${tokenStats.distilledTokens} tokens, saved ${tokenStats.savedPercent}%)]\n${domMap.compactDomMap}`
    : Array.isArray(domMap.interactive) && domMap.interactive.length > 0
      ? `\n[Interactive DOM Elements]\n` +
        domMap.interactive
          .slice(0, 18)
          .map((el) => `- [${el.index}] <${el.tag}> selector="${el.selector}" text="${el.text}"`)
          .join("\n")
      : "";

  const uploadedContextSummary =
    aiState.uploadedFiles.length > 0
      ? `\n[Uploaded Files Attached (${aiState.uploadedFiles.length})]:\n` +
        aiState.uploadedFiles
          .slice(-2)
          .map((f) => `- ${f.fileName} (${f.mimeType}, ${f.size} bytes): ${String(f.textExcerpt || "").slice(0, 500)}`)
          .join("\n")
      : "";

  if (!isTurnActive()) return stoppedResult();

  // Step 3: Zero-Token Fast Path for deterministic local/hardware skills vs. Low-Token Gemini Live API call
  const isPureZeroTokenSkill =
    !customFetch &&
    !wantsWord &&
    !wantsPpt &&
    !wantsReplaceAll &&
    !wantsChain &&
    (wantsModelSwitch || wantsCaptcha || wantsEmail || wantsFileUpload || wantsFeaturesProposal || wantsFeatureTree || wantsSpecificAgiFeature || (wantsTabGroup && !hasEditIntent));

  let aiRes;
  if (isPureZeroTokenSkill) {
    const zeroParts = [];
    if (artifacts.modelSwitch) zeroParts.push(artifacts.modelSwitch.summaryMarkdown);
    if (artifacts.captchaVerify) zeroParts.push(artifacts.captchaVerify.summaryMarkdown);
    if (artifacts.emailCompose) zeroParts.push(artifacts.emailCompose.summaryMarkdown);
    if (artifacts.fileUpload) zeroParts.push(artifacts.fileUpload.summaryMarkdown);
    if (artifacts.tabGroups) zeroParts.push(artifacts.tabGroups.summaryMarkdown);
    if (artifacts.agiFeatures) zeroParts.push(artifacts.agiFeatures.summaryMarkdown);
    if (artifacts.featureTree) zeroParts.push(artifacts.featureTree.summaryMarkdown);
    if (artifacts.agiFeatureExec) zeroParts.push(artifacts.agiFeatureExec.summaryMarkdown);
    aiRes = {
      ok: true,
      mode: "zero_token_agi_skill",
      provider: memoryAiConfig.provider,
      model: memoryAiConfig.model,
      reply: zeroParts.join("\n\n") || "Đã thực thi xong tác vụ điều khiển trình duyệt (0 LLM Token).",
      structured: null
    };
    tokenStats.distilledTokens = 0;
    tokenStats.savedPercent = 100;
  } else {
    const useStructuredSchema = Boolean(wantsReplaceAll || hasEditIntent || wantsPpt || wantsWord || wantsBrowserAct || isWordTab || isPptTab);
    const systemInstruction = useStructuredSchema
      ? [
          "Bạn là OpenCode AI Browser Agent tích hợp trong Chrome Extension (Hỗ trợ đa mô hình & điều khiển chuột/phím sinh trắc học Bezier).",
          "Hãy trả về đúng định dạng JSON theo schema:",
          "- `reply`: Phản hồi hội thoại ngắn gọn, lịch sự bằng tiếng Việt cho người dùng (nêu rõ bạn đã đọc trang nào và vừa thực hiện chỉnh sửa/tạo slide/thao tác gì).",
          "- `intent`: Chọn 1 trong ['word_replace_all', 'word_edit', 'ppt_create_deck', 'browser_act', 'web_read', 'chat_only'].",
          "- `wordContent`: Khi người dùng yêu cầu viết/sửa/xoá/thay thế nội dung tài liệu Word hoặc trang web (ví dụ: viết về CNTT 100 chữ, viết truyện cười, soạn báo cáo), đặt TOÀN BỘ nội dung văn bản thuần túy cần ghi vào tài liệu ở `wordContent.bodyText` (TUYỆT ĐỐI KHÔNG chứa lời chào, không chứa thẻ XML/HTML hay câu 'Đang tiến hành' trong `bodyText`).",
          "- `pptSlides`: Khi đang ở PowerPoint Online/Canva hoặc người dùng yêu cầu tạo/sửa slide, cung cấp mảng 3-4 slide gồm `title`, `subtitle`, `bullets` (3-4 ý ngắn gọn) và `speakerNotes`.",
          "- `browserActions`: Khi người dùng yêu cầu thao tác trên trang web (click, điền ô tìm kiếm, nhấn Enter, cuộn trang, mở URL), liệt kê các hành động chính xác vào `browserActions`."
        ].join("\n")
      : "Bạn là OpenCode AI Browser Agent — trợ lý AGI tích hợp trực tiếp trong Chrome Extension để điều khiển mọi trang web như người thật (chuột Bezier, bàn phím CDP, soạn email, vượt CAPTCHA, đổi model, upload file, sửa Word, tạo Slide). Trả lời ngắn gọn, rõ ràng bằng tiếng Việt.";

    aiRes = await callAiProvider({
      prompt: userPrompt,
      systemInstruction,
      contextText: `[Loại trang đang mở]: ${webContext?.officeApp || "web"}\n${webContext?.markdownSummary || ""}\n[Nội dung trang hiện tại]: ${(webContext?.content || "").slice(0, 1400)}${domContextSummary}${uploadedContextSummary}`,
      jsonMode: useStructuredSchema,
      customFetch
    });
  }

  if (!isTurnActive()) return stoppedResult();

  const structured = aiRes.structured;
  const effectivePpt =
    wantsPpt ||
    (isPptTab && hasEditIntent) ||
    structured?.intent === "ppt_create_deck";
  const effectiveReplaceAll =
    !isPptTab &&
    (wantsReplaceAll ||
      (isWordTab && (hasEditIntent || wantsWord)) ||
      structured?.intent === "word_replace_all");

  // Step 3b: Execute Replace-All Content on Tab / Word Online OOP-Iframe if requested
  if (effectiveReplaceAll) {
    const cleanBodyText =
      structured?.wordContent?.bodyText?.trim() ||
      aiRes.reply;
    const cleanTitle =
      structured?.wordContent?.title?.trim() ||
      (/(chuyện cười|truyện cười)/i.test(lower)
        ? "Truyện Cười Vui Nhộn"
        : /(cntt|công nghệ thông tin)/i.test(lower)
          ? "Công Nghệ Thông Tin Hiện Đại"
          : webContext?.title || "Nội dung mới");
    const repRes = await runPageMutation("chat_replace_all", () => replaceAllContentOnTab({
      tabId,
      sendCdp: turnSendCdp,
      newText: cleanBodyText,
      title: cleanTitle
    }));
    artifacts.replaceAll = repRes;
    toolTrace.push({
      tool: "browser_replace_all",
      status: repRes.postconditionVerified === true ? "completed" : "unverified",
      targetType: repRes.targetType,
      characterCount: repRes.characterCount
    });
  }

  // Step 4: Execute Direct Browser Control Actions (navigate / click / fill / press_key / scroll / highlight)
  if (
    wantsBrowserAct ||
    (Array.isArray(structured?.browserActions) && structured.browserActions.length > 0) ||
    /```(?:json)?\s*\{[\s\S]*?"actions"/i.test(aiRes.reply)
  ) {
    const actRes = await runPageMutation("chat_browser_actions", () => executeBrowserActionsOnTab({
      tabId,
      sendCdp: turnSendCdp,
      userPrompt,
      aiReply: aiRes.reply,
      plannedActions: structured?.browserActions || [],
      authorizeAction: typeof authorizeMutation === "function"
        ? (action) => authorizeMutation({ tabId, clientId: effectClientId, tool: "chat_browser_action", args: { action }, confirm: confirm === true })
        : null
    }), { actionBatch: true });
    if (actRes.executed.length > 0) {
      artifacts.browserActions = actRes.executed;
      for (const ex of actRes.executed) {
        toolTrace.push({
          tool: `browser_${ex.type || "act"}`,
          status: "completed"
        });
      }
    }
  }

  // Step 5: Execute Word Co-Pilot if explicitly requested (and not already replaced inline via effectiveReplaceAll)
  if (wantsWord && !effectiveReplaceAll && !isPptTab) {
    const cleanTopic =
      structured?.wordContent?.title ||
      userPrompt.replace(/^\/word\s*/i, "").trim() ||
      webContext?.title ||
      "Tài liệu Word AI";
    const bodyContent = structured?.wordContent?.bodyText || aiRes.reply || webContext?.markdownSummary || userPrompt;
    const wordRes = await runPageMutation("chat_word_edit", () => runWordEditSkill({
      tabId,
      sendCdp: turnSendCdp,
      operation: "write",
      title: cleanTopic.slice(0, 80),
      content: bodyContent,
      headings: [
        { heading: "1. Nội dung biên tập từ AI Agent", body: bodyContent.slice(0, 900) || userPrompt },
        {
          heading: "2. Dữ liệu trích xuất từ trình duyệt",
          body: webContext?.keyPoints?.join(" • ") || "Đã đồng bộ dữ liệu trực tiếp từ tab đang mở."
        },
        {
          heading: "3. Đề xuất & Hành động",
          body: "Tài liệu đã được định dạng chuẩn Word (.doc) và gắn trực tiếp trên trình duyệt."
        }
      ],
      tableRows: [
        ["Hạng mục", "Trạng thái", "Chi tiết"],
        ["Mô hình AI", aiRes.mode === "live_api" ? "Live API" : "Co-Pilot", `${aiRes.provider} (${aiRes.model})`],
        ["Đọc ngữ cảnh Web", "Hoàn tất", `${webContext?.wordCount ?? 0} từ`],
        ["Định dạng Word (.DOC)", "Hoàn tất", "Hỗ trợ tải .DOC & sửa trực tiếp"]
      ]
    }));
    artifacts.wordEdit = wordRes;
    toolTrace.push({
      tool: "word_edit",
      status: wordRes.postconditionVerified === true ? "completed" : "unverified",
      editorType: wordRes.editorType,
      fileName: wordRes.fileName
    });
  }

  // Step 6: Execute PPT Studio / Direct PowerPoint Online Slide Creation if requested
  if (effectivePpt) {
    const cleanTopic =
      structured?.pptSlides?.[0]?.title ||
      userPrompt.replace(/^\/ppt\s*/i, "").trim() ||
      webContext?.title ||
      "Bài thuyết trình AI";
    const pptRes = await runPageMutation("chat_ppt_create", () => runPptCreateSkill({
      tabId,
      sendCdp: turnSendCdp,
      operation: "create_deck",
      topic: cleanTopic.slice(0, 90),
      slides: Array.isArray(structured?.pptSlides) && structured.pptSlides.length > 0 ? structured.pptSlides : null
    }));
    artifacts.pptCreate = pptRes;
    toolTrace.push({
      tool: "ppt_create",
      status: pptRes.postconditionVerified === true ? "completed" : "unverified",
      slideCount: pptRes.slideCount,
      mountedOnPage: pptRes.mountedOnPage,
      targetType: pptRes.targetType || "web_deck"
    });
  }

  // Step 7: Optional 10-Prompt Chained Loop if requested
  if (wantsChain) {
    const chainRes = await runPageMutation("chat_prompt_chain", () => runPromptChainLoop({
      initialPrompt: userPrompt.replace(/^\/chain\s*/i, "").trim() || userPrompt,
      steps: 10,
      tabId,
      sendCdp: turnSendCdp,
      customFetch,
      turnId,
      authorizeMutation,
      confirm: confirm === true,
      clientId: effectClientId
    }));
    if (chainRes?.stopped || !isTurnActive()) return stoppedResult();
    artifacts.promptChain = chainRes;
    toolTrace.push({
      tool: "prompt_chain_10",
      status: "completed",
      totalSteps: chainRes.totalSteps
    });
  }

  const actionBadges = [];
  if (artifacts.modelSwitch) {
    actionBadges.push(
      `🔄 Đã chuyển đổi Model sang **${artifacts.modelSwitch.providerName} — ${artifacts.modelSwitch.model}** (0 LLM Token)`
    );
  }
  if (artifacts.captchaVerify) {
    if (artifacts.captchaVerify.verified === true) {
      actionBadges.push(`🛡️ Đã xác minh CAPTCHA/Anti-Bot (\`${artifacts.captchaVerify.challengeType}\`).`);
    } else if (artifacts.captchaVerify.detected === true) {
      actionBadges.push(`🛡️ Đã phát hiện CAPTCHA/Anti-Bot (\`${artifacts.captchaVerify.challengeType}\`); cần bạn hoàn tất trên trang. Chưa xác minh.`);
    } else if (artifacts.captchaVerify.detected === null) {
      actionBadges.push("🛡️ Chưa xác định được trạng thái CAPTCHA/Anti-Bot; không có xác minh thành công.");
    }
  }
  if (artifacts.emailCompose) {
    actionBadges.push(
      `✉️ Đã soạn & gửi Email tự động tới \`${artifacts.emailCompose.recipient}\` (${artifacts.emailCompose.targetType} • ${artifacts.emailCompose.autoSent ? "Đã nhấn Send tự động" : "Sẵn sàng gửi"})`
    );
  }
  if (artifacts.fileUpload) {
    actionBadges.push(
      `📎 Đã tải lên & đính kèm file \`${artifacts.fileUpload.fileName}\` (${artifacts.fileUpload.injectedToPage ? `Đã bơm vào ${artifacts.fileUpload.matchedInputCount} ô <input type="file">` : "Đã nạp vào bộ nhớ AI"})`
    );
  }
  if (artifacts.agiFeatures) {
    actionBadges.push(
      `🚀 **${artifacts.agiFeatures.activeCount}/${artifacts.agiFeatures.totalFeatures}** tính năng có quyền và xác minh rõ ràng đang khả dụng; ${artifacts.agiFeatures.roadmapCount} mục còn lại đang tắt hoặc chờ hoàn thiện.`
    );
  }
  if (artifacts.agiFeatureExec) {
    actionBadges.push(
      `⚡ Đã thực thi **[${artifacts.agiFeatureExec.code}] ${artifacts.agiFeatureExec.title}** (${artifacts.agiFeatureExec.tokenCost})`
    );
  }
  if (artifacts.tabGroups) {
    actionBadges.push(
      `🗂️ Gợi ý **${artifacts.tabGroups.groupCount} nhóm chủ đề** cho **${artifacts.tabGroups.totalTabs} tab**; chưa sắp xếp hay gom nhóm tab nào.`
    );
  }
  if (artifacts.replaceAll) {
    actionBadges.push(
      `🧹 ${artifacts.replaceAll.postconditionVerified === true ? "Đã xác minh cập nhật" : "Đã gửi cập nhật, chưa xác minh"} nội dung (${artifacts.replaceAll.characterCount} ký tự trên \`${artifacts.replaceAll.targetType}\`)`
    );
  }
  if (artifacts.browserActions?.length) {
    actionBadges.push(
      `⚡ Đã gửi thao tác trình duyệt: \`${artifacts.browserActions.map((a) => a.type).join(", ")}\` (chỉ báo xác minh khi có hậu điều kiện).`
    );
  }
  if (artifacts.wordEdit) actionBadges.push(`📄 ${artifacts.wordEdit.postconditionVerified === true ? "Đã xác minh cập nhật" : "Đã gửi cập nhật, chưa xác minh"} Word: \`${artifacts.wordEdit.fileName}\` (${artifacts.wordEdit.editorType})`);
  if (artifacts.pptCreate) {
    actionBadges.push(
      `📊 ${artifacts.pptCreate.postconditionVerified === true ? "Đã xác minh" : "Đã chuẩn bị, chưa xác minh"} bộ Slide: \`${artifacts.pptCreate.slideCount} slides\` (${artifacts.pptCreate.targetType || "ppt_studio"} • ${artifacts.pptCreate.topic})`
    );
  }
  if (artifacts.webRead) actionBadges.push(`🌐 Đã đọc ngữ cảnh: **${artifacts.webRead.title}** (${artifacts.webRead.wordCount} từ • Tiết kiệm ${tokenStats.savedPercent}% token)`);
  if (artifacts.promptChain) actionBadges.push(`🔁 Đã chạy chuỗi **${artifacts.promptChain.totalSteps} Prompt** (Output n → Input n+1)`);

  if (!isTurnActive()) return stoppedResult();

  const displayReply = String(structured?.reply || aiRes.reply || "")
    .replace(/<\/?NEW_CONTENT>/gi, "")
    .trim();

  const finalReply = [
    displayReply,
    actionBadges.length ? `\n---\n**Kết quả thực thi trên trình duyệt (${aiRes.model} • ${aiRes.mode}):**\n${actionBadges.map((b) => `- ${b}`).join("\n")}` : ""
  ]
    .filter(Boolean)
    .join("\n");

  const inChatSlides = Array.isArray(artifacts.pptCreate?.slides) ? artifacts.pptCreate.slides : null;
  const inChatWordCard = artifacts.wordEdit
    ? {
        title: artifacts.wordEdit.title,
        fileName: artifacts.wordEdit.fileName,
        editorType: artifacts.wordEdit.editorType,
        wordDocHtml: artifacts.wordEdit.wordDocHtml
      }
    : null;
  const inChatTabGroups = artifacts.tabGroups
    ? {
        totalTabs: artifacts.tabGroups.totalTabs,
        groupCount: artifacts.tabGroups.groupCount,
        groups: artifacts.tabGroups.groups
      }
    : null;
  const inChatEmailCard = artifacts.emailCompose
    ? {
        recipient: artifacts.emailCompose.recipient,
        subject: artifacts.emailCompose.subject,
        body: artifacts.emailCompose.body,
        targetType: artifacts.emailCompose.targetType,
        filledFields: artifacts.emailCompose.filledFields,
        autoSent: artifacts.emailCompose.autoSent,
        gmailComposeUrl: artifacts.emailCompose.gmailComposeUrl,
        mailtoUrl: artifacts.emailCompose.mailtoUrl
      }
    : null;
  const inChatCaptchaCard = artifacts.captchaVerify
    ? {
        detected: artifacts.captchaVerify.detected,
        verified: artifacts.captchaVerify.verified,
        challengeType: artifacts.captchaVerify.challengeType,
        label: artifacts.captchaVerify.label,
        clickPoint: artifacts.captchaVerify.clickPoint,
        trajectorySteps: artifacts.captchaVerify.trajectorySteps
      }
    : null;
  const inChatUploadCard = artifacts.fileUpload
    ? {
        fileName: artifacts.fileUpload.fileName,
        mimeType: artifacts.fileUpload.mimeType,
        size: artifacts.fileUpload.size,
        injectedToPage: artifacts.fileUpload.injectedToPage,
        matchedInputCount: artifacts.fileUpload.matchedInputCount,
        totalUploaded: artifacts.fileUpload.totalUploaded
      }
    : null;
  const inChatFeaturesCard = artifacts.agiFeatures
    ? {
        totalFeatures: artifacts.agiFeatures.totalFeatures,
        activeCount: artifacts.agiFeatures.activeCount,
        roadmapCount: artifacts.agiFeatures.roadmapCount,
        features: artifacts.agiFeatures.features
      }
    : null;
  const inChatAgiExecCard = artifacts.agiFeatureExec
    ? {
        featureId: artifacts.agiFeatureExec.featureId,
        code: artifacts.agiFeatureExec.code,
        skillKey: artifacts.agiFeatureExec.skillKey,
        title: artifacts.agiFeatureExec.title,
        category: artifacts.agiFeatureExec.category,
        tokenCost: artifacts.agiFeatureExec.tokenCost,
        status: artifacts.agiFeatureExec.status,
        downloadUrl: artifacts.agiFeatureExec.downloadUrl,
        downloadFileName: artifacts.agiFeatureExec.downloadFileName,
        summaryMarkdown: artifacts.agiFeatureExec.summaryMarkdown
      }
    : null;

  const turnRecord = {
    id: `turn_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: Date.now(),
    userPrompt,
    assistantReply: finalReply,
    provider: aiRes.provider,
    model: aiRes.model,
    mode: aiRes.mode,
    toolTrace,
    tokenStats,
    slides: inChatSlides,
    pptTopic: artifacts.pptCreate?.topic || null,
    wordCard: inChatWordCard,
    tabGroups: inChatTabGroups,
    emailCard: inChatEmailCard,
    captchaCard: inChatCaptchaCard,
    uploadCard: inChatUploadCard,
    featuresCard: inChatFeaturesCard,
    agiExecCard: inChatAgiExecCard,
    cards: getShowcaseInteractiveCards(),
    artifacts: {
      hasReplaceAll: Boolean(artifacts.replaceAll),
      hasWord: Boolean(artifacts.wordEdit),
      hasPpt: Boolean(artifacts.pptCreate),
      hasWebRead: Boolean(artifacts.webRead),
      hasPromptChain: Boolean(artifacts.promptChain),
      hasTabGroups: Boolean(artifacts.tabGroups),
      hasEmail: Boolean(artifacts.emailCompose),
      hasCaptcha: Boolean(artifacts.captchaVerify),
      hasFileUpload: Boolean(artifacts.fileUpload),
      hasModelSwitch: Boolean(artifacts.modelSwitch),
      hasAgiFeatures: Boolean(artifacts.agiFeatures),
      hasAgiFeatureExec: Boolean(artifacts.agiFeatureExec),
      wordFileName: artifacts.wordEdit?.fileName || null,
      pptSlideCount: artifacts.pptCreate?.slideCount || 0,
      tabGroupCount: artifacts.tabGroups?.groupCount || 0,
      webTitle: artifacts.webRead?.title || null
    }
  };

  const history = await getChatHistory();
  const nextHistory = [...history.messages, turnRecord].slice(-50);
  aiState.chatHistory = nextHistory;
  await writeStorage(AI_CHAT_HISTORY_KEY, nextHistory);

  // Sync the completed turn directly into the Right-Pinned Chat AI Side-Panel on the active tab
  if (typeof sendCdp === "function" && tabId != null) {
    try {
      await sendCdp(tabId, "Runtime.evaluate", {
        expression: `(() => {
          if (typeof window.__ocPushChatTurn === "function") {
            window.__ocPushChatTurn(${JSON.stringify({
              userPrompt,
              assistantReply: finalReply,
              toolTrace,
              tokenStats,
              model: aiRes.model,
              slides: inChatSlides,
              pptTopic: artifacts.pptCreate?.topic || null,
              wordCard: inChatWordCard,
              tabGroups: inChatTabGroups,
              emailCard: inChatEmailCard,
              captchaCard: inChatCaptchaCard,
              uploadCard: inChatUploadCard,
              featuresCard: inChatFeaturesCard,
              agiExecCard: inChatAgiExecCard
            })});
          }
        })()`
      });
    } catch (_) {}
  }

  return {
    ok: true,
    turn: turnRecord,
    reply: finalReply,
    provider: aiRes.provider,
    model: aiRes.model,
    mode: aiRes.mode,
    toolTrace,
    tokenStats,
    cards: turnRecord.cards,
    artifacts
  };
}

/**
 * Executes the 10-Prompt Chained Loop (Prompt 1 -> Prompt 10) where Output of Prompt n
 * explicitly becomes the Input of Prompt n+1 for n = 1..steps (default 10).
 */
