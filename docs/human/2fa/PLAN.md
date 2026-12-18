# 2FA / MFA / Passkey Hardening Plan (`2fa-guard`)

## 1. Objective

Harden the 2FA / MFA / TOTP / WebAuthn stack (`lib/auth.js`, `lib/os-matrix/audits.mjs`, `lib/tools/navigation.js`) so that real-world two-factor challenges (Google 2-Step Verification, GitHub 2FA, Microsoft Authenticator, Clerk/Radix split-slot OTP, Shadow DOM auth widgets, cross-tab inbox OTPs, and WebAuthn Passkeys) succeed reliably without stealing OS/browser focus or leaking secrets.

## 2. Six Root-Cause Fixes

1. **Trusted CDP Key Dispatch (`isTrusted: true`, `typoRate: 0`)**:
   - Upgrade `fillTotpOrMfa` (`lib/auth.js`) to support dispatching real CDP `Input.dispatchKeyEvent` (`keyDown` + `keyUp` with `text`, `key`, `code`, `windowsVirtualKeyCode`) per digit/character (`useCdpKeys !== false` when CDP `Input.dispatchKeyEvent` is supported, alongside native input value setter + `InputEvent` fallback), handling both auto-advancing and non-auto-advancing split OTP slots (`4..8` inputs).
2. **Async Method Switch Polling (`switchToTotp: true`)**:
   - Decouple clicking the method-switch trigger (*"Try another way"*, *"Use verification code"*, *"Enter a code"*, *"Authenticator app"*) from OTP input lookup. When `switchToTotp: true` clicks a switcher or secondary authenticator option and the OTP field is not yet mounted, poll with bounded backoff (`switchTimeoutMs`, default `2500ms`) until the OTP input renders.
3. **Safe Boundary Rollover (`boundaryStrategy: "wait" | "next"`)**:
   - When `remainingSeconds <= minRemainingSeconds` (default `2s`), support `boundaryStrategy: "wait"` to sleep `(remainingSeconds * 1000) + 120ms` into the fresh 30-second window and recompute `generateTotp` (while keeping `"next"` as the default instant rollover for deterministic timestamp tests).
4. **Open Shadow DOM Traversal for Auth Audit & OTP Fill**:
   - Upgrade `collectAuthStateExpression` (`lib/os-matrix/audits.mjs`) and `fillTotpOrMfa` (`lib/auth.js`) with a deep query helper that pierces open `shadowRoot` trees so Web Component / Clerk / Shoelace OTP inputs are discovered and filled.
5. **`mfa_push` Number-Matching Extraction, Cross-Tab `sourceTabId` Fill & `wait_for({ mfaResolved: true })`**:
   - Extract `pushNumber` (e.g. 2–3 digit number matching challenge on Google Prompt / Microsoft Authenticator) and `availableAlternatives` in `collectAuthStateExpression`.
   - Allow `emulate({ action: "totp_fill", sourceTabId })` to extract the best OTP from a background inbox tab via `extractOtp` and fill the login tab in one step without activating the inbox tab or stealing window focus.
   - Add `wait_for({ mfaResolved: true })` in `lib/tools/navigation.js` to mark the tab lease as `"handoff"` and poll `collectAuthStateExpression()` until `state === "authenticated"` or the MFA challenge clears.
6. **WebAuthn Virtual Authenticator Credential Seeding (`webauthn_add_credential`)**:
   - Extend `handleWebAuthnEmulate` (`lib/auth.js`) with `webauthn_add_credential` (`WebAuthn.addCredential`) and passkey backup flags (`isBackupEligible`, `isBackedUp`) for end-to-end virtual passkey registration and assertion ceremonies.

## 3. Invariants

- **Zero Secret Leakage**: Secrets (`totpSecret`, `otpAuthUri`, `privateKey`) are never written to logs, snapshots, or `bench/2fa-eval.json`.
- **Zero Focus Steal**: No `chrome.windows.update(..., { focused: true })` and no unrequested `Page.bringToFront` during background OTP extraction, TOTP fill, or `wait_for({ mfaResolved: true })`.
- **Zero Public API Drift & Budget Compliance**: Existing module exports in `docs/public-api.json` remain unchanged; `lib/*.js` gzip stays `< 168KB` and total lib gzip stays `< 335KB`.

## 4. Verification Matrix (`test/unit/auth.test.mjs` + `test/live/2fa-eval.mjs`)

| Step | Scenario | Verification |
|---|---|---|
| **Step 1** | Single OTP + RFC 6238 TOTP & Boundary Wait | Valid 6/8-digit SHA-1/SHA-256/SHA-512 code, `boundaryStrategy: "wait"`, `isTrusted: true` |
| **Step 2** | 6-Box Split OTP (Auto-Advance & Manual Slot Advance) | All 6 slots filled accurately with `typoRate: 0` |
| **Step 3** | Async `mfa_push` (`pushNumber: "42"`) -> `switchToTotp: true` -> Delayed OTP Mount | Reads `pushNumber`, clicks *"Try another way"*, waits for async DOM mount, fills TOTP |
| **Step 4** | Cross-Tab Inbox OTP Extraction (`sourceTabId`) + Shadow DOM OTP Input | Extracts OTP from background inbox tab without tab/window focus steal, fills Shadow DOM input |
| **Step 5** | WebAuthn Virtual Passkey Ceremony (`webauthn_enable` + `webauthn_add_credential` + `navigator.credentials.create/get`) | Registers and asserts passkey in real Chromium WebAuthn domain |
| **Step 6** | OOPIF / Subframe 2FA Traversal + QR/Base32 Enrollment (`enroll: true`) + Auto-Retry on Rejected Code (`autoRetryNextWindow: true`) | Discovers 2FA frame via `listFrames` / `Page.getFrameTree` + `Page.createIsolatedWorld`, reveals & extracts Base32/`otpauth://` secret, retries once with `nextCode` when rejected, and captures `backupCodes` |
| **Step 7** | Chained Anti-Bot Challenge + 2FA Login Flow (`executeSolveChallenge` -> `auditAuthState` -> `fillTotpOrMfa`) | Solves pre-login challenge (`checkbox` / `solveChallengeFirst: true`), transitions to `mfa_totp`, fills TOTP with `isTrusted: true`, and reaches `postSubmitState: "authenticated"` |
| **Step 8** | Zero Main-World Footprint (`isolatedWorld: true`) + Pre-Flight Overlay Dismissal (`dismissOverlays: true`) + Remember Device (`rememberDevice: true`) | Evaluates DOM probes inside CDP `Page.createIsolatedWorld` (`__oc_2fa`) with `windowLeaks: 0`, dismisses blocking cookie/modal overlay, checks *"Remember this device"*, and authenticates |
| **Step 9** | Cross-Tab Magic Link Auto-Activation (`followMagicLink: true`) & OAuth Popup Consent Auto-Follow (`followOAuthPopup: true`) | Approves OAuth consent popup (`mode: "oauth_popup"`, `oauthConsentClicked: true`) and follows magic link from inbox tab (`mode: "magic_link"`) to `postSubmitState: "authenticated"` |
| **Step 10** | WebAuthn Passkey Registration (`navigator.credentials.create`) & Portable Keychain (`webauthn_export` / `webauthn_clear` / `webauthn_import`) | Auto-generates P-256 passkey, completes `navigator.credentials.create` in background tab, exports credentials, clears virtual authenticator, re-imports credentials, and verifies `navigator.credentials.get` assertion (`sigBytes > 32`) |
