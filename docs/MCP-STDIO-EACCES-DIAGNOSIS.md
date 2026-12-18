# `EACCES: permission denied 127.0.0.1:<port>` in the MCP stdio tests

Status: **partially diagnosed. Cause not reproduced. A defensive guard is in place but is NOT proven
to fix anything.**

This file was first written claiming a concurrency race in `freePort()`. Measurement refuted that.
The original claim is corrected below rather than deleted, because the refutation is the useful part.

---

## What happened

PR #97 was removed from the merge queue with `failed_checks` while its own `pull_request` check was
green. Run `45765618314`, one job:

```
step 6  Unit + integration tests   PASS
step 11 Package (re-runs suite)    FAIL 1   pass 1703 / fail 1
```

Signature:

```
✖ off path: no header, no extra key, and the extension text is returned unchanged
  Error [McpError]: MCP error -32000: Connection closed
  [stdio-failure] port=59455 ... childStderrTail=
    Error: listen EACCES: permission denied 127.0.0.1:59455
```

Same commit, same machine, two outcomes: a real defect cannot behave that way. The other explanation
is that the port itself was unusable at that instant.

## What is actually established

**Fact, measured directly:** on Windows, binding a port inside a range the OS has reserved returns
`EACCES`. On this machine `netsh interface ipv4 show excludedportrange protocol=tcp` lists 27 ranges
(2,264 ports); binding 50500, 50550, 51000, 51350, 59997 and 60050 all returned `EACCES`, while 59455,
58000 and 57000 bound normally.

**Fact:** `EACCES` is not handled anywhere in this product. `mcp/src/bridge.js` treats only
`EADDRINUSE` as "someone else has the port, become a client"; anything else is rethrown and the bridge
dies. So a reserved port is fatal rather than recoverable.

## The hypothesis that was refuted

The original claim here was: `freePort()` closes its probe socket and then the child binds later, so
two concurrent runs can be handed the same port in that window.

Measured, and it does not happen:

| Probe | Result |
|---|---|
| 48 concurrent runs of the failing test file | 0 failures, 0 `EACCES` |
| 5,000 sequential ephemeral allocations | 0 immediate repeats |
| 1,600 allocations across 8 concurrent workers | **0 duplicates** |
| 3,000 ports from `listen(0)` | **0** inside any reserved range; all in 51406–54835 |

So the Windows allocator does not hand out reserved ports to `listen(0)`, and concurrency did not
produce a collision. **The race I described did not occur, and I could not make it occur.** The
mechanism by which the CI runner chose 59455 is unknown.

## What was changed

`test/helpers/free-port.mjs` is now the single source of the port-allocation logic; the three MCP
stdio suites (`control-summary-mcp`, `crawl-mcp`, `perf-insights-mcp`) import it instead of each
carrying a copy.

It keeps the existing lock-file check and adds one probe: after the reservation socket closes, the
port is bound again. If that bind fails for any reason, the candidate is discarded and the next one is
tried.

This turns "child dies on bind" into "try another port". It is **correct by construction** for the
failure it addresses — a port the OS refuses to bind is never handed to a child that expects to bind
it.

## What is NOT established

**There is no test that proves this change fixes the observed failure.** Attempted and rejected:

- A unit test asserting that `listen(0)` never returns a reserved port passes with or without the
  guard, because `listen(0)` never returns a reserved port anyway (measured 0/3000). It was deleted
  rather than kept as decoration.
- A mutation removing the guard from the helper left every candidate test green. Three different
  mutations, three green runs. That is a measurement of the tests, not of the fix.

Because the failing port came from a runner I cannot reproduce, any test I write here would assert
something I have not seen happen. Writing it anyway would produce exactly the artefact this project
keeps finding: a green test that would also be green with the code removed.

## What the operator should do

If a merge-queue run fails with `failed_checks` and the same suite passed an earlier step of the
**same run**, the failure is environmental; re-enqueue rather than change code. If it fails with
`EACCES` specifically, the runner's reserved-range list is the first thing to look at, not the diff.

## Open

- The CI runner's `netsh` excluded ranges were never captured at failure time. That is the single
  measurement that would settle this, and it cannot be recovered retroactively.
- Whether the guard actually prevents a recurrence is unknown until one occurs. If `EACCES` reappears
  with the guard in place, the guard is in the wrong place and this file should be reopened.
