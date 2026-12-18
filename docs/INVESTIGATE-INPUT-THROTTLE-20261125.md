# Implicit background throttling — measured and partly fixed (2026-11-25)

Follow-up to the wheel investigation. This records what was established, what was
fixed, and one case that remains open because the test environment could not hold
still long enough.

## Established

The "permanently wedged tab" is a queue of abandoned commands, not a dead tab.

A wheel sent to a background tab is not refused: Chrome answers after 5-11 s.
Our 4 s client timeout abandons the promise via `Promise.race`, but the command
remains queued. Repeated attempts stack. Measured on one tab:

  wheel 1 (first, backlog starting)   60908 ms  timeout
  wheel 2                             60744 ms  timeout
  wheel 3                              2179 ms  ok
  later, after more attempts          98975 ms  timeout
  after activation, wheel 1           33997 ms  ok   (draining)
  wheel 2                                29 ms  ok
  wheel 3                                21 ms  ok

So the tab recovers. It is not permanently wedged; the queue just has to drain.
`Runtime.evaluate` stayed at 18-30 ms for most of this, which is why the tab
looked alive while Input looked dead.

## Fixed

1. `lib/tools/scroll.js` — on a hidden tab, scroll with `window.scrollBy`
   instead of dispatching a wheel. Verified: 5/5 scrolls succeeded on a hidden
   tab in 14-246 ms where they previously timed out.

2. `lib/cdp.js` `rawSend` — refuse `Input.*` when `chrome.tabs.get(tabId)` reports
   `active === false`, so no abandoned Input command can enter the queue. The
   probe uses `chrome.tabs.get`, not CDP, because a CDP probe is throttled too
   (measured 992 ms, 10761 ms, 15 ms on the same hidden tab) and would burn its
   own budget.

The guard is deliberately narrow: `active === true` or an unreadable tab falls
through to the normal path. Refusing those would regress every caller that
legitimately drives an unfocused window.

## Open - and honestly stated

A tab can be `active: true` and still throttled, when its window is not the
focused OS window. Measured once: an `active: true` tab took 73573 ms for a
wheel while the browser's window was in the background.

I could not finish characterising this case: the tab under test was closed
mid-run by the browser, twice, and re-creating it each time changed the
conditions. So:

- the guard does NOT catch this case (it would need `windows.get(id).focused`)
- no fix is claimed for it
- the honest state is: background-tab throttling is fixed for hidden tabs, and
  unfocused-window throttling is measured but unfixed

Next probe if this is pursued: read `chrome.windows.get(tab.windowId)` and use
`focused === false` the same way `active === false` is used, then verify with a
deliberately unfocused window, not with a second browser whose tabs keep closing.


## Update: the unfocused-window case is now fixed

The section above said unfocused-window throttling was measured but unfixed. It
is fixed. The hole was that the guard keyed on chrome.tabs.get(tabId).active
alone, and this state reports active:true:

  tab.active === true  AND  document.visibilityState === "hidden"
  Input.dispatchMouseEvent: 5026, 5012, 5013 ms

chrome.windows.get(windowId).focused is the missing signal. The guard now refuses
when active === false OR windowFocused === false, and names both readings in the
error. Live check after the fix: 37 ms with E_TAB_BACKGROUND (active=true,
windowFocused=false), against 5026 ms before.

Still narrow on purpose: when chrome.windows is unavailable or the reading is not
a boolean, only the active check applies, so Firefox-derived forks keep working.
Tests BR-WINFOCUS-01..04 pin all four cases.
