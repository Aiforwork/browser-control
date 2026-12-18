# Changelog

## 2.42.0 (2026-11-05)

- Snapshot marks ambiguous interactive role/name labels per frame with `[dup=n/N]`; bounded metadata includes at most 40 groups and 200 returned refs. These are warnings, not selectors or proof of uniqueness.
- `snapshot {diff:true}` reports `reused` only for an exact immediately preceding observation with the same client, tab, known epoch, title, scope and stable refs. Text nodes with generation-based fallback refs conservatively prevent reuse. Navigation, frame errors and requested boxes refuse reuse.
- `unifiedDiff` adds a convenience view of represented change-page ops, capped at 80 ops and 2048 JSON-serialized characters. Overflow returns `null` with `unifiedDiffTruncated:true`. Structural changes the legacy delta cannot represent return `null` with truthful `changed:true`; empty change pages do not claim unchanged.
- `read_text` returns `contentScope` and `scanExhaustive`. Exhaustive applies only to the selected extractor's declared scope and limits; closed shadow DOM, unobserved frames, virtual/lazy content and OCR remain unknown.
- Opt-in `mode:"fit"` prunes text with a bounded DOM heuristic in document order: at most 5000 visited nodes, 500 candidates and 200000 examined UTF-16 code units, plus the caller's output cap. It is not a summary or a guarantee of article completeness.
- `E_TIMEOUT` / `E_CDP_TIMEOUT` include `details.effectState:"unknown"` for potentially mutating operations and `"none"` for explicitly read-only operations. Inspect the page before retrying an unknown outcome. Existing retry, policy and confirmation behavior is retained.
- Browser performance capture adds owned `perf_trace` start/status/stop actions with a bounded CDP stream and a saved local archive; interrupted recordings are not resumed automatically. `perf_insights` combines bounded read-only observations, retains missing vitals as `null`, and reports CSS usage as unavailable rather than inventing coverage. See [performance tracing](docs/PERF-TRACE.md).
- Portable MCP packaging includes the Insights controller/entry module, launcher, doctor and dependency metadata, with a check that imported local runtime files are present. The contract gate now compares the actual registered handler map with protocol/MCP mappings, so an orphan source registration cannot satisfy it.
- Validation: **1121 test**, 97 tools and 6 permissions. Final gate/package evidence is coordinator-owned. Scratch Chrome checks covered extraction caps, fit text, duplicate refs, unchanged stable-ref reuse and a button mutation diff; no desktop feature or new runtime dependency was added.
- Gzip caps were separately approved at 186 KiB legacy JavaScript / 370 KiB total library; the per-file 64 KiB raw limit remains. The three optional memory MCP tools are separate from the 97 browser tools.

Earlier release history is retained in the [README changelog](README.md#changelog).
