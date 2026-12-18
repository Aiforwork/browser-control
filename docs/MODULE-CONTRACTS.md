# Module contracts

Each contract is a hard boundary for one task. Public exports are frozen by
`docs/public-api.json`; full lists live there. This file names the owner, the
allowed dependency direction, the owning tests, and the size ceiling.

Global rules:

- 47 tools, 6 permissions, 637 tests, 13 gate checks.
- Total lib gzip <= **266KB**.
- Do not import upward (feature -> entrypoint/orchestration).
- Do not add a reverse dependency to a facade; re-export instead.
- One task changes one module contract at most.

## `ai/chat`

- Files: `lib/ai/chat.mjs` (facade), `lib/ai/agi.mjs`,
  `lib/ai/chat-turn.mjs`, `lib/ai/chat-history.mjs`, `lib/ai/chat-state.mjs`
- Owner: AI chat/stream
- Public exports: `runUniversalAgiFeatureSkill`, `runAiChatTurn`,
  `runPromptChainLoop`, `getChatHistory`, `clearChatHistory`, `stopAiChat`
- Allowed imports: `../ai-provider.mjs`, `../ai-catalog.mjs`, `./office.mjs`,
  `./automation.mjs`, `./ui.mjs`, `./state.mjs`
- Forbidden: `../../background.js`, `../../popup.js`, `mcp/**`, `lib/tools.js`
- Tests: AI/chat tests through `test/unit/*ai*.test.mjs` and `tools.test.mjs`
- Size: 81.4KB raw / 23.1KB gzip. Split target: chat turn/stream vs AGI dispatch.
- Note: AGI dispatch calls chat and chat calls AGI. Keep them in this module
  until a dependency-injection bridge is designed; do not create a cycle.

## `ai/automation`

- Files: `lib/ai/automation.mjs` (facade), `lib/ai/browser-actions.mjs`,
  `lib/ai/dom-actions.mjs`, `lib/ai/automation-skills.mjs`
- Owner: browser actions + email/captcha/upload/model
- Public exports: `replaceAllContentOnTab`, `inspectPageDomForAgent`,
  `dispatchHumanBezierClick`, `executeBrowserActionsOnTab`,
  `runEmailComposeSkill`, `runCaptchaVerifySkill`, `runFileUploadSkill`,
  `runModelSwitchSkill`
- Allowed imports: `../ai-provider.mjs`, `../human.js`, `./office.mjs`,
  `./state.mjs`
- Forbidden: `./chat.mjs`, `./ui.mjs`
- Tests: `test/unit/tools.test.mjs`, phase/form/action tests
- Size: 57.7KB raw / 15.1KB gzip.

## `ai/office`

- Files: `lib/ai/office.mjs`
- Owner: document/Office/web-read skills
- Public exports: `runWordEditSkill`, `inspectTabOfficeMetadata`,
  `getOfficeChildTargets`, `sendCdpToTargetId`, `editPowerPointOnlineSlides`,
  `editCanvaDesignOnTab`, `runPptCreateSkill`, `runWebReadSkill`
- Allowed imports: `../ai-provider.mjs`
- Forbidden: all other `lib/ai/*`, entrypoints
- Tests: `tools.test.mjs`, Office/web tests
- Size: 37.6KB raw / 11.3KB gzip.

## `ai/ui`

- Files: `lib/ai/ui.mjs` (facade), `lib/ai/ui-models.mjs`,
  `lib/ai/ui-showcase.mjs`, `lib/ai/ui-sidepanel.mjs`
- Owner: side panel, showcase, tab group, dock
- Public exports: `SIDE_PANEL_MODELS`, `getShowcaseInteractiveCards`,
  `runTabGroupSkill`, `runSidePanelDockSkill`
- Allowed imports: `../ai-provider.mjs`, `./state.mjs`
- Forbidden: `./chat.mjs`, `./automation.mjs`, entrypoints
- Tests: AI/UI tests, popup tests
- Size: 51.9KB raw / 13.1KB gzip.

## `ai/state`

- Files: `lib/ai/state.mjs`
- Public exports: `aiState` (`chatHistory`, `uploadedFiles`)
- Allowed imports: none
- Any module may import state; state imports nothing.

## `captcha/challenge`

- Files: `lib/captcha/challenge.mjs`
- Owner: challenge probe/click/capture/solve
- Public exports: `collectBotDetectionExpression`, `probeChallengeGrid`,
  `ensureTabAwake`, `domClickChallengeTarget`, `captureChallengeShot`,
  `executeSolveChallenge`, `injectSomOverlay`, `removeSomOverlay`
- Allowed imports: `../errors.js`, `../util.js`, `../human.js`, `./probe/*`,
  `./solve/*`, `./answer/*`, `../os-matrix/eval.mjs`
- Forbidden: `tools.js`, `background.js`, `ai/**`
- Tests: `test/unit/captcha-2captcha.test.mjs`
- Size: 48.2KB raw / 14.3KB gzip.

## `claude-parity`

- Files: `lib/claude-parity.mjs`, `lib/claude/sanitize.mjs`,
  `lib/claude/session.mjs`, `lib/claude/plan.mjs`, `lib/claude/gif.mjs`
- Owner: Claude/GIF/indicator/injection parity helpers
- Public exports: 24 names, see `docs/public-api.json`
- Allowed imports: `errors.js`, `util.js`, `png.js`, `keyboard.js`, `dom.js`,
  `forms.js`, `ai-studio.mjs` facade
- Forbidden: `tools.js`, `captcha/**`, `os-matrix/**`
- Tests: parity/GIF/injection tests
- Size: 68.4KB raw / 19.3KB gzip. Split target: sanitizers, session images,
  GIF/indicator, emulation adapter.

## `tools`

- Files: `lib/tools.js`, `lib/tools-core.js`, `lib/tools/navigation.js`,
  `lib/tools/inspect.js`, `lib/tools/forms.js`, `lib/tools-actions.js`,
  `lib/tools-extras.js`
- Owner: tool registry and handlers
- Public exports: `TOOLS`, `registerTools`, `te`
- Allowed imports: shared primitives plus feature facades
- Forbidden: `ai/chat.mjs` internals, `captcha/challenge.mjs` internals
- Tests: `test/unit/tools.test.mjs`
- Size: `lib/tools.js` 27.3KB raw / 9.1KB gzip; slices under `lib/tools/`.

## `os-matrix/browser` + `os-matrix/audits`

- Files: `lib/os-matrix/browser.mjs`, `lib/os-matrix/audits.mjs`,
  `lib/os-matrix/eval.mjs`
- Owner: device emulation and audits
- Public exports: see `docs/public-api.json`
- Allowed imports: `../errors.js`, `../util.js`, `../human.js`, `./eval.mjs`
- Forbidden: `../ai/**`, `../captcha/**`, entrypoints
- Tests: `phase-k-responsive-mcp.test.mjs`, `tools.test.mjs`
- Size: 16.6KB + 35.0KB raw. Keep `evalCdp` as the only shared CDP helper.
