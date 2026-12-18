import { createHash, randomBytes } from "node:crypto";
import { createObservationService } from "./obs-owner.mjs";
import { createObservationStore } from "./observation-store.mjs";
import { createObservationView } from "./observation-view.mjs";
import { createCitationReader } from "./citation.mjs";
import { createExtractionCache } from "./extraction-cache.mjs";
import { createCrawlController } from "./crawl-controller.mjs";

const unavailable = () => ({ ok: false, error: { code: "E_OBS_UNAVAILABLE", message: "Observation is unavailable." } });
const badArgs = () => ({ ok: false, error: { code: "E_OBS_BAD_ARGS", message: "Observation argument is invalid." } });
const digest = value => createHash("sha256").update(value).digest("hex");
const integer = (value, low, high) => Number.isSafeInteger(value) && value >= low && value <= high;
const allowed = {
  observe: ["tabId", "browser", "extractor", "maxNodes", "maxChars"],
  observe_read: ["obsId", "cursor", "maxChars"],
  observe_cite: ["obsId", "spans", "maxChars"],
  observe_revoke: ["obsId"],
  crawl: [
    "seeds", "allowedOrigins", "pagesPerRun", "depth", "timeBudgetMs",
    "bytesBudget", "ratePerSec", "concurrency", "maxChars", "crawlId",
  ],
  crawl_cancel: ["crawlId"],
};

// One controller belongs to one authenticated stdio/bridge client. Callers never
// supply an owner, freshness proof, target key, extractor callback, or raw text.
export function createObservationController({ bridge, authorize = () => bridge.connected === true, clock = Date.now } = {}) {
  if (!bridge || typeof bridge.callToolExact !== "function" || typeof bridge.listBrowsers !== "function") throw new TypeError("A trusted bridge is required.");
  const owner = createObservationService({ authorize });
  const token = owner.mintCapability();
  // Capability minting is lazy in the primitives because a browser may connect
  // after this controller is constructed.
  let generation = 0;
  let closed = false;
  let pending = 0;
  const counters = { captures: 0, hits: 0, misses: 0 };
  const bump = key => { counters[key] = Math.min(Number.MAX_SAFE_INTEGER, counters[key] + 1); };
  let store = createObservationStore({ owner, clock });
  let view = createObservationView({ store });
  let citation = createCitationReader({ store });
  const targets = new Map();

  // Crawl reaches retention/read/cite only through these callbacks. They resolve
  // the *current* store on every call, so an owner-wide forget cannot leave a
  // crawl writing into the closed store (ADR 6.4).
  const crawlFacade = Object.freeze({
    putExact: (input, options) => store.put(input, options),
    readable: (obsId) => store.get(obsId).ok,
    stats: () => store.stats(),
  });
  const crawl = createCrawlController({
    bridge,
    store: crawlFacade,
    now: () => clock(),
    // Owner generation is the crawl controller's own epoch: `clear()` must
    // reset it (reuse), while `close()` is the permanent terminal state.
    authorize: () => authenticated(),
  });
  function authenticated() {
    const capability = token.ok ? token : owner.mintCapability();
    return !closed && capability.ok && owner.verify(capability.capability).ok;
  }
  function valid(args, action) {
    if (!args || typeof args !== "object" || Array.isArray(args)) return false;
    if (Object.getOwnPropertySymbols(args).length) return false;
    return Object.getOwnPropertyNames(args).every(key => allowed[action].includes(key) && Object.getOwnPropertyDescriptor(args, key)?.get === undefined);
  }
  function fence(gen, deadline) {
    const at = clock();
    return authenticated() && gen === generation && Number.isSafeInteger(at) && at < deadline;
  }
  function clear() {
    generation += 1;
    // Forget aborts every crawl run and drops its slots before the store is
    // replaced, so no in-flight run can retain or name a cleared artifact.
    crawl.forgetOwner();
    for (const target of targets.values()) target.cache.close();
    targets.clear();
    store.close(); // destroys cursor signing key as well as retained artifacts
    store = createObservationStore({ owner, clock });
    view = createObservationView({ store });
    citation = createCitationReader({ store });
  }
  async function targetFor(browserId, tabId, maxNodes, gen, deadline) {
    const key = JSON.stringify([browserId, tabId, maxNodes]);
    if (targets.has(key)) return targets.get(key);
    if (targets.size >= 16) return null;
    const proof = randomBytes(32).toString("base64url");
    let latest = null;
    let signature = null;
    let contentGeneration = 0;
    const capture = async () => {
      if (!fence(gen, deadline)) return null;
      bump('captures');
      // Exact single-target forwarding has no retry or automatic browser fallback.
      const result = await bridge.callToolExact("snapshot", {
        tabId, observation: true, force: true, frames: false, diff: false,
        maxNodes, offset: 0, depth: 20, includeText: true, includeBoxes: false,
        maxChars: 262144,
      }, browserId, 5000);
      if (!fence(gen, deadline)) return null;
      const data = result?.data;
      const identity = data?.observation?.identity;
      const main = identity?.main;
      // The AX producer publishes both revisions from the same cdp.navRevision
      // value (lib/ax.js, lib/tools/inspect.js). Requiring a non-empty string on
      // both and equality between them binds the retained text to the exact
      // document revision it was captured from; mode/proven alone does not.
      const observationRevision = data?.observation?.revision;
      if (data?.browserId !== browserId || data?.tabId !== tabId || identity?.mode !== "proven"
        || typeof observationRevision !== "string" || !observationRevision
        || typeof identity.revision !== "string" || !identity.revision
        || identity.revision !== observationRevision
        || !main || typeof main.frameId !== "string" || !main.frameId || typeof main.loaderId !== "string" || !main.loaderId
        || !integer(main.attachEpoch, 0, Number.MAX_SAFE_INTEGER) || !integer(data.observation.epoch, 0, Number.MAX_SAFE_INTEGER)
        || typeof result.text !== "string" || Buffer.byteLength(result.text) > 262144 || data.truncated === true
        || typeof data.url !== "string" || !/^https?:\/\//.test(data.url)) return null;
      // Snapshot sequence numbers are presentation metadata, not page content.
      const exactText = result.text.replace(/^Snapshot #\d+/m, "Snapshot #historical");
      const next = digest(JSON.stringify([identity, exactText]));
      if (signature !== next) {
        if (contentGeneration === Number.MAX_SAFE_INTEGER) return null;
        contentGeneration += 1;
        signature = next;
      }
      latest = { text: exactText.replace(/\b(?:f\d+)?e\d+\b/g, "[historical-node]"), data };
      return {
        v: 1, tabKey: digest(key), loaderKey: main.loaderId, sessionKey: String(main.session ?? "root"),
        attachGen: main.attachEpoch, docGen: data.observation.epoch,
        domGen: contentGeneration, subtreeGen: 0, urlKey: digest(data.url),
      };
    };
    // Each invocation rebinds lifecycle fences; no flight uses another call's
    // mutable request, target, proof, or capture result.
    const target = { key, proof, cache: null, run: null };
    target.run = async (callGen, callDeadline) => {
      gen = callGen;
      deadline = callDeadline;
      return target.cache.readThrough({ proof, extractor: "snapshot", options: { maxNodes } });
    };
    target.cache = createExtractionCache({ owner, clock, extractorVersions: { snapshot: 1 },
      eligibility: { verify: async value => {
        if (value !== proof) return { ok: false };
        const envelope = await capture();
        return envelope ? { ok: true, envelope } : { ok: false };
      } },
      extract: async () => {
        // Unknown identity must not use the primitive's historical fallback: this
        // public capture path requires a proven current snapshot.
        if (!latest || !fence(gen, deadline)) throw new Error("Unavailable");
        return { text: latest.text };
      },
      limits: { maxEntries: 1, maxFamilies: 1, maxBytes: 262144, maxEntryBytes: 131072, deadlineMs: 15000 },
    });
    target.metadata = () => latest?.data;
    targets.set(key, target);
    return target;
  }
  async function observe(args, gen, deadline) {
    if (!integer(args.tabId, 1, Number.MAX_SAFE_INTEGER) || (args.extractor !== undefined && args.extractor !== "snapshot")
      || (args.browser !== undefined && (typeof args.browser !== "string" || !args.browser))
      || (args.maxNodes !== undefined && !integer(args.maxNodes, 1, 1000))
      || (args.maxChars !== undefined && !integer(args.maxChars, 1024, 32768))) return badArgs();
    if (pending >= 4) return unavailable();
    if (!Number.isSafeInteger(deadline) || !fence(gen, deadline)) return unavailable();
    pending += 1;
    try {
      const browsers = await bridge.listBrowsers();
      if (!fence(gen, deadline) || !Array.isArray(browsers)) return unavailable();
      const matching = browsers.filter(row => args.browser === undefined || row.id === args.browser || row.label === args.browser);
      if (matching.length !== 1 || typeof matching[0].id !== "string") return unavailable();
      const target = await targetFor(matching[0].id, args.tabId, args.maxNodes ?? 200, gen, deadline);
      if (!fence(gen, deadline) || !target || target.busy) return unavailable();
      target.busy = true;
      let result;
      try { result = await target.run(gen, deadline); }
      finally { target.busy = false; }
      if (!fence(gen, deadline) || !result?.ok || !result.fresh) return unavailable();
      bump(result.hit ? 'hits' : 'misses');
      const meta = target.metadata();
      const put = store.put({ extractor: "snapshot", text: result.text, tabId: args.tabId, url: meta.url, title: String(meta.title ?? "").slice(0, 512) });
      if (!put.ok || !fence(gen, deadline)) return put.ok ? unavailable() : put;
      const read = view.read({ obsId: put.obsId, maxChars: args.maxChars ?? 8192 });
      if (!fence(gen, deadline)) return unavailable();
      // This is a historical lookup diagnostic, not a freshness/retention claim
      // across the controller's additional awaits. The primitive API is unchanged.
      return read.ok ? { ...read, cache: { hit: result.hit } } : read;
    } catch { return unavailable(); }
    finally { pending -= 1; }
  }
  async function handle(action, args = {}) {
    const gen = generation;
    try {
      const deadline = action === 'observe' ? clock() + 15000 : null;
      const result = await handleAuthorized(action, args, gen, deadline);
      if (result.ok && (!authenticated() || (action !== 'observe_revoke' && gen !== generation))) return unavailable();
      if (result.ok && action === 'observe' && (!fence(gen, deadline) || !store.get(result.obsId).ok)) return unavailable();
      return result;
    }
    catch { return unavailable(); }
  }
  async function handleAuthorized(action, args, gen, deadline) {
    if (!Object.hasOwn(allowed, action) || !valid(args, action)) return badArgs();
    if (!authenticated()) return unavailable();
    if (action === "crawl" || action === "crawl_cancel") return crawl.handle(action, args);
    if (action === "observe") {
      const result = await observe(args, gen, deadline);
      if (!fence(gen, deadline)) return unavailable();
      if (result.ok && !store.get(result.obsId).ok) return unavailable();
      return result;
    }
    if (action === "observe_read") return view.read(args);
    if (action === "observe_cite") return citation.cite(args);
    if (args.obsId !== undefined) {
      if (typeof args.obsId !== "string") return badArgs();
      return store.revoke(args.obsId);
    }
    const count = store.stats().observations;
    clear();
    return { ok: true, revoked: count, scope: "owner" };
  }
  function close() { clear(); closed = true; crawl.close(); owner.close(); }
  function stats() {
    if (!authenticated()) return unavailable();
    return Object.freeze({ ...counters, pending, targets: targets.size, observations: store.stats().observations,
      retainedBytes: store.stats().bytes, cacheBytes: [...targets.values()].reduce((sum, target) => sum + target.cache.stats().bytes, 0) });
  }
  return Object.freeze({ handle, close, stats });
}
