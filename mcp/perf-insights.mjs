const MAX_INSIGHTS = 50;
const KB = 1024;
const DEFAULT_THIRD_PARTY_LIMIT = 10;
const DEFAULT_UNUSED_CSS_THRESHOLD = 0.4;
const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 };
const IMPACT_ORDER = { high: 0, medium: 1, low: 2 };
const LCP_WARNING = 2500;
const LCP_ERROR = 4000;
const FCP_WARNING = 1800;
const FCP_ERROR = 3000;
const TTFB_WARNING = 800;
const TTFB_ERROR = 1800;
const CLS_WARNING = 0.1;
const CLS_ERROR = 0.25;
const LONG_TASK_MIN = 50;
const LONG_TASK_WARNING = 200;
const LONG_TASK_ERROR = 500;
const SLOW_RESOURCE_MIN = 500;
const RENDER_BLOCKING_MIN = 50;
const THIRD_PARTY_RATIO = 0.3;
const THIRD_PARTY_BYTES = 200 * KB;
const IMAGE_TAGS = new Set(["img", "picture", "svg", "video", "canvas"]);
const ID = Object.freeze({
  lcpImage: "lcp-image-oversized",
  lcpSlow: "lcp-slow",
  fcpSlow: "fcp-slow",
  ttfbSlow: "ttfb-slow",
  clsShift: "cls-shift",
  longTask: "long-task",
  unusedCss: "unused-css",
  renderBlockingCss: "render-blocking-css",
  renderBlockingScript: "render-blocking-script",
  thirdPartyHeavy: "third-party-heavy",
  slowResource: "slow-resource",
});

const toNumber = (value) => {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

const toObject = (value) => {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  return {};
};

const toArray = (value) => (Array.isArray(value) ? value : []);

const round = (value, digits = 0) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

const formatMs = (value) => `${Math.round(value)}ms`;

const formatBytes = (value) => {
  if (!Number.isFinite(value) || value <= 0) return "0KB";
  if (value >= 1024 * 1024) return `${round(value / (1024 * 1024), 1)}MB`;
  return `${round(value / 1024, 1)}KB`;
};

const formatPercent = (value) => `${round(value * 100, 1)}%`;

const truncate = (value, max = 120) => {
  const text = String(value);
  return text.length > max ? `${text.slice(0, max - 3)}...` : text;
};

const parseUrl = (value, base) => {
  if (typeof value !== "string" || value.trim() === "") return null;
  let safeBase;
  if (typeof base === "string" && base.trim() !== "") {
    try {
      safeBase = new URL(base).href;
    } catch {
      safeBase = undefined;
    }
  }
  try {
    return new URL(value, safeBase);
  } catch {
    return null;
  }
};

const fileNameOf = (value) => {
  const parsed = parseUrl(value);
  if (!parsed) return truncate(value, 80);
  const parts = parsed.pathname.split("/").filter(Boolean);
  const name = parts.length > 0 ? parts[parts.length - 1] : parsed.host;
  return truncate(name, 80);
};

const readLayers = (value) => {
  const root = toObject(value);
  return [root, toObject(root.data), toObject(root.vitals), toObject(root.metrics)];
};

const readPerfNumber = (perf, key) => {
  for (const layer of readLayers(perf)) {
    const value = toNumber(layer[key]);
    if (value !== null) return value;
  }
  return null;
};

const readPerfValue = (perf, key) => {
  for (const layer of readLayers(perf)) {
    if (layer[key] !== undefined && layer[key] !== null) return layer[key];
  }
  return undefined;
};

const readPerfArray = (perf, key) => {
  const value = readPerfValue(perf, key);
  return Array.isArray(value) ? value : [];
};

const normalizeResources = (value) => {
  const entries = [];
  for (const item of toArray(value)) {
    const raw = toObject(item);
    const name = typeof raw.name === "string" && raw.name.trim() !== ""
      ? raw.name
      : typeof raw.url === "string" && raw.url.trim() !== ""
        ? raw.url
        : "";
    if (name === "") continue;
    const duration = toNumber(raw.duration);
    const durationMs = toNumber(raw.durationMs);
    const startTime = toNumber(raw.startTime);
    const startTimeMs = toNumber(raw.startTimeMs);
    const responseEnd = toNumber(raw.responseEnd);
    const transferSize = toNumber(raw.transferSize);
    const initiatorType = typeof raw.initiatorType === "string" && raw.initiatorType.trim() !== ""
      ? raw.initiatorType.trim().toLowerCase()
      : "other";
    const resolvedDuration = duration !== null ? duration : durationMs !== null ? durationMs : 0;
    const resolvedStart = startTime !== null ? startTime : startTimeMs !== null ? startTimeMs : 0;
    entries.push({
      name,
      duration: Math.max(0, resolvedDuration),
      transferSize: transferSize !== null ? Math.max(0, transferSize) : 0,
      initiatorType,
      startTime: Math.max(0, resolvedStart),
      responseEnd: responseEnd !== null ? Math.max(0, responseEnd) : Math.max(0, resolvedStart + resolvedDuration),
    });
  }
  return entries;
};

const readLongTasks = (perf) => {
  const longTasks = readPerfArray(perf, "longTasks");
  const source = longTasks.length > 0 ? longTasks : readPerfArray(perf, "loafEntries");
  const tasks = [];
  for (const item of source) {
    const raw = toObject(item);
    const duration = toNumber(raw.durationMs);
    const durationFallback = toNumber(raw.duration);
    const start = toNumber(raw.startTimeMs);
    const startFallback = toNumber(raw.startTime);
    const resolvedDuration = duration !== null ? duration : durationFallback !== null ? durationFallback : 0;
    const resolvedStart = start !== null ? start : startFallback !== null ? startFallback : 0;
    if (resolvedDuration > LONG_TASK_MIN) {
      tasks.push({ duration: resolvedDuration, startTime: Math.max(0, resolvedStart) });
    }
  }
  return tasks;
};

const readCulprit = (perf) => {
  let best = null;
  for (const item of readPerfArray(perf, "clsCulprits")) {
    const raw = toObject(item);
    const selector = typeof raw.selector === "string" ? raw.selector : "";
    if (selector === "") continue;
    const value = toNumber(raw.value);
    if (best === null || (value !== null && value > best.value)) {
      best = { selector, value: value !== null ? Math.max(0, value) : 0 };
    }
  }
  return best;
};

const makeInsight = ({ id, severity, impact, title, evidence, selector, url, metric, fix }) => {
  const insight = { id, severity, impact, title, evidence };
  if (typeof selector === "string" && selector !== "") insight.selector = selector;
  if (typeof url === "string" && url !== "") insight.url = url;
  if (metric && typeof metric.name === "string" && Number.isFinite(metric.value) && Number.isFinite(metric.threshold)) {
    insight.metric = { name: metric.name, value: metric.value, threshold: metric.threshold };
  }
  insight.fix = fix;
  return insight;
};

const sortInsights = (insights) => insights
  .map((insight, index) => ({ insight, index }))
  .sort((a, b) => {
    const severityA = SEVERITY_ORDER[a.insight.severity] ?? 3;
    const severityB = SEVERITY_ORDER[b.insight.severity] ?? 3;
    if (severityA !== severityB) return severityA - severityB;
    const impactA = IMPACT_ORDER[a.insight.impact] ?? 3;
    const impactB = IMPACT_ORDER[b.insight.impact] ?? 3;
    if (impactA !== impactB) return impactA - impactB;
    return a.index - b.index;
  })
  .map((item) => item.insight);

export function summarizeThirdParty(resources, options = {}) {
  const { limit = DEFAULT_THIRD_PARTY_LIMIT, documentUrl } = toObject(options);
  const entries = normalizeResources(resources);
  const documentHost = parseUrl(documentUrl)?.host ?? "";
  const hasDocumentHost = documentHost !== "";
  const groups = new Map();
  let totalBytes = 0;
  for (const entry of entries) {
    const host = parseUrl(entry.name, documentUrl)?.host ?? "";
    if (host === "") continue;
    totalBytes += entry.transferSize;
    const current = groups.get(host) ?? { host, bytes: 0, count: 0 };
    current.bytes += entry.transferSize;
    current.count += 1;
    groups.set(host, current);
  }
  const parsedLimit = toNumber(limit);
  const max = parsedLimit === null ? DEFAULT_THIRD_PARTY_LIMIT : Math.max(0, Math.floor(parsedLimit));
  const rows = [];
  for (const group of groups.values()) {
    if (hasDocumentHost && group.host === documentHost) continue;
    const row = {
      host: group.host,
      bytes: group.bytes,
      count: group.count,
      ratio: totalBytes > 0 ? round(group.bytes / totalBytes, 4) : 0,
    };
    if (hasDocumentHost) row.thirdParty = true;
    rows.push(row);
  }
  return rows.sort((a, b) => b.bytes - a.bytes).slice(0, max);
}

const findRenderBlocking = (resources, documentUrl, domContentLoadedMs) => {
  const dcl = toNumber(domContentLoadedMs);
  if (dcl === null || dcl < 0) return [];
  const findings = [];
  for (const entry of normalizeResources(resources)) {
    if (entry.initiatorType !== "link" && entry.initiatorType !== "script") continue;
    if (!(entry.startTime < dcl)) continue;
    const duration = entry.responseEnd - entry.startTime;
    if (!(duration > RENDER_BLOCKING_MIN)) continue;
    const parsed = parseUrl(entry.name, documentUrl);
    findings.push({
      name: entry.name,
      url: parsed ? parsed.href : entry.name,
      initiatorType: entry.initiatorType,
      duration: round(duration, 0),
      startTime: round(entry.startTime, 0),
      domContentLoadedMs: dcl,
    });
  }
  return findings.sort((a, b) => b.duration - a.duration);
};

export function detectRenderBlocking(resources, options = {}) {
  const { documentUrl, domContentLoadedMs } = toObject(options);
  return findRenderBlocking(resources, documentUrl, domContentLoadedMs).map((finding) => ({
    url: finding.url,
    initiatorType: finding.initiatorType,
    duration: finding.duration,
    startTime: finding.startTime,
    domContentLoadedMs: finding.domContentLoadedMs,
  }));
}

export function detectUnusedCss(cssRuleUsage, options = {}) {
  const { threshold = DEFAULT_UNUSED_CSS_THRESHOLD } = toObject(options);
  const root = toObject(cssRuleUsage);
  const rules = Array.isArray(cssRuleUsage) ? cssRuleUsage : toArray(root.ruleUsage);
  const parsedThreshold = toNumber(threshold);
  const limit = parsedThreshold === null
    ? DEFAULT_UNUSED_CSS_THRESHOLD
    : Math.min(1, Math.max(0, parsedThreshold));
  let totalBytes = 0;
  let usedBytes = 0;
  let ruleCount = 0;
  let usedRuleCount = 0;
  for (const item of rules) {
    const raw = toObject(item);
    const start = toNumber(raw.startOffset);
    const end = toNumber(raw.endOffset);
    if (start === null || end === null) continue;
    const size = end - start;
    if (!(size > 0)) continue;
    totalBytes += size;
    ruleCount += 1;
    if (raw.used === true) {
      usedBytes += size;
      usedRuleCount += 1;
    }
  }
  const unusedBytes = Math.max(0, totalBytes - usedBytes);
  const unusedRatio = totalBytes > 0 ? unusedBytes / totalBytes : 0;
  return {
    totalBytes,
    usedBytes,
    unusedBytes,
    unusedRatio: round(unusedRatio, 4),
    threshold: limit,
    ruleCount,
    usedRuleCount,
    triggered: totalBytes > 0 && unusedRatio >= limit,
  };
}

const isImageSelector = (selector) => {
  if (typeof selector !== "string" || selector.trim() === "") return false;
  const tag = selector.trim().match(/^[a-z][a-z0-9-]*/i)?.[0]?.toLowerCase() ?? "";
  if (IMAGE_TAGS.has(tag)) return true;
  return /(^|[\s>+~.#_-])(img|image|photo|picture|thumb)([\s>+~.#_:-]|$)/i.test(selector);
};

const buildVitalInsights = (perf, pageUrl) => {
  const insights = [];
  const lcp = readPerfNumber(perf, "lcpMs");
  if (lcp !== null && lcp > LCP_WARNING) {
    const isError = lcp > LCP_ERROR;
    const rawLcpElement = readPerfValue(perf, "lcpElement");
    const lcpElement = typeof rawLcpElement === "string"
      ? rawLcpElement
      : typeof toObject(rawLcpElement).selector === "string"
        ? toObject(rawLcpElement).selector
        : "";
    const selector = lcpElement.trim() !== "" ? lcpElement.trim() : undefined;
    const looksLikeImage = isImageSelector(selector);
    const elementDetail = selector ? `, element ${selector}` : "";
    insights.push(makeInsight({
      id: looksLikeImage ? ID.lcpImage : ID.lcpSlow,
      severity: isError ? "error" : "warning",
      impact: isError ? "high" : "medium",
      title: looksLikeImage ? "Ảnh LCP chưa được tối ưu" : "LCP quá chậm",
      evidence: `LCP ${formatMs(lcp)} > ${LCP_WARNING}ms${elementDetail}`,
      selector,
      url: !selector && pageUrl ? pageUrl : undefined,
      metric: { name: "LCP", value: round(lcp, 0), threshold: LCP_WARNING },
      fix: looksLikeImage
        ? "Nén ảnh LCP sang WebP/AVIF, resize đúng khung hiển thị, thêm width/height và preload với fetchpriority=high."
        : "Giảm TTFB bằng cache/CDN, preload tài nguyên LCP, loại bỏ CSS/JS chặn render và long task trước thời điểm LCP.",
    }));
  }
  const fcp = readPerfNumber(perf, "fcpMs");
  if (fcp !== null && fcp > FCP_WARNING) {
    const isError = fcp > FCP_ERROR;
    const ttfb = readPerfNumber(perf, "ttfbMs");
    const ttfbDetail = ttfb !== null ? `, TTFB ${formatMs(ttfb)}` : "";
    insights.push(makeInsight({
      id: ID.fcpSlow,
      severity: isError ? "error" : "warning",
      impact: isError ? "high" : "medium",
      title: "FCP quá chậm",
      evidence: `FCP ${formatMs(fcp)} > ${FCP_WARNING}ms${ttfbDetail}`,
      url: pageUrl,
      metric: { name: "FCP", value: round(fcp, 0), threshold: FCP_WARNING },
      fix: "Inline CSS critical, defer script không cần thiết, preconnect tới origin chính và giảm TTFB để nội dung đầu hiển thị sớm.",
    }));
  }
  const ttfb = readPerfNumber(perf, "ttfbMs");
  if (ttfb !== null && ttfb > TTFB_WARNING) {
    const isError = ttfb > TTFB_ERROR;
    insights.push(makeInsight({
      id: ID.ttfbSlow,
      severity: isError ? "error" : "warning",
      impact: isError ? "high" : "medium",
      title: "TTFB quá chậm",
      evidence: `TTFB ${formatMs(ttfb)} > ${TTFB_WARNING}ms`,
      url: pageUrl,
      metric: { name: "TTFB", value: round(ttfb, 0), threshold: TTFB_WARNING },
      fix: "Bật cache HTML tại CDN/edge, giảm thời gian xử lý server và truy vấn DB, loại bỏ redirect không cần thiết.",
    }));
  }
  const cls = readPerfNumber(perf, "cls");
  if (cls !== null && cls > CLS_WARNING) {
    const isError = cls > CLS_ERROR;
    const culprit = readCulprit(perf);
    const culpritDetail = culprit ? `, culprit ${culprit.selector} (${culprit.value})` : "";
    insights.push(makeInsight({
      id: ID.clsShift,
      severity: isError ? "error" : "warning",
      impact: isError ? "high" : "medium",
      title: "CLS cao, bố cục nhảy khi tải",
      evidence: `CLS ${round(cls, 4)} > ${CLS_WARNING}${culpritDetail}`,
      selector: culprit?.selector,
      url: pageUrl,
      metric: { name: "CLS", value: round(cls, 4), threshold: CLS_WARNING },
      fix: "Đặt width/height hoặc aspect-ratio cho ảnh, iframe và media; chừa sẵn chỗ cho banner/quảng cáo; không chèn DOM phía trên nội dung đã render.",
    }));
  }
  return insights;
};

const buildLongTaskInsight = (perf) => {
  const tasks = readLongTasks(perf);
  if (tasks.length === 0) return null;
  let longest = tasks[0];
  for (const task of tasks) {
    if (task.duration > longest.duration) longest = task;
  }
  const isError = longest.duration > LONG_TASK_ERROR;
  const shouldWarn = tasks.length >= 3 || longest.duration > LONG_TASK_WARNING;
  if (!isError && !shouldWarn) return null;
  return makeInsight({
    id: ID.longTask,
    severity: isError ? "error" : "warning",
    impact: isError ? "high" : "medium",
    title: "Long task chặn tương tác",
    evidence: `${tasks.length} long task > ${LONG_TASK_MIN}ms, dài nhất ${formatMs(longest.duration)} tại ${formatMs(longest.startTime)}`,
    metric: {
      name: "longTaskMaxMs",
      value: round(longest.duration, 0),
      threshold: isError ? LONG_TASK_ERROR : LONG_TASK_WARNING,
    },
    fix: "Chia nhỏ task > 50ms bằng yield/setTimeout hoặc scheduler.yield, trì hoãn script không cần thiết và giảm xử lý JS khi tải.",
  });
};

const buildUnusedCssInsight = (cssRuleUsage) => {
  const result = detectUnusedCss(cssRuleUsage);
  if (!result.triggered) return null;
  const unusedRules = Math.max(0, result.ruleCount - result.usedRuleCount);
  return makeInsight({
    id: ID.unusedCss,
    severity: "warning",
    impact: result.unusedRatio >= 0.7 ? "high" : "medium",
    title: "CSS không dùng chiếm phần lớn",
    evidence: `${formatPercent(result.unusedRatio)} CSS không dùng (${result.unusedBytes}/${result.totalBytes} byte, ${unusedRules}/${result.ruleCount} rule không dùng)`,
    metric: { name: "unusedCssRatio", value: result.unusedRatio, threshold: result.threshold },
    fix: "Tách CSS theo route và PurgeCSS phần không dùng, chỉ tải stylesheet cần cho màn hình đầu; kiểm tra rule bị vô hiệu do media query hoặc component chưa render.",
  });
};

const buildRenderBlockingInsights = (findings) => findings.map((finding) => {
  const isCss = finding.initiatorType === "link";
  return makeInsight({
    id: isCss ? ID.renderBlockingCss : ID.renderBlockingScript,
    severity: "warning",
    impact: finding.duration >= 500 ? "high" : "medium",
    title: isCss ? "CSS chặn render" : "Script chặn render",
    evidence: `${fileNameOf(finding.url)} chặn render ${formatMs(finding.duration)}, bắt đầu tại ${formatMs(finding.startTime)}, DCL ${formatMs(finding.domContentLoadedMs)}`,
    url: finding.url,
    metric: { name: "renderBlockingMs", value: finding.duration, threshold: RENDER_BLOCKING_MIN },
    fix: isCss
      ? "Inline CSS critical cho above-the-fold, preload stylesheet còn lại và đổi media sang all sau khi tải xong; bỏ stylesheet không dùng."
      : "Thêm defer hoặc type=module cho script, hoặc chuyển sang tải bất đồng bộ sau DOMContentLoaded nếu không cần chạy sớm.",
  });
});

const buildThirdPartyInsights = (resources, pageUrl) => {
  const documentHost = parseUrl(pageUrl)?.host ?? "";
  if (documentHost === "") return [];
  const insights = [];
  for (const origin of summarizeThirdParty(resources, { limit: MAX_INSIGHTS, documentUrl: pageUrl })) {
    if (origin.thirdParty !== true) continue;
    if (!(origin.ratio > THIRD_PARTY_RATIO)) continue;
    if (!(origin.bytes > THIRD_PARTY_BYTES)) continue;
    insights.push(makeInsight({
      id: ID.thirdPartyHeavy,
      severity: "warning",
      impact: origin.ratio >= 0.6 ? "high" : "medium",
      title: "Third-party chiếm nhiều băng thông",
      evidence: `${origin.host} chiếm ${formatBytes(origin.bytes)} (${formatPercent(origin.ratio)} tổng transferSize) với ${origin.count} request`,
      metric: { name: "thirdPartyTransferRatio", value: origin.ratio, threshold: THIRD_PARTY_RATIO },
      fix: `Tự host hoặc proxy tài nguyên của ${origin.host}, thêm preconnect/dns-prefetch, lazy-load widget và rà soát request không cần thiết.`,
    }));
  }
  return insights;
};

const resourceFix = (entry) => {
  if (entry.initiatorType === "img") {
    return "Nén ảnh sang WebP/AVIF, resize đúng khung hiển thị, thêm width/height và lazy-load nếu ảnh nằm dưới màn hình đầu.";
  }
  if (entry.initiatorType === "script") {
    return "Code-split hoặc defer script, bỏ phần không dùng và nén bằng brotli; kiểm tra lại logic khởi tạo nặng.";
  }
  if (entry.initiatorType === "css" || entry.initiatorType === "link") {
    return "Tách CSS theo route, PurgeCSS phần không dùng, nén bằng brotli và cache dài hạn.";
  }
  if (entry.initiatorType === "font") {
    return "Subset font theo ngôn ngữ, dùng woff2, preload font chính và đặt font-display: swap.";
  }
  if (entry.initiatorType === "xmlhttprequest" || entry.initiatorType === "fetch") {
    return "Giảm payload API, bật cache hoặc ETag, gộp request và kiểm tra thời gian xử lý phía server.";
  }
  return "Nén bằng brotli, bật cache CDN, giảm kích thước payload và lazy-load nếu không cần cho màn hình đầu.";
};

const buildSlowResourceInsights = (resources, blockedNames) => {
  const slow = normalizeResources(resources)
    .filter((entry) => !blockedNames.has(entry.name))
    .filter((entry) => entry.duration >= SLOW_RESOURCE_MIN)
    .sort((a, b) => b.duration - a.duration);
  const insights = [];
  for (const entry of slow) {
    const transfer = entry.transferSize > 0 ? `, transfer ${formatBytes(entry.transferSize)}` : "";
    insights.push(makeInsight({
      id: ID.slowResource,
      severity: "warning",
      impact: entry.duration >= 2000 ? "high" : entry.duration >= 1000 ? "medium" : "low",
      title: "Tài nguyên tải chậm",
      evidence: `${fileNameOf(entry.name)} tải ${formatMs(entry.duration)}${transfer}`,
      url: entry.name,
      metric: { name: "resourceDurationMs", value: round(entry.duration, 0), threshold: SLOW_RESOURCE_MIN },
      fix: resourceFix(entry),
    }));
  }
  return insights;
};

export function analyzePerformance(input) {
  try {
    const data = toObject(input);
    const perf = toObject(data.perf);
    const inputUrl = typeof data.url === "string" && data.url.trim() !== "" ? data.url : undefined;
    const perfUrlValue = readPerfValue(perf, "url");
    const perfUrl = typeof perfUrlValue === "string" && perfUrlValue.trim() !== "" ? perfUrlValue : undefined;
    const pageUrl = inputUrl ?? perfUrl;
    const longTask = buildLongTaskInsight(perf);
    const unusedCss = buildUnusedCssInsight(data.cssRuleUsage);
    const blocking = findRenderBlocking(data.resources, pageUrl, readPerfNumber(perf, "domContentLoadedMs"));
    const blockedNames = new Set(blocking.map((finding) => finding.name));
    const insights = [
      ...buildVitalInsights(perf, pageUrl),
      ...(longTask ? [longTask] : []),
      ...(unusedCss ? [unusedCss] : []),
      ...buildRenderBlockingInsights(blocking),
      ...buildThirdPartyInsights(data.resources, pageUrl),
      ...buildSlowResourceInsights(data.resources, blockedNames),
    ];
    return sortInsights(insights).slice(0, MAX_INSIGHTS);
  } catch {
    return [];
  }
}

export function buildInsights(input) {
  return analyzePerformance(input);
}
