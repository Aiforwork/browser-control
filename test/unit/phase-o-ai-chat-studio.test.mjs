import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  AI_PROVIDERS,
  SIDE_PANEL_MODELS,
  maskApiKey,
  detectKeyProvider,
  parseGoogleWorkspaceUrl,
  cleanGoogleExportMarkdown,
  searchTabMentions,
  getAiConfig,
  setAiConfig,
  linkAiAccountOAuth,
  callAiProvider,
  runWordEditSkill,
  runPptCreateSkill,
  runWebReadSkill,
  runAiChatTurn,
  runPromptChainLoop,
  getShowcaseInteractiveCards,
  runTabGroupSkill,
  runEmailComposeSkill,
  runCaptchaVerifySkill,
  runFileUploadSkill,
  runModelSwitchSkill,
  getAgiFeatureProposals,
  getProgressiveFeatureTree,
  detectAgiFeatureFromPrompt,
  runUniversalAgiFeatureSkill,
  dispatchHumanBezierClick,
  runSidePanelDockSkill,
  inspectPageDomForAgent,
  executeBrowserActionsOnTab,
  replaceAllContentOnTab,
  parseStructuredAgentJson,
  inspectTabOfficeMetadata,
  getOfficeChildTargets,
  getChatHistory,
  clearChatHistory,
  stopAiChat,
  handleAiStudioEmulate
} from "../../lib/ai-studio.mjs";
import { handleClaudeEmulate } from "../../lib/claude-parity.mjs";

function verifiedWordTransport({ onOtherCommand = null } = {}) {
  let expectedReadback = "";
  return async (_tabId, method, params = {}) => {
    const expression = String(params.expression || "");
    if (method === "Runtime.evaluate" && expression.includes("sectionsHtml") && expression.includes("exportDoc") && expression.includes("const cfg = ")) {
      const match = /const cfg = (\{[\s\S]*?\});/.exec(expression);
      const cfg = match ? JSON.parse(match[1]) : {};
      expectedReadback = [cfg.title, cfg.content, cfg.sectionsHtml, cfg.tableHtml].filter(Boolean).join("\n");
      return { result: { value: { editorType: "google_docs", applied: true, selectedText: null, characterCount: String(cfg.content || "").length, studioMounted: true } } };
    }
    if (method === "Runtime.evaluate" && expression.includes("const editor = document.querySelector")) {
      return { result: { value: { text: expectedReadback } } };
    }
    if (typeof onOtherCommand === "function") return onOtherCommand(_tabId, method, params);
    return { result: { value: { mounted: true, slideCount: 4 } } };
  };
}

test("T141: Reverse-engineered Google Workspace URL parser & Markdown sanitizer (ChatGPT/Codex chunks/google-workspace parity)", () => {
  const doc = parseGoogleWorkspaceUrl("https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit?tab=t.0#heading=h.123");
  assert.ok(doc);
  assert.equal(doc.docType, "document");
  assert.equal(doc.docId, "1AbCdEfGhIjKlMnOpQrStUvWxYz");
  assert.deepEqual(doc.exportFormats, ["md", "pdf", "docx", "txt"]);
  assert.match(doc.exportUrl, /https:\/\/docs\.google\.com\/document\/d\/1AbCdEfGhIjKlMnOpQrStUvWxYz\/export\?format=md&tab=t\.0#heading=h\.123/);

  const slides = parseGoogleWorkspaceUrl("https://docs.google.com/presentation/d/slideDeck99/edit");
  assert.ok(slides);
  assert.equal(slides.docType, "presentation");
  assert.equal(slides.buildExportUrl("pptx"), "https://docs.google.com/presentation/d/slideDeck99/export?format=pptx");

  const sheets = parseGoogleWorkspaceUrl("https://docs.google.com/spreadsheets/d/sheetId42/edit");
  assert.ok(sheets);
  assert.equal(sheets.docType, "spreadsheets");

  assert.equal(parseGoogleWorkspaceUrl("https://docs.google.com/document/d/123/pub"), null);
  assert.equal(parseGoogleWorkspaceUrl("https://example.com/document/d/123"), null);

  const cleaned = cleanGoogleExportMarkdown(
    "# Báo cáo Q4\nNội dung chính.\n[image1]: <data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==>\nKết luận.",
    "Báo cáo Chiến lược - Google Docs"
  );
  assert.equal(cleaned.title, "Báo cáo Chiến lược");
  assert.ok(!cleaned.markdown.includes("data:image/png"));
  assert.match(cleaned.markdown, /# Báo cáo Q4/);
});

test("T142: Reverse-engineered @tab mentions search (side-chat-tab-mentions parity)", async () => {
  const sampleTabs = [
    { id: 10, windowId: 1, active: true, title: "Kế hoạch Sản phẩm - Google Docs", url: "https://docs.google.com/document/d/doc_abc/edit" },
    { id: 11, windowId: 1, active: false, title: "Báo cáo Doanh thu Slide", url: "https://docs.google.com/presentation/d/ppt_xyz/edit" },
    { id: 12, windowId: 1, active: false, title: "Incognito Tab", url: "https://secret.example.com", incognito: true }
  ];
  const res = await searchTabMentions({ query: "kế hoạch", limit: 5, tabsList: sampleTabs });
  assert.equal(res.ok, true);
  assert.equal(res.type, "search_browser_tab_mentions");
  assert.equal(res.count, 1);
  assert.equal(res.candidates[0].tabId, 10);
  assert.equal(res.candidates[0].mentionToken, "@tab:10");
  assert.equal(res.candidates[0].workspace.docType, "document");
});

test("T151 security: no provider key is embedded in the default AI config", async () => {
  await setAiConfig({ apiKey: "", oauthConnected: false, oauthAccount: null });
  const cfg = await getAiConfig();
  assert.equal(cfg.hasApiKey, false);
  assert.equal(cfg.maskedKey, "");
  assert.equal(cfg.authMethod, "local_copilot");
});

test("T143: Multi-provider AI key vault supports Gemini AIza* and Vertex AQ.* keys, OpenAI, Claude, and OpenRouter with masking", async () => {
  const aqKey = "AQ." + "SyntheticVertexTestKey_0123456789abcdef";
  assert.equal(detectKeyProvider(aqKey), "gemini");
  assert.equal(detectKeyProvider("AIza" + "SyTestKey1234567890"), "gemini");
  assert.equal(detectKeyProvider("sk-ant-" + "api03-testkey"), "anthropic");
  assert.equal(detectKeyProvider("sk-or-" + "v1-testkey"), "openrouter");
  assert.equal(detectKeyProvider("sk-" + "proj-testkey"), "openai");

  const cfg = await setAiConfig({
    provider: "gemini",
    model: "gemini-2.5-flash",
    apiKey: aqKey
  });
  assert.equal(cfg.ok, true);
  assert.equal(cfg.provider, "gemini");
  assert.equal(cfg.hasApiKey, true);
  assert.equal(cfg.keyFormat, "google_vertex_aq");
  assert.equal(cfg.authState, "api_key_ready");
  assert.equal(cfg.maskedKey, maskApiKey(aqKey));
  assert.ok(!cfg.maskedKey.includes("SyntheticVertexTestKey"));
  assert.equal(cfg.apiKey, undefined); // Raw key never leaked in public config response

  // Verify live fetch adapter with customFetch mock for Gemini AQ.* key
  let capturedHeaders = null;
  const aiReply = await callAiProvider({
    prompt: "Tóm tắt mục tiêu dự án",
    contextText: "Dự án nâng cấp Chrome Extension",
    customFetch: async (_url, opts) => {
      capturedHeaders = opts.headers;
      return {
        ok: true,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: "Đã phân tích mục tiêu dự án thành công." }] } }]
        })
      };
    }
  });
  assert.equal(aiReply.ok, true);
  assert.equal(aiReply.mode, "live_api");
  assert.equal(capturedHeaders["x-goog-api-key"], aqKey);
  assert.match(aiReply.reply, /Đã phân tích mục tiêu dự án thành công/);
});

test("T144: OAuth & Web-Session Account Linker (CODEX_WORK_SIDE_PANEL_AUTH_STATE parity)", async () => {
  await setAiConfig({ apiKey: "" });
  const linked = await linkAiAccountOAuth({
    provider: "openai",
    openTab: false,
    tabsList: [{ id: 25, title: "ChatGPT Work", url: "https://chatgpt.com/?surface=browser_side_chat" }]
  });
  assert.equal(linked.ok, true);
  assert.equal(linked.type, "CODEX_WORK_SIDE_PANEL_AUTH_STATE");
  assert.equal(linked.state, "signed_in");
  assert.equal(linked.provider, "openai");
  assert.equal(linked.oauthConnected, true);
  assert.equal(linked.oauthAccount.sessionTabId, 25);
});

test("T145: Word / Google Docs Co-Pilot (word_edit) injects rich document & generates .doc WordprocessingML output", async () => {
  const cdpCalls = [];
  const verifiedSendCdp = verifiedWordTransport();
  const fakeSendCdp = async (_tabId, method, params) => {
    cdpCalls.push({ method, params });
    return verifiedSendCdp(_tabId, method, params);
  };

  const res = await runWordEditSkill({
    tabId: 7,
    sendCdp: fakeSendCdp,
    operation: "write",
    title: "Báo cáo Kỹ thuật v2.29",
    content: "Nội dung tài liệu Word tự động hóa.",
    tableRows: [
      ["Tính năng", "Trạng thái"],
      ["Word Co-Pilot", "Hoàn thành"]
    ]
  });
  assert.equal(res.ok, true);
  assert.equal(res.skill, "word_edit");
  assert.equal(res.editorType, "google_docs");
  assert.equal(res.mimeType, "application/msword");
  assert.match(res.wordDocHtml, /xmlns:w="urn:schemas-microsoft-com:office:word"/);
  assert.match(res.wordDocHtml, /Word Co-Pilot/);
  assert.equal(cdpCalls.length, 2);
});

test("T146: PowerPoint / Google Slides Studio (ppt_create) generates multi-slide deck & mounts interactive viewer", async () => {
  const fakeSendCdp = async () => ({
    result: { value: { mounted: true, slideCount: 4 } }
  });
  const res = await runPptCreateSkill({
    tabId: 8,
    sendCdp: fakeSendCdp,
    operation: "create_deck",
    topic: "Chiến lược AI Trình duyệt 2026"
  });
  assert.equal(res.ok, true);
  assert.equal(res.skill, "ppt_create");
  assert.equal(res.slideCount, 4);
  assert.equal(res.mountedOnPage, true);
  assert.equal(res.slides[0].title, "Chiến lược AI Trình duyệt 2026");
});

test("T147: Deep Web Reader (web_read) extracts clean article, headings, tables, and Google Workspace export link", async () => {
  const fakeSendCdp = async () => ({
    result: {
      value: {
        title: "Tài liệu Thiết kế Hệ thống - Google Docs",
        url: "https://docs.google.com/document/d/1DesignDoc999/edit",
        headings: [{ level: "h1", text: "Kiến trúc Tổng thể" }, { level: "h2", text: "Bảo mật OAuth" }],
        paragraphs: ["Hệ thống hỗ trợ điều khiển trình duyệt tự động qua giao thức CDP và MCP."],
        tables: [{ rowCount: 2, rows: [["Module", "Status"], ["AI Studio", "Ready"]] }],
        links: [{ text: "OpenCode", href: "https://example.com/opencode" }],
        selectedText: "Kiến trúc Tổng thể",
        textContent: "Kiến trúc Tổng thể. Hệ thống hỗ trợ điều khiển trình duyệt tự động qua giao thức CDP và MCP."
      }
    }
  });

  const res = await runWebReadSkill({ tabId: 9, sendCdp: fakeSendCdp });
  assert.equal(res.ok, true);
  assert.equal(res.skill, "web_read");
  assert.equal(res.title, "Tài liệu Thiết kế Hệ thống");
  assert.equal(res.workspace.docType, "document");
  assert.ok(res.wordCount > 5);
  assert.match(res.markdownSummary, /Google Workspace \(document\) Export/);
});

test("T148: Autonomous Multi-Step Chat Agent Loop (runAiChatTurn) & 10-Prompt Chained Loop (Output n -> Input n+1)", async () => {
  await clearChatHistory();
  const wordTransport = verifiedWordTransport({ onOtherCommand: async () => ({
    result: {
      value: {
        title: "Trang chủ Dự án",
        url: "https://example.com/project",
        headings: [{ level: "h1", text: "Tổng quan Dự án" }],
        paragraphs: ["Chi tiết tiến độ phát triển các tính năng AI Co-Pilot."],
        tables: [],
        links: [],
        textContent: "Tổng quan Dự án. Chi tiết tiến độ phát triển các tính năng AI Co-Pilot.",
        mounted: true,
        editorType: "contenteditable",
        applied: true
      }
    }
  }) });
  const fakeSendCdp = async (_tabId, method, params) => wordTransport(_tabId, method, params);

  const turnRes = await runAiChatTurn({
    prompt: "Đọc trang web này, soạn tài liệu Word và tạo slide PPT thuyết trình",
    tabId: 12,
    sendCdp: fakeSendCdp,
    confirm: true,
    authorizeRead: async () => true,
    authorizeMutation: async () => true
  });
  assert.equal(turnRes.ok, true);
  assert.equal(turnRes.turn.artifacts.hasWebRead, true);
  assert.equal(turnRes.turn.artifacts.hasWord, true);
  assert.equal(turnRes.turn.artifacts.hasPpt, true);
  assert.ok(turnRes.toolTrace.some((t) => t.tool === "web_read"));
  assert.ok(turnRes.toolTrace.some((t) => t.tool === "word_edit"));
  assert.ok(turnRes.toolTrace.some((t) => t.tool === "ppt_create"));

  const hist = await getChatHistory();
  assert.equal(hist.count, 1);

  // Verify the 10-Prompt Chained Loop (n = 1..10, where Output of Prompt n feeds Input of Prompt n+1)
  const chainRes = await runPromptChainLoop({
    initialPrompt: "Khởi tạo yêu cầu gốc tại Prompt 1",
    steps: 10,
    tabId: 12,
    sendCdp: fakeSendCdp,
    confirm: true,
    authorizeMutation: async () => true
  });
  assert.equal(chainRes.ok, true);
  assert.equal(chainRes.totalSteps, 10);
  assert.equal(chainRes.chain.length, 10);
  for (let i = 1; i < chainRes.chain.length; i++) {
    assert.equal(
      chainRes.chain[i].inputFromPrevious,
      chainRes.chain[i - 1].output,
      `Prompt ${i + 1} input must equal Prompt ${i} output`
    );
  }
  assert.equal(chainRes.finalOutput, chainRes.chain[9].output);

  const stopRes = stopAiChat();
  assert.equal(stopRes.stopped, true);
});

test("T149 & T150: handleClaudeEmulate delegates Phase O actions & Control Center keeps Chat AI optional", async () => {
  const verifiedSend = verifiedWordTransport({ onOtherCommand: async () => ({
    result: { value: { title: "Demo", url: "https://example.com", headings: [], paragraphs: [], tables: [], links: [], textContent: "Demo text", mounted: true, side: "right", open: true } }
  }) });
  const fakeCdp = { send: verifiedSend };
  const viaEmulate = await handleClaudeEmulate(fakeCdp, 5, "word_edit", {
    operation: "write",
    title: "Emulate Word Doc",
    confirm: true
  }, { policyRunner: async (_tool, _args, execute) => execute() });
  assert.ok(viaEmulate);
  assert.equal(viaEmulate.data.action, "word_edit");
  assert.equal(viaEmulate.data.fileName, "Emulate-Word-Doc.doc");

  const viaDirect = await handleAiStudioEmulate(fakeCdp, 5, "google_workspace_parse", {
    url: "https://docs.google.com/document/d/abc123XYZ/edit"
  });
  assert.equal(viaDirect.data.workspace.docId, "abc123XYZ");

  // Verify Unified 5-in-1 Progressive Disclosure Feature Tree (Step 1, Step 2, Step 3)
  const treeStep1 = getProgressiveFeatureTree({ step: 1 });
  assert.equal(treeStep1.ok, true);
  assert.equal(treeStep1.step, 1);
  assert.equal(treeStep1.totalModules, 8);
  assert.equal(treeStep1.modules.length, 8);

  const treeStep2 = getProgressiveFeatureTree({ step: 2, moduleId: "M03" });
  assert.equal(treeStep2.ok, true);
  assert.equal(treeStep2.step, 2);
  assert.equal(treeStep2.moduleId, "M03");
  assert.equal(treeStep2.subFeatures.length, 4);

  const treeStep3 = getProgressiveFeatureTree({ step: 3, moduleId: "M03" });
  assert.equal(treeStep3.ok, true);
  assert.equal(treeStep3.step, 3);
  assert.equal(treeStep3.moduleId, "M03");
  assert.equal(treeStep3.nodes.length, 6);
  assert.ok(treeStep3.nodes[0].preconditions);
  assert.ok(treeStep3.nodes[0].action);
  assert.ok(treeStep3.nodes[0].expected);

  const m03ChatTurn = await runAiChatTurn({
    prompt: "/step3 M03",
    tabId: 5,
    sendCdp: fakeCdp.send,
    authorizeRead: async () => true,
    authorizeMutation: async () => true
  });
  assert.equal(m03ChatTurn.ok, true);
  assert.equal(m03ChatTurn.mode, "zero_token_agi_skill");
  assert.match(m03ChatTurn.reply, /NODE-M03-01/);
  assert.match(m03ChatTurn.reply, /NODE-M03-06/);

  const viaTreeEmulate = await handleAiStudioEmulate(fakeCdp, 5, "feature_tree", { prompt: "/step2 M04" });
  assert.equal(viaTreeEmulate.data.action, "feature_tree");
  assert.equal(viaTreeEmulate.data.step, 2);
  assert.equal(viaTreeEmulate.data.moduleId, "M04");

  const popupHtml = readFileSync(new URL("../../popup.html", import.meta.url), "utf8");
  for (const id of [
    "open-ai-chat",
    "open-settings",
    "ai-settings-dialog",
    "ai-settings-title",
    "ai-settings-close",
    "ai-settings-msg",
    "ai-auth-badge",
    "ai-provider-select",
    "ai-model-select",
    "ai-api-key",
    "ai-save-key",
    "ai-oauth-link",
    "ai-chat-stop",
    "ai-chat-clear",
    "ai-chat-msg",
    "chatgpt-sidepanel-shell",
    "sp-open-settings",
    "sp-live-messages",
    "sp-chat-input",
    "sp-send-btn",
    "sp-mode-segmented",
    "sp-mode-chat",
    "sp-mode-work",
    "sp-promo-pill",
    "sp-personalize-btn",
    "sp-temp-chat-btn",
    "sp-empty-state",
    "sp-temp-state",
    "sp-conversation-state",
    "sp-model-popover",
    "sp-work-tray",
    "sp-temp-disclaimer"
  ]) {
    assert.ok(popupHtml.includes(`id="${id}"`), `popup.html missing id="${id}"`);
  }
  assert.ok(!popupHtml.includes('id="ai-chat-studio"'), "Chat AI must not be duplicated in the MCP Tools tab");
  assert.ok(!popupHtml.includes('id="sp-api-key-input"'), "Chat AI credentials belong in shared Settings");
  assert.ok(Object.keys(AI_PROVIDERS).includes("gemini"));
  assert.equal(AI_PROVIDERS.gemini.defaultModel, "gemini-3.8-flash");
  assert.equal(SIDE_PANEL_MODELS.work.length, 8);
  assert.equal(SIDE_PANEL_MODELS.chat.length, 2);
  const cards = getShowcaseInteractiveCards();
  assert.equal(cards.length, 4);
  assert.equal(cards[0].domain, "cdp-agent.opencode");
  assert.equal(cards[0].ctaLabel, "Thử ngay");

  const domSnapshot = await inspectPageDomForAgent({ tabId: 5, sendCdp: fakeCdp.send });
  assert.ok(domSnapshot);

  const actRes = await executeBrowserActionsOnTab({
    tabId: 5,
    sendCdp: fakeCdp.send,
    userPrompt: "Click submit button",
    aiReply: '```json\n{"actions": [{"type": "click", "targetText": "Submit"}]}\n```'
  });
  assert.equal(actRes.ok, true);
  assert.ok(actRes.executed.length >= 1);

  const dockRes = await runSidePanelDockSkill({ tabId: 5, sendCdp: fakeCdp.send, mode: "work", open: true });
  assert.equal(dockRes.ok, true);
  assert.equal(dockRes.mounted, true);
  assert.equal(dockRes.side, "right");

  const cdpHistory = [];
  const fakeSendCdp = async (_tabId, method, params) => {
    cdpHistory.push({ method, params });
    return {
      result: {
        value: {
          title: "Tài liệu 1.docx - Microsoft Word Online",
          url: "https://onedrive.live.com/edit",
          headings: [],
          paragraphs: ["Nội dung cũ trong trình duyệt đang mở"],
          tables: [],
          links: [],
          textContent: "Nội dung cũ trong trình duyệt đang mở",
          mounted: true,
          side: "right",
          open: true,
          isWordOnline: true,
          clickX: 640,
          clickY: 420
        }
      }
    };
  };

  const repRes = await replaceAllContentOnTab({
    tabId: 99,
    sendCdp: fakeSendCdp,
    newText: "Chuyện cười: Chàng trai bán hàng xuất sắc nhất!\nKhách hàng mua cả cần câu lẫn du thuyền.",
    title: "Tài liệu 1.docx"
  });
  assert.equal(repRes.ok, true);
  assert.equal(repRes.targetType, "ms_word_online");
  assert.ok(repRes.characterCount > 20);
  assert.ok(cdpHistory.some((c) => c.method === "Input.insertText"));

  const fencedChatMutations = [];
  const turnRes = await runAiChatTurn({
    prompt: "đọc brower đang mở và sau đó xoá toàn bộ nọi dung và thay bằng một câu chuyện cười ",
    tabId: 99,
    sendCdp: fakeSendCdp,
    authorizeRead: async () => true,
    authorizeMutation: async () => true,
    confirm: true,
    effectFence: {
      async runMutation(tabId, task, metadata) {
        fencedChatMutations.push({ tabId, tool: metadata.tool });
        return task();
      }
    }
  });
  assert.equal(turnRes.ok, true);
  assert.equal(turnRes.turn.artifacts.hasWebRead, true);
  assert.equal(turnRes.turn.artifacts.hasReplaceAll, true);
  assert.ok(turnRes.toolTrace.some((t) => t.tool === "web_read"));
  assert.ok(turnRes.toolTrace.some((t) => t.tool === "browser_replace_all"));
  assert.ok(fencedChatMutations.some((entry) => entry.tabId === 99 && entry.tool === "chat_replace_all"));

  // Verify Phase P Loop 1-10: Structured Agent JSON Parser & Per-Tab Office Target Isolation
  const parsedJson = parseStructuredAgentJson(
    JSON.stringify({
      reply: "Đã sửa tài liệu Word thành chủ đề CNTT.",
      intent: "word_replace_all",
      wordContent: { title: "CNTT Hiện Đại", bodyText: "Trí tuệ nhân tạo và điện toán đám mây đang thay đổi thế giới." },
      pptSlides: [{ title: "Slide 1", subtitle: "AI", bullets: ["Ý 1", "Ý 2"], speakerNotes: "Note" }],
      browserActions: [{ type: "fill", value: "AI 2026", targetText: "q" }, { type: "press_key", key: "Enter" }]
    })
  );
  assert.ok(parsedJson);
  assert.equal(parsedJson.intent, "word_replace_all");
  assert.equal(parsedJson.wordContent.title, "CNTT Hiện Đại");
  assert.equal(parsedJson.pptSlides.length, 1);
  assert.equal(parsedJson.browserActions.length, 2);

  const meta = await inspectTabOfficeMetadata(99, fakeSendCdp);
  assert.equal(meta.officeApp, "word");
  const childTargets = await getOfficeChildTargets({ tabId: 99, sendCdp: fakeSendCdp, expectedApp: "word", meta });
  assert.ok(Array.isArray(childTargets));

  // Verify Smart Tab Grouping (`runTabGroupSkill`) & Permanent Right-Pinning
  const tabGroupRes = await runTabGroupSkill({
    tabsList: [
      { id: 101, windowId: 1, title: "Canva Slide Thiết kế", url: "https://www.canva.com/design/DAHZKDj1d-U/edit" },
      { id: 102, windowId: 1, title: "Document 1.docx - Word Online", url: "https://onedrive.live.com/edit.aspx" },
      { id: 103, windowId: 1, title: "AI 2026 - Tìm trên Google", url: "https://www.google.com/search?q=AI+2026" },
      { id: 104, windowId: 1, title: "YouTube AI Video", url: "https://www.youtube.com/watch?v=12345" }
    ]
  });
  assert.equal(tabGroupRes.ok, true);
  assert.equal(tabGroupRes.skill, "tab_group");
  assert.equal(tabGroupRes.totalTabs, 4);
  assert.equal(tabGroupRes.groupCount, 4);
  assert.equal(tabGroupRes.status, "preview");
  assert.equal(tabGroupRes.applied, false);
  assert.equal(tabGroupRes.reorderedCount, 0);
  assert.equal(tabGroupRes.groupedCount, 0);
  assert.ok(tabGroupRes.groups.some((g) => g.id === "design" && g.count === 1));
  assert.ok(tabGroupRes.groups.some((g) => g.id === "office" && g.count === 1));
  assert.ok(tabGroupRes.groups.some((g) => g.id === "research" && g.count === 1));
  assert.ok(tabGroupRes.groups.some((g) => g.id === "media" && g.count === 1));

  // Even if caller passes side: "left", runSidePanelDockSkill permanently pins on the Right ("right")
  const rightLocked = await runSidePanelDockSkill({ tabId: 5, sendCdp: fakeCdp.send, side: "left", open: true });
  assert.equal(rightLocked.side, "right");

  // Verify Phase Q AGI Low-Token Browser Agent Skills:
  // 1. Humanized CDP Bezier Click (`dispatchHumanBezierClick`)
  const bezierEvents = [];
  const bezierRes = await dispatchHumanBezierClick({
    tabId: 5,
    sendCdp: async (_tid, method, params) => {
      bezierEvents.push({ method, params });
      return { result: { value: true } };
    },
    x: 320,
    y: 240,
    steps: 8,
    showCursor: false
  });
  assert.equal(bezierRes.ok, true);
  assert.equal(bezierRes.x, 320);
  assert.equal(bezierRes.y, 240);
  assert.ok(bezierEvents.filter((e) => e.method === "Input.dispatchMouseEvent" && e.params.type === "mouseMoved").length >= 8);
  assert.ok(bezierEvents.some((e) => e.method === "Input.dispatchMouseEvent" && e.params.type === "mousePressed"));
  assert.ok(bezierEvents.some((e) => e.method === "Input.dispatchMouseEvent" && e.params.type === "mouseReleased"));

  // 2. Live Model Switcher (`runModelSwitchSkill`) — 0 LLM tokens
  const modelSwitched = await runModelSwitchSkill({
    prompt: "đổi model sang claude-sonnet-4"
  });
  assert.equal(modelSwitched.ok, true);
  assert.equal(modelSwitched.provider, "anthropic");
  assert.equal(modelSwitched.model, "claude-sonnet-4-20250514");

  const geminiFlashSwitched = await runModelSwitchSkill({
    provider: "gemini",
    model: "gemini-2.5-flash"
  });
  assert.equal(geminiFlashSwitched.ok, true);
  assert.equal(geminiFlashSwitched.provider, "gemini");
  assert.equal(geminiFlashSwitched.model, "gemini-2.5-flash");

  // 3. Autonomous Email Composer & Auto-Sender (`runEmailComposeSkill`)
  const emailCdpCalls = [];
  const emailRes = await runEmailComposeSkill({
    tabId: 5,
    sendCdp: async (_tid, method, params) => {
      emailCdpCalls.push({ method, params });
      return {
        result: {
          value: {
            targetType: "gmail_web",
            url: "https://mail.google.com/mail/u/0/#inbox",
            composeBtn: { x: 84, y: 156 },
            toPoint: { x: 520, y: 260 },
            subjectPoint: { x: 520, y: 310 },
            bodyPoint: { x: 520, y: 420 },
            sendBox: { x: 460, y: 620, w: 80, h: 32 },
            nativeComposer: true,
            filledFields: ["to", "subject", "body"]
          }
        }
      };
    },
    prompt: "soạn email tới partner@opencode.ai với tiêu đề Hợp tác AI 2026 và gửi tự động"
  });
  assert.equal(emailRes.ok, true);
  assert.equal(emailRes.skill, "email_compose");
  assert.equal(emailRes.recipient, "partner@opencode.ai");
  assert.equal(emailRes.autoSent, true);
  assert.equal(emailCdpCalls.filter((c) => c.method === "Input.dispatchMouseEvent" && c.params.type === "mousePressed").length, 2, "one compose click and one send click");
  assert.equal(emailCdpCalls.filter((c) => c.method === "Input.insertText").length, 0, "DOM-filled subject must not be typed a second time");
  assert.equal(emailRes.postconditionVerified, false);

  // 4. Biometric CAPTCHA & Anti-Bot Verifier (`runCaptchaVerifySkill`)
  const captchaMethods = [];
  const captchaRes = await runCaptchaVerifySkill({
    tabId: 5,
    sendCdp: async (_tabId, method) => { captchaMethods.push(method); return ({
      result: {
        value: {
          detected: true,
          challengeType: "cloudflare_turnstile",
          label: "Cloudflare Turnstile",
          actionType: "click",
          x: 248,
          y: 312,
          w: 300,
          h: 65
        }
      }
    }); }
  });
  assert.equal(captchaRes.ok, false);
  assert.equal(captchaRes.skill, "captcha_verify");
  assert.equal(captchaRes.detected, true);
  assert.equal(captchaRes.verified, false);
  assert.equal(captchaRes.challengeType, "cloudflare_turnstile");
  assert.equal(captchaRes.requiresUserAction, true);
  assert.equal(captchaRes.effectState, "none");
  assert.equal(captchaMethods.includes("Input.dispatchMouseEvent"), false);

  // 5. Universal File Upload (`runFileUploadSkill`)
  const uploadRes = await runFileUploadSkill({
    tabId: 5,
    sendCdp: async () => ({
      result: {
        value: {
          injected: true,
          matchedCount: 1,
          targets: ["input#resume-upload"]
        }
      }
    }),
    fileName: "bao-cao-agi-2026.txt",
    mimeType: "text/plain",
    selector: "#resume-upload",
    injectToPage: true,
    requirePageUploadConfirmation: true,
    pageUploadConfirmed: true,
    textContent: "Báo cáo kiểm thử AGI Browser Agent 2026"
  });
  assert.equal(uploadRes.ok, true);
  assert.equal(uploadRes.skill, "file_upload");
  assert.equal(uploadRes.fileName, "bao-cao-agi-2026.txt");
  assert.equal(uploadRes.injectedToPage, true);
  assert.equal(uploadRes.matchedInputCount, 1);

  // 6. Catalog reports only the AI routes with explicit policy and verification contracts as active.
  const featMatrix = getAgiFeatureProposals();
  assert.equal(featMatrix.ok, true);
  assert.equal(featMatrix.totalFeatures, 30);
  assert.equal(featMatrix.activeCount, 4);
  assert.equal(featMatrix.roadmapCount, 26);
  assert.equal(featMatrix.allDeveloped, false);
  assert.equal(featMatrix.features.length, 30);
  for (const f of featMatrix.features) {
    assert.equal(f.status, [1, 2, 9, 10].includes(f.id) ? "ACTIVE" : "ROADMAP", `Feature F${f.id} must reflect its reviewed runtime status`);
    assert.ok(f.code && f.skillKey && f.samplePrompt, `Feature F${f.id} must have code, skillKey, samplePrompt`);
  }

  // 7. Only reviewed and policy-gated AGI features may execute; all other IDs refuse before page effects.
  for (let id = 1; id <= 30; id++) {
    const detected = detectAgiFeatureFromPrompt(`/f${id} kiểm thử tính năng`);
    assert.equal(detected?.id, id, `detectAgiFeatureFromPrompt should detect /f${id}`);
    if (![1, 2, 9, 10].includes(id)) {
      await assert.rejects(() => runUniversalAgiFeatureSkill({ featureId: id, tabId: 5, sendCdp: async () => ({}) }),
        (error) => error.code === "E_UNSUPPORTED" && error.details?.effectState === "not_sent");
      continue;
    }
    let expectedWordReadback = "";

    const execRes = await runUniversalAgiFeatureSkill({
      featureId: id,
      prompt: featMatrix.features[id - 1].samplePrompt,
      selector: id === 1 ? "#resume-upload" : "",
      tabId: 5,
      confirm: true,
      authorizeMutation: async () => true,
      sendCdp: async (_tabId, method, params = {}) => {
        const expression = String(params.expression || "");
        if (method === "Runtime.evaluate" && expression.includes("sectionsHtml") && expression.includes("exportDoc")) {
          const match = /const cfg = (\{[\s\S]*?\});/.exec(expression);
          const cfg = match ? JSON.parse(match[1]) : {};
          expectedWordReadback = [cfg.title, cfg.content, cfg.sectionsHtml, cfg.tableHtml].filter(Boolean).join("\n");
          return { result: { value: { editorType: "contenteditable", applied: true, characterCount: String(cfg.content || "").length, studioMounted: true } } };
        }
        if (method === "Runtime.evaluate" && expression.includes("const editor = document.querySelector")) {
          return { result: { value: { text: expectedWordReadback } } };
        }
        return {
          result: {
            value: {
            ok: true,
            detected: true,
            injected: true,
            matchedCount: 1,
            markedCount: 18,
            dismissedCount: 1,
            label: "Accept Cookies",
            recordedCount: 3,
            steps: [{ action: "click", x: 240, y: 180 }],
            title: "Canva Slide Studio",
            url: "https://www.canva.com",
            domain: "canva.com",
            headings: ["AI Overview", "Low Token Engine"],
            kvPairs: { Plan: "Pro", Mode: "AGI" },
            snippet: "OpenCode AGI Browser Control",
            csvContent: "\uFEFFID,Feature,Status\n1,Upload,ACTIVE",
            rowCount: 2,
            colCount: 3,
            capturedCount: 4,
            endpoints: [{ name: "https://api.opencode.ai/v1/status", type: "fetch", status: 200, durationMs: 42 }],
            regionCount: 5,
            ocrLines: ["[HEADING] OpenCode AGI 2026"],
            otpFilled: true,
            otpTarget: "input#totp-code",
            prices: ["$19.99", "499.000đ"],
            couponInputFound: true,
            appliedCoupon: "OPENCODE20",
            couponTarget: "input#promo-code",
            speechSupported: true,
            healedCount: 14,
            sampleSelectors: [{ text: "Gửi ngay", tag: "button", aria: "Send" }],
            healthScore: 96,
            consoleErrors: [],
            brokenImages: 0,
            missingAltCount: 1,
            unlabeledInputs: 0,
            mounted: true,
            selectedText: "Trí tuệ nhân tạo AGI tiết kiệm 94% token",
            totalAssets: 6,
            pdfs: ["https://example.com/spec.pdf"],
            docs: [],
            images: ["https://example.com/chart.png"],
            redactedCount: 3,
            findings: ["2 Email", "1 API Key"],
            previewRedacted: "Liên hệ [REDACTED_EMAIL] hoặc key [REDACTED_API_KEY]",
            viewportMeta: "width=device-width, initial-scale=1",
            horizontalOverflowPx: 0,
            smallTapTargets: 1,
            mobileScore: 95,
            swipeEnd: { x: 240, y: 180 },
            guardedCount: 2,
            guardedLabels: ["Thanh toán ngay", "Xóa tài khoản"],
            storedInIndexedDb: true,
            excerpt: "OpenCode AGI Knowledge Vault entry",
            x: 240,
            y: 180
            }
          }
        };
      }
    });
    assert.equal(execRes.ok, true, `Feature F${id} (${execRes.code}) execution failed`);
    assert.equal(execRes.featureId, id);
    assert.equal(execRes.status, "ACTIVE");
    assert.ok(typeof execRes.summary === "string" && execRes.summary.length > 5);
  }
});
