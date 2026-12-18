# Size budget - gzip, not raw comments

Original decision: 2026-10-28 (T60, T151, T152). Current identity envelope: 2026-11-07.

## Decision

The gate has two explicit scopes:

- **Legacy .js scope** (all `.js` recursively under `lib`): gzip total **< 240 KiB (245760 B)**; no raw `.js` file over **64 KiB**.
- **All runtime `.js` and `.mjs` under `lib`**: gzip total **< 480 KiB (491520 B)**; no raw `.mjs` file over **245 KiB**.
- Raw total is printed for context, not enforced as a second total.

> **Current values (2026-11-24).** The user approved raising both scopes from
> 200/400 KiB to **240/480 KiB** to fund BR12-BR18. The 190/374 KiB and 200/400
> KiB figures below are dated history. See
> [the delivery budget ADR](ADR-DELIVERY-TOTAL-BUDGET.md) amendment.

The historical measurements below retain their original caps. The current identity change is recorded
in the final section and in [the identity ADR](ADR-BROWSER-IDENTITY-BUDGET.md).

Baseline after the human-interaction wave (2026-10-30, `integration/wave-1`,
72 tools, pointer/scroll/keyboard/forms merged):

- `lib/*.js`: **137.6KB gzip / 970.8KB raw**, largest 48.2KB.
- `lib/**/*.js|mjs`: **286.1KB gzip**.
- Delta from 2.39.18 (264.9KB): **+21.2KB gzip for 25 new human actions**
  (pointer 4, scroll 2, keyboard 10, forms 9) plus their planners and tests are
  excluded from runtime.
- Remaining planned code: `human-touch` (+2-3KB) and `human-mcp` schema
  (+3-5KB), so the new ceiling is 304KB with ~10KB headroom.
- Both caps moved in a dedicated chore PR, not inside a feature PR.

### Wave 3B measured cap (2026-10-31, 95 tools)

K/A added measured human capability: kinematics/session (`lib/human/*.mjs`),
11 canonical actions (`drag_handle`, `exit_intent`, `autofill_pick`,
`snap_window`, `alt_tab`, `orientation`, `tilt`, `shake`, `permission`,
`voice`, `biometric`) and their protocol/MCP metadata.

Measured before the cap change:

- `lib/*.js`: **156.9KB gzip / 144KB cap** -> over by 12.9KB.
- `lib/**/*.js|mjs`: **323.5KB gzip / 304KB cap** -> over by 19.5KB.
- Raw total **1103.2KB**; largest file **57.9KB** (`lib/captcha/challenge.mjs`).
- 95/95 tools, 869 tests; no new permissions; captcha untouched.

This dedicated chore raises only the two totals to **160KB / 328KB**. Headroom is
3.1KB and 4.5KB, not a target. A future feature that exceeds these numbers needs a
new measured cap PR, not an inline bump.

### Wave 4 device surface measured cap (2026-10-31, 96 tools)

Wave 4 added the grouped `device` surface (`capabilities`, `window`, page
`gesture`, `pen`, `battery`, and explicit OS `system` refusals) plus protocol,
MCP metadata and tests. Measured before this cap change:

- `lib/*.js`: **164.9KB gzip / 160KB cap** -> over by 4.9KB.
- `lib/**/*.js|mjs`: **331.5KB gzip / 328KB cap** -> over by 3.5KB.
- Raw total **1132.0KB**; largest file **57.9KB** (`lib/captcha/challenge.mjs`).
- 96/96 tools, 886 tests; no new permissions; captcha untouched.

This separate chore raises only the two totals to **168KB / 335KB**. Headroom is
3.1KB and 3.5KB, not a target. No feature code or cap growth is hidden inside a
feature PR.

### Wave 4 Phase 0-1.3 measured cap (2026-10-31, 96 tools)

The item-level device registry (`lib/device-registry.mjs`, 87 rows), the mouse
engine (`lib/human/mouse.mjs`), sensor overrides and multi-touch/pen/mouse
dispatch in `lib/tools/device.js` added runtime code and page scripts. Measured
before this cap change:

- `lib/*.js`: **168.5KB gzip / 168KB cap** -> over by 0.5KB.
- `lib/**/*.js|mjs`: **341.8KB gzip / 335KB cap** -> over by 6.8KB.
- Raw total **1173.6KB**; largest file **57.9KB** (`lib/captcha/challenge.mjs`).
- 96/96 tools, 912 tests; no new permissions; captcha untouched.

This raises only the two totals to **172KB / 345KB**. Headroom is 3.5KB and
3.2KB, not a target. A later WAVE-4 phase that exceeds these numbers needs a new
measured cap change with the same before/after numbers.

### Wave 5 Unified Integration measured cap (2026-10-31, 96 tools)

Merging `2fa-guard` (Wave 1-4: trusted CDP OTP fill, OOPIF frame traversal,
QR/Base32 enrollment, post-submit retry, isolated-world zero-leak execution,
remember-device, magic-link, OAuth popup auto-follow, portable WebAuthn
keychain) + `focus-guard` (Phase 1-3: 3-tier `focusPolicy`, central CDP focus
firewall, `agentWindowIsolation` shadow window) + Wave 5 P3/P4 (`browserWsUrl`
orientation fallback, context-aware typing cadence) measured:

- `lib/*.js`: **171.5KB gzip / 172KB cap** (within legacy cap; raised to **174KB** for 2.5KB headroom).
- `lib/**/*.js|mjs`: **348.3KB gzip / 345KB cap** -> over by 3.3KB (raised to **352KB** for 3.7KB headroom).
- Raw total **1190.2KB**; largest file **51.7KB** (`lib/captcha/challenge.mjs`).
- 96/96 tools, 0 focus-guard violations across 109 files.

### Wave 6 Human-Like Realism & Modern CDP Sensors measured cap (2026-11-01, 96 tools)

Wave 6 added substring selection + rich-text formatting (`bold`, `italic`,
`underline`, `strikethrough`, `highlight`, `code`) + `shiftClick` +
`dragSelectedTo` in `lib/human/selection.mjs` & `lib/tools/pointer.js`;
Sigma-Lognormal (`buildSigmaLognormalPath`, `sigmaLognormalFit`), Steering Law
(`buildSteeringCorridorPath`, `steeringLawMetrics`), and Hick's Law
(`hicksDecisionMs`) in `lib/human/{pointer,kinematics}.mjs`; session reading &
fatigue curves (`simulateReadingPlan`, `sessionPacingMultiplier`) in
`lib/human/session.mjs`; mobile handedness & touch-gyro sensor coupling in
`lib/human/touch.mjs`; modifier chords/clicks, dead-key composition, text
expander, and `Shift+Tab` in `lib/tools-actions.js`; and 4 modern CDP sensor
overrides (`posture`, `compute_pressure`, `idle`, `media_features`) in
`lib/tools/device.js` + `lib/device-registry.mjs` (84 rows). Measured:

- `lib/*.js`: **175.2KB gzip / 174KB cap** -> over by 1.2KB (raised to **178KB** for 2.8KB headroom).
- `lib/**/*.js|mjs`: **358.8KB gzip / 352KB cap** -> over by 6.8KB (raised to **362KB** for 3.2KB headroom).
- Raw total **1237.7KB**; largest file **57.4KB** (`lib/captcha/challenge.mjs`).
- 96/96 tools, 1012 tests, 0 focus-guard violations across 112 files.

- `lib/os-matrix.mjs`: **0.4KB raw / 0.2KB gzip** facade only (T5a device/emulation, T5b audits, T5c challenge to `lib/captcha/challenge.mjs`, 48.2KB raw / 14.3KB gzip) (grew with T153-T157:
  2captcha API solver, OOPIF vision loop, resilient challenge click, challenge
  shot/answer, generic rect/selector capture).
- Split modules: `lib/ai-catalog.mjs` 37.9KB raw / 12.5KB gzip;
  `lib/ai-provider.mjs` 26.4KB raw / 8.6KB gzip.

### Perf trace measured cap (2026-11-05, 97 tools)

`perf_trace` reads the CDP `Tracing` buffer: `lib/cdp.js` gained a per-tab
event buffer with event/byte caps and tab-close cleanup, and the new
`lib/perf-trace.js` owns `start | stop | status` plus the Downloads JSON write
(the extension writes no base64 back to the caller). Measured before this cap
change with `node scripts/gate.mjs --no-tests`:

- `lib/*.js`: **179.4KB gzip** (183724 bytes).
- `lib/**/*.js|mjs`: **364.0KB gzip** (372760 bytes).
- Raw total **1251.6KB**; largest file **57.4KB** (`lib/captcha/challenge.mjs`).
- 97/97 tools, 1031 tests; no new permissions; captcha untouched.

The ceiling itself is not raised again here. `feat/browser-source-upgrades-20261105`
already reserved 8 KiB per scope (**178 -> 186 KiB** legacy and **362 -> 370 KiB**
total, commit `1fe2402`), and this slice stays strictly below both: it uses
**1.4 KiB** of the legacy allowance and **2.0 KiB** of the total allowance. A
future feature that exceeds 186/370 needs its own measured cap change; unused
allowance is not a target.

`Tracing.end` still returns `{}` on Chrome 156, so the value is the buffered
event stream, not a smaller payload.

## Why two scopes

The original 128KB ceiling was introduced when the runtime was `lib/*.js` only.
Phase O added large runtime `.mjs` modules (`ai-studio.mjs`, `claude-parity.mjs`,
`os-matrix.mjs`) and M03 added `stealth-v2.mjs`; those files were real shipped
code but were absent from the old measurement. Keeping only the old number was
misleading.

The `.js` cap was raised from 128KB to 144KB on 2026-10-30 because the human
interaction tools are `.js` slices (`lib/tools/{pointer,scroll,keyboard,forms}.js`)
and the legacy scope had only 4.1KB headroom. The total cap was lowered from 260KB to
**255KB** and the `.mjs` per-file cap from 320KB to **245KB** after T152 split
`ai-studio.mjs` into `ai-studio.mjs` + `ai-provider.mjs` + `ai-catalog.mjs`.
T153-T155 then added genuinely new shipped capability (2captcha API solver,
cross-origin vision-loop grid probe, resilient challenge clicking): measured
+8.2KB gzip, so the total cap moved 255KB -> 258KB. T156 added the host-LLM
challenge shot/answer loop (+1.2KB gzip), moving the cap 258KB -> 259KB. T158
added the pixel-based GeeTest slider offset probe (+0.9KB gzip), T159 added
the full-background diff (+0.3KB gzip) and T161 added the GeeTest v4
background-image path + `.geetest_slider .geetest_btn` drag target (+1.1KB
gzip), T162 added xCaptcha vision handoff (+0.2KB gzip) and T163 added the xCaptcha frame-DOM click + reCAPTCHA v3 execute (+0.6KB gzip), T1 moved the GeeTest probe into `lib/captcha` (+0.2KB gzip) and T2 added the xCaptcha probe (+0.2KB gzip) and T3 extracted the 2Captcha solver (-0.1KB gzip), T4 moved the challenge grid/answer helpers (+0.2KB gzip) and T5a moved device/emulation (+0.2KB gzip) and T5b moved audits (+0.1KB gzip), T5c moved the challenge engine (-0.4KB gzip) and T6/T7 split AI studio (+1.1KB gzip), T7.1 split AI automation (+0.5KB gzip), T7.2 split AI UI (+0.1KB gzip), T7.3 split Claude parity (+0.5KB gzip), T7.4 split AI chat (+0.1KB gzip), T7.5 core helper split (+0.1KB gzip), P2b tabs slice (+0.2KB gzip), P2c navigation slice (+0.2KB gzip), P2d inspect/forms slices (+0.2KB gzip), moving the cap 259KB -> 262KB. T5/T6/T7 module splits need measured headroom, so the cap moves 262KB -> 266KB. P1 adds 20-agent headroom: **266KB -> 280KB** (measured architecture-investment ceiling, not a target; current 264.3KB, 15.7KB headroom). All changes are in the same
commits as this file. Legacy `lib/*.js` did not grow. On 2026-10-30 the
human-interaction wave (25 new actions, 72 tools) measured **+21.2KB gzip**,
moving the total cap **280KB -> 304KB** and the legacy `.js` cap **128KB -> 144KB**
with ~10KB headroom for touch/MCP. This is a debt ceiling, not
a target: it prevents further growth while the remaining large modules are
split. It must not be raised silently; change this file and the gate together
with measured evidence.

## Reproduce

```bash
node scripts/gate.mjs            # gate values
node scripts/perf-budget.mjs     # raw, gzip, per-file gzip, package, largest
node scripts/perf-budget.mjs --json
```

## Limits

- Gzip of concatenated source is not exactly the CRX/ZIP size; it is a stable
  proxy. Packaging remains T59/T151.
- Comments still cost reviewer attention; keep modules focused.
- 280KB is reserved for the 20-agent program: ~8KB feature, ~2KB refactor,
  remainder reserve. It is still a ceiling, not a target.
- Follow-up: `lib/tools.js` remains one 47.5KB handler body until the AST split.


## Browser-source upgrade allowance (2026-11-05)

The next source-adaptation slice is browser-only: compact snapshot ambiguity
warnings, semantic extraction coverage, and recoverable browser errors. Desktop
and native OS automation are excluded. This is a separate measured budget chore
before feature implementation; it does not mark those features complete.

A read-only investigation of the large tool registrars and injected expressions
did not identify a narrow, demonstrably equivalent deduplication that would save
4 KiB of total gzip. Moving source into nested modules would change the legacy
accounting without proving a total reduction, so no such layout change was made.

The gate-equivalent measurement on branch `feat/browser-source-upgrades-20261105`
before feature edits is:

- All `.js` modules under `lib`: **181641 bytes** gzip, with an old 182272-byte
  ceiling (178 KiB): **631 bytes** remaining.
- All `.js` and `.mjs` modules under `lib`: **370598 bytes** gzip, with an old
  370688-byte ceiling (362 KiB): **90 bytes** remaining.
- Largest raw runtime file: **58784 bytes**. The per-file limits remain **64 KiB
  for `.js`** and **245 KiB for `.mjs`**.

Raise only the two concatenated gzip ceilings by a hard **8192 bytes (8 KiB)**
each: legacy **178 -> 186 KiB** (190464 bytes), total **362 -> 370 KiB**
(378880 bytes). This adds at most 8 KiB of growth allowance to each prior cap;
it is not a size target. No runtime source, public API, permission, per-file
limit, security check, or test requirement changes in this chore.

Measurement uses the gate's recursive file collection, relative-path
`localeCompare` ordering, concatenation without separators, and gzip level 9.
The final browser feature slice must report actual before/after gzip bytes and
remain strictly below both ceilings; unused allowance is not permission for
unrelated features. Parent integration must review that final measured delta.

## Accepted identity envelope (2026-11-07)

The R3 identity ADR accepted strict bounds of **194560 / 382976 B**. After independent scoped
PRODUCT PASS and actual measurement, source commit `5f27445` was integrated as `b0d5c38`. A separate
constants-only commit `c60a796` (integrated as `e21be00`) changed legacy **186 -> 190 KiB** and total
**370 -> 374 KiB**. Only those two constants changed: raw caps, strict comparisons, scope membership,
relative-path ordering, raw concatenation and gzip level 9 are unchanged.

| Scope | Accepted pre-identity baseline | Measured identity source | Strict cap | Strict usable |
|---|---:|---:|---:|---:|
| Legacy .js | 189902 B | **193743 B** | < 194560 B | **816 B** |
| All runtime | 378769 B | **382602 B** | < 382976 B | **373 B** |

The baseline is prior accepted evidence; the final identity numbers were independently remeasured
in review `6d7ba98e`. They are not package sizes. Root verified the final integrated batch at
`e21be00`: FULL MCP **301/301** with no fail/cancel/skip/todo, and gate **13/13**, core **1193**,
at `2026-11-07T14:44:44.032Z`. Test scopes overlap and are not summed.

This measured envelope covers the accepted identity correction only. It does not authorize NX04,
public observation wiring, a release, or spending the remaining bytes on unrelated features.
