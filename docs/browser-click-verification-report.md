# Browser-control click verification — 2026-12-01

## Scope

This slice addresses the remaining ambiguity in the DrawSI observations where a
click returned success while the application panel or selection state did not
visibly change.

## Extension change

`click` still reports the actual dispatch path in `data.via` (`cdp` or `dom`) and
the fallback reason. It now also returns:

- `dispatchCompleted: true` — the extension completed the input/DOM dispatch;
- `postconditionVerified: false` — the extension did not infer an application
  state change from dispatch alone;
- `verificationHint` — use `assert` or a fresh `snapshot` to verify the page
  state.

The text keeps the existing `Da click` prefix for compatibility while stating
that the application state remains unverified.

## Live observation

The currently open DrawSI tab at `http://127.0.0.1:5197/` was tested without
editing the document:

1. `Expand Layers panel` was clicked through CDP.
2. The next snapshot showed the Layers/Library/Comments tabs, Pages and Layers
   sections, and the `Recovered — layer` tree item.
3. `Hide left panel` was clicked and the next snapshot confirmed the panel was
   closed again.

The prior occlusion/timing failure did not reproduce in this single run. This is
positive evidence for the current tab and server state, not a claim that every
responsive viewport or OS focus condition is closed.

## Validation

- Focused click regression: 2/2 passed.
- Full extension suite: 1,841/1,841 passed.
- Repository gate: 13/13 passed.

Panel occlusion remains a page/layout and live-environment condition. The
extension now avoids claiming that a dispatched click changed application state.
