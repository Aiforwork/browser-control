# OpenCode Browser Control — Style Reference (`DESIGN.md`)

> **A Machinist's Nocturnal Control Center.** Inspired by [Refero Styles (`styles.refero.design`)](https://styles.refero.design/) — combining **v0 by Vercel** (*A Machinist's Blueprint: precision primitives, strict 8px/12px radii, tabular numeric discipline*) and **Evervault / SST** (*Nocturnal Obsidian Surfaces: layered dark slate tiers, cool off-white typography `#ececfb`, hairline structural borders, zero visual noise*).

**Themes:** `dark` (default nocturnal obsidian) · `light` (machinist's white blueprint) · `system`

---

## 1. Tokens — Colors

### Dark Theme (`:root`, `:root[data-theme="dark"]`)

| Name | Value | Token | Role |
|------|-------|-------|------|
| Void Canvas | `#090b10` | `--bg` | Primary page & popup background canvas |
| Obsidian Surface | `#11151f` | `--panel` | Elevated cards, panels, and primary containers |
| Slate Layer | `#171c28` | `--panel-2` | Inset surfaces, inputs, code blocks, KPI strip |
| Surface Hover | `#1e2536` | `--panel-hover` | Interactive hover state for secondary buttons and rows |
| Carbon Hairline | `#252d3f` | `--border` | 1px structural borders, card edges, button outlines |
| Subtle Divider | `rgba(37, 45, 63, 0.65)` | `--border-subtle` | Hairline row separators and collapsible headers |
| Frost White | `#ececfb` | `--text` | Primary headings, active tabs, and high-contrast values (avoids harsh `#ffffff` glare) |
| Fog Text | `#949db3` | `--muted` | Secondary labels, helper descriptions, inactive tabs |
| Signal Emerald | `#22c55e` | `--accent` | Connected status indicator, active tab bar indicator |
| Emerald Highlight | `#4ade80` | `--accent-2` | Primary action text & focus-visible ring |
| Diagnostic Crimson | `#ef4444` | `--danger` | Red error banner border, critical root-cause badge |
| Crimson Text | `#fca5a5` | `--danger-2` | Error title and root-cause (`why`) emphasis text |
| Crimson Surface | `rgba(239, 68, 68, 0.11)` | `--danger-bg` | `#last-error.error-box` background surface |

### Light Theme (`:root[data-theme="light"]` — v0 by Vercel Blueprint)

| Name | Value | Token | Role |
|------|-------|-------|------|
| Blueprint Canvas | `#f6f8fb` | `--bg` | Primary page background |
| Paper White | `#ffffff` | `--panel` | Elevated cards and panels |
| Drafting Slate | `#f1f5f9` | `--panel-2` | Inset inputs, KPI strip, and code blocks |
| Blueprint Line | `#dce3ee` | `--border` | 1px solid structural borders |
| Machinist Ink | `#0f172a` | `--text` | Primary text and headings |
| Subtext Slate | `#475569` | `--muted` | Secondary labels and descriptions |
| Crimson Ink | `#b91c1c` | `--danger` | Red error banner border and badge |

---

## 2. Tokens — Typography (Strict 4-Step Scale)

To eliminate `TYPOGRAPHY_SPRAWL`, the entire UI uses **strictly 4 font-size tokens** (`--fs-xs`, `--fs-sm`, `--fs-base`, `--fs-lg`) across two font stacks:

- **UI Sans (`--font-sans`)**: `"Inter", "Segoe UI", system-ui, -apple-system, sans-serif`
- **Technical Mono (`--font-mono`)**: `"JetBrains Mono", "Cascadia Code", ui-monospace, Consolas, monospace`

| Token | Size | Line Height | Tracking | Role |
|-------|------|-------------|----------|------|
| `--fs-xs` | `11px` | `1.35` | `0.02em` (`0.05em` uppercase) | Micro-labels, badges, tab bar buttons, secondary telemetry strip |
| `--fs-sm` | `12px` | `1.45` | `normal` | Buttons, inputs, code snippets, table cells, helper descriptions |
| `--fs-base` | `13px` | `1.45` | `-0.01em` | Body copy, card section titles, status headline |
| `--fs-lg` | `15px` | `1.25` | `-0.02em` | Brand title & primary 4-KPI tabular numbers (`font-variant-numeric: tabular-nums`) |

---

## 3. Spacing, Radii & Layout Architecture

- **Base Spacing Unit**: `4px` (`4px`, `8px`, `12px`, `16px`).
- **Border Radius Tokens**:
  - `--radius-sm: 7px` (buttons, inputs, badges, tabs)
  - `--radius: 10px` (cards, panels, diagnostic error banner)
  - `9999px` (status pills and dots)
- **Dual-Mode Responsive Architecture**:
  1. **Popup Mode (`390px` width)**: Single-column tabbed view (`Status | Policy | Trace | Tools | Baselines | Leases`). Zero horizontal overflow (`overflow-x: hidden`), all 6 tab labels visible without ellipsis, wrapping action toolbars so buttons never clip on the right edge.
  2. **Dashboard Mode (`?view=dashboard` / `?mode=dashboard` / `>= 960px`)**: Full-window `1440px` max-width 3-column Bento Grid (`360px` Status & Guardrails · `minmax(420px, 1fr)` Trace & Tools · `400px` Baselines & Leases) with a toggleable Workspace View mode (`Grid 6 Bảng` vs `Chế độ Tab`).

---

## 4. Do's & Don'ts (Finish-Gate Contract)

### Do
- Keep `#last-error.error-box` **Red** (`--danger` / `--danger-bg`) with 4-layer root-cause hierarchy:
  1. Error Code + Tool + Timestamp + Action Buttons (`Quét lại DOM`, `Copy lỗi`, `×`)
  2. Technical Message (`#last-error-message`)
  3. Highlighted Root Cause (`#last-error-why` — *"Nguyên nhân gốc"*)
  4. Actionable Remediation (`#last-error-hint` — *"Cách khắc phục"*) + collapsible JSON context (`#last-error-details-wrap`)
- Ensure every interactive button, tab, link, and checkbox label meets the minimum hit target (`>= 24x20px`).
- Use `flex-wrap: wrap` on all card headers and action bars so buttons never clip at `390px`.
- Enforce `tabular-nums` on all counters, durations, and timestamps.

### Don't
- Never use more than 4 distinct font sizes across `popup.css` (`fontScaleCount <= 6` in `audit { mode: "ui_ux" }`).
- Never allow `scrollWidth > clientWidth` in either `390px` Popup mode or `1360px` Dashboard mode.
---

## 5. Extension Ecosystem & Architecture Benchmark (`2025–2026`)

In addition to **Refero Styles (`styles.refero.design`)**, the extension UI/UX and architecture synthesize best practices from the leading Chrome Extension MV3 ecosystems:

1. **Frameworks & Boilerplates**:
   - **Plasmo (`plasmo.com`)**: Shadow DOM CSS isolation (`attachShadow({ mode: "open" })` with `:host { all: initial }`) used in `emulate { action: "hud_overlay" }` (`#__oc_hud_host__`) so in-page Agent HUD overlays never leak or inherit host page styles.
   - **WXT (`wxt.dev`) & `chrome-extension-boilerplate-react-vite`**: Multi-surface entrypoint architecture (`?mode=popup` `390px` · `?view=sidepanel` `360–560px` · `?view=dashboard` `1360–1440px` 3-column Bento Grid) with zero-step ES module loading and strict `128KB` gzipped `lib/` budget.
2. **Design Kits & Component Libraries**:
   - **Figma Community / UI8 / Dribbble**: Chrome Extension Popup (`390×600px`), Side Panel (`400×800px`), and Material 3 / Chrome Web Store native surface hierarchy.
   - **Shadcn/ui + Tailwind CSS & Radix UI**: High-contrast border tokens (`--border: #252d3f`), focus-visible rings (`2px solid var(--accent-2)`), accessible `role="tablist"` roving tabindex, and unstyled/isolated primitives.
   - **Lucide / Tabler Icons**: Crisp `14×14px` 2px-stroke inline SVG icons (`.icon-svg`) in the header bar for zero-bloat retina rendering.
3. **Chrome Web Store Production References**:
   - **Popup Patterns** (*Bitwarden, Grammarly, Pocket, MaxFocus*): Compact header + `⌘K / Ctrl+K` Command Palette (`.cmd-bar`) + 6-tab bar + 4-KPI strip.
   - **Side Panel / AI Assistant Patterns** (*Monica AI, Harpa AI, Merlin, Notion Web Clipper*): Dedicated Side Panel mode (`#open-sidepanel` / `?view=sidepanel`) for persistent side-by-side agent supervision.
   - **Content Script HUD Patterns** (*Loom, Honey, Scribe*): Non-intrusive floating Shadow DOM HUD pill (`emulate { action: "hud_overlay" }` / `#hud-overlay-toggle`) displaying live Agent & Responsive QA status.
   - **Multi-Screen Responsive & MCP Servers** (*Responsively App, `@modelcontextprotocol/server-playwright`, `@modelcontextprotocol/server-puppeteer`, `@browserbasehq/mcp-server-browserbase`*): 10 device presets, 3x viewport sweep (`audit { mode: "responsive" }`), auto `@media` CSS fixes, synchronized multi-tab mirroring (`emulate { action: "sync_mirror" }`), and 1-click Playwright test export.
   - **DrawSI MCP Co-Design (`http://127.0.0.1:5173/?doc=doc_ee6870014fca4475aba3`)**: Synchronized 1:1 with the current project UI (`Status | Policy | Trace | Tools | Baselines | Leases`, 4-KPI strip, strictly red `#last-error` root-cause card, 3-Screen Responsive Matrix `#responsive-matrix-cards`, and Shadow DOM HUD) via `@drawsi/mcp` (`design_system_get`, `node_inspect_handoff`, `proposal_create`), with extracted W3C tokens and CSS/React/HTML handoff persisted in [`docs/drawsi-mcp-handoff.json`](docs/drawsi-mcp-handoff.json).
