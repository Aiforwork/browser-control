# mouseWheel investigation — 2026-11-25

Follow-up to the two defects fixed in `2f26d9e`. This records what was measured
about the wheel stall, what was ruled out, and what is still open. It does not
claim a root cause that the evidence does not support.

## What the original symptom was

From `docs/VERIFY-LIVE-FUNCTIONS-20261125.md`:

- A tab that hit one `mouseWheel` timeout stayed wedged: every later wheel on
  that tab timed out, activating it did not help.
- Raw CDP showed `mouseMoved`, `mousePressed`, `mouseReleased` healthy while
  `mouseWheel` hung.
- Fresh tabs scrolled fine.

## What was measured today

All on a local Chrome (156/158), long pages, one tab reused, no navigation
during a trial.

1. Command latency is not the problem. `Runtime.evaluate` 6 ms,
   `DOM.getDocument` 5 ms, `Page.getLayoutMetrics` 17 ms,
   `Input.dispatchMouseEvent(mouseWheel)` 7 ms. The wheel is the fastest of the
   four when it answers.

2. `pointerType` matters when it is missing. With no `pointerType` the wheel
   resolved but the page did not move; with `pointerType:"mouse"` it moved.
   `lib/tools/scroll.js:56` already sends `pointerType:"mouse"`, so the scroll
   tool is not missing it. `lib/human/mouse.mjs:45` builds a wheel event with no
   `pointerType`, which is a real inconsistency in a path used by
   `wheel_tilt`, but it is not the path taken by the plain `scroll` tool.

3. The command is dropped, not hung, in the common case. Polling for a change
   and then for stability, 10 trials gave 9 movements and 1 non-movement, and
   the non-movement was the first trial of the run. With the value re-read until
   stable, 20 trials gave 19 movements with the single miss at trial 0.

4. Waiting for two animation frames before the wheel removed the first-trial
   miss in a small sample: 14/15 immediate versus 15/15 after two frames. That
   is suggestive, not conclusive - the difference is one trial.

## What this means

The realistic characterisation is: **the first wheel after a fresh
attach/reset can be discarded**, and when a wheel instead hangs it wedges Input
for that tab. The two are different failures and I have only characterised the
first one well.

`wheelAction` in `lib/tools/scroll.js` sends the wheel with no settle step and
does not verify afterwards that the page actually moved; it reports
`steps`/`dispatchedY` from its own plan, so a discarded wheel is indistinguishable
from a successful one in the tool's output. That is the same class of defect as
the disabled-click bug just fixed: reporting the intent rather than the effect.

## Not fixed, and why

A correct fix needs to know *why* the first wheel is dropped before adding a
wait, because a blanket delay would slow every scroll to hide a race. The
evidence above points at layout not being ready, but one trial of difference
does not prove it.

The cheap, honest partial fix would be to read `window.scrollY` before and after
and report the measured movement instead of the planned delta - that cannot
break anything and removes the false-success reporting. That is a change to
`lib/tools/scroll.js`, which needs its own acceptance and its own tests.

## Open

1. Why the first wheel after attach is dropped (layout race is the leading
   hypothesis, unproven).
2. Why a hung wheel wedges Input for that tab permanently.
3. Whether `lib/human/mouse.mjs:45` should send `pointerType:"mouse"` like every
   other wheel dispatch in `lib/`.


## Correction (same day)

I claimed that pointerType:"mouse" changed whether a wheel scrolls. Reread under
controlled conditions - five paired trials with and without pointerType, on a
page that could scroll - both variants moved the page by the same amount, and the
earlier apparent difference came from reusing a tab mid-navigation. So
pointerType is not the cause of the dropped first wheel. The change is kept only
because every other wheel dispatch in lib/ already sends it; this document does
not claim more than that.

A separate defect was introduced by the measured-movement guard and fixed the
same day: reading scrollY immediately after an animated wheel reported five of
six real 600 px scrolls as no-ops. The guard now polls until the position
settles. Tests BR-WHEEL-05 and BR-WHEEL-06 pin both directions, so the tool
cannot report either a false success or a false failure.
