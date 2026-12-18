# DESIGN - NX03 deterministic bounded extraction cache

**PROPOSED / NOT IMPLEMENTED / NOT PASS.** Internal contract for review only. No runtime, no
acceptance, no public surface. **Live wiring BLOCKED**: the eligibility adapter does not exist and
`ER-NX01B` is NOT PASS with D01-D10 OPEN. Nothing here authorises code.

**DESIGN ACCEPTED by root after independent design PASS `e99dc921` on `4201a046` (23462 B).
Implementation not started; all product dimensions remain OPEN; the live adapter stays blocked on
NX01b.** This document carries three docs-only precision deltas after that PASS (§5 container split,
`stored` definition, flight/timer settlement) plus a §13 wording fix; the selected design, API and
feature scope are unchanged.

Plan: `PLAN-BROWSER-NEXT.md` L373-379, ownership L439. Proposed files, not created:
`mcp/src/extraction-cache.mjs`, `mcp/test/extraction-cache.test.mjs`,
`mcp/test/cache-eligibility.test.mjs`. Source facts read at accepted integration `27a4089`; this
planning worktree carries docs only. Supersedes all earlier NX03 drafts; one contract, no alternate
algorithms retained.

## 1. Source facts

`createObservationStore` mints a fresh `obsId` per `put`, keeps the content digest private, never
overwrites an entry, and re-checks owner capability per operation. Immutable captures already hold.
`OBS_ERRORS` has exactly `E_OBS_BAD_ARGS`, `E_OBS_UNAVAILABLE`, `E_OBS_QUOTA`, `E_OUTPUT_TOO_SMALL`;
NX03 adds no code and reuses only the first two. `obs-primitives` exports `sha256Hex`, `utf8Bytes`,
`isRecord`, `redactText` and **no** `canonicalJson`, so NX03 canonicalizes privately and never
exports it. No loader/frame/subtree identity exists in `lib/**` and no extractor version exists in
`mcp/src`: every freshness or version value is a declared input, never inferred.

## 2. API: one factory export

```js
export function createExtractionCache({ owner, eligibility, extract, extractorVersions, clock, limits } = {})
  // -> Object.freeze({ readThrough, revoke, close, stats })
```

One module export. Key format, field names, labels, quotas and canonical JSON are private; the label
set is observable only via `Object.keys(stats().missesByReason)`. `owner` needs
`mintCapability()`/`verify(token)`, `eligibility` needs async `verify(proof,{signal})`, `extract` is
**required** `(frozenSnapshot,{signal}) => Promise<{text}>`, `extractorVersions` is an optional
trusted map copied and frozen (§9), `clock` is optional `() => number` default `Date.now` (a
defective clock is a **source failure** => `UNAVAILABLE`), `limits` is optional own data keys (§8).
Bad constructor config => `BAD_ARGS`. `readThrough(request)` takes **no** callback, target, tab,
browser, client or owner, and no per-call override of `extract`, `eligibility`, `clock` or limits.

## 3. Trusted wiring and authority

`extract` is a **constructor-bound trusted callback**. The host declares — and NX03 records only as a
precondition — that it is bound to exactly one owner, one context and one target, that the
eligibility provider serves that same binding, and that it enforces its own scope per call. NX03
does not inspect or verify this and has no `targetScope` flag pretending it does; adapter
verification is OPEN (D03).

`extract(frozenSnapshot,{signal})` receives exactly `{extractor, options}` plus the signal — never
the proof, envelope, any envelope field, target, tab or browser id. **Freshness evidence is not
extraction authority**: verified data conveys freshness only, never target/tab/browser/client/
capability/privilege, and per-instance maps separate stored text without being an authorization
boundary. No unverified proof has a channel to redirect extraction.

## 4. Eligibility provider: proposal, never an asserted export

```js
eligibility.verify(proofToken, {signal}) -> Promise<{ok:true, envelope} | {ok:false}>
envelope = { v:1, tabKey, loaderKey, sessionKey, attachGen, docGen, domGen, subtreeGen, urlKey, exp? }
```

`proofToken`: opaque string, 1..8192 UTF-8 B, minted outside NX03. Provider obligations:
(1) **current-state comparison at the read boundary** — equality on all eight identity fields,
because MAC/TTL/revoke alone do not make a sealed-but-old token fresh; (2) distinct generations —
`docGen` document/navigation, `domGen` DOM mutation, `attachGen` attach epoch, `subtreeGen`
frame-subtree aggregate, `urlKey` same-document URL change, none derived from another; (3) async,
since identity may need a live read, bounded by the cache deadline; (4) owner/context bound when
shared; (5) never mints proofs.

| Field | Rule |
|---|---|
| keys | exactly the listed own data keys; extra/symbol/accessor/non-enumerable extra => malformed |
| `v` | safe integer `1` |
| `tabKey`,`loaderKey`,`sessionKey` | string 1..256 UTF-8 B, no lone surrogate |
| `urlKey` | string 1..2048 UTF-8 B, no lone surrogate |
| generations | `attachGen`,`docGen`,`domGen`,`subtreeGen` safe integer `>= 0` |
| `exp` | absent => no provider TTL bound; present => finite non-negative safe integer; `null` invalid |

Malformed provider result = **source failure** => static `UNAVAILABLE`, no reflection,
`providerMalformed++`; never `BAD_ARGS`, because the caller did not supply the envelope. An expired
proof (`now >= exp`, strict at equality) is unavailable, not malformed.

## 5. Request validation and immutable snapshot

`request` is exactly `{proof, extractor, options}`. All of this runs before **any** callback and
therefore before any side effect.

1. Plain object (`Object.prototype` or `null` prototype). Symbol key, non-enumerable **extra** key,
   accessor, non-string descriptor => `BAD_ARGS`.
2. `proof`: string, 1..8192 UTF-8 B, no lone surrogate.
3. `extractor`: own string, member of `READ_ONLY_EXTRACTORS`.
4. `options` is validated by container kind, recursively:
   - **Plain object** (`Object.prototype` or `null` prototype): own **enumerable data** properties
     only. A symbol key, an accessor (`get`/`set`), an own non-enumerable **extra** key, or a
     function/`undefined` value => `BAD_ARGS`. Recurses into values.
   - **Array**: dense — own indices `0..n-1` plus `length`, nothing else. **Index enumerability is
     irrelevant**: a legal **non-enumerable index** is present and dense, is serialized by
     `JSON.stringify`, and is **accepted**. A hole, a symbol key, an accessor on an index, or an own
     extra key (`"extra"`, `"-1"`, `"1.5"`, `"01"`) => `BAD_ARGS`.
   - Any other container kind (class instance, `Map`, `Set`, `Date`, `RegExp`, typed array, function,
     `Promise`) => `BAD_ARGS`.
   Across the whole value: no cycle, depth <= 4, canonical JSON <= 8192 UTF-8 B.
5. Validated `options` is deep-copied into a frozen snapshot. Key derivation and `extract` use the
   **same** snapshot under the same JSON number semantics: finite numbers only, `-0` normalised to
   `0`, out-of-safe-integer values rejected. Mutating the caller's raw `options` afterwards cannot
   change the key or the extraction.

Failure here => `BAD_ARGS`, **0** `verify`, **0** `extract`.

## 6. Key and family

```
optionsDigest = sha256Hex(canonicalJson(snapshot.options))
key    = sha256Hex(canonicalJson({v:1,x:extractor,xv:version,o:optionsDigest,t:tabKey,
                 l:loaderKey,s:sessionKey,a:attachGen,d:docGen,m:domGen,g:subtreeGen,u:urlKey}))
family = sha256Hex(canonicalJson({v:1,x:extractor,xv:version,o:optionsDigest,t:tabKey}))
sig    = [loaderKey, sessionKey, attachGen, docGen, domGen, subtreeGen, urlKey]
```

All eight identity dimensions are in `key`, so a stale hit is structurally impossible rather than
blocked by an invalidation rule. `family` excludes the dimensions it diagnoses, so an identity
change is diagnosable instead of degrading to `absent`. No contract-level nonce: instance state
lives in that instance's maps and §9 makes a version change create a fresh instance. Keys are never
returned, logged or counted.

## 7. One state contract, one order, one outcome set

State: `gen`, `closed`, `entries`, `families`, `flights`, counters. A flight holds
`{gen, deadlineAt, dead}`; `dead` is set by timer expiry, `revoke()`, `close()` or any fence failure.

Fence `F` runs after **every** await and immediately before touching or returning cache state, and
rechecks all four: `closed === false`; `flight.gen === instance.gen`; a fresh `authenticate()` (mint
once, `owner.verify()` per check); `flight.dead === false` and `clock() < deadlineAt`. Failure =>
static `UNAVAILABLE`, `staleAfterAwait++` or `authDenied++`, **no** text, **no** cache mutation.
Diagnostic counters may update on failure; payload and cache-success state may not.

| Step | Action | Await | Failure |
|---|---|---|---|
| S0 | validate request, freeze snapshot, `optionsDigest` | - | `BAD_ARGS`, 0 callbacks |
| S1 | `version = versions[extractor]`; absent => `cacheable=false, reason="absent"` | - | - |
| S2 | capture `gen`; `authenticate()` | - | `UNAVAILABLE` |
| S3 | arm deadline + `AbortController`; take flight slot | - | over cap => `UNAVAILABLE`, no queue, no extract |
| S4 | `await eligibility.verify(proof,{signal})` | yes | malformed/throw => `UNAVAILABLE`; `ok:false` => `cacheable=false, reason="proof_unavailable"` |
| S5 | fence | - | `UNAVAILABLE` |
| S6 | if cacheable: compute `key`, look up | - | - |
| S7 | live entry (`now < exp`)? fence -> touch (delete+set) -> hit | - | fence fail => `UNAVAILABLE` |
| S8 | `await extract(frozenSnapshot,{signal})` | yes | throw => `UNAVAILABLE`, `extractFailed++` |
| S9 | fence | - | `UNAVAILABLE`, no partial text |
| S10 | **if cacheable**: `await eligibility.verify(sameProof,{signal})`, require `ok:true` and **exact** envelope equality with S4 | yes | difference/malformed/throw => `UNAVAILABLE`, no text, no insert |
| S11 | fence | - | `UNAVAILABLE`, no insert |
| S12 | text pipeline (§12) | - | over hard cap => `UNAVAILABLE`, no truncation |
| S13 | if cacheable and retained <= entry cap: atomic insert, else `stored=false` | - | - |
| S14 | client-side return of the settled outcome; terminal settlement handling runs in `finally` (§10) | - | - |

Only S4, S8, S10 await. S10 reuses the **same** token; there is no post-read re-proof, so a
later-known proof can never upgrade an already returned result.

**Flight slot and timer are not released at S14.** Both are bound to the **underlying chain's
settlement**, not to the client-visible return (§10). S14 only returns the already-decided outcome.

| Branch | Condition | Result |
|---|---|---|
| Cached hit | S7 live entry, fences pass | `hit:true`, `fresh:true`, `stored:true` |
| Valid-proof miss | S4 `ok:true`, no live entry, S10 exact envelope | extract, insert if it fits, `hit:false`, `fresh:true` |
| Uncacheable fallback | S4 `ok:false`, or S1 missing version | extract, **no** S10, **no** insert, `fresh:false`, `stored:false` |
| Quota skip | cacheable, retained over entry cap only | text returned, `stored:false`, `reason:"quota"` |
| Fence failure | S5/S7/S9/S11 | `UNAVAILABLE`, no text, no insert |

Uncacheable fallback text is **not fresh and not action-safe**. It may be returned only under the §3
precondition; if the host cannot guarantee that, it must configure wiring that refuses the fallback,
or the call fails. NX03 never marks it fresh, never stores it, and never caches it later even if the
proof becomes valid. `store.put` stays outside NX03: every capture is the caller's `put`, minting a
new `obsId`, so a cache hit never overwrites or merges a prior capture.

```
hit   { ok:true, hit:true,  fresh:true,  reason:null,          text, stored:true  }
miss  { ok:true, hit:false, fresh:<bool>, reason:<label|null>, text, stored:<bool> }
error { ok:false, error:{code, message} }        // exactly two keys: no text, no reason
```

**`stored` means exactly one thing: the returned result is retained in this cache when returned.**
It is a statement about this cache's own state at return time, nothing else:

| Situation | `stored` |
|---|---|
| cache hit (entry already present) | `true` |
| miss that was admitted and inserted before return | `true` |
| uncacheable fallback (unknown proof, missing version) | `false` |
| quota skip (retained text over the entry cap only) | `false` |

It does **not** mean "inserted by this particular call", and it says **nothing** about the
observation store: `stored:true` is not evidence that a `put` happened, was admitted, or would fit.
The caller's `store.put` stays entirely outside NX03 (§13), so a later `put` can still be refused by
ordinary store quota even after `stored:true` here.

`BAD_ARGS` (static) for malformed request/options or bad constructor config. `UNAVAILABLE` (static)
for auth deny/withdraw, revoke, close, any fence, deadline, provider throw or malformed result,
extract throw, invalid result, over hard cap. Retained text over the entry cap only is **not** an
error. No reflected provider or extractor message ever crosses this surface; `E_OBS_QUOTA` stays the
store's retention contract and NX03 makes no claim that a later `store.put` is admitted.

## 8. Quotas, accounting, counters

| Limit | Default | Hard | Limit | Default | Hard |
|---|---|---|---|---|---|
| `maxEntries` | 32 | 256 | `ttlMs` | 60000 | 1..900000 |
| `maxFamilies` | 64 | 256 | `maxTtlMs` | 900000 | 1..900000 |
| `maxBytes` (entries+families) | 524288 | 2097152 | `deadlineMs` | 2000 | 100..30000 |
| `maxEntryBytes` (retained) | 65536 | 262144 | `maxPendingFlights` | 4 | 1..16 |

`exp = now + ttlMs`, and when the envelope carries a validated `exp`, `exp = min(now + ttlMs, exp)` —
the minimum is never taken over `undefined`, and every sum is `Number.isSafeInteger`-checked first.
LRU is **Map operation order**, not timestamps: touch is `delete` then `set`; victim is
`keys().next().value`; total and deterministic at equal clock values.

```
entryBytes = utf8(JSON.stringify({key, text, exp}))
familyBytes = utf8(JSON.stringify({base, sig}))
stats().bytes = sum(entryBytes) + sum(familyBytes)
```

No timestamp field is retained, so none is accounted. Constant overhead not counted: `Map` buckets,
counter fields. **Not** a JS heap cap claim. `stats()` is frozen, integer-only, and carries no URL,
origin, text, owner, capability, proof, key, obsId, tab or timestamp:

```
{ entries, families, bytes, hits, misses, stored, storeSkipped, extractFailed, extractInvalid,
  providerMalformed, providerUnavailable, timeouts, staleAfterAwait, authDenied,
  flightsRejected, flightsActive, evicted, closed, limits, missesByReason:{<10 labels, pre-zeroed>} }
```

Cumulative counters saturate at `Number.MAX_SAFE_INTEGER` (no wrap, no `Infinity`); `flightsActive`
is a gauge. No per-URL dimension, so cardinality is constant.

## 9. Extractor versions

`1` is **not** a default and is not authority. `extractorVersions` is an optional trusted map
`extractor -> safe integer >= 1`, restricted to `READ_ONLY_EXTRACTORS`, validated, deep-copied and
frozen at construction, so later mutation of the raw object cannot affect the copy. **Missing entry =>
no caching**: `cacheable=false`, `reason:"absent"`; the call still extracts fresh under bound scope
and returns `stored:false`.

A semantic version change requires `close()` on the old instance and a new instance; version cannot
change inside a live instance. `v1 -> v2 -> v1` is therefore evaluated on fresh instances with fresh
maps, so old state is unreachable by object identity, not by assumed eviction. No nonce is required
and no hash is treated as authority.

## 10. Deadline, pending work, close

The cache owns one configured timer per call, `deadlineMs` 100..30000, default 2000, not per
request. An `AbortSignal` goes to **both** `verify` and `extract`. `Promise.race` bounds **async
observable settlement only**: it cannot preempt synchronous blocking JS and cannot recall an issued
CDP command.

Timer and flight-slot lifecycle are tied to the **underlying chain's settlement**, not to the
client-visible return:

- The timer is cleared in the `finally` of the underlying chain, on **normal terminal settlement**
  (fulfilled or rejected). No timer survives a settled flight.
- On timeout the timer **fires once**: it marks the flight `dead`, aborts the signal, and settles the
  client-visible call as `UNAVAILABLE`. It **does not** release the still-unsettled flight and does
  not free its slot.
- The flight slot is released in that same `finally`, only when the underlying chain actually
  settles — **including** after the client deadline has already passed. So a slow call's work stays
  counted against `maxPendingFlights` until it really finishes.
- Late completion after a timeout may release the slot, but cannot insert and cannot return late
  success (`dead` + `gen` fence).
- There is **no** queue, **no** cancellation of the underlying work, and **no** preemption claim.
  `Promise.race` hides work; it does not stop it.

The slot is taken **before S4**. If all `maxPendingFlights` slots are occupied the call is refused
immediately with `UNAVAILABLE`, `flightsRejected++`, no queue entry and **no** `extract` call.

`revoke()` increments `gen`, marks every active flight `dead`, clears entries/families, keeps the
instance usable. `close()` does the same, additionally aborts every signal and denies new calls; it
never returns data. Neither claims underlying work was cancelled; the host owns instance and global
resource bounds.

**OPEN tradeoff:** a permanently unsettled `extract` holds a slot forever, making the pending cap an
availability ceiling (denial), not a leak. Owner MCP08; next probe: hang `extract`, fill all slots,
assert the next call is refused with no `extract`.

## 11. Miss taxonomy (optional, diagnostic)

Correctness is exact-key equality; labels never affect it. `family.sig` is written only on a
successful insert. Precedence, first difference wins: `loaderKey`, `sessionKey`, `attachGen`,
`docGen`, `domGen`, `subtreeGen`, `urlKey`. Exact key set, pre-zeroed, nothing else emitted:

| Label | Reachable when |
|---|---|
| `absent` | no version for extractor, or no family/exact-key record |
| `expired` | exact key found, `now >= exp` |
| `identity_changed` | `loaderKey` or `sessionKey` differs |
| `attach_changed` / `document_changed` / `dom_changed` / `subtree_changed` / `url_changed` | that field differs |
| `proof_unavailable` | provider returned `{ok:false}` |
| `quota` | extraction valid, insert did not fit |

Deliberately absent from the label set: `evicted` (no tombstone, so indistinguishable from never
stored; tracked only by the `evicted` counter), the revoked-vs-expired proof split (provider returns
one `{ok:false}`), and `timeout`/`auth`/`raced` (those end in `UNAVAILABLE`, not a miss payload;
counted instead).

## 12. Text bounds and redaction

Ordered, enforceable, never truncating: (1) result shape exactly `{text}`, reject lone surrogates;
(2) `utf8Bytes(text) > 262144` => `UNAVAILABLE`, `extractInvalid++`, no text; (3)
`retain = redactText(text, Infinity)` — the existing primitive, one pass; (4)
`utf8Bytes(retain) > 262144` => `UNAVAILABLE`, no text; (5) returned and retained value are the same
`retain`, no second copy and no later re-redaction; (6) `utf8Bytes(retain) > maxEntryBytes`
(default 65536) => return text with `stored:false`, `reason:"quota"`.

Non-claim: this is the store's existing pattern-based redaction, not a comprehensive secret scrub.

## 13. Alternative A vs B

**Who writes what.** Neither cache implementation mints an observation. The cache never calls
`store.put`, never returns an `obsId` and never creates or merges a capture. In **both**
alternatives the **external capture caller** performs `store.put` and receives a **new** `obsId` per
capture; the store's existing private blob dedup applies to that put. So "no write by the cache" and
"the caller puts in both designs" are the same statement, not a contradiction. The earlier claim
that B must accept a caller-supplied `obsId` or put on every hit was wrong and is withdrawn.

| | A: independent derived-text cache (selected) | B: private pointer index |
|---|---|---|
| Retains | second copy of retained text, bounded by `maxBytes` | key/sig metadata only |
| Hit path | no store call; unaffected by store LRU/evict | `store.get` miss becomes cache miss |
| Revocation | `revoke()` drops text immediately | hit availability follows artifact TTL/revoke/evict |
| Coupling | none to store quota or LRU | coupled to store quota, TTL, 64-entry LRU |

**Selected: A.** Derived text retention stays independent of artifact lifecycle, so revoking an
observation or citation does not silently change cache behaviour; a hit cannot be evicted by
unrelated store pressure; and the plan forbids the cache becoming a store or ingest path. A's real
cost is duplicated text, bounded by `maxBytes` and reported in `stats().bytes`. No performance,
hit-rate or latency promise. Coordination gap, explicit: `store.revokeAll()` does **not** flush this
cache; a host wiring claiming owner-wide forget must also call `cache.revoke()`, and that wiring is
**OPEN and not implemented** (D03). The private blob digest inside the store is not an authority.

## 14. Acceptance plan (proposed, not executed)

Positive control before every falsifying assertion. Missing-module RED is scaffolding, never business
RED. The provider is a fake sealed verifier whose current state and verdict the test controls.

| # | Case | Falsifying assertion |
|---|---|---|
| A | hit | 2nd call skips `extract`, identical text, `fresh:true` |
| B/C | unknown proof, then late known proof | miss, `fresh:false`, `stored:false`, sanitized text under §3; when the provider later returns `ok:true`, no entry exists and the next call still extracts |
| D-H | identity dims | loader / `subtreeGen` / `urlKey` / `attachGen`+`sessionKey` / `docGen`+`domGen` each give their own label; doc vs dom distinct |
| I | extractor change | `find` vs `read_text` -> `absent`, no cross-hit |
| J | options container semantics | plain object: reordered keys -> **hit**, changed value -> `absent`, `undefined`/function/accessor/symbol/non-enumerable-extra -> `BAD_ARGS`; array: dense with one non-enumerable **index** -> accepted, hole or own extra key -> `BAD_ARGS`; depth > 4 / >8192 B -> `BAD_ARGS` |
| K | validation first | bad extractor + unavailable proof -> `BAD_ARGS`, 0 `verify`, 0 `extract` |
| L1-L4 | hold final verify, then withdraw / `revoke()` / `close()` / deadline | each `UNAVAILABLE`, no text, no insert, no repopulation |
| M | envelope advanced mid-flight | final verify sees a different `loaderKey` -> `UNAVAILABLE`, no insert |
| N | unknown-proof success | `stored:false`, never cached, `fresh:false` |
| O | `exp` variants | absent -> `now+ttlMs`; `null` -> `UNAVAILABLE`; equality -> `proof_unavailable`; no `min` over `undefined` |
| P | missing version | no key, no lookup, extract runs, `stored:false`, `reason:"absent"` |
| Q | constructor binding | `extract` gets only `{extractor,options}`+signal, never proof/envelope/target; foreign proof -> `proof_unavailable`, only the bound target called |
| R | raw options mutated after call | key and extractor input unchanged |
| S | LRU at fixed clock | victim is the oldest **operation**, not the oldest timestamp |
| S2 | `stored` semantics | hit -> `true`; admitted miss -> `true`; uncacheable fallback -> `false`; quota skip -> `false`; a following `store.put` may still be refused by store quota, so `stored:true` is never read as store admission |
| T | text caps | raw 262145 -> `UNAVAILABLE`; retained over entry cap only -> `stored:false` `quota`, text returned |
| U | pending cap | hang `extract`, fill `maxPendingFlights`, next call `UNAVAILABLE` with no `extract`; a timed-out flight still holds its slot |
| U2 | timer/slot settlement | normal terminal settlement clears the timer (no surviving timer); timeout fires **once**, marks `dead`, aborts the signal, returns `UNAVAILABLE`, and does **not** free a still-unsettled slot; no queue or cancel is observed |
| V/W | accounting, stats, counters | `bytes` equals measured entry+family JSON; key set fixed after 50 distinct URLs; no text/URL/owner/key serialized; counters saturate, never wrap |
| X | pointer alternative | analysis only; recorded as §13 tradeoff, no code |

## 15. D01-D10 (all product rows OPEN)

Design coverage and product coverage are separate. Nothing is implemented, so `COVERED` would be
false for every row.

| ID | Scoped invariant (design ref) | Product | Owner / next probe | Impact |
|---|---|---|---|---|
| D01 | request/options shape: plain-object enumerable own data properties vs dense arrays with index enumerability irrelevant; symbols, accessors, non-enumerable extras, holes, other container kinds, depth, 8 KiB; legal hidden index accepted; validation before any callback (§5, S0) | **OPEN** | MCP08; K, J | malformed input could reach extraction |
| D02 | text empty/1/cap-1/cap/cap+1; `ttlMs` 1/900000/900001; `deadlineMs` 100/30000; gens 0/MAX; `exp` absent/null/equality (§4, §8, §12) | **OPEN** | MCP08; O, T | bounds unproven |
| D03 | per-call `owner.verify`; no caller owner/hash/target; freshness is not authority; constructor binding declared; foreign-proof isolation; `revokeAll` vs `revoke` coordination (§3, §7, §13) | **OPEN** | MCP08 + adapter owner; Q, K, L1-L3, adapter "unbound wiring rejected" | cross-owner or unbound extraction would be a leak; host wiring unverified |
| D04 | 8-dim identity in key; `docGen` vs `domGen`; current-state comparison; unknown -> miss; final verify exact equality (§4, §6, S10) | **OPEN** | MCP08 + `ER-NX01B`; D-H, M; live probe only after NX01B PASS | core value unproven; live blocked |
| D05 | TTL; LRU by operation order; family LRU; `revoke`; `close`; no resurrection across versions (§8-§10) | **OPEN** | MCP08; S, L2, L3, P | stale or revoked state could survive |
| D06 | one flight; fence after each of three awaits; generation fence; no late insert; bounded pending work; slot released only on underlying settlement (§7, §10) | **OPEN** | MCP08; L1-L4, M, U, U2 | a dead flight could repopulate |
| D07 | cache-owned deadline; `AbortSignal`; timer cleared on terminal settlement in `finally`; timeout fires once, marks `dead`, does not release an unsettled slot; no populate or success after deadline; honest sync/CDP limits; clock failure outcome (§2, §10) | **OPEN** | MCP08; L4, U, U2, V/W | unbounded, late or unslotted success was the earlier defect |
| D08 | two static codes; no reflection; no partial text; no false `fresh`; `stored` means cache retention only, never store admission; uncacheable branch labelled (§7) | **OPEN** | MCP08; B/C, S2, error table | a raw error or false freshness/admission claim could leak |
| D09 | entries+families counted; atomic insert; saturating counters; constant-shape stats; `.mjs` raw <= 245 KiB. Extension gzip EXCLUDED (MCP-only, `lib/**` delta 0) (§8, §12) | **OPEN** | MCP08; T, V/W | under-reported memory or leaking metric |
| D10 | positive control before each falsifying case; fake sealed provider; missing-module RED labelled scaffold (§14) | **OPEN** | MCP08; the 20 proposed case groups | a green suite could prove the wrong contract |

## 16. Scope

Docs only. No source, test, `package.json`, `lib/**`, `memory/**`, `ACTION_SPECS`, public tool, new
error code, dependency, graph update or browser access. No edit to `ERROR-REGISTRY.md`,
`ADR-BROWSER-IDENTITY-BUDGET.md`, `PLAN-BROWSER-NEXT.md` or `HANDOFF-BROWSER-NEXT.md`.

Limits: no benchmark, hit rate or memory measurement; duplicate concurrent extraction accepted; an
issued extraction cannot be cancelled; key material is dropped on `close()` but JS cannot prove
zeroing; the cache never authorizes an action, never returns action refs, never asserts answer truth.
