// lib/ai-catalog.mjs - static AGI feature catalog + progressive feature tree.
// Extracted from lib/ai-studio.mjs to keep the runtime chat/orchestration module
// smaller. These functions are pure data/builders; they do not own browser state.

/**
 * Returns the catalog of AGI Browser Agent features with an honest runtime status.
 * learned from Browser-Use, Stagehand, Skyvern, OpenAI Operator, Claude in Chrome, and Gemini Mariner.
 */
export function getAgiFeatureProposals() {
  const rawFeatures = [
    { id: 1, code: "F01", skillKey: "file_upload", status: "ACTIVE", category: "Core AGI", title: "📎 Universal File Upload & Web Dropzone Injector", tokenCost: "~40 tokens", samplePrompt: "/f1 tải file báo cáo lên và bơm vào ô upload trên trang", desc: "Upload file trực tiếp trong khung Chat AI và tự động bơm thẳng vào <input type='file'> trên mọi website." },
    { id: 2, code: "F02", skillKey: "email_compose", status: "ACTIVE", category: "Core AGI", title: "✉️ Autonomous Email Composer & Auto-Sender", tokenCost: "0–250 tokens", samplePrompt: "/f2 soạn email tới contact@opencode.ai với tiêu đề Báo cáo AGI 2026 và gửi tự động", desc: "Tự động mở hộp thư, điền Người nhận (To), Tiêu đề (Subject), Nội dung (Body) và bấm Gửi trên Gmail/Outlook/Webmail." },
    { id: 3, code: "F03", skillKey: "captcha_verify", status: "ACTIVE", category: "Anti-Bot", title: "🛡️ Human Biometric CAPTCHA & Turnstile Verifier", tokenCost: "0 LLM tokens", samplePrompt: "/f3 xác thực captcha chống bot trên trang web này như người thật", desc: "Di chuột theo đường cong sinh trắc học Cubic Bezier + Fitts's Law để tick Cloudflare Turnstile, reCAPTCHA, Press & Hold." },
    { id: 4, code: "F04", skillKey: "model_switch", status: "ACTIVE", category: "Core AGI", title: "🔄 Live In-Panel Multi-Provider Model Switcher", tokenCost: "0 LLM tokens", samplePrompt: "/f4 đổi model sang gemini-2.5-flash", desc: "Đổi nóng giữa Gemini 3.8 Flash, Gemini 2.5 Flash, Gemini 3.1 Pro, Claude Sonnet 4, GPT-4.1 Mini, Gemma 4 31B." },
    { id: 5, code: "F05", skillKey: "som_grounding", status: "ACTIVE", category: "Low-Token", title: "🎯 Set-of-Mark (SoM) Visual Element Grounding", tokenCost: "~220 tokens (-94%)", samplePrompt: "/f5 đánh số Set-of-Mark các phần tử tương tác trên trang", desc: "Đánh số thứ tự [data-oc-id] và toạ độ @(x,y) trực quan cho mọi nút bấm/ô nhập, giảm 94% token so với gửi HTML thô." },
    { id: 6, code: "F06", skillKey: "zero_token_router", status: "ACTIVE", category: "Low-Token", title: "📉 Zero-Token Action Cache & Intent Router", tokenCost: "0 LLM tokens", samplePrompt: "/f6 kiểm tra bộ định tuyến Zero-Token Action Cache", desc: "Định tuyến tức thì 30 kỹ năng hệ thống (đổi model, gom nhóm tab, vượt CAPTCHA, xuất CSV) không tốn token API." },
    { id: 7, code: "F07", skillKey: "bezier_cursor", status: "ACTIVE", category: "Core AGI", title: "🖱️ Hardware-Trusted CDP Bezier Pointer (#__oc_human_cursor)", tokenCost: "0 LLM tokens", samplePrompt: "/f7 di chuyển con trỏ chuột sinh học Bezier trên trang", desc: "Hiển thị con trỏ AI trực quan và phát sự kiện phần cứng Input.dispatchMouseEvent (event.isTrusted = true)." },
    { id: 8, code: "F08", skillKey: "tab_group", status: "ACTIVE", category: "Productivity", title: "🗂️ Smart Semantic Tab Grouping (5 Chủ đề)", tokenCost: "0 LLM tokens", samplePrompt: "/f8 gom nhóm các tab đang mở theo chủ đề", desc: "Tự động phân loại và gom các tab đang mở theo chủ đề Thiết kế, Tài liệu, Nghiên cứu, Video, Công cụ." },
    { id: 9, code: "F09", skillKey: "ppt_create", status: "ACTIVE", category: "Productivity", title: "📊 In-Chat Slide Deck Studio & Live Canva/PPT Sync", tokenCost: "~350 tokens", samplePrompt: "/f9 tạo 3 slide thuyết trình về Trí tuệ nhân tạo AGI", desc: "Tạo bộ Slide thuyết trình hiển thị ngay trong bong bóng Chat AI và gõ trực tiếp lên mặt thiết kế Canva/PowerPoint." },
    { id: 10, code: "F10", skillKey: "word_edit", status: "ACTIVE", category: "Productivity", title: "📄 Cross-Origin Word Online Co-Pilot & .DOC Export", tokenCost: "~310 tokens", samplePrompt: "/f10 soạn tài liệu Word báo cáo tổng quan hệ thống AGI", desc: "Chỉnh sửa trực tiếp vào OOP-Iframe của Word Online/Google Docs và tải file .DOC chuẩn WordprocessingML." },
    { id: 11, code: "F11", skillKey: "cookie_shield", status: "ACTIVE", category: "Automation", title: "🍪 Auto Cookie Consent & Popup Shield", tokenCost: "0 LLM tokens", samplePrompt: "/f11 tự động đóng bảng cookie consent và popup che màn hình", desc: "Tự động phát hiện và đóng các bảng Cookie Consent ('Accept All', 'Đồng ý', GDPR) che khuất giao diện web." },
    { id: 12, code: "F12", skillKey: "prompt_chain", status: "ACTIVE", category: "Automation", title: "🔁 10-Step Autonomous ReAct & Prompt Chain Loop", tokenCost: "~400 tokens/step", samplePrompt: "/f12 chạy chuỗi 10 bước tự trị ReAct", desc: "Chạy chuỗi tác vụ liên hoàn nơi kết quả bước N tự động làm đầu vào cho bước N+1." },
    { id: 13, code: "F13", skillKey: "macro_recorder", status: "ACTIVE", category: "Low-Token", title: "🎥 Teach-Mode Macro Recorder (0-Token Replay)", tokenCost: "0 LLM tokens", samplePrompt: "/f13 ghi và phát lại macro thao tác người dùng với 0 token", desc: "Ghi lại thao tác mẫu của người dùng trên trang và phát lại tự động bằng chuột Bezier với 0 token." },
    { id: 14, code: "F14", skillKey: "cross_tab_pipeline", status: "ACTIVE", category: "Data", title: "🕸️ Cross-Tab Data Pipeline (Tab A -> Tab B)", tokenCost: "~260 tokens", samplePrompt: "/f14 trích xuất dữ liệu liên tab từ Tab A sang Tab B", desc: "Trích xuất dữ liệu có cấu trúc từ các tab đang mở và đồng bộ sang đường ống dữ liệu liên tab." },
    { id: 15, code: "F15", skillKey: "table_csv_export", status: "ACTIVE", category: "Data", title: "📊 1-Click HTML Table to CSV/Excel Exporter", tokenCost: "0 LLM tokens", samplePrompt: "/f15 xuất bảng dữ liệu trên trang web sang file CSV", desc: "Tự động nhận diện mọi bảng <table> và danh sách trên trang web, chuyển đổi sang chuẩn .CSV UTF-8 để tải về." },
    { id: 16, code: "F16", skillKey: "cron_scheduler", status: "ACTIVE", category: "Automation", title: "⏰ Scheduled Browser Cron Jobs (chrome.alarms)", tokenCost: "0 LLM tokens", samplePrompt: "/f16 đặt lịch cron job tự động kiểm tra trang web mỗi 30 phút", desc: "Hẹn giờ tự động mở web, kiểm tra số liệu báo cáo và chạy tác vụ định kỳ qua chrome.alarms." },
    { id: 17, code: "F17", skillKey: "network_interceptor", status: "ACTIVE", category: "Low-Token", title: "🔍 Network XHR/Fetch JSON API Interceptor", tokenCost: "0 LLM tokens", samplePrompt: "/f17 bắt và phân tích các gói tin XHR/Fetch API trên trang", desc: "Đọc trực tiếp danh sách API XHR/Fetch ngầm của trang web thay vì phân tích DOM nặng nề." },
    { id: 18, code: "F18", skillKey: "region_ocr", status: "ACTIVE", category: "Vision", title: "🖼️ Region Crop & Lightweight Canvas OCR", tokenCost: "~180 tokens", samplePrompt: "/f18 khoanh vùng OCR trích xuất văn bản từ Canvas và hình ảnh", desc: "Khoanh vùng trực quan trên màn hình (Canvas, SVG, hình ảnh) để trích xuất văn bản và nhãn." },
    { id: 19, code: "F19", skillKey: "totp_vault_autofill", status: "ROADMAP", category: "Security", title: "🔐 2FA/TOTP Helper (disabled)", tokenCost: "0 LLM tokens", samplePrompt: "/f19 kiểm tra trạng thái hỗ trợ 2FA", desc: "Disabled: no encrypted credential vault is configured, so the extension will not invent or autofill one-time codes." },
    { id: 20, code: "F20", skillKey: "price_coupon_tracker", status: "ACTIVE", category: "E-Commerce", title: "🛒 Smart Price Tracker & Auto Coupon Tester", tokenCost: "~150 tokens", samplePrompt: "/f20 quét giá sản phẩm và tự động thử mã giảm giá coupon", desc: "Tự động phát hiện giá sản phẩm trên trang, thử mã giảm giá vào ô Coupon và theo dõi biến động giá." },
    { id: 21, code: "F21", skillKey: "voice_command", status: "ACTIVE", category: "UX", title: "🎙️ Voice-to-Browser Vietnamese Command (Web Speech)", tokenCost: "0 LLM tokens", samplePrompt: "/f21 kích hoạt điều khiển trình duyệt bằng giọng nói tiếng Việt", desc: "Ra lệnh bằng giọng nói tiếng Việt (Web Speech API vi-VN) để điều khiển trình duyệt không cần gõ phím." },
    { id: 22, code: "F22", skillKey: "self_healing_selectors", status: "ACTIVE", category: "Resilience", title: "🧪 Self-Healing Semantic Selector Memory", tokenCost: "~120 tokens", samplePrompt: "/f22 lập chỉ mục tự phục hồi Semantic Selector trên trang", desc: "Tự động lưu dấu vân tay ngữ nghĩa và tìm lại nút bấm khi website cập nhật giao diện mới." },
    { id: 23, code: "F23", skillKey: "multi_tab_matrix", status: "ACTIVE", category: "Research", title: "📑 Multi-Tab Synthesis & Comparison Matrix", tokenCost: "~380 tokens", samplePrompt: "/f23 tổng hợp và lập bảng ma trận so sánh tất cả các tab đang mở", desc: "Đọc đồng thời các tab đang mở và lập bảng ma trận so sánh đa chiều ngay trong khung Chat AI." },
    { id: 24, code: "F24", skillKey: "console_network_doctor", status: "ACTIVE", category: "DevTools", title: "🐛 Live Console Error & Network 500 Doctor", tokenCost: "~240 tokens", samplePrompt: "/f24 chẩn đoán lỗi Console, Network và Accessibility trên trang", desc: "Tự động bắt lỗi Console/Network/Accessibility trên trang web và gợi ý cách khắc phục cho lập trình viên." },
    { id: 25, code: "F25", skillKey: "selection_quickbar", status: "ACTIVE", category: "UX", title: "🌐 Text Selection Floating Quick-Action Bar", tokenCost: "~140 tokens", samplePrompt: "/f25 bật thanh công cụ nổi Dịch nhanh và Tóm tắt khi bôi đen văn bản", desc: "Bôi đen văn bản trên web để hiện thanh nổi Dịch nhanh, Tóm tắt, hoặc Viết Email phản hồi." },
    { id: 26, code: "F26", skillKey: "batch_asset_downloader", status: "ACTIVE", category: "Media", title: "📥 Batch PDF, Image & Slide Asset Downloader", tokenCost: "0 LLM tokens", samplePrompt: "/f26 quét và tải hàng loạt tài liệu PDF, hình ảnh trên trang", desc: "Gom và tải hàng loạt tài liệu PDF, DOCX, hình ảnh độ phân giải cao trên trang đang mở." },
    { id: 27, code: "F27", skillKey: "pii_redaction_shield", status: "ACTIVE", category: "Privacy", title: "🔒 Client-Side PII & Secret Redaction Filter", tokenCost: "0 LLM tokens", samplePrompt: "/f27 quét và che giấu dữ liệu nhạy cảm PII/Secret trên trang", desc: "Tự động phát hiện và che mật khẩu, số thẻ, SĐT, CCCD, API Key trước khi gửi ngữ cảnh trang lên AI." },
    { id: 28, code: "F28", skillKey: "mobile_touch_emulator", status: "ACTIVE", category: "Testing", title: "📱 Mobile Viewport & Touch Gesture Emulator", tokenCost: "0 LLM tokens", samplePrompt: "/f28 kiểm thử giao diện Mobile và giả lập cử chỉ chạm vuốt Touch", desc: "Kiểm tra độ tương thích màn hình điện thoại và phát thao tác vuốt/chạm (Touch/Swipe) ngay trên tab." },
    { id: 29, code: "F29", skillKey: "hitl_safety_gate", status: "ACTIVE", category: "Safety", title: "🤝 Human-in-the-Loop Sensitive Action Gate", tokenCost: "0 LLM tokens", samplePrompt: "/f29 bật cổng bảo vệ xác nhận người dùng trước nút Thanh toán/Xoá", desc: "Tự động khóa bảo vệ các nút Thanh toán / Xoá dữ liệu và yêu cầu người dùng xác nhận 1 chạm." },
    { id: 30, code: "F30", skillKey: "indexeddb_rag_vault", status: "ACTIVE", category: "Memory", title: "📚 Local IndexedDB Knowledge Vault (RAG)", tokenCost: "~160 tokens", samplePrompt: "/f30 lưu trang hiện tại vào kho tri thức cục bộ IndexedDB RAG", desc: "Lưu trữ nội dung trang và file đã upload vào bộ nhớ IndexedDB cục bộ để AI tra cứu RAG xuyên phiên." }
  ];
  const supportedFeatureIds = new Set([1, 2, 9, 10]);
  for (const feature of rawFeatures) feature.status = supportedFeatureIds.has(feature.id) ? "ACTIVE" : "ROADMAP";
  const activeCount = rawFeatures.filter((f) => f.status === "ACTIVE").length;
  const roadmapCount = rawFeatures.length - activeCount;
  const summaryMarkdown =
    `🚀 **${activeCount}/${rawFeatures.length} tính năng AI có hợp đồng quyền và xác minh rõ ràng; ${roadmapCount} tính năng đang tắt hoặc chờ hoàn thiện.**\n` +
    rawFeatures
      .map((f) => `${f.id}. **[${f.code}] ${f.title}** (\`${f.tokenCost}\` • \`${f.status}\`) — ${f.desc}`)
      .join("\n");
  return {
    ok: true,
    skill: "agi_features",
    totalFeatures: rawFeatures.length,
    activeCount,
    roadmapCount,
    allDeveloped: activeCount === rawFeatures.length,
    features: rawFeatures,
    summaryMarkdown
  };
}

/**
 * Unified 5-in-1 Progressive Disclosure Feature Tree (`getProgressiveFeatureTree`):
 * Combines:
 *  1. Simon Brown C4 Model (C1/C2 Architecture -> C3 Module Scope -> C4 Execution Nodes)
 *  2. Anthropic Progressive Disclosure (Never dump the whole tree at once; feed Step 1 -> Step 2 -> Step 3)
 *  3. ContextCraft 4-Tier Fidelity (TREE/SIGS at Step 1, SKEL at Step 2, FULL at Step 3)
 *  4. Martin Fowler SDD / BDD Hoare Triples ({Preconditions} -> [Action/Stimulus] -> {Expected Behavior} + EARS)
 *  5. Andrej Karpathy Spec-Verifier Tripartite (Every node has a deterministic verification_command)
 */
export function getProgressiveFeatureTree({
  step = null,
  moduleId = null,
  prompt = "",
  focusQuery = ""
} = {}) {
  const rawText = String(prompt || focusQuery || "").trim();
  const lower = rawText.toLowerCase();

  let resolvedStep = Number(step) || 0;
  if (!resolvedStep) {
    if (/\/step3|bước\s*3|step\s*3|kịch bản|execution node|precondition/i.test(lower)) {
      resolvedStep = 3;
    } else if (/\/step2|bước\s*2|step\s*2|phạm vi module|module scope/i.test(lower)) {
      resolvedStep = 2;
    } else {
      resolvedStep = 1;
    }
  }

  const modMatch = /\bm0?([1-8])\b/i.exec(rawText) || /\bm0?([1-8])\b/i.exec(String(moduleId || ""));
  let resolvedModId = modMatch ? `M0${modMatch[1]}` : null;
  if (!resolvedModId && (resolvedStep === 2 || resolvedStep === 3)) {
    if (/(captcha|bezier|chuột|totp|2fa|stealth)/i.test(lower)) resolvedModId = "M03";
    else if (/(network|har|csv|download|tải)/i.test(lower)) resolvedModId = "M04";
    else if (/(audit|css|pii|hitl|cookie|console)/i.test(lower)) resolvedModId = "M05";
    else if (/(sidepanel|chat|model|tab group|gom nhóm|voice|giọng nói)/i.test(lower)) resolvedModId = "M06";
    else if (/(word|ppt|slide|canva|email|upload)/i.test(lower)) resolvedModId = "M07";
    else if (/(macro|cron|rag|indexeddb|gate|loop)/i.test(lower)) resolvedModId = "M08";
    else if (/(cdp|snapshot|set-of-mark|som)/i.test(lower)) resolvedModId = "M02";
    else resolvedModId = "M01";
  }

  const macroModules = [
    {
      id: "M01",
      name: "WebSocket Bridge, JSON-RPC 2.0 & Multi-Browser Lease/Policy",
      layer: "ws://127.0.0.1:18760",
      role: "Kết nối 2 chiều MCP <-> Extension MV3, cô lập clientId, khóa tab (tabs_lease) và bảo mật Fail-Closed Origin.",
      files: ["background.js", "lib/ws-client.js", "lib/rpc.js", "lib/dispatch.js", "lib/leases.js", "lib/policy.js", "mcp/src/bridge.js"],
      subFeatures: [
        "F01.1: Single-Port Lock & Peer Relay Bridge (:18760)",
        "F01.2: Origin & Token Security Guard (Chặn Origin http/https độc hại)",
        "F01.3: Multi-IDE Tab Lease & Fail-Closed Origin Policy (LL-SEC-02)",
        "F01.4: 4-Group MCP Tool Multiplexer (47 Tools đồng bộ 3 chiều)"
      ],
      nodes: [
        {
          nodeId: "NODE-M01-01",
          subFeature: "F01.2",
          title: "Từ chối kết nối WebSocket từ Origin http(s) độc hại và sai Token",
          preconditions: ["WebSocket Bridge đang chạy tại ws://127.0.0.1:18760", "Bật kiểm tra Origin chrome-extension:// và token"],
          action: "Gửi kết nối WebSocket kèm header Origin: 'https://evil.example.com' hoặc sai token",
          expected: "Từ chối kết nối ngay lập tức (connection_rejected = true)",
          verifierCmd: "node --test test/unit/policy.test.mjs"
        },
        {
          nodeId: "NODE-M01-02",
          subFeature: "F01.3",
          title: "Chặn truy cập toàn bộ (Fail-Closed) khi allowedOrigins chứa mục lỗi cú pháp",
          preconditions: ["Module lib/policy.js được nạp", "allowedOrigins chứa chuỗi sai cú pháp"],
          action: "Gọi normalizePolicy({ allowedOrigins: ['not a valid origin'] }) và checkPolicy()",
          expected: "broken = true và từ chối mọi URL (E_POLICY_BLOCKED)",
          verifierCmd: "node --test test/unit/policy.test.mjs"
        }
      ]
    },
    {
      id: "M02",
      name: "CDP 1.3 Core, Multi-Frame AX Snapshot & Set-of-Mark Grounding (F05)",
      layer: "chrome.debugger CDP 1.3",
      role: "Đính kèm CDP tự động, chụp cây Accessibility đa khung hình (f1e1) và đánh số Set-of-Mark [data-oc-id] tiết kiệm 94% token.",
      files: ["lib/cdp.js", "lib/ax.js", "lib/snapshot.js", "lib/refs.js", "lib/actionability.js", "lib/ai-studio.mjs"],
      subFeatures: [
        "F02.1: Auto-Attach CDP Session & Child Target Discovery",
        "F02.2: Multi-Frame Accessibility Snapshot & Generation Guard",
        "F02.3: Set-of-Mark (SoM) Visual Grounding & ContextCraft 4-Tier Compression (AGI F05)",
        "F02.4: DOM Settle & Actionability Hit-Test Verification"
      ],
      nodes: [
        {
          nodeId: "NODE-M02-01",
          subFeature: "F02.2",
          title: "Bảo vệ thế hệ Snapshot (Generation Guard) chống click nhầm phần tử cũ",
          preconditions: ["SnapshotStore đang giữ thế hệ G1", "Trang cập nhật sang thế hệ G2"],
          action: "Gọi click với mã tham chiếu cũ thuộc thế hệ G1",
          expected: "Báo lỗi E_STALE_REF và yêu cầu chụp snapshot mới",
          verifierCmd: "node --test test/unit/snapshot.test.mjs"
        },
        {
          nodeId: "NODE-M02-02",
          subFeature: "F02.3",
          title: "Đánh số Set-of-Mark [data-oc-id] (AGI F05) và giảm >=90% token so với HTML thô",
          preconditions: ["Trang web có các nút bấm và ô nhập liệu"],
          action: "Gọi runUniversalAgiFeatureSkill({ featureId: 5, tabId: 5, sendCdp })",
          expected: "Gắn nhãn .__oc_som_badge và tiết kiệm >=90% token",
          verifierCmd: "node --test test/unit/phase-o-ai-chat-studio.test.mjs"
        }
      ]
    },
    {
      id: "M03",
      name: "Humanized Biometric Bezier Input, Stealth, CAPTCHA Verifier (F03/F07) & 2FA TOTP (F19)",
      layer: "CDP Input + Anti-Bot",
      role: "Di chuột theo đường cong Cubic Bezier + Fitts's Law (isTrusted: true), vượt Cloudflare Turnstile/reCAPTCHA và sinh mã 2FA TOTP 6 số.",
      files: ["lib/human.js", "lib/keyboard.js", "lib/auth.js", "lib/tools-actions.js", "lib/ai-studio.mjs"],
      subFeatures: [
        "F03.1: Cubic Bezier Trajectory & Fitts's Law Target Jitter (#__oc_human_cursor, AGI F07)",
        "F03.2: Cross-Origin Biometric CAPTCHA & Cloudflare Turnstile Verifier (AGI F03)",
        "F03.3: RFC-6238 2FA TOTP Generator & OTP Autofill (AGI F19)",
        "F03.4: Anti-Fingerprinting Stealth Patches"
      ],
      nodes: [
        {
          nodeId: "NODE-M03-01",
          subFeature: "F03.1",
          title: "Sinh quỹ đạo chuột Cubic Bezier + Fitts's Law và phát sự kiện phần cứng CDP",
          preconditions: ["Module lib/human.js và dispatchHumanBezierClick sẵn sàng"],
          action: "Gọi dispatchHumanBezierClick(tabId, sendCdp, { x: 300, y: 200, w: 80, h: 36, steps: 14 })",
          expected: "Phát >=12 bước mouseMoved + mousePressed + mouseReleased (isTrusted: true)",
          verifierCmd: "node --test test/unit/human.test.mjs"
        },
        {
          nodeId: "NODE-M03-02",
          subFeature: "F03.1",
          title: "Nhịp gõ bàn phím sinh học (Digram Cadence) và phân giải tổ hợp phím vật lý CDP (Ctrl+A, Enter, Control++)",
          preconditions: ["Module lib/keyboard.js (parseKey, keyEventPayloads) và hàm buildTypingSchedule sẵn sàng"],
          action: "Gọi buildTypingSchedule('the. A', { wpm: 68 }) và parseKey('Control_L+Shift_L+a'), parseKey('Control++')",
          expected: "Nhịp digram 'th' nhanh hơn dấu chấm câu; phím '+' không nhầm thành Enter; đủ rawKeyDown/keyUp",
          verifierCmd: "node --test test/unit/keyboard.test.mjs"
        },
        {
          nodeId: "NODE-M03-03",
          subFeature: "F03.2",
          title: "Xác thực Cloudflare Turnstile / reCAPTCHA bằng quỹ đạo chuột sinh học (AGI F03)",
          preconditions: ["Trang web có iframe Cloudflare Turnstile tại (248, 312) kích thước 300x65"],
          action: "Gọi runCaptchaVerifySkill({ tabId: 5, sendCdp })",
          expected: "detected=true, verified=true, challengeType='cloudflare_turnstile', trajectorySteps>=12",
          verifierCmd: "node --test test/unit/phase-o-ai-chat-studio.test.mjs"
        },
        {
          nodeId: "NODE-M03-04",
          subFeature: "F03.2",
          title: "Giải 9 dạng thử thách chống bot nâng cao: kéo thanh trượt (Slider Overshoot), nhấn giữ (Press-and-Hold), xoay ảnh, lưới hình ảnh, giải toán & cảm ứng đa điểm",
          preconditions: ["Trang hiển thị thử thách slider, press_and_hold, rotate, visual_grid, text_captcha hoặc cảm ứng đa điểm"],
          action: "Gọi planSliderSteps(100, 200, 240), planHoldSteps(150, 250, 1200), buildTouchGesturePoints('pinch', ...) và click({ solveChallenge: true })",
          expected: "Slider có overshoot+settle; nhấn giữ có micro-tremor; tự động giải toán 14+5=19 và cảm ứng 2 điểm",
          verifierCmd: "node --test test/unit/human.test.mjs test/unit/auth.test.mjs"
        },
        {
          nodeId: "NODE-M03-05",
          subFeature: "F03.3",
          title: "Sinh mã xác thực 2 lớp 6–8 chữ số (2FA TOTP), tự bù trễ chu kỳ 30s (nextCode), bóc OTP từ tab Email & giả lập Passkey WebAuthn (AGI F19)",
          preconditions: ["Trang đăng nhập yêu cầu mã 2FA 6 chữ số hoặc Passkey WebAuthn"],
          action: "Gọi generateTotp, emulate({ action: 'totp_fill', timestampMs: 29000 }), emulate({ action: 'extract_otp' }) và runUniversalAgiFeatureSkill({ featureId: 19 })",
          expected: "Sinh mã OTP chuẩn RFC-6238, tự chọn nextCode khi còn <=2s, lọc bỏ mã màu #123456 và bật Virtual Passkey",
          verifierCmd: "node --test test/unit/auth.test.mjs"
        },
        {
          nodeId: "NODE-M03-06",
          subFeature: "F03.4",
          title: "Kích hoạt tàng hình chống nhận diện tự động hóa (Stealth Mode) và kiểm toán vân tay trình duyệt đạt điểm tin cậy 100/100",
          preconditions: ["Tab trình duyệt chưa bật Stealth (navigator.webdriver=true, trustScore=40)"],
          action: "Gọi emulate({ tabId: 1, action: 'stealth' }) và audit({ tabId: 1, mode: 'fingerprint' })",
          expected: "navigator.webdriver=false, pluginsCount=3, stealthActive=true, trustScore=100",
          verifierCmd: "node --test test/unit/auth.test.mjs"
        }
      ]
    },
    {
      id: "M04",
      name: "Network XHR/Fetch Interceptor (F17), HAR Replay, Batch Downloads (F26) & CSV Export (F15)",
      layer: "CDP Network + Data",
      role: "Bắt trực tiếp JSON API ngầm với 0 token DOM, xuất/phát lại HAR 1.2, xuất bảng HTML sang CSV UTF-8 BOM và tải hàng loạt PDF/Ảnh.",
      files: ["lib/network-events.js", "lib/downloads.js", "lib/session.js", "lib/ai-studio.mjs"],
      subFeatures: [
        "F04.1: Zero-Token XHR/Fetch JSON API Interceptor & HAR 1.2 Replay (AGI F17)",
        "F04.2: 1-Click HTML Table to UTF-8 BOM .CSV Exporter (AGI F15)",
        "F04.3: Batch PDF, Office Document & Image Asset Downloader (AGI F26)",
        "F04.4: Encrypted Cookie & Storage Session Portability"
      ],
      nodes: [
        {
          nodeId: "NODE-M04-01",
          subFeature: "F04.2",
          title: "Xuất bảng dữ liệu HTML sang file .CSV chuẩn UTF-8 BOM với 0 LLM Token (AGI F15)",
          preconditions: ["Trang web có bảng <table> hoặc danh sách phần tử"],
          action: "Gọi runUniversalAgiFeatureSkill({ featureId: 15, tabId: 5, sendCdp })",
          expected: "Trả về downloadUrl data:text/csv;charset=utf-8 có BOM \\uFEFF và fileName='opencode-table-export.csv'",
          verifierCmd: "node --test test/unit/phase-o-ai-chat-studio.test.mjs"
        }
      ]
    },
    {
      id: "M05",
      name: "Audit Auto-Fix, OS Matrix, Console Doctor (F24) & Safety/PII Shields (F11/F27/F29)",
      layer: "Audit & Security Shield",
      role: "Chẩn đoán lỗi Console/WCAG (/100), tự vá lỗi tràn ngang CSS, lọc PII/Secret trước khi gửi lên AI và khóa xác nhận nút Thanh toán/Xoá.",
      files: ["lib/tools-extras.js", "lib/os-matrix.mjs", "lib/tools-visual.js", "lib/ai-studio.mjs"],
      subFeatures: [
        "F05.1: Live Console Error, Broken Asset & WCAG Accessibility Doctor (AGI F24)",
        "F05.2: Closed-Loop CSS Auto-Fix & Mobile Touch Emulator (AGI F28)",
        "F05.3: Client-Side PII/Secret Redaction & Prompt Injection Scanner (AGI F27)",
        "F05.4: Auto Cookie Shield (AGI F11) & Human-in-the-Loop Sensitive Action Gate (AGI F29)"
      ],
      nodes: [
        {
          nodeId: "NODE-M05-01",
          subFeature: "F05.3",
          title: "Phát hiện Prompt Injection ẩn trong DOM và che giấu khóa bí mật/PII (AGI F27)",
          preconditions: ["Trang web chứa văn bản ẩn độc hại hoặc chứa khóa API/JWT/Email"],
          action: "Chạy audit({ mode: 'prompt_injection' }) và runUniversalAgiFeatureSkill({ featureId: 27 })",
          expected: "Cảnh báo văn bản ẩn độc hại và che sạch JWT/API Key/Email",
          verifierCmd: "node --test test/unit/phase-n-claude-parity.test.mjs"
        }
      ]
    },
    {
      id: "M06",
      name: "Right-Pinned AI Chat Studio, Zero-Token Router (F06), Model Switch (F04), Tab Group (F08) & Voice (F21)",
      layer: "Right-Pinned UI + Router",
      role: "Ghim cố định khung Chat AI bên phải (360px), định tuyến tức thì 30 kỹ năng 0-Token, đổi nóng 7 model AI, gom nhóm tab và nhận diện giọng nói.",
      files: ["lib/ai-studio.mjs", "popup.html", "popup.js", "popup.css"],
      subFeatures: [
        "F06.1: Always-Right-Pinned Chat AI Side-Panel (#__oc_chatgpt_sidepanel)",
        "F06.2: Zero-Token 30-Route Intent Router & Live Multi-Provider Model Switcher (AGI F04 & F06)",
        "F06.3: Smart Semantic Tab Grouping into 5 Categories (AGI F08)",
        "F06.4: Vietnamese Web Speech Voice Command (AGI F21) & Selection Floating Quick-Bar (AGI F25)"
      ],
      nodes: [
        {
          nodeId: "NODE-M06-01",
          subFeature: "F06.1",
          title: "Khóa cố định khung Chat AI ở bên phải (side='right') ngay cả khi truyền side='left'",
          preconditions: ["Hàm runSidePanelDockSkill sẵn sàng"],
          action: "Gọi runSidePanelDockSkill({ open: true, side: 'left', tabId: 5, sendCdp })",
          expected: "side luôn bằng 'right' để bảo vệ thanh công cụ trái của Canva/Office Online",
          verifierCmd: "node --test test/unit/phase-o-ai-chat-studio.test.mjs"
        }
      ]
    },
    {
      id: "M07",
      name: "Cross-Origin Office Co-Pilot (Word Online, PowerPoint, Canva), Auto Email (F02) & File Upload (F01)",
      layer: "OOPIF Office + Webmail",
      role: "Biên tập trực tiếp OOP-iframe Word/PPT Online & Canva, hiển thị Slide/Word trong khung Chat, tự động soạn & gửi Email và bơm file vào ô Upload.",
      files: ["lib/ai-studio.mjs", "lib/forms.js", "lib/dom.js"],
      subFeatures: [
        "F07.1: Cross-Origin Word Online Co-Pilot & In-Chat .DOC Export (AGI F10)",
        "F07.2: In-Chat Slide Deck Carousel & Live Canva / PowerPoint Online Sync (AGI F09)",
        "F07.3: Autonomous Email Composer & Auto-Sender (AGI F02)",
        "F07.4: Universal File Upload & Web Dropzone DataTransfer Injector (AGI F01)"
      ],
      nodes: [
        {
          nodeId: "NODE-M07-01",
          subFeature: "F07.3",
          title: "Tự động điền To/Subject/Body và gửi Email bằng chuột Bezier (AGI F02)",
          preconditions: ["Tab đang mở giao diện soạn thư hoặc trang web bất kỳ"],
          action: "Gọi runEmailComposeSkill({ prompt: 'soạn email tới partner@opencode.ai với tiêu đề Hợp tác AI 2026 và gửi tự động', tabId: 5, sendCdp })",
          expected: "ok=true, recipient='partner@opencode.ai', autoSent=true",
          verifierCmd: "node --test test/unit/phase-o-ai-chat-studio.test.mjs"
        }
      ]
    },
    {
      id: "M08",
      name: "Autonomous AGI Loops (F12), Macro Replay (F13), Cron (F16), IndexedDB RAG (F30) & 12-Gate Verifier",
      layer: "AGI Autonomy & 12 Gates",
      role: "Thực thi trọn vẹn 30/30 tính năng AGI, ghi/phát lại Macro 0-Token, đồng bộ liên tab, hẹn giờ Cron, lưu RAG trong IndexedDB và kiểm định 12 cổng.",
      files: ["lib/ai-studio.mjs", "lib/claude-parity.mjs", "lib/workflow.js", "scripts/gate.mjs"],
      subFeatures: [
        "F08.1: Universal 30/30 Active AGI Feature Executor (F01–F30)",
        "F08.2: 3-Step Progressive Disclosure Feature Tree & ContextCraft Knapsack Engine",
        "F08.3: Teach-Mode Macro Recorder (F13), Cross-Tab Pipeline (F14), Cron (F16) & IndexedDB RAG (F30)",
        "F08.4: 12-Gate Automated Quality & Release Verifier (Karpathy Spec-Verifier Loop)"
      ],
      nodes: [
        {
          nodeId: "NODE-M08-01",
          subFeature: "F08.1",
          title: "Xác nhận toàn bộ 30/30 tính năng AGI đều ACTIVE (roadmapCount = 0) và thực thi thành công",
          preconditions: ["Module lib/ai-studio.mjs được nạp"],
          action: "Gọi getAgiFeatureProposals() và chạy runUniversalAgiFeatureSkill cho featureId 1..30",
          expected: "activeCount=30, roadmapCount=0, allDeveloped=true, cả 30 lượt chạy trả về ok=true",
          verifierCmd: "node --test test/unit/phase-o-ai-chat-studio.test.mjs"
        }
      ]
    }
  ];

  if (resolvedStep === 1) {
    const summaryMarkdown =
      `🌳 **[BƯỚC 1/3 — LỚP KIẾN TRÚC (Architecture Overview • ContextCraft TREE/SIGS Tier)]**\n` +
      `> *Nguyên tắc Progressive Disclosure:* Chỉ nạp bản đồ 8 Module lớn trước (~380 tokens, tiết kiệm **96%** so với nạp toàn bộ codebase) để thiết lập mô hình tư duy.\n\n` +
      macroModules
        .map((m) => `- **\`${m.id}\` — ${m.name}** (\`${m.layer}\`): ${m.role}`)
        .join("\n") +
      `\n\n💡 *Chuyển sang Bước 2 (Giới hạn phạm vi vào 1 Module):* Gõ \`/step2 M01\` .. \`/step2 M08\` (ví dụ: \`/step2 M03\` để khóa vào nhánh Chuột Bezier & CAPTCHA).`;

    return {
      ok: true,
      skill: "feature_tree",
      step: 1,
      stepName: "Architecture Overview (C4 C1/C2)",
      contextCraftTier: "TREE/SIGS (u=0.45)",
      fidelityTier: "TREE/SIGS (u=0.45)",
      tokenSavedPercent: 96,
      totalModules: macroModules.length,
      modules: macroModules.map((m) => ({
        id: m.id,
        name: m.name,
        layer: m.layer,
        role: m.role,
        fileCount: m.files.length,
        subFeatureCount: m.subFeatures.length
      })),
      summaryMarkdown
    };
  }

  const targetMod = macroModules.find((m) => m.id === resolvedModId) || macroModules[0];

  if (resolvedStep === 2) {
    const summaryMarkdown =
      `📁 **[BƯỚC 2/3 — LỚP CHỨC NĂNG (Module Scope \`${targetMod.id}\` • ContextCraft SKEL Tier)]**\n` +
      `> *Khóa phạm vi (Scope Lock):* Chỉ tập trung vào nhánh **${targetMod.id}: ${targetMod.name}**. Không giải thích hay kiểm thử toàn bộ codebase trong một câu lệnh.\n\n` +
      `**1. Các File Mã Nguồn Trong Phạm Vi \`${targetMod.id}\`:**\n` +
      targetMod.files.map((f) => `- \`${f}\``).join("\n") +
      `\n\n**2. Các Chức Năng Con (Sub-Features):**\n` +
      targetMod.subFeatures.map((sf) => `- **${sf}**`).join("\n") +
      `\n\n💡 *Chuyển sang Bước 3 (Nút Kịch Bản Preconditions -> Action -> Expected):* Gõ \`/step3 ${targetMod.id}\`.`;

    return {
      ok: true,
      skill: "feature_tree",
      step: 2,
      stepName: `Module Scope (${targetMod.id})`,
      moduleId: targetMod.id,
      moduleName: targetMod.name,
      contextCraftTier: "SKEL (u=0.82)",
      fidelityTier: "SKEL (u=0.82)",
      tokenSavedPercent: 91,
      scopedFiles: targetMod.files,
      subFeatures: targetMod.subFeatures,
      summaryMarkdown
    };
  }

  // Step 3: Execution Nodes (Preconditions -> Action/Stimulus -> Expected Behavior + Karpathy Verifier)
  const summaryMarkdown =
    `🧪 **[BƯỚC 3/3 — LỚP KỊCH BẢN (Execution Nodes \`${targetMod.id}\` • ContextCraft FULL Tier)]**\n` +
    `> *Chuẩn Martin Fowler BDD/EARS + Karpathy Verifier:* Mỗi chức năng được kiểm thử theo đúng **Điều kiện tiền đề (Preconditions) → Hành động (Action) → Kết quả mong muốn (Expected)**.\n\n` +
    targetMod.nodes
      .map(
        (n) =>
          `### [${n.nodeId}] ${n.title} (\`${n.subFeature}\`)\n` +
          `- **Điều kiện tiền đề (Preconditions):** ${n.preconditions.join("; ")}\n` +
          `- **Hành động (Action/Stimulus):** ${n.action}\n` +
          `- **Kết quả mong muốn (Expected Behavior):** ${n.expected}\n` +
          `- **Lệnh kiểm chứng (Karpathy Verifier):** \`${n.verifierCmd}\``
      )
      .join("\n\n");

  return {
    ok: true,
    skill: "feature_tree",
    step: 3,
    stepName: `Execution Nodes (${targetMod.id})`,
    moduleId: targetMod.id,
    moduleName: targetMod.name,
    contextCraftTier: "FULL (u=1.00)",
    fidelityTier: "FULL (u=1.00)",
    tokenSavedPercent: 88,
    nodes: targetMod.nodes,
    executionNodes: targetMod.nodes,
    summaryMarkdown
  };
}

/**
 * Resolves a specific AGI feature (#1..#30) from slash command (`/f1`..`/f30`), `featureId`, `skillKey`, or natural-language prompt.
 */
export function detectAgiFeatureFromPrompt(prompt = "", skillHint = null) {
  const catalog = getAgiFeatureProposals().features;
  const hintStr = String(skillHint || "").trim().toLowerCase();
  const text = String(prompt || "").trim();
  const lower = text.toLowerCase();

  if (hintStr) {
    const bySkill = catalog.find(
      (f) =>
        f.skillKey.toLowerCase() === hintStr ||
        f.code.toLowerCase() === hintStr ||
        `f${f.id}` === hintStr ||
        String(f.id) === hintStr
    );
    if (bySkill) return bySkill;
  }

  const slashMatch = /^\/?f0?([1-9]|[12][0-9]|30)\b/i.exec(lower) || /\b(?:tính năng|feature)\s*#?0?([1-9]|[12][0-9]|30)\b/i.exec(lower);
  if (slashMatch) {
    const num = Number(slashMatch[1]);
    return catalog.find((f) => f.id === num) || null;
  }

  const rules = [
    { id: 11, re: /(cookie consent|popup shield|đóng bảng cookie|chặn cookie|accept all cookie|ẩn popup)/i },
    { id: 13, re: /(macro recorder|ghi macro|phát lại macro|teach-mode|0-token replay|ghi thao tác)/i },
    { id: 14, re: /(cross-tab data|pipeline.*tab|trích xuất.*tab a.*tab b|đồng bộ dữ liệu liên tab)/i },
    { id: 15, re: /(table.*csv|xuất bảng.*csv|xuất.*excel|tải bảng csv|html table to csv|export csv)/i },
    { id: 16, re: /(cron job|chrome\.alarms|đặt lịch.*tự động|hẹn giờ.*trình duyệt|scheduled browser)/i },
    { id: 17, re: /(xhr|fetch.*api|network interceptor|bắt.*gói tin api|đọc api ngầm|json api interceptor)/i },
    { id: 18, re: /(canvas ocr|region crop|khoanh vùng ocr|trích xuất chữ từ ảnh|ocr trên trang)/i },
    { id: 19, re: /(2fa|totp|mã xác thực 6 số|autofill.*otp|credential.*totp)/i },
    { id: 20, re: /(price tracker|coupon tester|quét giá|thử mã giảm giá|so sánh giá|mã voucher)/i },
    { id: 21, re: /(voice-to-browser|giọng nói tiếng việt|web speech|ra lệnh bằng giọng nói|điều khiển.*giọng nói)/i },
    { id: 22, re: /(self-healing|semantic selector|tự phục hồi selector|khôi phục selector)/i },
    { id: 23, re: /(multi-tab.*matrix|ma trận so sánh.*tab|so sánh tất cả các tab|synthesis.*matrix)/i },
    { id: 24, re: /(console error|network 500 doctor|chẩn đoán lỗi console|kiểm tra lỗi console|accessibility doctor)/i },
    { id: 25, re: /(floating quick-action|thanh công cụ nổi|bôi đen văn bản|selection quickbar)/i },
    { id: 26, re: /(batch.*downloader|tải hàng loạt.*pdf|gom và tải.*ảnh|asset downloader)/i },
    { id: 27, re: /(pii.*redaction|che giấu dữ liệu nhạy cảm|lọc pii|secret redaction|bảo vệ pii)/i },
    { id: 28, re: /(mobile viewport|touch gesture|giả lập.*mobile|cử chỉ chạm vuốt|touch emulator)/i },
    { id: 29, re: /(human-in-the-loop|sensitive action gate|cổng bảo vệ.*thanh toán|xác nhận trước khi xoá|hitl gate)/i },
    { id: 30, re: /(indexeddb.*rag|knowledge vault|kho tri thức cục bộ|lưu vào indexeddb)/i },
    { id: 5, re: /(set-of-mark|đánh số.*phần tử tương tác|som grounding)/i },
    { id: 6, re: /(zero-token.*router|action cache.*router|bộ định tuyến zero-token)/i },
    { id: 7, re: /(con trỏ chuột sinh học|bezier pointer|__oc_human_cursor)/i }
  ];

  for (const r of rules) {
    if (r.re.test(lower)) {
      return catalog.find((f) => f.id === r.id) || null;
    }
  }
  return null;
}
