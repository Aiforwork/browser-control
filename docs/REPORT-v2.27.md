# OpenCode Browser Control — Phase M (`v2.27.0`) Verification & Release Report

**Version:** `2.27.0`  
**Release Date:** `2026-10-27`  
**Scope:** Tasks `T126`–`T130` (AST & Gzip Headroom Expansion + Autonomous Self-Healing CSS/DOM & Visual Diff AI Auto-Fixer)  

---

## 1. Executive Summary

Phase M (`v2.27.0`) completes both **Hướng 1 (Gzip Headroom Expansion & Ledger Synchronization)** and **Hướng 2 (Autonomous Self-Healing CSS/DOM & Visual Diff AI Auto-Fixer)**:

1. **`lib/*.js` Gzip Headroom Expansion (`T126` — `127.5 KB` → `115.6 KB`)**:
   - Offloaded heavy in-page DOM/QA expressions from `lib/auth.js` (`54.4 KB` → `9.3 KB` raw) into `lib/os-matrix.mjs` while preserving 100% of exports.
   - Reduced `lib/*.js` gzip by **`11.9 KB`** (down to **`115.6 KB / 128.0 KB`**, providing **`12.4 KB` headroom**).
   - Cleaned up all temporary debug `.txt` / `.log` files across `opencode-chrome-extension` and `opencode-chrome-mcp`.
2. **Live CDP CSS Patch Injection & Rollback (`T127` — `emulate { action: "css_patch" | "css_patch_clear" }`)**:
   - `buildCssPatchText` and `buildUnifiedGitDiff` synthesize deduplicated `@media` CSS rules and ready-to-apply unified `git diff` patches (`diff --git a/src/styles/opencode-autofix.css ...`).
   - `applyLiveCssFix` and `rollbackLiveCssFix` inject and remove `<style id="__oc_autofix_css__" data-oc-autofix="true">` directly via CDP `Runtime.evaluate`, with automatic cleanup on `emulate { action: "reset" }`.
3. **4-Stage Closed-Loop Autonomous Self-Healing CSS Engine (`T128` — `audit { mode: "auto_fix" }`)**:
   - Executes: **(1) Before Responsive & UI/UX Audit** → **(2) Live CDP CSS Patch Injection** → **(3) Post-Injection Verification Sweep** → **(4) Persist or Rollback + `stylesheetPatch` & `gitDiff` Export**.
   - Verifies that `beforeScore` (e.g. `70/100` due to mobile horizontal overflow) is healed to `afterScore = 100/100` (`verifiedFixed: true`, `afterOverflows: 0`).
4. **Self-Healing Auto-QA Integration (`T129` — `audit { mode: "auto_qa", autoFix: true }`)**:
   - `audit { mode: "auto_qa" | "responsive" | "os_matrix", autoFix: true }` automatically runs `auditAutoFix`, heals responsive overflows, and upgrades `qaScore` and `verdict` to `PASS`.
5. **Control Center V4.4 & 54 OpenCode Subagents (`T130`)**:
   - Added `#inspect-autofix` (`✦ Auto-Fix CSS (100/100)`) button in `popup.html` / `popup.js`, `formatAutoFixSummary` in `lib/popup-helpers.js`, and `auto_fix` handler in `background.js` and `mcp/src/index.js`.
   - Expanded OpenCode subagents from `52` to `54` (`+css-autofix-engineer`, `+visual-diff-healer`).

---

## 2. Quality Gates & Verification Summary

- **`node scripts/gate.mjs`**: **`12/12 gates passed`**
  - `manifest`: MV3, least privilege (`6` permissions, zero `<all_urls>`), popup + icons
  - `files`: 41 modules present
  - `parse`: 59 JS files parse cleanly
  - `mv3-constraints`: no dynamic `import()` / top-level `await` / `eval`
  - `contract`: 47 tools, 47 mapped actions, 3 views in sync
  - `docs`: README tool count = 47
  - `agents`: 54 OpenCode subagents + registry
  - `skill`: agent skill pack present
  - `size-budget`: **`lib gzip 115.6KB / 128KB`**, raw `369.3KB`, largest `45.7KB`
  - `secrets`: no credentials in shipped code
  - `tests`: **`575 passed`** (`0 failed`)
  - `bridge-security`: origin + token rejection verified against a real bridge
