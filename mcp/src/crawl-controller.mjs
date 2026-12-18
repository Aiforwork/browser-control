// NX05B bounded public-crawl controller (MCP-owned).
//
// Contract: docs/ADR-NX05-CHILD-GUARD-CRAWL.md. This module owns the frontier,
// budgets, capture validation and retained results. It never holds CDP
// authority: every browser effect goes through the bridge's exact routing and
// the extension's private guard/lease actions.
//
// Three fence sets, deliberately distinct (ADR section 6.4):
//   work       epoch + closed + abort + active guard + current lease + tab +
//              work deadline + capture revision
//   cleanup    owner binding + the receipts this run actually published + the
//              fixed cleanup deadline (no epoch, no auth, no live guard, no
//              live lease, no work deadline)
//   historical epoch + every named obsId still readable + the real cleanup
//              state (no live guard, no live lease, no live tab)
// Owner-wide forget bumps `epoch`: it invalidates every older run's work and
// historical fences but NOT their already-published cleanup receipts, and it
// does not kill the controller (a later run binds the new epoch). `close()`
// additionally sets `closed`, which is the permanent terminal state.
//
// Dispatch order per worker: `tabs_open` ACK -> publish receipt -> lease ->
// guard. The receipt is published before the lease/guard awaits so an abort, a
// forget or the hard host timer can always inventory and settle the exact tab
// this run created, using the lease generation actually observed.

import { ACTION_SPECS, OBS_ERRORS } from "./obs-contract.mjs";

const E_OBS_BAD_ARGS = "E_OBS_BAD_ARGS";
const E_OBS_UNAVAILABLE = "E_OBS_UNAVAILABLE";
const E_OBS_QUOTA = "E_OBS_QUOTA";

const WORK_DEADLINE_PAD_MS = 5000;
const CLEANUP_BUDGET_MS = 4000;
// Production bridge calls are bounded by the bridge's own 5000 ms ceiling.
const MAX_BRIDGE_TIMEOUT_MS = 5000;
const MAX_WORKERS = 3;
const MAX_PAGES = 50;
const MAX_SEEDS = 16;
const MAX_ORIGINS = 16;
const MAX_LINKS_PER_PAGE = 200;

const REJECTED_KEYS = Object.freeze([
  "owner", "ownerSession", "ownerId", "ownerHandle",
  "guardId", "proof", "runToken", "leaseGen",
]);

const unavailable = () => ({
  ok: false,
  error: { code: E_OBS_UNAVAILABLE, message: OBS_ERRORS.E_OBS_UNAVAILABLE },
});
const badArgs = (message = OBS_ERRORS.E_OBS_BAD_ARGS) => ({
  ok: false,
  error: { code: E_OBS_BAD_ARGS, message },
});

const isInt = (value, min, max) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;

function normalizeOrigin(raw) {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 2048) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username !== "" || url.password !== "") return null;
  if (url.origin !== raw) return null;
  return url.origin;
}

function safeHref(raw, allowed) {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 2048) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username !== "" || url.password !== "") return null;
  if (!allowed.has(url.origin)) return null;
  return url.href;
}

function validateArgs(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { error: badArgs() };
  for (const key of Object.keys(raw)) {
    if (REJECTED_KEYS.includes(key)) return { error: badArgs() };
  }
  const spec = ACTION_SPECS.crawl.input;
  const seeds = raw.seeds;
  const originsRaw = raw.allowedOrigins;
  if (!Array.isArray(seeds) || seeds.length < 1 || seeds.length > MAX_SEEDS) return { error: badArgs() };
  if (!Array.isArray(originsRaw) || originsRaw.length < 1 || originsRaw.length > MAX_ORIGINS) return { error: badArgs() };

  const origins = [];
  for (const candidate of originsRaw) {
    const origin = normalizeOrigin(candidate);
    if (origin === null) return { error: badArgs() };
    if (!origins.includes(origin)) origins.push(origin);
  }
  const allowedSet = new Set(origins);

  const normalizedSeeds = [];
  for (const candidate of seeds) {
    if (typeof candidate !== "string") return { error: badArgs() };
    let url;
    try {
      url = new URL(candidate);
    } catch {
      return { error: badArgs() };
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") return { error: badArgs() };
    if (url.username !== "" || url.password !== "") return { error: badArgs() };
    if (!allowedSet.has(url.origin)) return { error: badArgs() };
    normalizedSeeds.push(url.href);
  }

  const pagesPerRun = raw.pagesPerRun ?? spec.pagesPerRun.default;
  const depth = raw.depth ?? spec.depth.default;
  const timeBudgetMs = raw.timeBudgetMs ?? spec.timeBudgetMs.default;
  const bytesBudget = raw.bytesBudget ?? spec.bytesBudget.default;
  const ratePerSec = raw.ratePerSec ?? spec.ratePerSec.default;
  const concurrency = raw.concurrency ?? spec.concurrency.default;
  const maxChars = raw.maxChars ?? 8192;
  if (!isInt(pagesPerRun, 1, MAX_PAGES)) return { error: badArgs() };
  if (!isInt(depth, 0, 3)) return { error: badArgs() };
  if (!isInt(timeBudgetMs, 1000, 300000)) return { error: badArgs() };
  if (!isInt(bytesBudget, 65536, 16777216)) return { error: badArgs() };
  if (!isInt(ratePerSec, 1, 5)) return { error: badArgs() };
  if (!isInt(concurrency, 1, MAX_WORKERS)) return { error: badArgs() };
  if (!isInt(maxChars, 1024, 32768)) return { error: badArgs() };

  let crawlId = raw.crawlId;
  if (crawlId === undefined) crawlId = null;
  else if (typeof crawlId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(crawlId)) return { error: badArgs() };

  for (const key of Object.keys(raw)) {
    if (key === "seeds" || key === "allowedOrigins" || key === "crawlId") continue;
    if (!Object.prototype.hasOwnProperty.call(spec, key)) return { error: badArgs() };
  }

  return {
    args: {
      seeds: normalizedSeeds,
      allowedOrigins: origins,
      pagesPerRun,
      depth,
      timeBudgetMs,
      bytesBudget,
      ratePerSec,
      concurrency,
      maxChars,
      crawlId,
    },
  };
}

function pageToken(data, browserId, tabId) {
  if (!data || data.browserId !== browserId || data.tabId !== tabId) return null;
  const observation = data.observation;
  if (!observation || typeof observation !== "object") return null;
  const identity = observation.identity;
  if (!identity || identity.mode !== "proven") return null;
  const revision = observation.revision;
  if (typeof revision !== "string" || revision.length === 0) return null;
  if (typeof identity.revision !== "string" || identity.revision !== revision) return null;
  const main = identity.main;
  if (!main || typeof main !== "object") return null;
  if (typeof main.frameId !== "string" || !main.frameId) return null;
  if (typeof main.session !== "string" || !main.session) return null;
  if (typeof main.loaderId !== "string" || !main.loaderId) return null;
  if (!isInt(main.attachEpoch, 0, Number.MAX_SAFE_INTEGER)) return null;
  if (!isInt(observation.epoch, 0, Number.MAX_SAFE_INTEGER)) return null;
  if (typeof data.url !== "string" || !/^https?:\/\//.test(data.url)) return null;
  return {
    revision,
    epoch: observation.epoch,
    identity,
    url: data.url,
    title: typeof data.title === "string" ? data.title.slice(0, 512) : "",
    frameId: main.frameId,
    session: main.session,
    loaderId: main.loaderId,
    attachEpoch: main.attachEpoch,
  };
}

function linkToken(data, browserId, tabId) {
  const token = pageToken(data, browserId, tabId);
  if (token === null) return null;
  return { ...token, state: { ok: true } };
}

function tally(list, reason, url, depth) {
  if (list.length >= 200) return false;
  list.push({ url: url.slice(0, 2048), depth, reason });
  return true;
}

export function createCrawlController({
  bridge,
  store = null,
  now = () => Date.now(),
  wait = null,
  browserId = null,
  readiness = () => ACTION_SPECS.crawl.ready === true,
  authorize = () => true,
  hardReturnPadMs = WORK_DEADLINE_PAD_MS,
} = {}) {
  if (!bridge || typeof bridge.callToolExact !== "function" || typeof bridge.listBrowsers !== "function") {
    throw new TypeError("A trusted bridge is required.");
  }
  if (!store || typeof store.putExact !== "function") throw new TypeError("A store facade is required.");

  // Owner epoch. `forgetOwner` bumps it and stays reusable; `close` also sets
  // `closed`, which is terminal. Runs capture the epoch once and never rebind.
  let epoch = 0;
  let closed = false;
  const runs = new Map();

  const pause = wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));

  function ownerAuthenticated() {
    try {
      return authorize() === true;
    } catch {
      return false;
    }
  }

  function stopReason(ctx) {
    if (closed || !ownerAuthenticated() || ctx.epoch !== epoch) return "forgotten";
    if (ctx.entry.aborted) return "cancelled";
    if (now() >= ctx.deadline) return "time";
    return null;
  }

  function bridgeTimeout(ctx, preferred) {
    const remaining = ctx.deadline - now();
    return Math.max(1, Math.min(MAX_BRIDGE_TIMEOUT_MS, preferred, remaining));
  }

  // Work-path bridge call. Fails closed when the work fence is already broken,
  // so no bridge call can leak past a cancel, forget, close or the deadline
  // even if a call site forgets its own check.
  function exact(ctx, name, args, preferred) {
    const reason = stopReason(ctx);
    if (reason) {
      const err = new Error(OBS_ERRORS.E_OBS_UNAVAILABLE);
      err.code = E_OBS_UNAVAILABLE;
      err.stop = reason;
      throw err;
    }
    return bridge.callToolExact(name, args, ctx.browserId, bridgeTimeout(ctx, preferred));
  }

  async function resolveBrowser() {
    const browsers = await bridge.listBrowsers();
    if (!Array.isArray(browsers) || browsers.length !== 1) return null;
    const row = browsers[0];
    return typeof row?.id === "string" && row.id ? row.id : null;
  }

  function guardTabSnapshot(receipts) {
    return receipts.map((worker) => ({
      tabId: worker.tabId,
      state: worker.state,
      guardId: worker.guardId,
      leaseGen: worker.leaseGen,
      closeId: worker.closeId,
      childSessions: worker.childSessions,
      denied: worker.denied,
    }));
  }

  function cleanupAggregate(receipts) {
    if (receipts.length === 0) return "closed";
    return receipts.every((worker) => worker.state === "closed") ? "closed" : "quarantined";
  }

  // Receipt published the moment `tabs_open` acknowledges. Everything after it
  // (lease, guard) mutates this receipt, never a shared mutable browser handle.
  function publishReceipt(receipts, tabId) {
    const worker = {
      tabId, leaseGen: null, guardId: null, closeId: null,
      state: "opened", denied: 0, childSessions: 0,
    };
    receipts.push(worker);
    return worker;
  }

  async function openWorker(ctx, receipts) {
    const opened = await exact(ctx, "tabs_open", { url: "about:blank" }, MAX_BRIDGE_TIMEOUT_MS);
    const tabId = opened?.data?.tabId;
    if (!isInt(tabId, 1, Number.MAX_SAFE_INTEGER)) return { error: "open_failed" };
    const worker = publishReceipt(receipts, tabId);

    const lease = await exact(ctx, "tabs_lease", {
      action: "lease", tabId, mark: "ephemeral", ttlMs: 300000,
    }, MAX_BRIDGE_TIMEOUT_MS);
    const leaseGen = lease?.data?.leaseGen;
    if (typeof leaseGen !== "string" || !leaseGen) return { worker, error: "lease_failed" };
    worker.leaseGen = leaseGen;

    const guard = await exact(ctx, "network", {
      action: "guard_begin",
      tabId,
      leaseGen,
      runId: ctx.runId,
      origins: ctx.allowedOrigins,
    }, MAX_BRIDGE_TIMEOUT_MS);
    const guardId = guard?.data?.guardId;
    if (typeof guardId !== "string" || !guardId) return { worker, error: "guard_failed" };
    worker.guardId = guardId;
    worker.state = "guarded";
    return { worker, tabId };
  }

  async function guardActive(ctx, worker) {
    try {
      const status = await exact(ctx, "network", {
        action: "guard_status", tabId: worker.tabId, guardId: worker.guardId,
      }, MAX_BRIDGE_TIMEOUT_MS);
      const data = status?.data;
      return Boolean(
        data && data.ok === true && data.status === "active"
        && data.guardId === worker.guardId && data.leaseGen === worker.leaseGen,
      );
    } catch {
      return false;
    }
  }

  async function capturePage(ctx, worker, url) {
    const nav = await exact(ctx, "navigate", {
      tabId: worker.tabId, url, waitUntil: "domcontentloaded",
      timeoutMs: Math.max(1000, ctx.deadline - now()),
    }, MAX_BRIDGE_TIMEOUT_MS);
    if (nav?.data?.tabId !== worker.tabId) return { error: "navigation_failed" };

    const snap = await exact(ctx, "snapshot", {
      tabId: worker.tabId, observation: true, force: true, frames: false, diff: false,
      maxNodes: 200, offset: 0, depth: 20, includeText: true, includeBoxes: false,
      maxChars: 262144,
    }, MAX_BRIDGE_TIMEOUT_MS);
    const token = pageToken(snap?.data, ctx.browserId, worker.tabId);
    if (token === null) return { error: "extraction_failed" };
    if (typeof snap.text !== "string" || Buffer.byteLength(snap.text) > 262144 || snap.data.truncated === true) {
      return { error: "extraction_failed" };
    }
    const text = snap.text.replace(/^Snapshot #\d+/m, "Snapshot #historical");
    return {
      capture: {
        revision: token.revision,
        identity: token.identity,
        epoch: token.epoch,
        url: token.url,
        title: token.title,
        text,
      },
    };
  }

  async function collectLinks(ctx, worker, page) {
    let result;
    try {
      result = await exact(ctx, "read_text", {
        tabId: worker.tabId, mode: "links", observation: true,
        maxItems: MAX_LINKS_PER_PAGE, frame: null,
      }, MAX_BRIDGE_TIMEOUT_MS);
    } catch {
      return [];
    }
    const token = linkToken(result?.data, ctx.browserId, worker.tabId);
    if (token === null || token.revision !== page.capture.revision) return [];
    if (token.loaderId !== page.capture.identity.main.loaderId) return [];
    if (token.frameId !== page.capture.identity.main.frameId) return [];
    if (token.session !== page.capture.identity.main.session) return [];
    if (token.attachEpoch !== page.capture.identity.main.attachEpoch) return [];
    if (token.epoch !== page.capture.epoch) return [];
    const allowed = new Set(ctx.allowedOrigins);
    const out = [];
    for (const link of Array.isArray(result.data.links) ? result.data.links : []) {
      const href = safeHref(link?.href, allowed);
      if (href === null) continue;
      out.push(href);
      if (out.length >= MAX_LINKS_PER_PAGE) break;
    }
    return out;
  }

  // Deterministic, code-unit safe prefix for retained text. The cut never ends
  // on a lone high surrogate: that would be an invalid UTF-16 string the store
  // rejects, and it would also depend on the capture's byte layout.
  function boundText(text, maxChars) {
    if (text.length <= maxChars) return { text, truncated: false };
    let end = maxChars;
    const last = text.charCodeAt(end - 1);
    if (last >= 0xd800 && last <= 0xdbff) end -= 1;
    return { text: text.slice(0, end), truncated: true };
  }

  function admit(ctx, page) {
    // Single retention point. Rechecked in the caller immediately before this
    // call and again immediately after it, so a racing forget cannot retain.
    const entry = ctx.entry;
    const remaining = ctx.bytesBudget - entry.retainedBytes;
    if (remaining <= 0) return { retained: false, reason: "bytes" };
    // `maxChars` is a retention bound, not a capture bound: capture stays
    // unbounded so revision and link identity remain exact, but the historical
    // text actually written to the store never exceeds the caller's limit.
    const bounded = boundText(page.capture.text, ctx.maxChars);
    const put = store.putExact({
      extractor: "snapshot",
      text: bounded.text,
      tabId: page.tabId,
      url: page.capture.url,
      title: page.capture.title,
    }, { evict: false, maxAddedBytes: remaining });
    if (!put || put.ok !== true) return { retained: false, reason: "quota" };
    if (!isInt(put.bytes, 0, Number.MAX_SAFE_INTEGER)) return { retained: false, reason: "quota" };
    entry.retainedBytes += put.bytes;
    return { retained: true, obsId: put.obsId, bytes: put.bytes, truncated: bounded.truncated };
  }

  function stopOutcome(reason, pages, skipped) {
    if (reason === "time") return { timeout: true, pages, skipped };
    // ADR 7.1: a caller-initiated cancel may return the pages that were already
    // committed before the stop. A forget must never carry any of them.
    if (reason === "cancelled") {
      return { fatal: "cancelled", pages: Array.isArray(pages) ? [...pages] : [], skipped };
    }
    return { fatal: reason === "forgotten" ? "forgotten" : "cancelled" };
  }

  async function runOne(ctx, args, receipts) {
    const frontier = [];
    const seen = new Set();
    const pages = [];
    const skipped = [];
    const workerQueue = [];
    const startedAt = ctx.startedAt;
    let commitIndex = 0;
    let pagesDone = 0;
    let accepted = 0;
    const deniedNavigations = 0;
    // ADR 7.1: `complete:true` requires the frontier to be exhausted. A URL that
    // was discovered but could not be admitted because the page budget is spent
    // is explicitly skipped, and the run must still report partial coverage.
    let truncated = false;
    // Snapshot of the records committed so far. Only the cancel path may carry
    // them (ADR 7.1); aborted/forgotten/timeout must not.
    const committed = () => pages.map((p) => p.record);

    for (const seed of args.seeds) {
      if (seen.has(seed)) continue;
      if (accepted >= args.pagesPerRun) { tally(skipped, "pages", seed, 0); truncated = true; continue; }
      seen.add(seed);
      accepted += 1;
      frontier.push({ url: seed, depth: 0 });
    }

    const maxWorkers = Math.min(args.concurrency, MAX_WORKERS);

    for (let i = 0; i < 1; i += 1) {
      if (stopReason(ctx)) return stopOutcome(stopReason(ctx), committed(), skipped);
      let opened;
      try {
        opened = await openWorker(ctx, receipts);
      } catch (err) {
        if (err?.stop) return stopOutcome(err.stop, committed(), skipped);
        return { fatal: "transport_lost" };
      }
      if (opened.error) return { fatal: opened.error };
      workerQueue.push(opened.worker);
    }

    // Grow toward `concurrency` only while real frontier work exists, so idle
    // workers are never created (ADR 7.2) yet a link-rich page can still reach
    // the full N worker tabs for the run.
    async function growWorkers() {
      while (
        workerQueue.length < maxWorkers
        && frontier.length + inflight.size > workerQueue.length
        && pagesDone < args.pagesPerRun
      ) {
        const reason = stopReason(ctx);
        if (reason) return reason;
        let opened;
        try {
          opened = await openWorker(ctx, receipts);
        } catch (err) {
          if (err?.stop) return err.stop;
          return "transport_lost";
        }
        if (opened.error) return "aborted";
        workerQueue.push(opened.worker);
      }
      return null;
    }

    // ADR 7.2: ONE global rate gate for the whole run, shared by every worker.
    //
    // A gate whose credit depends on a mutable shared clock can grant two
    // two waiters for the same interval (each waiter's own pause advances the
    // clock), which is exactly the "no per-waiter double credit" failure. This
    // gate instead keeps one serialized `nextAllowedAt`: a grant may only happen
    // at or after that instant, and every grant pushes it forward by exactly one
    // interval. Requests are admitted strictly one at a time, so the accepted
    // burst is exactly `ratePerSec` grants per second and never more.
    const intervalMs = 1000 / args.ratePerSec;
    let nextAllowedAt = startedAt;
    let rateChain = Promise.resolve();

    async function waitForRate() {
      let release;
      const previous = rateChain;
      rateChain = new Promise((resolve) => { release = resolve; });
      await previous;
      try {
        for (let attempt = 0; attempt < 1000; attempt += 1) {
          const reason = stopReason(ctx);
          if (reason) return { reason };
          const at = now();
          if (at >= nextAllowedAt) {
            // Reserve this slot before releasing the gate: the next waiter must
            // wait a full interval from this grant, not from its own arrival.
            nextAllowedAt = at + intervalMs;
            return { ok: true };
          }
          const delay = Math.max(1, Math.ceil(nextAllowedAt - at));
          await pause(delay);
        }
        return { reason: "time" };
      } finally {
        release();
      }
    }

    const inflight = new Map();

    // ADR 7.2: capture runs concurrently, but admission and commit are owned by
    // the scheduler alone, in dispatch order. A worker therefore never touches
    // the store, and completion order can never reorder the result.
    async function captureOnly(worker, item) {
      const initial = stopReason(ctx);
      if (initial) return stopOutcome(initial);
      if (!(await guardActive(ctx, worker))) {
        const reason = stopReason(ctx);
        return reason ? stopOutcome(reason) : { fatal: "guard_unavailable" };
      }

      const rate = await waitForRate();
      if (rate.reason) return stopOutcome(rate.reason);

      const captured = await capturePage(ctx, worker, item.url);
      const afterCapture = stopReason(ctx);
      if (afterCapture) return stopOutcome(afterCapture);
      if (captured.error === "time") return { timeout: true };
      if (captured.error) return { item, worker, error: captured.error };

      const links = item.depth < args.depth
        ? await collectLinks(ctx, worker, { tabId: worker.tabId, capture: captured.capture })
        : [];
      const afterLinks = stopReason(ctx);
      if (afterLinks) return stopOutcome(afterLinks);
      return { item, worker, capture: captured.capture, links };
    }

    // Serial commit for exactly one dispatched item. Returns false when the run
    // must stop. Every store write and every page/skip record happens here.
    function commitCapture(result) {
      const { item, worker } = result;
      if (result.error) {
        tally(skipped, result.error, item.url, item.depth);
        return true;
      }
      const page = { tabId: worker.tabId, capture: result.capture };
      const admitted = admit(ctx, page);
      const afterAdmit = stopReason(ctx);
      if (afterAdmit) {
        // The put may have landed microseconds before the fence moved; the run
        // must not report or extend it, and the outer return degrades.
        return false;
      }

      const record = {
        url: result.capture.url,
        depth: item.depth,
        title: admitted.retained ? result.capture.title.slice(0, 200) : null,
        obsId: admitted.retained ? admitted.obsId : null,
        retained: admitted.retained === true,
        truncated: admitted.retained === true && admitted.truncated === true,
        bytes: admitted.retained ? admitted.bytes : 0,
      };
      pages.push({ order: commitIndex++, record });
      if (!admitted.retained) tally(skipped, admitted.reason, item.url, item.depth);
      pagesDone += 1;

      // Discovery order is the dispatch order, so enqueueing here keeps the
      // frontier deterministic without any final cosmetic sort.
      for (const href of result.links) {
        if (seen.has(href)) continue;
        if (accepted >= args.pagesPerRun) {
          // Discovered but unprocessable: report it explicitly rather than
          // silently dropping it, and never claim complete coverage.
          if (tally(skipped, "pages", href, item.depth + 1)) truncated = true;
          continue;
        }
        seen.add(href);
        accepted += 1;
        frontier.push({ url: href, depth: item.depth + 1 });
      }
      return true;
    }

    let fatal = null;
    let stopByTime = false;

    // Bounded rounds: dispatch up to N queued items to idle workers, wait for the
    // whole round, then commit that round serially in dispatch order. Head-of-line
    // waiting is accepted on purpose; there is no completion-order shortcut.
    while (true) {
      const reason = stopReason(ctx);
      if (reason === "time") { stopByTime = true; break; }
      if (reason) return stopOutcome(reason);
      if (fatal) break;
      if (pagesDone >= args.pagesPerRun) break;
      if (frontier.length === 0 && inflight.size === 0) break;

      const grown = await growWorkers();
      if (grown) {
        if (grown === "forgotten" || grown === "cancelled" || grown === "time") {
          return grown === "time" ? { timeout: true, pages: committed(), skipped } : stopOutcome(grown, committed(), skipped);
        }
        return { fatal: grown };
      }

      const round = [];
      while (
        frontier.length > 0
        && pagesDone + round.length < args.pagesPerRun
        && round.length < maxWorkers
      ) {
        const idle = workerQueue.find((worker) => worker.state === "guarded"
          && !round.some((entry) => entry.worker === worker));
        if (!idle) break;
        const item = frontier.shift();
        round.push({ worker: idle, item });
        inflight.set(idle, null);
      }

      if (round.length === 0) {
        if (!workerQueue.some((worker) => worker.state === "guarded")) break;
        await pause(1);
        continue;
      }

      const settled = await Promise.all(round.map(({ worker, item }) => captureOnly(worker, item)
        .catch((err) => (err?.stop ? stopOutcome(err.stop, committed(), skipped) : { fatal: "transport_lost" }))));
      for (const worker of round.map((entry) => entry.worker)) inflight.delete(worker);

      for (const outcome of settled) {
        if (outcome?.fatal) { fatal = outcome.fatal; break; }
      }
      if (fatal) break;

      // Serial commit in dispatch order. A stop mid-round ends the run; already
      // captured items keep no store write.
      for (const outcome of settled) {
        if (outcome?.timeout) break;
        if (!commitCapture(outcome)) return stopOutcome(stopReason(ctx) ?? "cancelled", committed(), skipped);
      }
    }

    if (stopByTime) return { timeout: true, pages: committed(), skipped };
    if (fatal) return { fatal, pages: committed(), skipped };

    // No cosmetic re-sort: `pages` is already in serial dispatch order.
    return {
      pages: pages.map((p) => p.record),
      skipped,
      complete: truncated !== true,
      budgetUsed: {
        pages: pagesDone,
        depthMax: pages.reduce((max, p) => Math.max(max, p.record.depth), 0),
        retainedBytes: ctx.entry.retainedBytes,
        deniedNavigations,
      },
    };
  }

  // Cleanup fence: no auth, no epoch, no live guard, no live lease and no work
  // deadline. It settles only the receipts this run actually published, with
  // the lease generation that was actually observed. A receipt that never
  // leased carries no invented generation.
  async function finish(ctx, receipts) {
    const cleanupDeadline = now() + CLEANUP_BUDGET_MS;
    for (const worker of receipts) {
      if (worker.state === "closed" || worker.state === "quarantined") continue;
      // ADR 7.3 hard-return fence: once the hard timer has returned to the
      // caller, no further bridge command may be issued, not even cleanup. A
      // call already in flight may settle, but there is no next call.
      if (ctx.entry?.hardReturned) {
        worker.state = "quarantined";
        continue;
      }
      worker.state = "closing";
      const remaining = Math.max(1, Math.min(MAX_BRIDGE_TIMEOUT_MS, cleanupDeadline - now()));
      const closeArgs = { tabId: worker.tabId };
      if (worker.leaseGen) closeArgs.expectedGen = worker.leaseGen;
      let closed;
      try {
        closed = await bridge.callToolExact("tabs_close", closeArgs, ctx.browserId, remaining);
      } catch {
        worker.state = "quarantined";
        continue;
      }
      const data = closed?.data ?? {};
      if (worker.leaseGen) {
        // A reserved close must prove absence explicitly.
        if (data.status !== "closed") {
          worker.state = "quarantined";
          continue;
        }
        if (typeof data.closeId === "string") worker.closeId = data.closeId;
      } else if (data.status !== undefined && data.status !== "closed") {
        worker.state = "quarantined";
        continue;
      }
      // Absence confirmed: the ordinary path resolves `chrome.tabs.remove` and
      // returns `{tabId}` with no status, which is still a real confirmation.
      worker.state = "closed";
      // Journal-only verification, only when the binding tuple is complete.
      // Never require a live guard and never send CDP to the dead target.
      if (worker.guardId && worker.leaseGen && typeof data.closeId === "string") {
        const left = Math.max(1, Math.min(MAX_BRIDGE_TIMEOUT_MS, cleanupDeadline - now()));
        try {
          await bridge.callToolExact("network", {
            action: "guard_end",
            tabId: worker.tabId,
            guardId: worker.guardId,
            leaseGen: worker.leaseGen,
            closeId: data.closeId,
          }, ctx.browserId, left);
        } catch {
          // Verification only: a missing journal entry cannot reopen the tab.
        }
      }
    }
    return cleanupAggregate(receipts);
  }

  function workElapsed(ctx) {
    // The stop time lives on the mutable run record (`ctx.entry`), which is the
    // only field a settled run may rebind. Selecting `ctx.workStoppedAt` always
    // produced NaN (serialized as null) because that field never exists.
    const stoppedAt = typeof ctx.entry.workStoppedAt === "number" ? ctx.entry.workStoppedAt : now();
    return Math.max(0, Math.min(now(), stoppedAt) - ctx.startedAt);
  }

  function abortedResult(ctx, receipts, status) {
    return {
      ok: false,
      complete: false,
      status,
      runId: ctx.runId,
      crawlId: ctx.crawlId,
      pages: [],
      skipped: [],
      budgetUsed: {
        pages: 0, depthMax: 0,
        workElapsedMs: workElapsed(ctx),
        elapsedMs: Math.max(0, now() - ctx.startedAt),
        retainedBytes: ctx.entry.retainedBytes, deniedNavigations: 0,
      },
      guard: { tabs: guardTabSnapshot(receipts), childSessions: 0, denied: 0, unavailableReason: null },
      cleanup: cleanupAggregate(receipts),
      untrusted: true,
      liveActionRefs: [],
    };
  }

  // ADR 7.1 full run shape for an authorized run-availability failure. It is
  // deliberately NOT the static error envelope: that one is reserved for an
  // owner forget or auth withdrawal, which must leak no metadata at all.
  function unavailableRun(ctx, receipts, cleanup, reason) {
    return {
      ok: false,
      complete: false,
      status: "unavailable",
      runId: ctx.runId,
      crawlId: ctx.crawlId,
      // No page artifact fields: no url, title, obsId or text on any entry.
      pages: [],
      skipped: [],
      budgetUsed: {
        pages: 0, depthMax: 0,
        workElapsedMs: workElapsed(ctx),
        elapsedMs: Math.max(0, now() - ctx.startedAt),
        retainedBytes: ctx.entry.retainedBytes, deniedNavigations: 0,
      },
      guard: { tabs: guardTabSnapshot(receipts), childSessions: 0, denied: 0, unavailableReason: reason },
      cleanup,
      untrusted: true,
      liveActionRefs: [],
    };
  }

  async function crawl(args) {
    const startedAt = now();
    const runEpoch = epoch;

    const runId = `run-${startedAt}-${Math.random().toString(36).slice(2, 10)}`;
    const crawlId = args.crawlId ?? runId;

    // Reserve the crawl id BEFORE the first await. Scanning and *then* awaiting
    // browser resolution let two concurrent calls with the same crawlId both
    // pass the duplicate scan (the production client bridge can hold that
    // resolve for up to 15 s). Scan and reservation are synchronous, so exactly
    // one call is admitted and the reservation is retired in `finally`.
    for (const [, active] of runs) {
      if (active.crawlId === crawlId && !active.finished) return badArgs("duplicate_run_id");
    }
    const entry = {
      crawlId, aborted: false, finished: false, hardReturned: false,
      // Per-run owned counters. They live on the mutable run record, never on
      // the immutable binding, so a later run cannot rewrite this one's budget.
      retainedBytes: 0,
      workStoppedAt: null,
    };
    runs.set(runId, entry);

    // Receipts are the only cleanup evidence and are published by openWorker
    // the moment `tabs_open` acknowledges.
    const receipts = [];
    const hardTimer = startedAt + args.timeBudgetMs + hardReturnPadMs;
    let hardTimerHandle = null;
    let workPromise = null;
    let runState = null;
    // Reporting view for the bounded abort that can happen before a browser
    // binding exists. It is not a run binding: no handle, no target, no token.
    const reportCtx = Object.freeze({ entry, runId, crawlId, epoch: runEpoch, startedAt });

    try {
      const hardStop = new Promise((resolve) => {
        hardTimerHandle = setTimeout(() => {
          entry.aborted = true;
          // ADR 7.3: after the hard timer the run may issue no further bridge
          // command at all, including cleanup. The flag fences both paths.
          entry.hardReturned = true;
          resolve({ hard: true });
        }, Math.max(1, hardTimer - startedAt));
        hardTimerHandle.unref?.();
      });

      // Browser resolution lives INSIDE the whole-run work and hard bounds: the
      // production bridge can hold it for up to 15 s, which used to elapse
      // before this timer even started. The resolved id is bound once and
      // frozen into the run; no shared mutable handle is ever exposed.
      workPromise = Promise.resolve().then(async () => {
        let resolvedBrowser;
        try {
          resolvedBrowser = browserId ?? (await resolveBrowser());
        } catch {
          return { fatal: "transport_lost" };
        }
        if (closed || runEpoch !== epoch) return { fatal: "forgotten" };
        if (entry.hardReturned) return { fatal: "aborted" };
        if (entry.aborted) return { fatal: "cancelled" };
        if (typeof resolvedBrowser !== "string" || !resolvedBrowser) return { fatal: "browser_unavailable" };

        runState = Object.freeze({
          entry,
          runId,
          crawlId,
          epoch: runEpoch,
          browserId: resolvedBrowser,
          seeds: Object.freeze([...args.seeds]),
          allowedOrigins: Object.freeze(args.allowedOrigins.map((x) => x.toLowerCase())),
          bytesBudget: args.bytesBudget,
          maxChars: args.maxChars,
          startedAt,
          deadline: startedAt + args.timeBudgetMs,
        });
        return runOne(runState, args, receipts);
      });
      const settled = await Promise.race([
        workPromise.then((value) => ({ hard: false, value }), (error) => ({ hard: false, error })),
        hardStop,
      ]);

      if (settled.hard) {
        // ADR 7.3: after the hard return no further bridge command is issued,
        // including cleanup. The abandoned work stops at its next fence and can
        // never commit text or start new work, but its receipts stay known and
        // quarantined here rather than being closed late behind the caller's
        // back. Only an authoritative absence observed *before* the hard return
        // may appear as closed.
        reportCtx.entry.workStoppedAt = now();
        // Forget/auth withdrawal wins absolutely: the same fence the ordinary
        // path applies after cleanup also applies to this earliest exit. Without
        // it the hard branch returned runId/crawlId/guard.tabs after a forget,
        // because it returned before the closed/epoch check below.
        if (closed || runEpoch !== epoch) return unavailable();
        if (!runState) {
          // The hard timer fired before a browser binding existed: no tab was
          // ever created, so the report names the run but no inventory.
          const result = abortedResult(reportCtx, receipts, "aborted");
          result.cleanup = "quarantined";
          return result;
        }
        const result = abortedResult(runState, receipts, "aborted");
        // ADR 7.1/7.3: the hard return reports pages: [] and names every known
        // receipt; the abandoned run may still settle in the background but that
        // settlement is not observed by this caller.
        result.cleanup = "quarantined";
        // Expose the known receipts as quarantined: absence was not observed
        // before the return, so no receipt may claim `closed`.
        for (const worker of result.guard.tabs) {
          if (worker.state !== "closed") worker.state = "quarantined";
        }
        return result;
      }

      if (!runState) {
        // The work promise ended before a browser binding existed: cancel,
        // forget, transport loss or a hard return during resolution. Forget and
        // close are absolute; everything else is a bounded abort with no tab.
        if (closed || runEpoch !== epoch) return unavailable();
        const outcome = settled.error ? null : settled.value;
        if (outcome?.fatal === "forgotten") return unavailable();
        if (outcome?.fatal === "cancelled") {
          return finalize({
            ctx: reportCtx, entry, receipts, cleanup: "closed", cancelled: true,
            pages: [], skipped: [],
            budgetUsed: { pages: 0, depthMax: 0, retainedBytes: entry.retainedBytes, deniedNavigations: 0 },
          });
        }
        if (outcome?.fatal === "browser_unavailable") {
          return unavailableRun(reportCtx, receipts, "closed", "missing");
        }        const result = abortedResult(reportCtx, receipts, "aborted");
        result.cleanup = cleanupAggregate(receipts);
        return result;
      }

      runState.entry.workStoppedAt = now();
      let cleanup;
      try {
        cleanup = await finish(runState, receipts);
      } catch {
        cleanup = "quarantined";
      }
      // Forget wins absolutely: static unavailable, no artifact metadata, even
      // though cleanup above did settle the exact owned receipts.
      if (closed || runState.epoch !== epoch) return unavailable();

      const outcome = settled.error ? null : settled.value;
      if (settled.error || outcome?.fatal === "transport_lost") {
        if (entry.aborted) return abortedResult(runState, receipts, "cancelled");
        const result = abortedResult(runState, receipts, "aborted");
        result.guard.unavailableReason = "transport_lost";
        return result;
      }
      if (outcome?.fatal === "forgotten") return unavailable();
      if (outcome?.fatal === "cancelled") {
        return finalize({
          ctx: runState, entry, receipts, cleanup, cancelled: true,
          // ADR 7.1: a caller cancel keeps the pages committed before the stop.
          pages: outcome.pages ?? [], skipped: outcome.skipped ?? [],
          budgetUsed: {
            pages: (outcome.pages ?? []).length, depthMax: 0,
            retainedBytes: runState.entry.retainedBytes, deniedNavigations: 0,
          },
        });
      }
      if (outcome?.fatal === "guard_unavailable") {
        // Authorized run-availability failure: report the honest bounded
        // envelope (no page artifact, no invented guard/cleanup success), not a
        // bare error. A forgotten/closed owner never reaches here: those are
        // answered with the exact static unavailable earlier.
        return unavailableRun(runState, receipts, cleanup, "child_guard_failed");
      }
      if (outcome?.fatal === "browser_unavailable") {
        return unavailableRun(runState, receipts, cleanup, "missing");
      }
      if (outcome?.fatal) {
        const result = abortedResult(runState, receipts, "aborted");
        result.cleanup = cleanup;
        return result;
      }
      if (entry.aborted) {
        return finalize({
          ctx: runState, entry, receipts, cleanup, cancelled: true,
          pages: outcome?.pages ?? [], skipped: outcome?.skipped ?? [],
          budgetUsed: {
            pages: (outcome?.pages ?? []).length, depthMax: 0,
            retainedBytes: runState.entry.retainedBytes, deniedNavigations: 0,
          },
        });
      }
      return finalize({
        ctx: runState, entry, receipts, cleanup, cancelled: false,
        pages: outcome?.pages ?? [], skipped: outcome?.skipped ?? [],
        // A run that stopped on its own terms still reports whether the frontier
        // was fully covered. A transport/guard failure never claims coverage.
        frontierComplete: typeof outcome?.complete === "boolean" ? outcome.complete : false,
        budgetUsed: outcome?.budgetUsed ?? {
          pages: 0, depthMax: 0, retainedBytes: runState.entry.retainedBytes, deniedNavigations: 0,
        },
      });
    } finally {
      if (hardTimerHandle) clearTimeout(hardTimerHandle);
      entry.finished = true;
      runs.delete(runId);
    }
  }

  function finalize({ ctx, entry, receipts, cleanup, cancelled, pages, skipped, budgetUsed, frontierComplete }) {
    if (closed || ctx.epoch !== epoch) return unavailable();
    // Historical return fence: every named obsId must still be readable.
    const kept = [];
    for (const page of pages) {
      if (page.retained === true) {
        if (typeof page.obsId !== "string" || !store.readable(page.obsId)) return unavailable();
      }
      kept.push(page);
    }
    if (receipts.some((worker) => worker.state !== "closed")) cleanup = "quarantined";
    // ADR 7.1: complete coverage is decided by the frontier accounting from the
    // run (exhausted AND every discovered page processed or explicitly skipped),
    // never by "some pages were kept". `ok:true` additionally requires cleanup
    // closed; a non-closed cleanup can never be ok or complete.
    const covered = frontierComplete !== false;
    const complete = !cancelled && covered && budgetUsed.pages >= 1 && kept.length > 0 && cleanup === "closed";
    const ok = !cancelled && cleanup === "closed" && complete;
    // ADR 7.1: a non-closed cleanup is never complete/partial success. `status`
    // is `cancelled` only when the caller's cancel caused the stop, otherwise
    // `aborted`.
    const status = cancelled ? "cancelled" : cleanup !== "closed" ? "aborted" : ok ? "complete" : "partial";
    // ADR 7.1 decides the page payload by the *result status*, not by what the
    // run happened to have committed. A settled abort (non-closed cleanup with
    // no caller cancel) returns no page and no skip record: an artifact from a
    // run whose tabs are still quarantined is not a deliverable. Only
    // `cancelled` keeps the pages committed before the caller's stop.
    const aborted = status === "aborted";
    return {
      ok,
      complete: ok === true,
      status,
      runId: ctx.runId,
      crawlId: ctx.crawlId,
      pages: aborted ? [] : kept,
      skipped: aborted ? [] : skipped,
      budgetUsed: {
        ...budgetUsed,
        workElapsedMs: workElapsed(ctx),
        elapsedMs: Math.max(0, now() - ctx.startedAt),
      },
      guard: { tabs: guardTabSnapshot(receipts), childSessions: 0, denied: 0, unavailableReason: null },
      cleanup,
      untrusted: true,
      liveActionRefs: [],
    };
  }

  function authenticated() {
    return !closed && ownerAuthenticated();
  }

  async function handle(action, args = {}) {
    if (action === "crawl") {
      if (!authenticated()) return unavailable();
      const validated = validateArgs(args);
      if (validated.error) return validated.error;
      if (!readiness()) {
        // Runtime readiness gate: the default predicate reads
        // ACTION_SPECS.crawl.ready, and callers may inject their own predicate
        // (tests use an explicit false). Argument errors above are still
        // reported honestly, before this availability answer, so they are never
        // masked by the gate.
        return unavailable();
      }
      return crawl(validated.args);
    }
    if (action === "crawl_cancel") {
      if (!authenticated()) return unavailable();
      const crawlId = args?.crawlId;
      if (typeof crawlId !== "string" || !crawlId) return badArgs();
      let cancelled = false;
      for (const [, entry] of runs) {
        if (entry.crawlId === crawlId && !entry.finished) {
          entry.aborted = true;
          cancelled = true;
        }
      }
      return { ok: true, cancelled };
    }
    return badArgs();
  }

  // Owner-wide forget: bump the epoch so every older run fails its work and
  // historical fences, but keep the controller reusable. An older run still
  // settles the exact receipts it published during its own cleanup.
  function forgetOwner() {
    epoch += 1;
    for (const [, entry] of runs) entry.aborted = true;
    runs.clear();
  }

  // Permanent terminal state: forget plus "no new work, ever".
  function close() {
    forgetOwner();
    closed = true;
  }

  function stats() {
    return Object.freeze({
      generation: epoch,
      forgotten: closed,
      activeRuns: runs.size,
    });
  }

  return Object.freeze({ handle, forgetOwner, close, stats });
}
