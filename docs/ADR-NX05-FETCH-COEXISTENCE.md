# NX05: one Fetch arbiter for navigation, resources, mocks and HAR

Date: 2026-11-08. Decision: accepted for implementation within the authorized
Browser Next delivery. Original product status at the decision: NOT IMPLEMENTED;
no live acceptance then. Implementation checkpoint (2026-11-10): private Fetch
arbiter implemented at source
63cc7c942a68118701d5d5ed361fcd0b3858996a. Coordinator independently verified
95/95 focused tests and real Chrome top-level redirect/JS/meta denial with zero
denied-origin requests. Public crawl remains NOT_READY: child issuing-transport
and lease-change cleanup proof are not established. Current evidence:
[PROJECT-STATUS.md](PROJECT-STATUS.md).
Baseline: `6045d864fd09bd5457c4e1cbc9f7fbde96768523`.

## Context and source basis

`lib/cdp.js` already owns `Fetch.enable`, `Fetch.disable`,
`handleFetchPaused`, `enableMock`, `disableMock` and strict HAR replay.
`docs/PLAN-BROWSER-NEXT.md` NX05 requires a shared arbiter, resource policies
limited to Image/Media/Font, and a browser-side guard before crawl hops.
The D-checkout knowledge index is not proof of this worktree's source freshness;
these seams were read directly. This ADR precedes any NX05 code.

## Decision

Keep one manager-controlled Fetch subscription per tab/issuing transport. All
consumers register capabilities with that manager; no tool or MCP component
independently enables or disables Fetch. Membership is scoped by owner, tab and
transport generation. Start/stop operations serialize per tab; a failed enable
does not report an installed guard. Releasing one consumer leaves the others
installed. Only the final release disables Fetch.

At a paused request the order is:

1. Navigation guard denies an out-of-scope Document request before network
   continuation or mock/HAR fulfilment. DENY is final.
2. Explicit resource policy may deny Image, Media or Font. It never optimizes
   Document, Script, XHR, Fetch or Stylesheet; Stylesheet needs another ADR.
3. Existing mock/HAR rules are evaluated. A strict HAR miss fails closed and
   never reaches the network. A matching rule retains its existing semantics.
4. With no applicable denial or rule, continue exactly once.

The issuing session is retained for the terminal Fetch command. Every paused
request gets at most one terminal command; errors are reported, never followed
by a second best-effort continue. A detached generation cannot mutate a new one.
Transport detach removes its subscriptions, invalidates proof and stops a
dependent crawl. A service-worker restart does not silently restore a crawl.

## Navigation scope

Crawl accepts explicit HTTP(S) seeds and an exact normalized allowed-origin set.
URLs with credentials or another scheme are rejected. Every navigation Document
request, including redirects and page-triggered JS/meta navigations, must pass
the browser-side arbiter before continuation. A HEAD preflight or checking only
the final URL is insufficient. Structured navigate/tabs_open and structured raw
Page.navigate intent reject file URLs. This is not a containment claim for
arbitrary evaluate/cdp_raw, other browser clients, or the user's manual browsing.

The guard must be installed on the owned tab and every issuing child transport
before crawl navigation. An unsupported or unguarded transport makes the crawl
unavailable; it is never counted as a successfully guarded page. Lack of live
proof keeps the public crawl readiness flag false.

## Crawl boundary

Use an agent-created ephemeral tab with an explicit lease belonging to the same
authenticated owner. Never borrow the active user tab. Check owner, lease,
generation, cancellation and deadline before and after every await and before
each navigation/extraction/return. Release/close only if the original lease is
still owned; do not close a reassigned tab. No forms or other page actions.

Apply plan limits for seed count, depth, pages, elapsed time, retained bytes,
rate and concurrency. Account skipped and failed pages explicitly. Reaching a
budget returns bounded partial progress, not a success claim for unseen pages.
Navigation can cause server-side effects, so crawl remains non-read-only.

## Acceptance before product enablement

Tests must exercise the real manager and registered paths: resource types and
positive controls; mock/HAR precedence; strict HAR miss with zero live fallback;
one consumer reset while another remains; detach/re-attach and late enable;
same-origin allowed redirect and cross-origin denied redirect; JS/meta Document
requests; unsupported child transport; original-owner cleanup after lease change.
Pure crawl-controller tests cannot establish real browser redirect interception.

A scratch-tab live run must show that denied destinations receive no request,
not merely that the final URL changed or extraction failed. Record source SHA,
browser/extension version, guard installation and observed network evidence.
Until then the standard status page must call crawl PLANNED_NOT_READY or
implemented-but-disabled, as appropriate, and preserve that scope distinction.

## Budget and release

Measure sorted raw-concat gzip level 9 for legacy JS and total JS/MJS, plus raw
file caps, before/after implementation and again after integration. Current
baseline was 193743/382602 B against strict 194560/382976 B bounds. The later
[delivery amendment](ADR-DELIVERY-TOTAL-BUDGET.md) records the user's separate
approval of total 400 KiB, preserving legacy 190 KiB. After observation/native
integration the measured bytes are 194277/383138 B, leaving only 282 usable
legacy bytes. This network ADR itself raises no limit. Overflow requires a separately reviewed measured decision;
never remove guards, weaken tests or move modules solely to alter accounting.
Package source provenance and CI must cover any newly wired MCP modules.

## Consequences and alternatives

One arbiter avoids a resource reset disabling HAR, and a guard preceding mock
evaluation prevents a mock from bypassing origin policy. Serialization and
transport ownership add lifecycle work. Separate Fetch controllers, HEAD checks,
post-navigation URL checks and automatic broad-host crawl are rejected. Public
crawl is conditional on browser acceptance; citations over retained captures do
not depend on crawl and can ship independently.
