import { E, ToolError } from "./errors.js";

export const EFFECT_FENCE_STORAGE_KEY = "oc_action_effect_fences_v1";
const VERSION = 1;
const MAX_FENCES = 64;
const STORAGE_TIMEOUT_MS = 500;

const safeName = (value, max = 64) => String(value ?? "unknown").replace(/[\r\n\0]/g, " ").slice(0, max);
const finiteGeneration = (value) => value !== null && value !== undefined && value !== "" && typeof value !== "boolean" && Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : null;
const numericTabId = (value) => finiteGeneration(value);

export class EffectFence {
  constructor({ area = null, now = () => Date.now(), storageTimeoutMs = STORAGE_TIMEOUT_MS, workerId = null } = {}) {
    this.area = area;
    this.now = now;
    this.workerId = safeName(workerId || `worker-${Date.now()}-${Math.random().toString(36).slice(2)}`, 128);
    this.storageTimeoutMs = Math.max(50, Math.min(5000, Number(storageTimeoutMs) || STORAGE_TIMEOUT_MS));
    this.records = new Map();
    this.loaded = false;
    this.loading = null;
    this.unavailable = false;
    this.queue = Promise.resolve();
    this.locks = new Map();
    this.running = new Set();
    this.observationWindows = new Map();
  }

  storageArea() {
    if (this.area) return this.area;
    try { return globalThis.chrome?.storage?.session ?? null; } catch { return null; }
  }

  withTimeout(value, label) {
    let timer;
    return Promise.race([
      Promise.resolve(value),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} exceeded ${this.storageTimeoutMs}ms`)), this.storageTimeoutMs);
      }),
    ]).finally(() => clearTimeout(timer));
  }

  async ensureLoaded() {
    if (this.loaded) return;
    if (!this.loading) {
      this.loading = (async () => {
        const area = this.storageArea();
        if (!area?.get) throw new Error("session storage is unavailable");
        const raw = await this.withTimeout(area.get(EFFECT_FENCE_STORAGE_KEY), "Effect fence read");
        const payload = raw?.[EFFECT_FENCE_STORAGE_KEY];
        if (payload !== undefined) {
          if (payload?.version !== VERSION || !payload.records || typeof payload.records !== "object" || Array.isArray(payload.records)) {
            throw new Error("effect fence record is malformed");
          }
          for (const [key, value] of Object.entries(payload.records)) {
            const tabId = key === "*" ? null : Number(key);
            if (key !== "*" && !Number.isSafeInteger(tabId)) throw new Error("effect fence tab id is malformed");
            if (!value || typeof value !== "object" || !Number.isFinite(Number(value.at))) throw new Error("effect fence entry is malformed");
            this.records.set(key, {
              tabId,
              clientId: safeName(value.clientId, 128),
              tool: safeName(value.tool),
              at: Number(value.at),
              generation: finiteGeneration(value.generation),
              workerId: typeof value.workerId === "string" ? safeName(value.workerId, 128) : null,
              status: value.status === "in_flight" ? "in_flight" : "unknown",
              persisted: true,
            });
          }
        }
        this.loaded = true;
        this.unavailable = false;
      })();
    }
    try {
      await this.loading;
    } catch (error) {
      this.loading = null;
      this.unavailable = true;
      throw error;
    }
  }

  serialize(fn) {
    const next = this.queue.then(fn, fn);
    this.queue = next.then(() => {}, () => {});
    return next;
  }

  async persist() {
    const area = this.storageArea();
    if (!area?.set) throw new Error("session storage is unavailable");
    const records = Object.fromEntries([...this.records.entries()].map(([key, value]) => [key, {
      tabId: value.tabId,
      clientId: safeName(value.clientId, 128),
      tool: safeName(value.tool),
      at: Number(value.at),
      generation: finiteGeneration(value.generation),
      workerId: typeof value.workerId === "string" ? safeName(value.workerId, 128) : null,
      status: value.status === "in_flight" ? "in_flight" : "unknown",
    }]));
    await this.serialize(() => this.withTimeout(area.set({
      [EFFECT_FENCE_STORAGE_KEY]: { version: VERSION, records },
    }), "Effect fence write"));
  }

  pendingFor(tabId) {
    const numeric = numericTabId(tabId);
    const key = numeric === null ? "*" : String(numeric);
    return this.records.get(key) ?? this.records.get("*") ?? null;
  }

  uncertainError(tabId, record, reason = "pending_effect") {
    return new ToolError(E.ACTION_UNCERTAIN, "A previous page action may still have taken effect; inspect the tab before retrying.", {
      hint: "Call tabs_lease action=reconcile_effect with confirm:true to establish a settled baseline. Then inspect two new snapshots on that tab and reconcile with the earlier generation. After a worker restart, also acknowledge resetAfterRestart:true.",
      details: {
        tabId: numericTabId(tabId),
        reason,
        effectState: "unknown",
        ...(record ? { tool: safeName(record.tool), at: Number(record.at), generation: finiteGeneration(record.generation) } : {}),
      },
    });
  }

  async assertAllowed(tabId) {
    try {
      await this.ensureLoaded();
    } catch {
      throw this.uncertainError(tabId, null, "fence_store_unavailable");
    }
    if (this.unavailable) throw this.uncertainError(tabId, null, "fence_store_unavailable");
    const numeric = numericTabId(tabId);
    if (numeric !== null) {
      const record = this.pendingFor(numeric);
      if (record) throw this.uncertainError(numeric, record);
      return;
    }
    if (this.records.size) throw this.uncertainError(null, null, "explicit_tab_required");
  }

  async markUnknown({ tabId, clientId, tool, generation = null, status = "unknown" } = {}) {
    const knownTab = numericTabId(tabId);
    const key = knownTab === null ? "*" : String(knownTab);
    const record = {
      tabId: knownTab,
      clientId: safeName(clientId, 128),
      tool: safeName(tool),
      at: Number(this.now()),
      generation: finiteGeneration(generation),
      status: status === "in_flight" ? "in_flight" : "unknown",
      workerId: this.workerId,
      persisted: false,
    };
    try { await this.ensureLoaded(); } catch { /* keep the in-memory fence and report persistence failure */ }
    this.records.set(key, record);
    this.observationWindows.delete(key);
    if (this.records.size > MAX_FENCES) {
      this.records.clear();
      this.records.set("*", { ...record, tabId: null, tool: "multiple_actions", reason: "capacity_exceeded" });
    }
    try {
      await this.persist();
      record.persisted = true;
      this.unavailable = false;
    } catch {
      this.unavailable = true;
    }
    return { ...record };
  }

  async withLock(tabId, task) {
    const numeric = numericTabId(tabId);
    const key = numeric === null ? "*" : String(numeric);
    // An implicit target can resolve to ANY tab. It conflicts with all current
    // writers, and all later explicit writers wait behind its global barrier.
    const previous = Promise.all(numeric === null ? [...this.locks.values()] : [this.locks.get(key), this.locks.get("*")].filter(Boolean));
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const tail = previous.catch(() => {}).then(() => gate);
    this.locks.set(key, tail);
    await previous.catch(() => {});
    try {
      return await task();
    } finally {
      release();
      if (this.locks.get(key) === tail) this.locks.delete(key);
    }
  }

  async runMutation(tabId, task, metadata = {}) {
    return this.withLock(tabId, async () => {
      const numeric = numericTabId(tabId);
      await this.assertAllowed(Number.isSafeInteger(numeric) ? numeric : null);
      const marked = await this.markUnknown({ ...metadata, tabId: numeric ?? metadata.tabId, status: "in_flight" });
      const record = this.records.get(numeric === null ? "*" : String(numeric));
      if (!marked.persisted || !record) throw this.uncertainError(tabId, marked, "fence_store_unavailable");
      const keyOf = () => [...this.records].find(([, value]) => value === record)?.[0];
      const bindTarget = async (target, generation = null) => {
        const id = numericTabId(target);
        if (id === null) throw this.uncertainError(target, record, "effect_scope_unknown");
        if (record.tabId !== null && record.tabId !== id) throw this.uncertainError(id, record, "multiple_effect_targets");
        if (record.tabId === id) return;
        const oldKey = keyOf();
        const key = String(id);
        if (!oldKey || (this.records.has(key) && this.records.get(key) !== record)) throw this.uncertainError(id, record);
        // Persist the actual target before the tool can dispatch an effect.
        record.tabId = id;
        record.generation = finiteGeneration(generation);
        this.records.delete(oldKey);
        this.records.set(key, record);
        try { await this.persist(); } catch {
          this.unavailable = true;
          throw this.uncertainError(id, record, "fence_store_unavailable");
        }
      };
      this.running.add(record);
      try {
        const result = await task(bindTarget);
        const cleared = await this.clearCompleted(record.tabId, record);
        if (!cleared) throw this.uncertainError(tabId, record, "completion_not_persisted");
        return result;
      } catch (error) {
        // Codes describe failures, not effects. Only explicit whole-action
        // pre-effect proof can release the durable marker on an error path.
        if (error?.details?.effectState === "not_sent" && error?.details?.stage !== "partial_action") {
          await this.clearCompleted(record.tabId, record);
        } else {
          record.status = "unknown";
          try { await this.persist(); } catch { this.unavailable = true; }
        }
        throw error;
      } finally {
        this.running.delete(record);
      }
    });
  }

  async clearCompleted(tabId, expected = null) {
    try { await this.ensureLoaded(); } catch { return false; }
    const numeric = numericTabId(tabId);
    const key = numeric === null ? "*" : String(numeric);
    const record = this.records.get(key);
    if (expected && record !== expected) return false;
    if (!record) return !this.unavailable;
    this.records.delete(key);
    this.observationWindows.delete(key);
    try {
      await this.persist();
      this.unavailable = false;
      return true;
    } catch {
      this.records.set(key, record);
      this.unavailable = true;
      return false;
    }
  }

  async prepareReconcile(tabId, { confirmObserved, transportIdle, currentGeneration, clientId, resetAfterRestart } = {}) {
    try { await this.ensureLoaded(); } catch { throw this.uncertainError(tabId, null, "fence_store_unavailable"); }
    const record = this.pendingFor(tabId);
    if (!record) return null;
    if (confirmObserved !== true) {
      throw new ToolError(E.CONFIRM_REQUIRED, "Reconciliation requires an explicit acknowledgement that the previous snapshot was inspected.", {
        details: { tabId: Number(tabId), effectState: "unknown" },
      });
    }
    if (record.tabId === null || record.tabId !== numericTabId(tabId)) throw this.uncertainError(tabId, record, "effect_scope_unknown");
    if (String(clientId ?? "") !== String(record.clientId)) {
      throw new ToolError(E.TAB_LEASED, "Only the client that owns the uncertain action can reconcile it.", { details: { tabId: Number(tabId), reason: "effect_owner_mismatch" } });
    }
    if (record.workerId !== this.workerId && resetAfterRestart !== true) throw this.uncertainError(tabId, record, "worker_restart_unverified");
    if (transportIdle !== true || this.running.has(record)) throw this.uncertainError(tabId, record, "transport_not_reconciled");
    const key = String(record.tabId);
    // Generations are local to a SnapshotStore/worker. A previous worker's
    // generation 100 is never compared with a new worker's generation 1.
    if (!this.observationWindows.has(key)) this.observationWindows.set(key, {
      record, workerId: this.workerId, baseline: finiteGeneration(currentGeneration), captures: [], sequence: 0,
    });
    return record;
  }

  beginObservation(clientId, tabId) {
    const key = String(numericTabId(tabId));
    const window = this.observationWindows.get(key);
    if (!window || window.record !== this.records.get(key) || window.record.clientId !== String(clientId) || this.running.has(window.record)) return null;
    return { key, window, sequence: ++window.sequence };
  }

  finishObservation(token, generation) {
    const value = finiteGeneration(generation);
    if (!token || value === null || this.observationWindows.get(token.key) !== token.window || this.records.get(token.key) !== token.window.record) return;
    token.window.captures = [...token.window.captures.filter(c => c.generation !== value), { generation: value, sequence: token.sequence }].sort((a, b) => a.sequence - b.sequence).slice(-2);
  }

  async reconcile(tabId, { observedGeneration, currentGeneration, confirmObserved, transportIdle, clientId, resetAfterRestart } = {}) {
    return this.withLock(tabId, async () => {
    const record = await this.prepareReconcile(tabId, { confirmObserved, transportIdle, currentGeneration, clientId, resetAfterRestart });
    if (!record) return { cleared: false, reason: "no_pending_effect", tabId: Number(tabId) };
    const observed = finiteGeneration(observedGeneration);
    const after = finiteGeneration(currentGeneration);
    const captures = this.observationWindows.get(String(record.tabId))?.captures ?? [];
    const first = captures.find(c => c.generation === observed);
    const last = captures.find(c => c.generation === after);
    if (!first || !last || last.sequence <= first.sequence || after === observed) throw this.uncertainError(tabId, record, "post_settlement_snapshots_required");
    if (!await this.clearCompleted(record.tabId, record)) throw this.uncertainError(tabId, record, "fence_clear_not_persisted");
    return {
      cleared: true,
      tabId: Number(tabId),
      tool: safeName(record.tool),
      at: Number(record.at),
      observedGeneration: observed,
      currentGeneration: after,
    };
    });
  }
}
