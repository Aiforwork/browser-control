# Attribution

## Repos downloaded for evaluation

| Repo | Commit | License | Dùng gì |
|---|---|---|---|
| [msitarzewski/agency-agents](https://github.com/msitarzewski/agency-agents) | `4e3ac3c` (2026-10-19) | MIT | Cấu trúc agent (identity/mission/workflow/deliverables), frontmatter OpenCode; 12 agent trong `.opencode/agents/` được viết lại cho browser-control |
| [DeusData/codebase-memory-mcp](https://github.com/DeusData/codebase-memory-mcp) | `10ab613` (2026-10-22) | MIT | Index repo (704 node / 1861 edge), architecture/hotspot/boundary; xem `docs/GRAPH-AUDIT.md` |

Vị trí local:

```
D:/Project/Tools/vendor/agency-agents
D:/Project/Tools/vendor/codebase-memory-mcp
```

## Skills đã dùng

- `reverse-engineer-anything` — đọc hướng dẫn; không mở binary vì target là
  source JS đầy đủ. Các nguyên tắc “evidence > inference”, “coverage caveat”,
  “runtime vs static” được áp dụng vào audit.
- `find-reverse-engineered` — tra index `awesome-reverse-engineered`; tìm thấy
  `js-reverse-mcp` (Chrome debugging/breakpoints/network, Apache-2.0) và
  `ios-webkit-debug-proxy`. Đã đối chiếu ý tưởng network/console; **không clone**
  vì repo này đã có CDP layer và thêm dependency không cần thiết.
- `codebase-memory` — dùng MCP graph để lấy architecture/hotspots.

## Ghi chú license

- Nội dung agent trong `.opencode/agents/` là **bản viết lại** cho dự án này,
  không copy nguyên văn từ agency-agents. Giữ attribution theo MIT.
- Không có code GPL/AGPL được đưa vào extension.
- Icon PNG sinh bằng `scripts/make-icons.mjs` (zlib của Node), không dùng asset
  bên ngoài.

## Browser-only source upgrades (2.42.0, 2026-11-05)

These focused source readings informed local implementations; they do not establish full upstream feature parity or runtime performance. The upstream repositories were not installed, built or executed for this batch. No desktop/OS-control component was incorporated. Source reuse was authorized by the user; applicable upstream copyright and license notices remain relevant for any future copied component.

Evidence level: **E2-static** (selected files read). No upstream repo was run, so nothing here is E3-runtime, and functional resemblance is not evidence of direct code reuse. All clones are shallow depth=1, so historical influence stays `unproven`.

Object names, algorithm classes and file names come from reading the pinned sources. The local code is written for the extension's own store, dispatcher and capability registry. In the reviewed static scope we found no upstream implementation file copied wholesale, but that is an absence of evidence, not proof; shallow clones carry no history, so `applied-direct` is not claimed for any of these upstream repos. The only byte-exact handoff in this batch is the internal Insights analyzer (`mcp/perf-insights.mjs`), which is this project's own module and not an upstream source.

| Source at pinned commit | Selected implementation read | Local use |
|---|---|---|
| [vercel-labs/agent-browser](https://github.com/vercel-labs/agent-browser/tree/6682da310c75bed8af340b39cc10b7f71bded155) | `cli/src/native/snapshot.rs` RoleNameTracker; `cli/src/native/diff.rs` diff_snapshots/diff_unified | Per-frame ambiguity warnings using JSON tuples and a bounded convenience rendering of existing stable-ref delta ops. The local implementation has no Rust tracker, delimiter key or Myers port; it emits advisory markers from its own stable refs. |
| [Tencent/BrowserSkill](https://github.com/Tencent/BrowserSkill/tree/c4524427981f26238295a5a93bd8ec00e7951133) | `crates/bsk-cli/src/cli/observation_view.rs` attach/digest/dispatch; observation protocol; `crates/bsk-cli/src/daemon/queue.rs` input_effect_data and link_failure_error | Exact-predecessor evidence checks and conservative unknown-effect reporting. The extension uses its own capability registry, dispatcher and in-memory snapshot store; there is no Rust daemon or file-based observation loader in the local implementation. |
| [Panniantong/Agent-Reach](https://github.com/Panniantong/Agent-Reach/tree/c62128afe64c9bb624360d683db6036502535a3a) | `agent_reach/runtime/public_web.py` attempt/_readable; `runtime/result.py` envelope/classify/hints | Explicit scope/clipping metadata and recovery guidance. Public-route access claims do not transfer to an arbitrary open user tab; the local implementation adds no router or multi-backend fallback. |
| [unclecode/crawl4ai](https://github.com/unclecode/crawl4ai/tree/cae74b203a33994f7e13b9052c3b0d5c93daa0e6) | `crawl4ai/content_filter_strategy.py` PruningContentFilter, filter_content/_prune_tree/scoring and class/id weighting | A smaller dependency-free bounded DOM density/link heuristic for opt-in fit text. The local implementation uses no BeautifulSoup/lxml/rank_bm25/LLM runtime and no Python port; it does not reproduce the upstream fit/citation pipeline. |

The complete bounded contracts, source locations, limitations and rollback paths are recorded in [PLAN-BROWSER-UPGRADES.md](PLAN-BROWSER-UPGRADES.md). The wider partial repo audits remain in [REPO-CAPABILITY-AUDIT.md](REPO-CAPABILITY-AUDIT.md) and [REPO-FEATURE-BACKLOG.md](REPO-FEATURE-BACKLOG.md). The current per-repository "applied / missing / excluded" table is in [REPORT-BROWSER-UPGRADES-CHECKPOINT.md](REPORT-BROWSER-UPGRADES-CHECKPOINT.md) §5. Three sources are excluded entirely from this browser-only release (agent-desktop, UFO, OmniParser); Agent-S contributes only in-page pointer/typing behaviour, with its desktop and agent-loop parts excluded.

Development tooling attribution (graphify, codebase-memory-mcp) is unchanged: both are used to query this repository's structure and are **not** runtime dependencies of the extension. The web-memory companion and its retrieval sources are separate from the 97 browser handlers described here.
