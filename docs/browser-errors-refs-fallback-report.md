# Browser-control error slice: refs, find, and fallback

## Scope

This slice covers report items 2, 4, 5, 7, 9, and 14 that are owned by the extension control plane. Page-specific panel state and a stopped local server remain environment/application observations.

## Findings and changes

- `click` already returns `data.via` and `data.domFallbackReason`. The DOM path is therefore distinguishable from CDP dispatch in structured results; no second fallback implementation was added.
- `find` now honors `exact:true` against the accessible element name. This avoids treating a longer similarly labeled textbox as the requested target and gives the caller one deterministic ref to use.
- `find` defaults to a fresh AX read (`force:true`) unless the caller explicitly opts into cache reuse. This reduces the chance of a stale/empty lookup during panel or viewport changes while preserving an explicit cache path for bounded callers.
- Snapshot refs continue to be generation/client scoped through `SnapshotStore`; missing snapshot, stale generation, and missing ref fail before CDP dispatch. Existing tests cover those fences.

## Validation

`node --test test/integration/multi-client.test.mjs` — 9/9 passed, including a regression where two textboxes share a label prefix and exact find must return only `Layer name`.

## Not fixed in this slice

- `E_TAB_BACKGROUND` and modifier delivery require the input-dispatch owner.
- Panel toggle mismatch and dock occlusion require a controlled live reproduction to distinguish page hit targets from extension dispatch.
- A previous snapshot ref becoming invalid after a new snapshot is expected ref lifetime behavior; callers must use the newest ref. The action fence remains fail-closed.
