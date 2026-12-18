# OpenCode Browser Control — Release Verification Report (`v2.20.0`)

- **Version**: `2.20.0`
- **Phase**: Phase F (`T87`–`T92`) — Universal Multi-Algorithm TOTP/HOTP & `otpauth://` URI Parser, Split-Digit OTP Auto-Fill & `"Try Another Way"` Method Switcher, Context-Scored OTP & Magic-Link Extractor (`extract_otp`), 7-Archetype Challenge Solver (`+rotate`, `+text_captcha` / Auto-Math Solver), Multi-App Storage & PWA Audit (`audit { mode: "storage" }`), & Control Center V3.7 (`#inspect-storage`)
- **Live Browser Instance**: `Chrome [oc10f7a8bbd2b8]` (`Extension san sang v2.20.0`)
- **Date**: `2026-10-26`

---

## 1. Executive Summary

All **88/88** roadmap tasks (`T01`–`T92`) are complete (`status: "done"`). Release `v2.20.0` has been verified end-to-end against both automated unit/scenario/gate suites and a live Chrome instance (`oc10f7a8bbd2b8`):

| Verification Suite | Command | Result | Details |
| :--- | :--- | :--- | :--- |
| **Unit & Integration Tests** | `npm test` | **540 / 540 PASS** | Zero failures across all 540 tests (`0` skipped) |
| **Scenario Harness** | `npm run scenario:all` | **24 / 24 PASS** | All 8 scenario suites (`24/24` subtests) pass |
| **12-Gate Quality Check** | `node scripts/gate.mjs` | **12 / 12 PASS** | Syntax, manifest, unit, size budget (`~119.5 KB / 128 KB`), privacy, i18n, scenarios |
| **Live Phase F E2E Suite** | `node test/live/phase-f.mjs` | **4 / 4 PASS** | `otpauth://` SHA-256 8-digit TOTP, `"Try another way"` + 6-box split-digit `totp_fill`, `extract_otp` + magic links, `rotate` + `text_captcha` (auto-math), `audit { mode: "storage" }` |
| **Live UI Dashboard Suite** | `node test/live/ui-dashboard.mjs` | **6 / 6 PASS** | Full-tab `popup.html?view=dashboard`, `#inspect-storage`, `#dismiss-error`, 6 tabs, Dark & Light mode `100/100` A11y score |
| **Live Phase E Suite** | `node test/live/phase-e.mjs` | **3 / 3 PASS** | Fuzzy selector suggestions (`B-17`), `screenshotOnError`, 5-archetype `solveChallenge`, Set-of-Mark (`annotate: true`), `autoScreenshot` |
| **Live Phase D Suite** | `node test/live/phase-d.mjs` | **5 / 5 PASS** | Human pointer/typing/scroll, multi-touch gestures, Turnstile solver + HITL handoff, TOTP + WebAuthn, performance audit |
| **Live Codex Parity Suite** | `node test/live/codex-parity.mjs` | **5 / 5 PASS** | Tab lease/claim/cleanup, held click/key, `select_text`, asset & bot audit, `element_info` |
| **Live Core Features Suite** | `node test/live/features.mjs` | **23 / 23 PASS** | Snapshot, self-healing, network/HAR, cookies/storage, trace/OTLP, visual diff, downloads |
| **Release Artifact Packaging** | `npm run package && npm run release:verify` | **PASS** | `dist/opencode-browser-control-v2.20.0.zip` verified with SHA-256 manifest |

---

## 2. Phase F (`T87`–`T92`) Feature & Live Verification Breakdown

### `T87` — Gzip Size-Budget Compaction
- **Implementation**:
  - Compacted in-page `Runtime.evaluate` string expressions and shared DOM helpers across `lib/auth.js`, `lib/tools-extras.js`, and `lib/tools-actions.js`, reducing total `lib/*.js` gzip size from `126.0 KB` to **`~119.5 KB / 128.0 KB`** (`> 8.5 KB` headroom).

### `T88` — Universal Multi-Algorithm TOTP/HOTP, Split-Digit Auto-Fill & Context-Scored OTP Extractor
- **Implementation**:
  - `parseOtpAuthUri` & `generateTotp` in `lib/auth.js` parse `otpauth://totp/...` and `otpauth://hotp/...` URIs and compute `SHA-1` / `SHA-256` / `SHA-512` `6..8` digit codes with `nextCode`, `issuer`, and `account`.
  - `fillTotpOrMfa` (`emulate { action: "totp_fill" }` and `type { totpSecret / otpAuthUri / recoveryCode }`) supports clicking `"Try another way"` method switchers (`switchToTotp: true`), filling 6-to-8 box split-digit OTP groups (`input[maxlength="1"]`, `[data-input-otp-slot]`), and auto-submitting.
  - `extractOtp` (`emulate { action: "extract_otp" }`) scans page text and console messages, scores 6–8 digit OTP codes by proximity to verification keywords while filtering out years (`2026`), hex colors (`#123456`), and ports (`:8080`), and extracts verification `magicLinks`.
- **Live Chrome E2E (`test/live/phase-f.mjs`)**:
  - `PASS totp_uri_and_split_digit_autofill (62923ms)`: verified 8-digit `SHA-256` `otpauth://` URI generation (`issuer: "GitHub"`, `sha256CodeLen: 8`), `mfa_push` state detection with `switchMethodSelector: "#try-another-way"`, method switching (`switchedMethod: true`), and 6-box split-digit fill (`mode: "split"`, `digitsFilled: 6`, `code: "116205"`).
  - `PASS context_scored_extract_otp_and_magic_links (33277ms)`: verified `bestCode === "849204"`, noise rejection (`2026`, `123456`), and magic link extraction (`https://app.example.com/auth/verify?token=abc123xyz`).

### `T89` — 7-Archetype Challenge Solver (`rotate` & `text_captcha` / Auto-Math Solver)
- **Implementation**:
  - **Archetype 6 (`rotate`)**: Detects `[data-captcha-type="rotate"]`, `.rotate-challenge`, and `.fc-rotate`, computes step delta from `currentAngle` to `targetAngle`, clicks discrete rotation buttons (`stepsClicked`) or sets rotation slider value, and clicks verify.
  - **Archetype 7 (`text_captcha` / Math)**: Detects `[data-captcha-type="text"]` and `[data-captcha-type="math"]`, automatically evaluates deterministic arithmetic expressions (`14 + 5 = ?` -> `"19"`, `autoComputed: true`) or uses `challengeAnswer`, fills the input, and clicks verify.
- **Live Chrome E2E (`test/live/phase-f.mjs`)**:
  - `PASS seven_archetype_rotate_and_math_captcha (42315ms)`: verified `rotate` (`rotateStepsClicked: 3`, `rotateSolved: true`) and `text_captcha` (`mathAnswer: "19"`, `mathAutoComputed: true`, `mathSolved: true`).

### `T90` & `T91` — Multi-App Storage & PWA Audit (`audit { mode: "storage" }`) + Control Center V3.7 (`#inspect-storage`)
- **Implementation**:
  - `auditStorage` in `lib/auth.js` inspects `localStorage` and `sessionStorage` (automatically redacting secret keys and JWT values to `"[REDACTED]"`), `indexedDB.databases()`, `navigator.serviceWorker.getRegistrations()`, `caches.keys()`, and `navigator.storage.estimate()`.
  - Added `#inspect-storage` button in `popup.html`, `popup.js`, `lib/popup-helpers.js` (`formatStorageOtpSummary`), and `background.js`.
- **Live Chrome E2E (`test/live/phase-f.mjs` & `test/live/ui-dashboard.mjs`)**:
  - `PASS storage_and_pwa_audit_with_redaction (37ms)`: verified `localStorageCount: 2`, `accessTokenRedacted: true`, `indexedDbCount: 1`, and `quotaBytes: 10737419032`.
  - `PASS open_dashboard_tab (1598ms)`, `PASS snapshot_discovers_tabs_and_controls (487ms)`, `PASS interact_tabs_and_filters (9393ms)`, `PASS active_tab_inspectors (5996ms)` (`storageOk: true`), `PASS audit_dark_mode_100 (113ms)` (`score: 100`), `PASS audit_light_mode_100 (1040ms)` (`score: 100`).
