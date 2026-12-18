# Chrome install verification — 2026-11-25

Install verified, one defect found by hand that no mock test covers.

## Install result: PASS

Installed folder `D:\ext243`, built from `main` at `f1da17c`, unpacked as v2.43.0.

Queried the live extension, not a report:

    chrome_tab status     -> Extension san sang v2.43.0 (Chrome [oced3188cf61a5])
    chrome_capabilities   -> Capabilities v2.43.0: 98 tools

`tiktok_follow` is present and behaves correctly: called with a dryRun probe it
refused with E_BAD_ARGS because the active tab was not TikTok, which is the
`assertLoggedIn`/tab guard doing its job, not a failure.

Ref fencing is live. Asking to click a ref that was never captured refused
locally with `E_REF_NOT_FOUND: Ref "e999999999" khong thuoc snapshot hien tai
(gen #1)` - no CDP call. Hover on a real ref from a fresh snapshot succeeded.
A hover on a stale snapshot refused with `E_STALE_REF: Capture identity is
unstable; snapshot again`, which is BR11's identity fence working as designed.

## Defect found: mouseWheel times out on real Chrome

`scroll` fails on every attempt:

    E_CDP_TIMEOUT: Input.dispatchMouseEvent khong phan hoi sau 4000ms

Isolation, raw CDP straight through `chrome_cdp` with no tool layer:

    mouseMoved     ok
    mousePressed   ok
    mouseReleased  ok
    mouseWheel     E_CDP_TIMEOUT after 30000ms

So the transport is healthy and the pointer path works. Only `mouseWheel` never
returns. It fails on both connected browsers (Chrome 156 and Chrome 158), on a
GitHub tab and on a YouTube tab, on an attached and on an activated tab, and it
fails whether `scroll` is asked for `via:"dom"`, `human:false`, or a bounded
`until` - all three still route through the same wheel dispatch.

This is not a regression from the tiktok port:

    git diff feat/tiktok-follow-batch main -- lib/tools/scroll.js lib/human/scroll.mjs
    (empty)

`lib/tools/scroll.js` and `lib/human/scroll.mjs` are byte-identical between
v2.42 and the new build, so scroll has been broken on this machine before the
merge.

Why the suite did not catch it: `mouseWheel` appears only in
`test/unit/human-device.test.mjs` and `test/unit/human-scroll.test.mjs`, both of
which run against the chrome mock. No mock can reproduce a CDP command that
never resolves. There is no live scroll evidence in `test/live-results.md`
either.

## What this means for the 1546 passing tests

They prove the logic, not the transport. A CDP command that hangs is invisible
to every one of them. This is exactly the class of defect the plan's own
boundary note warns about: mock-green is not live-green.

## Not fixed here

Fixing it needs a decision about the correct CDP wheel parameters on current
Chrome, and a live harness step that would have caught it. Both are outside a
verification task. Recorded so it is not lost.
