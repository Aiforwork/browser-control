# 2FA / MFA / Passkey Hardening Report (`2fa-guard`)

## 1. Summary

Implemented and live-verified the 6 root-cause fixes for 2FA / TOTP / MFA / WebAuthn (`2fa-guard` lane):

1. **Trusted CDP Key Dispatch (`isTrusted: true`, `typoRate: 0`)** in [`fillTotpOrMfa`](../../lib/auth.js):
   - Enables `Emulation.setFocusEmulationEnabled({ enabled: true })`, focuses the target input (including slot `0` *after* focus emulation is enabled so the first digit is never dropped in background tabs), and dispatches real CDP `Input.dispatchKeyEvent` (`keyDown` + `keyUp` with `Digit0..9` / `KeyA..Z`) per character.
   - Handles hybrid split OTP components (`4..8` slots) where some slots auto-advance focus and others require explicit focus progression.
2. **Async Method Switch Polling (`switchToTotp: true`)** in [`fillTotpOrMfa`](../../lib/auth.js):
   - Clicks *"Try another way"* / *"Use verification code"* / *"Authenticator app"* and polls with bounded backoff (`switchTimeoutMs`, default `2500ms`) until the delayed OTP input renders in the DOM, preserving `switchedMethod: true`.
3. **Safe Boundary Rollover (`boundaryStrategy: "wait" | "next"`)** in [`fillTotpOrMfa`](../../lib/auth.js):
   - Supports `boundaryStrategy: "wait"` when `remainingSeconds <= minRemainingSeconds` (sleeping `(remainingSeconds * 1000) + 120ms` into the fresh 30-second window and recomputing `generateTotp`) while keeping `"next"` as the non-blocking default.
4. **Open Shadow DOM Traversal (`inShadowDom: true`)** in [`collectAuthStateExpression`](../../lib/os-matrix/audits.mjs) and [`fillTotpOrMfa`](../../lib/auth.js):
   - Pierces open `shadowRoot` trees to audit and fill OTP inputs embedded inside Web Components / Shadow DOM hosts.
5. **`mfa_push` Number-Matching Extraction, Cross-Tab `sourceTabId` Fill & `wait_for({ mfaResolved: true })`**:
   - Extracts `pushNumber` (e.g. `"42"`) and `availableAlternatives` (`["totp", "sms", "backup_code", "passkey"]`) in [`collectAuthStateExpression`](../../lib/os-matrix/audits.mjs).
   - Supports `emulate({ action: "totp_fill", sourceTabId })` via [`extractOtp`](../../lib/os-matrix/audits.mjs) to extract the highest-ranked OTP from a background inbox tab and fill the login tab in a single call without switching active tabs or stealing window focus.
   - Adds `wait_for({ mfaResolved: true })` in [`registerWaitFor`](../../lib/tools/navigation.js), marking the tab lease as `"handoff"` without calling `chrome.windows.update({ focused: true })`.
6. **WebAuthn Virtual Passkey Seeding & Background Assertion** in [`handleWebAuthnEmulate`](../../lib/auth.js):
   - Adds `webauthn_add_credential` (`WebAuthn.addCredential`), `webauthn_set_uv` (`WebAuthn.setUserVerified`), passkey backup flags (`isBackupEligible`, `isBackedUp`), and resets `Emulation.setFocusEmulationEnabled` (`false` -> `true`) across navigations so background passkey assertions (`navigator.credentials.get`) succeed with `signCount` verification and zero OS window focus steal.

## 2. Live Browser Evidence (`bench/2fa-eval.json`)

Executed against live Chrome (`v2.41.0`, browser `oc0d0c50c63d2d`) via `node test/live/2fa-eval.mjs --json bench/2fa-eval.json`:

| Step | Action | Status | Duration | Observed Evidence |
|---|---|---|---|---|
| `S1-single-otp-trusted-cdp-and-boundary-wait` | `fillTotpOrMfa` | **PASS** | `3478ms` | `observed: "263420"`, `trustedKeydowns: 6`, `waitedBoundaryMs: 1120` |
| `S2-split-6box-hybrid-auto-and-manual-advance` | `fillTotpOrMfa` | **PASS** | `1169ms` | `observed: "017492"`, `trustedKeydowns: 6`, `autoAdvances: 2`, `submitted: true` |
| `S3-mfa-push-number-challenge-and-async-switch-to-totp` | `auditAuthState+fillTotpOrMfa` | **PASS** | `1561ms` | `pushNumber: "42"`, `switchedMethod: true`, `trustedKeys: true`, `observed: "authenticated"` |
| `S4-cross-tab-inbox-extract-and-shadow-dom-fill-no-focus-steal` | `extractOtp+fillTotpOrMfa` | **PASS** | `2506ms` | `observed: "604918"`, `inShadowDom: true`, `trustedKeydowns: 6` |
| `S5-live-webauthn-virtual-passkey-ceremony` | `handleWebAuthnEmulate` | **PASS** | `910ms` | `sigBytes: 72`, `signCountAfter: 2`, background passkey assertion verified |
| `S6-oopif-iframe-2fa-and-totp-enroll-auto-retry` | `auditAuthState+fillTotpOrMfa(enroll+oopif+retry)` | **PASS** | `3318ms` | `inOopif: true`, `secretEnrolled: true`, `retriedNextWindow: true`, `backupCodes: ["f1a2-b3c4", "d5e6-f7a8"]` |
| `S7-captcha-plus-2fa-chained-login-flow` | `executeSolveChallenge+auditAuthState+fillTotpOrMfa` | **PASS** | `1630ms` | `captchaArchetype: "checkbox"`, `authStateAfterCaptcha: "mfa_totp"`, `postSubmitState: "authenticated"` |
| `S8-isolated-world-zero-main-world-leak-and-remember-device` | `auditAuthState+fillTotpOrMfa(isolated+remember+overlay)` | **PASS** | `1252ms` | `isolatedWorld: true`, `windowLeaks: 0`, `overlayDismissed: true`, `rememberDeviceChecked: true` |
| `S9-magic-link-and-oauth-popup-auto-follow` | `fillTotpOrMfa(followMagicLink+followOAuthPopup)` | **PASS** | `3727ms` | `magicLinkFollowed`, `oauthPopupTabId: 1725246241`, `oauthConsentClicked: true`, `observed: "authenticated"` |
| `S10-webauthn-passkey-registration-and-export-reimport` | `handleWebAuthnEmulate(create+export+clear+import+assert)` | **PASS** | `1224ms` | `exportedCount: 1`, `importedCount: 1`, `sigBytes: 71`, portable passkey keychain verified |

## 3. Unit & Gate Verification

- `node --test test/unit/auth.test.mjs`: **8/8 PASS**
- `node --test test/unit/mcp-human-tools.test.mjs`: **9/9 PASS** (`chrome_page` 2FA/MFA/TOTP/WebAuthn Wave 1–4 schema synced)
- `node test/live/2fa-eval.mjs --json bench/2fa-eval.json`: **10/10 PASS**
- `node scripts/program-guard.mjs --self-test`: **17/17 PASS**
- `node scripts/gate.mjs`: **13/13 gates PASS**
