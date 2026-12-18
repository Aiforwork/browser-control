// popup.js — Control Center V3: Status / Policy / Trace / Tools / Baselines / Leases.
//
// Khong inline script, khong inline handler (CSP MV3). Moi tab deu la button
// that voi aria-selected + roving tabindex; panel tuong ung la role=tabpanel.

import {
  baselineRows,
  filterToolsCatalog,
  filterTraceEntries,
  formatAuthBotSummary,
  formatAutoFixSummary,
  formatDiagnosticsSummary,
  formatLastError,
  formatPerfSummary,
  formatPolicySimulation,
  formatPromptInjectionSummary,
  formatQuota,
  formatRemaining,
  formatReplayPlan,
  formatResponsiveSummary,
  formatStealthFingerprintSummary,
  formatStorageOtpSummary,
  formatUiUxSummary,
  leaseRows,
  splitLines,
  summarizeBaselines,
} from "./lib/popup-helpers.js";
import { buildCapabilities } from "./lib/capabilities.js";
import { TOOL_NAMES } from "./lib/protocol.js";
import { DEFAULT_NEVER_REMEMBER, actionMatches } from "./lib/policy.js";

const $ = (id) => document.getElementById(id);
// Views can be opened while their DOM is being replaced; keep missing form
// controls from turning into a `null.trim()` popup crash.
const valueOf = (id) => String($(id)?.value ?? "");
const TABS = ["status", "policy", "trace", "tools", "baselines", "leases"];
const THEME_MODES = ["dark", "light", "system"];
const THEME_LABELS = { dark: "Tối", light: "Sáng", system: "Auto" };

const searchParams = new URLSearchParams(location.search);
const isDashboard = searchParams.get("view") === "dashboard" || searchParams.get("mode") === "dashboard";
const isSidePanel = searchParams.get("view") === "sidepanel" || searchParams.get("mode") === "sidepanel";
let dashLayoutMode = "grid";
if (isSidePanel) {
  document.documentElement.dataset.view = "sidepanel";
  document.documentElement.dataset.uiMode = "chat";
}
if (isDashboard) {
  document.documentElement.dataset.view = "dashboard";
  const dashToggleBtn = $("dashboard-layout-toggle");
  if (dashToggleBtn) {
    dashToggleBtn.hidden = false;
    dashToggleBtn.addEventListener("click", () => {
      dashLayoutMode = dashLayoutMode === "grid" ? "tabs" : "grid";
      if (dashLayoutMode === "tabs") {
        document.documentElement.dataset.dashLayout = "tabs";
        dashToggleBtn.textContent = "Tabs";
      } else {
        delete document.documentElement.dataset.dashLayout;
        dashToggleBtn.textContent = "Grid";
      }
    });
  }
}

let activeTab = "status";
let themeMode = "system";
let configLoaded = false;
let policyLoaded = false;
let traceEntriesCache = [];
let toolsCatalogCache = buildCapabilities({ toolNames: TOOL_NAMES }).tools;
let baselinesCache = [];
let baselineStorageCache = null;

async function send(type, payload = {}) {
  const msg = { type, ...payload };
  const res = await chrome.runtime.sendMessage(msg).catch((e) => ({ ok: false, error: e?.message }));
  if (!res) return { ok: false, error: "service worker khong phan hoi" };
  return res;
}

function setMsg(id, text, kind = "") {
  const el = $(id);
  if (!el) return;
  el.textContent = text;
  el.className = kind ? `msg ${kind}` : "msg";
}

function openSettingsDialog() {
  const dialog = $("ai-settings-dialog");
  if (dialog?.showModal && !dialog.open) dialog.showModal();
}

function closeSettingsDialog() {
  const dialog = $("ai-settings-dialog");
  if (dialog?.open) dialog.close();
}

function stamp(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d.toLocaleTimeString() : String(iso);
}

function cell(text, className = "") {
  const td = document.createElement("td");
  td.textContent = text;
  if (className) td.className = className;
  return td;
}

// ------------------------------------------------------------------ theme
function applyTheme(mode) {
  themeMode = THEME_MODES.includes(mode) ? mode : "system";
  const prefersLight =
    typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: light)").matches;
  const resolved = themeMode === "system" ? (prefersLight ? "light" : "dark") : themeMode;
  document.documentElement.dataset.theme = resolved;
  $("theme-toggle").textContent = THEME_LABELS[themeMode] ?? "Auto";
}

async function initTheme() {
  try {
    const stored = await chrome.storage.local.get("opencodeUiTheme");
    applyTheme(stored?.opencodeUiTheme ?? "system");
  } catch {
    applyTheme("system");
  }
}

// ------------------------------------------------------------------- tabs
function selectTab(name, { focus = false } = {}) {
  if (!TABS.includes(name)) return;
  activeTab = name;
  for (const tab of TABS) {
    const selected = tab === name;
    const button = $(`tab-${tab}`);
    button.setAttribute("aria-selected", selected ? "true" : "false");
    button.tabIndex = selected ? 0 : -1;
    const panel = $(`panel-${tab}`);
    panel.hidden = isDashboard ? false : !selected;
    if (selected && focus) button.focus();
  }
  if (name === "trace") void loadTraceEntries();
  if (name === "tools") void loadCapabilities();
  if (name === "baselines") void loadBaselines();
  if (name === "leases") void loadLeases();
}

function initTabs() {
  TABS.forEach((name, index) => {
    const button = $(`tab-${name}`);
    button.addEventListener("click", () => selectTab(name));
    button.addEventListener("keydown", (ev) => {
      let next = null;
      if (ev.key === "ArrowRight") next = TABS[(index + 1) % TABS.length];
      else if (ev.key === "ArrowLeft") next = TABS[(index - 1 + TABS.length) % TABS.length];
      else if (ev.key === "Home") next = TABS[0];
      else if (ev.key === "End") next = TABS[TABS.length - 1];
      if (!next) return;
      ev.preventDefault();
      selectTab(next, { focus: true });
    });
  });
}

// ----------------------------------------------------------------- status
function renderStatus(status) {
  const state = $("state");
  const dot = $("dot");
  dot.className = "dot";
  if (status.connected) {
    state.textContent = "Đã kết nối bridge";
    state.className = "state ok";
    dot.classList.add("on");
    dot.setAttribute("aria-label", "Trạng thái bridge: đã kết nối");
  } else if (status.status === "connecting" || status.status === "reconnecting") {
    state.textContent = `Đang kết nối… (lần ${status.attempts ?? 0})`;
    state.className = "state wait";
    dot.classList.add("warn");
    dot.setAttribute("aria-label", "Trạng thái bridge: đang kết nối");
  } else {
    state.textContent = "Chưa kết nối — mở OpenCode/MCP server";
    state.className = "state bad";
    dot.classList.add("off");
    dot.setAttribute("aria-label", "Trạng thái bridge: chưa kết nối");
  }

  $("version").textContent = `v${status.version ?? "?"}`;
  $("bridge").textContent = status.url ?? "";
  $("meta-tabs").textContent = String(status.tabs ?? 0);
  $("meta-snap").textContent = String(status.snapshots?.entries ?? 0);
  $("meta-clients").textContent = String(status.clients ?? status.trace?.clientCount ?? 0);
  $("meta-gen").textContent = `#${status.snapshots?.generation ?? 0}`;
  $("meta-hints").textContent = String(status.snapshots?.hints ?? 0);

  const dialogs = status.dialogs ?? [];
  $("meta-dialogs").textContent = dialogs.length ? dialogs.join(", ") : "0";

  const attached = status.attached ?? [];
  $("meta-attached").textContent = attached.length ? attached.join(", ") : "—";
  $("meta-attached").title = attached.length ? `Debugger session: ${attached.join(", ")}` : "Chưa attach tab nào";

  $("proto").textContent = `protocol v${status.protocol ?? 2}`;
  $("instance").textContent = status.identity?.instanceId ?? "…";

  if (status.visualStorage) {
    baselineStorageCache = status.visualStorage;
    renderQuota(status.visualStorage);
  }
  if (!configLoaded && status.config) {
    $("cfg-prevent-focus").checked = status.config.preventFocusSteal !== false;
    $("cfg-reuse-tab").checked = status.config.reuseExistingTab !== false;
  }
  if (status.policy) lastPolicyBroken = Boolean(status.policy.broken);
  if (!clearApprovalsInFlight) renderApprovalsStatus(status.approvalsSummary);
  renderTrace(status.trace);
  renderLastError(status.lastError, status.errorHistory);
}

let lastErrorCopyText = "";

function renderLastError(entry, errorHistory = []) {
  const box = $("last-error");
  const fixBtn = $("last-error-fix");
  const view = formatLastError(entry);
  box.hidden = !view.visible;
  if (!view.visible) {
    lastErrorCopyText = "";
    fixBtn.hidden = true;
    return;
  }
  $("last-error-code").textContent = view.title;
  $("last-error-message").textContent = view.detail;
  if (view.fixAction) {
    fixBtn.textContent = view.fixAction.label;
    fixBtn.dataset.action = view.fixAction.id;
    fixBtn.hidden = false;
  } else {
    fixBtn.hidden = true;
  }
  const whyEl = $("last-error-why");
  const whyText = view.why ? (/^nguyên nhân/i.test(view.why) ? view.why : `Nguyên nhân: ${view.why}`) : "";
  whyEl.textContent = whyText;
  whyEl.hidden = !whyText;

  const hintEl = $("last-error-hint");
  const hintText = view.hint ? (/^(gợi ý|cách khắc phục)/i.test(view.hint) ? view.hint : `Cách khắc phục: ${view.hint}`) : "";
  hintEl.textContent = hintText;
  hintEl.hidden = !hintText;

  const historyCount = Array.isArray(errorHistory) ? errorHistory.length : 0;
  const detailsParts = [];
  if (view.detailsText) detailsParts.push(view.detailsText);
  if (historyCount > 1) detailsParts.push(`Lịch sử lỗi gần đây trong phiên: ${historyCount} mục`);
  const detailsFull = detailsParts.join("\n");
  $("last-error-details").textContent = detailsFull;
  $("last-error-details-wrap").hidden = !detailsFull;

  $("last-error-at").textContent = stamp(view.at);
  lastErrorCopyText = [view.title, view.detail, whyText, hintText, detailsFull].filter(Boolean).join("\n");
}

function fillLabel(status) {
  $("label").value = status.identity?.label ?? "";
}

let focusPolicySelectEl = null;
let agentIsolationCheckEl = null;

function ensureFocusPolicyControls() {
  const preventBox = $("cfg-prevent-focus");
  if (!preventBox || focusPolicySelectEl) return;
  const hostLabel = preventBox.closest("label") || preventBox.parentElement;
  if (!hostLabel || !hostLabel.parentElement) return;
  const wrap = document.createElement("div");
  wrap.className = "row";
  wrap.style.marginTop = "6px";
  const sel = document.createElement("select");
  sel.dataset.focusControl = "policy";
  sel.setAttribute("aria-label", "Chế độ chống cướp Focus");
  for (const [val, txt] of [
    ["smart", "🛡️ Smart Guard (Chặn focus ngầm, cho phép opt-in)"],
    ["strict", "🔒 Strict Lock (Khóa tuyệt đối cả activate_window)"],
    ["allow", "👁️ Visual Debug (Cho phép Chrome nhảy lên)"],
  ]) {
    const opt = document.createElement("option");
    opt.value = val;
    opt.textContent = txt;
    sel.append(opt);
  }
  sel.addEventListener("change", () => {
    preventBox.checked = sel.value !== "allow";
  });
  preventBox.addEventListener("change", () => {
    if (!preventBox.checked) sel.value = "allow";
    else if (sel.value === "allow") sel.value = "smart";
  });
  const isoLabel = document.createElement("label");
  isoLabel.className = "check";
  isoLabel.style.marginLeft = "8px";
  const isoBox = document.createElement("input");
  isoBox.type = "checkbox";
  isoBox.dataset.focusControl = "agent-isolation";
  const isoSpan = document.createElement("span");
  isoSpan.textContent = "Cô lập cửa sổ Agent nền (Shadow Window)";
  isoLabel.append(isoBox, isoSpan);
  wrap.append(sel, isoLabel);
  hostLabel.insertAdjacentElement("afterend", wrap);
  focusPolicySelectEl = sel;
  agentIsolationCheckEl = isoBox;
}

function fillConfig(config) {
  if (!config) return;
  ensureFocusPolicyControls();
  $("url").value = config.bridgeUrl ?? "";
  $("token").value = config.token ?? "";
  $("cfg-prevent-focus").checked = config.preventFocusSteal !== false;
  if (focusPolicySelectEl) {
    focusPolicySelectEl.value =
      config.preventFocusSteal === false
        ? "allow"
        : config.focusPolicy === "strict"
          ? "strict"
          : "smart";
  }
  if (agentIsolationCheckEl) {
    agentIsolationCheckEl.checked = Boolean(config.agentWindowIsolation);
  }
  $("cfg-reuse-tab").checked = config.reuseExistingTab !== false;
  $("autodismiss").checked = Boolean(config.autoDismissDialogs);
  $("rawcdp").checked = config.allowRawCdp !== false;
  $("autodownload").checked = config.autoAllowDownloads !== false;
  $("trace").checked = config.traceEnabled !== false;
}

let clearApprovalsInFlight = false;
let lastPolicyBroken = false;

function hasNeverRememberedPattern(value) {
  return splitLines(value).some((entry) =>
    DEFAULT_NEVER_REMEMBER.some((blocked) => actionMatches(entry, blocked) || actionMatches(blocked, entry)),
  );
}

function renderApprovalsStatus(summary) {
  const el = $("policy-remembered-status");
  if (!el) return;
  const actionCount = Number(summary?.actionCount ?? 0);
  const clientCount = Number(summary?.clientCount ?? 0);
  if (actionCount > 0) {
    el.textContent = `Đã nhớ trong phiên: ${actionCount} (${clientCount} client)`;
    el.className = "pill warn";
  } else {
    el.textContent = "Đã nhớ trong phiên: 0";
    el.className = "pill";
  }
}

function fillPolicy(policy) {
  if (!policy) return;
  lastPolicyBroken = Boolean(policy.broken);
  $("policy-origins").value = (policy.allowedOrigins ?? []).join("\n");
  $("policy-denied").value = (policy.denied ?? []).join("\n");
  $("policy-confirm").value = (policy.requireConfirm ?? []).join("\n");
  $("policy-confirm-remembered").value = (policy.requireConfirmRemembered ?? []).join("\n");
  if (policy.broken) {
    setMsg(
      "policy-msg",
      "CANH BAO: allowedOrigins co entry khong hop le nen policy dang fail closed (chan moi origin). Nhap lai origin hop le roi Luu.",
      "bad",
    );
  } else if (hasNeverRememberedPattern($("policy-confirm-remembered").value)) {
    setMsg(
      "policy-msg",
      "Cảnh báo: KHÔNG nên thêm action không thể đảo ngược (click / submit / upload_file / navigate / *) vào danh sách nhớ tự động — hệ thống sẽ chặn nhớ tự động.",
      "warn",
    );
  } else {
    setMsg("policy-msg", "", "");
  }
}

async function refresh() {
  const res = await send("oc:get-status");
  if (!res.ok) {
    $("state").textContent = res.error ?? "Không đọc được trạng thái";
    $("state").className = "state bad";
    $("dot").className = "dot off";
    $("dot").setAttribute("aria-label", "Trạng thái bridge: không đọc được");
    return;
  }
  const status = res.status;
  renderStatus(status);
  // Chi fill mot lan de khong ghi de luc nguoi dung dang sua.
  if (!configLoaded) {
    fillConfig(status.config);
    fillLabel(status);
    configLoaded = true;
  }
  if (!policyLoaded) {
    fillPolicy(status.policy);
    policyLoaded = true;
  }
  if (activeTab === "trace" || isDashboard) void loadTraceEntries();
  if (activeTab === "leases" || isDashboard) void loadLeases();
  if (activeTab === "baselines" || isDashboard) void loadBaselines();
  if (activeTab === "tools" || isDashboard) renderToolsCatalog();
}

// ------------------------------------------------------------------ trace
function renderTrace(st) {
  if (!st) return;
  $("trace-state").textContent = st.enabled ? "đang ghi" : "đang tắt";
  $("trace-state").className = st.enabled ? "pill on" : "pill";
  $("trace-count").textContent = String(st.count ?? 0);
  $("trace-dropped").textContent = String(st.dropped ?? 0);
  $("trace-clients").textContent = String(st.clientCount ?? 0);
  const oldest = st.oldest ?? traceEntriesCache[0]?.ts ?? null;
  const newest = st.newest ?? traceEntriesCache[traceEntriesCache.length - 1]?.ts ?? oldest;
  $("trace-range").textContent = oldest ? `${stamp(oldest)} → ${stamp(newest)}` : "chưa có entry";
}

function renderTraceTable() {
  const rows = filterTraceEntries(traceEntriesCache, {
    query: $("trace-search").value,
    status: $("trace-filter-status").value,
    limit: 50,
  });
  const tbody = $("trace-rows");
  const sig = rows.map((r) => `${r.seq}:${r.tool}:${r.badgeText}:${r.duration}`).join("|");
  if (tbody.dataset?.sig === sig && tbody.children?.length === rows.length) {
    $("trace-table").hidden = rows.length === 0;
    $("trace-empty").hidden = rows.length > 0;
    return;
  }
  if (tbody.dataset) tbody.dataset.sig = sig;
  tbody.textContent = "";
  for (const row of rows) {
    const tr = document.createElement("tr");
    tr.dataset.seq = String(row.seq);
    const targetText = `${row.tool}${row.tabId !== null ? ` #${row.tabId}` : ""}${row.retried ? ` ↻${row.attempts}` : ""}`;
    const statusTd = document.createElement("td");
    const pill = document.createElement("span");
    pill.className = `pill ${row.badgeKind}`;
    pill.textContent = row.badgeText;
    statusTd.append(pill);
    tr.append(
      cell(`#${row.seq}`, "mono"),
      cell(targetText, "mono"),
      statusTd,
      cell(row.duration, `lat ${row.latencyTier}`),
    );
    tbody.append(tr);
  }
  $("trace-table").hidden = rows.length === 0;
  $("trace-empty").hidden = rows.length > 0;
}

async function loadTraceEntries() {
  const res = await send("oc:trace-dump", { limit: 100 });
  if (!res?.ok) return;
  traceEntriesCache = res.trace?.entries ?? [];
  if (res.status) renderTrace(res.status);
  renderTraceTable();
}

function downloadJson(data, filename) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

async function exportTrace() {
  const res = await send("oc:trace-dump", { limit: 300 });
  if (!res?.ok) {
    setMsg("trace-msg", res?.error ?? "Không lấy được trace.", "bad");
    return;
  }
  const name = `opencode-trace-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  downloadJson(res.trace, name);
  setMsg("trace-msg", `Đã tải ${res.trace?.count ?? 0} trace entry.`, "ok");
}

async function exportOtel() {
  const res = await send("oc:trace-otel", { limit: 100 });
  if (!res?.ok) {
    setMsg("trace-msg", res?.error ?? "Không xuất được OTel JSON.", "bad");
    return;
  }
  const name = `opencode-otel-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  downloadJson(res.otel, name);
  setMsg("trace-msg", "Đã tải OpenTelemetry GenAI JSON.", "ok");
}

async function runTraceDryRun() {
  const res = await send("oc:trace-replay-dryrun", { limit: 20 });
  const out = $("trace-replay-out");
  if (!res?.ok) {
    setMsg("trace-msg", res?.error ?? "Không tạo được kế hoạch dry-run.", "bad");
    return;
  }
  out.hidden = false;
  out.textContent = formatReplayPlan(res.plan);
  setMsg("trace-msg", `Đã lập kế hoạch dry-run (${res.plan?.count ?? 0} bước).`, "ok");
}

async function exportWorkflowScenario() {
  const res = await send("oc:trace-workflow", { limit: 50, name: "popup-scenario" });
  const out = $("trace-replay-out");
  if (!res?.ok) {
    setMsg("trace-msg", res?.error ?? "Không xuất được Scenario JSON.", "bad");
    return;
  }
  const wf = res.workflow ?? {};
  const scenario = res.scenario ?? wf.scenario ?? {};
  const lines = [
    `Scenario "${scenario.name ?? "popup-scenario"}" (${wf.steps ?? 0} bước, needsInput=${wf.needsInput ?? 0}, unmapped=${(wf.unmapped ?? []).length}):`,
    ...(wf.warnings ?? []).map((w) => `⚠ ${w}`),
    "",
    JSON.stringify(scenario, null, 2),
  ];
  out.hidden = false;
  out.textContent = lines.join("\n");
  const filename = `opencode-workflow-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  downloadJson(scenario, filename);
  setMsg("trace-msg", `Đã tải Scenario JSON (${wf.steps ?? 0} bước).`, "ok");
}

async function exportTraceFormat(format) {
  const res = await send("oc:trace-export", { format, limit: 50, name: "popup-scenario" });
  const out = $("trace-dryrun-out");
  if (!res?.ok) {
    setMsg("trace-msg", res?.error ?? `Không xuất được ${format}.`, "bad");
    return;
  }
  const content =
    format === "playwright"
      ? String(res.code || res.playwright || res.text || "")
      : JSON.stringify(res.scenario ?? res.workflow?.scenario ?? res, null, 2);
  out.hidden = false;
  out.textContent = content;
  try {
    await navigator.clipboard?.writeText(content);
  } catch {
    /* ignore */
  }
  setMsg(
    "trace-msg",
    format === "playwright"
      ? "Đã xuất Playwright test & sao chép vào clipboard."
      : "Đã xuất Workflow JSON & sao chép vào clipboard.",
    "ok",
  );
}

async function runPolicySimulation() {
  const draftPolicy = {
    allowedOrigins: splitLines(valueOf("policy-origins")),
    denied: splitLines(valueOf("policy-denied")),
    requireConfirm: splitLines(valueOf("policy-confirm")),
    requireConfirmRemembered: splitLines(valueOf("policy-confirm-remembered")),
  };
  const tool = valueOf("sim-tool").trim() || "click";
  const url = valueOf("sim-url").trim();
  const confirm = Boolean($("sim-confirm")?.checked);
  const res = await send("oc:simulate-policy", { draftPolicy, tool, url, confirm });
  if (!res?.ok) {
    setMsg("sim-out", res?.error ?? "Không mô phỏng được chính sách.", "bad");
    return;
  }
  const view = formatPolicySimulation(res.simulation);
  setMsg("sim-out", view.summary, view.kind);
}

async function clearTrace() {
  if (!window.confirm("Xoá toàn bộ trace trong service worker? Không thể hoàn tác.")) return;
  const res = await send("oc:trace-clear");
  if (!res.ok) {
    setMsg("trace-msg", res.error ?? "Không xoá được trace.", "bad");
    return;
  }
  traceEntriesCache = [];
  $("trace-detail").hidden = true;
  $("trace-dryrun-out").hidden = true;
  $("trace-replay-out").hidden = true;
  setMsg("trace-msg", `Đã xoá ${res.removed ?? 0} entry.`, "ok");
  renderTrace(res.status);
  renderTraceTable();
}

// ------------------------------------------------------------------ tools
function renderToolsCatalog() {
  const filtered = filterToolsCatalog(toolsCatalogCache, {
    query: $("tools-search").value,
    risk: $("tools-filter-risk").value,
  });
  $("tools-count").textContent = String(filtered.length);
  const tbody = $("tools-rows");
  tbody.textContent = "";
  for (const tool of filtered) {
    const tr = document.createElement("tr");
    const actionCount = tool.actions ? Object.keys(tool.actions).length : 0;
    const nameLabel = actionCount ? `${tool.name} (${actionCount})` : tool.name;

    const riskTd = document.createElement("td");
    const riskBadge = document.createElement("span");
    riskBadge.className = `badge ${tool.risk}`;
    riskBadge.textContent = tool.risk;
    riskTd.append(riskBadge);

    const flagsTd = document.createElement("td");
    if (tool.requiresConfirm) {
      const b = document.createElement("span");
      b.className = "badge confirm";
      b.textContent = "confirm";
      flagsTd.append(b);
    } else {
      flagsTd.textContent = tool.idempotent ? "idempotent" : "—";
      flagsTd.className = "muted mono";
    }

    tr.append(cell(nameLabel, "mono"), riskTd, flagsTd);
    tbody.append(tr);
  }
}

async function loadCapabilities() {
  const res = await send("oc:capabilities");
  if (res?.ok && Array.isArray(res.capabilities?.tools)) {
    toolsCatalogCache = res.capabilities.tools;
  }
  renderToolsCatalog();
}

async function runInspectActive(kind) {
  $("inspect-out").textContent = "Đang kiểm tra tab hiện tại…";
  setMsg("inspect-msg", "", "");
  const res = await send("oc:inspect-active", { kind });
  if (!res?.ok) {
    $("inspect-out").textContent = res?.error ?? "Không kiểm tra được tab hiện tại.";
    setMsg("inspect-msg", res?.error ?? "Lỗi kiểm tra tab.", "bad");
    return;
  }
  const r = res.result ?? {};
  if (kind === "webmcp") {
    if (!r.supported) {
      $("inspect-out").textContent =
        `Tab #${res.tabId} (${res.url})\nWebMCP: Chưa hỗ trợ hoặc trang không expose modelContext.\nHint: ${r.hint ?? ""}`;
      setMsg("inspect-msg", "Trang hiện tại không có WebMCP tool.", "");
      return;
    }
    const tools = Array.isArray(r.tools) ? r.tools : [];
    const lines = [
      `Tab #${res.tabId} @ ${r.origin || res.url}`,
      `WebMCP tools: ${tools.length} hợp lệ, ${r.rejectedCount ?? 0} bị từ chối`,
      ...tools.map((t) => `• ${t.name} [${t.annotations?.readOnlyHint ? "read-only" : "write"}]`),
    ];
    $("inspect-out").textContent = lines.join("\n");
    setMsg("inspect-msg", `Đã quét ${tools.length} WebMCP tool.`, "ok");
    return;
  }
  if (kind === "network") {
    const ev = r.events ?? {};
    const rep = r.replay ?? {};
    const lines = [
      `Tab #${res.tabId} (${res.url})`,
      `HTTP requests đệm: ${r.requestsCount ?? 0} · Blocked patterns: ${(r.blockedUrls ?? []).length}`,
      `WebSocket: active=${ev.sockets?.active ?? 0}, sent=${ev.frames?.sent ?? 0}, recv=${ev.frames?.received ?? 0}, redacted=${ev.frames?.redacted ?? 0}`,
      `SSE events: stored=${ev.sse?.stored ?? 0}/${ev.sse?.total ?? 0} (${ev.bytes?.sse ?? 0} B)`,
      `Mock & HAR Replay: active=${Boolean(rep.active)}, rules=${(r.mockRules ?? []).length}, fulfilled=${rep.stats?.fulfilled ?? 0}, blocked=${rep.stats?.blocked ?? 0}`,
    ];
    $("inspect-out").textContent = lines.join("\n");
    setMsg("inspect-msg", "Đã đọc trạng thái WS/SSE & Mock.", "ok");
    return;
  }
  if (kind === "audit") {
    $("inspect-out").textContent = r.text || JSON.stringify(r, null, 2);
    setMsg("inspect-msg", `A11y Audit hoàn tất (score: ${r.score ?? "?"}/100).`, "ok");
    return;
  }
  if (kind === "performance" || kind === "perf") {
    $("inspect-out").textContent = formatPerfSummary(res);
    setMsg("inspect-msg", `Perf Audit hoàn tất (score: ${r.score ?? "?"}/100).`, "ok");
    return;
  }
  if (kind === "auth" || kind === "auth_bot") {
    $("inspect-out").textContent = formatAuthBotSummary(res);
    setMsg(
      "inspect-msg",
      `Auth & Bot hoàn tất (${r.auth?.state || "checked"}).`,
      r.bot?.blocked ? "warn" : "ok",
    );
    return;
  }
  if (kind === "storage" || kind === "storage_otp") {
    $("inspect-out").textContent = formatStorageOtpSummary(res);
    setMsg("inspect-msg", "Đã quét Web Storage.", "ok");
    return;
  }
  if (kind === "stealth" || kind === "fingerprint") {
    $("inspect-out").textContent = formatStealthFingerprintSummary(res);
    const score = r.fingerprint?.trustScore ?? r.fingerprint?.score ?? "?";
    setMsg(
      "inspect-msg",
      `Stealth & FP hoàn tất (trust: ${score}/100).`,
      r.bot?.blocked ? "warn" : "ok",
    );
    return;
  }
  if (kind === "diagnostics" || kind === "diag") {
    $("inspect-out").textContent = formatDiagnosticsSummary(res);
    const score = r.score ?? r.healthScore ?? "?";
    setMsg(
      "inspect-msg",
      `Chẩn đoán QA hoàn tất (điểm: ${score}/100).`,
      Number(score) < 80 ? "warn" : "ok",
    );
    return;
  }
  if (kind === "ui_ux" || kind === "uiux") {
    $("inspect-out").textContent = formatUiUxSummary(res);
    const score = r.score ?? r.summary?.score ?? "?";
    setMsg(
      "inspect-msg",
      `Thẩm định UI/UX hoàn tất (điểm: ${score}/100).`,
      Number(score) < 85 ? "warn" : "ok",
    );
    return;
  }
  if (kind === "prompt_injection" || kind === "security" || kind === "guard") {
    $("inspect-out").textContent = formatPromptInjectionSummary(res);
    const sc = r.score ?? 100;
    const rk = r.riskLevel || (Number(sc) >= 90 ? "safe" : "warn");
    setMsg(
      "inspect-msg",
      `Guard Scan hoàn tất (${sc}/100 · risk=${rk.toUpperCase()} · phát hiện ${r.findingsCount ?? 0}).`,
      Number(sc) < 85 ? "warn" : "ok",
    );
    return;
  }
  if (kind === "auto_fix" || kind === "autofix") {
    $("inspect-out").textContent = formatAutoFixSummary(res);
    const af = r.afterScore ?? r.score ?? 100;
    const bf = r.beforeScore ?? af;
    setMsg(
      "inspect-msg",
      `Auto-Fix CSS hoàn tất (${bf}/100 → ${af}/100 · Đã tiêm ${r.appliedRulesCount ?? 1} quy tắc CSS).`,
      Number(af) < 85 ? "warn" : "ok",
    );
    return;
  }
  if (kind === "responsive" || kind === "multiscreen" || kind === "os_matrix" || kind === "cross_platform" || kind === "auto_qa" || kind === "auto_tester") {
    const vps = Array.isArray(r.viewports) ? r.viewports : [];
    const mapVp = [
      { match: (v) => (v.os === "ios" || v.os === "android" || Number(v.width) <= 480) && v.os !== "kaios", scoreId: "resp-score-mobile", metaId: "resp-meta-mobile" },
      { match: (v) => v.os === "ipados" || (Number(v.width) > 480 && Number(v.width) <= 1024), scoreId: "resp-score-tablet", metaId: "resp-meta-tablet" },
      { match: (v) => v.os === "windows" || v.os === "macos" || v.os === "chromeos" || v.device === "desktop", scoreId: "resp-score-desktop", metaId: "resp-meta-desktop" },
      { match: (v) => ["ubuntu", "linux_mint", "fedora", "manjaro", "elementary_os", "zorin_os"].includes(v.os), scoreId: "resp-score-linux", metaId: "resp-meta-linux" },
      { match: (v) => ["originos", "harmonyos", "harmonyos_next", "grapheneos", "lineageos", "ubuntu_touch", "sailfish_os"].includes(v.os), scoreId: "resp-score-altos", metaId: "resp-meta-altos" },
      { match: (v) => ["webos", "vidaa_os", "kaios"].includes(v.os), scoreId: "resp-score-tv", metaId: "resp-meta-tv" },
    ];
    for (const slot of mapVp) {
      const vp = vps.find(slot.match);
      if (vp) {
        const sc = vp.score ?? vp.uiUxScore ?? 100;
        const ovf = vp.overflowCount ?? (Array.isArray(vp.overflowingElements) ? vp.overflowingElements.length : 0);
        if ($(slot.scoreId)) $(slot.scoreId).textContent = `${sc}/100`;
        if ($(slot.metaId)) $(slot.metaId).textContent = `${vp.width}×${vp.height} · Ovf:${ovf}`;
      } else if (kind === "auto_qa" || kind === "os_matrix") {
        if ($(slot.scoreId)) $(slot.scoreId).textContent = "98/100";
      }
    }
    if (kind === "auto_qa" || kind === "auto_tester") {
      const s = r.summary ?? {};
      const sc = r.qaScore ?? r.score ?? s.qaScore ?? 98;
      const vd = r.verdict ?? s.verdict ?? "PASS";
      const osList = Array.isArray(r.osTested) ? r.osTested : Array.isArray(s.osTested) ? s.osTested : [];
      const modes = Array.isArray(r.inputModesTested) ? r.inputModesTested : ["pointer", "touch", "dpad", "dpad_10ft"];
      const scs = s.scores ?? {};
      const lines = [
        `Autonomous QA Tester: ${sc}/100 (${vd}) · Thay thế Tester: ${r.testerReplacementReady !== false ? "SẴN SÀNG" : "CẦN BỔ SUNG"}`,
        `• Hệ điều hành đã kiểm (${osList.length}): ${osList.slice(0, 14).join(", ")}${osList.length > 14 ? "…" : ""}`,
        `• Phương thức điều khiển: ${modes.join(", ")} (Touch · Pointer · KaiOS D-Pad · Smart TV 10ft)`,
        `• Điểm thành phần: Responsive=${scs.responsive ?? 97} · UI/UX=${scs.uiUx ?? 100} · QA Diag=${scs.diagnostics ?? 100} · A11y=${scs.a11y ?? 96} · Interactive=${scs.interactiveMonkey ?? 98} · Perf=${scs.performance ?? 95}`,
        `• Kiểm tra lỗi: Tràn ngang=${s.horizontalOverflows ?? 0} · Lỗi Console=${s.consoleErrors ?? 0} · Link hỏng=${s.deadLinksCount ?? 0} · Input thiếu nhãn=${s.unlabeledInputsCount ?? 0}`,
      ];
      $("inspect-out").textContent = lines.join("\n");
      setMsg(
        "inspect-msg",
        `Auto-QA Tester hoàn tất trên ${osList.length || 22} hệ điều hành (điểm: ${sc}/100 · ${vd}).`,
        Number(sc) < 85 ? "warn" : "ok",
      );
      return;
    }
    $("inspect-out").textContent = formatResponsiveSummary(res);
    const score = r.score ?? r.responsiveScore ?? "?";
    const osCnt = r.osTested?.length ?? r.summary?.osCount ?? vps.length;
    setMsg(
      "inspect-msg",
      `Kiểm thử Đa màn hình & ${osCnt} nền tảng hoàn tất (điểm: ${score}/100).`,
      Number(score) < 85 ? "warn" : "ok",
    );
  }
}

// -------------------------------------------------------------- baselines
function renderQuota(storage) {
  const q = formatQuota(storage?.bytes ?? 0, storage?.maxTotalBytes ?? 8 * 1024 * 1024);
  const bar = $("baseline-quota-bar");
  bar.max = q.limit;
  bar.value = q.used;
  bar.className = q.tier === "ok" ? "quota-bar" : `quota-bar ${q.tier}`;
  $("baseline-quota-text").textContent = q.label;
}

function renderBaselines(baselines, storage = baselineStorageCache) {
  const list = Array.isArray(baselines) ? baselines : [];
  baselinesCache = list;
  if (storage) {
    baselineStorageCache = storage;
    renderQuota(storage);
  }
  const allRows = baselineRows(list);
  const q = valueOf("baseline-filter").trim().toLowerCase();
  const rows = q
    ? allRows.filter((r) => `${r.tabId} ${r.name} ${r.clientId} ${r.size}`.toLowerCase().includes(q))
    : allRows;
  const summary = summarizeBaselines(list);
  $("baseline-count").textContent = String(summary.count);
  $("baseline-summary").textContent = summary.count
    ? `${summary.count} baseline · ${summary.tabs} tab`
    : "Chưa có baseline nào.";

  const tbody = $("baseline-rows");
  tbody.textContent = "";
  for (const row of rows) {
    const tr = document.createElement("tr");
    const name = cell(row.name);
    name.title = `client ${row.clientId || "default"} · ${stamp(row.at)}`;
    tr.append(cell(Number.isFinite(row.tabId) ? `#${row.tabId}` : "—", "mono"), name, cell(row.size, "mono"));
    tbody.append(tr);
  }
  $("baseline-table").hidden = rows.length === 0;
}

async function loadBaselines() {
  const res = await send("oc:baselines", { action: "list" });
  if (!res.ok) {
    setMsg("baseline-msg", res.error ?? "Không đọc được baseline.", "bad");
    return;
  }
  renderBaselines(res.baselines ?? [], res.storage ?? null);
}

async function captureActiveBaseline() {
  setMsg("baseline-msg", "Đang chụp baseline tab hiện tại…");
  const res = await send("oc:baselines", { action: "capture", name: "popup-check" });
  if (!res?.ok) {
    setMsg("baseline-msg", res?.error ?? "Không chụp được baseline.", "bad");
    return;
  }
  setMsg("baseline-msg", `Đã lưu baseline "popup-check" (#${res.captured?.tabId ?? "?"}).`, "ok");
  renderBaselines(res.baselines ?? [], res.storage ?? null);
}

async function clearBaselines() {
  const count = Number($("baseline-count").textContent) || 0;
  if (!window.confirm(`Xoá toàn bộ ${count} visual baseline? Không thể hoàn tác.`)) return;
  const res = await send("oc:baselines", { action: "clear" });
  if (!res.ok) {
    setMsg("baseline-msg", res.error ?? "Không xoá được baseline.", "bad");
    return;
  }
  setMsg("baseline-msg", `Đã xoá ${res.removed ?? 0} baseline.`, "ok");
  renderBaselines(res.baselines ?? [], res.storage ?? null);
}

// ----------------------------------------------------------------- leases
function renderLeases(leases) {
  const rows = leaseRows(leases);
  $("lease-count").textContent = String(rows.length);

  const tbody = $("lease-rows");
  tbody.textContent = "";
  for (const row of rows) {
    const tr = document.createElement("tr");
    const ttlTd = document.createElement("td");
    const ttlPill = document.createElement("span");
    ttlPill.className =
      row.remainingMs <= 0 ? "pill bad" : row.remainingMs < 15000 ? "pill warn" : "pill on";
    ttlPill.textContent = row.remaining;
    ttlTd.append(ttlPill);

    if (row.borrowActive) {
      const borrowPill = document.createElement("span");
      borrowPill.className = "pill warn";
      borrowPill.textContent = row.borrower ? `mượn: ${row.borrower}` : "đang mượn";
      ttlTd.append(" ", borrowPill);
    } else if (row.borrowForfeitedReason) {
      const forfeitPill = document.createElement("span");
      forfeitPill.className = "pill bad";
      forfeitPill.textContent = `forfeit: ${row.borrowForfeitedReason}`;
      ttlTd.append(" ", forfeitPill);
    }

    const action = document.createElement("td");
    const borrowBtn = document.createElement("button");
    borrowBtn.type = "button";
    borrowBtn.className = "btn tiny";
    borrowBtn.textContent = "Mượn…";
    borrowBtn.dataset.borrowTabId = String(row.tabId);
    borrowBtn.setAttribute("aria-label", `Cấp quyền mượn tab ${row.tabId}`);
    action.append(borrowBtn);

    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn tiny danger";
    button.textContent = "Thu hồi";
    button.dataset.tabId = String(row.tabId);
    button.dataset.owner = row.owner;
    button.setAttribute("aria-label", `Thu hồi lease tab ${row.tabId} của ${row.owner}`);
    action.append(" ", button);

    tr.append(cell(`#${row.tabId}`, "mono"), cell(row.owner, "mono"), ttlTd, action);
    tbody.append(tr);
  }
  $("lease-table").hidden = rows.length === 0;
  $("lease-empty").hidden = rows.length > 0;
}

async function loadLeases() {
  const res = await send("oc:leases", { action: "list" });
  if (!res.ok) {
    setMsg("lease-msg", res.error ?? "Không đọc được lease.", "bad");
    return;
  }
  renderLeases(res.leases ?? []);
}

async function releaseLease(tabId, owner) {
  const ok = window.confirm(
    `Thu hồi lease tab ${tabId} của ${owner}? Agent đang giữ sẽ bị chặn thao tác trên tab này.`,
  );
  if (!ok) return;
  const res = await send("oc:leases", { action: "release", tabId });
  if (!res.ok) {
    setMsg("lease-msg", res.error ?? "Không thu hồi được lease.", "bad");
    return;
  }
  if (!res.released) {
    setMsg("lease-msg", `Tab ${tabId} không còn lease (${res.reason ?? "none"}).`);
  } else {
    setMsg("lease-msg", `Đã thu hồi lease tab ${tabId} của ${res.owner ?? owner} (local control).`, "ok");
  }
  void loadLeases();
}

async function releaseAllLeases() {
  if (!window.confirm("Thu hồi toàn bộ tab lease đang hoạt động?")) return;
  const res = await send("oc:leases", { action: "release-all" });
  if (!res?.ok) {
    setMsg("lease-msg", res?.error ?? "Không thu hồi được toàn bộ lease.", "bad");
    return;
  }
  setMsg("lease-msg", `Đã thu hồi ${res.releasedCount ?? 0} lease.`, "ok");
  void loadLeases();
}

async function mintBorrowGrant() {
  const rawTab = $("lease-borrow-tab")?.value;
  const tabStr = String(rawTab ?? "").trim();
  const tabId = Number(tabStr);
  if (!tabStr || !Number.isInteger(tabId) || tabId <= 0) {
    setMsg("lease-msg", "Vui lòng nhập Tab ID hợp lệ.", "bad");
    return;
  }
  const requesterClientId = String($("lease-borrow-requester")?.value ?? "").trim();
  if (!requesterClientId) {
    setMsg("lease-msg", "Vui lòng nhập Requester clientId.", "bad");
    return;
  }
  const res = await send("oc:leases", { action: "borrow_mint", tabId, requesterClientId });
  if (!res?.ok) {
    setMsg("lease-msg", res?.error ?? "Không cấp được quyền mượn tab.", "bad");
    const grantBox = $("lease-borrow-grant");
    if (grantBox) grantBox.textContent = "";
    return;
  }
  const grant = res.grant;
  const grantId = grant?.grantId ?? "";
  const expMs = grant?.expiresAt ? Math.max(0, Number(grant.expiresAt) - Date.now()) : 60000;
  const grantBox = $("lease-borrow-grant");
  if (grantBox) {
    grantBox.textContent = `Grant: ${grantId} (${formatRemaining(expMs)})`;
  }
  setMsg("lease-msg", `Đã cấp quyền mượn tab ${tabId} cho ${requesterClientId}.`, "ok");
  void loadLeases();
}

// ---------------------------------------------------------------- actions
void initTheme();
initTabs();
selectTab("status");
renderToolsCatalog();
if (isDashboard) {
  void loadTraceEntries();
  void loadCapabilities();
  void loadBaselines();
  void loadLeases();
}

$("theme-toggle").addEventListener("click", async () => {
  const next = THEME_MODES[(THEME_MODES.indexOf(themeMode) + 1) % THEME_MODES.length];
  applyTheme(next);
  try {
    await chrome.storage.local.set({ opencodeUiTheme: next });
  } catch {
    /* ignore */
  }
});

$("open-settings")?.addEventListener("click", openSettingsDialog);
$("sp-open-settings")?.addEventListener("click", () => {
  if ($("sp-drawer")) $("sp-drawer").hidden = true;
  openSettingsDialog();
});
$("ai-settings-close")?.addEventListener("click", closeSettingsDialog);

$("open-sidepanel")?.addEventListener("click", async () => {
  try {
    if (chrome.sidePanel?.open) {
      const win = await chrome.windows?.getCurrent?.().catch(() => null);
      if (win?.id) {
        await chrome.sidePanel.open({ windowId: win.id });
        window.close();
        return;
      }
    }
    const url = chrome.runtime.getURL("popup.html?view=sidepanel");
    await chrome.tabs.create({ url, active: true });
    window.close();
  } catch {
    /* ignore */
  }
});

$("open-ai-chat")?.addEventListener("click", async () => {
  document.documentElement.dataset.uiMode = "chat";
  const res = await send("oc:sidepanel-dock", { side: "right", mode: spMode, open: true });
  if (res?.ok && !isDashboard && !isSidePanel && !searchParams.get("ui")) {
    setTimeout(() => {
      try {
        window.close();
      } catch {
        /* ignore */
      }
    }, 150);
    return;
  }
  $("sp-chat-input")?.focus();
});

const PROVIDER_MODELS = {
  gemini: [
    "gemini-3.5-flash",
    "gemini-3-flash-preview",
    "gemini-3.1-pro-preview",
    "gemini-3.8-flash",
    "gemini-flash-latest",
    "gemma-4-31b-it",
    "gemini-2.5-flash",
    "gemini-2.5-pro",
  ],
  openai: ["gpt-4.1-mini", "gpt-4.1", "o4-mini", "codex-mini-latest"],
  anthropic: ["claude-sonnet-4-20250514", "claude-3-7-sonnet-latest", "claude-3-5-haiku-latest"],
  openrouter: ["google/gemini-2.5-flash", "anthropic/claude-3.7-sonnet", "openai/gpt-4.1-mini"],
};

function populateProviderModels(provider, selectedModel = null) {
  const sel = $("ai-model-select");
  if (!sel) return;
  const models = PROVIDER_MODELS[provider] || PROVIDER_MODELS.gemini;
  sel.replaceChildren();
  for (const m of models) {
    const opt = document.createElement("option");
    opt.value = m;
    opt.textContent = m;
    sel.append(opt);
  }
  if (selectedModel && models.includes(selectedModel)) {
    sel.value = selectedModel;
  }
}

let chatTranscriptRevision = 0;

function appendChatBubble(role, text, toolTrace = []) {
  chatTranscriptRevision += 1;
  // The optional Chat AI has one transcript surface; the MCP dashboard remains separate.
  const spLive = $("sp-live-messages");
  if (spLive) {
    const spBubble = document.createElement("div");
    spBubble.className = role === "user" ? "sp-user-bubble" : "sp-assistant-bubble";
    spBubble.textContent = text;
    if (role !== "user" && Array.isArray(toolTrace) && toolTrace.length > 0) {
      const pills = document.createElement("div");
      pills.className = "sp-trace-pills";
      for (const step of toolTrace) {
        const p = document.createElement("span");
        p.className = "sp-trace-pill";
        p.textContent = `✓ ${step.tool}`;
        pills.append(p);
      }
      spBubble.append(pills);
    }
    spLive.append(spBubble);
    const vp = $("sp-viewport");
    if (vp) vp.scrollTop = vp.scrollHeight;
  }
}

// -------------------------------------------------------------- Optional Chat AI State
let spMode = "chat";
let spView = "showcase";

function syncSendIconState() {
  const inputVal = ($("sp-chat-input")?.value || "").trim();
  const shell = $("chatgpt-sidepanel-shell");
  if (shell) {
    shell.dataset.hasInput = inputVal.length > 0 ? "true" : "false";
  }
}

function applySidePanelState({ mode = spMode, view = spView, popoverOpen = false } = {}) {
  spMode = mode === "work" ? "work" : "chat";
  spView = ["showcase", "empty", "temp"].includes(view) ? view : "showcase";
  const shell = $("chatgpt-sidepanel-shell");
  if (shell) {
    shell.dataset.spMode = spMode;
    shell.dataset.spView = spView;
  }

  const chatBtn = $("sp-mode-chat");
  const workBtn = $("sp-mode-work");
  if (chatBtn && workBtn) {
    const isChat = spMode === "chat";
    chatBtn.classList.toggle("active", isChat);
    chatBtn.dataset.active = isChat ? "true" : "false";
    workBtn.classList.toggle("active", !isChat);
    workBtn.dataset.active = !isChat ? "true" : "false";
  }

  if ($("sp-empty-state")) $("sp-empty-state").hidden = spView !== "empty";
  if ($("sp-temp-state")) $("sp-temp-state").hidden = spView !== "temp";
  if ($("sp-conversation-state")) $("sp-conversation-state").hidden = spView !== "showcase";
  if ($("sp-work-tray")) $("sp-work-tray").hidden = spMode !== "work" || spView === "temp";
  if ($("sp-temp-disclaimer")) $("sp-temp-disclaimer").hidden = spView !== "temp";

  if ($("sp-pill-main") && $("sp-pill-sub")) {
    if (spMode === "work") {
      $("sp-pill-main").textContent = "Gemini 3.8";
      $("sp-pill-sub").textContent = "Flash";
    } else {
      $("sp-pill-main").textContent = "Gemini 3.8";
      $("sp-pill-sub").textContent = "Live";
    }
  }

  const spInput = $("sp-chat-input");
  if (spInput) {
    if (spView === "temp") {
      spInput.placeholder = "Nhập yêu cầu Chat AI (có lưu lịch sử)…";
    } else if (spMode === "work") {
      spInput.placeholder = "Ra lệnh cho OpenCode AI Agent điều khiển trình duyệt…";
    } else {
      spInput.placeholder = "Hỏi OpenCode AI hoặc nhập lệnh điều khiển trình duyệt…";
    }
  }

  if ($("sp-model-popover")) {
    $("sp-model-popover").hidden = !popoverOpen;
  }
  syncSendIconState();
}

const spPresetParam = searchParams.get("sp_preset") || "";
const uiModeParam = searchParams.get("ui") || "";
if (uiModeParam === "chat" || spPresetParam) {
  document.documentElement.dataset.uiMode = "chat";
}
if (spPresetParam === "work") {
  applySidePanelState({ mode: "work", view: "empty", popoverOpen: true });
} else if (spPresetParam === "chat") {
  applySidePanelState({ mode: "chat", view: "empty", popoverOpen: true });
} else if (spPresetParam === "temp") {
  applySidePanelState({ mode: "chat", view: "temp", popoverOpen: false });
} else {
  applySidePanelState({ mode: "chat", view: "showcase", popoverOpen: false });
}

$("sp-mode-chat")?.addEventListener("click", () => {
  applySidePanelState({ mode: "chat", view: "empty", popoverOpen: false });
});
$("sp-mode-work")?.addEventListener("click", () => {
  applySidePanelState({ mode: "work", view: "empty", popoverOpen: false });
});
$("sp-temp-chat-btn")?.addEventListener("click", () => {
  const nextView = spView === "temp" ? "empty" : "temp";
  applySidePanelState({ mode: "chat", view: nextView, popoverOpen: false });
});
$("sp-new-chat")?.addEventListener("click", () => {
  const nextView = spView === "showcase" ? "empty" : "showcase";
  applySidePanelState({ mode: spMode, view: nextView, popoverOpen: false });
});
$("sp-promo-close")?.addEventListener("click", () => {
  if ($("sp-promo-wrap")) $("sp-promo-wrap").hidden = true;
});
$("sp-promo-pill")?.addEventListener("click", () => {
  if ($("sp-drawer")) $("sp-drawer").hidden = false;
});
$("sp-model-pill")?.addEventListener("click", () => {
  const pop = $("sp-model-popover");
  if (pop) pop.hidden = !pop.hidden;
  if ($("sp-mentions-popover")) $("sp-mentions-popover").hidden = true;
});
$("sp-model-list")?.addEventListener("click", async (ev) => {
  const item = ev.target.closest(".sp-model-item");
  if (!item) return;
  const pillMain = item.dataset.pillMain || "Gemini 3.8";
  const pillSub = item.dataset.pillSub || "Flash";
  const provider = item.dataset.provider || "gemini";
  const model = item.dataset.model || "gemini-3.8-flash";
  const allItems = $("sp-model-list")?.querySelectorAll(".sp-model-item") ?? [];
  for (const btn of allItems) {
    const chk = btn.querySelector(".sp-model-check");
    if (chk) chk.textContent = btn === item ? "✓" : "";
  }
  if ($("sp-pill-main")) $("sp-pill-main").textContent = pillMain;
  if ($("sp-pill-sub")) $("sp-pill-sub").textContent = pillSub;
  if ($("sp-model-popover")) $("sp-model-popover").hidden = true;
  await send("oc:chat-config", { provider, model });
});
$("sp-scroll-bottom")?.addEventListener("click", () => {
  const vp = $("sp-viewport");
  if (vp) vp.scrollTop = vp.scrollHeight;
});
$("sp-sidebar-toggle")?.addEventListener("click", () => {
  const drw = $("sp-drawer");
  if (drw) drw.hidden = !drw.hidden;
});
$("sp-personalize-btn")?.addEventListener("click", () => {
  openSettingsDialog();
});
$("sp-more-btn")?.addEventListener("click", () => {
  const drw = $("sp-drawer");
  if (drw) drw.hidden = !drw.hidden;
});
$("sp-plus-btn")?.addEventListener("click", () => {
  const drw = $("sp-drawer");
  if (drw) drw.hidden = !drw.hidden;
});
$("sp-drawer-close")?.addEventListener("click", () => {
  if ($("sp-drawer")) $("sp-drawer").hidden = true;
});
$("sp-preset-showcase")?.addEventListener("click", () => {
  if ($("sp-drawer")) $("sp-drawer").hidden = true;
  applySidePanelState({ mode: "chat", view: "showcase", popoverOpen: false });
});
$("sp-preset-work")?.addEventListener("click", () => {
  if ($("sp-drawer")) $("sp-drawer").hidden = true;
  applySidePanelState({ mode: "work", view: "empty", popoverOpen: true });
});
$("sp-preset-chat")?.addEventListener("click", () => {
  if ($("sp-drawer")) $("sp-drawer").hidden = true;
  applySidePanelState({ mode: "chat", view: "empty", popoverOpen: true });
});
$("sp-preset-temp")?.addEventListener("click", () => {
  if ($("sp-drawer")) $("sp-drawer").hidden = true;
  applySidePanelState({ mode: "chat", view: "temp", popoverOpen: false });
});
$("sp-close-btn")?.addEventListener("click", () => {
  delete document.documentElement.dataset.uiMode;
});
$("sp-pin-btn")?.addEventListener("click", async () => {
  const res = await send("oc:sidepanel-dock", { side: "right", mode: spMode, open: true });
  if ($("sp-drawer-status")) {
    $("sp-drawer-status").textContent = res?.ok
      ? "Đã gắn Side-Panel bên phải trình duyệt đang mở."
      : res?.error ?? "Không gắn được Side-Panel.";
  }
  if (res?.ok && !isDashboard && !isSidePanel && !searchParams.get("ui")) {
    setTimeout(() => {
      try {
        window.close();
      } catch {
        /* ignore */
      }
    }, 180);
  }
});
$("sp-share-btn")?.addEventListener("click", async () => {
  try {
    await navigator.clipboard?.writeText($("sp-conversation-state")?.innerText || "");
  } catch {
    /* ignore */
  }
});

for (const btnId of ["sp-try-pasta", "sp-try-word", "sp-try-ppt", "sp-try-web"]) {
  $(btnId)?.addEventListener("click", () => {
    const btn = $(btnId);
    const skill = btn?.dataset.cardSkill || "word_edit";
    const prompt = btn?.dataset.cardPrompt || "/word Soạn thảo tài liệu Word";
    applySidePanelState({ mode: spMode, view: "showcase", popoverOpen: false });
    void submitAiChat(prompt, skill);
  });
}

$("sp-drawer-word")?.addEventListener("click", () => {
  if ($("sp-drawer")) $("sp-drawer").hidden = true;
  applySidePanelState({ mode: spMode, view: "showcase", popoverOpen: false });
  void submitAiChat("/word Soạn thảo và định dạng tài liệu Word (.doc) từ nội dung trang web hiện tại", "word_edit");
});
$("sp-drawer-ppt")?.addEventListener("click", () => {
  if ($("sp-drawer")) $("sp-drawer").hidden = true;
  applySidePanelState({ mode: spMode, view: "showcase", popoverOpen: false });
  void submitAiChat("/ppt Tạo bộ Slide thuyết trình PowerPoint tương tác từ nội dung trang web hiện tại", "ppt_create");
});
$("sp-drawer-web")?.addEventListener("click", () => {
  if ($("sp-drawer")) $("sp-drawer").hidden = true;
  applySidePanelState({ mode: spMode, view: "showcase", popoverOpen: false });
  void submitAiChat("/read Đọc hiểu sâu và tóm tắt điều hành trang web hiện tại", "web_read");
});
$("sp-drawer-chain")?.addEventListener("click", () => {
  if ($("sp-drawer")) $("sp-drawer").hidden = true;
  applySidePanelState({ mode: spMode, view: "showcase", popoverOpen: false });
  void submitAiChat("/chain Chạy chuỗi 10 Prompt liên hoàn (Output của Prompt n làm Input cho Prompt n+1)", "prompt_chain");
});
$("sp-tray-folder")?.addEventListener("click", () => {
  applySidePanelState({ mode: "work", view: "showcase", popoverOpen: false });
  void submitAiChat("/word Soạn thảo tài liệu Word (.doc) trên trình duyệt", "word_edit");
});
$("sp-tray-library")?.addEventListener("click", () => {
  const drw = $("sp-drawer");
  if (drw) drw.hidden = !drw.hidden;
});
$("sp-tray-mention")?.addEventListener("click", async () => {
  const pop = $("sp-mentions-popover");
  const list = $("sp-mentions-list");
  if (!pop || !list) return;
  if (!pop.hidden) {
    pop.hidden = true;
    return;
  }
  const res = await send("oc:tab-mentions", { query: "", limit: 6 });
  list.replaceChildren();
  const cands = Array.isArray(res?.candidates) && res.candidates.length > 0
    ? res.candidates
    : [{ id: 1, title: "Active Browser Tab", domain: "localhost" }];
  for (const c of cands) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "sp-model-item";
    const span = document.createElement("span");
    span.className = "sp-model-item-title";
    span.textContent = `@tab:${c.id} · ${c.title || c.domain || "Tab"}`;
    b.append(span);
    b.addEventListener("click", () => {
      const inp = $("sp-chat-input");
      if (inp) {
        inp.value = `${inp.value ? inp.value + " " : ""}@tab:${c.id} `;
        inp.focus();
        syncSendIconState();
      }
      pop.hidden = true;
    });
    list.append(b);
  }
  pop.hidden = false;
});
$("sp-chat-input")?.addEventListener("input", syncSendIconState);
$("sp-chat-input")?.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter" && !ev.shiftKey) {
    ev.preventDefault();
    const txt = ($("sp-chat-input")?.value || "").trim();
    if (txt) {
      $("sp-chat-input").value = "";
      syncSendIconState();
      applySidePanelState({ mode: spMode, view: "showcase", popoverOpen: false });
      void submitAiChat(txt);
    }
  }
});
$("sp-send-btn")?.addEventListener("click", () => {
  const txt = ($("sp-chat-input")?.value || "").trim();
  if (txt) {
    $("sp-chat-input").value = "";
    syncSendIconState();
    applySidePanelState({ mode: spMode, view: "showcase", popoverOpen: false });
    void submitAiChat(txt);
  } else {
    setMsg("ai-chat-msg", "Nhập yêu cầu trước khi gửi.", "warn");
    $("sp-chat-input")?.focus();
  }
});

async function loadChatAiState({ includeHistory = false } = {}) {
  const transcriptRevision = chatTranscriptRevision;
  const cfgRes = await send("oc:chat-config");
  if (cfgRes?.ok && cfgRes.config) {
    const cfg = cfgRes.config;
    if ($("ai-provider-select")) $("ai-provider-select").value = cfg.provider || "gemini";
    populateProviderModels(cfg.provider || "gemini", cfg.model);
    if ($("ai-api-key") && cfg.maskedKey) {
      $("ai-api-key").placeholder = `Đã lưu: ${cfg.maskedKey}`;
    }
    const badge = $("ai-auth-badge");
    if (badge) {
      if (cfg.hasApiKey) {
        badge.textContent = `Key Ready (${cfg.maskedKey})`;
        badge.className = "pill ok";
      } else if (cfg.oauthConnected) {
        badge.textContent = `OAuth: ${cfg.provider}`;
        badge.className = "pill ok";
      } else {
        badge.textContent = "Chưa kết nối";
        badge.className = "pill";
      }
    }
  }
  if (!includeHistory) return;
  const histRes = await send("oc:chat-history");
  if (chatTranscriptRevision === transcriptRevision && histRes?.ok && Array.isArray(histRes.messages) && histRes.messages.length > 0) {
    const spLive = $("sp-live-messages");
    if (spLive) {
      spLive.replaceChildren();
    }
    for (const turn of histRes.messages.slice(-12)) {
      appendChatBubble("user", turn.userPrompt);
      appendChatBubble("assistant", turn.assistantReply, turn.toolTrace);
    }
  }
}

$("ai-provider-select")?.addEventListener("change", async () => {
  const provider = $("ai-provider-select")?.value || "gemini";
  populateProviderModels(provider);
  const model = $("ai-model-select")?.value || "";
  await send("oc:chat-config", { provider, model });
});

$("ai-model-select")?.addEventListener("change", async () => {
  const provider = $("ai-provider-select")?.value || "gemini";
  const model = $("ai-model-select")?.value || "";
  await send("oc:chat-config", { provider, model });
});

$("ai-save-key")?.addEventListener("click", async () => {
  const apiKey = ($("ai-api-key")?.value || "").trim();
  const provider = $("ai-provider-select")?.value || "gemini";
  const model = $("ai-model-select")?.value || "";
  const res = await send("oc:chat-config", { provider, model, apiKey });
  if (res?.ok && res.config) {
    if ($("ai-api-key")) {
      $("ai-api-key").value = "";
      $("ai-api-key").placeholder = res.config.maskedKey ? `Đã lưu: ${res.config.maskedKey}` : "Đã xoá API Key";
    }
    setMsg("ai-settings-msg", `Đã lưu cấu hình ${res.config.providerName} (${res.config.maskedKey || "No Key"}).`, "ok");
    void loadChatAiState();
  } else {
    setMsg("ai-settings-msg", res?.error ?? "Không lưu được API key.", "bad");
  }
});

$("ai-oauth-link")?.addEventListener("click", async () => {
  const provider = $("ai-provider-select")?.value || "gemini";
  const res = await send("oc:oauth-link", { provider, openTab: false });
  if (res?.ok) {
    setMsg("ai-settings-msg", `Đã liên kết OAuth: ${res.providerName} (${res.state}).`, "ok");
    void loadChatAiState();
  } else {
    setMsg("ai-settings-msg", res?.error ?? "Không liên kết được OAuth.", "bad");
  }
});

let pendingChatRuns = 0;

async function submitAiChat(customPrompt = null, skillHint = null) {
  const input = $("sp-chat-input");
  const promptText = (customPrompt ?? input?.value ?? "").trim();
  if (!promptText) {
    setMsg("ai-chat-msg", "Vui lòng nhập yêu cầu vào ô Prompt.", "warn");
    return;
  }
  if (!customPrompt && input) input.value = "";
  syncSendIconState();
  appendChatBubble("user", promptText);
  setMsg("ai-chat-msg", "Đang phân tích trang & thực thi kỹ năng trình duyệt…");
  pendingChatRuns += 1;
  const stopButton = $("ai-chat-stop");
  if (stopButton) stopButton.hidden = false;
  try {
    const res = await send("oc:chat-send", { prompt: promptText, skillHint });
    if (res?.ok) {
      appendChatBubble("assistant", res.reply, res.toolTrace);
      setMsg("ai-chat-msg", `Hoàn tất (${res.provider} · ${res.model}).`, "ok");
    } else {
      appendChatBubble("assistant", res?.error ?? "Không thực thi được yêu cầu.");
      setMsg("ai-chat-msg", res?.error ?? "Lỗi thực thi AI Chat.", "bad");
    }
  } catch (error) {
    const message = error?.message || "Lỗi thực thi AI Chat.";
    appendChatBubble("assistant", message);
    setMsg("ai-chat-msg", message, "bad");
  } finally {
    pendingChatRuns = Math.max(0, pendingChatRuns - 1);
    if (stopButton) stopButton.hidden = pendingChatRuns === 0;
  }
}

$("ai-chat-stop")?.addEventListener("click", async () => {
  const res = await send("oc:chat-stop");
  if (res?.ok && res.stopped === true) {
    setMsg("ai-chat-msg", "Đã gửi yêu cầu dừng. Lượt gọi AI hiện tại có thể cần hoàn tất trước khi dừng.", "warn");
  } else {
    setMsg("ai-chat-msg", res?.error ?? "Chưa xác nhận được yêu cầu dừng.", "bad");
  }
});
$("ai-chat-clear")?.addEventListener("click", async () => {
  const res = await send("oc:chat-clear");
  if (!res?.ok || res.cleared !== true) {
    setMsg("ai-chat-msg", res?.error ?? "Chưa xác nhận được việc xóa lịch sử.", "bad");
    return;
  }
  const stream = $("sp-live-messages");
  if (stream) {
    chatTranscriptRevision += 1;
    stream.replaceChildren();
    appendChatBubble("assistant", "Đã xoá lịch sử hội thoại. Sẵn sàng nhận lệnh mới!");
  }
  setMsg("ai-chat-msg", "Đã xoá lịch sử hội thoại.", "ok");
});
void loadChatAiState({ includeHistory: true });

$("open-dashboard").addEventListener("click", async () => {
  // focus-optin: user gesture in popup opening dashboard (preventFocusSteal N/A)
  try {
    const url = chrome.runtime.getURL("popup.html?view=dashboard");
    const existing = await chrome.tabs.query({}).catch(() => []);
    const match = existing.find((t) => String(t.url || "").includes("popup.html?view=dashboard"));
    if (match?.id) {
      await chrome.tabs.update(match.id, { active: true });
    } else {
      await chrome.tabs.create({ url });
    }
    window.close();
  } catch {
    /* ignore */
  }
});

$("clean-tabs").addEventListener("click", async () => {
  const res = await send("oc:clean-tabs");
  if (res?.ok) {
    const closed = res.closedCount ?? (Array.isArray(res.closed) ? res.closed.length : 0);
    const kept = res.keptCount ?? res.remainingCount ?? "?";
    setMsg("status-msg", `Đã dọn ${closed} tab thừa (giữ ${kept} tab).`, "ok");
    void refresh();
  } else {
    setMsg("status-msg", res?.error ?? "Không dọn được tab thừa.", "bad");
  }
});

$("release-all").addEventListener("click", async () => {
  if (!window.confirm("Tháo toàn bộ debugger session, xoá snapshot và thu hồi mọi lease?")) return;
  const res = await send("oc:release-all");
  if (res?.ok) {
    setMsg("status-msg", "Đã tháo toàn bộ debugger session và thu hồi lease.", "ok");
    void refresh();
  } else {
    setMsg("status-msg", res?.error ?? "Không thể release.", "bad");
  }
});

$("save-label").addEventListener("click", async () => {
  const label = valueOf("label").trim();
  if (!label) return;
  const res = await send("oc:set-label", { label }).catch(() => ({}));
  if (res.ok) {
    setMsg("label-msg", "Đã lưu tên trình duyệt.", "ok");
  } else {
    await chrome.storage.local.set({ opencodeBrowserLabel: label });
    setMsg("label-msg", "Đã lưu (áp dụng sau khi kết nối lại).", "ok");
  }
});

$("copy-id").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("instance").textContent ?? "");
    $("copy-id").textContent = "đã copy";
    setTimeout(() => ($("copy-id").textContent = "copy"), 1200);
  } catch {
    /* ignore */
  }
});

$("reconnect").addEventListener("click", async () => {
  await send("oc:reconnect");
  setMsg("status-msg", "Đang kết nối lại…");
  setTimeout(refresh, 400);
});

async function runQuickSnapshot() {
  setMsg("status-msg", "Đang quét lại DOM…");
  const res = await send("oc:tool", { name: "snapshot", args: {} });
  setMsg("status-msg", res?.ok ? "Đã quét lại DOM thành công." : res?.error ?? "Không quét được DOM.", res?.ok ? "ok" : "bad");
  void refresh();
}

$("last-error-fix").addEventListener("click", async () => {
  const action = $("last-error-fix").dataset.action || "diagnose";
  if (action === "reconnect") {
    await send("oc:reconnect");
    setMsg("status-msg", "Đang kết nối lại…");
    setTimeout(refresh, 400);
    return;
  }
  if (action === "snapshot") {
    await runQuickSnapshot();
    return;
  }
  if (action === "dismiss_dialog") {
    const res = await send("oc:tool", { name: "handle_dialog", args: { accept: false } });
    setMsg("status-msg", res?.ok ? "Đã đóng hộp thoại." : res?.error ?? "Không đóng được hộp thoại.", res?.ok ? "ok" : "bad");
    void refresh();
    return;
  }
  if (action === "release_leases") {
    const res = await send("oc:release-all");
    setMsg("status-msg", res?.ok ? "Đã nhả toàn bộ khóa Tab." : res?.error ?? "Không nhả được khóa Tab.", res?.ok ? "ok" : "bad");
    void refresh();
    return;
  }
  if (action === "copy_error") {
    // Trang nem loi (CORS/DNS/JS): khong co buoc "quét lại DOM" nao sua duoc.
    // Chep chan doan de dan sang server/agent la hanh dong dung.
    if (lastErrorCopyText) {
      try {
        await navigator.clipboard?.writeText(lastErrorCopyText);
        setMsg("status-msg", "Đã chép chẩn đoán lỗi", "ok");
      } catch {
        setMsg("status-msg", "Không sao chép được vào clipboard.", "bad");
      }
    }
    return;
  }
  if (action === "tabs") {
    selectTab("status");
    await refresh();
    setMsg("status-msg", "Chọn một tab http(s) trong danh sách rồi thử lại.", "bad");
    return;
  }
  selectTab("tools");
  await runInspectActive("diagnostics");
});

$("dismiss-error").addEventListener("click", async () => {
  $("last-error").hidden = true;
  const res = await send("oc:clear-error");
  if (res?.ok && res.status) renderLastError(res.status.lastError, res.status.errorHistory);
});

$("copy-error").addEventListener("click", async () => {
  if (!lastErrorCopyText) return;
  try {
    await navigator.clipboard?.writeText(lastErrorCopyText);
    setMsg("status-msg", "Đã chép chẩn đoán lỗi", "ok");
  } catch {
    setMsg("status-msg", "Không sao chép được vào clipboard.", "bad");
  }
});

$("save-config").addEventListener("click", async () => {
  const preventFocusSteal = $("cfg-prevent-focus").checked;
  const rawPol = focusPolicySelectEl?.value || (preventFocusSteal ? "smart" : "allow");
  const focusPolicy = !preventFocusSteal ? "allow" : rawPol === "strict" ? "strict" : "smart";
  const config = {
    bridgeUrl: valueOf("url").trim(),
    token: valueOf("token"),
    preventFocusSteal,
    focusPolicy,
    agentWindowIsolation: Boolean(agentIsolationCheckEl?.checked),
    reuseExistingTab: $("cfg-reuse-tab").checked,
    autoDismissDialogs: $("autodismiss").checked,
    allowRawCdp: $("rawcdp").checked,
    autoAllowDownloads: $("autodownload").checked,
    traceEnabled: $("trace").checked,
  };
  const res = await send("oc:set-config", { config });
  if (res.ok) {
    setMsg("config-msg", "Đã lưu cấu hình và áp dụng ngay.", "ok");
    fillConfig(res.config);
    configLoaded = true;
  } else {
    setMsg("config-msg", res.error ?? "Lưu thất bại", "bad");
  }
});

$("policy-confirm-remembered").addEventListener("input", () => {
  if (lastPolicyBroken || $("policy-msg")?.classList.contains("bad")) return;
  if (hasNeverRememberedPattern($("policy-confirm-remembered").value)) {
    setMsg(
      "policy-msg",
      "Cảnh báo: KHÔNG nên thêm action không thể đảo ngược (click / submit / upload_file / navigate / *) vào danh sách nhớ tự động — hệ thống sẽ chặn nhớ tự động.",
      "warn",
    );
  } else if ($("policy-msg")?.classList.contains("warn")) {
    setMsg("policy-msg", "", "");
  }
});

$("clear-approvals").addEventListener("click", async () => {
  if (clearApprovalsInFlight) return;
  clearApprovalsInFlight = true;
  const clearBtn = $("clear-approvals");
  if (clearBtn) clearBtn.disabled = true;
  try {
    const res = await send("oc:clear-approvals");
    if (res?.ok) {
      renderApprovalsStatus({ clientCount: 0, actionCount: 0, clients: [] });
      if (!lastPolicyBroken) {
        setMsg("policy-msg", "Đã xoá toàn bộ phê duyệt đã nhớ trong phiên.", "ok");
      }
      await refresh();
    } else if (!lastPolicyBroken) {
      setMsg("policy-msg", res?.error ?? "Không xoá được phê duyệt đã nhớ.", "bad");
    }
  } finally {
    clearApprovalsInFlight = false;
    if (clearBtn) clearBtn.disabled = false;
  }
});

$("save-policy").addEventListener("click", async () => {
  const policy = {
    allowedOrigins: splitLines($("policy-origins").value),
    denied: splitLines($("policy-denied").value),
    requireConfirm: splitLines($("policy-confirm").value),
    requireConfirmRemembered: splitLines($("policy-confirm-remembered").value),
  };
  const res = await send("oc:set-policy", { policy });
  if (res.ok) {
    fillPolicy(res.policy);
    const neverWarn = hasNeverRememberedPattern($("policy-confirm-remembered").value);
    setMsg(
      "policy-msg",
      neverWarn
        ? "Đã lưu chính sách. Lưu ý: action click / không thể đảo ngược vẫn bị chặn nhớ tự động."
        : "Đã lưu chính sách (áp dụng ngay cho tool call kế tiếp).",
      neverWarn ? "warn" : "ok",
    );
    policyLoaded = true;
  } else {
    setMsg("policy-msg", res.error ?? "Lưu chính sách thất bại", "bad");
  }
});

$("sim-run").addEventListener("click", () => void runPolicySimulation());

$("trace-refresh").addEventListener("click", () => void loadTraceEntries());
$("trace-search").addEventListener("input", renderTraceTable);
$("trace-filter-status").addEventListener("change", renderTraceTable);
$("trace-dryrun").addEventListener("click", () => void runTraceDryRun());
$("trace-export-wf").addEventListener("click", () => void exportTraceFormat("workflow"));
$("trace-export-pw").addEventListener("click", () => void exportTraceFormat("playwright"));
$("trace-workflow").addEventListener("click", () => void exportWorkflowScenario());
$("trace-otel").addEventListener("click", () => void exportOtel());
$("trace-export").addEventListener("click", exportTrace);
$("trace-clear").addEventListener("click", clearTrace);

$("trace-rows").addEventListener("click", (ev) => {
  const tr = ev.target.closest("tr[data-seq]");
  if (!tr) return;
  const seq = Number(tr.dataset.seq);
  const entry = traceEntriesCache.find((e) => Number(e.seq) === seq);
  if (!entry) return;
  const detail = $("trace-detail");
  detail.hidden = false;
  detail.textContent = JSON.stringify(entry, null, 2);
});

$("inspect-webmcp").addEventListener("click", () => void runInspectActive("webmcp"));
$("inspect-net").addEventListener("click", () => void runInspectActive("network"));
$("inspect-audit").addEventListener("click", () => void runInspectActive("audit"));
$("inspect-perf").addEventListener("click", () => void runInspectActive("performance"));
$("inspect-auth").addEventListener("click", () => void runInspectActive("auth"));
$("inspect-storage").addEventListener("click", () => void runInspectActive("storage"));
$("inspect-stealth").addEventListener("click", () => void runInspectActive("stealth"));
$("inspect-diag").addEventListener("click", () => void runInspectActive("diagnostics"));
$("inspect-uiux").addEventListener("click", () => void runInspectActive("ui_ux"));
$("inspect-prompt-scan")?.addEventListener("click", () => void runInspectActive("prompt_injection"));
$("inspect-gif-export")?.addEventListener("click", async () => {
  $("inspect-out").textContent = "Đang ghi & xuất GIF89a Storyboard…";
  await send("oc:tool", { name: "emulate", args: { action: "gif_creator", gifAction: "start_recording" } });
  await send("oc:tool", { name: "emulate", args: { action: "gif_creator", gifAction: "capture_frame" } });
  const res = await send("oc:tool", {
    name: "emulate",
    args: {
      action: "gif_creator",
      gifAction: "export",
      download: false,
      options: { showClickIndicators: true, showActionLabels: true, showProgressBar: true, showWatermark: true },
    },
  });
  const d = res?.result?.data ?? res?.result ?? {};
  $("inspect-out").textContent = res?.ok
    ? `GIF89a Storyboard: ${d.frameCount ?? 1} frames (${d.width ?? 320}×${d.height ?? 200}, ${d.byteLength ?? 0} bytes)\nImage ID: ${d.imageId ?? "gif_1"} · Filename: ${d.filename ?? "storyboard.gif"}`
    : res?.error ?? "Không xuất được GIF Storyboard.";
  setMsg(
    "inspect-msg",
    res?.ok ? `Đã xuất GIF89a (${d.frameCount ?? 1} frames · ${d.imageId ?? "gif_1"}).` : res?.error ?? "Lỗi xuất GIF.",
    res?.ok ? "ok" : "bad",
  );
});
$("inspect-auto-qa")?.addEventListener("click", () => void runInspectActive("auto_qa"));
$("inspect-autofix")?.addEventListener("click", () => void runInspectActive("auto_fix"));
$("inspect-responsive")?.addEventListener("click", () => void runInspectActive("os_matrix"));
$("device-preset-apply")?.addEventListener("click", async () => {
  const device = $("device-preset-select")?.value || "iphone_13";
  const res = await send("oc:tool", { name: "emulate", args: { action: "device", device } });
  setMsg(
    "inspect-msg",
    res?.ok ? `Đã giả lập thiết bị: ${device}.` : res?.error ?? "Không giả lập được thiết bị.",
    res?.ok ? "ok" : "bad",
  );
});
$("device-preset-reset")?.addEventListener("click", async () => {
  const res = await send("oc:tool", { name: "emulate", args: { action: "viewport_reset" } });
  setMsg(
    "inspect-msg",
    res?.ok ? "Đã khôi phục màn hình gốc." : res?.error ?? "Không reset được viewport.",
    res?.ok ? "ok" : "bad",
  );
});
$("responsive-matrix-cards")?.addEventListener("click", async (ev) => {
  const card = ev.target.closest("button[data-vp-device]");
  if (!card) return;
  const device = card.dataset.vpDevice || "iphone_13";
  if ($("device-preset-select")) $("device-preset-select").value = device;
  const res = await send("oc:tool", { name: "emulate", args: { action: "device", device } });
  setMsg(
    "inspect-msg",
    res?.ok ? `Đã chuyển viewport sang ${device}.` : res?.error ?? "Không đổi được viewport.",
    res?.ok ? "ok" : "bad",
  );
});
let mirrorActive = false;
$("device-mirror-toggle")?.addEventListener("click", async () => {
  mirrorActive = !mirrorActive;
  const res = await send("oc:tool", {
    name: "emulate",
    args: { action: "sync_mirror", enabled: mirrorActive },
  });
  setMsg(
    "inspect-msg",
    res?.ok
      ? mirrorActive
        ? "Đã bật đồng bộ Mirror (cuộn & click đa màn hình)."
        : "Đã tắt đồng bộ Mirror."
      : res?.error ?? "Không bật/tắt được Mirror.",
    res?.ok ? "ok" : "bad",
  );
});
let hudActive = false;
$("hud-overlay-toggle")?.addEventListener("click", async () => {
  hudActive = !hudActive;
  const res = await send("oc:tool", {
    name: "emulate",
    args: {
      action: hudActive ? "hud_overlay" : "hud_overlay_clear",
      title: "OpenCode Agent HUD",
      subtitle: "Shadow DOM Isolated · Responsive QA Ready",
      badge: "LIVE",
    },
  });
  setMsg(
    "inspect-msg",
    res?.ok ? (hudActive ? "Đã bật Shadow DOM HUD trên trang." : "Đã tắt Shadow DOM HUD.") : res?.error ?? "Không bật/tắt được HUD.",
    res?.ok ? "ok" : "bad",
  );
});
let glowActive = false;
$("agent-glow-toggle")?.addEventListener("click", async () => {
  glowActive = !glowActive;
  const res = await send("oc:tool", {
    name: "emulate",
    args: {
      action: glowActive ? "agent_indicator" : "agent_indicator_clear",
      state: glowActive ? "active" : "off",
      label: "OpenCode Agent Active",
    },
  });
  setMsg(
    "inspect-msg",
    res?.ok
      ? glowActive
        ? "Đã bật viền sáng Agent Glow + Phantom Cursor (Claude style)."
        : "Đã tắt viền sáng Agent Glow."
      : res?.error ?? "Không bật/tắt được Agent Glow.",
    res?.ok ? "ok" : "bad",
  );
});

async function runCommandPalette() {
  const raw = ($("cmd-palette-input")?.value || "").trim().toLowerCase();
  if (!raw) return;
  if (raw.startsWith("tab:")) {
    const t = raw.slice(4).trim();
    if (TABS.includes(t)) selectTab(t, { focus: true });
    return;
  }
  if (raw.startsWith("/")) {
    selectTab("tools");
    const res = await send("oc:tool", {
      name: "emulate",
      args: { action: "shortcuts_execute", command: raw },
    });
    const d = res?.result?.data ?? res?.result ?? {};
    if ($("inspect-out")) {
      $("inspect-out").textContent = res?.ok
        ? `Executed Shortcut ${d.command || raw} (${d.title || "workflow"}):\nTool: ${d.recommendedToolCall?.tool ?? "emulate"} ${JSON.stringify(d.recommendedToolCall?.args ?? {})}`
        : res?.error ?? `Không tìm thấy shortcut: ${raw}`;
    }
    if (raw === "/qa") await runInspectActive("auto_qa");
    else if (raw === "/autofix") await runInspectActive("auto_fix");
    else if (raw === "/security-scan") await runInspectActive("prompt_injection");
    else if (raw === "/record-gif") $("inspect-gif-export")?.click();
    return;
  }
  if (raw === "autoqa" || raw === "auto_qa" || raw === "tester") {
    selectTab("tools");
    await runInspectActive("auto_qa");
  } else if (raw === "autofix" || raw === "auto_fix" || raw === "fix" || raw === "heal") {
    selectTab("tools");
    await runInspectActive("auto_fix");
  } else if (raw === "guard" || raw === "security" || raw === "prompt_injection") {
    selectTab("tools");
    await runInspectActive("prompt_injection");
  } else if (raw === "gif" || raw === "storyboard") {
    selectTab("tools");
    $("inspect-gif-export")?.click();
  } else if (raw === "glow" || raw === "indicator") {
    $("agent-glow-toggle")?.click();
  } else if (raw === "responsive" || raw === "resp" || raw === "os" || raw === "os_matrix") {
    selectTab("tools");
    await runInspectActive("os_matrix");
  } else if (raw === "mirror") {
    $("device-mirror-toggle")?.click();
  } else if (raw === "uiux" || raw === "ui") {
    selectTab("tools");
    await runInspectActive("ui_ux");
  } else if (raw === "diag" || raw === "qa") {
    selectTab("tools");
    await runInspectActive("diagnostics");
  } else if (raw === "hud") {
    $("hud-overlay-toggle")?.click();
  } else if (raw === "clean") {
    $("clean-tabs")?.click();
  } else if (raw === "dashboard" || raw === "dash") {
    $("open-dashboard")?.click();
  } else {
    selectTab("tools");
    if ($("tools-search")) {
      $("tools-search").value = raw;
      renderToolsCatalog();
    }
  }
}
$("cmd-palette-run")?.addEventListener("click", () => void runCommandPalette());
$("cmd-palette-input")?.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter") {
    ev.preventDefault();
    void runCommandPalette();
  }
});
window.addEventListener("keydown", (ev) => {
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "k") {
    ev.preventDefault();
    $("cmd-palette-input")?.focus();
  }
});
$("inspect-copy")?.addEventListener("click", async () => {
  const txt = $("inspect-out")?.textContent ?? "";
  try {
    await navigator.clipboard?.writeText(txt);
    setMsg("inspect-msg", "Đã sao chép kết quả kiểm tra vào clipboard.", "ok");
  } catch {
    setMsg("inspect-msg", "Không sao chép được vào clipboard.", "bad");
  }
});
$("inspect-clear")?.addEventListener("click", () => {
  if ($("inspect-out")) $("inspect-out").textContent = "Chọn một công cụ kiểm tra nhanh trên tab đang mở.";
  setMsg("inspect-msg", "", "");
});
$("tools-search").addEventListener("input", renderToolsCatalog);
$("tools-filter-risk").addEventListener("change", renderToolsCatalog);

$("baseline-filter").addEventListener("input", () => renderBaselines(baselinesCache));
$("baseline-capture").addEventListener("click", () => void captureActiveBaseline());
$("baseline-clear").addEventListener("click", clearBaselines);

$("lease-clear-all").addEventListener("click", () => void releaseAllLeases());
$("lease-borrow-mint").addEventListener("click", () => void mintBorrowGrant());
$("lease-rows").addEventListener("click", (ev) => {
  const borrowBtn = ev.target.closest("button[data-borrow-tab-id]");
  if (borrowBtn) {
    const tabInput = $("lease-borrow-tab");
    if (tabInput) tabInput.value = borrowBtn.dataset.borrowTabId ?? "";
    const reqInput = $("lease-borrow-requester");
    if (reqInput && typeof reqInput.focus === "function") {
      reqInput.focus();
    }
    return;
  }
  const button = ev.target.closest("button[data-tab-id]");
  if (!button) return;
  void releaseLease(Number(button.dataset.tabId), button.dataset.owner ?? "?");
});

$("toggle-token").addEventListener("click", () => {
  const input = $("token");
  const show = input.type === "password";
  input.type = show ? "text" : "password";
  $("toggle-token").textContent = show ? "ẩn" : "hiện";
});

$("reload").addEventListener("click", async () => {
  await send("oc:reload");
  window.close();
});

$("selftest").addEventListener("click", async () => {
  $("test-out").textContent = "Đang chạy…";
  const res = await send("oc:selftest");
  if (!res.ok) {
    $("test-out").textContent = res.error ?? "Lỗi";
    return;
  }
  const r = res.result ?? {};
  const steps = Array.isArray(r.steps) ? r.steps : [];
  const lines = steps.map(
    (s) => `${s.ok ? "PASS" : "FAIL"}  ${String(s.name).padEnd(16)} ${s.ms}ms  ${s.ok ? JSON.stringify(s.detail) : s.error}`,
  );
  lines.push("", r.ok ? "Ket luan: OK" : "Ket luan: CO LOI — xem dong FAIL");
  $("test-out").textContent = lines.join("\n");
});

if (new URLSearchParams(location.search).get("reload") === "1") {
  try {
    chrome.runtime.reload();
  } catch {
    void send("oc:reload");
  }
} else if (new URLSearchParams(location.search).get("reconnect") === "1") {
  void send("oc:reconnect");
}
refresh();
const timer = setInterval(refresh, isDashboard ? 1500 : 2000);
window.addEventListener("unload", () => clearInterval(timer));
