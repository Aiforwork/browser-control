import { E, ToolError } from './errors.js';
import { fetchArbiter } from './fetch-arbiter.mjs';

// NX05B crawl guard: owns guard records, the paused child handshake, the
// bounded ack-order audit and the closed journal. It never owns lease storage.
const TTL_DEFAULT = 120000;
const TTL_MAX = 600000;
const MAX_CHILDREN = 32;
const MAX_AUDIT = 64;
const AUDIT_BYTES = 24576;
const MAX_JOURNAL = 32;
const JOURNAL_TTL = 300000;
const AUTO_ATTACH = Object.freeze({
  autoAttach: true, waitForDebuggerOnStart: true, flatten: true,
  filter: [{ type: 'iframe', exclude: false }],
});
const guards = new WeakMap();
const utf8 = new TextEncoder();
// A routine child detach is a local stop, never a guard-wide failure.
const LOCAL_STOP = Symbol('local_stop');
const hex = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
const leased = () => new ToolError(E.TAB_LEASED, 'Tab lease does not permit this guard.');
const unavailable = (reason, details) => new ToolError(E.UNSUPPORTED, `Guard unavailable: ${reason}.`, { details: { reason, ...details } });
// Published availability, in the order a continuation must re-check it.
const AVAILABLE = (manager, record, id) => Boolean(record) && record.state === 'active'
  && record.attachEpoch === manager.attachEpoch(id);

export function crawlGuard(manager) {
  if (!guards.has(manager)) guards.set(manager, new CrawlGuard(manager));
  return guards.get(manager);
}

class CrawlGuard {
  constructor(manager) {
    this.manager = manager;
    this.records = new Map();
    this.journal = [];
    this.leaseSource = null;
    this.beginning = new Map();
    // Installed once for the manager lifetime. The gate is synchronous: it must
    // return a literal boolean, because `onTargetAttached` treats a truthy
    // return as "consumed" and a Promise is truthy for every tab.
    manager.guardAttach = (tabId, event, parentSessionId) => this.gate(tabId, event, parentSessionId);
    manager.guardDetach = (tabId, sessionId) => this.onDetached(tabId, sessionId);
  }

  // Read-only lease lookup. Guard state is never copied into lease storage.
  bindLeases(leases) {
    this.leaseSource = leases;
  }

  // Installed-record presence, not run availability: a failed child handshake
  // or an expired guard TTL must not unlock the tab for purge/release/close.
  isActive(tabId) {
    return this.records.has(Number(tabId));
  }

  // A continuation may only touch CDP while the guard is still the installed,
  // available record for this tab and epoch, and the transport is attached.
  stillAvailable(record, id) {
    return this.records.get(id) === record && AVAILABLE(this.manager, record, id)
      && this.manager.sessions?.get(id)?.attached === true;
  }

  // Synchronous per-tab gate. Only a tab with an installed guard record is
  // consumed; every other tab falls through to the ordinary attach path.
  gate(tabId, event, parentSessionId = null) {
    const id = Number(tabId);
    if (!Number.isFinite(id) || !this.records.has(id)) return false;
    try {
      this.onAttached(id, event, parentSessionId).catch(() => {});
    } catch {
      /* a malformed event must never break the debugger event listener */
    }
    return true;
  }

  // Observable child count = installed members only. The cap separately counts
  // in-flight reservations (`pending`), so a burst can never over-admit while
  // the public count stays honest about what is actually guarded.
  syncChildren(record) { record.childSessions = record.members.size; }

  // After publication the member slot is the authority, so a detach is local.
  localAfterPublish(record, sessionId) { return record.detached.has(sessionId) || !record.members.has(sessionId); }

  // Real child detach: frees exactly that session's slot (pending reservation or
  // installed member) and stops its fence immediately. It never sends CDP and
  // never touches other members or the guard record.
  onDetached(tabId, sessionId) {
    const record = this.records.get(Number(tabId));
    if (!record || typeof sessionId !== 'string' || !sessionId) return;
    const pending = record.pending.delete(sessionId);
    const member = record.members.delete(sessionId);
    if (!pending && !member) return;
    this.syncChildren(record);
    record.detached.add(sessionId);
  }

  auditAppend(record, phase, meta = {}) {
    if (!record) return;
    record.seq += 1;
    record.audit.push({
      seq: record.seq,
      phase,
      sessionId: meta.sessionId ?? null,
      frameId: meta.frameId ?? null,
      targetId: meta.targetId ?? null,
      parentId: meta.parentId ?? null,
      parentSessionId: meta.parentSessionId ?? null,
      attachEpoch: record.attachEpoch,
    });
    let bytes = 0;
    for (let i = record.audit.length - 1; i >= 0; i -= 1) {
      // The accepted bound is BYTES, not UTF-16 code units: opaque ids are not
      // assumed ASCII. Whole records are dropped, never id prefixes.
      bytes += utf8.encode(JSON.stringify(record.audit[i])).length;
      if (bytes > AUDIT_BYTES) {
        record.audit.splice(0, i + 1);
        record.truncated = true;
        break;
      }
    }
    if (record.audit.length > MAX_AUDIT) {
      record.audit.splice(0, record.audit.length - MAX_AUDIT);
      record.truncated = true;
    }
  }

  // Called only after a real terminal Fetch command acknowledged. The arbiter
  // owns that await, so this stays unwired until a hook is authorized.
  noteDeny(tabId, sessionId = null, meta = {}) {
    const record = this.records.get(Number(tabId));
    if (!record) return;
    record.denied += 1;
    this.auditAppend(record, 'document_deny', { ...meta, sessionId });
  }

  async begin({ tabId, clientId, leaseGen, origins, ttlMs }) {
    const id = Number(tabId);
    // Serialize same-tab begins BEFORE the acquire await: two concurrent calls
    // must not both pass the installed-record check and both install.
    if (this.records.has(id) || this.beginning.has(id)) throw leased();
    const gate = {};
    this.beginning.set(id, gate);
    try {
      const now = Date.now();
      const ttl = Math.min(TTL_MAX, Math.max(1000, Number(ttlMs) || TTL_DEFAULT));
      const record = {
        tabId: id, clientId, guardId: hex(), leaseGen, origins,
        attachEpoch: null, state: 'active',
        startedAt: now, expiresAt: now + ttl, ttl,
        members: new Map(), pending: new Set(), detached: new Set(), chain: Promise.resolve(), childSessions: 0,
        denied: 0, seq: 0, audit: [], truncated: false, reason: null,
      };
      // Root Fetch.enable ACK must precede the first navigation.
      const owner = { guardId: record.guardId, tabId: id };
      const lease = await fetchArbiter(this.manager).acquire(id, {
        owner,
        origins,
        onDocumentDenied: (meta) => this.noteDeny(meta.tab, meta.session, meta),
      });
      // `acquire` attaches the tab, which bumps attachEpoch. Record the epoch the
      // guard will actually be validated against, never the pre-attach value.
      record.attachEpoch = this.manager.attachEpoch(id);
      this.auditAppend(record, 'root_enable_ack', {});
      record.root = lease;
      // Install the record BEFORE arming paused auto-attach: a paused child that
      // arrives in the window between the ACK and publication would otherwise
      // look like an unguarded tab and be resumed by the ordinary path.
      this.records.set(id, record);
      try {
        await this.manager.rawSend(id, 'Target.setAutoAttach', AUTO_ATTACH, 5000);
      } catch (error) {
        // The root Fetch subscription ACKed and is installed. Deleting the record
        // here would unlock the lease and hand the live tab back to the ordinary
        // path while enforcement still exists. Publish unavailable instead and
        // keep the record, members and paused children until confirmed absence.
        record.state = 'unavailable';
        record.reason = 'autoattach_failed';
        // Private reason only: ADR §17 keeps the public audit to the five real
        // ack phases, so a failure here is never appended as an audit phase.
        throw unavailable('autoattach_failed', { message: String(error?.message ?? error).slice(0, 200) });
      }
      return { guardId: record.guardId, tabId: id, leaseGen, attachEpoch: record.attachEpoch, expiresAt: record.expiresAt };
    } finally {
      // Release the begin gate for every path, including pre-acquire failure.
      // On a failed begin nothing was published (`records` untouched), so the
      // tab is left exactly as it was and no root-enable claim is made.
      this.beginning.delete(id);
    }
  }

  status({ tabId, clientId, guardId }) {
    const id = Number(tabId);
    const record = this.records.get(id);
    if (!record) return { ok: false, status: 'unavailable', reason: 'missing' };
    // Binding is checked before liveness so a wrong owner/guardId is always
    // `changed`, never a misleading `detached`/`unavailable`.
    if (record.clientId !== clientId || record.guardId !== guardId) return { ok: false, status: 'changed' };
    // Trusted read-only lease check: the guard is only valid while the caller's
    // ephemeral lease record still exists with the same generation. A caller
    // cannot keep a stale guard alive by replaying its old leaseGen.
    const lease = this.leaseSource?.record?.(id) ?? null;
    if (!lease || lease.clientId !== record.clientId || lease.gen !== record.leaseGen || lease.mark !== 'ephemeral') {
      return { ok: false, status: 'changed' };
    }
    if (this.manager.sessions?.get(id)?.attached !== true) return { ok: false, status: 'unavailable', reason: 'detached' };
    if (record.attachEpoch !== this.manager.attachEpoch(id)) return { ok: false, status: 'changed' };
    const now = Date.now();
    if (now >= record.expiresAt) {
      // Availability only: record, members and children stay installed.
      return { ok: false, status: 'unavailable', reason: 'ttl_expired' };
    }
    record.expiresAt = Math.min(now + record.ttl, record.startedAt + TTL_MAX);
    if (record.state !== 'active') {
      return { ok: false, status: 'unavailable', reason: record.reason ?? 'child_guard_failed' };
    }
    return {
      ok: true, status: 'active', tabId: id, guardId: record.guardId, leaseGen: record.leaseGen,
      attachEpoch: record.attachEpoch, ttlRemainingMs: Math.max(0, record.expiresAt - now),
      childSessions: record.childSessions, denied: record.denied,
      audit: record.audit.map(entry => ({ ...entry })), truncated: record.truncated,
    };
  }

  // Absence-only route. Never looks up the tab and never sends CDP.
  end({ tabId, clientId, guardId, leaseGen, closeId }) {
    const id = Number(tabId);
    const live = this.records.get(id);
    // A live record with matching bindings means the tab was never observed
    // absent: `changed` is the only honest answer. `journal_missing` is reserved
    // for "neither a live record nor a matching journal entry".
    if (live) {
      const bound = live.clientId === clientId && live.guardId === guardId && live.leaseGen === leaseGen;
      return bound ? { ok: false, status: 'changed', reason: 'tab_present' } : { ok: false, status: 'changed' };
    }
    const entry = this.journal.find(item => item.tabId === id && item.clientId === clientId
      && item.guardId === guardId && item.leaseGen === leaseGen && item.closeId === closeId);
    if (!entry) return { ok: false, status: 'unavailable', reason: 'journal_missing' };
    entry.released = true;
    return { ok: true, status: 'closed', tabId: id, guardId };
  }

  // Close id already minted for this tab, if absence was observed earlier.
  closeIdFor(tabId) {
    const id = Number(tabId);
    return this.journal.find(entry => entry.tabId === id)?.closeId ?? null;
  }

  onConfirmedAbsence({ tabId, leaseGen, reason }) {
    const id = Number(tabId);
    const record = this.records.get(id);
    if (!record) return null;
    if (leaseGen && record.leaseGen !== leaseGen) return null;
    const existing = this.journal.find(entry => entry.tabId === id && entry.guardId === record.guardId);
    if (existing) return { closeId: existing.closeId };
    const entry = {
      tabId: id, clientId: record.clientId, guardId: record.guardId, leaseGen: record.leaseGen,
      closeId: hex(), closedAt: Date.now(), released: false,
      originCount: record.origins.length, childSessionCount: record.childSessions, reason,
    };
    this.records.delete(id);
    this.journal.push(entry);
    this.trimJournal();
    return { closeId: entry.closeId };
  }

  trimJournal() {
    const now = Date.now();
    this.journal = this.journal.filter(entry => !entry.released || now - entry.closedAt < JOURNAL_TTL);
    while (this.journal.length > MAX_JOURNAL) {
      const index = this.journal.findIndex(entry => entry.released);
      this.journal.splice(index === -1 ? 0 : index, 1);
    }
  }

  async onAttached(tabId, event, parentSessionId = null) {
    const id = Number(tabId);
    const record = this.records.get(id);
    if (!record || !event?.sessionId) return false;
    const sessionId = event.sessionId;
    // A detached or already-known session id must never be resurrected by a
    // late/duplicate event, and a duplicate must not take a second slot.
    if (record.detached.has(sessionId) || record.members.has(sessionId) || record.pending.has(sessionId)) return true;
    // An unavailable/expired guard still consumes children (they are never
    // handed to the ordinary resume path) but installs nothing and never
    // resumes: fail closed, exactly like a child that failed its own handshake.
    if (record.state !== 'active') return true;
    // Reserve the slot SYNCHRONOUSLY, before any await or chain enqueue. The cap
    // must count installed members plus in-flight reservations, or a burst of
    // paused attaches read the same pre-increment value and all pass.
    if (record.members.size + record.pending.size >= MAX_CHILDREN) {
      record.state = 'unavailable';
      record.reason = 'child_cap_exceeded';
      return true;
    }
    record.pending.add(sessionId);
    this.syncChildren(record);
    const info = event?.targetInfo ?? {};
    // Two distinct, real values only:
    //  - parentSessionId: the session that actually emitted this event (null for
    //    the root transport). This is the honest parent linkage Chrome exposes.
    //  - parentId: a parent *target* id, only if Chrome actually supplied one in
    //    targetInfo. Never derived from the session id.
    const parentId = typeof info.parentId === 'string' && info.parentId ? info.parentId : null;
    const meta = {
      sessionId,
      frameId: this.manager.listFrames(id).find(frame => frame.sessionId === sessionId)?.frameId ?? null,
      targetId: info.targetId ?? null,
      parentId,
      parentSessionId: parentSessionId || null,
      epoch: record.attachEpoch,
    };
    // A routine detach is a LOCAL stop for this one child: it never changes guard
    // availability and never sends another CDP command for the dead session.
    // Before publication the child owns a pending reservation; after it owns a
    // member slot. Neither is visible => it was detached or never ours.
    const stopped = () => record.detached.has(sessionId)
      || (!record.pending.has(sessionId) && !record.members.has(sessionId));
    // Serial per tab: setAutoAttach ACK -> Fetch ACK -> resume. Every await
    // continuation re-checks the same record, epoch, reservation and detached
    // state before it touches CDP again.
    record.chain = record.chain.catch(() => {}).then(async () => {
      if (stopped()) throw LOCAL_STOP;
      if (!this.stillAvailable(record, id)) throw unavailable('guard_unavailable');
      await this.manager.rawSend(id, 'Target.setAutoAttach', AUTO_ATTACH, 5000, sessionId);
      this.auditAppend(record, 'child_autoattach_ack', meta);
      if (stopped()) throw LOCAL_STOP;
      if (!this.stillAvailable(record, id)) throw unavailable('guard_unavailable');
      const member = await fetchArbiter(this.manager).acquire(id, {
        owner: { guardId: record.guardId, tabId: id },
        origins: record.origins,
        sessionId,
        onDocumentDenied: (deny) => this.noteDeny(deny.tab, deny.session, deny),
      });
      // Publish only if this is still the same reservation on the same record.
      if (stopped()) {
        await member.release().catch(() => {});
        throw LOCAL_STOP;
      }
      if (!this.stillAvailable(record, id) || !member.active()) {
        await member.release().catch(() => {});
        throw unavailable('guard_unavailable');
      }
      record.pending.delete(sessionId);
      record.members.set(sessionId, member);
      this.syncChildren(record);
      this.auditAppend(record, 'child_enable_ack', meta);
      // After publication a detach is local (onDetached already removed the
      // member). Any other way the member can vanish - arbiter invalidated the
      // state, another member replaced it - is a REAL failure: unpublish it so
      // the count never includes a member nobody owns.
      if (this.localAfterPublish(record, sessionId)) throw LOCAL_STOP;
      if (!member.active() || record.members.get(sessionId) !== member) {
        record.members.delete(sessionId);
        this.syncChildren(record);
        await member.release().catch(() => {});
        throw unavailable('guard_unavailable');
      }
      if (!this.stillAvailable(record, id)) throw unavailable('guard_unavailable');
      if (this.manager.enabledDomains(id).includes('Runtime')) {
        await this.manager.rawSend(id, 'Runtime.enable', {}, 5000, sessionId).catch(() => {});
      }
      if (this.localAfterPublish(record, sessionId)) throw LOCAL_STOP;
      if (!member.active() || record.members.get(sessionId) !== member) {
        record.members.delete(sessionId);
        this.syncChildren(record);
        await member.release().catch(() => {});
        throw unavailable('guard_unavailable');
      }
      if (!this.stillAvailable(record, id)) throw unavailable('guard_unavailable');
      await this.manager.rawSend(id, 'Runtime.runIfWaitingForDebugger', {}, 5000, sessionId);
      this.auditAppend(record, 'child_resume_ack', meta);
      // Final bookkeeping fence only (no further CDP): never keep reporting a
      // member whose subscription died during the last await. A detach that
      // landed here is already local; anything else is a real failure.
      if (this.localAfterPublish(record, sessionId)) throw LOCAL_STOP;
      if (!member.active() || record.members.get(sessionId) !== member) {
        record.members.delete(sessionId);
        this.syncChildren(record);
        await member.release().catch(() => {});
        throw unavailable('guard_unavailable');
      }
    }).catch((error) => {
      // Always give the reservation back exactly once. A routine detach is a
      // LOCAL stop for this child only, even when the detach made the arbiter
      // reject an in-flight command: it must never poison the whole guard. Any
      // other failure moves availability only, leaving the record, root Fetch
      // and every other member installed until confirmed absence.
      if (record.pending.delete(sessionId)) this.syncChildren(record);
      if (error === LOCAL_STOP || record.detached.has(sessionId)) return;
      if (this.records.get(id) === record) {
        record.state = 'unavailable';
        record.reason = record.reason ?? 'child_guard_failed';
      }
    });
    await record.chain;
    return true;
  }
}
