# Delivery total gzip budget: 400 KiB

Date: 2026-11-09. Status: ACCEPTED by the user during delivery.

## Measured need and decision

Accepted starting source `6045d86` measured 193743 B legacy and 382602 B total.
The combined first native-select/observation candidate measured 194248/383108 B.
Against total 374 KiB (382976 B), that was 132 B above the boundary and needed
133 B reduction to satisfy strict `<`. A subsequent capture revision fence adds
bytes; final actual figures belong in the delivery evidence rather than treating
this first measurement as frozen final source.

The user asked whether 400 KiB would be appropriate and authorized increasing it
if recommended. For the requested observation/native-select delivery and future
MJS growth, reserve total **400 KiB = 409600 B**, strict max **409599 B**.
The presently implemented features require far less than the additional 26 KiB;
the remainder is explicit development reserve, not a measured performance gain.

Legacy JS remains **190 KiB = 194560 B**, strict max **194559 B**. This is still
binding: increasing total does not fund unlimited growth in legacy JS. Every
feature continues to measure both scopes. The remaining reserve is not an
automatic acceptance for NX05 or crawl.

> **SUPERSEDED 2026-11-24.** The two paragraphs above (total 400 KiB and legacy
> 190 KiB) are retained as dated history and are **no longer binding**. The
> binding figures are in the amendment at the end of this document: legacy
> **240 KiB = 245760 B** and total **480 KiB = 491520 B**. A reader must not take
> the 190 KiB sentence above over the enforced gate value.

## Unchanged checks

- Strict `<` comparator and distinct JS-only / JS+MJS scopes.
- Sorted raw concatenation, gzip level 9; no per-module accounting substitution.
- Raw caps: 64 KiB per JS file, 245 KiB per MJS file.
- Tests, permissions, Origin/token rejection, contract, architecture and secrets.
- No module moves, removed guards, pruned exports/tests or disabled checks.

The gate constant change is a separate chore from product code. A green size
check establishes this budget only; it does not establish live browser safety,
installed extension pairing or release readiness. Report actual bytes and strict
usable headroom in the canonical status/evidence after final integration.

## Amendment 2026-11-24: legacy 240 KiB / total 480 KiB

Status: ACCEPTED by the user. This amendment supersedes the 400 KiB total and the
190/200 KiB legacy figures above for all future source measurement.

### Why

The Browser Next backlog still holds seven unstarted slices (BR12-BR18), each of
which needs its own runtime or test-evidence growth. Measured at BR11 on
2026-11-24, the enforced gate reported:

| Scope | Measured | Old cap | Old headroom |
|---|---|---|---|
| `lib/**/*.js` gzip | 197.8 KiB | 200 KiB | 2.2 KiB |
| `lib/**/*.js` + `*.mjs` gzip | 390.9 KiB | 400 KiB | 9.1 KiB |

2.2 KiB of legacy headroom cannot fund seven slices. Continuing under the old cap
would have forced either silent refactors outside task scope or slices that
cannot reach their own acceptance.

### Decision

Reserve legacy **240 KiB = 245760 B**, strict max **245759 B**.
Reserve total **480 KiB = 491520 B**, strict max **491519 B**.

Both are aggregate gzip caps from `scripts/gate.mjs`. The raise is a development
reserve sized for BR12-BR18, not a measured performance gain and not an
acceptance of any particular feature.

### Known documentation drift this amendment corrects

`scripts/gate.mjs` enforced legacy **200 KiB** from the separately approved
`48424b0` constants chore, while this ADR's body still recorded legacy
**190 KiB (194560 B)**. That drift is the reason this amendment states both the
before and after numbers explicitly for both scopes. The 190 KiB figures earlier
in this document are retained as dated history and are no longer binding.

### Unchanged by this amendment

- Strict `<` comparator; distinct JS-only and JS+MJS scopes still measured separately.
- Sorted raw concatenation at gzip level 9; no per-module accounting substitution.
- Raw caps still 64 KiB per `.js` file and 245 KiB per `.mjs` file.
- Every other gate (tests, permissions, Origin/token rejection, contract,
  architecture, secrets) is untouched.
- No module moves, removed guards, pruned exports/tests or disabled checks.

A green size check establishes this budget only. It does not establish live
browser safety, installed-extension pairing, relay isolation or release
readiness, and it does not close any BR task.
