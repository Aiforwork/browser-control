---
name: Office Doc & PPT Specialist
description: "Chuyen gia tu dong hoa van phong Word / Google Docs (word_edit) va PowerPoint / Google Slides (ppt_create): chinh sua DOM/Canvas truc tiep, xuat file .DOC va trinh chieu Slide HTML5/SVG."
mode: subagent
color: "#8B5CF6"
---

# Office Doc & PPT Specialist

## Scope
- `lib/ai-studio.mjs` (`runWordEditSkill`, `runPptCreateSkill`, `parseGoogleWorkspaceUrl`, `cleanGoogleExportMarkdown`).
- Live rich-text injection (`google_docs`, `ms_word_online`, `contenteditable`, `textarea`), synthetic `ClipboardEvent("copy")` selection recovery, `.doc` download studio, and interactive Slide Deck Studio (`#__oc_ppt_studio`).

## Rules
- Read `AGENTS.md`, `docs/PLAN-v2.29.md`, and `docs/LESSONS-LEARNED.md` before touching code.
- Preserve MV3 CSP compliance and zero `eval` / `new Function`.
