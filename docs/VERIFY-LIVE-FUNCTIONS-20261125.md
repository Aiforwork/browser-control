# Live Chrome functional probe — 2026-11-25

Installed build v2.43.0 (98 tools) from `main` at `f1da17c`, driven against a
local scratch page (`file:///D:/probe/probe.html`) and a fresh GitHub tab.
Read-only plus reversible writes only; the scratch tab was closed afterwards.

## Results

| # | Capability | Result |
|---|---|---|
| T1 | snapshot | PASS (17 nodes, stable refs) |
| T2 | read_text | PASS (page text returned) |
| T3 | find by role+text | PASS |
| T4 | click a button | PASS |
| T5 | click side effect | PASS (page handler ran, `b1 clicked`) |
| T6 | click a **disabled** button | **FAIL - reports success** |
| T7 | type into input | PASS (`hello world` in the field) |
| T8 | set_value | PASS |
| T9 | checkbox | PASS |
| T10 | native select | **FAIL - E_STALE_REF** |
| T12 | radio | PASS |
| T13 | hover | PASS (page handler ran, `b3 hovered`) |
| T14 | press_key | PASS |
| T15 | screenshot | PASS |
| T16 | assert | PASS |
| T17 | evaluate | PASS |
| T18 | fill_form (2 fields) | PASS |
| T19 | wait_for | PASS |
| T20 | scroll (until) | PASS |
| T21..T23 | lease/console/network | not probed - wrong action name supplied by me |

16 of 18 probed capabilities work.

## Defect 1: click on a disabled control reports success

Calling `click` on a disabled button returned
`Da click e9 button "Disabled Two" ... bang dom`. The page's click handler never
ran: `window.__log` contained only `["b1 clicked"]` from the earlier real click.
So the tool reported an action that did not happen.

This matters more than a timeout, because the product's first priority is
"khong lam sai" and its rules forbid reporting a false success. An agent that
trusts this message will proceed as if the control was activated.

Likely cause: the `vis!=="visible"||!hit.ok` branch falls back to
`dom.clickElement`, which dispatches a DOM click on a disabled element without
checking `el.disabled` first. Not yet confirmed at source level.

## Defect 2: select_option always fails with E_STALE_REF

`select_option` refuses every time on a freshly taken snapshot:
`E_STALE_REF: Document identity changed; snapshot again.`

Narrowed to the fence at `lib/tools/forms.js:163`. Its comparison is

    ["frameId","loaderId","attachEpoch","epoch"].some(k => initial[k] !== c[k])

`live()` returns the object from `CdpManager.docIdentity`, which includes
`epoch: this.pageEpoch(id)`. `initial` comes from `assertRefIdentity`
(`lib/tools.js`), whose return is

    {known:true, frameId, loaderId, attachEpoch}

It has **no `epoch` field**. So `initial.epoch` is `undefined`, `c.epoch` is a
number, and `undefined !== 0` makes `fence()` throw on every call.

`click` is unaffected because it fences through `_mk`, not this helper - which
is exactly why `click` works and `select_option` cannot.

This is a regression introduced by `63eb30d` (2026-11-09, "wire historical
observations and verify native selections"), which is on old main before any of
my merges. The old v2.42 tiktok build has no such fence and no such error.

## Correction to my earlier report

I first wrote that `mouseWheel` was broken outright. That was wrong and I am
correcting it here rather than leaving it in the ledger.

What actually holds:

- A tab that has never had a wheel failure scrolls fine, on `file://` and on a
  fresh `https://github.com` tab (`Scroll mouseWheel 1 steps y=600`,
  `scrollY 600` on a 7219px page).
- A tab that hit one `mouseWheel` timeout stays wedged for that tab forever:
  the same `E_CDP_TIMEOUT` on every later attempt, activating it does not help,
  and closing a different tab does not help.
- Raw CDP shows `mouseMoved`, `mousePressed`, `mouseReleased` all fine while
  `mouseWheel` hangs, so the transport is healthy and only the wheel command
  stalls.

So the accurate statement is: **one wheel stall wedges Input for that tab**,
not "scroll is broken". The earlier tab that failed was already wedged from the
first probe. Why the very first wheel command stalls at all is still open.

## Still open

1. Why the first `mouseWheel` on some tabs stalls (Chrome 156 and 158 both seen).
2. Whether T6's disabled-click fallback is a missing `el.disabled` check.
3. T21-T23 were not tested - I passed invalid action names, so those remain
   unprobed rather than failed.
