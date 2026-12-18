# Snapshot observation over MCP

The four observation actions run in the existing `chrome_page` MCP group.
They add no extension tool or permission. The initial extractor is **snapshot
only**, root document only. `read_text`, `find`, arbitrary evaluation and crawl
are not observation extractors in this delivery.

```json
{"action":"observe","tabId":123,"browser":"exact-browser-id","extractor":"snapshot","maxNodes":200,"maxChars":8192}
{"action":"observe_read","obsId":"returned-observation-id","maxChars":8192}
{"action":"observe_read","cursor":"returned-nextCursor","maxChars":8192}
{"action":"observe_cite","obsId":"returned-observation-id","spans":[{"start":0,"end":20}],"maxChars":8192}
{"action":"observe_revoke","obsId":"returned-observation-id"}
{"action":"observe_revoke"}
```

`tabId` is explicit. A browser may be omitted only when exactly one is connected;
ambiguous labels fail. After resolution the bridge pins the exact browser, with
one forwarding attempt and no fallback. Caller owner/proof/text inputs are
rejected. The stdio session owns its RAM-only store, cursor signing key and caches.
Two sessions cannot read each other's IDs.

The extension supplies a stable capture's own identity, and fences the metadata
read/capture revision. An initial identity bootstrap or concurrent navigation can
therefore yield `E_OBS_UNAVAILABLE`; a later explicit observe may succeed. The
host never treats page text as authority. Capture verification compares exact
identity and normalized snapshot content. It freshly captures even for cache
verification, so **cache hits do not establish fewer CDP calls**. Cache reuse only
covers the exact snapshot/options combination. A changed/unknown proof, owner
denial, deadline, close or forget cannot return a pending fresh result.

Every observe creates a new opaque `obsId`, including on cache hits. It returns
the first historical page plus the fixed-size `cache:{hit}` diagnostic. `hit`
records that this call used the cache at its lookup boundary; it does not promise
that the cache entry remains retained or fresh when the public result arrives.
`maxChars` (1024–32768) bounds the historical page; these fixed diagnostics add
at most 30 characters. Historical `usedChars` measures that page, not diagnostics.
Use **either** `obsId` **or** `cursor` for subsequent reads. Follow `nextCursor`
until `complete:true`; a bounded snapshot may itself omit AX nodes (`maxNodes`).
This is not a claim to have captured all page content.

Reads and citations make zero browser calls. They are always historical and
untrusted, with `currentState:"unknown"` and `liveActionRefs:[]`. Visible node
reference tokens are removed before retention. Never use a historical quote or
ID to authorize a live action. Citation spans are UTF-16 offsets into the
retained normalized/redacted text and mean observed support, not factual truth.

Owner-wide revoke closes every cache, replaces the store and destroys the old
cursor key. It fences pending captures and prevents old IDs/cursors/citations
from returning text. Another owner's store remains available. Single-ID revoke
removes that retained observation; it does not clear other observations or stop
future authorized captures of the same page. Disconnect/auth denial prevents
access; process termination discards all RAM state.

### Cursor revocation error codes are asymmetric by design (FROZEN)

A `cursor` is only minted when a read is truncated (`complete:false`), and it is
keyed to the *issuing* stdio session's RAM store. Two different revokes therefore
refuse the same old cursor with two different codes. This asymmetry was reviewed
and **frozen as the contract**: it is intentional behavior, not a bug, and the
codes must not be "fixed" to match.

| Revoke performed | Old cursor fails with | Why |
|---|---|---|
| Single `obsId` (`observe_revoke{obsId}`) | `E_OBS_UNAVAILABLE` | The HMAC key survives, so the token still decodes; the retained entry behind `o` is gone, so the lookup is unavailable. |
| Owner-wide forget (`observe_revoke{}`) | `E_OBS_BAD_ARGS` | The store is replaced and its key is zeroed (`codecKey.fill(0)`), so the token cannot even be authenticated; decode fails before any lookup. |

Citations behave the same way as reads for the single-revoke case: `observe_cite`
takes `obsId` only (never a cursor), so "cite refusal" means citing an `obsId`
that has been revoked, and it fails `E_OBS_UNAVAILABLE`.

This is not an attack oracle: a cursor is only ever issued to, and accepted from,
its own owning session. A foreign cursor is rejected at the MAC before any entry
lookup (`E_OBS_BAD_ARGS`), and no cross-owner probe can distinguish "revoked" from
"never existed". Do not rely on the specific code to infer *why* a cursor failed;
treat both codes as "no text will be returned" and take a fresh `observe`.

Bounds: four pending observes; at most sixteen browser/tab/options targets per
session, no target queue; store/cache primitives retain their own byte, TTL and
entry caps. Owner-wide forget releases targets. No persistent memory grant is
created by observation. The separate opt-in memory companion keeps its own policy.

## Advisory control summary on `snapshot` (opt-in, separate from observation)

This is a **different** feature from the four observation actions above. `observe`,
`observe_read`, `observe_cite` and `observe_revoke` remain the retained,
owner-scoped, historical/citable path. The control summary is a **single
read-only snapshot option** that adds advisory control metadata to that one
reply. It creates **no retained observation and no `obsId`** in the observe store,
so there is nothing to read back, cite or revoke later. Ordinary `snapshot`
caching is **unchanged** — the flag does not disable or alter the normal AX
cache, the snapshot baseline, or the existing per-client store entry.

```json
{"action":"snapshot","tabId":123,"controlSummary":true}
```

- **Default is off.** With `controlSummary` absent or `false`, `snapshot` returns
  exactly what it returns today. No header, no extra output.
- With `controlSummary:true`, the public reply is the normal snapshot text plus a
  fixed advisory header on the **first line**:

```
[control-summary advisory=true untrusted=true visibilityMeasured=false emitted=<n> observed=<n> truncated=<true|false> capped=<true|false>]
```

Reading that header:

- `emitted` / `observed` are counts of control rows emitted vs matched, not option
  totals.
- `truncated=true` means rows were dropped by a cap or the byte budget — including
  the case where zero rows survive. If it is absent from your reading, do not
  assume completeness.
- `capped=true` means a node/edge/count cap stopped the walk.
- Any field showing `unknown` means the metadata was absent or unreadable.
  **`unknown` is never a fabricated `0` or `false`**, because `0` is a real
  measured count.

What the per-control data means, and what it does not:

- **Counts are observed AX option counts, not logical totals.** The counted roles
  are exactly `option`, `menuitem`, `menuitemcheckbox` and `menuitemradio`
  (`treeitem` is not an option). A count is what this AX read observed inside the
  control's owned subtree under the caps — never a declared `aria-setsize`, never
  a virtualized list's real length, and never a page-wide total.
- **AX presence is not visibility.** Hidden or `display:none` options can still
  appear in the AX tree, so no field here claims an option is visible, shown, or
  what the user sees. The contract sets `visibilityMeasured=false` for that reason.
- **Collapsed controls report unknown, not zero.** When a collapsed ARIA combobox
  has no popup subtree and no resolvable `controls` relation, the option count is
  absent/unknown. It is never reported as `0`.
- **Active descendant is not selection.** Focus/active-descendant is reported
  separately from `selected`. A focused item is not a selected one, and a missing
  `selected` property yields `unknown` rather than `false`.
- **Main document tree only.** The summary is computed from the top-level AX tree;
  frame contents are out of scope. The caps are 2000 nodes, 4000 edges, 20
  controls, 200 options per control, 8 labels per control and a 4096-byte output
  budget.
- **No action is taken.** Nothing is clicked, opened or mutated, and no dropdown
  is expanded to read it. A collapsed popup stays unread.

Public payload shape: the client receives the **text control summary plus the
header** — that is, the normal snapshot text with the rendered advisory flags
(`sum=`, `scan=`, `sel=`, `ad=`, and the per-control `sum=` token) as page-level
text. The **typed JSON** row array `data.controls` is **not exposed** to an MCP
client; `sum=`/`scan=` are *rendered advisory text*, not typed JSON fields. No
producer identity field values (`identity`, `revision`, `epoch`, `loaderId`,
session or frame identifiers) are exposed; ordinary page text may of course
contain such words as content, and that is not a leak. Do not build a client on
typed JSON or on producer identity values from this option.

Status: a clean packaged live acceptance run **was executed on 2026-11-11** against the clean unsigned
candidate and returned a **scoped PASS** — 35/35 required live cases, 238/238 offline controls and 7/7
public projection cases, with cleanup confirmed and a natural exit. That scope is **one Chrome 157
build, the main AX tree, and the named public text surface only**: 26 design cases remain unexecuted
and the inherited document-identity (`D04`) limitation is still open. It is not a broader release
claim, and the output stays advisory and untrusted for anything outside that scope.

Verification entrypoints (source checkout; test files are not shipped in the ZIP):

```sh
node --test mcp/test/observation-controller.test.mjs
node --test mcp/test/observation-stdio.test.mjs
node test/live/native-select.mjs
```

The stdio test uses real MCP, WebSocket and registered extension modules with
mocked chrome transport. The native-select task harness uses a real isolated
Chromium DOM but is not an extension installation/pairing test. Current delivery
results and source provenance are recorded in the source-checkout-only
[project status](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/blob/feat/browser-next-delivery-20261108/docs/PROJECT-STATUS.md).
