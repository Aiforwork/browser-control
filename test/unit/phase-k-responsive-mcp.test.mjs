import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";
import { TabLeases } from "../../lib/leases.js";
import { DEVICE_PRESETS, DEVICE_SUITES, resolveDevicePreset, buildCssPatchText, buildUnifiedGitDiff } from "../../lib/tools-extras.js";
import { formatResponsiveSummary, formatAutoFixSummary } from "../../lib/popup-helpers.js";

test("T115: emulate devices_list and emulate device switch viewport, UA, and touch for presets including iPhone 13, iPad, Desktop, and Vivo V2417A", async () => {
  createChromeMock({
    tabs: [{ id: 1, title: "App", url: "http://localhost:3000/", active: true, windowId: 1 }],
  });
  const cdp = new FakeCdp(() => ({}));
  registerTools({}, cdp, {
    store: new SnapshotStore(),
    leases: new TabLeases(),
  });

  const listRes = await TOOLS.get("emulate")({ tabId: 1, action: "devices_list" });
  assert.ok(listRes.data.count >= 10);
  assert.ok(Object.keys(listRes.data.presets).length >= 10);
  assert.deepEqual(DEVICE_SUITES.default_3, ["iphone_13", "ipad", "desktop"]);
  assert.ok(DEVICE_PRESETS.vivo_v2417a);

  const devRes = await TOOLS.get("emulate")({ tabId: 1, action: "device", device: "iphone_13" });
  assert.equal(devRes.data.device, "iphone_13");
  assert.equal(devRes.data.width, 375);
  assert.equal(devRes.data.height, 812);
  assert.equal(devRes.data.mobile, true);
  assert.ok(cdp.callsOf("Emulation.setDeviceMetricsOverride").length >= 1);
  assert.ok(cdp.callsOf("Emulation.setTouchEmulationEnabled").length >= 1);

  const landscapeVivo = resolveDevicePreset("vivo_v2417a", true);
  assert.equal(landscapeVivo.width, 933);
  assert.equal(landscapeVivo.height, 420);
  assert.equal(landscapeVivo.landscape, true);

  await assert.rejects(
    () => TOOLS.get("emulate")({ tabId: 1, action: "device", device: "unknown_device_xyz" }),
    /device preset/i,
  );
});

test("T116: audit mode=responsive sweeps default 3 screens (Mobile 375x812, Tablet 768x1024, Desktop 1440x900), captures screenshots, detects overflow-x/overlap/clipped, generates CSS @media fixes, and restores viewport", async () => {
  createChromeMock({
    tabs: [{ id: 1, title: "Responsive App", url: "http://localhost:3000/", active: true, windowId: 1 }],
  });
  let currentWidth = 1440;
  const cdp = new FakeCdp((_tabId, method, params) => {
    if (method === "Emulation.setDeviceMetricsOverride") {
      currentWidth = params.width;
      return {};
    }
    if (method === "Runtime.evaluate") {
      if (currentWidth === 375) {
        return {
          result: {
            value: {
              viewport: { width: 375, height: 812, scrollWidth: 520, scrollHeight: 1200 },
              horizontalOverflow: true,
              overflowPx: 145,
              overflowElements: ["nav.top-menu", "div.hero-card"],
              clippedElements: ["button.cta-btn"],
              overlappingControls: ["a.logo vs button.hamburger"],
              brokenMenus: ["nav.top-menu"],
              tinyTargets: ["button.close-x"],
              inconsistentRowButtons: ["div.nav-row"],
              fontScaleCount: 5,
            },
          },
        };
      }
      return {
        result: {
          value: {
            viewport: { width: currentWidth, height: 900, scrollWidth: currentWidth, scrollHeight: 900 },
            horizontalOverflow: false,
            overflowElements: [],
            clippedElements: [],
            overlappingControls: [],
            brokenMenus: [],
            tinyTargets: [],
            inconsistentRowButtons: [],
            fontScaleCount: 4,
          },
        },
      };
    }
    if (method === "Page.captureScreenshot") {
      return { data: Buffer.from(`img-${currentWidth}`).toString("base64") };
    }
    return {};
  });

  registerTools({}, cdp, {
    store: new SnapshotStore(),
    leases: new TabLeases(),
  });

  const res = await TOOLS.get("audit")({ tabId: 1, mode: "responsive", captureScreenshots: true });
  assert.equal(res.data.mode, "responsive");
  assert.equal(res.data.summary.viewportsTested, 3);
  assert.equal(res.data.summary.passedViewports, 2);
  assert.equal(res.data.summary.failedViewports, 1);
  assert.equal(res.data.viewports[0].device, "iphone_13");
  assert.equal(res.data.viewports[0].width, 375);
  assert.equal(res.data.viewports[0].height, 812);
  assert.equal(res.data.viewports[0].horizontalOverflow, true);
  assert.ok(res.data.viewports[0].screenshot?.base64);
  assert.equal(res.data.viewports[1].device, "ipad");
  assert.equal(res.data.viewports[1].score, 100);
  assert.equal(res.data.viewports[2].device, "desktop");
  assert.equal(res.data.viewports[2].score, 100);
  assert.ok(res.data.cssFixes.length >= 1);
  assert.match(res.data.cssFixes[0].rule, /@media \(max-width: 375px\)/);
  assert.ok(cdp.callsOf("Emulation.clearDeviceMetricsOverride").length >= 1);
});

test("T117: audit mode=responsive supports Vivo V2417A and custom viewports with 100/100 clean score", async () => {
  createChromeMock({
    tabs: [{ id: 1, title: "Clean App", url: "https://example.com/", active: true, windowId: 1 }],
  });
  const cdp = new FakeCdp((_tabId, method) => {
    if (method === "Runtime.evaluate") {
      return {
        result: {
          value: {
            horizontalOverflow: false,
            overflowElements: [],
            clippedElements: [],
            overlappingControls: [],
            brokenMenus: [],
            tinyTargets: [],
            inconsistentRowButtons: [],
            fontScaleCount: 3,
          },
        },
      };
    }
    return {};
  });
  registerTools({}, cdp, {
    store: new SnapshotStore(),
    leases: new TabLeases(),
  });

  const res = await TOOLS.get("audit")({
    tabId: 1,
    mode: "responsive",
    devices: ["vivo_v2417a", { id: "fold_cover", label: "Fold Cover", width: 344, height: 882, mobile: true }],
    captureScreenshots: false,
  });
  assert.equal(res.data.score, 100);
  assert.equal(res.data.status, "responsive");
  assert.equal(res.data.viewports.length, 2);
  assert.equal(res.data.viewports[0].device, "vivo_v2417a");
  assert.equal(res.data.viewports[1].device, "fold_cover");
});

test("T118: emulate sync_mirror mirrors scroll, click, and input across multiple tabs (Responsively-style)", async () => {
  createChromeMock({
    tabs: [
      { id: 1, title: "Mobile Tab", url: "http://localhost:3000/", active: true, windowId: 1 },
      { id: 2, title: "Tablet Tab", url: "http://localhost:3000/", active: false, windowId: 1 },
      { id: 3, title: "Desktop Tab", url: "http://localhost:3000/", active: false, windowId: 1 },
    ],
  });
  const cdp = new FakeCdp((_tabId, method) => {
    if (method === "Runtime.evaluate") return { result: { value: true } };
    return {};
  });
  registerTools({}, cdp, {
    store: new SnapshotStore(),
    leases: new TabLeases(),
  });

  const scrollRes = await TOOLS.get("emulate")({
    tabId: 1,
    action: "sync_mirror",
    targetTabIds: [2, 3],
    mirrorAction: "scroll",
    scrollRatioY: 0.5,
  });
  assert.equal(scrollRes.data.count, 2);
  assert.deepEqual(scrollRes.data.syncedTabs, [2, 3]);

  const clickRes = await TOOLS.get("emulate")({
    tabId: 1,
    action: "sync_mirror",
    targetTabIds: [2, 3],
    mirrorAction: "click",
    selector: "button#submit",
  });
  assert.equal(clickRes.data.count, 2);
});

test("T119: formatResponsiveSummary formats multi-screen matrix and CSS @media patches for Popup/Dashboard UI", () => {
  const txt = formatResponsiveSummary({
    result: {
      score: 78,
      status: "needs_work",
      summary: { viewportsTested: 3, passedViewports: 2 },
      viewports: [
        {
          device: "iphone_13",
          label: "Mobile (375x812 - iPhone 13)",
          width: 375,
          height: 812,
          score: 50,
          horizontalOverflow: true,
          overflowPx: 145,
          overlappingElements: ["a.logo vs button.menu"],
          brokenMenus: ["nav.top"],
        },
      ],
      cssFixes: [{ device: "iphone_13", rule: "@media (max-width: 375px) { nav.menu { max-width: 100%; } }" }],
    },
  });
  assert.match(txt, /Điểm Responsive Đa Màn Hình: 78\/100/);
  assert.match(txt, /Mobile \(375x812 - iPhone 13\)/);
  assert.match(txt, /CSS Fix:/);
});

test("T120: MCP server exposes responsive_audit, emulate_device, emulate_devices_list, emulate_sync_mirror, emulate_hud_overlay, and multi-viewport image blocks", async () => {
  const mcpSrc = readFileSync(new URL("../../mcp/src/index.js", import.meta.url), "utf8");
  assert.match(mcpSrc, /responsive_audit:\s*"audit"/);
  assert.match(mcpSrc, /emulate_device:\s*"emulate"/);
  assert.match(mcpSrc, /emulate_devices_list:\s*"emulate"/);
  assert.match(mcpSrc, /emulate_sync_mirror:\s*"emulate"/);
  assert.match(mcpSrc, /emulate_hud_overlay:\s*"emulate"/);
  assert.match(mcpSrc, /res\?\.data\?\.viewports/);

  createChromeMock({
    tabs: [{ id: 1, title: "HUD Tab", url: "http://localhost:3000/", active: true, windowId: 1 }],
  });
  const cdp = new FakeCdp(() => ({ result: { value: true } }));
  registerTools({}, cdp, {
    store: new SnapshotStore(),
    leases: new TabLeases(),
  });
  const hudRes = await TOOLS.get("emulate")({
    tabId: 1,
    action: "hud_overlay",
    title: "OpenCode Agent HUD",
    subtitle: "Shadow DOM Isolated",
    score: 98,
  });
  assert.equal(hudRes.data.shadowDom, true);
  assert.equal(hudRes.data.cleared, false);
  const clrRes = await TOOLS.get("emulate")({ tabId: 1, action: "hud_overlay_clear" });
  assert.equal(clrRes.data.cleared, true);
});

test("T121: resolveDevicePreset supports all 25 OS/device profiles, 35+ OS aliases, and 8 multi-platform suites", () => {
  assert.ok(Object.keys(DEVICE_PRESETS).length >= 25);
  const requiredAliases = [
    "windows",
    "macos",
    "chromeos",
    "ubuntu",
    "linux_mint",
    "fedora",
    "manjaro",
    "elementary_os",
    "zorin_os",
    "ios",
    "ipados",
    "android",
    "originos",
    "harmonyos",
    "harmonyos_next",
    "grapheneos",
    "lineageos",
    "ubuntu_touch",
    "sailfish_os",
    "kaios",
    "webos",
    "vidaa_os",
  ];
  for (const alias of requiredAliases) {
    const preset = resolveDevicePreset(alias, false);
    assert.ok(preset, `Expected resolveDevicePreset("${alias}") to resolve`);
    assert.ok(preset.os, `Expected preset for "${alias}" to have .os`);
    assert.ok(preset.inputMode, `Expected preset for "${alias}" to have .inputMode`);
  }
  assert.equal(DEVICE_SUITES.linux_suite.length, 6);
  assert.equal(DEVICE_SUITES.alt_mobile_suite.length, 8);
  assert.equal(DEVICE_SUITES.tv_suite.length, 2);
  assert.equal(DEVICE_SUITES.os_matrix.length, 16);
  assert.equal(DEVICE_SUITES.all_platforms.length, 29);
});

test("T122: emulate(action=device) supports os parameter for HarmonyOS NEXT, KaiOS D-Pad, LG webOS 10ft TV, and Ubuntu Linux", async () => {
  createChromeMock({
    tabs: [{ id: 1, title: "Cross-OS App", url: "http://localhost:3000/", active: true, windowId: 1 }],
  });
  const cdp = new FakeCdp(() => ({}));
  registerTools({}, cdp, {
    store: new SnapshotStore(),
    leases: new TabLeases(),
  });

  const harmonyRes = await TOOLS.get("emulate")({ tabId: 1, action: "device", os: "harmonyos_next" });
  assert.equal(harmonyRes.data.device, "harmonyos_next");
  assert.equal(harmonyRes.data.os, "harmonyos_next");
  assert.equal(harmonyRes.data.inputMode, "touch");
  assert.match(harmonyRes.data.userAgent, /OpenHarmony 5\.0.*ArkWeb/i);

  const kaiRes = await TOOLS.get("emulate")({ tabId: 1, action: "device", os: "kaios" });
  assert.equal(kaiRes.data.device, "kaios");
  assert.equal(kaiRes.data.width, 240);
  assert.equal(kaiRes.data.height, 320);
  assert.equal(kaiRes.data.touch, false);
  assert.equal(kaiRes.data.inputMode, "dpad");

  const tvRes = await TOOLS.get("emulate")({ tabId: 1, action: "device", os: "webos" });
  assert.equal(tvRes.data.device, "lg_webos_tv");
  assert.equal(tvRes.data.width, 1920);
  assert.equal(tvRes.data.height, 1080);
  assert.equal(tvRes.data.inputMode, "dpad_10ft");
});

test("T123: audit mode=os_matrix sweeps 16 OS platforms across Desktop, 6 Linux distros, iOS/Android, HarmonyOS NEXT, KaiOS, and Smart TV", async () => {
  createChromeMock({
    tabs: [{ id: 1, title: "Matrix App", url: "http://localhost:3000/", active: true, windowId: 1 }],
  });
  const cdp = new FakeCdp((_tabId, method) => {
    if (method === "Runtime.evaluate") {
      return {
        result: {
          value: {
            horizontalOverflow: false,
            overflowElements: [],
            clippedElements: [],
            overlappingControls: [],
            brokenMenus: [],
            tinyTargets: [],
            inconsistentRowButtons: [],
            fontScaleCount: 4,
            issues: [],
            focusableCount: 8,
          },
        },
      };
    }
    return {};
  });
  registerTools({}, cdp, {
    store: new SnapshotStore(),
    leases: new TabLeases(),
  });

  const res = await TOOLS.get("audit")({ tabId: 1, mode: "os_matrix" });
  assert.equal(res.data.summary.viewportsTested, 16);
  assert.equal(res.data.summary.passedViewports, 16);
  assert.ok(res.data.summary.osCount >= 15);
  assert.ok(res.data.summary.osTested.includes("harmonyos_next"));
  assert.ok(res.data.summary.osTested.includes("kaios"));
  assert.ok(res.data.summary.osTested.includes("webos"));
  assert.ok(res.data.summary.osTested.includes("vidaa_os"));
});

test("T124: audit mode=auto_qa runs unified 6-stage Autonomous QA Tester engine and reports testerReplacementReady", async () => {
  createChromeMock({
    tabs: [{ id: 1, title: "Auto-QA App", url: "http://localhost:3000/", active: true, windowId: 1 }],
  });
  const cdp = new FakeCdp((_tabId, method) => {
    if (method === "Runtime.evaluate") {
      return {
        result: {
          value: {
            horizontalOverflow: false,
            overflowElements: [],
            clippedElements: [],
            overlappingControls: [],
            brokenMenus: [],
            tinyTargets: [],
            inconsistentRowButtons: [],
            fontScaleCount: 4,
            issues: [],
            focusableCount: 10,
            deadLinks: [],
            unlabeledInputs: [],
            emptyButtons: [],
            disabledSubmits: [],
            brokenImages: [],
            lcpMs: 420,
            cls: 0.01,
            fcpMs: 180,
            ttfbMs: 45,
          },
        },
      };
    }
    return {};
  });
  registerTools({}, cdp, {
    store: new SnapshotStore(),
    leases: new TabLeases(),
  });

  const res = await TOOLS.get("audit")({ tabId: 1, mode: "auto_qa", suite: "default_3" });
  assert.equal(res.data.mode, "auto_qa");
  assert.ok(res.data.qaScore >= 90);
  assert.equal(res.data.verdict, "PASS");
  assert.equal(res.data.testerReplacementReady, true);
  assert.ok(Array.isArray(res.data.osTested));
  assert.ok(Array.isArray(res.data.inputModesTested));
});

test("T125: 70 OpenCode subagents include cross-platform-os-engineer, autonomous-qa-tester, css-autofix-engineer, visual-diff-healer, Claude Parity, AI Chat Studio, the five wave-4 agents, and the three captcha orchestration subagents and MCP schemas expose os_matrix, auto_qa, and auto_fix", () => {
  const reg = JSON.parse(readFileSync(new URL("../../agents/registry.json", import.meta.url), "utf8"));
  assert.equal(reg.agents.length, 70);
  const ids = reg.agents.map((a) => a.id);
  assert.ok(ids.includes("cross-platform-os-engineer"));
  assert.ok(ids.includes("autonomous-qa-tester"));
  assert.ok(ids.includes("css-autofix-engineer"));
  assert.ok(ids.includes("visual-diff-healer"));
  assert.ok(ids.includes("claude-parity-architect"));
  assert.ok(ids.includes("prompt-injection-defender"));
  assert.ok(ids.includes("gif-storyboard-engineer"));
  assert.ok(ids.includes("shortcuts-workflow-curator"));
  assert.ok(ids.includes("ai-chat-orchestrator"));
  assert.ok(ids.includes("oauth-provider-linker"));
  assert.ok(ids.includes("office-doc-ppt-specialist"));
  assert.ok(ids.includes("web-research-synthesizer"));
  for (const id of ["wave4-research", "wave4-tooling", "wave4-device", "wave4-mcp", "wave4-verify"]) {
    assert.ok(ids.includes(id), `missing wave-4 agent ${id}`);
  }
  for (const id of ["captcha-harness-engineer", "captcha-runtime-engineer", "captcha-eval-verifier"]) {
    const agent = reg.agents.find((a) => a.id === id);
    assert.ok(agent, `${id} missing`);
    assert.equal(agent.model, "opencode/deepseek-v4.1-flash-free");
    assert.equal(agent.variant, "max");
    assert.equal(agent.reasoningEffort, "max");
  }

  const mcpSrc = readFileSync(new URL("../../mcp/src/index.js", import.meta.url), "utf8");
  assert.match(mcpSrc, /"os_matrix"/);
  assert.match(mcpSrc, /"auto_qa"/);
  assert.match(mcpSrc, /"auto_fix"/);
  assert.match(mcpSrc, /emulate_css_patch:\s*"emulate"/);
  assert.match(mcpSrc, /harmonyos_next/);
});

test("T126: buildCssPatchText and buildUnifiedGitDiff synthesize deduplicated @media rules and unified git diff patches", () => {
  const { rules, stylesheetPatch } = buildCssPatchText(
    [
      { device: "iphone_13", selector: "nav.top", rule: "@media (max-width: 375px) { nav.top { max-width: 100%; overflow-x: hidden; } }" },
      { device: "iphone_13", selector: "nav.top", rule: "@media (max-width: 375px) { nav.top { max-width: 100%; overflow-x: hidden; } }" },
    ],
    ".hero { flex-wrap: wrap; }",
  );
  assert.equal(rules.length, 3);
  assert.match(stylesheetPatch, /@media \(max-width: 375px\)/);
  assert.match(stylesheetPatch, /\.hero \{ flex-wrap: wrap; \}/);

  const diff = buildUnifiedGitDiff(stylesheetPatch, "src/styles/responsive-fix.css");
  assert.match(diff, /diff --git a\/src\/styles\/responsive-fix\.css b\/src\/styles\/responsive-fix\.css/);
  assert.match(diff, /\+\/\* Auto-generated by OpenCode Phase M Self-Healing CSS Engine \*\//);
});

test("T127: emulate(action=css_patch) and emulate(action=css_patch_clear) live-inject and remove #__oc_autofix_css__ via CDP", async () => {
  createChromeMock({
    tabs: [{ id: 1, title: "Patch App", url: "http://localhost:3000/", active: true, windowId: 1 }],
  });
  let injectedCss = "";
  const cdp = new FakeCdp((_tabId, method, params) => {
    if (method === "Runtime.evaluate") {
      if (String(params.expression).includes("__oc_autofix_css__") && String(params.expression).includes("createElement")) {
        injectedCss = params.expression;
        return { result: { value: { injected: true, styleId: "__oc_autofix_css__", sheetRules: 2, length: 180 } } };
      }
      if (String(params.expression).includes("remove()")) {
        injectedCss = "";
        return { result: { value: { cleared: true, styleId: "__oc_autofix_css__" } } };
      }
    }
    return {};
  });
  registerTools({}, cdp, {
    store: new SnapshotStore(),
    leases: new TabLeases(),
  });

  const patchRes = await TOOLS.get("emulate")({
    tabId: 1,
    action: "css_patch",
    css: "@media (max-width: 375px) { .wide-box { max-width: 100% !important; } }",
    targetFile: "styles/mobile.css",
  });
  assert.equal(patchRes.data.action, "css_patch");
  assert.equal(patchRes.data.injected, true);
  assert.ok(patchRes.data.appliedRulesCount >= 1);
  assert.match(patchRes.data.gitDiff, /styles\/mobile\.css/);
  assert.ok(injectedCss.length > 0);

  const clearRes = await TOOLS.get("emulate")({ tabId: 1, action: "css_patch_clear" });
  assert.equal(clearRes.data.action, "css_patch_clear");
  assert.equal(clearRes.data.cleared, true);
  assert.equal(injectedCss, "");
});

test("T128: audit mode=auto_fix detects mobile overflow, live-injects CSS patch via CDP, re-verifies 100/100 score, and exports gitDiff", async () => {
  createChromeMock({
    tabs: [{ id: 1, title: "Broken Mobile App", url: "http://localhost:3000/", active: true, windowId: 1 }],
  });
  let currentWidth = 1440;
  let autofixInjected = false;
  const cdp = new FakeCdp((_tabId, method, params) => {
    if (method === "Emulation.setDeviceMetricsOverride") {
      currentWidth = params.width;
      return {};
    }
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression || "");
      if (expr.includes("window.__oc_autofix_active__ = true")) {
        autofixInjected = true;
        return { result: { value: { injected: true, styleId: "__oc_autofix_css__", sheetRules: 3, length: 240 } } };
      }
      if (expr.includes("window.__oc_autofix_active__ = false")) {
        autofixInjected = false;
        return { result: { value: { cleared: true, styleId: "__oc_autofix_css__" } } };
      }
      if (!autofixInjected && currentWidth === 375) {
        return {
          result: {
            value: {
              viewport: { width: 375, height: 812, scrollWidth: 540, scrollHeight: 900 },
              horizontalOverflow: true,
              overflowPx: 165,
              overflowElements: ["div.hero-banner"],
              clippedElements: ["span.badge"],
              overlappingControls: [],
              brokenMenus: [],
              tinyTargets: [],
              inconsistentRowButtons: [],
              fontScaleCount: 4,
              autofixActive: false,
            },
          },
        };
      }
      return {
        result: {
          value: {
            viewport: { width: currentWidth, height: 900, scrollWidth: currentWidth, scrollHeight: 900 },
            horizontalOverflow: false,
            overflowPx: 0,
            overflowElements: [],
            clippedElements: [],
            overlappingControls: [],
            brokenMenus: [],
            tinyTargets: [],
            inconsistentRowButtons: [],
            fontScaleCount: 4,
            autofixActive: autofixInjected,
          },
        },
      };
    }
    return {};
  });

  registerTools({}, cdp, {
    store: new SnapshotStore(),
    leases: new TabLeases(),
  });

  const res = await TOOLS.get("audit")({ tabId: 1, mode: "auto_fix", persistFix: true });
  assert.equal(res.data.mode, "auto_fix");
  assert.ok(res.data.beforeScore < 100);
  assert.equal(res.data.afterScore, 100);
  assert.ok(res.data.scoreDelta > 0);
  assert.equal(res.data.verifiedFixed, true);
  assert.equal(res.data.persisted, true);
  assert.match(res.data.stylesheetPatch, /div\.hero-banner/);
  assert.match(res.data.gitDiff, /diff --git/);
});

test("T129: audit mode=auto_qa with autoFix=true self-heals responsive layout issues and upgrades QA verdict to PASS", async () => {
  createChromeMock({
    tabs: [{ id: 1, title: "Self-Healing QA App", url: "http://localhost:3000/", active: true, windowId: 1 }],
  });
  let currentWidth = 1440;
  let autofixInjected = false;
  const cdp = new FakeCdp((_tabId, method, params) => {
    if (method === "Emulation.setDeviceMetricsOverride") {
      currentWidth = params.width;
      return {};
    }
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression || "");
      if (expr.includes("window.__oc_autofix_active__ = true")) {
        autofixInjected = true;
        return { result: { value: { injected: true, styleId: "__oc_autofix_css__", sheetRules: 2, length: 200 } } };
      }
      if (expr.includes("window.__oc_autofix_active__ = false")) {
        autofixInjected = false;
        return { result: { value: { cleared: true, styleId: "__oc_autofix_css__" } } };
      }
      if (!autofixInjected && currentWidth === 375) {
        return {
          result: {
            value: {
              horizontalOverflow: true,
              overflowPx: 120,
              overflowElements: ["section.pricing-table"],
              clippedElements: [],
              overlappingControls: [],
              brokenMenus: [],
              tinyTargets: [],
              inconsistentRowButtons: [],
              fontScaleCount: 4,
              issues: [],
              focusableCount: 8,
              deadLinks: [],
              unlabeledInputs: [],
              emptyButtons: [],
              autofixActive: false,
            },
          },
        };
      }
      return {
        result: {
          value: {
            horizontalOverflow: false,
            overflowPx: 0,
            overflowElements: [],
            clippedElements: [],
            overlappingControls: [],
            brokenMenus: [],
            tinyTargets: [],
            inconsistentRowButtons: [],
            fontScaleCount: 4,
            issues: [],
            focusableCount: 8,
            deadLinks: [],
            unlabeledInputs: [],
            emptyButtons: [],
            autofixActive: autofixInjected,
          },
        },
      };
    }
    return {};
  });

  registerTools({}, cdp, {
    store: new SnapshotStore(),
    leases: new TabLeases(),
  });

  const res = await TOOLS.get("audit")({ tabId: 1, mode: "auto_qa", suite: "default_3", autoFix: true });
  assert.equal(res.data.mode, "auto_qa");
  assert.equal(res.data.verdict, "PASS");
  assert.equal(res.data.summary.autoFixed, true);
  assert.equal(res.data.summary.afterResponsiveScore, 100);
  assert.ok(res.data.autoFix);
  assert.match(res.data.gitDiff, /section\.pricing-table/);
});

test("T130: formatAutoFixSummary formats self-healing CSS score delta, injected rules, and git diff for Popup/Dashboard UI", () => {
  const txt = formatAutoFixSummary({
    result: {
      beforeScore: 72,
      afterScore: 100,
      scoreDelta: 28,
      beforeUiScore: 75,
      afterUiScore: 100,
      verifiedFixed: true,
      appliedRulesCount: 2,
      summary: { beforeOverflows: 1, afterOverflows: 0 },
      rules: ["@media (max-width: 375px) { nav.menu { max-width: 100%; } }"],
      gitDiff: "diff --git a/src/styles/opencode-autofix.css b/src/styles/opencode-autofix.css\n+nav.menu { max-width: 100%; }",
    },
  });
  assert.match(txt, /Tự Động Vá Lỗi CSS \(Self-Healing\): 72\/100 → 100\/100 \(\+28\)/);
  assert.match(txt, /ĐẠT 100%/);
  assert.match(txt, /Git Diff Patch/);
});
