import { E, ToolError } from "./errors.js";
import { DEFAULT_CLIENT_ID } from "./protocol.js";
import { num } from "./util.js";

const KEY = "opencodePerfTrace";
const DEFAULT_CATEGORIES = "devtools.timeline,v8.execute,blink.user_timing,loading";
const queues = new WeakMap();
const encoder = new TextEncoder();
const te = (code, message) => new ToolError(code, message);
const clock = () => performance.now();
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const epoch = cdp => tabId => cdp.attachEpoch?.(tabId) ?? 0;

async function bounded(promise, deadline) {
  const remaining = deadline - clock();
  if (remaining <= 0) throw te("E_TRACE_TIMEOUT", "Trace operation exceeded its time budget.");
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(te("E_TRACE_TIMEOUT", "Trace operation exceeded its time budget.")), remaining);
    })]);
  } finally { clearTimeout(timer); }
}

async function stateRead(deadline) {
  try { return (await bounded(chrome.storage.session.get(KEY), deadline))?.[KEY] ?? null; }
  catch (error) { throw error instanceof ToolError ? error : te("E_TRACE_STORAGE", "Trace state could not be read."); }
}

async function stateWrite(lease, deadline) {
  const value = lease ? { owner: lease.owner, tabId: lease.tabId, startedAt: lease.startedAt, categories: lease.categories, state: lease.state } : null;
  try { await bounded(chrome.storage.session.set({ [KEY]: value }), deadline); }
  catch (error) { throw error instanceof ToolError ? error : te("E_TRACE_STORAGE", "Trace state could not be saved."); }
}

function assertTransport(cdp, lease) {
  if (lease.state === "interrupted" || epoch(cdp)(lease.tabId) !== lease.attachEpoch) {
    lease.state = "interrupted";
    throw te("E_TRACE_INTERRUPTED", "Trace transport continuity was lost. Inspect the interrupted recording before starting another.");
  }
}

function sendOwned(cdp, lease, method, params, deadline) {
  assertTransport(cdp, lease);
  if (clock() >= deadline) throw te("E_TRACE_TIMEOUT", "Trace operation exceeded its time budget.");
  return bounded(cdp.send(lease.tabId, method, params, { traceLease: lease, sessionId: lease.sessionId, timeoutMs: Math.max(1, Math.ceil(deadline - clock())) }), deadline);
}

async function waitComplete(cdp, lease, deadline) {
  for (;;) {
    assertTransport(cdp, lease);
    const stats = cdp.traceStats?.(lease.tabId);
    if (stats?.done) return stats;
    if (clock() >= deadline) throw te("E_TRACE_TIMEOUT", "Trace completion did not arrive before the time budget.");
    await pause(Math.min(20, Math.max(1, deadline - clock())));
  }
}

async function readStream(cdp, lease, stats, deadline) {
  if (typeof stats.stream !== "string" || !stats.stream) throw te("E_TRACE_STREAM", "Trace completion did not include a stream.");
  const maximum = Math.min(41943040, Math.max(1024, cdp.traceMaxBytes ?? 41943040));
  const maxEvents = Math.min(200000, Math.max(1, cdp.traceMaxEvents ?? 200000));
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const readDeadline = deadline - Math.min(100, Math.max(0, (deadline - clock()) / 10));
  const parts = [];
  let bytes = 0, pendingHigh = "";
  try {
    for (;;) {
      const chunk = await sendOwned(cdp, lease, "IO.read", { handle: stats.stream, size: 65536 }, readDeadline);
      if (typeof chunk?.data !== "string" || typeof chunk?.eof !== "boolean") throw te("E_TRACE_STREAM", "Trace stream returned an invalid chunk.");
      let data;
      if (chunk.base64Encoded) {
        if (pendingHigh) throw te("E_TRACE_STREAM", "Trace stream changed encoding inside a character.");
        if (chunk.data.length > 87384) throw te("E_TRACE_STREAM", "Trace stream exceeded the requested chunk size.");
        let raw;
        try { raw = atob(chunk.data); } catch { throw te("E_TRACE_STREAM", "Trace stream returned invalid base64."); }
        data = Uint8Array.from(raw, char => char.charCodeAt(0));
      } else {
        let text = pendingHigh + chunk.data;
        pendingHigh = "";
        if (!chunk.eof && /[\uD800-\uDBFF]$/.test(text)) { pendingHigh = text.slice(-1); text = text.slice(0, -1); }
        if (!text.isWellFormed()) throw te("E_TRACE_STREAM", "Trace stream returned invalid Unicode.");
        data = encoder.encode(text);
      }
      if (data.byteLength > 65536) throw te("E_TRACE_STREAM", "Trace stream exceeded the requested chunk size.");
      bytes += data.byteLength;
      if (bytes > maximum) throw te("E_TRACE_TOO_LARGE", "Trace archive exceeds the byte limit.");
      try { parts.push(decoder.decode(data, { stream: !chunk.eof })); }
      catch { throw te("E_TRACE_STREAM", "Trace stream is not valid UTF-8."); }
      if (chunk.eof) break;
      if (!data.byteLength) await pause(Math.min(10, Math.max(1, readDeadline - clock())));
    }
  } finally {
    try {
      await sendOwned(cdp, lease, "IO.close", { handle: stats.stream }, deadline);
    } catch { throw te("E_TRACE_CLEANUP", "Trace stream cleanup could not be confirmed."); }
  }
  let archive;
  try { archive = JSON.parse(parts.join("")); } catch { throw te("E_TRACE_STREAM", "Trace archive is not valid JSON."); }
  if (!archive || typeof archive !== "object" || !Array.isArray(archive.traceEvents) || archive.traceEvents.some(event => !event || typeof event !== "object" || Array.isArray(event))) throw te("E_TRACE_STREAM", "Trace archive has an invalid event list.");
  if (archive.traceEvents.length > maxEvents) throw te("E_TRACE_TOO_LARGE", "Trace archive exceeds the event limit.");
  if (!archive.traceEvents.length) throw te(E.TRACE_MISSING, "Trace did not contain any events.");
  return archive;
}

async function writeFile(text, deadline) {
  try {
    const filename = `opencode-traces/${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
    const downloadId = await bounded(chrome.downloads.download({ url: `data:application/json;charset=utf-8,${encodeURIComponent(text)}`, filename, saveAs: false, conflictAction: "uniquify" }), deadline);
    for (;;) {
      const items = await bounded(chrome.downloads.search({ id: downloadId }), deadline);
      const item = items?.[0];
      if (item?.state === "interrupted") throw Error();
      if (item?.state === "complete" && typeof item.filename === "string" && item.filename) return { downloadId, path: item.filename };
      if (clock() >= deadline) throw Error();
      await pause(Math.min(50, Math.max(1, deadline - clock())));
    }
  } catch { throw te("E_TRACE_WRITE", "Trace capture finished but the archive was not saved."); }
}

async function operate({ cdp, requireTab, args }) {
  const action = String(args.action ?? "status").toLowerCase();
  if (!["start", "stop", "status"].includes(action)) throw te(E.BAD_ARGS, "Trace action is not supported.");
  const deadline = clock() + Math.min(60000, Math.max(1000, num(args.timeoutMs, 15000)));
  const tabId = await requireTab(args);
  const owner = args.__clientId || DEFAULT_CLIENT_ID;
  let lease = cdp.perfTraceLease;
  if (action === "start") {
    if (lease) throw te("E_TRACE_BUSY", "A browser trace already owns the tracing transport.");
    const saved = await stateRead(deadline);
    if (saved && Object.keys(saved).length) throw te("E_TRACE_INTERRUPTED", "A previous recording cannot be resumed safely after transport loss.");
    const categories = String(args.categories ?? "").trim() || DEFAULT_CATEGORIES;
    if (categories.length > 2048 || /[\u0000-\u001f]/.test(categories)) throw te(E.BAD_ARGS, "Trace categories are not valid.");
    await cdp.ensureAttached?.(tabId);
    lease = { owner, tabId, sessionId: null, attachEpoch: epoch(cdp)(tabId), startedAt: Date.now(), categories, state: "starting" };
    cdp.perfTraceLease = lease;
    cdp.takeTrace?.(tabId);
    let started = false, attempted = false;
    try {
      await stateWrite(lease, deadline);
      attempted = true;
      await sendOwned(cdp, lease, "Tracing.start", { categories, transferMode: "ReturnAsStream", streamFormat: "json", streamCompression: "none" }, deadline);
      started = true;
      lease.state = "active";
      await stateWrite(lease, deadline);
    } catch (error) {
      if (started) {
        lease.state = "stopping";
        try {
          await sendOwned(cdp, lease, "Tracing.end", {}, deadline);
          const stats = await waitComplete(cdp, lease, deadline - Math.min(100, Math.max(0, (deadline - clock()) / 10)));
          if (stats.stream) await sendOwned(cdp, lease, "IO.close", { handle: stats.stream }, deadline);
        } catch {}
      }
      lease.state = "interrupted";
      cdp.perfTraceLease = attempted ? lease : null;
      await stateWrite(attempted ? lease : null, deadline).catch(() => {});
      throw error instanceof ToolError ? error : te("E_TRACE_START", "Trace recording could not be started.");
    }
    return { text: "Trace started.", data: { tabId, action, categories, startedAt: lease.startedAt, state: lease.state } };
  }
  if (!lease) {
    const saved = await stateRead(deadline);
    if (saved && Object.keys(saved).length) throw te("E_TRACE_INTERRUPTED", "The previous recording lost its transport. No stop command was sent.");
    throw te(E.TRACE_MISSING, "No owned trace recording exists. Start a recording first.");
  }
  if (lease.owner !== owner || lease.tabId !== tabId) throw te("E_TRACE_OWNER", "This client and tab do not own the browser recording.");
  assertTransport(cdp, lease);
  if (action === "status") return { text: "Trace active.", data: { tabId, action, state: lease.state, startedAt: lease.startedAt, categories: lease.categories, buffer: cdp.traceStats?.(tabId) ?? null } };
  if (lease.state !== "active") throw te("E_TRACE_BUSY", "The trace recording is not ready to stop.");
  let completed = false;
  try {
    lease.state = "stopping";
    await stateWrite(lease, deadline);
    await sendOwned(cdp, lease, "Tracing.end", {}, deadline);
    const stats = await waitComplete(cdp, lease, deadline);
    completed = true;
    const archive = await readStream(cdp, lease, stats, deadline);
    const truncated = Boolean(stats.truncated || stats.dataLossOccurred);
    archive.metadata = { ...(archive.metadata && typeof archive.metadata === "object" ? archive.metadata : {}), tabId, startedAt: lease.startedAt, categories: lease.categories, capturedAt: Date.now(), truncated, dropped: Number(stats.dropped) || 0 };
    const text = JSON.stringify(archive);
    const bytes = encoder.encode(text).byteLength;
    if (bytes > Math.min(41943040, cdp.traceMaxBytes ?? 41943040)) throw te("E_TRACE_TOO_LARGE", "Trace archive exceeds the byte limit.");
    await stateWrite(null, deadline);
    const written = await writeFile(text, deadline);
    return { text: `Trace captured: ${archive.traceEvents.length} events.`, data: { tabId, action, ...written, bytes, events: archive.traceEvents.length, truncated, dropped: Number(stats.dropped) || 0, complete: !truncated, durationMs: Date.now() - lease.startedAt, warnings: truncated ? ["Trace data was lost or truncated."] : [] } };
  } catch (error) {
    if (!completed) { lease.state = "interrupted"; await stateWrite(lease, deadline).catch(() => {}); }
    throw error instanceof ToolError ? error : te("E_TRACE_STREAM", "Trace capture could not be completed.");
  } finally {
    if (completed) {
      cdp.takeTrace?.(tabId);
      cdp.perfTraceLease = null;
      await stateWrite(null, deadline);
    }
  }
}

export function handlePerfTrace({ cdp, requireTab, args = {} }) {
  const prior = queues.get(cdp) ?? Promise.resolve();
  const result = prior.catch(() => {}).then(() => operate({ cdp, requireTab, args }));
  queues.set(cdp, result.catch(() => {}));
  return result;
}

export function registerPerfTrace(TOOLS, context) {
  TOOLS.set("perf_trace", (args = {}) => handlePerfTrace({ ...context, args }));
}
