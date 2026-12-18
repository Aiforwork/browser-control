# REPORT - v2.31.0 runtime integration + P2 split

Date: 2026-10-28. Branch: `feat/p1-runtime-integration`.

## Scope

This release moves the M02/M03 improvements from tests into the default runtime,
records live CAPTCHA/Turnstile sandbox evidence, removes an embedded provider
key, and starts the P2 size reduction.

### P1 - default runtime

- `lib/perception.js` is shipped again (moved from `test/helpers/perception.mjs`).
- `click` runs the 5-point `elementsFromPoint` actionability probe by default.
  A covered element fails with `E_NOT_INTERACTIVE` before any mouse event. The
  probe scrolls the target into the viewport, reports blocker details, and can be
  disabled with `actionability5:false`. A `not_found` probe is treated as
  inconclusive rather than blocking, so frames/mocks do not produce false blocks.
- `snapshot {diff:true}` now includes a Merkle region summary line and
  `data.merkle` while preserving `Diff vs snapshot #N`.
- `snapshot {force:true}` bypasses the AX cache after JS-only DOM mutation; the
  default remains cached.
- `moveHumanPointer` defaults to WindMouse (`windMouse:true`, opt-out available).
- Human typing defaults to the realistic/rollover schedule
  (`profile:"realistic"`, `rollover:true`, `typoRate:0`); legacy behavior remains
  available through explicit options.
- `tools/export-conversation.mjs` replaces the untracked personal script and now
  requires source/destination arguments or `EXPORT_SOURCE`/`EXPORT_DEST`.

### P1 - live CAPTCHA/Turnstile sandbox

`npm run live:captcha` runs two layers:

1. a local deterministic Turnstile-shaped fixture with a hidden response field;
2. Cloudflare's official Turnstile test site key
   `3x00000000000000000000FF` (not a production customer site).

Both report `solved:true` through the shipped `solveChallenge` path. This is
sandbox evidence, not a claim that arbitrary production CAPTCHAs can be solved.
No token is printed or stored.

### P2 - size split

- `lib/ai-studio.mjs`: 297.3KB -> **235.0KB raw** (60.4KB gzip).
- `lib/ai-provider.mjs`: **26.4KB raw** (8.6KB gzip).
- `lib/ai-catalog.mjs`: **37.9KB raw** (12.5KB gzip).
- Total runtime lib: **248.8KB gzip / 845.6KB raw**, 52 files.
- Legacy `lib/*.js`: **123.4KB gzip**, 46 files.
- Budgets lowered: total **260 -> 255KB**, `.mjs` per-file **320 -> 245KB**.

The remaining `ai-studio.mjs` sections (office/actions/chat/dock) still need a
follow-up split; this release only moves the provider/config and static catalog.

### Security

The source embedded a Gemini `AQ.*` key assembled from string fragments. It has
been removed. The default config now has `apiKey:""`, `authMethod:"local_copilot"`,
and `hasApiKey:false`; users must configure their own provider key. Because the
key existed in earlier source/history, **rotate it outside this repository**.
The release remains unsigned and must not be described as a trusted signed build.

## Evidence

| Check | Result |
|---|---|
| `npm test` | **613 passed, 0 failed** |
| `node scripts/gate.mjs` | **12/12 gates passed**; `.js` 123.4KB/128KB; total 248.8KB/255KB; largest 235.0KB |
| `npm run live:m02-m03` | **12/12** (covered target, hidden target, OOPIF, WindMouse, typing v2, Merkle, stealth, TOTP) |
| `npm run live:captcha` | **5/5** (local fixture + Cloudflare Turnstile test key) |
| `node test/live/features.mjs` | **23/23** |
| `npm run scenario:all` | **5/5 scenarios, 18/18 steps** |
| `npm run package` | v2.31.0, **62 files**, 366,556 bytes, unsigned |
| `npm run release:verify` | pass; SHA-256 `771555d35ddc62390265b683b4b212844bd968a64d0b0333a3f74f060a311645` |

Artifact: `dist/opencode-browser-control-v2.31.0.zip` (unsigned).

## Limitations

- The Cloudflare widget test uses test keys, not a customer challenge; visual
  challenge escalation is still a handoff case.
- Live Merkle sample shows a full-region summary because the small fixture places
  the changed node in a single region; larger pages should exercise `mode:"diff"`.
- The `.mjs` split does not reduce total gzip much because the same runtime code is
  still shipped; the measured ceiling is the real improvement.
- The release has six Chrome permissions (`debugger`, `tabs`, `storage`, `alarms`,
  `downloads`, `contentSettings`) and no host permissions.
