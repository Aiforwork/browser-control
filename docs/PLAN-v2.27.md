# Master Engineering Plan — v2.27.0: Phase M Autonomous Self-Healing CSS/DOM & Gzip Headroom Expansion

## 1. Objectives (Hướng 1 & Hướng 2)

1. **Hướng 1 — AST & Module Offload Gzip Optimization (`T126`)**:
   - Offload heavy in-page evaluation strings and audit helpers (`collectBotDetectionExpression`, `collectAuthStateExpression`, `auditAuthState`, `extractOtp`, `auditStorage`, `auditPerformance`, `executeSolveChallenge`, `injectSomOverlay`, `removeSomOverlay`, `auditDiagnostics`, `layoutProbeExpr`, `auditUiUx`) from `lib/auth.js` (`54.4 KB` raw / `18.1 KB` gzip) into `lib/os-matrix.mjs` while re-exporting 100% of symbols from `lib/auth.js`.
   - Reduce `lib/*.js` gzip from `127.5 KB` down to `< 118 KB` (achieved **`115.6 KB`**, creating **`12.4 KB` headroom** below the `128 KB` MV3 ceiling).
   - Synchronize `T111–T130` in `agents/tasks.json`, generate `docs/REPORT-v2.26.md`, `docs/REPORT-v2.27.md`, and `docs/REPORT.md` via `scripts/orchestrator.mjs report`, and clean up all temporary `.txt`/`.log` debug artifacts.

2. **Hướng 2 — Phase M Autonomous Self-Healing CSS/DOM & Visual Diff AI Auto-Fixer (`T127–T130`)**:
   - **Live CDP CSS Patch Injection & Rollback (`T127`)**:
     - `buildCssPatchText(cssFixes, extraCss)` & `buildUnifiedGitDiff(stylesheetPatch, targetFile)`.
     - `emulate { action: "css_patch" | "css_patch_clear" }` (`chrome_page { action: "emulate_css_patch" | "emulate_css_patch_clear" }`) injects `<style id="__oc_autofix_css__" data-oc-autofix="true">` directly into the live DOM via CDP and supports instant rollback.
   - **4-Stage Closed-Loop Autonomous Self-Healing CSS Fixer (`T128` — `audit { mode: "auto_fix" }`)**:
     - **Stage 1 (Before Audit)**: Runs multi-viewport `auditResponsive` + `auditUiUx` after clearing any prior patch to capture baseline `beforeScore`, `beforeUiScore`, and `beforeOverflows`.
     - **Stage 2 (Synthesize & Live-Inject CSS Patch)**: Deduplicates `@media` rules for `HORIZONTAL_OVERFLOW`, `ELEMENT_OVERLAP`, `BROKEN_MENU`, `CLIPPED_TEXT`, `TINY_TOUCH_TARGET`, and `DISTORTED_IMAGE` and injects `#__oc_autofix_css__`.
     - **Stage 3 (Post-Injection Verification Sweep)**: Re-runs `auditResponsive` + `auditUiUx` with live patch active, confirming `afterScore = 100/100`, `afterOverflows = 0`, and `verifiedFixed = true`.
     - **Stage 4 (Persist or Rollback + Patch Export)**: Keeps the live CSS fix active (`persistFix: true` by default) or rolls back on dry-run (`persistFix: false`), returning `stylesheetPatch` and unified `gitDiff`.
   - **Self-Healing Auto-QA Integration (`T129`)**:
     - `audit { mode: "auto_qa" | "responsive" | "os_matrix", autoFix: true }` automatically invokes `auditAutoFix`, heals layout defects in-place, and upgrades the QA verdict to `PASS`.
   - **Control Center V4.4 & 54 OpenCode Subagents (`T130`)**:
     - Added `#inspect-autofix` (`✦ Auto-Fix CSS (100/100)`) hero button in `popup.html` / `popup.js`, `formatAutoFixSummary` in `lib/popup-helpers.js`, and `autofix` / `heal` shortcut in Command Palette (`Ctrl+K`).
     - Added 2 new OpenCode subagents: `css-autofix-engineer` and `visual-diff-healer` (`54` total subagents).
