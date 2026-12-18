import { E, ToolError } from './errors.js';

// One subscription state machine owns Fetch on each issuing debugger transport.
// Policies are private capabilities; caller JSON is never a subscription owner.
const arbiters = new WeakMap();
const unavailable = () => new ToolError(E.UNAVAILABLE ?? E.UNSUPPORTED, 'Fetch transport is unavailable.');
const bad = () => new ToolError(E.BAD_ARGS, 'Invalid Fetch policy.');
const resources = new Set(['Image', 'Media', 'Font']);
const patterns = [{ urlPattern: '*', requestStage: 'Request' }];
const wildcard = (pattern, url) => {
  const escaped = String(pattern).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i').test(url);
};
const body64 = value => { let binary = ''; for (const b of new TextEncoder().encode(String(value))) binary += String.fromCharCode(b); return btoa(binary); };

export function fetchArbiter(manager) {
  if (!arbiters.has(manager)) arbiters.set(manager, new FetchArbiter(manager));
  return arbiters.get(manager);
}

class FetchArbiter {
  constructor(manager) { this.manager = manager; this.states = new Map(); }
  key(tab, session) { return JSON.stringify([Number(tab), session]); }
  valid(state) {
    const m = this.manager;
    return this.states.get(this.key(state.tab, state.session)) === state && m.sessions.get(state.tab)?.attached === true
      && m.attachEpoch(state.tab) === state.epoch
      && (!state.session || m.listFrames(state.tab).some(f => f.sessionId === state.session));
  }
  invalidate(tab, session = undefined) {
    for (const [key, state] of this.states) if (state.tab === Number(tab) && (session === undefined || state.session === session)) this.states.delete(key);
  }
  state(tab, session) {
    const key = this.key(tab, session); let state = this.states.get(key);
    if (state && !this.valid(state)) { this.states.delete(key); state = null; }
    if (!state) {
      state = { tab: Number(tab), session, epoch: this.manager.attachEpoch(tab), members: new Map(), seen: new Set(), enabled: false, installed: false, queue: Promise.resolve() };
      this.states.set(key, state);
    }
    if (!this.valid(state)) { this.states.delete(key); throw unavailable(); }
    return state;
  }
  serial(state, work) {
    const task = state.queue.catch(() => {}).then(() => { if (!this.valid(state)) throw unavailable(); return work(); });
    state.queue = task; return task;
  }
  async command(state, method, params) {
    if (!this.valid(state)) throw unavailable();
    const result = await this.manager.rawSend(state.tab, method, params, 5000, state.session);
    if (!this.valid(state)) throw unavailable();
    return result;
  }
  async enable(state, token, policy) {
    state.members.set(token, policy);
    if (state.enabled) return;
    state.installing = true;
    try { await this.command(state, 'Fetch.enable', { patterns }); state.enabled = true; state.installed = true; }
    catch (error) { state.members.delete(token); throw error; }
    finally { state.installing = false; }
  }
  policy(options) {
    if (!options || !options.owner || typeof options.owner !== 'object') throw bad();
    const blocked = options.resources ?? [], origins = options.origins;
    if (!Array.isArray(blocked) || blocked.length > 3 || blocked.some(type => !resources.has(type))) throw bad();
    let allowed = null;
    if (origins !== undefined) {
      if (!Array.isArray(origins) || !origins.length || origins.length > 32) throw bad();
      allowed = new Set(origins.map(value => {
        if (typeof value !== 'string' || value.length > 2048) throw bad();
        let url; try { url = new URL(value); } catch { throw bad(); }
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.origin !== value) throw bad();
        return value;
      }));
    }
    if (!blocked.length && !allowed) throw bad();
    const notify = options.onDocumentDenied;
    if (notify !== undefined && notify !== null && typeof notify !== 'function') throw bad();
    return { owner: options.owner, blocked: new Set(blocked), allowed, notify: notify ?? null };
  }
  async acquire(tab, options) {
    const policy = this.policy(options), session = options.sessionId ?? null;
    if (session !== null && (typeof session !== 'string' || !session)) throw bad();
    await this.manager.ensureAttached(tab);
    const state = this.state(tab, session), token = {};
    await this.serial(state, async () => {
      if (state.members.size >= 64) throw unavailable();
      await this.enable(state, token, policy);
    });
    return Object.freeze({ active: () => this.valid(state) && state.members.has(token), release: () => this.release(state, token) });
  }
  async release(state, token) {
    if (!this.valid(state)) return false;
    return this.serial(state, async () => {
      if (!state.members.delete(token)) return false;
      if (!state.members.size && state.enabled) { await this.command(state, 'Fetch.disable', {}); state.enabled = false; }
      return true;
    });
  }
  async mock(tab, enabled) {
    if (enabled) await this.manager.ensureAttached(tab);
    const state = enabled ? this.state(tab, null) : this.states.get(this.key(tab, null));
    if (!state || !this.valid(state)) return;
    await this.serial(state, async () => {
      if (enabled) {
        await this.enable(state, 'mock', { blocked: new Set(), allowed: null }); this.manager.mockEnabled.add(Number(tab));
      } else {
        state.members.delete('mock'); this.manager.mockEnabled.delete(Number(tab));
        if (!state.members.size && state.enabled) { await this.command(state, 'Fetch.disable', {}); state.enabled = false; }
      }
    });
  }
  async paused(tab, session, event) {
    const state = this.states.get(this.key(tab, session));
    // A known state in the same valid epoch may still release one pause that was
    // already in flight when the last member released. Unknown, detached or
    // cross-epoch pauses stay unavailable; this never creates a passive state.
    if (!state || !this.valid(state) || (!state.enabled && !state.installing && !state.installed)) throw unavailable();
    const id = event.requestId;
    if (typeof id !== 'string' || !id) throw bad();
    if (state.seen.has(id)) return;
    // Fail closed instead of evicting dedup state and allowing a second terminal.
    if (state.seen.size >= 16384) throw unavailable();
    state.seen.add(id);
    const m = this.manager, stats = m.mockStatsOf(Number(tab)); m.mockStats.set(Number(tab), stats);
    stats.paused = (stats.paused ?? 0) + 1;
    const url = String(event.request?.url ?? ''), method = event.request?.method ?? 'GET';
    let denied = false;
    for (const policy of state.members.values()) {
      if (event.resourceType === 'Document' && policy.allowed) {
        try { const parsed = new URL(url); if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || !policy.allowed.has(parsed.origin)) denied = true; }
        catch { denied = true; }
      }
      if (policy.blocked.has(event.resourceType)) denied = true;
    }
    let command = 'Fetch.continueRequest', params = { requestId: id };
    const rule = !denied && state.members.has('mock') && m.listMockRules(tab).find(r => (r.urlExact !== undefined ? r.urlExact === url : wildcard(r.pattern ?? '*', url)) && (!r.method || r.method === method));
    if (denied || (!rule && state.members.has('mock') && m.replayStrict.has(Number(tab)))) {
      command = 'Fetch.failRequest'; params.errorReason = 'BlockedByClient'; stats.blocked = (stats.blocked ?? 0) + 1;
    } else if (rule) {
      command = 'Fetch.fulfillRequest'; params = { requestId: id, responseCode: Number(rule.status ?? 200), responseHeaders: Object.entries(rule.headers ?? {}).map(([name, value]) => ({ name, value: String(value) })), body: rule.bodyBase64 !== undefined ? String(rule.bodyBase64) : body64(rule.body ?? '') }; stats.intercepted++;
    }
    // One command attempt, using the issuing session. Failure is never continued.
    await this.command(state, command, params);
    if (command === 'Fetch.fulfillRequest') stats.fulfilled++;
    if (command === 'Fetch.continueRequest') stats.continued++;
    // Trusted in-process observer: fires only AFTER the terminal command
    // acknowledged. It never changes the decision, retries or dedup, and any
    // observer error is swallowed. No URL, path, query or page data is passed.
    if (command === 'Fetch.failRequest') {
      for (const policy of state.members.values()) {
        if (!policy.notify) continue;
        try { policy.notify({ tab: Number(tab), session: session ?? null, resourceType: event.resourceType ?? null }); }
        catch { /* observer must never alter the terminal decision */ }
      }
    }
  }
}
