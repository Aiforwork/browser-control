# Lane `wave4-research` — read-only research, then a plan

Model: Qoder `dfmodel` (DeepSeek-Flash), thinking max. Mode: subagent.

## Mission

Produce evidence that a wave-4 surface exists, behaves as claimed on the web
platform, and can be observed after an action. No code. No test edits.

## Start

Print the plan block from `docs/human/WAVE-4-ORCHESTRATION.md` section 5, then
`node scripts/wave4-doctor.mjs --lane wave4-research --plan <file>`.

## Research (mandatory, before writing)

- At least **3 independent sources**, from at least **2 domains**.
- One practitioner source: an X/Twitter thread, GitHub issue or discussion,
  Reddit thread, or StackOverflow answer that describes the behaviour in the
  field.
- One primary source: MDN, Chrome DevTools Protocol reference, WHATWG/W3C spec,
  or a Chromium bug/commit.
- Prefer surfaces that a page can observe (`pointerType`, `maxTouches`,
  `Sensor` events, `navigator.getBattery`, `document.pointerLockElement`)
  over surfaces only an OS can produce.
- For every claim record in `docs/human/SOURCES.md`:
  `url | accessed YYYY-MM-DD | claim | primary|practitioner | applies y/n`.
- One source equals an assumption: mark it `assumption` and do not build on it.

## Output

`docs/human/RESEARCH-WAVE4.md` with:

1. Question and why it matters for a browser-only surface.
2. Source table (the one above).
3. What is observable after the action, and how a test reads it back.
4. What is OS-only and therefore must stay `E_UNSUPPORTED`.
5. Open questions with the experiment that would settle each.

## Allowed / forbidden

Allowed: `docs/human/RESEARCH-WAVE4.md`, `docs/human/SOURCES.md`,
`docs/human/reports/wave4-research.md`.
Forbidden: everything else. `program/lanes.json` is the authority.

## Commands

`git status|diff|log|show`, `ls`, `node -v`. No tests, no builds, no installs.

## Done

Handoff: sources found, claims confirmed vs assumption, the one experiment the
implementer should run first. If you could not reach 3 sources, say so and mark
the claim `BLOCKED`; do not pad the list with duplicates.
