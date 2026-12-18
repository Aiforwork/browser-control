# REPORT - v2.30.0 M02/M03 release integrity

Date: 2026-10-28
Branch: `feat/m02-m03-release-integrity`
Scope: T151 - make the M02/M03 work commit-ready, package-verifiable, and live-tested.

## What changed

- Moved `lib/perception.mjs` to `test/helpers/perception.mjs`. It is test-only and is no longer shipped.
- Kept `lib/stealth-v2.mjs` as runtime code: `lib/auth.js` imports it and exports `buildStealthScript`.
- Extended the release model to scan shipped `.mjs` files for credentials.
- Added an explicit total-lib gzip budget:
  - legacy `lib/*.js`: `< 128KB` gzip, `< 64KB` per raw file;
  - all `lib/**/*.js|mjs`: `< 260KB` gzip, `< 320KB` per raw `.mjs` file.
- Bumped `manifest.json` and `package.json` to `2.30.0`.
- Synchronized README, EN/VI guides, portal, and task board to the real test count.
- Added `test/live/m02-m03.mjs` and `npm run live:m02-m03`.

## Verification

Commands run from `D:\Tools\opencode-chrome-extension`:

| Check | Result |
|---|---|
| `npm test` | `609 passed, 0 failed` |
| `node scripts/gate.mjs` | `12/12 gates passed`; `lib/*.js` 119.6KB/128KB; total lib 244.4KB/260KB |
| M02 self-test | `6/6` nodes passed |
| M03 self-test | 6 node results + 8 Karpathy verifiers passed |
| `node test/live/features.mjs` | `23/23` passed on Chrome v2.30.0 |
| `npm run scenario:all` | 5/5 scenarios, 18/18 steps passed |
| `npm run live:m02-m03` | `10/10` passed on Chrome v2.30.0 |
| `npm run package` | v2.30.0, 59 files, 359,096 bytes, unsigned |
| `npm run release:verify` | OK |

Release artifact:

- `dist/opencode-browser-control-v2.30.0.zip`
- SHA-256 `4a75f321e8463ea952173a289518e20fb7ae7514d8b56de27cb1cce00e017f0f`
- 47 tools, 609 tests, 6 permissions
- `signature.status = "unsigned"`; not tagged or published.

## Live M02/M03 evidence

The live test covers:

- snapshot refs and boxes, including a discovered cross-origin frame (`f1`);
- Set-of-Mark annotation (`annotatedCount = 3`);
- stale ref refusal after navigation (`E_NEED_SNAPSHOT` on the invalidated store);
- hidden target refusal with actionability wait;
- OOPIF frame ref click (`f1e46`) and inner DOM result `inner-clicked`;
- human click and human typing;
- stealth v2 masking (`navigator.webdriver === false`);
- TOTP generation and fill (same 6-digit code).

## Known gaps / follow-up

- The live test does **not** solve a real CAPTCHA/Turnstile challenge; that needs a sandbox/origin-trial challenge. The deterministic challenge logic remains unit/self-test evidence.
- M02 `perceive` helpers for 5-point occlusion and Merkle diff are still helper/self-test paths, not default runtime wiring. The live test exercises the shipped actionability wait and OOPIF/SoM paths instead.
- WindMouse and the v2 typing schedule remain opt-in; the default human path is still Bezier/Fitts.
- The total-lib budget is a debt ceiling. `lib/ai-studio.mjs` is 297.3KB raw / 79.2KB gzip; splitting it is a follow-up, not part of this release.
- The artifact is unsigned. It is not a trusted Chrome Web Store release.
