# Remaining branch integration — 2026-12-04

Base: `35dadb6b95fdfad4535df021dfd9a44f03dba6ca`, the squash merge of PR #114.
Worktree: `D:/wt/occ/remaining-integration-20261204`. Original dirty checkouts
were retained; parent-owned popup/draw snapshots are also saved under
`D:/T3Data/remaining-integration-backup-20261204`.

## Selected source changes

| Source | Missing behavior integrated | Verification |
|---|---|---|
| Dirty `feat/mcp-dashboard-ui-20261201` | MCP dashboard stays primary; Chat AI is optional, with a single shared Settings dialog and transcript/composer | Structural tests and production popup-module DOM tests; rejected/missing Stop/Clear acknowledgements retain error/transcript; late history cannot replace a fresh chat |
| Dirty main draw controller | Apply color and correctly scaled brush settings before drawing | Real controller/adapters with bridge doubles; thrown, structured and unavailable-control errors stop before the drawing stroke; no unverified cross-chunk style cache |
| TikTok branch `e43af6e` | Correcting a rejected pairing token retries the same bridge URL | Actual BridgeClient tests; explicit reconnect also replaces an open socket, clears timers and ignores obsolete close callbacks; service-worker message integration |
| Device branch `08a1c01`, adapted | Battery registry stops claiming universal support for a missing host CDP override | Generated matrix and both battery/sensor routes; supporting-host positive control preserved; unsupported host returns `E_UNSUPPORTED` |
| `feat/human-v2` | Four missing agent skill documents | Commands/names corrected for the current contracts; saved validation distinguished from fresh live evidence; no fake site-matrix claim |
| TikTok branch ignore rule | Ignore nested `.worktrees/` | Original checkout contents retained |

`draw_plan_step` exposes optional `applyStyle:false` in the full/unlocked MCP
schema for callers that manually establish and verify the site's brush controls.
Default setup errors are visible and leave the chunk pending. Adapter acknowledgements
alone do not prove pixel-perfect visual fidelity; that remains a separate live claim.

Dependency installation also exposed existing advisories. The narrow compatible
updates lock `cross-spawn` to **7.1.2** in both companions and `ws` to **8.23.1**
in MCP, with `ws`'s minimum manifest range raised accordingly. MCP and memory
`npm audit` now report zero known vulnerabilities. Upstream fixes:
[Windows command injection](https://github.com/advisories/GHSA-ghv9-86vm-4v8m),
[Windows argument injection](https://github.com/advisories/GHSA-m6qr-m48x-3xhh),
[WebSocket pong memory exhaustion](https://github.com/advisories/GHSA-37g9-w4hg-h9qr).
SDK major versions and application message contracts were preserved.

## Branches and dirty slices already superseded

Read-only comparison covered 62 files in the historical dirty worktrees; 33
were normalized-byte-identical to main. Final memory store/privacy/index/links,
MCP server/eval and native-select unit checkpoints are already present. Earlier
variants omit newer integrity, consent, identity, uncertainty or privacy fixes.
Current observation and CI implementations supersede their old worktree copies.

PR #114 is already squash-merged and its tip's tree equals the integration
base. Browser citation/document identity/extraction-cache/observation-view and
relay-probe patches have equivalents on main. Observation owner/store tips
retain only older generated graph patches. Old BR11 backup/perf/evidence
snapshots and site audit reports are historical artifacts, not current source
or release acceptance. They were not used to replace newer implementations.

The old guarded-tree receipt prototype was deliberately excluded: its setup
blesses existing local commits without verifying their guards, and its pre-push
check skips missing receipt files. Wholesale import would also drop newer
doctor/focus checks. Existing lane/main/force/focus protections remain in force.

Local experiment scripts, screenshots and stale reports were preserved in their
source checkouts. No branch was deleted and no user's staged work was reset.
The source audit is not a promise that every local scratch experiment is a
production feature.

## Validation checkpoint

- Core: **2089/2089**, including 18 new tests relative to the base.
- MCP: **421/421**, including 22 new draw regressions; schema discovery also
  exercises the real stdio server after capability unlock.
- Memory: **434/434** after locked dependency installation.
- Gate, package, isolated browser checks and independent review are recorded at
  the final integration checkpoint below before the PR is made ready.

## Review hardening and browser screening

The first independent round found a delayed old socket-open callback that
could revive heartbeat after reconnect/close, plus missing Kleki hex/slider
acknowledgements that still allowed a canvas stroke. Both were reproduced with
new failing regressions and corrected. A real Bridge error-shape regression
also preserves `Error.data` codes/effects instead of losing them in adapter
fallbacks. Explicit missing Kleki color/input/size/opacity evidence now stops
the canvas stroke and keeps its chunk pending.

A later independent round exposed browser reselection between draw setup
commands. Every step now begins with a read-only canvas inspection, binds its
bridge-stamped exact browser ID and actual tab, and routes subsequent setup,
focus checks, bucket/recovery and canvas strokes only through `callToolExact`.
Missing/mismatched tab identity or a lost exact browser stops the step before
another browser can receive mutations. The dedicated continuity suite uses
the real Bridge with competing browser boundaries and the same numeric tab ID.
Its first four cases failed before this binding was wired; all five cases now
pass. Legacy drawing fixtures now provide the production identity boundary
explicitly rather than bypassing it.

An inherited temporary-chat privacy claim was removed: the unimplemented
controls are disabled and the UI explicitly states that Chat AI still stores
history. No ephemeral-storage guarantee is made or silently added.

The actual unpacked candidate was installed in an isolated, owned Chrome
**158.0.8127.108** profile with a separate loopback endpoint. Source inventory
fingerprint: `bce6efbc86ecbcfafdbd044606191990cfe15d8d856cdf202bf115f056c83ff7`.
Its real popup/worker/storage passed six checks: default MCP visibility,
Settings modal at 390px and 360px (including native Escape), shared Settings
from Chat, empty Send without provider execution, and return to MCP. No popup
JavaScript exception occurred; the owned browser exited. Machine-local receipt
and screenshots: `D:/T3Data/remaining-popup-live-20261204/run-eEgRkE/`.
Two initial harness attempts clicked before the production module's version
readback and failed; after requiring the actual loaded version, the checks
passed. They were harness readiness failures, not counted as passing runs.

Separate current Chromium native-select/form/iframe screening passed **29/29**,
with zero wrong selections or false successes. Neither screening used the
user's primary profile or submitted real provider/account credentials. Full
external canvas visual fidelity, physical-input continuity and real MFA remain
outside these bounded source-integration claims.

No primary browser/profile or default bridge was reloaded by these tests.
PR #114's remaining physical-input, real-account/MFA and production-profile
rollout limits remain explicit; this integration does not claim they were closed.

## Final local integration checkpoint

The parent runs passed **2089 core, 421 MCP and 434 memory tests**, with zero
failed, skipped or cancelled tests. **13/13 gates** passed, including the real
bridge-security check. Package and release verification passed with 163 files,
100 tools and the measured 2089-test claim; the ZIP is unsigned and unpublished.
The pre-commit package SHA-256 was
`0c98e25148e0ad31017f4623539238a2057d4d6fa311516f8258d375436448c9`.
Packaging is repeated after commit so its manifest binds the final Git HEAD.

The independent integration reviewer passed **148 focused tests** and found no
confirmed remaining blocker in the reviewed popup, reconnect, registry,
dependency and skill changes. A fresh independent draw review passed **66/66**
focused tests after the exact-target fix, covering style failures, real Bridge
target continuity, routing security, fidelity and fast-canvas compatibility.
The reviewed draw controller Git blob is
`4c0e9e8910cfa7acb88fbf183de3923537464c13`; its SHA-256 is
`1ad4d38f9847a883615c43798d3dca045d3116d6ac0ece4179649330884effb7`.
The parent confirmed these reviewed runtime bytes were unchanged before commit.

Graphify was rebuilt (5820 nodes, 16516 edges, 194 communities); its known SQL
parser coverage gap is not treated as source verification. Diff and lane/focus
guards passed. Final pushed-head CI and a SHA-locked merge remain required;
local verification alone is not a remote CI result.

## Pre-PR reflection

PR #114 has no GitHub comments/reviews to mine; this round used independent
local reviewers. The reusable mechanisms are captured in regressions and the
error ledger: compare actual production Bridge error envelopes, validate each
adapter's real acknowledgement shape, recheck identity after awaited startup
work, and wait for a loaded-version readback before interacting with a popup.
No new general knowledge-base facts were added because the existing source
truthfulness/production-wiring/identity rules already cover these cases.

Instruction changes proposed: **none**. Existing AGENTS and module contracts
already require the checks; the failures were implementation/test gaps. No
project instructions, agent definitions, plugin files or MetaSwarm settings
were edited, and no external issue was filed.
