#!/usr/bin/env node
// src/index.js - MCP server: dieu khien Chrome that qua extension "OpenCode Browser Control"
//
// Kien truc:
//   agent  --stdio MCP-->  index.js  <--WebSocket ws://127.0.0.1:18760-->  Extension MV3
//                                                                            └─ chrome.debugger (CDP 1.3)
//
// THIET KE GOM NHOM (theo cach extension ChatGPT phuc vu model):
//   ChatGPT cho model 3 tool: allow_browser_control, access_browser_origin,
//   access_browser_origin_with_raw_cdp -> moi thao tac nam trong 1 tool, phan biet
//   bang tham so "action" + cac tham so rieng.
//
//   O day gom tu 29 tool flat thanh 4 tool co nhom:
//     chrome_tab    - vong doi doi tab (mo, dong, chuyen, dieu huong)
//     chrome_page   - quan sat trang (snapshot, doc, tim, cho, chup, console, cookie, network)
//     chrome_act    - tuong tac voi trang (click, go, bam phim, cuon, checkbox, select)
//     chrome_cdp    - lenh CDP tho (escape hatch)
//
//   Moi action cua nhom duoc goi den extension qua 1 method rieng -> dung lai
//   toan bo logic cu, khong nhan doi gi.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { McpError, ErrorCode } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { startBridge } from "./bridge.js";
import { runPerfInsights } from "./perf-insights-controller.js";
import { createObservationController } from "./observation-controller.mjs";
import { ACTION_SPECS } from "./obs-contract.mjs";
import { createDrawController } from "./draw/draw-controller.mjs";

const bridge = await startBridge();
const observations = createObservationController({ bridge });
const drawController = createDrawController({ bridge });
const server = new McpServer({ name: "opencode-chrome", version: "2.43.0" });

/**
 * Build the public advisory control header from the extension's
 * `controlScan` + `controlsTruncated` metadata (§11.3).
 *
 * Allowlist only: static key names, fixed order, two integers and two booleans.
 * No labels, names, URLs, refs, IDs or internal producer data are copied.
 *
 * Missing or invalid metadata renders ALL FOUR fields as `unknown`, never a
 * fabricated 0/false: `0` is a real measured count and `false` would claim
 * "nothing was truncated". The four values are validated as one unit because a
 * partially readable scan has no authoritative reading for the fields it omits.
 */
function controlSummaryHeader(res) {
  const scan = res?.data?.controlScan;
  const emitted = scan?.controlsEmitted;
  const observed = scan?.controlsObserved;
  const capped = scan?.capped;
  const truncated = res?.data?.controlsTruncated;
  const complete =
    Number.isInteger(emitted) && emitted >= 0 &&
    Number.isInteger(observed) && observed >= 0 &&
    typeof capped === "boolean" &&
    typeof truncated === "boolean";
  const counts = complete
    ? ` emitted=${emitted} observed=${observed} truncated=${truncated} capped=${capped}`
    : " emitted=unknown observed=unknown truncated=unknown capped=unknown";
  return `[control-summary advisory=true untrusted=true visibilityMeasured=false${counts}]`;
}

/** Goi 1 tool tren extension va chuan hoa ket qua ve MCP content. */
// `controlHeader` is an opt-in projection flag (default false) for the public
// advisory control summary (DESIGN-NX04-CONTROL-OBSERVATION.md §11.3). It is a
// boolean only, so no header string is ever accepted from a caller. The header
// is computed here because only this adapter sees `res.data`.
async function call(name, args, { image = false, controlHeader = false } = {}) {
  let res;
  try {
    res = await bridge.callTool(name, args);
  } catch (e) {
    const hint = e?.data?.hint ? `\n[Gợi ý] ${e.data.hint}` : "";
    const content = [{ type: "text", text: `[Lỗi] ${e?.message || String(e)}${hint}` }];
    const shot = e?.data?.details?.screenshot;
    if (shot?.base64) {
      content.push({
        type: "image",
        data: shot.base64,
        mimeType: shot.format === "jpeg" ? "image/jpeg" : "image/png",
      });
    }
    return {
      content,
      isError: true,
    };
  }
  let rawText = res?.text ?? "(khong co noi dung)";
  // Opt-in advisory control header. Allowlist-only and static-shape: two
  // integers, two booleans and five literal flags. Page content (labels, names,
  // URLs) and the internal producer object (`data.observation` ->
  // identity/revision/epoch) are never read here, so they cannot leak.
  const header = controlHeader === true ? controlSummaryHeader(res) : "";
  if (header) rawText = `${header}\n${rawText}`;
  const budgetTokens = Number(args?.budgetTokens ?? process.env.OPENCODE_MCP_BUDGET_TOKENS ?? 0);
  if (budgetTokens > 0) {
    // The header is a fixed public marker: the prefix drop must never cut it.
    // Only the opt-in path raises the floor above the existing minimum (120),
    // so every other response keeps today's exact budget behaviour.
    const floor = header ? header.length : 0;
    const capChars = Math.max(120, floor, Math.round(budgetTokens * 3.2));
    if (rawText.length > capChars) {
      rawText = `${rawText.slice(0, capChars)}\n…[budgetTokens=${budgetTokens} (${capChars}/${rawText.length} chars)]`;
    }
  }
  const out = [{ type: "text", text: rawText }];
  if (image && res?.data?.base64) {
    out.push({
      type: "image",
      data: res.data.base64,
      mimeType: res.data.format === "jpeg" ? "image/jpeg" : "image/png",
    });
  }
  if (res?.data?.screenshot?.base64) {
    out.push({
      type: "image",
      data: res.data.screenshot.base64,
      mimeType: res.data.screenshot.format === "jpeg" ? "image/jpeg" : "image/png",
    });
  }
  if (Array.isArray(res?.data?.viewports)) {
    for (const vp of res.data.viewports) {
      if (vp?.screenshot?.base64) {
        out.push({
          type: "image",
          data: vp.screenshot.base64,
          mimeType: vp.screenshot.format === "jpeg" ? "image/jpeg" : "image/png",
        });
      }
    }
  }
  // Khi co nhieu trinh duyet, cho nguoi doc biet ket qua den tu dau.
  const label = res?.data?.browserLabel;
  const browserId = res?.data?.browserId;
  if (label && browserId && (await browserCount()) > 1) {
    out.push({ type: "text", text: `[browser: ${label} ${browserId}]` });
  }
  return { content: out };
}

// Dem browser co cache 3s de khong them round-trip cho moi tool call.
let browserCache = { at: 0, count: 1 };
async function browserCount() {
  if (Date.now() - browserCache.at < 3000) return browserCache.count;
  const list = await bridge.listBrowsers().catch(() => []);
  browserCache = { at: Date.now(), count: Math.max(1, list.length) };
  return browserCache.count;
}

/** Dispatcher: action -> method tren extension. */
function dispatch(map, action, args, opts) {
  const method = map[action];
  if (!method) {
    throw new Error(
      `action khong hop le: "${action}". Hop le: ${Object.keys(map).join(", ")}`,
    );
  }
  return call(method, args, opts);
}

// ============================================================ NHOM 1: TAB
const TAB_ACTIONS = {
  browsers: "tabs_list", // xu ly rieng o bridge (khong forward xuong extension)
  list: "tabs_list",
  open: "tabs_open",
  close: "tabs_close",
  activate: "tabs_activate",
  lease: "tabs_lease",
  unlease: "tabs_lease",
  leases: "tabs_lease",
  claim: "tabs_lease",
  mark: "tabs_lease",
  cleanup: "tabs_lease",
  cleanup_duplicates: "tabs_lease",
  clean_tabs: "tabs_lease",
  cleanup_resolve: "tabs_lease",
  reconcile_effect: "tabs_lease",
  borrow_mint: "tabs_lease",
  borrow: "tabs_lease",
  borrow_return: "tabs_lease",
  borrow_state: "tabs_lease",
  navigate: "navigate",
  back: "navigate_back",
  forward: "navigate_forward",
  reload: "navigate_reload",
  status: "status",
  release: "release",
  set_label: "set_browser_label",
  reload_extension: "reload_self",
  tabs_batch: "emulate",
  parallel_tabs: "emulate",
  unlock_capabilities: "capabilities",
};

const PAGE_ACTIONS = {
  // Host-only handlers below intercept these actions before extension dispatch.
  observe: "snapshot",
  observe_read: "snapshot",
  observe_cite: "snapshot",
  observe_revoke: "snapshot",
  crawl: "snapshot",
  crawl_cancel: "snapshot",
  snapshot: "snapshot",
  find: "find",
  read_text: "read_text",
  structured_query: "read_text",
  tabs_batch: "emulate",
  parallel_tabs: "emulate",
  unlock_capabilities: "capabilities",
  screenshot: "screenshot",
  pdf: "pdf",
  audit: "audit",
  responsive_audit: "audit",
  os_matrix: "audit",
  auto_qa: "audit",
  auto_fix: "audit",
  prompt_injection: "audit",
  assert: "assert",
  trace_status: "trace",
  trace_dump: "trace",
  trace_clear: "trace",
  trace_plan: "trace",
  trace_otel: "trace",
  trace_workflow: "trace",
  trace_export_workflow: "trace",
  trace_export_playwright: "trace",
  trace_replay: "trace",
  perf_insights: "audit",
  perf_trace: "perf_trace",
  perf_trace_start: "perf_trace",
  perf_trace_stop: "perf_trace",
  perf_trace_status: "perf_trace",
  visual_capture: "visual_diff",
  visual_compare: "visual_diff",
  visual_list: "visual_diff",
  visual_clear: "visual_diff",
  emulate_viewport: "emulate",
  emulate_viewport_reset: "emulate",
  emulate_device: "emulate",
  emulate_devices_list: "emulate",
  emulate_sync_mirror: "emulate",
  emulate_css_patch: "emulate",
  emulate_css_patch_clear: "emulate",
  emulate_hud_overlay: "emulate",
  emulate_hud_overlay_clear: "emulate",
  emulate_computer: "emulate",
  emulate_batch: "emulate",
  emulate_browser_batch: "emulate",
  emulate_gif_creator: "emulate",
  emulate_agent_indicator: "emulate",
  emulate_agent_glow: "emulate",
  emulate_agent_indicator_clear: "emulate",
  emulate_update_plan: "emulate",
  emulate_shortcuts_list: "emulate",
  emulate_shortcuts_save: "emulate",
  emulate_shortcuts_delete: "emulate",
  emulate_shortcuts_execute: "emulate",
  emulate_tabs_context: "emulate",
  emulate_upload_image: "emulate",
  emulate_ai_chat: "emulate",
  emulate_ai_config: "emulate",
  emulate_ai_oauth_link: "emulate",
  emulate_word_edit: "emulate",
  emulate_ppt_create: "emulate",
  emulate_web_read: "emulate",
  emulate_prompt_chain: "emulate",
  emulate_tab_mentions: "emulate",
  emulate_user_agent: "emulate",
  emulate_user_agent_reset: "emulate",
  emulate_network: "emulate",
  emulate_network_reset: "emulate",
  emulate_cpu: "emulate",
  emulate_cpu_reset: "emulate",
  emulate_geolocation: "emulate",
  emulate_geolocation_reset: "emulate",
  emulate_timezone: "emulate",
  emulate_timezone_reset: "emulate",
  emulate_media: "emulate",
  emulate_touch: "emulate",
  emulate_touch_reset: "emulate",
  emulate_stealth: "emulate",
  emulate_stealth_status: "emulate",
  emulate_stealth_reset: "emulate",
  emulate_reset: "emulate",
  console: "console_messages",
  wait_for: "wait_for",
  evaluate: "evaluate",
  cookie_get: "cookies",
  cookie_set: "cookies",
  cookie_delete: "cookies",
  session_export: "session_export",
  session_import: "session_import",
  network_list: "network",
  network_body: "network",
  network_har: "network",
  network_events: "network",
  network_events_clear: "network",
  network_replay: "network",
  network_replay_status: "network",
  network_replay_stop: "network",
  network_block: "network",
  network_unblock: "network",
  network_clear: "network",
  network_mock_add: "network",
  network_mock_list: "network",
  network_mock_remove: "network",
  network_mock_clear: "network",
  downloads_list: "downloads",
  downloads_enable: "downloads",
  downloads_start: "downloads",
  downloads_auto_allow: "downloads",
  downloads_wait: "downloads",
  downloads_cancel: "downloads",
  downloads_erase: "downloads",
  downloads_clear: "downloads",
  webmcp_list: "webmcp_list",
  webmcp_call: "webmcp_call",
  canvas_inspect: "canvas_inspect",
  draw_plan_image: "snapshot",
  draw_plan_scene: "snapshot",
  draw_plan_read: "snapshot",
  draw_plan_drop: "snapshot",
  draw_plan_refine: "snapshot",
  fast_draw: "snapshot",
  tiktok_follow: "tiktok_follow",
};

const ACT_ACTIONS = {
  click: "click",
  hover: "hover",
  type: "type",
  set_value: "set_value",
  fill_form: "fill_form",
  select_option: "select_option",
  checkbox: "checkbox",
  highlight: "highlight",
  press_key: "press_key",
  scroll: "scroll",
  page_scroll: "page_scroll",
  scroll_into_view: "scroll_into_view",
  mouse_move: "mouse_move",
  drag: "drag",
  select_text: "select_text",
  mouse_out: "mouse_out",
  key_down: "key_down",
  key_up: "key_up",
  hotkey: "hotkey",
  copy: "copy",
  cut: "cut",
  paste: "paste",
  undo: "undo",
  redo: "redo",
  select_all: "select_all",
  autocomplete: "autocomplete",
  focus: "focus",
  blur: "blur",
  validate: "validate",
  toggle: "toggle",
  radio: "radio",
  date: "date",
  slider: "slider",
  submit: "submit",
  reset: "reset",
  touch: "touch",
  drag_and_drop: "drag_and_drop",
  media: "media",
  resize_window: "resize_window",
  activate_window: "activate_window",
  clear: "clear",
  stop_loading: "stop_loading",
  ime: "ime",
  place_caret: "place_caret",
  marquee: "marquee",
  select_range: "select_range",
  tab_order: "tab_order",
  drag_handle: "drag_handle",
  exit_intent: "exit_intent",
  autofill_pick: "autofill_pick",
  snap_window: "snap_window",
  alt_tab: "alt_tab",
  orientation: "orientation",
  tilt: "tilt",
  shake: "shake",
  permission: "permission",
  voice: "voice",
  biometric: "biometric",
  device: "device",
  stroke_path: "stroke_path",
  draw_plan_step: "stroke_path",
  upload_file: "upload_file",
  upload_image: "upload_file",
  handle_dialog: "handle_dialog",
  computer: "emulate",
  batch: "emulate",
  browser_batch: "emulate",
  tabs_batch: "emulate",
  parallel_tabs: "emulate",
  unlock_capabilities: "capabilities",
};

// Tham so dung chung cho ca 3 nhom
const tabId = z.number().optional().describe(
  "tabId cua tab can thao tac. BO QUA = tab dang active. Luon nen truyen ro de tranh nham tab.",
);
const element_index = z.number().optional().describe(
  "index phan tu tu chrome_page/snapshot (vi du [1] textbox \"Customer name:\"). Tuong thich cu - uu tien dung 'ref'.",
);
const ref = z.string().optional().describe(
  "ref on dinh tu chrome_page/snapshot/find, vd 'e12345'. On dinh hon element_index va khong bi doi khi client khac snapshot.",
);
const browser = z.string().optional().describe(
  "trinh duyet nao can dung (id 'b1','b2' hoac ten nhu 'chrome','coccoc'). " +
    "Xem danh sach bang chrome_tab action=browsers. BO QUA = tu dong chon.",
);

// Profile tinh gon schema (OPENCODE_MCP_PROFILE=core|minimal|full, mac dinh core)
// giup giam ~87%..93% token tools/list tren moi luot goi ma van chap nhan 100% 214 actions khi goi tool.
const MCP_PROFILE = String(process.env.OPENCODE_MCP_PROFILE || "core").toLowerCase();
export const MCP_PROFILES = {
  core: {
    chrome_tab: {
      desc: "QUAN LY TAB (core): browsers | list | open | close | activate | navigate | back | forward | reload | status | lease | unlease | leases | claim | mark | cleanup | cleanup_duplicates | clean_tabs | cleanup_resolve | reconcile_effect (tabId, observedGeneration, confirm:true, resetAfterRestart neu worker restart) | tabs_batch | parallel_tabs | unlock_capabilities. (Moi action borrow/audit/emulate_* van goi truc tiep duoc hoac qua unlock_capabilities.)",
      actions: ["browsers", "list", "open", "close", "activate", "navigate", "back", "forward", "reload", "status", "lease", "unlease", "leases", "claim", "mark", "cleanup", "cleanup_duplicates", "clean_tabs", "cleanup_resolve", "reconcile_effect", "tabs_batch", "parallel_tabs", "unlock_capabilities"],
      keys: ["action", "tabId", "url", "urls", "tabs", "active", "waitUntil", "timeoutMs", "browser", "ttlMs", "mark", "expectedUrl", "expectedTitle", "expectedGen", "observedGeneration", "confirm", "resetAfterRestart"],
    },
    chrome_page: {
      desc: "QUAN SAT TRANG (core): snapshot(interactiveOnly,diff,maxNodes) | find(role,text) | read_text(mode=text|article|fit|markdown|extract|structured_query,itemSelector,fields) | perf_insights | perf_trace(perfAction=start|stop|status) | structured_query | tabs_batch | parallel_tabs | crawl/crawl_cancel (bounded crawl restricted to allowed origins; retained observations; owner-scoped cancellation) | unlock_capabilities | screenshot | wait_for | evaluate | assert | console | network_list | network_body | network_events. (Moi action audit/emulate_*/trace_*/visual_*/cookie_*/downloads_*/webmcp_* van goi truc tiep duoc hoac goi unlock_capabilities).",
      actions: ["observe", "observe_read", "observe_cite", "observe_revoke", "snapshot", "find", "read_text", "structured_query", "crawl", "crawl_cancel", "perf_insights", "perf_trace", "perf_trace_start", "perf_trace_stop", "perf_trace_status", "tabs_batch", "parallel_tabs", "unlock_capabilities", "screenshot", "wait_for", "evaluate", "assert", "console", "network_list", "network_body", "network_events"],
      keys: ["obsId", "cursor", "spans", "extractor", "action", "tabId", "browser", "ref", "selector", "itemSelector", "text", "role", "exact", "interactiveOnly", "diff", "force", "maxNodes", "offset", "depth", "mode", "fields", "perfAction", "maxChars", "expression", "state", "networkIdle", "timeoutMs", "fullPage", "annotate", "kind", "assertState", "filter", "graphqlOperationName", "source", "requestId", "urls", "tabs", "seeds", "allowedOrigins", "pagesPerRun", "timeBudgetMs", "bytesBudget", "ratePerSec", "concurrency", "crawlId", "controlSummary"],
    },
    chrome_act: {
      desc: "TUONG TAC TRANG (core): click(ref/selector,includeDiff,selfHeal,settle) | type(ref/selector,text,clear,submit,includeDiff) | set_value | fill_form(includeDiff) | select_option | checkbox | press_key | scroll | hover | upload_file | handle_dialog | unlock_capabilities. (Moi action drag/touch/hotkey/slider/device/batch van goi truc tiep duoc).",
      actions: ["click", "type", "set_value", "fill_form", "select_option", "checkbox", "press_key", "scroll", "hover", "upload_file", "handle_dialog", "unlock_capabilities"],
      keys: ["action", "tabId", "browser", "ref", "selector", "x", "y", "text", "value", "label", "checked", "clear", "submit", "fields", "key", "deltaY", "selfHeal", "settle", "includeDiff", "autoScreenshot", "screenshotOnError", "files", "accept", "promptText"],
    },
  },
  minimal: {
    chrome_tab: {
      desc: "Tab control: list | open | navigate | close | status | tabs_batch | unlock_capabilities.",
      actions: ["list", "open", "navigate", "close", "status", "tabs_batch", "unlock_capabilities"],
      keys: ["action", "tabId", "url", "urls", "browser"],
    },
    chrome_page: {
      desc: "Page observe: snapshot | find | read_text | structured_query | wait_for | screenshot | crawl/crawl_cancel (bounded crawl restricted to allowed origins; retained observations; owner-scoped cancellation) | unlock_capabilities.",
      actions: ["observe", "observe_read", "observe_cite", "observe_revoke", "snapshot", "find", "read_text", "structured_query", "wait_for", "screenshot", "crawl", "crawl_cancel", "unlock_capabilities"],
      keys: ["obsId", "cursor", "spans", "extractor", "maxChars", "browser", "action", "tabId", "ref", "selector", "itemSelector", "text", "role", "interactiveOnly", "diff", "maxNodes", "depth", "mode", "fields", "seeds", "allowedOrigins", "pagesPerRun", "timeBudgetMs", "bytesBudget", "ratePerSec", "concurrency", "crawlId", "controlSummary"],
    },
    chrome_act: {
      desc: "Page act: click | type | fill_form | press_key | scroll | select_option | unlock_capabilities.",
      actions: ["click", "type", "fill_form", "press_key", "scroll", "select_option", "unlock_capabilities"],
      keys: ["action", "tabId", "ref", "selector", "text", "value", "clear", "submit", "fields", "key", "deltaY", "includeDiff"],
    },
  },
};
const _fullToolDefs = new Map();
export function unlockMcpCapabilities(domain = "all") {
  let unlockedCount = 0;
  for (const [name, full] of _fullToolDefs) {
    const reg = server._registeredTools?.[name];
    if (reg) {
      reg.description = full.desc;
      reg.inputSchema = z.object(full.shape);
      unlockedCount++;
    }
  }
  try {
    server.sendToolListChanged?.();
  } catch {}
  return { unlocked: true, domain, toolsUnlocked: unlockedCount, totalActions: Object.keys(TAB_ACTIONS).length + Object.keys(PAGE_ACTIONS).length + Object.keys(ACT_ACTIONS).length + 2 };
}
// Per-action strict allowlists for the host-only crawl surface. Derived from the
// contract itself (never a hand-copied list), so an accepted argument can never
// be rejected here and an undeclared one can never be silently stripped.
const CRAWL_STRICT_KEYS = Object.freeze({
  crawl: new Set(Object.keys(ACTION_SPECS.crawl.input)),
  crawl_cancel: new Set(Object.keys(ACTION_SPECS.crawl_cancel.input)),
});

if (typeof server.validateToolInput === "function") {
  const _rawValidate = server.validateToolInput.bind(server);
  server.validateToolInput = async (tool, args, toolName) => {
    // Per-action strict key validation for the host-only crawl surface, applied
    // to the RAW caller arguments BEFORE the profile projection strips unknown
    // keys. Without this, an arbitrary crawl key is silently dropped and the
    // call falls through to the readiness answer (E_OBS_UNAVAILABLE), which
    // reports "unavailable" for an argument error the caller actually made.
    // Only crawl/crawl_cancel are strict: the rest of chrome_page keeps its
    // declared compatibility surface.
    if (toolName === "chrome_page" && args && typeof args === "object" && !Array.isArray(args)) {
      const action = args.action;
      // Only a genuine declared crawl action takes the strict path. A non-string
      // or unknown action must keep flowing to the normal validator, which
      // rejects it; it must never be silently treated as strict-clean.
      const strict = typeof action === "string" && Object.prototype.hasOwnProperty.call(CRAWL_STRICT_KEYS, action)
        ? CRAWL_STRICT_KEYS[action]
        : null;
      if (strict) {
        for (const key of Object.keys(args)) {
          if (key === "action") continue;
          if (!strict.has(key)) {
            throw new McpError(
              ErrorCode.InvalidParams,
              `Input validation error: Invalid arguments for tool ${toolName}: unknown argument "${key}" for action "${action}"`,
            );
          }
        }
      }
    }
    const full = _fullToolDefs.get(toolName);
    if (full) return _rawValidate({ ...tool, inputSchema: z.object(full.shape) }, args, toolName);
    return _rawValidate(tool, args, toolName);
  };
}
const _rawServerTool = server.tool.bind(server);
server.tool = (name, desc, shape, ann, cb) => {
  _fullToolDefs.set(name, { desc, shape });
  const p = MCP_PROFILES[MCP_PROFILE]?.[name];
  if (!p) return _rawServerTool(name, desc, shape, ann, cb);
  const filtered = {};
  for (const k of p.keys) {
    if (shape[k]) filtered[k] = k === "action" ? z.enum(p.actions).describe("hanh dong can thuc") : shape[k];
  }
  return _rawServerTool(name, p.desc, filtered, ann, cb);
};

server.tool(
  "chrome_tab",
  "QUAN LY TAB: mo / dong / chuyen tab, dieu huong, va xem trang thai.\n" +
    "action:\n" +
    "  browsers   - danh sach MOI trinh duyet dang chay extension (id, ten, UA) — dung action nay de chon dung trinh duyet\n" +
    "  list       - liet ke tat ca tab (tabId, tieu de, URL)\n" +
    "  open       - mo tab moi (them url)\n" +
    "  close      - dong tab (them tabId)\n" +
    "  activate   - dua tab len foreground (them tabId)\n" +
    "  lease      - giu tab cho client nay (them tabId, ttlMs, mark); client khac bi chan E_TAB_LEASED\n" +
    "  unlease    - nha lease cua client nay\n" +
    "  leases     - liet ke lease dang hoat dong\n" +
    "  claim      - chiem tab dang mo theo tabId / expectedUrl / expectedTitle (kem mark)\n" +
    "  mark       - gan nhan vong doi tab: deliverable | handoff | ephemeral\n" +
    "  cleanup    - dong cac tab ephemeral cua client nay, giu lai tab deliverable/handoff\n" +
    "  cleanup_duplicates - dong cac tab trung URL hoac about:blank/newtab o background, giu lai active/pinned/zalo/mail\n" +
    "  cleanup_resolve - giai quyet mot tab dang don (them tabId, expectedGen) sau khi cleanup bi ngat\n" +
    "  reconcile_effect - go fence sau timeout khi da doc hai snapshot moi va CDP da idle (tabId, observedGeneration, confirm:true; sau service-worker restart can resetAfterRestart:true)\n" +
    "  borrow_mint - cap grant cho client khac muon tab (them tabId, requesterClientId, ownerGen, ownerClientId, ttlMs); grant dung mot lan, het han 60s\n" +
    "  borrow      - nhan grant va muon tab (them tabId, grantId, windowId, index, move, ttlMs); gen khong lo ra cho nguoi muon\n" +
    "  borrow_return - tra tab ve vi tri goc (neu da di chuyen) hoac bao forfeit (them tabId, token)\n" +
    "  borrow_state  - xem trang thai muon tab (them tabId); token chi tra cho chinh nguoi muon\n" +
    "  navigate   - dieu huong tab toi URL (them url)\n" +
    "  back       - lui lich su\n" +
    "  forward    - tien lich su\n" +
    "  reload     - tai lai trang\n" +
    "  status     - trang thai extension + so tab + tab dang debugger\n" +
    "  release    - nha toan bo phien debugger (dọn sau khi xong)\n" +
    "  set_label  - dat ten rieng cho trinh duyet nay (vd 'coccoc') de de chon biet\n" +
    "  reload_extension - tai lai extension tren trinh duyet nay (sau khi sua code)\n" +
    "CO THE DIEU KHIEN NHIEU TRINH DUYET CUNG LUC — moi trinh duyet mot 'browser' rieng.",
  {
    action: z.enum(Object.keys(TAB_ACTIONS)).describe("hanh dong can thuc"),
    tabId,
    url: z.string().optional().describe("URL cho action=open/navigate"),
    label: z.string().optional().describe("ten moi cho action=set_label"),
    active: z.boolean().optional().describe("action=open: mo tab o foreground (mac dinh false khi preventFocusSteal=true)"),
    reuse: z.union([z.boolean(), z.enum(["origin", "active"])]).optional().describe("action=open: tai su dung tab dang co thay vi mo tab moi (mac dinh true)"),
    newTab: z.boolean().optional().describe("action=open: buoc tao tab moi (bo qua reuse)"),
    focusWindow: z.boolean().optional().describe("action=open/activate: cho phep focus cua so Chrome (mac dinh false)"),
    waitUntil: z.enum(["none", "domcontentloaded", "load"]).optional().describe(
      "open/navigate/back/forward/reload: cho den trang thai nao (mac dinh: open=domcontentloaded, navigate=load)",
    ),
    timeoutMs: z.number().optional().describe("open/navigate: timeout cho buoc cho load (mac dinh 15000)"),
    ignoreCache: z.boolean().optional().describe("reload: bo qua cache"),
    ttlMs: z.number().optional().describe("lease/claim: thoi gian giu tab (ms, mac dinh 60000, toi da 24h)"),
    expectedUrl: z.string().optional().describe("claim: URL mong doi (khop hoac prefix) khi chiem tab"),
    expectedTitle: z.string().optional().describe("claim: tieu de mong doi (substring, khong phan biet hoa thuong) khi chiem tab"),
    mark: z.enum(["deliverable", "handoff", "ephemeral"]).optional().describe(
      "lease/claim/mark: gan nhan vong doi tab (deliverable/handoff duoc giu lai khi cleanup, ephemeral bi dong)",
    ),
    urls: z.array(z.string()).optional().describe("tabs_batch/parallel_tabs: danh sach URL (1..10) mo va doc song song"),
    grantId: z.string().optional().describe("borrow: ma grant do borrow_mint tra ve, dung mot lan"),
    token: z.string().optional().describe("borrow_return: token cua luot muon hien tai"),
    requesterClientId: z.string().optional().describe("borrow_mint: client duoc phep muon tab"),
    ownerGen: z.string().optional().describe("borrow_mint: generation cua chu tab tai thoi diem cap grant"),
    ownerClientId: z.string().optional().describe("borrow_mint: client dang so huu tab, mac dinh lay tu lease"),
    original: z.record(z.string(), z.any()).optional().describe("borrow: vi tri tab goc {windowId,index} de khoi phuc sau"),
    windowId: z.number().optional().describe("borrow: ID cua so dich de chuyen tab tam thoi"),
    index: z.number().optional().describe("borrow: vi tri index trong cua so dich (mac dinh cuoi cua so)"),
    move: z.boolean().optional().describe("borrow: di chuyen tab ngay ca khi khong truyen windowId/index"),
    expectedGen: z.string().optional().describe("cleanup_resolve: generation mong doi cua tab dang don"),
    observedGeneration: z.number().int().optional().describe("reconcile_effect: generation snapshot ma ban da doc va danh gia"),
    resetAfterRestart: z.boolean().optional().describe("reconcile_effect: bat true chi sau khi xac minh thu cong trang thai sau khi service worker khoi dong lai"),
    confirm: z.boolean().optional().describe("xac nhan nguoi dung cho action nam trong requireConfirm"),
    tabs: z.array(z.record(z.string(), z.any())).optional().describe("tabs_batch/parallel_tabs: danh sach {url|tabId, action, mode, selector, fields}"),
    mode: z.string().optional().describe("tabs_batch/parallel_tabs: mode cho read_text (mac dinh article)"),
    closeAfter: z.boolean().optional().describe("tabs_batch/parallel_tabs: dong tab tam sau khi doc xong (mac dinh true)"),
    browser,
  },
  {
    title: "Chrome tabs",
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: true,
  },
  async ({ action, ...args }) => {
    if (action === "unlock_capabilities") {
      const u = unlockMcpCapabilities(args.domain || "all");
      const r = await call("capabilities", args);
      if (r.content?.[0]) r.content[0].text = `[Unlocked ${u.toolsUnlocked} tools / ${u.totalActions} actions]\n${r.content[0].text}`;
      return r;
    }
    if (action === "tabs_batch" || action === "parallel_tabs") {
      return dispatch(TAB_ACTIONS, action, { ...args, action });
    }
    // Danh sach trinh duyet -> xu ly o bridge, khong forward xuong extension
    if (action === "browsers") {
      try {
        const list = await bridge.listBrowsers(args.browser ?? null);
        return {
          content: [
            {
              type: "text",
              text: list.length
                ? list
                    .map(
                      (b) =>
                        `  [${b.id}] ${b.label}  ${b.brands?.join(" ") || b.userAgent?.slice(0, 60)}`,
                    )
                    .join("\n")
                : "(chua co trinh duyet nao ket noi extension)",
            },
          ],
        };
      } catch (e) {
        return { content: [{ type: "text", text: `[Lỗi] ${e.message}` }], isError: true };
      }
    }
    if (action === "status") {
      const connected = bridge.connected;
      if (!connected) {
        return {
          content: [
            {
              type: "text",
              text:
                "Extension CHƯA kết nối.\n" +
                "1. Mở Chrome\n" +
                "2. chrome://extensions\n" +
                "3. Developer mode → Load unpacked → D:\\Tools\\opencode-chrome-extension\n" +
                "4. Badge trên icon extension phải hiện 'ON'",
            },
          ],
          isError: true,
        };
      }
      const r = await call("status", args);
      const list = await bridge.listBrowsers().catch(() => []);
      if (list.length > 1) {
        return {
          content: [
            ...(r.content ?? []),
            {
              type: "text",
              text:
                `\n[${list.length} trinh duyet dang chay extension] ` +
                list.map((b) => `[${b.id}] ${b.label}`).join(", ") +
                " — dung tham so 'browser' de chon dinh.",
            },
          ],
        };
      }
      return r;
    }
    // Any action mapped to tabs_lease must carry its own name down; the extension
    // defaults to "list" when action is absent, so a missing forward turns every
    // new lease action into a silent list instead of an error.
    if (TAB_ACTIONS[action] === "tabs_lease") {
      return dispatch(TAB_ACTIONS, action, { ...args, action: action === "leases" ? "list" : action });
    }
    return dispatch(TAB_ACTIONS, action, args);
  },
);

// =========================================================== NHOM 2: PAGE
server.tool(
  "chrome_page",
  "QUAN SÁT TRANG: doc cay, tim phan tu, chup anh, cho dieu kien, doc console/cookie/network.\n" +
    "action:\n" +
    "  snapshot  - cay accessibility theo THU TU TAI LIEU, moi node co ref on dinh:\n" +
    "              - button \"Save\" [ref=e12345]\n" +
    "              dung ref cho chrome_act. snapshot(diff=true) chi in thay doi.\n" +
    "              trang lon: dung offset/maxNodes de phan trang, interactiveOnly de rut gon.\n" +
    "  find      - tim theo text/regex/role, tra ve ref + duong dan toi node (nhanh hon snapshot)\n" +
    "  read_text - text hien thi (co the theo selector, includeShadow=true)\n" +
    "  screenshot- chup man hinh tab (tra ve anh)\n" +
    "  pdf       - xuat PDF (Page.printToPDF)\n" +
    "  audit     - audit a11y: ten/role/focus/heading/iframe/contrast/aria-ref; moi finding co selector + evidence\n" +
    "  assert    - verify UI co retry: visible/hidden/enabled/disabled/text/value/count/attribute\n" +
    "              kind=network: urlPattern/status; kind=console: level/text; kind=url: urlPattern\n" +
    "  trace_status / trace_dump / trace_clear / trace_plan / trace_otel / trace_workflow\n" +
    "              - xem tool call + snapshot generation; trace_plan chi tra ke hoach, KHONG tu chay;\n" +
    "              trace_otel xuat JSON OTel GenAI offline (khong gui di dau);\n" +
    "              trace_workflow xuat scenario JSON cho bench/scenario-runner.mjs (khong tu chay, khong ghi file)\n" +
    "  trace_replay - dry-run mac dinh; confirm:true de chay, confirmDestructive:true neu co click/type;\n" +
    "              inputs:{seq:value} cho text/value bi redact\n" +
    "  perf_insights - readonly bounded performance evidence; unmeasured coverage stays unavailable\n" +
    "  perf_trace(perfAction=start|stop|status) / perf_trace_start / perf_trace_stop / perf_trace_status\n" +
    "              - Tracing CDP that: start ghi buffer theo tab, stop ghi JSON vao Downloads/opencode-traces/\n" +
    "  visual_capture / visual_compare / visual_list / visual_clear\n" +
    "              - baseline + so sanh vung anh (PNG thuan JS, threshold, diff PNG)\n" +
    "  emulate_viewport / emulate_network / emulate_cpu / emulate_user_agent /\n" +
    "  emulate_geolocation / emulate_timezone / emulate_media / emulate_reset\n" +
    "  console   - console message cua trang (level/limit/clear)\n" +
    "  wait_for  - cho expression/text/selector thanh true/visible (SPA/AJAX)\n" +
    "  evaluate  - chay JS trong trang, tra ve gia tri (frame=f1 de chay trong iframe)\n" +
    "  cookie_get / cookie_set / cookie_delete - doc/ghi/xoa cookie\n" +
    "  session_export / session_import - xuat/nhap cookie + localStorage co scope origin;\n" +
    "              import bat buoc confirm:true va validate truoc khi ghi\n" +
    "  network_list / network_body / network_har - xem request, doc response body, xuat HAR\n" +
    "  network_events / network_events_clear - frame WebSocket + event SSE (da redact, co cap)\n" +
    "  network_replay / network_replay_status / network_replay_stop - replay HAR qua Fetch mock.\n" +
    "              strict: request ngoai HAR bi chan, KHONG ra origin that\n" +
    "  network_block / network_unblock / network_mock_add / network_mock_list / network_mock_remove / network_mock_clear\n" +
    "  downloads_enable / downloads_start / downloads_auto_allow / downloads_list / downloads_wait / downloads_cancel / downloads_erase / downloads_clear\n" +
    "  webmcp_list - tool do CHINH trang expose qua WebMCP (document.modelContext);\n" +
    "              tra name/description/inputSchema/annotations; khong co API -> E_UNSUPPORTED\n" +
    "  webmcp_call - goi 1 page tool: name + toolArgs (validate theo inputSchema).\n" +
    "              Tool write/consequential BAT BUOC confirm:true; khong auto-call\n" +
    "  canvas_inspect - tim & do hinh hoc <canvas> ve (main/iframe/ShadowDOM), occlusion 5 diem,\n" +
    "              DPR, drawBounds; tuy chon probeInk:true thu mực pen vs mouse (+ Ctrl+Z undo)\n" +
    "  draw_plan_image / draw_plan_scene / draw_plan_read / draw_plan_drop / draw_plan_refine\n" +
    "              - bo lap ke hoach ve Node.js (cel_lineart|pencil_hatch|painterly_glaze|auto),\n" +
    "                tra drawPlanId + tom tat tung group; ve that qua chrome_act draw_plan_step; draw_plan_refine tu soi screenshot & bu khuyet\n" +
    "  fast_draw   - Hybrid Mode 2 (~100-300ms): gia lap paste/drop PNG, file_input, app_api (giu Layer & Ctrl+Z), hoac canvas_inject (opt-in)\n" +
    "  tiktok_follow - follow/unfollow TIKTOK bang tai khoan dang dang nhap cua ban.\n" +
    "              follow:['@user1','@user2'] + unfollow:['@user3'] (toi da 50/lan).\n" +
    "              Moi buoc verify aria-label cua nut that; nut la TOGGLE nen khong retry mu.\n" +
    "  observe(tabId,extractor=snapshot) | observe_read(obsId OR cursor) | observe_cite(obsId,spans) | observe_revoke(obsId optional; omitted = owner-wide forget)\n" +
    "  Observations are historical/untrusted, never live action refs; cache verification still captures the page.\n" +
    "  wait_for networkIdle=true - cho den khi het request dang bay",
  {
    obsId: z.string().optional().describe("Historical observation ID; never an action ref."),
    cursor: z.string().optional(),
    spans: z.array(z.object({start:z.number().int(),end:z.number().int()})).optional(),
    extractor: z.literal("snapshot").optional(),
    owner: z.never().optional(), ownerSession:z.never().optional(), ownerId:z.never().optional(), ownerHandle:z.never().optional(),
    // Caller-supplied authority handles are never part of the public contract.
    // Declaring them as `never` makes the SDK boundary reject the call instead
    // of Zod silently stripping the key and letting readiness answer for it.
    guardId: z.never().optional(), leaseGen: z.never().optional(), proof: z.never().optional(), runToken: z.never().optional(),
    action: z.enum(Object.keys(PAGE_ACTIONS)).describe("hanh dong can thuc"),
    tabId,
    browser,
    text: z.string().optional().describe(
      "find: ten/can chua; wait_for: chuoi can xuat hien",
    ),
    role: z.string().optional().describe("find: loc theo vai tro (button, textbox, link)"),
    exact: z.boolean().optional().describe("find: khop chinh xac"),
    regex: z.string().optional().describe("find: regex tren name/value (uu tien hon text)"),
    regexFlags: z.string().optional().describe("find: flags cho regex, mac dinh 'i'"),
    interactiveOnly: z.boolean().optional().describe("snapshot/find: chi phan tu tuong tac"),
    selector: z.string().optional().describe("read_text: CSS selector; wait_for: selector can xuat hien"),
    includeShadow: z.boolean().optional().describe("read_text: doc ca shadow DOM"),
    elementInfo: z.boolean().optional().describe(
      "read_text/assert: tra chi tiet phan tu (tag, id, classes, attributes, bbox, styles, a11y, text) theo ref/selector/x,y",
    ),
    x: z.number().optional().describe("read_text/assert elementInfo: toa do X tren viewport"),
    y: z.number().optional().describe("read_text/assert elementInfo: toa do Y tren viewport"),
    state: z.enum(["visible", "hidden"]).optional().describe("wait_for + selector: trang thai can cho"),
    expression: z.string().optional().describe("wait_for/evaluate: bieu thuc JS"),
    maxChars: z.number().optional(),
    // crawl / crawl_cancel (bounded crawl over allowed origins with retained
    // observations and owner-scoped cancellation; unavailable answers are
    // static E_OBS_UNAVAILABLE). No caller owner/proof/guard handle is accepted.
    seeds: z.array(z.string()).optional(),
    allowedOrigins: z.array(z.string()).optional(),
    pagesPerRun: z.number().int().min(1).max(50).optional(),
    depth: z.number().int().min(0).max(3).optional(),
    timeBudgetMs: z.number().int().min(1000).max(300000).optional(),
    bytesBudget: z.number().int().min(65536).max(16777216).optional(),
    ratePerSec: z.number().int().min(1).max(5).optional(),
    concurrency: z.number().int().min(1).max(3).optional(),
    crawlId: z.string().max(64).optional(),
    limit: z.number().optional(),
    timeoutMs: z.number().optional(),
    pollMs: z.number().optional(),
    fullPage: z.boolean().optional().describe("screenshot: chup ca trang"),
    bringToFront: z.boolean().optional().describe("screenshot/wait_for: buoc dua tab len foreground (mac dinh false)"),
    format: z.enum(["png", "jpeg"]).optional(),
    quality: z.number().optional().describe("screenshot jpeg: 1-100 (mac dinh 80)"),
    // snapshot
    maxNodes: z.number().optional().describe("snapshot: so node toi da (mac dinh 200); audit: so node toi da ghi vao inventory (mac dinh 400, toi da 2000)"),
    offset: z.number().optional().describe("snapshot: bat dau tu node thu N (phan trang)"),
    // Pre-existing duplicate of the crawl `depth` key above. The last
    // declaration wins in zod, so snapshot keeps its unbounded/number contract.
    // Collapsing it to the crawl bound (max 3) would reject legitimate snapshot
    // depths (extension default is 20), so the shape is left as-is here and the
    // crawl bound is enforced in the crawl controller instead.
    depth: z.number().optional().describe("snapshot: do sau toi da cua cay"),
    includeBoxes: z.boolean().optional().describe("snapshot: kem toa do [box=x,y,w,h] (cham hon)"),
    diff: z.boolean().optional().describe("snapshot: chi in thay doi so voi snapshot truoc cua client nay"),
    controlSummary: z.boolean().optional().describe("snapshot: advisory control/option summary (expanded/selected/observed option count/labels). Read-only, untrusted, no visibility claim."),
    force: z.boolean().optional().describe("snapshot: bo qua AX cache, doc lai accessibility tree (dung khi DOM doi boi JS)"),
    clear: z.boolean().optional().describe("console: xoa buffer truoc khi tra"),
    level: z.string().optional().describe("console: loc level, vd 'error,warning'"),
    name: z.string().optional().describe("cookie_*: ten cookie; visual_*: ten baseline; webmcp_call: ten page tool (exact)"),
    toolArgs: z.record(z.string(), z.any()).optional().describe(
      "webmcp_call: arguments cho page tool, validate theo inputSchema tu webmcp_list.",
    ),
    value: z.string().optional().describe("cookie_set: gia tri"),
    domain: z.string().optional(),
    path: z.string().optional(),
    url: z.string().optional().describe("cookie_*: pham vi cookie URL"),
    secure: z.boolean().optional().describe("cookie_set: Secure"),
    httpOnly: z.boolean().optional().describe("cookie_set: HttpOnly"),
    sameSite: z.enum(["Strict", "Lax", "None"]).optional().describe("cookie_set: SameSite"),
    expires: z.number().optional().describe("cookie_set: unix seconds"),
    origins: z.array(z.string()).optional().describe("session_export/session_import: origin http(s) trong scope"),
    includeLocalStorage: z.boolean().optional().describe("session_export: kem localStorage cua tab hien tai"),
    data: z.record(z.string(), z.any()).optional().describe("session_import: JSON lay tu session_export (version 1)"),
    patterns: z.array(z.string()).optional().describe("network_block: pattern URL can chan"),
    filter: z.string().optional().describe("network_list: loc URL chua chuoi nay"),
    status: z.number().optional().describe("network_list: loc status; network_mock_add: status tra ve"),
    requestId: z.string().optional().describe("network_body: requestId lay tu network_list"),
    id: z.string().optional().describe("network_mock_remove: id rule"),
    pattern: z.string().optional().describe("network_mock_add: glob URL, vd '*://*/api/*'"),
    headers: z.record(z.string(), z.string()).optional().describe("network_mock_add: response headers"),
    body: z.string().optional().describe("network_mock_add: response body"),
    downloadPath: z.string().optional().describe("downloads: khong dung (chrome.downloads khong cho dat path tuy y)"),
    filename: z.string().optional().describe("downloads_start: ten file (tuong doi trong thu muc Downloads)"),
    saveAs: z.boolean().optional().describe("downloads_start: hien hop thoai Save As"),
    enabled: z.boolean().optional().describe("downloads_auto_allow: bat/tat automaticDownloads"),
    padding: z.number().optional().describe("screenshot ref: padding quanh element"),
    annotate: z.boolean().optional().describe(
      "screenshot: Set-of-Mark (SoM) — ve khung + nhan so (#1, #2...) len cac phan tu tuong tac va tra ve annotations[]",
    ),
    frame: z.string().optional().describe(
      "frame alias f1/f2 tu snapshot/find (OOPIF). Dung cho evaluate/read_text/screenshot/wait_for/type/press_key.",
    ),
    frames: z.boolean().optional().describe("snapshot/find: doc ca iframe (mac dinh true)"),
    maxFrames: z.number().optional().describe("snapshot/find: so iframe toi da (mac dinh 5)"),
    networkIdle: z.boolean().optional().describe("wait_for: cho den khi khong con request nao dang bay"),
    idleMs: z.number().optional().describe("wait_for networkIdle: thoi gian idle lien tuc (mac dinh 500)"),
    challengeResolved: z.boolean().optional().describe(
      "wait_for: HITL handoff — dua tab len foreground, gan nhan handoff, cho den khi CAPTCHA/challenge duoc giai",
    ),
    mfaResolved: z.boolean().optional().describe(
      "wait_for: cho den khi 2FA/MFA/Push/Passkey hoan tat (state -> authenticated), khong cuop focus mac dinh",
    ),
    pushApproved: z.boolean().optional().describe(
      "wait_for: alias cua mfaResolved cho MFA push challenge (Google Prompt / Authenticator number match)",
    ),
    // emulate
    width: z.number().optional().describe("emulate_viewport: chieu rong (mac dinh 1280)"),
    height: z.number().optional().describe("emulate_viewport: chieu cao (mac dinh 800)"),
    deviceScaleFactor: z.number().optional(),
    mobile: z.boolean().optional(),
    offline: z.boolean().optional().describe("emulate_network: offline"),
    latency: z.number().optional().describe("emulate_network: latency ms"),
    downloadThroughput: z.number().optional().describe("emulate_network: bytes/s (-1 = khong gioi han)"),
    uploadThroughput: z.number().optional().describe("emulate_network: bytes/s"),
    connectionType: z.string().optional(),
    rate: z.number().optional().describe("emulate_cpu: he so throttle (mac dinh 4)"),
    timezoneId: z.string().optional().describe("emulate_timezone: vd Asia/Ho_Chi_Minh"),
    latitude: z.number().optional().describe("emulate_geolocation/device sensor gps: vi do (-90..90)"),
    longitude: z.number().optional().describe("emulate_geolocation/device sensor gps: kinh do (-180..180)"),
    accuracy: z.number().optional().describe("emulate_geolocation/device sensor gps: ban kinh sai so (m)"),
    userAgent: z.string().optional().describe("emulate_user_agent"),
    media: z.enum(["screen", "print"]).optional().describe("emulate_media"),
    languages: z.array(z.string()).optional().describe("emulate_stealth: danh sach ngon ngu navigator.languages"),
    hardwareConcurrency: z.number().optional().describe("emulate_stealth: so luong CPU (mac dinh 8)"),
    deviceMemory: z.number().optional().describe("emulate_stealth: RAM GB (mac dinh 8)"),
    webglVendor: z.string().optional().describe("emulate_stealth: WebGL UNMASKED_VENDOR_WEBGL"),
    webglRenderer: z.string().optional().describe("emulate_stealth: WebGL UNMASKED_RENDERER_WEBGL"),
    // pdf
    printBackground: z.boolean().optional(),
    landscape: z.boolean().optional(),
    paperWidth: z.number().optional().describe("pdf: inch (A4=8.27)"),
    paperHeight: z.number().optional().describe("pdf: inch (A4=11.69)"),
    preferCSSPageSize: z.boolean().optional(),
    // network/audit
    includeBodies: z.boolean().optional().describe("network_har: kem body (toi da 10 request)"),
    maxEntries: z.number().optional().describe("network_har: so entry toi da; network_replay: so entry replay toi da"),
    source: z.enum(["all", "ws", "sse", "fetch_stream"]).optional().describe(
      "network_events: all (mac dinh) | ws (WebSocket frame) | sse (EventSource) | fetch_stream (SSE/NDJSON qua fetch POST).",
    ),
    graphqlOperationName: z.string().optional().describe(
      "network_list / network_events: loc theo ten operation GraphQL (operationName hoac query/mutation/subscription name).",
    ),
    har: z.union([z.string(), z.record(z.string(), z.any())]).optional().describe(
      "network_replay: HAR 1.2 (object hoac JSON string). Response duoc fulfill, khong goi origin.",
    ),
    strict: z.boolean().optional().describe("network_replay: chan request ngoai HAR (mac dinh true)"),
    maxBodyBytes: z.number().optional().describe("network_replay: body toi da moi entry (mac dinh 512KB)"),
    mode: z
      .enum([
        "a11y",
        "assets",
        "bot_detection",
        "auth_state",
        "performance",
        "storage",
        "fingerprint",
        "diagnostics",
        "delta",
        "ui_ux",
        "ui",
        "responsive",
        "multiscreen",
        "os_matrix",
        "cross_platform",
        "auto_qa",
        "auto_tester",
        "auto_fix",
        "autofix",
        "prompt_injection",
        "article",
        "text",
        "markdown",
        "tables",
        "links",
        "forms",
        "structured",
        "extract",
        "structured_query",
        "auto",
        "cel_lineart",
        "pencil_hatch",
        "painterly_glaze",
        "hybrid",
      ])
      .optional()
      .describe(
        "audit/read_text/draw_plan_image: che do xu ly (cel_lineart|pencil_hatch|painterly_glaze|hybrid|auto cho ve tranh)",
      ),
    itemSelector: z.string().optional().describe("read_text mode=extract/structured_query: selector cho danh sach phan tu lap (alias cua selector, vd '.card')"),
    fields: z.record(z.string(), z.string()).optional().describe("read_text mode=extract/structured_query: map {tenField: 'selector' hoac 'selector@attr'} de trich xuat JSON"),
    urls: z.array(z.string()).optional().describe("tabs_batch/parallel_tabs: danh sach URL (1..10) mo va doc song song bang Promise.all"),
    tabs: z.array(z.record(z.string(), z.any())).optional().describe("tabs_batch/parallel_tabs: danh sach {url|tabId, action, mode, selector, fields}"),
    closeAfter: z.boolean().optional().describe("tabs_batch/parallel_tabs: dong tab tam sau khi doc xong (mac dinh true)"),
    budgetTokens: z.number().optional().describe("ContextCraft token budget cap cho ket qua tra ve (vd 800)"),
    query: z.string().optional().describe("find: natural-language query alias (Claude find tool compatibility)"),
    region: z.array(z.number()).optional().describe("screenshot / computer zoom: [x0, y0, x1, y1] region crop"),
    scale: z.number().optional().describe("screenshot: downscale factor (0.1..2.0)"),
    gifAction: z.string().optional().describe("emulate_gif_creator: start_recording | stop_recording | capture_frame | export | clear | status"),
    download: z.boolean().optional().describe("emulate_gif_creator export: download file via chrome.downloads"),
    options: z.record(z.string(), z.any()).optional().describe("emulate_gif_creator export: {showClickIndicators, showDragPaths, showActionLabels, showProgressBar, showWatermark, quality}"),
    domains: z.array(z.string()).optional().describe("emulate_update_plan: approved domain list"),
    approach: z.array(z.string()).optional().describe("emulate_update_plan: step-by-step plan"),
    permissionMode: z.string().optional().describe("emulate_update_plan: follow_a_plan | skip_all_permission_checks"),
    command: z.string().optional().describe("emulate_shortcuts_*: /command name (e.g. /qa, /autofix, /security-scan)"),
    prompt: z.string().optional().describe("emulate_shortcuts_save: workflow prompt instructions"),
    scheduleMinutes: z.number().optional().describe("emulate_shortcuts_save: recurring schedule in minutes"),
    createIfEmpty: z.boolean().optional().describe("emulate_tabs_context: create tab if empty"),
    device: z.string().optional().describe("emulate_device: preset id (iphone_13, ipad, desktop, win11_desktop, macos_sequoia, imac_sequoia, chromeos, linux_ubuntu, linux_mint, linux_fedora, linux_manjaro, linux_elementary, linux_zorin, vivo_v2417a, harmonyos, harmonyos_next, grapheneos, lineageos, ubuntu_touch, sailfish_os, kaios, lg_webos_tv, hisense_vidaa_tv)"),
    devices: z.array(z.any()).optional().describe("responsive_audit / os_matrix / auto_qa: danh sach preset id hoac object {id,width,height,deviceScaleFactor,mobile,os,inputMode}"),
    viewports: z.array(z.any()).optional().describe("responsive_audit: alias cua devices"),
    suite: z.enum(["default_3", "mobile_suite", "full_matrix", "linux_suite", "alt_mobile_suite", "tv_suite", "os_matrix", "all_platforms"]).optional().describe("responsive_audit / os_matrix / auto_qa: suite preset (default_3 | mobile_suite | full_matrix | linux_suite | alt_mobile_suite | tv_suite | os_matrix | all_platforms)"),
    autoFix: z.boolean().optional().describe("auto_qa / responsive_audit / os_matrix: tu dong tiem CSS patch qua CDP de va loi tran ngang/overlap va verify diem dat 100/100"),
    persistFix: z.boolean().optional().describe("auto_fix: giu lai CSS patch tren DOM sau khi verify (mac dinh true)"),
    css: z.string().optional().describe("emulate_css_patch / auto_fix: quy tac CSS bo sung"),
    targetFile: z.string().optional().describe("auto_fix / emulate_css_patch: duong dan file CSS trong gitDiff xuat ra (mac dinh src/styles/opencode-autofix.css)"),
    captureScreenshots: z.boolean().optional().describe("responsive_audit: chup anh man hinh tung viewport tra ve cho Vision LLM (mac dinh true)"),
    targetTabIds: z.array(z.number()).optional().describe("emulate_sync_mirror: danh sach tabId nhan dong bo scroll/click/input (Responsively-style)"),
    mirrorAction: z.enum(["scroll", "click", "input"]).optional().describe("emulate_sync_mirror: thao tac dong bo (scroll | click | input)"),
    scrollRatioY: z.number().optional().describe("emulate_sync_mirror: ty le cuon doc 0..1"),
    delta: z.boolean().optional().describe("audit mode=diagnostics: so sanh voi baseline truoc do cua tab"),
    maxItems: z.number().optional().describe("read_text (tables/links/forms): so luong muc toi da trich xuat"),
    budgets: z
      .object({
        maxTtfbMs: z.number().optional(),
        maxFcpMs: z.number().optional(),
        maxLcpMs: z.number().optional(),
        maxCls: z.number().optional(),
        maxDomNodes: z.number().optional(),
        maxJsHeapMb: z.number().optional(),
      })
      .optional()
      .describe("audit mode=performance: nguong ngan sach hieu nang de bao cao violations"),
    maxIssues: z.number().optional().describe("audit: so finding toi da tra ve (mac dinh 40)"),
    maxFindings: z.number().optional().describe("audit: so finding toi da tinh truoc khi cat (mac dinh 200)"),
    rules: z.array(z.string()).optional().describe("audit: chi chay cac rule id (vd label, name, contrast)"),
    assertState: z.enum(["visible", "hidden", "enabled", "disabled", "text", "value", "count", "attribute"]).optional().describe(
      "assert: trang thai can verify (mac dinh visible).",
    ),
    kind: z.enum(["ui", "network", "console", "url", "element_info"]).optional().describe(
      "assert: ui (mac dinh) | network (urlPattern/status) | console (level/text) | url (urlPattern) | element_info (inspect element).",
    ),
    urlPattern: z.string().optional().describe("assert network/url: glob URL, vd **/api/checkout"),
    urlRegex: z.string().optional().describe("assert network/url: regex tren URL"),
    method: z.string().optional().describe("assert network: HTTP method"),
    sinceMs: z.number().optional().describe("assert network/console: chi lay entry co ts >= sinceMs"),
    expectedCount: z.number().optional().describe("assert count: so luong mong doi"),
    attribute: z.string().optional().describe("assert attribute: ten attribute"),
    attrValue: z.string().optional().describe("assert attribute: gia tri mong doi; bo qua = chi can attribute ton tai"),
    color: z.enum(["green", "red", "blue"]).optional().describe("highlight: mau vien"),
    perfAction: z.enum(["start", "stop", "status"]).optional().describe("perf_trace: start | stop | status (default status)"),
    // trace
    traceLimit: z.number().optional().describe("trace_dump/trace_plan: so entry toi da (mac dinh 100)"),
    sinceSeq: z.number().optional().describe("trace_dump: chi lay entry co seq lon hon"),
    dryRun: z.boolean().optional().describe("trace_replay: mac dinh true; false + confirm de chay"),
    confirm: z.boolean().optional().describe(
      "trace_replay: xac nhan chay ke hoach; webmcp_call: bat buoc voi tool write/consequential",
    ),
    confirmDestructive: z.boolean().optional().describe("trace_replay: xac nhan click/type/set_value"),
    maxSteps: z.number().optional().describe("trace_replay: so buoc toi da (1..50)"),
    stepTimeoutMs: z.number().optional().describe("trace_replay: timeout moi buoc (mac dinh 30000)"),
    stopOnError: z.boolean().optional().describe("trace_replay: dung khi loi (mac dinh true)"),
    inputs: z.record(z.string(), z.any()).optional().describe("trace_replay: inputs keyed by trace seq cho text/value bi redact"),
    all: z.boolean().optional().describe("visual_clear: xoa tat ca baseline cua tab"),
    // visual
    threshold: z.number().optional().describe("visual_compare: nguong sai khac moi pixel 0..1 (mac dinh 0.1)"),
    stabilize: z.boolean().optional().describe("visual_*: chup lap den khi anh on dinh (mac dinh true)"),
    settleAttempts: z.number().optional().describe("visual_*: so lan chup toi da (1..5)"),
    settleDelayMs: z.number().optional().describe("visual_*: delay giua cac lan chup (ms)"),
    includeDiff: z.boolean().optional().describe("visual_compare: tra them diff PNG base64"),
    maskSelectors: z.array(z.string()).optional().describe(
      "visual_capture/compare: an cac selector (visibility:hidden) o CA baseline va compare de bo qua vung dong.",
    ),
    maskRects: z
      .array(
        z.object({
          x: z.number(),
          y: z.number(),
          width: z.number(),
          height: z.number(),
        }),
      )
      .optional()
      .describe("visual_capture/compare: danh sach hinh chu nhat {x,y,width,height} bo qua khi so sanh pixel"),
    maxDiffPixels: z.number().optional().describe("visual_compare: nguong pixel tuyet doi"),
    clip: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number(), scale: z.number().optional() }).partial().optional().describe("screenshot/visual: vung clip"),
    allFrames: z.boolean().optional().describe("canvas_inspect: quet ca main va child frame/OOPIF (mac dinh true)"),
    minSize: z.number().optional().describe("canvas_inspect: kich thuoc canvas toi thieu px (mac dinh 32)"),
    probeInk: z.boolean().optional().describe("canvas_inspect: thu net micro-probe de do xem web nhan pen hay mouse (mac dinh false, read-only)"),
    undoProbe: z.boolean().optional().describe("canvas_inspect probeInk=true: tu dong Ctrl+Z xoa cham thu muc (mac dinh true)"),
    probePoint: z.object({ x: z.number(), y: z.number() }).optional().describe("canvas_inspect probeInk=true: toa do diem thu muc tuy chon"),
    imagePath: z.string().optional().describe("draw_plan_image: duong dan file anh PNG/JPEG can phan tach thanh ke hoach ve"),
    imageBase64: z.string().optional().describe("draw_plan_image: du lieu base64 anh PNG/JPEG"),
    maxDim: z.number().optional().describe("draw_plan_image/fast_draw: do phan giai phan tich toi da px (mac dinh original / 1280)"),
    colorMaxDim: z.number().optional().describe("draw_plan_image: do phan giai mang mau cel_lineart (mac dinh 720)"),
    maxColors: z.number().optional().describe("draw_plan_image/refine: so cum mau toi da (mac dinh 12 / 6)"),
    tightCrop: z.boolean().optional().describe("draw_plan_image: tu cat vien trang thua giu chu the ro net (mac dinh true)"),
    patchExisting: z.boolean().optional().describe("draw_plan_image: bo qua pha ve nen goc de draw_plan_refine sua truc tiep len tranh dang mo"),
    maxPatchStrokes: z.number().optional().describe("draw_plan_refine: gioi han so net va mau moi vong"),
    maxEdgeStrokes: z.number().optional().describe("draw_plan_refine: gioi han so net vien bu moi vong"),
    chunkSize: z.number().optional().describe("draw_plan_*: so net toi da moi batch step (mac dinh 120)"),
    strategy: z.enum(["paste", "drop", "file_input", "app_api", "canvas_inject"]).optional().describe("fast_draw: chien luoc Hybrid (paste|drop|file_input|app_api|canvas_inject)"),
    hybrid: z.boolean().optional().describe("draw_plan_image/fast_draw: che do Hybrid (dan nen base_color sach lo + ve net Bezier lineart that bang CDP)"),
    baseOnly: z.boolean().optional().describe("fast_draw: chi dan rieng layer base_color da inpaint de cho net lineart CDP"),
    allowJsInjection: z.boolean().optional().describe("fast_draw strategy=canvas_inject: bat buoc true moi cho phep bom pixel JS truc tiep"),
    layerSplit: z.boolean().optional().describe("fast_draw: tach 2 layer base_color + lineart PNG khi paste/drop"),
    pasteFallbackCtrlV: z.boolean().optional().describe("fast_draw strategy=paste: thu clipboard.write + Ctrl+V neu paste event khong chan"),
    importAsLayer: z.boolean().optional().describe("fast_draw Kleki: tu dong bam 'As layer' / 'Lam lop moi' + OK"),
    layers: z.array(z.any()).optional().describe("draw_plan_scene: danh sach layer Procedural Artist Scene DSL"),
    aspectRatio: z.number().optional().describe("draw_plan_scene: ty le khung ve (width/height)"),
    drawPlanId: z.string().optional().describe("draw_plan_read/drop/refine: ID ke hoach ve d1.*"),
    fit: z.enum(["contain", "cover", "stretch"]).optional().describe("draw_plan_refine: cach giu ty le khung ve (mac dinh contain)"),
    screenshotBase64: z.string().optional().describe("draw_plan_refine: anh chup canvas tuy chon (bo qua = tu chup screenshot vung canvas)"),
    deltaThreshold: z.number().optional().describe("draw_plan_refine: nguong sai khac Lab ΔE de bo sung net (mac dinh 17)"),
    groupId: z.string().optional().describe("draw_plan_read: loc theo nhom"),
    ref,
  },
  {
    title: "Chrome page",
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: true,
  },
  async ({ action, ...args }) => {
    if (action === "unlock_capabilities") {
      const u = unlockMcpCapabilities(args.domain || "all");
      const r = await call("capabilities", args);
      if (r.content?.[0]) r.content[0].text = `[Unlocked ${u.toolsUnlocked} tools / ${u.totalActions} actions]\n${r.content[0].text}`;
      return r;
    }
    if (["observe","observe_read","observe_cite","observe_revoke","crawl","crawl_cancel"].includes(action)) {
      const result = await observations.handle(action, args);
      return {content:[{type:"text",text:JSON.stringify(result)}],isError:!result.ok};
    }
    if (["draw_plan_image", "draw_plan_scene", "draw_plan_read", "draw_plan_drop", "draw_plan_refine", "fast_draw"].includes(action)) {
      return drawController.handlePageAction(action, args);
    }
    if (action === "perf_insights") {
      const callTool = (name, toolArgs, timeoutMs, route) =>
        route?.exactBrowserId
          ? bridge.callToolExact(name, toolArgs, route.exactBrowserId, timeoutMs)
          : bridge.callToolOnce(name, toolArgs, timeoutMs);
      return runPerfInsights(args, { callTool });
    }
    // Chuan hoa tham so theo tung action
    const a = { ...args };
    if (action === "structured_query") {
      a.mode = "structured_query";
    }
    if (action === "tabs_batch" || action === "parallel_tabs") {
      a.action = action;
    }
    if (action.startsWith("cookie_")) a.action = action.slice("cookie_".length);
    if (action.startsWith("downloads_")) a.action = action.slice("downloads_".length);
    if (action.startsWith("emulate_")) a.action = action.slice("emulate_".length);
    if (action.startsWith("trace_")) a.action = action.slice("trace_".length);
    if (action.startsWith("perf_trace_")) a.action = action.slice("perf_trace_".length);
    if (action === "perf_trace") a.action = args.perfAction ?? "status";
    if (action.startsWith("visual_")) a.action = action.slice("visual_".length);
    if (action.startsWith("network_mock_")) a.action = `mock_${action.slice("network_mock_".length)}`;
    else if (action.startsWith("network_")) a.action = action.slice("network_".length);
    if (action === "responsive_audit") a.mode = "responsive";
    if (action === "os_matrix") {
      a.mode = "os_matrix";
      if (!a.suite) a.suite = "os_matrix";
    }
    if (action === "auto_qa") {
      a.mode = "auto_qa";
      if (!a.suite) a.suite = "os_matrix";
    }
    if (action === "auto_fix") {
      a.mode = "auto_fix";
    }
    if (action === "prompt_injection") {
      a.mode = "prompt_injection";
    }
    // webmcp_call nhan `arguments` (ten chuan JSON-RPC) o extension, nhung MCP
    // dung `toolArgs` de khong lan voi tham so cua chinh tool.
    if (action === "webmcp_call") a.arguments = args.toolArgs ?? {};
    // Public advisory control summary (§11.3): map the public name onto the
    // extension's existing INTERNAL flag and never forward the public name.
    // Absent/false => no key is set, so the default output stays byte-identical.
    if (action === "snapshot" && args.controlSummary === true) a.observation = true;
    delete a.controlSummary;
    const opts = { image: action === "screenshot" || action === "emulate_computer" || action === "emulate_gif_creator" || action === "responsive_audit" || action === "os_matrix" || action === "auto_qa" || action === "auto_fix" || a.mode === "responsive" || a.mode === "os_matrix" || a.mode === "auto_qa" || a.mode === "auto_fix" };
    if (action === "snapshot" && args.controlSummary === true) opts.controlHeader = true;
    return dispatch(PAGE_ACTIONS, action, a, opts);
  },
);

// ============================================================ NHOM 3: ACT
server.tool(
  "chrome_act",
  "TUONG TAC VOI TRANG: click, go chu, bam phim, cuon, checkbox, dropdown, upload, dialog.\n" +
    "action:\n" +
    "  click        - theo ref (uu tien) / element_index / selector / x,y\n" +
    "  hover        - re chuot len phan tu\n" +
    "  highlight    - lam noi phan tu (Overlay) de nguoi dung thay agent dang thao tac\n" +
    "  type         - go van ban; clear=true de xoa truoc, slowly=true cho autocomplete,\n" +
    "                 submit=true de nhan Enter\n" +
    "  retry        - click/type + selector + confirmRetry=true: retry toi da 2 lan khi\n" +
    "                 E_STALE_REF/E_TIMEOUT xay ra TRUOC khi dispatch; khong retry sau khi da co tac dung\n" +
    "  actionable   - waitActionable=true: doi visible + enabled + box on dinh truoc click/type\n" +
    "  settle       - settle=true: sau click/type cho DOM on dinh + het request trong quiet window\n" +
    "  self-heal    - ref cu + confirmRetry + healRole/healName/selfHeal: snapshot lai, chi click khi match duy nhat\n" +
    "  set_value    - gan gia tri cho o nhap (native setter, tuong thich React)\n" +
    "  fill_form    - dien nhieu o: fields=[{ref|selector|element_index,value},...]\n" +
    "  select_option - chon option trong <select> theo value hoac label\n" +
    "  checkbox    - bat/tat checkbox hoac radio\n" +
    "  press_key    - bam phim/tap phim (Return, Tab, Control+a, Alt+F4)\n" +
    "  scroll       - cuon trang (delta_y am = len, duong = xuong)\n" +
    "  page_scroll  - cuon theo trang: direction up|down, count (human=true)\n" +
    "  scroll_into_view - dua ref/selector vao vung nhin, align start|center|end|nearest\n" +
    "  mouse_move   - di chuot toi ref/selector/x,y hoac dx,dy (human=true)\n" +
    "  drag         - keo tha that: from:{ref|selector|x,y} -> to:{ref|selector|x,y}\n" +
    "  select_text  - boi den text theo anchor/focus hoac startRef/endRef\n" +
    "  mouse_out    - dua chuot ra khoi phan tu (leaveTo, blur)\n" +
    "  key_down/key_up - giu/nha phim (modifiers, holdMs)\n" +
    "  hotkey       - keys:[\"Control\",\"A\"] hoac \"Ctrl+A\"\n" +
    "  copy/cut/paste/undo/redo/select_all - phim tat that; paste co the kem text\n" +
    "  autocomplete - chon goi y: strategy arrowdown|arrowup|tab|enter|escape\n" +
    "  focus/blur/validate - focus that, blur, checkValidity (valid=true de assert)\n" +
    "  toggle/radio/date/slider - dieu khien control theo value/label\n" +
    "  submit/reset - requestSubmit()/reset() tren form chua phan tu\n" +
    "  touch        - gesture cam ung: tap|double_tap|long_press|swipe|pinch|rotate|drag|fling\n" +
    "  drag_and_drop - keo-tha HTML5 tu 'from' toi 'to' (dispatch DragEvent + DataTransfer)\n" +
    "  media        - phat media: mediaAction play|pause|seek|volume|fullscreen\n" +
    "  resize_window/activate_window - doi kich thuoc / dua cua so len truoc\n" +
    "  clear        - xoa trang noi dung control (destructive: can requiresConfirm)\n" +
    "  stop_loading - dung tai trang (Page.stopLoading)\n" +
    "  ime          - go bang IME: text + language (metadata); commit qua composition + insertText\n" +
    "  place_caret  - dat caret trong input/contenteditable tai offset\n" +
    "  marquee      - rubber-band select tu from toi to ({x,y} hoac ref/selector)\n" +
    "  select_range - chon [start,end) trong mot field\n" +
    "  tab_order    - Tab count lan va do focus sequence; container de kiem tra trap\n" +
    "  drag_handle  - keo handle resize va do delta box that (E_ASSERTION_FAILED neu khong doi)\n" +
    "  exit_intent  - dua pointer ra ngoai viewport va doi mouseleave that (khong synthesize)\n" +
    "  autofill_pick- chon option dang hien trong listbox autofill (option=label)\n" +
    "  snap_window  - snap cua so Chrome: state=left|right|normal\n" +
    "  alt_tab      - E_UNSUPPORTED (OS window switcher khong mo qua CDP)\n" +
    "  orientation/tilt - sensor override co doc lai reading; khong ho tro thi E_UNSUPPORTED\n" +
    "  shake        - chuoi accelerometer/gyroscope co verify\n" +
    "  permission   - camera/microphone content setting: permissionAction=status|allow|block|reset\n" +
    "  voice/biometric - E_UNSUPPORTED (can OS/native), khong tao audio/face gia\n" +
    "  device       - nhom device surface: capabilities|window|gesture|pen|sensor|mouse|battery|system;\n" +
    "                 sub-action chon theo field: systemAction > windowAction > penAction >\n" +
    "                 mouseAction > sensorType > gesture > level/charging > capabilities (mac dinh).\n" +
    "                 sensor/mouse la page-observed co read-back that; battery/UA la emulated.\n" +
    "                 OS-level (system), proximity/barometer, palm_rejection, pen eraser|pencil_hover,\n" +
    "                 mouse middle_autoscroll|rubber_band|back_button|forward_button luon E_UNSUPPORTED\n" +
    "  stroke_path  - ve 1 hoac nhieu net cong huu co (points/bezier/strokes[]) qua CDP pen/mouse that 100%;\n" +
    "                 ho tro pace (ai_turbo|balanced|livestream), style (lineart|sketch|hatching|calligraphy|fill_sweep|glazing|raw),\n" +
    "                 taperIn/taperOut, corner braking, micro-tremor va aerial hoverTransit.\n" +
    "  upload_file  - gan file vao <input type=file>: files=[\"C:/...\"]\n" + +
    "  handle_dialog - tra loi alert/confirm/prompt dang mo (accept, promptText)\n" +
    "SAU MOI HANH DONG LAM TRANG DOI, hay goi snapshot lai. Neu gap E_DIALOG_OPEN thi goi handle_dialog truoc.",
  {
    action: z.enum(Object.keys(ACT_ACTIONS)).describe("hanh dong can thuc"),
    tabId,
    browser,
    ref,
    element_index,
    selector: z.string().optional().describe("CSS selector (dung khi AX khong co ten/ref), vd '#submit'"),
    frame: z.string().optional().describe("frame alias f1/f2 tu snapshot (OOPIF)"),
    x: z.number().optional(),
    y: z.number().optional(),
    text: z.string().optional().describe("type: noi dung go; press_key: ten phim"),
    value: z
      .union([z.string(), z.number(), z.boolean()])
      .optional()
      .describe(
        "set_value/select_option: gia tri; media: seek (giay), volume (0..1), fullscreen (true/false)",
      ),
    label: z.string().optional().describe("select_option: text hien thi cua option"),
    checked: z.boolean().optional().describe("checkbox: true = bat"),
    clear: z.boolean().optional().describe("type: xoa noi dung truoc khi go"),
    paste: z.boolean().optional().describe("type: dan van ban (Input.insertText / paste event) thay vi go tung phim"),
    slowly: z.boolean().optional().describe("type: go tung ky tu (cho autocomplete/CodeMirror)"),
    submit: z.boolean().optional().describe("type: nhan Enter sau khi go"),
    selectText: z
      .object({
        text: z.string(),
        prefix: z.string().optional(),
        suffix: z.string().optional(),
        selectionType: z.enum(["select", "before", "after"]).optional(),
      })
      .optional()
      .describe(
        "type/set_value: chon hoac dat caret quanh doan text trong input/textarea/contentEditable truoc khi sua",
      ),
    activate: z.boolean().optional().describe(
      "type slowly/press_key: tu dua tab len foreground neu dang an (mac dinh true). Key event bi bo qua o tab an.",
    ),
    delayMs: z.number().optional().describe("type slowly: delay giua cac ky tu (mac dinh 25)"),
    files: z.array(z.string()).optional().describe("upload_file: duong dan tuyet doi tren may"),
    accept: z.boolean().optional().describe("handle_dialog: true = chap nhan (mac dinh)"),
    promptText: z.string().optional().describe("handle_dialog: text cho prompt()"),
    fields: z
      .array(
        z.object({
          ref: z.string().optional(),
          element_index: z.number().optional(),
          selector: z.string().optional(),
          frame: z.string().optional(),
          value: z.string(),
        }),
      )
      .optional()
      .describe("fill_form: danh sach field"),
    key: z.string().optional().describe("press_key: ten phim hoac chord"),
    button: z.enum(["left", "right", "middle"]).optional(),
    color: z.enum(["green", "red", "blue"]).optional().describe("highlight: mau vien"),
    confirmRetry: z.boolean().optional().describe(
      "click + selector: cho phep retry toi da 2 lan khi E_STALE_REF/E_TIMEOUT xay ra TRUOC khi dispatch. Khong retry neu click co the da xay ra.",
    ),
    healRole: z.string().optional().describe("self-heal: role cua target cu (vd button, textbox)"),
    healName: z.string().optional().describe("self-heal: accessible name chinh xac cua target cu"),
    heal: z.boolean().optional().describe("click/type/set_value: tu dong self-heal selector khi E_REF_NOT_FOUND"),
    selfHeal: z.boolean().optional().describe(
      "self-heal: dung hint role/name da luu cho ref cu (TTL 10 phut, cung URL); bat buoc unique match.",
    ),
    waitActionable: z.boolean().optional().describe(
      "click/type: doi element visible + enabled + box on dinh truoc khi thao tac (mac dinh false).",
    ),
    actionability5: z.boolean().optional().describe(
      "click: kiem tra 5 diem elementsFromPoint (occlusion) truoc khi dispatch; mac dinh true, false de tat.",
    ),
    profile: z.enum(["legacy", "realistic"]).optional().describe(
      "type human=true: legacy hoac realistic (typing v2 voi rollover/typo); mac dinh realistic.",
    ),
    typoRate: z.number().optional().describe("type human=true: ty le go sai (0..0.2, mac dinh 0)."),
    rollover: z.boolean().optional().describe("type human=true: cho phep rollover giua cac phim (mac dinh true)."),
    windMouse: z.boolean().optional().describe("click/hover human=true: dung WindMouse path (mac dinh true)."),
    actionableTimeoutMs: z.number().optional().describe("waitActionable: timeout ms (mac dinh 2000)"),
    actionableStableMs: z.number().optional().describe("waitActionable: khoang do on dinh ms (mac dinh 100)"),
    actionabilityPolicy: z.enum(["fast", "default", "strict"]).optional().describe(
      "waitActionable: preset fast 500/60, default 2000/100, strict 5000/200 (override bang actionableTimeoutMs/StableMs).",
    ),
    settle: z.boolean().optional().describe(
      "click/type: sau action cho DOM signature on dinh + khong con request trong quietMs (opt-in).",
    ),
    settleTimeoutMs: z.number().optional().describe("settle: timeout ms (mac dinh 3000)"),
    settleQuietMs: z.number().optional().describe("settle: quiet window ms (mac dinh 250)"),
    settlePollMs: z.number().optional().describe("settle: poll ms (mac dinh 80)"),
    holdMs: z.number().optional().describe("click: giu chuot (ms, 0..10000) giua mousePressed va mouseReleased"),
    duration: z.number().optional().describe("click: alias cua holdMs (ms)"),
    human: z.boolean().optional().describe(
      "click/hover/scroll/type: mo phong chuyen dong chuot Fitts/Bezier/min-jerk va nhip go phim nguoi that",
    ),
    wpm: z.number().optional().describe("type human=true: toc do go tu/phut (mac dinh 68)"),
    gesture: z.enum([
      "tap",
      "double_tap",
      "long_press",
      "swipe",
      "pinch",
      "rotate",
      "drag",
      "fling",
      "two_finger_tap",
      "three_finger_swipe",
      "pinch4",
      "pinch5",
      "edge_swipe_left",
      "edge_swipe_right",
      "home_swipe",
      "notification_shade",
      "app_switcher",
    ])
      .optional()
      .describe(
        "touch: tap|double_tap|long_press|swipe|pinch|rotate|drag|fling|two_finger_tap|three_finger_swipe|pinch4|pinch5; " +
          "device: them edge_swipe_left|edge_swipe_right|home_swipe|notification_shade|app_switcher (page touch, khong phai OS); " +
          "palm_rejection la E_UNSUPPORTED (browser filter khong quan sat duoc)",
      ),
    toX: z.number().optional().describe("gesture=swipe: toa do X ket thuc"),
    toY: z.number().optional().describe("gesture=swipe: toa do Y ket thuc"),
    scale: z.number().optional().describe("gesture=pinch: he so zoom (>1 phong to, <1 thu nho)"),
    angle: z.number().optional().describe("gesture=rotate: goc xoay (deg)"),
    pressure: z.number().optional().describe("gesture: luc nhan cam ung (0.05..1.0, mac dinh 0.62)"),
    radiusX: z.number().optional().describe("gesture: ban kinh tiep xuc X (px, mac dinh 11.5)"),
    radiusY: z.number().optional().describe("gesture: ban kinh tiep xuc Y (px, mac dinh 14.0)"),
    twist: z.number().optional().describe("gesture: goc xoay ngon tay/stylus (0..359 deg)"),
    tiltX: z.number().optional().describe("gesture: goc nghieng X (-90..90 deg)"),
    tiltY: z.number().optional().describe("gesture: goc nghieng Y (-90..90 deg)"),
    solveChallenge: z.boolean().optional().describe(
      "click: tu dong tim va giai challenge widget (9 archetypes: checkbox/slider/press_and_hold/visual_grid/overlay/rotate/text_captcha/coordinates/token_inject) voi human=true",
    ),
    challengeType: z
      .enum(["auto", "checkbox", "slider", "press_and_hold", "visual_grid", "overlay", "rotate", "text_captcha", "coordinates", "token_inject", "api_2captcha", "challenge_shot", "challenge_answer", "inspect_params", "xcaptcha", "recaptcha_v3"])
      .optional()
      .describe("click solveChallenge: loai challenge (mac dinh auto, hoac inspect_params)"),
    challengeTiles: z
      .array(z.number())
      .optional()
      .describe("click solveChallenge visual_grid: danh sach chi so tile can click (vd [0, 4, 8])"),
    challengePoints: z
      .array(z.object({ x: z.number(), y: z.number(), relative: z.boolean().optional() }))
      .optional()
      .describe("click solveChallenge coordinates: danh sach toa do {x, y, relative?} can click theo thu tu"),
    challengeToken: z.string().optional().describe("click solveChallenge token_inject: token da giai de inject truc tiep"),
    sliderDistance: z.number().optional().describe("click solveChallenge slider: khoang cach keo ngang (px)"),
    rotateAngle: z.number().optional().describe("click solveChallenge rotate: goc xoay muc tieu (deg)"),
    rotateSteps: z.number().optional().describe("click solveChallenge rotate: so buoc click nut xoay"),
    challengeAnswer: z.string().optional().describe("click solveChallenge text_captcha: dap an text/toan can dien"),
    recaptchaSitekey: z.string().optional().describe("click solveChallenge recaptcha_v3: sitekey neu trang co nhieu widget"),
    recaptchaAction: z.string().optional().describe("click solveChallenge recaptcha_v3: action (mac dinh login)"),
    challengeId: z.string().optional().describe("click solveChallenge challenge_answer: id tu challenge_shot (chong tra loi luoi cu)"),
    challengeShotPadding: z.number().optional().describe("click solveChallenge challenge_shot: padding px quanh vung challenge (mac dinh 0)"),
    challengeSelector: z.string().optional().describe("click solveChallenge challenge_shot: CSS selector cua vung challenge bat ky (GeeTest/KeyCAPTCHA/MTCaptcha/Turnstile)"),
    challengeRect: z.array(z.number()).optional().describe("click solveChallenge challenge_shot: [x1,y1,x2,y2] viewport cua vung challenge (override)"),
    challengeSliderOffset: z.boolean().optional().describe("click solveChallenge challenge_shot: phan tich canvas GeeTest bang pixel de tra gap/piece/offsetLeft/offsetCenter"),
    challengeShotBase64: z.boolean().optional().describe("click solveChallenge challenge_shot: tra base64 trong result (mac dinh false; PNG duoc luu vao Downloads/opencode-captcha va tra path de tiet kiem token)"),
    captchaProvider: z.enum(["2captcha"]).optional().describe(
      "click solveChallenge: giai qua API 2captcha (1 call, khong ton token agent). Key doc tu chrome.storage.local 'oc:captcha_config:v1'; dat 1 lan trong service worker console: chrome.storage.local.set({'oc:captcha_config:v1':{provider:'2captcha',apiKey:'KEY'}})",
    ),
    captchaApiKey: z.string().optional().describe("click solveChallenge 2captcha: API key dung 1 lan (khong khuyen khich vi lo transcript; uu tien storage config). Ket qua luon mask."),
    captchaMethod: z.string().optional().describe("click solveChallenge 2captcha: userrecaptcha|turnstile|hcaptcha|funcaptcha (mac dinh tu dong theo provider cua widget)"),
    captchaCallback: z.string().optional().describe("click solveChallenge 2captcha: ten/path ham callback (vd verifyDemoRecaptcha); mac dinh tu dong discover (data-callback / ___grecaptcha_cfg)"),
    captchaTimeoutMs: z.number().optional().describe("click solveChallenge 2captcha: timeout poll res.php (mac dinh 120000)"),
    captchaPollMs: z.number().optional().describe("click solveChallenge 2captcha: chu ky poll res.php (mac dinh 5000)"),
    captchaInvisible: z.boolean().optional().describe("click solveChallenge 2captcha: reCAPTCHA v2 invisible=1"),
    captchaAction: z.string().optional().describe("click solveChallenge 2captcha: action (reCAPTCHA v3 / turnstile)"),
    captchaVersion: z.string().optional().describe("click solveChallenge 2captcha: version=v3 cho reCAPTCHA v3"),
    captchaMinScore: z.number().optional().describe("click solveChallenge 2captcha: min_score cho reCAPTCHA v3"),
    captchaData: z.string().optional().describe("click solveChallenge 2captcha: data (turnstile) hoac data-s (recaptcha enterprise)"),
    dismissOverlays: z
      .boolean()
      .optional()
      .describe("click: tu dong dong cac cookie banner / GDPR / modal overlay che trang"),
    autoScreenshot: z
      .boolean()
      .optional()
      .describe("click/type: chup anh JPEG nhanh sau khi thao tac thanh cong va dinh kem vao data.screenshot"),
    screenshotOnError: z
      .boolean()
      .optional()
      .describe("click/type: chup anh JPEG nhanh khi thao tac loi va dinh kem vao error.details.screenshot"),
    includeDiff: z
      .boolean()
      .optional()
      .describe("click/type: kem snapshot(diff=true, interactiveOnly=true) ngay trong ket qua de giam 1 round-trip"),
    dragTo: z
      .object({
        x: z.number().optional(),
        y: z.number().optional(),
        ref: z.string().optional(),
        selector: z.string().optional(),
        element_index: z.number().optional(),
        steps: z.number().optional(),
      })
      .optional()
      .describe("click: keo-tha tu phan tu nguon toi dich (ref/selector/x,y)"),
    click_count: z.number().optional(),
    delta_x: z.number().optional(),
    delta_y: z.number().optional(),
    deltaX: z.number().optional().describe("scroll: delta X camelCase (tuong duong delta_x)"),
    deltaY: z.number().optional().describe("scroll: delta Y camelCase (tuong duong delta_y)"),
    dx: z.number().optional().describe("mouse_move: di tuong doi theo X; device mouse wheel_tilt: deltaX (px, mac dinh 80)"),
    dy: z.number().optional().describe("mouse_move: di tuong doi theo Y; device mouse wheel_tilt: deltaY (px)"),
    width: z.number().optional().describe("resize_window: chieu rong cua so (px)"),
    height: z.number().optional().describe("resize_window: chieu cao cua so (px)"),
    mediaAction: z
      .enum(["play", "pause", "seek", "volume", "fullscreen"])
      .optional()
      .describe(
        "media: hanh dong con. chrome_act da dung 'action' nen media nhan mediaAction (vi du {action:'media', mediaAction:'play', ref:'e12'}).",
      ),
    steps: z.number().optional().describe("mouse_move/drag/select_text/scroll: so buoc noi suy (>=4)"),
    durationMs: z.number().optional().describe("mouse_move/drag/select_text: thoi luong chuyen dong (ms)"),
    jitter: z.number().optional().describe("mouse_move/drag: do lech ngau nhien (px)"),
    from: z
      .object({
        ref: z.string().optional(),
        selector: z.string().optional(),
        element_index: z.number().optional(),
        x: z.number().optional(),
        y: z.number().optional(),
        frame: z.string().optional(),
      })
      .optional()
      .describe("drag: diem bat dau {ref|selector|x,y}"),
    to: z
      .object({
        ref: z.string().optional(),
        selector: z.string().optional(),
        element_index: z.number().optional(),
        x: z.number().optional(),
        y: z.number().optional(),
        frame: z.string().optional(),
      })
      .optional()
      .describe("drag: diem ket thuc {ref|selector|x,y}"),
    anchor: z
      .object({ x: z.number(), y: z.number(), ref: z.string().optional(), selector: z.string().optional() })
      .optional()
      .describe("select_text: diem bat dau vung chon"),
    focus: z
      .object({ x: z.number(), y: z.number(), ref: z.string().optional(), selector: z.string().optional() })
      .optional()
      .describe("select_text: diem ket thuc vung chon"),
    startRef: z.string().optional().describe("select_text: ref bat dau (thay cho anchor)"),
    endRef: z.string().optional().describe("select_text: ref ket thuc (thay cho focus)"),
    query: z.string().optional().describe("select_text: cum chu (substring) can tim va boi den chinh xac"),
    substring: z.string().optional().describe("select_text: alias cua query"),
    match: z.string().optional().describe("select_text: alias cua query"),
    occurrence: z.number().optional().describe("select_text: lan xuat hien thu may cua query (0-based, mac dinh 0)"),
    shiftClick: z.boolean().optional().describe("select_text: click dat caret tai anchor roi Shift+Click tai focus"),
    format: z
      .union([z.string(), z.array(z.string())])
      .optional()
      .describe("select_text: dinh dang rich-text sau khi boi den (bold|italic|underline|strikethrough|highlight|code)"),
    highlightColor: z.string().optional().describe("select_text format=highlight: mau nen highlight (mac dinh #fff3a3)"),
    bold: z.boolean().optional().describe("select_text: to dam doan chu dang chon (Ctrl+B / <strong>)"),
    italic: z.boolean().optional().describe("select_text: in nghieng doan chu dang chon (Ctrl+I / <em>)"),
    underline: z.boolean().optional().describe("select_text: gach chan doan chu dang chon (Ctrl+U / <u>)"),
    strikethrough: z.boolean().optional().describe("select_text: gach ngang doan chu dang chon (<s>)"),
    highlight: z.union([z.boolean(), z.string()]).optional().describe("select_text: to mau nen highlight (<mark>) hoac ma mau"),
    code: z.boolean().optional().describe("select_text: boc <code> cho doan chu dang chon"),
    dragSelectedTo: z
      .object({
        x: z.number().optional(),
        y: z.number().optional(),
        ref: z.string().optional(),
        selector: z.string().optional(),
      })
      .optional()
      .describe("select_text: keo doan text vua boi den tha sang vi tri/phan tu dich"),
    model: z
      .enum(["windmouse", "bezier", "sigma_lognormal", "lognormal", "steering"])
      .optional()
      .describe("mouse_move/hover/select_text: mo hinh quy dao chuot (windmouse|bezier|sigma_lognormal|steering)"),
    corridorWidth: z.number().optional().describe("mouse_move/hover model=steering: do rong hanh lang hep (px, mac dinh 24)"),
    corner: z
      .object({ x: z.number(), y: z.number() })
      .optional()
      .describe("mouse_move/hover model=steering: diem cua vuong goc (menu L-tunnel)"),
    choices: z.number().optional().describe("mouse_move: so lua chon de tinh do tre quyet dinh Hick's Law"),
    deadKey: z.string().optional().describe("type: dau phu dead-key (´, `, ^, ~, ¨) truoc ky tu"),
    expandFrom: z.string().optional().describe("type: cum go tat (vd ';sig') truoc khi bung text expander"),
    snippetTrigger: z.string().optional().describe("type: alias cua expandFrom"),
    fieldType: z.string().optional().describe("type: loai o nhap (text|password|otp|email) de dieu chinh nhip go"),
    shift: z.boolean().optional().describe("tab_order: true = Shift+Tab (duyet nguoc)"),
    untilId: z.string().optional().describe("tab_order: dung som khi focus cham phan tu co id nay"),
    handedness: z.enum(["left", "right"]).optional().describe("touch/device gesture: tay cam may (left|right) bien dang elip ngon cai"),
    coupleMotion: z.boolean().optional().describe("touch: dong bo xung cam bien gia toc (accelerometer) khi cham man hinh"),
    rotationAngle: z.number().optional().describe("touch: goc xoay elip ngon tay (0..359 deg)"),
    leaveTo: z
      .object({ x: z.number(), y: z.number() })
      .optional()
      .describe("hover/mouse_out: diem roi khoi phan tu"),
    dwellMs: z.number().optional().describe("hover/device mouse hover_preview: thoi gian hover (ms)"),
    leaveAfter: z.boolean().optional().describe("hover: roi khoi phan tu sau khi dwell"),
    leaveBlur: z.boolean().optional().describe("hover/mouse_out: blur phan tu sau khi roi"),
    blur: z.boolean().optional().describe("mouse_out: blur phan tu sau khi roi"),
    until: z
      .object({ ref: z.string().optional(), selector: z.string().optional(), text: z.string().optional() })
      .optional()
      .describe("scroll: cuon cho toi khi thay ref/selector/text"),
    untilTimeoutMs: z.number().optional().describe("scroll until: timeout ms (mac dinh 4000)"),
    untilIntervalMs: z.number().optional().describe("scroll until: chu ky probe ms (mac dinh 120)"),
    pauseMs: z.number().optional().describe("scroll: dung lai giua cac notch (ms)"),
    backtrack: z
      .union([z.boolean(), z.number()])
      .optional()
      .describe("scroll: giat lai mot phan delta sau khi cuon (true = 0.1, hoac ti le 0..1)"),
    backtrackRatio: z.number().optional().describe("scroll: ti le backtrack (0..1)"),
    horizontal: z.boolean().optional().describe("scroll: cuon ngang"),
    mode: z.enum(["wheel", "smooth", "inertia"]).optional().describe("scroll: kieu cuon"),
    direction: z.enum(["up", "down", "left", "right", "forward", "backward"]).optional().describe("page_scroll: huong cuon; tab_order: forward|backward (runtime chi ho tro forward)"),
    count: z.number().optional().describe("page_scroll: so trang can cuon"),
    align: z
      .enum(["start", "center", "end", "nearest"])
      .optional()
      .describe("scroll_into_view: canh chinh trong viewport"),
    force: z.boolean().optional().describe("scroll_into_view: cuon ca khi da nhin thay"),
    keys: z
      .union([z.array(z.string()), z.string()])
      .optional()
      .describe('hotkey: ["Control","A"] hoac "Ctrl+A"'),
    chord: z.string().optional().describe("hotkey: alias chuoi to hop phim"),
    strategy: z.string().optional().describe("autocomplete: arrowdown|arrowup|tab|enter|escape"),
    keyDelayMs: z.number().optional().describe("autocomplete: delay giua cac phim (ms)"),
    valid: z.boolean().optional().describe("validate: gia tri valid mong doi, sai thi nem loi"),
    language: z.string().optional().describe("ime: goi y ngon ngu/bo go (metadata; runtime commit text, khong branch theo field nay)"),
    offset: z.number().optional().describe("place_caret: vi tri caret trong value cua field (0..length)"),
    start: z.number().optional().describe("select_range: chi so bat dau (0-based)"),
    end: z.number().optional().describe("select_range: chi so ket thuc (0-based)"),
    trap: z.boolean().optional().describe("tab_order: giu focus trong 'container'; trap=true ma thieu container la loi"),
    container: z.string().optional().describe("tab_order: selector vung focus de do trap/inside"),
    minDelta: z.number().optional().describe("drag_handle: nguong toi thieu (px) de coi la resize that (mac dinh 20)"),
    handle: z
      .object({ ref: z.string().optional(), selector: z.string().optional(), x: z.number().optional(), y: z.number().optional() })
      .optional()
      .describe("drag_handle: diem nam handle resize; bo qua = goc duoi-phai cua box"),
    approachMs: z.number().optional().describe("drag_handle: thoi gian di chuyen toi handle (ms)"),
    startY: z.number().optional().describe("exit_intent: y bat dau truoc khi roi viewport (mac dinh 35% chieu cao)"),
    overshoot: z.number().optional().describe("exit_intent: pixel vuot ra ngoai viewport (y<0, mac dinh 8)"),
    option: z.string().optional().describe("autofill_pick: nhan option hien thi trong listbox"),
    settleMs: z.number().optional().describe("autofill_pick: cho listbox on dinh truoc khi doc (ms)"),
    verifyMs: z.number().optional().describe("autofill_pick: cho page cap nhat value sau click (ms)"),
    state: z
      .enum(["left", "right", "normal", "snappedLeft", "snappedRight", "nominal", "fair", "serious", "critical", "continuous", "folded"])
      .optional()
      .describe("snap_window: left|right|normal|snappedLeft|snappedRight; device compute_pressure: nominal|fair|serious|critical; device posture: continuous|folded"),
    windowAction: z
      .enum(["maximize", "minimize", "restore", "close", "fullscreen"])
      .optional()
      .describe("device: maximize|minimize|restore|close|fullscreen; close la destructive, can confirm:true"),
    penAction: z
      .enum(["hover", "down", "move", "up", "tap", "stroke", "barrel", "eraser", "pencil_hover"])
      .optional()
      .describe("device pen: hover|down|move|up|tap|stroke|barrel (page-observed); eraser|pencil_hover la E_UNSUPPORTED (hardware-only)"),
    sensorType: z
      .enum([
        "orientation",
        "tilt",
        "shake",
        "magnetometer",
        "ambient_light",
        "gps",
        "battery",
        "proximity",
        "barometer",
        "posture",
        "foldable",
        "compute_pressure",
        "cpu_pressure",
        "thermal",
        "thermal_throttling",
        "idle",
        "idle_detector",
        "media_features",
        "dark_mode",
        "high_contrast",
        "reduced_motion",
      ])
      .optional()
      .describe("device sensor: orientation|tilt|shake|magnetometer|ambient_light|gps|battery|posture|compute_pressure|idle|media_features (page read-back); proximity|barometer la E_UNSUPPORTED"),
    posture: z.enum(["continuous", "folded"]).optional().describe("device sensor posture: continuous|folded"),
    segments: z.number().optional().describe("device sensor posture: so man hinh gap (1 hoac 2)"),
    pressureState: z.enum(["nominal", "fair", "serious", "critical"]).optional().describe("device sensor compute_pressure: trang thai ap luc CPU/nhiet"),
    isUserActive: z.boolean().optional().describe("device sensor idle: nguoi dung dang hoat dong (true/false)"),
    isScreenUnlocked: z.boolean().optional().describe("device sensor idle: man hinh dang mo khoa (true/false)"),
    colorScheme: z.enum(["dark", "light", "no-preference"]).optional().describe("device sensor media_features: prefers-color-scheme"),
    reducedMotion: z.enum(["reduce", "no-preference"]).optional().describe("device sensor media_features: prefers-reduced-motion"),
    contrast: z.enum(["more", "less", "custom", "no-preference"]).optional().describe("device sensor media_features: prefers-contrast"),
    forcedColors: z.enum(["active", "none"]).optional().describe("device sensor media_features: forced-colors"),
    browserWsUrl: z.string().optional().describe("device sensor orientation: loopback browser-level CDP WebSocket URL fallback"),
    sensorValues: z
      .record(z.string(), z.number())
      .optional()
      .describe("device sensor magnetometer: {x,y,z} (microtesla); reading duoc doc lai tu page"),
    sensorValue: z.number().optional().describe("device sensor ambient_light: illuminance (lux)"),
    latitude: z.number().optional().describe("device sensor gps: vi do (-90..90)"),
    longitude: z.number().optional().describe("device sensor gps: kinh do (-180..180)"),
    accuracy: z.number().optional().describe("device sensor gps: ban kinh sai so (m)"),
    mouseAction: z
      .enum(["wheel_tilt", "right_drag", "hover_preview", "drag_threshold", "pointer_lock", "middle_click"])
      .optional()
      .describe("device mouse: wheel_tilt|right_drag|hover_preview|drag_threshold|pointer_lock|middle_click (page-observed)"),
    thresholdPx: z.number().optional().describe("device mouse drag_threshold: quang duong keo (px, 1..64)"),
    systemAction: z
      .string()
      .optional()
      .describe("device system: ten OS capability (back|home|recents|...); luon E_UNSUPPORTED, khong map sang page gesture"),
    confirm: z.boolean().optional().describe("device window close: bat buoc confirm:true (destructive)"),
    level: z.number().optional().describe("device battery: muc pin 0..1 (emulated + page read-back, khong phai pin that)"),
    charging: z.boolean().optional().describe("device battery: dang sac (emulated)"),
    chargingTime: z.number().optional().describe("device battery: giay toi khi day (emulated)"),
    dischargingTime: z.number().optional().describe("device battery: giay con lai (emulated)"),
    buttons: z.number().optional().describe("device pen: bitmask buttons (mac dinh 1)"),
    alpha: z.number().optional().describe("orientation/tilt: alpha (deg), mac dinh 0"),
    beta: z.number().optional().describe("orientation/tilt: beta (deg); tilt mac dinh 28"),
    gamma: z.number().optional().describe("orientation/tilt: gamma (deg); tilt mac dinh 6"),
    absolute: z.boolean().optional().describe("orientation: dung absolute sensor (mac dinh false)"),
    tolerance: z.number().optional().describe("orientation/tilt: sai so chap nhan khi doi chieu reading (deg)"),
    amplitude: z.number().optional().describe("shake: bien do accelerometer (m/s^2, mac dinh 14)"),
    permissionAction: z
      .enum(["status", "allow", "block", "reset"])
      .optional()
      .describe("permission: status|allow|block|reset (chrome_act da dung 'action')"),
    name: z
      .string()
      .optional()
      .describe("permission: camera|microphone (alias mic/audio); device system: ten OS capability (back|home|recents|...)"),
    origin: z.string().optional().describe("permission: origin http(s) can dat; bo qua = origin cua tab"),
    timeoutMs: z.number().optional().describe("exit_intent/shake: timeout cho observed signal (ms)"),
    date: z.string().optional().describe("date: gia tri ISO hoac dd/mm/yyyy (alias cua value)"),
    coordinate: z.array(z.number()).optional().describe("computer / upload_image: [x, y] coordinate"),
    start_coordinate: z.array(z.number()).optional().describe("computer left_click_drag: [x, y] start coordinate"),
    region: z.array(z.number()).optional().describe("computer zoom: [x0, y0, x1, y1] crop region"),
    computerAction: z.string().optional().describe("computer: left_click | right_click | double_click | triple_click | middle_click | left_click_drag | hover | mouse_move | type | key | wait | scroll | scroll_to | screenshot | zoom | cursor_position"),
    repeat: z.number().optional().describe("press_key / computer key: repeat count (1..100)"),
    modifiers: z
      .union([z.string(), z.array(z.string()), z.number()])
      .optional()
      .describe("click/drag/key_down/key_up/computer: phím bổ trợ (Ctrl, Shift, Alt, Meta hoặc mảng ['Ctrl','Shift'] hoặc bitmask)"),
    scroll_direction: z.enum(["up", "down", "left", "right"]).optional().describe("computer scroll: direction"),
    scroll_amount: z.number().optional().describe("computer scroll: ticks (1..10)"),
    imageId: z.string().optional().describe("upload_file / upload_image: session imageId from screenshot/gif_creator"),
    actions: z.array(z.any()).optional().describe("batch / browser_batch: sequential actions array"),
    strokes: z
      .array(z.any())
      .optional()
      .describe("stroke_path: mang toi da 120 net ve lien tiep ({points|bezier, style, pressure, taperIn, taperOut, ...})"),
    points: z
      .array(z.any())
      .optional()
      .describe("stroke_path: danh sach toa do net don ([x,y] | [x,y,pressure] | {x,y,pressure,dtMs})"),
    bezier: z
      .array(z.any())
      .optional()
      .describe("stroke_path: mang doan Cubic Bezier ({cp1x,cp1y,cp2x,cp2y,x,y,pressure?})"),
    curves: z.boolean().optional().describe("stroke_path: noi suy Catmull-Rom chia tai goc nhon (mac dinh theo style)"),
    style: z
      .enum(["lineart", "sketch", "hatching", "calligraphy", "fill_sweep", "glazing", "raw"])
      .optional()
      .describe("stroke_path: preset net ve nguoi that (lineart|sketch|hatching|calligraphy|fill_sweep|glazing|raw)"),
    pace: z
      .enum(["ai_turbo", "balanced", "livestream"])
      .optional()
      .describe("stroke_path: nhip toc do (mac dinh ai_turbo sieu nhanh, van giu duong cong va su kien CDP that)"),
    pointerMode: z
      .enum(["pen", "mouse", "auto"])
      .optional()
      .describe("stroke_path: loai con tro CDP (pen co pressure/tilt, mouse tuong thich canvas cu, auto)"),
    minPressure: z.number().optional().describe("stroke_path: luc nhan toi thieu o dau/duoi taper (0..1)"),
    maxPressure: z.number().optional().describe("stroke_path: luc nhan toi da (0..1)"),
    taperIn: z.number().optional().describe("stroke_path: ty le vuot nhon dau net (0..0.45)"),
    taperOut: z.number().optional().describe("stroke_path: ty le vuot nhon duoi net (0..0.45)"),
    roughness: z.number().optional().describe("stroke_path: bien do vi rung tay huu co (0..6 px)"),
    cornerAngleDeg: z.number().optional().describe("stroke_path: nguong goc nhon (deg) de tach spline giu dinh toc/canh sac"),
    cornerBraking: z.number().optional().describe("stroke_path: he so ham toc do/tang mat do diem tai goc cua (0..2)"),
    overshootTailPx: z.number().optional().describe("stroke_path: do dai duoi vay nhe kieu phac thao (px, 0..12)"),
    spacingPx: z.number().optional().describe("stroke_path: khoang cach lay mau doc chieu dai cung (px, 1.5..24)"),
    maxPoints: z.number().optional().describe("stroke_path: tran so diem toi da moi net (mac dinh 512, toi da 1024)"),
    hoverTransit: z.boolean().optional().describe("stroke_path: nhac but bay theo quy dao tu nhien giua cac net (mac dinh true)"),
    interStrokeMs: z.number().optional().describe("stroke_path: thoi gian nghi giua cac net trong batch (ms)"),
    anchorEndpoints: z.boolean().optional().describe("stroke_path: neo chinh xac 2 dau mut khong lech vi rung (mac dinh true)"),
    seed: z.number().optional().describe("stroke_path: seed PRNG de tai lap cung quy dao huu co"),
    checkStopped: z.boolean().optional().describe("stroke_path: kiem tra window.__ocAgentStopped giua moi net (mac dinh true)"),
    normalized: z.boolean().optional().describe("stroke_path: toa do trong [0..1] se tu dong map vao canvasRect / primary canvas"),
    canvasRect: z
      .object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() })
      .optional()
      .describe("stroke_path: vung giay ve {x,y,width,height} de map normalized hoac clamp"),
    clampToBounds: z
      .union([
        z.boolean(),
        z.object({ minX: z.number(), minY: z.number(), maxX: z.number(), maxY: z.number() }),
      ])
      .optional()
      .describe("stroke_path: khoa toan bo rung tay/overshoot ben trong vung canvas tranh lem ra UI"),
    autoCanvas: z.boolean().optional().describe("stroke_path: tu dong inspect primary canvas neu chua truyen canvasRect"),
    autoProbe: z.boolean().optional().describe("stroke_path pointerMode=auto: cho phep thu muc neu chua co cache pointerMode"),
    drawPlanId: z.string().optional().describe("draw_plan_step: ID ke hoach ve d1.* tu draw_plan_image / draw_plan_scene"),
    groupId: z.string().optional().describe("draw_plan_step: ten group can ve (bo qua = tu dong chon group tiep theo)"),
    chunkIndex: z.number().optional().describe("draw_plan_step: chi so chunk can ve (bo qua = chunk ke tiep)"),
    fit: z.enum(["contain", "cover", "stretch"]).optional().describe("draw_plan_step: che do giu ty le khung anh (mac dinh contain)"),
    waitForFocusMs: z.number().optional().describe("draw_plan_step: cho toi da ms neu cua so chia doi dang mat focus truoc khi dat co"),
    checkCanvasDrift: z.boolean().optional().describe("draw_plan_step: kiem tra va tu cap nhat lai khung canvas neu user zoom/scroll"),
    applyStyle: z.boolean().optional().describe("draw_plan_step: mac dinh ap dung mau/co co truoc khi ve; false neu ban da tu thiet lap va kiem tra cong cu ve tren trang"),
  },
  {
    title: "Chrome actions",
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: true,
  },
  async ({ action, ...args }) => {
    if (action === "computer" || action === "batch" || action === "browser_batch") {
      return dispatch(ACT_ACTIONS, action, { ...args, action }, { image: true });
    }
    if (action === "media") {
      // `action` da dung cho chrome_act, nen hanh dong con cua media di qua
      // mediaAction va duoc doi ten thanh action truoc khi goi runtime.
      if (!args.mediaAction) {
        throw new Error("media can 'mediaAction': play|pause|seek|volume|fullscreen");
      }
      const { mediaAction, ...rest } = args;
      return dispatch(ACT_ACTIONS, action, { ...rest, action: mediaAction });
    }
    if (action === "tab_order") {
      // direction/trap are MCP-level guards; the runtime tool walks Tab forward
      // inside an optional container. Reject the unsupported shape instead of
      // silently sending a plain Tab sequence.
      const { direction, trap, ...rest } = args;
      if (direction === "backward") {
        return {
          content: [{ type: "text", text: "[Lỗi] tab_order direction=backward chưa được runtime hỗ trợ (chỉ Tab tiến)." }],
          isError: true,
        };
      }
      if (trap === true && !rest.container) {
        return {
          content: [{ type: "text", text: "[Lỗi] tab_order trap=true cần 'container' (selector vùng focus)." }],
          isError: true,
        };
      }
      return dispatch(ACT_ACTIONS, action, rest);
    }
    if (action === "permission") {
      // chrome_act owns `action`; the permission sub-action travels as
      // permissionAction and becomes the runtime tool's `action`.
      const { permissionAction, ...rest } = args;
      return dispatch(ACT_ACTIONS, action, { ...rest, action: permissionAction ?? "status" });
    }
    if (action === "device") {
      // `action` da dung cho chrome_act, nen nhom device chon sub-action theo
      // field co mat (giong mediaAction/permissionAction nhung khong them ten
      // moi): systemAction > windowAction > penAction > mouseAction >
      // sensorType > gesture > battery > capabilities. Runtime chi nhan mot
      // `action`, 1:1 voi ten action.
      const sub =
        args.systemAction !== undefined
          ? "system"
          : args.windowAction !== undefined
            ? "window"
            : args.penAction !== undefined
              ? "pen"
              : args.mouseAction !== undefined
                ? "mouse"
                : args.sensorType !== undefined
                  ? "sensor"
                  : args.gesture !== undefined
                    ? "gesture"
                    : ["level", "charging", "chargingTime", "dischargingTime"].some((k) => args[k] !== undefined)
                      ? "battery"
                      : "capabilities";
      return dispatch(ACT_ACTIONS, action, { ...args, action: sub });
    }
    if (action === "draw_plan_step") {
      return drawController.executeStep(args);
    }
    if (action === "unlock_capabilities") {
      const u = unlockMcpCapabilities(args.domain || "all");
      const r = await call("capabilities", args);
      if (r.content?.[0]) r.content[0].text = `[Unlocked ${u.toolsUnlocked} tools / ${u.totalActions} actions]\n${r.content[0].text}`;
      return r;
    }
    if (action === "tabs_batch" || action === "parallel_tabs") {
      return dispatch(ACT_ACTIONS, action, { ...args, action });
    }
    return dispatch(ACT_ACTIONS, action, args);
  },
);

// ============================================================ NHOM 4: CDP
server.tool(
  "chrome_cdp",
  "LENH CHROME DEVTOOLS PROTOCOL THO — escape hatch khi cac tool tren khong du.\n" +
    "Vi du: {method:'Network.setCookie', params:{...}} hoac {method:'Page.setDownloadBehavior', params:{behavior:'allow'}}.\n" +
    "Dung khi can: doc/set cookie thu cong, chan request, doi user-agent, chup theo clip, doc service worker...",
  {
    method: z.string().describe("ten method CDP, vd: Network.setCookie, Page.setDownloadBehavior"),
    params: z.record(z.string(), z.any()).optional().describe("tham so cua method"),
    tabId,
    browser,
  },
  {
    title: "Raw CDP",
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: true,
  },
  async ({ method, params = {}, tabId: t, browser: b }) => call("cdp_raw", { method, params, tabId: t, browser: b }),
);

// ==================================================== NHOM 5: CAPABILITIES
server.registerTool(
  "chrome_capabilities",
  {
    title: "Chrome capabilities",
    description:
      "Doc manifest action-level (tool nao read/write/destructive, idempotent, requiresConfirm) " +
      "va mo khoa (unlock: 'all'|'sensor'|'device'|'visual') toan bo actions khi dang chay OPENCODE_MCP_PROFILE=core|minimal.",
    inputSchema: {
      unlock: z.string().optional().describe("Mo khoa schema day du khi dang o profile core/minimal ('all' | 'sensor' | 'device' | 'visual')"),
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (args = {}) => {
    const u = args?.unlock ? unlockMcpCapabilities(args.unlock) : null;
    const r = await call("capabilities", {});
    if (u && r.content?.[0]) {
      r.content[0].text = `[Unlocked ${u.toolsUnlocked} tools / ${u.totalActions} actions (${u.domain})]\n${r.content[0].text}`;
    }
    return r;
  },
);

// ================================================================== BOOT
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(
    `[opencode-chrome-mcp] sẵn sàng. 5 tool (4 nhóm + capabilities). Bridge mode=${bridge.mode} ws://${bridge.host}:${bridge.port}`,
  );

  bridge.onConnect = (info) => console.error("[opencode-chrome-mcp] extension kết nối:", JSON.stringify(info));
  bridge.onDisconnect = () => console.error("[opencode-chrome-mcp] extension mất kết nối.");
}

main().catch((err) => {
  console.error("[opencode-chrome-mcp] lỗi khởi động:", err);
  process.exit(1);
});
