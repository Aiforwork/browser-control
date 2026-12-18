# Master Engineering Plan — v2.26.0: Cross-OS Multi-Platform Emulation Matrix & Autonomous QA Tester Engine

## 1. Research Synthesis: Reference Repositories, OS Platforms & QA Systems
- **Playwright (`microsoft/playwright` — `packages/isomorphic/deviceDescriptorsSource.json`) & `@playwright/mcp`**:
  - Canonical device descriptor model (`viewport`, `userAgent`, `deviceScaleFactor`, `isMobile`, `hasTouch`, `defaultBrowserType`) combined with Chromium User-Agent Client Hints (`Emulation.setUserAgentOverride` with `platform` and `userAgentMetadata`: `brands`, `fullVersionList`, `platform`, `platformVersion`, `architecture`, `model`, `mobile`, `bitness`).
- **Responsively App (`responsively-org/responsively-app`) & Sizzy**:
  - Multi-viewport matrix cards, synchronized scroll/click/input mirroring (`sync_mirror`), OS-family filter tabs, and instant side-by-side responsive scorecards.
- **Alternative Mobile, Feature Phone & Linux Desktop OS Ecosystems**:
  - **Desktop OSes**: Windows 11 (`Windows`, `15.0.0`, `x86`), macOS Sequoia (`macOS`, `15.1.0`, `arm`, Retina `2x` + Notch/Menu bar), ChromeOS (`Chrome OS`, `16093.0.0`, `CrOS x86_64`).
  - **Linux Desktop Distros (6)**:
    - **Ubuntu 24.04 LTS** (`Linux`, `Ubuntu/24.04`, `1920×1080`, `1x`, GNOME Yaru font/scrollbar traits)
    - **Linux Mint 22 Cinnamon** (`Linux`, `Linux Mint/22`, `1920×1080`, `1x`)
    - **Fedora Workstation 41** (`Linux`, `Fedora/41`, `1920×1080`, `1.25x` Wayland fractional scaling)
    - **Manjaro Linux KDE/XFCE** (`Linux`, `Manjaro`, `1920×1080`, `1x`)
    - **Elementary OS 8 Pantheon** (`Linux`, `elementary OS/8.0`, `1440×900`, `2x` HiDPI)
    - **Zorin OS 17 Core** (`Linux`, `Zorin OS/17`, `1920×1080`, `1x`)
  - **Mobile & Custom OSes**:
    - **iOS 18 (iPhone 13, iPhone SE, iPhone 15 Pro Max)** & **iPadOS 18 (iPad, iPad Pro 12.9)**: WebKit/Mobile Safari UA tokens + Dynamic Island / Home Indicator safe-area insets (`--oc-safe-area-inset-top: 47px`, `--oc-safe-area-inset-bottom: 34px`).
    - **Android 15 (Pixel 8)**: Stock Chromium Mobile (`412×915 @2.625x`).
    - **OriginOS 4 / 5 (vivo X100 / V2417A)**: `vivoBrowser/18.5.2.1`, `420×933 @3x`.
    - **HarmonyOS 4.2 & HarmonyOS NEXT 5.0 (Huawei Mate 60 Pro)**: `OpenHarmony 5.0; ArkWeb/5.0.0.130 Mobile HuaweiBrowser/5.1.12.351`, `416×900 @3x` + foldable Mate XT `1024×768`.
    - **GrapheneOS (Hardened Pixel 8)**: Privacy-hardened Chromium UA (`412×915 @2.625x`, reduced fingerprint entropy).
    - **LineageOS 21 (Android 14 AOSP)**: `LineageOS/21.0`, `412×915 @2.625x`.
    - **Ubuntu Touch (UBports Lomiri / PinePhone)**: `Ubuntu 20.04 like Android 9; Morph Browser`, `360×720 @2x`.
    - **Sailfish OS 4.6 (Jolla C2 / Xperia)**: `Maemo; Linux; U; Jolla; Sailfish; Mobile; rv:102.0 Gecko/102.0 SailfishBrowser/1.0`, `360×640 @2x`.
    - **KaiOS 3.1 (Smart Feature Phone)**: `Mobile; TCL T435SP; rv:84.0 Gecko/84.0 Firefox/84.0 KAIOS/3.1`, `240×320 @1x`, **non-touch (`touch: false`)**, `inputMode: "dpad"`, 30px SoftKey bar clearance.
  - **Smart TV & 10-Foot Living Room OSes**:
    - **LG webOS Smart TV (`lg_webos_tv`)**: `Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 Chrome/132.0.0.0 Safari/537.36 WebAppManager`, `1920×1080 @1x`, `inputMode: "dpad_10ft"`, `touch: false`.
    - **Hisense VIDAA OS U9 (`hisense_vidaa_tv`)**: `Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 Chrome/120.0.0.0 Odin/120.0 Safari/537.36 VIDAA/9.0(Hisense;SmartTV;FHD;)`, `1920×1080 @1x`, `inputMode: "dpad_10ft"`, `touch: false`.

---

## 2. Multi-Agent & Subagent Orchestration
- Add 2 new permanent OpenCode subagents in `.opencode/agents/` and `agents/registry.json` (bringing total registered subagents to **26**):
  1. `cross-platform-os-engineer`: Owns the 25+ OS/Device descriptor catalog (`lib/os-matrix.mjs`), Client Hints (`Sec-CH-UA-Platform`), safe-area insets, and input-mode traits (`pointer`, `touch`, `dpad`, `dpad_10ft`).
  2. `autonomous-qa-tester`: Owns the end-to-end `auto_qa` engine that replaces manual QA testers by combining Multi-OS Matrix sweep, A11y WCAG AA, UI/UX audit, Performance vitals, Console/Network error gate, Form/Link integrity probe, KaiOS 240×320 keypad audit, and Smart TV 10-foot Spatial D-Pad navigation verification.

---

## 3. Sequential 10-Loop Execution Architecture (`Loop 1` → `Loop 10`)
Strict causality constraint: **Loop $n+1$ prompt is authored ONLY after Loop $n$ finishes execution, captures live screenshot evidence (`active: false, reuse: true`), and extracts empirical findings.**

- **Loop 1**: Baseline Audit of current Extension UI & Device Catalog against the 22+ OS/Platform requirement; identify missing OS presets and author Evolved Prompt for Loop 2.
- **Loop 2**: Implement `lib/os-matrix.mjs` with 25 OS/Device presets across 6 platform families (`Desktop OS`, `Linux Distros`, `iOS/iPadOS`, `Android & Custom Mobile OS`, `Alternative Mobile & KaiOS`, `Smart TV 10-Foot OS`) + CDP User-Agent / Client-Hints / Safe-Area override; verify & capture Loop 2 screenshot.
- **Loop 3**: Upgrade `layoutProbeExpr` & `auditResponsive` to inspect OS-specific & input-mode constraints (`KaiOS 240×320` overflow & D-pad focusability, `Smart TV 1920×1080` 10-foot font legibility $\ge 16\text{px}$ & 4-way D-pad focus rings, mobile safe-area & touch targets); verify & capture Loop 3 screenshot.
- **Loop 4**: Implement the Autonomous QA Tester Engine (`audit` mode `auto_qa` / `os_matrix`) in `lib/os-matrix.mjs` & `lib/tools-extras.js` combining Multi-OS Responsive Sweep + A11y + UI/UX + Performance + Console/Network + Interactive Form/Link/D-Pad Monkey Probe; verify & capture Loop 4 screenshot.
- **Loop 5**: Expose `browser_auto_qa` and `browser_os_matrix` in MCP (`mcp/src/index.js` & `D:\Tools\opencode-chrome-mcp\src\index.js`) and update tool contracts; verify & capture Loop 5 screenshot.
- **Loop 6**: Upgrade the existing Extension UI (`popup.html`, `popup.css`, `popup.js`) in `#panel-tools` with categorized `<optgroup>` OS/Platform selectors (Windows, macOS, ChromeOS, Ubuntu, Mint, Fedora, Manjaro, Elementary, Zorin, iOS, iPadOS, Android, OriginOS, HarmonyOS, HarmonyOS NEXT, GrapheneOS, LineageOS, Ubuntu Touch, Sailfish OS, KaiOS, VIDAA OS, webOS), OS Family Matrix Badges, and **`✦ Auto-QA Tester (Thay thế Tester)`** button; verify & capture Loop 6 screenshot.
- **Loop 7**: Test KaiOS (`240×320` non-touch D-pad) & Smart TV (`webOS` / `VIDAA OS` `1920×1080` 10-foot UI) live emulation + HUD badge showing active OS/Platform & Input Mode; verify & capture Loop 7 screenshot.
- **Loop 8**: Test Linux Distros (`Ubuntu`, `Linux Mint`, `Fedora`, `Manjaro`, `Elementary OS`, `Zorin OS`) & Custom Mobile OSes (`OriginOS`, `HarmonyOS NEXT`, `GrapheneOS`, `LineageOS`, `Ubuntu Touch`, `Sailfish OS`) in the Multi-OS Matrix UI; verify & capture Loop 8 screenshot.
- **Loop 9**: Run full `auto_qa` Autonomous Tester Suite across Popup (`390px`) and 3-Column Dashboard (`1360px`) in Dark & Light themes, fix any visual or responsive edge cases; verify & capture Loop 9 screenshot.
- **Loop 10**: Sync the upgraded Multi-OS + Auto-QA UI to DrawSI (`http://127.0.0.1:5173/?doc=doc_ee6870014fca4475aba3`) via `@drawsi/mcp`, run final `Loop 10` live verification (`100/100` UI/UX & Auto-QA scores), verify all `12/12` gates (`node scripts/gate.mjs`), and build release package `v2.26.0`.
