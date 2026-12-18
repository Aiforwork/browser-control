# AGENTS.md - module ui

## Purpose

Extension control center: popup markup/styles, popup controller, and AI
side-panel adapters that back the UI.

## Owned paths

```text
popup.js
popup.html
popup.css
lib/ai/ui.mjs
lib/popup-helpers.js
test/unit/popup.test.mjs
test/unit/popup-helpers.test.mjs
test/unit/phase-j-uiux-audit.test.mjs
agents/modules/ui/AGENTS.md
```

## Public API (must stay stable)

- `lib/ai/ui.mjs`: `SIDE_PANEL_MODELS`, `getShowcaseInteractiveCards`,
  `runTabGroupSkill`, `runSidePanelDockSkill`
- popup message contracts with `background.js`
- no new DOM ids/classes without a matching test or selector update

## Forbidden

- `lib/ai/chat.mjs`, `lib/ai/automation.mjs` implementation changes
- `lib/captcha/**`, `lib/os-matrix/**`
- `mcp/**`, `manifest.json`
- inline scripts in `popup.html` (MV3 CSP)

## Test

```powershell
node --test test/unit/popup.test.mjs
node --test test/unit/popup-helpers.test.mjs
node --test test/unit/phase-j-uiux-audit.test.mjs
node scripts/gate.mjs
```

## Budget

- **637 tests**, 47 tools, 6 permissions.
- Total lib gzip <= **266KB**.
- `popup.js` 72.5KB raw; split target: tabs/panels vs message wiring.
- Keep popup HTML/CSS changes visually scoped; no full redesign inside a
  refactor task.

## Context pack

Read only:

1. this file
2. `docs/MODULE-CONTRACTS.md` (`ai/ui` section)
3. `popup.js`/`popup.html`/`popup.css` only for the panel being changed
4. the owning popup test
5. `lib/ai/ui.mjs` only if side-panel data changes

Output: plan <= 200 words, files changed, targeted test, gate, screenshot or
DOM evidence for UI changes.
