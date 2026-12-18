// Device presets + emulation (T5a).
import { E, ToolError } from "../errors.js";
import { num, bool } from "../util.js";
const te = (c, m, o) => new ToolError(c, m, o);
const CH_DK = " AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36";
const SF_IOS = " AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";

export const OS_DP = [
  ["laptop", "Laptop HD (Windows 11)", 1366, 768, 1, 0, "windows", "desktop_os", "Windows", "pointer", `Mozilla/5.0 (Windows NT 10.0; Win64; x64)${CH_DK}`, [0, 0, 0, 0]],
  ["desktop", "Desktop WXGA+ (Windows 11)", 1440, 900, 1, 0, "windows", "desktop_os", "Windows", "pointer", `Mozilla/5.0 (Windows NT 10.0; Win64; x64)${CH_DK}`, [0, 0, 0, 0]],
  ["desktop_fhd", "Full HD Desktop (Windows 11)", 1920, 1080, 1, 0, "windows", "desktop_os", "Windows", "pointer", `Mozilla/5.0 (Windows NT 10.0; Win64; x64)${CH_DK} Edg/132.0.0.0`, [0, 0, 0, 0]],
  ["win11_desktop", "Windows 11 Desktop", 1440, 900, 1, 0, "windows", "desktop_os", "Windows", "pointer", `Mozilla/5.0 (Windows NT 10.0; Win64; x64)${CH_DK} Edg/132.0.0.0`, [0, 0, 0, 0]],
  ["macos_sequoia", "macOS Sequoia (MacBook Pro 14)", 1512, 982, 2, 0, "macos", "desktop_os", "macOS", "pointer", "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_1) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15", [32, 0, 0, 0]],
  ["imac_sequoia", "iMac 24 4.5K (macOS Sequoia)", 2048, 1152, 2, 0, "macos", "desktop_os", "macOS", "pointer", `Mozilla/5.0 (Macintosh; Intel Mac OS X 15_1)${CH_DK}`, [0, 0, 0, 0]],
  ["chromeos", "ChromeOS Chromebook Plus", 1366, 768, 1, 0, "chromeos", "desktop_os", "Chrome OS", "pointer", `Mozilla/5.0 (X11; CrOS x86_64 16093.0.0)${CH_DK}`, [0, 0, 0, 0]],
  ["linux_ubuntu", "Ubuntu 24.04 LTS (GNOME)", 1920, 1080, 1, 0, "ubuntu", "linux_distro", "Linux", "pointer", `Mozilla/5.0 (X11; Ubuntu; Linux x86_64)${CH_DK}`, [0, 0, 0, 0]],
  ["linux_mint", "Linux Mint 22 (Cinnamon)", 1920, 1080, 1, 0, "linux_mint", "linux_distro", "Linux", "pointer", `Mozilla/5.0 (X11; Linux x86_64; Linux Mint/22)${CH_DK}`, [0, 0, 0, 0]],
  ["linux_fedora", "Fedora Workstation 41 (Wayland)", 1920, 1080, 1.25, 0, "fedora", "linux_distro", "Linux", "pointer", `Mozilla/5.0 (X11; Fedora; Linux x86_64)${CH_DK}`, [0, 0, 0, 0]],
  ["linux_manjaro", "Manjaro Linux (KDE Plasma)", 1920, 1080, 1, 0, "manjaro", "linux_distro", "Linux", "pointer", `Mozilla/5.0 (X11; Manjaro; Linux x86_64)${CH_DK}`, [0, 0, 0, 0]],
  ["linux_elementary", "Elementary OS 8 (Pantheon)", 1440, 900, 2, 0, "elementary_os", "linux_distro", "Linux", "pointer", "Mozilla/5.0 (X11; elementary OS 8.0; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15", [0, 0, 0, 0]],
  ["linux_zorin", "Zorin OS 17 Core", 1920, 1080, 1, 0, "zorin_os", "linux_distro", "Linux", "pointer", `Mozilla/5.0 (X11; Zorin OS 17; Linux x86_64)${CH_DK}`, [0, 0, 0, 0]],
  ["iphone_se", "iPhone SE (iOS 18)", 375, 667, 2, 1, "ios", "apple_mobile", "iOS", "touch", `Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)${SF_IOS}`, [20, 0, 0, 0]],
  ["iphone_13", "iPhone 13 (iOS 18)", 375, 812, 3, 1, "ios", "apple_mobile", "iOS", "touch", `Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)${SF_IOS}`, [47, 0, 34, 0]],
  ["iphone_15_pro_max", "iPhone 15 Pro Max (iOS 18)", 430, 932, 3, 1, "ios", "apple_mobile", "iOS", "touch", `Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)${SF_IOS}`, [59, 0, 34, 0]],
  ["ipad", "iPad Air (iPadOS 18)", 768, 1024, 2, 2, "ipados", "apple_mobile", "iPadOS", "touch", `Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X)${SF_IOS}`, [24, 0, 20, 0]],
  ["ipad_pro", "iPad Pro 12.9 (iPadOS 18)", 1024, 1366, 2, 2, "ipados", "apple_mobile", "iPadOS", "touch", `Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X)${SF_IOS}`, [24, 0, 20, 0]],
  ["pixel_8", "Pixel 8 (Android 15)", 412, 915, 2.625, 1, "android", "android_custom", "Android", "touch", "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Mobile Safari/537.36", [28, 0, 16, 0]],
  ["vivo_v2417a", "Vivo V2417A / X100 (OriginOS 4)", 420, 933, 3, 1, "originos", "android_custom", "Android", "touch", "Mozilla/5.0 (Linux; Android 14; V2417A Build/UP1A.231005.007; OriginOS 4) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36 vivoBrowser/18.5.2.1", [32, 0, 16, 0]],
  ["harmonyos", "Huawei Mate 60 (HarmonyOS 4.2)", 416, 900, 3, 1, "harmonyos", "android_custom", "HarmonyOS", "touch", "Mozilla/5.0 (Linux; Android 12; HarmonyOS; ALN-AL00; HMSCore 6.13.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 HuaweiBrowser/15.0.4.312 Mobile Safari/537.36", [36, 0, 18, 0]],
  ["harmonyos_next", "Huawei Mate 70 (HarmonyOS NEXT 5.0)", 416, 900, 3, 1, "harmonyos_next", "android_custom", "OpenHarmony", "touch", `Mozilla/5.0 (Phone; OpenHarmony 5.0)${CH_DK} ArkWeb/5.0.0.130 Mobile HuaweiBrowser/5.1.12.351`, [36, 0, 20, 0]],
  ["grapheneos", "GrapheneOS (Hardened Pixel 8)", 412, 915, 2.625, 1, "grapheneos", "alt_mobile_os", "Android", "touch", "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Mobile Safari/537.36 Vanadium/132.0.0.0", [28, 0, 16, 0]],
  ["lineageos", "LineageOS 21 (Android 14 AOSP)", 412, 915, 2.625, 1, "lineageos", "alt_mobile_os", "Android", "touch", "Mozilla/5.0 (Linux; Android 14; LineageOS 21) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Mobile Safari/537.36", [28, 0, 16, 0]],
  ["ubuntu_touch", "Ubuntu Touch (UBports PinePhone)", 360, 720, 2, 1, "ubuntu_touch", "alt_mobile_os", "Ubuntu Touch", "touch", "Mozilla/5.0 (Linux; Ubuntu 20.04 like Android 9) AppleWebKit/537.36 Chromium/120.0.0.0 Mobile Safari/537.36 Morph/1.1", [24, 0, 12, 0]],
  ["sailfish_os", "Sailfish OS 4.6 (Jolla C2)", 360, 640, 2, 1, "sailfish_os", "alt_mobile_os", "Sailfish OS", "touch", "Mozilla/5.0 (Maemo; Linux; U; Jolla; Sailfish; Mobile; rv:102.0) Gecko/102.0 Firefox/102.0 SailfishBrowser/1.0 like Safari/538.1", [24, 0, 12, 0]],
  ["kaios", "KaiOS 3.1 Feature Phone (Keypad)", 240, 320, 1, 3, "kaios", "feature_phone_os", "KaiOS", "dpad", "Mozilla/5.0 (Mobile; TCL T435SP; rv:84.0) Gecko/84.0 Firefox/84.0 KAIOS/3.1", [0, 0, 30, 0]],
  ["lg_webos_tv", "LG webOS Smart TV (10-Foot UI)", 1920, 1080, 1, 4, "webos", "smart_tv_os", "webOS", "dpad_10ft", `Mozilla/5.0 (Web0S; Linux/SmartTV)${CH_DK} WebAppManager`, [36, 48, 36, 48]],
  ["hisense_vidaa_tv", "Hisense VIDAA OS U9 TV (10-Foot UI)", 1920, 1080, 1, 4, "vidaa_os", "smart_tv_os", "VIDAA", "dpad_10ft", "Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Odin/120.0 Safari/537.36 Model/VIDAA-NT72690 VIDAA/9.0(Hisense;SmartTV;FHD;)", [36, 48, 36, 48]],
];

const CAT_MAP = { 0: "desktop", 1: "mobile", 2: "tablet", 3: "feature_phone", 4: "tv" };

export const DEVICE_PRESETS = Object.freeze(
  Object.fromEntries(
    OS_DP.map(([id, label, width, height, deviceScaleFactor, c, os, osFamily, uaPlatform, inputMode, userAgent, sa]) => [
      id,
      Object.freeze({
        id, label, width, height, deviceScaleFactor,
        mobile: c === 1 || c === 2 || c === 3,
        touch: c === 1 || c === 2,
        category: CAT_MAP[c] || "desktop",
        os, osFamily, uaPlatform, inputMode, userAgent,
        safeArea: Object.freeze({ top: sa?.[0] ?? 0, right: sa?.[1] ?? 0, bottom: sa?.[2] ?? 0, left: sa?.[3] ?? 0 }),
      }),
    ]),
  ),
);

export const DEVICE_SUITES = Object.freeze({
  default_3: ["iphone_13", "ipad", "desktop"],
  mobile_suite: ["iphone_se", "iphone_13", "vivo_v2417a", "iphone_15_pro_max", "harmonyos_next"],
  full_matrix: ["iphone_se", "iphone_13", "vivo_v2417a", "ipad", "laptop", "desktop", "desktop_fhd"],
  linux_suite: ["linux_ubuntu", "linux_mint", "linux_fedora", "linux_manjaro", "linux_elementary", "linux_zorin"],
  alt_mobile_suite: ["vivo_v2417a", "harmonyos", "harmonyos_next", "grapheneos", "lineageos", "ubuntu_touch", "sailfish_os", "kaios"],
  tv_suite: ["lg_webos_tv", "hisense_vidaa_tv"],
  os_matrix: ["win11_desktop", "macos_sequoia", "chromeos", "linux_ubuntu", "linux_fedora", "iphone_15_pro_max", "ipad", "pixel_8", "vivo_v2417a", "harmonyos_next", "grapheneos", "ubuntu_touch", "sailfish_os", "kaios", "lg_webos_tv", "hisense_vidaa_tv"],
  all_platforms: OS_DP.map((d) => d[0]),
});

export const ALIAS_DEV = Object.freeze({
  mobile: "iphone_13", iphone: "iphone_13", iphone13: "iphone_13", iphone15: "iphone_15_pro_max",
  ios: "iphone_15_pro_max", ipados: "ipad", android: "pixel_8", pixel: "pixel_8",
  vivo: "vivo_v2417a", originos: "vivo_v2417a", harmony: "harmonyos", openharmony: "harmonyos_next",
  harmony_next: "harmonyos_next", graphene: "grapheneos", lineage: "lineageos", ubports: "ubuntu_touch",
  sailfish: "sailfish_os", feature_phone: "kaios", webos: "lg_webos_tv", vidaa: "hisense_vidaa_tv",
  vidaa_os: "hisense_vidaa_tv", tv: "lg_webos_tv", smart_tv: "lg_webos_tv", windows: "win11_desktop",
  windown: "win11_desktop", macos: "macos_sequoia", mac: "macos_sequoia", imac: "imac_sequoia",
  chrome_os: "chromeos", ubuntu: "linux_ubuntu", mint: "linux_mint", fedora: "linux_fedora",
  manjaro: "linux_manjaro", elementary: "linux_elementary", elementary_os: "linux_elementary",
  zorin: "linux_zorin", zorin_os: "linux_zorin", linux: "linux_ubuntu", tablet: "ipad",
  desktop_1440: "desktop", fhd: "desktop_fhd",
});

export function resolveDevicePreset(spec, landscape = false) {
  if (spec && typeof spec === "object") {
    const w = Math.max(200, num(spec.width, 375)), h = Math.max(200, num(spec.height, 812));
    const mob = bool(spec.mobile, w <= 1024), ls = bool(spec.landscape, landscape);
    const id = String(spec.id || spec.device || spec.name || `${w}x${h}`);
    const inputMode = String(spec.inputMode || (mob ? "touch" : "pointer"));
    return {
      id, label: String(spec.label || spec.name || id),
      width: ls && w < h ? h : w, height: ls && w < h ? w : h,
      deviceScaleFactor: Math.max(1, num(spec.deviceScaleFactor, mob ? 2 : 1)),
      mobile: mob, touch: bool(spec.touch, inputMode === "touch"),
      category: String(spec.category || (mob ? (Math.min(w, h) >= 700 ? "tablet" : "mobile") : "desktop")),
      os: String(spec.os || (mob ? "android" : "windows")),
      osFamily: String(spec.osFamily || (mob ? "android_custom" : "desktop_os")),
      uaPlatform: String(spec.uaPlatform || (mob ? "Android" : "Windows")),
      inputMode, userAgent: String(spec.userAgent || ""),
      safeArea: spec.safeArea || { top: 0, right: 0, bottom: 0, left: 0 },
      landscape: ls,
    };
  }
  const k = String(spec || "iphone_13").trim().toLowerCase().replace(/[\s-]+/g, "_");
  const p = DEVICE_PRESETS[ALIAS_DEV[k] || k];
  if (!p) throw te(E.BAD_ARGS, `device preset: ${spec}`);
  const ls = Boolean(landscape);
  const sw = ls && p.width < p.height && p.category !== "tv" && p.category !== "desktop";
  return { ...p, width: sw ? p.height : p.width, height: sw ? p.width : p.height, landscape: ls };
}

export async function applyOsDeviceEmulation(cdp, tabId, preset, { sessionId = null } = {}) {
  const id = Number(tabId), u = (m, p = {}) => cdp.send(id, m, p, { sessionId });
  await u("Emulation.setDeviceMetricsOverride", {
    width: preset.width, height: preset.height, deviceScaleFactor: preset.deviceScaleFactor,
    mobile: Boolean(preset.mobile),
    ...(preset.landscape ? { screenOrientation: { type: "landscapePrimary", angle: 90 } } : {}),
  });
  await u("Emulation.setTouchEmulationEnabled", { enabled: Boolean(preset.touch), maxTouchPoints: preset.touch ? 5 : 0 }).catch(() => {});
  if (preset.userAgent) {
    await u("Emulation.setUserAgentOverride", {
      userAgent: preset.userAgent, platform: preset.uaPlatform || "Linux",
      userAgentMetadata: {
        brands: [{ brand: "Chromium", version: "132" }, { brand: preset.os || "Browser", version: "132" }],
        fullVersionList: [{ brand: "Chromium", version: "132.0.0.0" }, { brand: preset.os || "Browser", version: "132.0.0.0" }],
        platform: preset.uaPlatform || "Linux", platformVersion: "15.0.0",
        architecture: preset.mobile ? "arm" : "x86", model: preset.label || preset.id,
        mobile: Boolean(preset.mobile), bitness: "64",
      },
    }).catch(() => {});
  }
  const sa = preset.safeArea || { top: 0, right: 0, bottom: 0, left: 0 };
  await u("Runtime.evaluate", {
    expression: `(()=>{const d=document.documentElement;if(!d)return;d.setAttribute('data-oc-os',${JSON.stringify(preset.os || "generic")});d.setAttribute('data-oc-platform',${JSON.stringify(preset.uaPlatform || "generic")});d.setAttribute('data-oc-input-mode',${JSON.stringify(preset.inputMode || "pointer")});d.style.setProperty('--oc-safe-area-inset-top','${sa.top || 0}px');d.style.setProperty('--oc-safe-area-inset-bottom','${sa.bottom || 0}px');})()`,
    returnByValue: true,
  }).catch(() => {});
}

export async function clearOsDeviceEmulation(cdp, tabId, { sessionId = null } = {}) {
  const id = Number(tabId), u = (m, p = {}) => cdp.send(id, m, p, { sessionId }).catch(() => {});
  await u("Emulation.clearDeviceMetricsOverride", {});
  await u("Emulation.setTouchEmulationEnabled", { enabled: false });
  await u("Runtime.evaluate", {
    expression: `(()=>{const d=document.documentElement;if(!d)return;d.removeAttribute('data-oc-os');d.removeAttribute('data-oc-platform');d.removeAttribute('data-oc-input-mode');})()`,
    returnByValue: true,
  });
}

export function platformProbeExpr(vp) {
  const mode = String(vp.inputMode || "pointer"), w = Number(vp.width) || 375, h = Number(vp.height) || 812;
  return `(()=>{const mode=${JSON.stringify(mode)},W=${w},H=${h},issues=[],qa=s=>Array.from(document.querySelectorAll(s)),vis=el=>{const r=el.getBoundingClientRect?.();if(!r||r.width<=0||r.height<=0)return null;const cs=getComputedStyle(el);return cs.display==='none'||cs.visibility==='hidden'||Number(cs.opacity||1)===0?null:{r,cs};};const ctrls=qa('a[href],button,input:not([type="hidden"]),select,textarea,[role="button"],[tabindex]:not([tabindex="-1"])');let focusableCount=0,unfocusableCount=0,smallTvFontCount=0,dpadClippedCount=0;for(const el of ctrls.slice(0,120)){const v=vis(el);if(!v)continue;const canFocus=el.tabIndex>=0||['A','BUTTON','INPUT','SELECT','TEXTAREA'].includes(el.tagName);if(canFocus)focusableCount++;else unfocusableCount++;if(mode==='dpad'&&v.r.width>W){dpadClippedCount++;issues.push({code:'KAIOS_CONTROL_OVERFLOW',severity:'high',selector:el.id?'#'+el.id:el.tagName.toLowerCase()});}if(mode==='dpad_10ft'){const fs=parseFloat(v.cs.fontSize)||16;if(fs<14){smallTvFontCount++;if(smallTvFontCount<=4)issues.push({code:'TV_10FT_SMALL_FONT',severity:'medium',selector:el.id?'#'+el.id:el.tagName.toLowerCase(),fontSize:fs});}}}return{inputMode:mode,interactiveCount:ctrls.length,focusableCount,unfocusableCount,smallTvFontCount,dpadClippedCount,dpadReady:mode.startsWith('dpad')?focusableCount>0&&dpadClippedCount===0:true,tvLegible:mode==='dpad_10ft'?smallTvFontCount===0:true,platformIssues:issues};})()`;
}

export function monkeyInteractiveProbeExpr() {
  return `(()=>{const qa=s=>Array.from(document.querySelectorAll(s)),vis=el=>{const r=el.getBoundingClientRect?.();if(!r||r.width<=0||r.height<=0)return false;const cs=getComputedStyle(el);return cs.display!=='none'&&cs.visibility!=='hidden';};const links=qa('a'),deadLinks=[],validLinks=[];for(const a of links.slice(0,150)){if(!vis(a))continue;const hr=String(a.getAttribute('href')||'').trim();if(!hr||hr==='#'||/^javascript:\\s*(void\\(0\\)|;)?$/i.test(hr)){if(!a.getAttribute('role')&&!a.onclick)deadLinks.push(a.id?'#'+a.id:(a.innerText||'a').trim().slice(0,32));}else validLinks.push(hr.slice(0,120));}const forms=qa('form'),inputs=qa('input:not([type="hidden"]),select,textarea').filter(vis),unlabeledInputs=[];for(const inp of inputs.slice(0,80)){const hasName=Boolean(inp.getAttribute('aria-label')||inp.getAttribute('aria-labelledby')||inp.getAttribute('placeholder')||inp.getAttribute('title')||(inp.labels&&inp.labels.length)||inp.type==='submit'||inp.type==='button');if(!hasName)unlabeledInputs.push(inp.id?'#'+inp.id:inp.name||inp.tagName.toLowerCase());}const buttons=qa('button,[role="button"],input[type="button"],input[type="submit"]').filter(vis),emptyButtons=[];for(const b of buttons.slice(0,100)){const txt=String(b.innerText||b.value||b.getAttribute('aria-label')||b.getAttribute('title')||'').trim();const hasSvg=Boolean(b.querySelector('svg,img'));if(!txt&&!hasSvg)emptyButtons.push(b.id?'#'+b.id:b.tagName.toLowerCase());}const focusables=qa('a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])').filter(vis);return{linksScanned:links.length,validLinksCount:validLinks.length,deadLinks:deadLinks.slice(0,15),formsCount:forms.length,inputsScanned:inputs.length,unlabeledInputs:unlabeledInputs.slice(0,15),buttonsScanned:buttons.length,emptyButtons:emptyButtons.slice(0,15),focusableControlsCount:focusables.length,dpadSpatialTraversalReady:focusables.length>0};})()`;
}

