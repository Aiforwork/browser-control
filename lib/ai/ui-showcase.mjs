// Showcase cards + tab groups (T7.2).

export function getShowcaseInteractiveCards() {
  return [
    {
      id: "card_pasta",
      index: 1,
      domain: "cdp-agent.opencode",
      title: "1. Tự động Điều khiển DOM (Click · Điền Form · Cuộn trang)",
      description:
        "AI tự động quét nút bấm, ô nhập liệu và liên kết trên tab hiện tại để click, điền biểu mẫu, cuộn trang và điều hướng trực tiếp qua CDP.",
      ctaLabel: "Thử ngay",
      skillAction: "browser_act",
      prompt: "Quét các phần tử tương tác trên trang web này, cuộn trang kiểm tra và tóm tắt cấu trúc"
    },
    {
      id: "card_word",
      index: 2,
      domain: "word-studio.opencode",
      title: "2. Soạn thảo & Chỉnh sửa Word / Google Docs",
      description:
        "Đọc nội dung trang web đang mở, dùng Gemini 3.5 Flash biên tập nội dung trực tiếp vào Word Online hoặc xuất file Word (.doc).",
      ctaLabel: "Thử ngay",
      skillAction: "word_edit",
      prompt: "đọc brower đang mở và sửa file thành chủ đề bất kỳ về cntt gồm 100 chữ"
    },
    {
      id: "card_ppt",
      index: 3,
      domain: "slides-studio.opencode",
      title: "3. Tạo Slide thuyết trình PowerPoint Online (PPT 16:9)",
      description:
        "Tự động điền Tiêu đề & Nội dung vào các slide trên PowerPoint Online hoặc khởi tạo bộ Slide HTML5/SVG trực quan.",
      ctaLabel: "Thử ngay",
      skillAction: "ppt_create",
      prompt: "đọc trình duyệt đang mở và tạo 3 slide thuyết trình về Trí tuệ nhân tạo trong CNTT"
    },
    {
      id: "card_web",
      index: 4,
      domain: "deep-reader.opencode",
      title: "4. Đọc hiểu Web & Chuỗi 10-Prompt Loop",
      description:
        "Trích xuất bài viết, bảng biểu, liên kết từ các tab đang mở (@tab) và chạy chuỗi 10 Prompt liên hoàn (Output n → Input n+1).",
      ctaLabel: "Thử ngay",
      skillAction: "web_read",
      prompt: "/read Đọc hiểu sâu và tóm tắt điều hành trang web hiện tại"
    }
  ];
}

/**
 * Tab grouping preview (`runTabGroupSkill`):
 * Categorizes open browser tabs into suggested semantic groups without moving or grouping tabs.
 */
export async function runTabGroupSkill({ tabsList = null } = {}) {
  let rawTabs = Array.isArray(tabsList) ? tabsList : null;
  if (!rawTabs && typeof chrome !== "undefined" && chrome?.tabs?.query) {
    try {
      rawTabs = await chrome.tabs.query({});
    } catch (_) {
      rawTabs = [];
    }
  }
  if (!Array.isArray(rawTabs)) rawTabs = [];

  const GROUP_DEFS = [
    {
      id: "design",
      label: "🎨 Thiết kế & Slide",
      color: "purple",
      badgeColor: "#a855f7",
      match: (u, t) =>
        /(canva\.com|figma\.com|drawsi|magnific|powerpoint|presentation|slides|adobe|dribbble|behance)/i.test(u) ||
        /(slide|thuyết trình|thiết kế|design|canva|powerpoint|poster|banner)/i.test(t)
    },
    {
      id: "office",
      label: "📄 Tài liệu & Văn phòng",
      color: "blue",
      badgeColor: "#3b82f6",
      match: (u, t) =>
        /(onedrive\.live\.com|sharepoint\.com|officeapps\.live\.com|docs\.google\.com|notion\.so|\.docx|\.xlsx)/i.test(u) ||
        /(word|document|tài liệu|báo cáo|văn bản|excel|spreadsheet)/i.test(t)
    },
    {
      id: "research",
      label: "🔍 Nghiên cứu & Tìm kiếm",
      color: "cyan",
      badgeColor: "#06b6d4",
      match: (u, t) =>
        /(google\.com\/search|bing\.com|wikipedia\.org|scholar\.google|github\.com|stackoverflow\.com)/i.test(u) ||
        /(tìm kiếm|search|tra cứu|nghiên cứu|wiki)/i.test(t)
    },
    {
      id: "media",
      label: "🎬 Đa phương tiện & Video",
      color: "red",
      badgeColor: "#ef4444",
      match: (u, t) =>
        /(youtube\.com|youtu\.be|vimeo\.com|tiktok\.com|spotify\.com|netflix\.com)/i.test(u) ||
        /(youtube|video|nhạc|music|phim)/i.test(t)
    },
    {
      id: "general",
      label: "💻 Công cụ & Web khác",
      color: "green",
      badgeColor: "#10b981",
      match: () => true
    }
  ];

  const buckets = new Map(GROUP_DEFS.map((g) => [g.id, { ...g, tabs: [] }]));
  const validTabs = [];

  for (const tab of rawTabs) {
    if (!tab || tab.incognito) continue;
    const url = String(tab.url || "");
    if (!/^https?:\/\//i.test(url)) continue;
    const title = String(tab.title || url).trim();
    let domain = "web";
    try {
      domain = new URL(url).hostname.replace(/^www\./, "");
    } catch (_) {}
    const def = GROUP_DEFS.find((g) => g.match(url, title)) || GROUP_DEFS[GROUP_DEFS.length - 1];
    const item = {
      id: tab.id,
      windowId: tab.windowId,
      index: tab.index ?? 0,
      active: Boolean(tab.active),
      title: title.slice(0, 90),
      url,
      domain,
      groupId: def.id,
      groupLabel: def.label
    };
    buckets.get(def.id).tabs.push(item);
    validTabs.push(item);
  }

  const activeGroups = [];
  for (const def of GROUP_DEFS) {
    const b = buckets.get(def.id);
    if (b.tabs.length > 0) {
      activeGroups.push({
        id: b.id,
        label: b.label,
        color: b.color,
        badgeColor: b.badgeColor,
        count: b.tabs.length,
        tabs: b.tabs
      });
    }
  }

  const summaryMarkdown = activeGroups.length > 0
    ? `Gợi ý nhóm tab (chưa thay đổi tab nào):\n\n` + activeGroups.map((g) =>
        `### ${g.label} (${g.count} tab)\n` + g.tabs.map((t) => `- **[${t.title}]** (\`${t.domain}\`)`).join("\n")
      ).join("\n\n")
    : "Không tìm thấy tab web HTTP(S) nào đang mở.";

  return {
    ok: true,
    skill: "tab_group",
    status: "preview",
    applied: false,
    totalTabs: validTabs.length,
    groupCount: activeGroups.length,
    reorderedCount: 0,
    groupedCount: 0,
    groups: activeGroups,
    summaryMarkdown
  };
}

