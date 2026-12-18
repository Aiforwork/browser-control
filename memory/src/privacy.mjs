import { closeSync, fsyncSync, fstatSync, linkSync, lstatSync, openSync, readSync, realpathSync, statSync, unlinkSync, writeSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';

import { fail } from './errors.mjs';
import { canonicalHttpUrl, canonicalJson, isWellFormedText, sha256Hex, utf8Bytes } from './text.mjs';

const FTS_PATTERN = /^fts_g_[0-9a-f]{64}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const MAX_ID = 256;
const MAX_REVISION_LABEL = 256;
const MAX_EXTRACTION_SCOPE = 1024;
const MAX_EXTRACTOR_VERSION = 256;
const MAX_ARCHIVE_TEXT_BYTES = 262144;
const SCHEMA_VERSION = 1;
const REASON_TEXT = '';
const REASONS = new Set(['user-request', 'retention', 'grant-revoked', 'reconcile']);
const TOMBSTONE_COLUMNS = 'tombstone_id, grant_id, kind, target_hash, reason_code, reason_text, created_at, prior_counts_json, schema_version, prev_hash, chain_hash, ledger_seq';
const TOMBSTONE_INSERT = `INSERT INTO tombstones (${TOMBSTONE_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
const TOMBSTONE_SELECT = `SELECT ${TOMBSTONE_COLUMNS} FROM tombstones WHERE grant_id = ? AND kind = ? AND target_hash = ? LIMIT 1`;
const TOMBSTONE_ORDERED = `SELECT ${TOMBSTONE_COLUMNS} FROM tombstones ORDER BY ledger_seq ASC`;
const GRANT_SELECT = 'SELECT grant_id, workspace_id, browser_instance_id, origin_scope, label, policy_json, created_at, expires_at, revoked_at FROM grants WHERE grant_id = ?';
const ARCHIVE_FORMAT = 'web-memory-export';
const ARCHIVE_VERSION = 1;
const MAX_ARCHIVE_BYTES = 67108864;
const MAX_ARCHIVE_LINE_BYTES = 2097152;
const MAX_ARCHIVE_LINES = 200000;
const HEADER_KEYS = ['exportedAt', 'format', 'grantId', 'namespace', 'type', 'version'];
const NAMESPACE_KEYS = ['browserInstanceId', 'originScope', 'workspaceId'];
const TRAILER_KEYS = ['revisions', 'sha256', 'tombstones', 'type'];
const TOMBSTONE_KEYS = ['createdAt', 'grantId', 'kind', 'priorCounts', 'reasonCode', 'reasonText', 'schemaVersion', 'targetHash', 'tombstoneId', 'type'];
const PRIOR_COUNT_KEYS = ['bytes', 'captures', 'chunks', 'ftsRows', 'links', 'revisions'];
const REVISION_KEYS = ['bytes', 'captureId', 'coverage', 'expiresAt', 'extractionScope', 'extractorVersion', 'grantId', 'observedAt', 'provenance', 'receivedAt', 'revisionId', 'revisionLabel', 'sourceUrl', 'text', 'textSha256', 'type'];
const PROVENANCE_KEYS = ['grantEpoch', 'note', 'originalCaptureId', 'sourceKind'];
const COVERAGE_VALUES = new Set(['partial', 'completeWithinScope']);
const SOURCE_KINDS = new Set(['caller-supplied-text', 'capture-fixture']);
const KIND_VALUES = new Set(['capture', 'grant', 'expiry']);
const EXPORT_OPTION_KEYS = ['now', 'out'];
const IMPORT_OPTION_KEYS = ['file', 'now'];
const REINDEX_OPTION_KEYS = ['indexer', 'now'];
const REINDEX_RESULT_KEYS = ['chunkerVersion', 'indexedChunks', 'indexedLinks', 'linkExtractorVersion', 'revisions'];
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const DAY_MS = 86400000;

function isPlainRecord(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function invalidLedger() {
  fail('E_LEDGER_INVALID', 'Ledger integrity check failed.', 'Quarantine the store and inspect it read-only.');
}

function safeCount(value, label) {
  const total = Number(value);
  if (!Number.isSafeInteger(total) || total < 0) {
    fail('E_DB_UNAVAILABLE', `${label} outcome is unknown.`, 'Verify the store and retry.');
  }
  return total;
}

function changed(result, label) {
  if (result === null || typeof result !== 'object') {
    fail('E_DB_UNAVAILABLE', `${label} outcome is unknown.`, 'Verify the store and retry.');
  }
  return safeCount(result.changes, label);
}

function boundedId(value, label) {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_ID) {
    fail('E_BAD_ARGS', `${label} is outside the allowed range.`, 'Pass a bounded identifier.');
  }
  if (!value.isWellFormed() || CONTROL_CHARS.test(value)) {
    fail('E_BAD_ARGS', `${label} contains unsupported characters.`, 'Pass clean text.');
  }
  return value;
}

function readOptions(raw, defaultReason) {
  const options = raw === undefined || raw === null ? {} : raw;
  if (!isPlainRecord(options)) fail('E_BAD_ARGS', 'Options must be a plain object.', 'Pass plain options.');
  if (Object.getOwnPropertySymbols(options).length > 0) {
    fail('E_BAD_ARGS', 'Options contain symbol keys.', 'Pass string-keyed options.');
  }
  for (const name of Object.getOwnPropertyNames(options)) {
    if (name !== 'reason' && name !== 'now') {
      fail('E_BAD_ARGS', 'Options contain an unsupported property.', 'Use reason and now only.');
    }
    const descriptor = Object.getOwnPropertyDescriptor(options, name);
    if (!descriptor || !('value' in descriptor)) {
      fail('E_BAD_ARGS', 'Options must contain plain data properties.', 'Pass data, not accessors.');
    }
  }
  const reasonDescriptor = Object.getOwnPropertyDescriptor(options, 'reason');
  const reason = reasonDescriptor ? reasonDescriptor.value : defaultReason;
  if (!REASONS.has(reason)) {
    fail('E_BAD_ARGS', 'reason is not supported.', 'Use an allowed reason code.');
  }
  const nowDescriptor = Object.getOwnPropertyDescriptor(options, 'now');
  return { reason, now: nowDescriptor ? nowDescriptor.value : undefined };
}

function readTimestamp(value) {
  if (!Number.isSafeInteger(value) || value < 0) {
    fail('E_BAD_ARGS', 'now must be a non-negative safe integer.', 'Pass a safe integer timestamp.');
  }
  return value;
}

function resolveNow(value, internal) {
  if (value !== undefined) return readTimestamp(value);
  const clock = internal.now;
  if (typeof clock !== 'function') {
    fail('E_BAD_ARGS', 'Store clock is not callable.', 'Reopen the store.');
  }
  return readTimestamp(clock());
}

function ftsTableName(internal) {
  const name = internal.ftsTable;
  if (typeof name !== 'string' || !FTS_PATTERN.test(name)) {
    fail('E_DB_INCOMPATIBLE', 'Search index name is invalid.', 'Rebuild the store from raw revisions.');
  }
  return name;
}

function assertFtsTable(db, name) {
  const row = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
  if (!row) fail('E_DB_INCOMPATIBLE', 'Search index is missing for a grant.', 'Rebuild the store from raw revisions.');
  return name;
}

function ftsTableForGrant(db, grantId) {
  const row = db.prepare('SELECT fts_table FROM grant_indexes WHERE grant_id = ?').get(grantId);
  if (!row || typeof row.fts_table !== 'string' || !FTS_PATTERN.test(row.fts_table)) {
    fail('E_DB_INCOMPATIBLE', 'Search index metadata is missing for a grant.', 'Rebuild the store from raw revisions.');
  }
  return assertFtsTable(db, row.fts_table);
}

function assertInternal(internal) {
  if (internal === null || typeof internal !== 'object') {
    fail('E_BAD_ARGS', 'A bound grant is required.', 'Pass a grant returned by store.bind().');
  }
  if (
    internal.db === null ||
    typeof internal.db !== 'object' ||
    typeof internal.db.prepare !== 'function' ||
    typeof internal.db.exec !== 'function' ||
    typeof internal.tx !== 'function'
  ) {
    fail('E_BAD_ARGS', 'A bound grant is required.', 'Pass a grant returned by store.bind().');
  }
  if (typeof internal.grantId !== 'string' || internal.grantId.length === 0) {
    fail('E_BAD_ARGS', 'A bound grant is required.', 'Pass a grant returned by store.bind().');
  }
  if (internal.readOnly !== true && internal.readOnly !== false) {
    fail('E_BAD_ARGS', 'A bound grant is required.', 'Pass a grant returned by store.bind().');
  }
  return internal;
}

function boundInternal(bound) {
  if (bound === null || (typeof bound !== 'object' && typeof bound !== 'function')) {
    fail('E_BAD_ARGS', 'A bound grant is required.', 'Pass a grant returned by store.bind().');
  }
  const descriptor = Object.getOwnPropertyDescriptor(bound, 'internal');
  if (!descriptor || typeof descriptor.value !== 'function') {
    fail('E_BAD_ARGS', 'A bound grant is required.', 'Pass a grant returned by store.bind().');
  }
  return assertInternal(descriptor.value.call(bound));
}

function maybeStoreHandles(store) {
  if (store === null || (typeof store !== 'object' && typeof store !== 'function')) return null;
  const bind = Object.getOwnPropertyDescriptor(store, 'bind');
  const verify = Object.getOwnPropertyDescriptor(store, 'verify');
  if (!bind || typeof bind.value !== 'function' || !verify || typeof verify.value !== 'function') return null;
  return { bind: bind.value, verify: verify.value };
}

function storeHandles(store) {
  const handles = maybeStoreHandles(store);
  if (handles === null) fail('E_BAD_ARGS', 'A store is required.', 'Pass a store returned by openStore().');
  return handles;
}

function assertCoreHealthy(report) {
  if (report === null || typeof report !== 'object' || report.ok !== true) {
    fail('E_DB_CORRUPT', 'Store file is not readable.', 'Quarantine the store and inspect it read-only.');
  }
  return report;
}

function storeInternal(store) {
  const handles = storeHandles(store);
  const report = assertCoreHealthy(handles.verify.call(store));
  const grants = Array.isArray(report.grants) ? report.grants : [];
  for (const entry of grants) {
    const grantId = entry !== null && typeof entry === 'object' ? entry.grantId : null;
    if (typeof grantId !== 'string' || grantId.length === 0) continue;
    try {
      return boundInternal(handles.bind.call(store, grantId));
    } catch (error) {
      if (error && (error.code === 'E_GRANT_DENIED' || error.code === 'E_GRANT_EXPIRED' || error.code === 'E_GRANT_REVOKED')) continue;
      throw error;
    }
  }
  fail('E_GRANT_DENIED', 'No configured grant can access this store.', 'Configure a grant for this store.');
}

function resolveStoreInternal(store) {
  if (store === null || (typeof store !== 'object' && typeof store !== 'function')) {
    fail('E_BAD_ARGS', 'A store is required.', 'Pass a store returned by openStore().');
  }
  if (Object.getOwnPropertyDescriptor(store, 'internal')) {
    fail('E_BAD_ARGS', 'A store is required.', 'Pass a store returned by openStore().');
  }
  return storeInternal(store);
}

function resolveForGrant(target, grantId) {
  const id = boundedId(grantId, 'grantId');
  if (target !== null && (typeof target === 'object' || typeof target === 'function')) {
    const descriptor = Object.getOwnPropertyDescriptor(target, 'internal');
    if (descriptor && typeof descriptor.value === 'function') {
      const internal = boundInternal(target);
      if (internal.grantId !== id) {
        fail('E_GRANT_DENIED', 'Grant is not bound to this handle.', 'Use the bound grant handle for this grant.');
      }
      return internal;
    }
  }
  const handles = storeHandles(target);
  return boundInternal(handles.bind.call(target, id));
}

function assertWritable(internal) {
  if (internal.readOnly) fail('E_READONLY', 'Store is open read-only.', 'Open with mode readwrite.');
}

function tombstoneIdFor(grantId, kind, targetHash) {
  return `t_${sha256Hex(canonicalJson([grantId, kind, targetHash]))}`;
}

function chainPayload(row) {
  return {
    schemaVersion: row.schema_version,
    tombstoneId: row.tombstone_id,
    grantId: row.grant_id,
    kind: row.kind,
    targetHash: row.target_hash,
    reasonCode: row.reason_code,
    reasonText: row.reason_text,
    createdAt: row.created_at,
    priorCountsJson: row.prior_counts_json,
    ledgerSeq: row.ledger_seq,
    prevHash: row.prev_hash,
  };
}

function chainHashFor(row) {
  return sha256Hex(canonicalJson(chainPayload(row)));
}

function readHead(db) {
  const row = db.prepare('SELECT last_seq, last_hash FROM ledger_state WHERE id = 1').get();
  if (!row) invalidLedger();
  if (!Number.isSafeInteger(row.last_seq) || row.last_seq < 0) invalidLedger();
  if (typeof row.last_hash !== 'string') invalidLedger();
  if (row.last_seq === 0) {
    if (row.last_hash !== '') invalidLedger();
  } else if (!HEX64.test(row.last_hash)) {
    invalidLedger();
  }
  return { last_seq: row.last_seq, last_hash: row.last_hash };
}

function findTombstone(db, grantId, kind, targetHash) {
  return db.prepare(TOMBSTONE_SELECT).get(grantId, kind, targetHash) ?? null;
}

function appendTombstone(db, input) {
  const existing = findTombstone(db, input.grantId, input.kind, input.targetHash);
  if (existing) return { appended: false, row: existing };
  const head = readHead(db);
  const ledgerSeq = head.last_seq + 1;
  if (!Number.isSafeInteger(ledgerSeq) || ledgerSeq < 1) invalidLedger();
  const row = {
    tombstone_id: tombstoneIdFor(input.grantId, input.kind, input.targetHash),
    grant_id: input.grantId,
    kind: input.kind,
    target_hash: input.targetHash,
    reason_code: input.reason,
    reason_text: REASON_TEXT,
    created_at: input.at,
    prior_counts_json: canonicalJson(input.priorCounts),
    schema_version: SCHEMA_VERSION,
    prev_hash: head.last_hash,
    chain_hash: '',
    ledger_seq: ledgerSeq,
  };
  row.chain_hash = chainHashFor(row);
  const inserted = db.prepare(TOMBSTONE_INSERT).run(
    row.tombstone_id,
    row.grant_id,
    row.kind,
    row.target_hash,
    row.reason_code,
    row.reason_text,
    row.created_at,
    row.prior_counts_json,
    row.schema_version,
    row.prev_hash,
    row.chain_hash,
    row.ledger_seq,
  );
  if (changed(inserted, 'Tombstone append') !== 1) invalidLedger();
  const updated = db.prepare('UPDATE ledger_state SET last_seq = ?, last_hash = ? WHERE id = 1').run(ledgerSeq, row.chain_hash);
  if (changed(updated, 'Ledger update') !== 1) invalidLedger();
  return { appended: true, row };
}

function withReadSnapshot(db, fn) {
  if (db.isTransaction === true) return fn();
  db.exec('BEGIN DEFERRED');
  let result;
  try {
    result = fn();
    if (result !== null && typeof result === 'object' && typeof result.then === 'function') invalidLedger();
    db.exec('COMMIT');
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {}
    throw error;
  }
  return result;
}

function assertNoSymbols(value, label) {
  if (Object.getOwnPropertySymbols(value).length > 0) {
    fail('E_BAD_ARGS', `${label} contains symbol keys.`, 'Pass string-keyed data.');
  }
}

function readOptionsRecord(raw, allowed, label) {
  const options = raw === undefined || raw === null ? {} : raw;
  if (!isPlainRecord(options)) fail('E_BAD_ARGS', `${label} options must be a plain object.`, 'Pass plain options.');
  assertNoSymbols(options, `${label} options`);
  for (const name of Object.getOwnPropertyNames(options)) {
    if (!allowed.includes(name)) {
      fail('E_BAD_ARGS', `${label} options contain an unsupported property.`, `Use ${allowed.join(', ')} only.`);
    }
    const descriptor = Object.getOwnPropertyDescriptor(options, name);
    if (!descriptor || !('value' in descriptor)) {
      fail('E_BAD_ARGS', `${label} options must contain plain data properties.`, 'Pass data, not accessors.');
    }
  }
  const picked = {};
  for (const name of allowed) {
    const descriptor = Object.getOwnPropertyDescriptor(options, name);
    if (descriptor) picked[name] = descriptor.value;
  }
  return picked;
}

function archiveOptionNow(bound, passed) {
  if (passed !== undefined) return readTimestamp(passed);
  const internal = boundInternal(bound);
  if (typeof internal.now !== 'function') fail('E_BAD_ARGS', 'Store clock is not callable.', 'Reopen the store.');
  return readTimestamp(internal.now());
}

function assertArchiveKeys(record, keys, label) {
  if (!isPlainRecord(record)) fail('E_ARCHIVE_INVALID', `${label} must be an object.`, 'Re-export the archive.');
  assertNoSymbols(record, label);
  const names = Object.getOwnPropertyNames(record).sort();
  if (names.length !== keys.length || names.some((name, index) => name !== keys[index])) {
    fail('E_ARCHIVE_INVALID', `${label} has unsupported fields.`, 'Re-export the archive.');
  }
  for (const name of names) {
    const descriptor = Object.getOwnPropertyDescriptor(record, name);
    if (!descriptor || !('value' in descriptor)) {
      fail('E_ARCHIVE_INVALID', `${label} must contain data only.`, 'Re-export the archive.');
    }
  }
}

function archiveText(value, label, maximum) {
  if (typeof value !== 'string' || !isWellFormedText(value)) {
    fail('E_ARCHIVE_INVALID', `${label} must be well-formed text.`, 'Re-export the archive.');
  }
  if (value.length > maximum || CONTROL_CHARS.test(value)) {
    fail('E_ARCHIVE_INVALID', `${label} is outside the allowed range.`, 'Re-export the archive.');
  }
  return value;
}

function archiveRequiredText(value, label, maximum) {
  if (typeof value !== 'string' || value.length === 0) {
    fail('E_ARCHIVE_INVALID', `${label} must be non-empty text.`, 'Re-export the archive.');
  }
  return archiveText(value, label, maximum);
}

function archiveSafeInteger(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) {
    fail('E_ARCHIVE_INVALID', `${label} must be a non-negative safe integer.`, 'Re-export the archive.');
  }
  return value;
}

function archiveHash64(value, label) {
  if (typeof value !== 'string' || !HEX64.test(value)) {
    fail('E_ARCHIVE_INVALID', `${label} must be a lowercase sha256 hash.`, 'Re-export the archive.');
  }
  return value;
}

function archiveCounts(record, label) {
  assertArchiveKeys(record, PRIOR_COUNT_KEYS, label);
  const counts = {};
  for (const name of PRIOR_COUNT_KEYS) counts[name] = archiveSafeInteger(record[name], `${label}.${name}`);
  return counts;
}

function archiveProvenance(value, label) {
  if (value === null) return null;
  if (!isPlainRecord(value)) fail('E_ARCHIVE_INVALID', `${label} must be an object.`, 'Re-export the archive.');
  assertNoSymbols(value, label);
  for (const name of Object.getOwnPropertyNames(value)) {
    if (!PROVENANCE_KEYS.includes(name)) fail('E_ARCHIVE_INVALID', `${label} has unsupported fields.`, 'Re-export the archive.');
    const descriptor = Object.getOwnPropertyDescriptor(value, name);
    if (!descriptor || !('value' in descriptor)) {
      fail('E_ARCHIVE_INVALID', `${label} must contain data only.`, 'Re-export the archive.');
    }
  }
  const sourceKind = value.sourceKind;
  if (typeof sourceKind !== 'string' || !SOURCE_KINDS.has(sourceKind)) {
    fail('E_ARCHIVE_INVALID', `${label}.sourceKind is not supported.`, 'Re-export the archive.');
  }
  const normalized = { sourceKind };
  for (const name of ['originalCaptureId', 'note']) {
    const entry = Object.getOwnPropertyDescriptor(value, name);
    if (entry) normalized[name] = archiveText(entry.value, `${label}.${name}`, 1024);
  }
  const epoch = Object.getOwnPropertyDescriptor(value, 'grantEpoch');
  if (epoch) normalized.grantEpoch = archiveSafeInteger(epoch.value, `${label}.grantEpoch`);
  return normalized;
}

function assertUniqueTrailerLine(text, lines) {
  const trailerMarkers = text.split('"type":"trailer"').length - 1;
  if (trailerMarkers !== 1) {
    fail('E_ARCHIVE_INVALID', 'Archive must contain exactly one trailer.', 'Re-export the archive.');
  }
  let last;
  try {
    last = JSON.parse(lines[lines.length - 1]);
  } catch {
    fail('E_ARCHIVE_INVALID', 'Archive trailer is not valid JSON.', 'Re-export the archive.');
  }
  if (last === null || typeof last !== 'object' || last.type !== 'trailer') {
    fail('E_ARCHIVE_INVALID', 'Archive trailer must be the final line.', 'Re-export the archive.');
  }
}

function parseArchiveBytes(bytes, grantIdForNamespace) {
  if (!(bytes instanceof Uint8Array)) fail('E_ARCHIVE_INVALID', 'Archive must be bytes.', 'Pass an export file.');
  if (bytes.length === 0) fail('E_ARCHIVE_INVALID', 'Archive is empty.', 'Re-export the archive.');
  if (bytes.length > MAX_ARCHIVE_BYTES) fail('E_ARCHIVE_TOO_LARGE', 'Archive exceeds the size limit.', 'Export fewer records.');
  let text;
  try {
    text = UTF8.decode(bytes);
  } catch {
    fail('E_ARCHIVE_INVALID', 'Archive is not valid UTF-8.', 'Re-export the archive.');
  }
  if (text.startsWith('\ufeff')) fail('E_ARCHIVE_INVALID', 'Archive must not contain a BOM.', 'Re-export the archive.');
  if (text.includes('\r')) fail('E_ARCHIVE_INVALID', 'Archive must use LF line endings.', 'Re-export the archive.');
  if (!text.endsWith('\n')) fail('E_ARCHIVE_INVALID', 'Archive must end with a line feed.', 'Re-export the archive.');
  const bodyText = text.slice(0, -1);
  const lines = bodyText.split('\n');
  if (lines.length < 2) fail('E_ARCHIVE_INVALID', 'Archive is incomplete.', 'Re-export the archive.');
  if (lines.length > MAX_ARCHIVE_LINES) fail('E_ARCHIVE_TOO_LARGE', 'Archive exceeds the line limit.', 'Export fewer records.');
  for (const line of lines) {
    if (Buffer.byteLength(line, 'utf8') > MAX_ARCHIVE_LINE_BYTES) {
      fail('E_ARCHIVE_TOO_LARGE', 'Archive line exceeds the size limit.', 'Export smaller records.');
    }
    if (line.length === 0) fail('E_ARCHIVE_INVALID', 'Archive contains an empty line.', 'Re-export the archive.');
  }
  assertUniqueTrailerLine(text, lines);
  for (const line of lines) {
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      fail('E_ARCHIVE_INVALID', 'Archive line is not valid JSON.', 'Re-export the archive.');
    }
    if (canonicalJson(parsed) !== line) {
      fail('E_ARCHIVE_INVALID', 'Archive line is not canonical JSON.', 'Re-export the archive.');
    }
  }
  const objects = lines.map((line) => JSON.parse(line));
  const header = objects[0];
  const trailer = objects[objects.length - 1];
  assertArchiveKeys(header, HEADER_KEYS, 'Header');
  assertArchiveKeys(trailer, TRAILER_KEYS, 'Trailer');
  if (header.type !== 'header' || trailer.type !== 'trailer') {
    fail('E_ARCHIVE_INVALID', 'Archive must start with a header and end with a trailer.', 'Re-export the archive.');
  }
  if (header.format !== ARCHIVE_FORMAT || header.version !== ARCHIVE_VERSION) {
    fail('E_ARCHIVE_INVALID', 'Archive format is not supported.', 'Re-export with this version.');
  }
  assertArchiveKeys(header.namespace, NAMESPACE_KEYS, 'Header namespace');
  for (const name of NAMESPACE_KEYS) archiveText(header.namespace[name], `Header namespace.${name}`, 4096);
  archiveText(header.grantId, 'Header grantId', MAX_ID);
  archiveSafeInteger(header.exportedAt, 'Header exportedAt');
  const middle = objects.slice(1, -1);
  const firstRevision = middle.findIndex((entry) => entry !== null && typeof entry === 'object' && entry.type === 'revision');
  const tombstones = firstRevision === -1 ? middle : middle.slice(0, firstRevision);
  const revisions = firstRevision === -1 ? [] : middle.slice(firstRevision);
  for (const entry of tombstones) {
    if (!isPlainRecord(entry) || entry.type !== 'tombstone') fail('E_ARCHIVE_INVALID', 'Archive tombstone section is unsupported.', 'Re-export the archive.');
  }
  for (const entry of revisions) {
    if (!isPlainRecord(entry) || entry.type !== 'revision') fail('E_ARCHIVE_INVALID', 'Archive revision section is unsupported.', 'Re-export the archive.');
  }
  if (trailer.tombstones !== tombstones.length || trailer.revisions !== revisions.length) {
    fail('E_ARCHIVE_INVALID', 'Archive trailer counts do not match the body.', 'Re-export the archive.');
  }
  archiveHash64(trailer.sha256, 'Trailer sha256');
  const trailerStart = bytes.length - Buffer.byteLength(lines[lines.length - 1], 'utf8') - 1;
  const bodyBytes = bytes.subarray(0, trailerStart);
  const bodyHash = sha256Hex(bodyBytes);
  if (trailer.sha256 !== bodyHash) {
    fail('E_ARCHIVE_INVALID', 'Archive body hash does not match the trailer.', 'Re-export the archive.');
  }
  return {
    header,
    trailer,
    tombstones,
    revisions,
    bodyBytes,
    bodyHash,
    fullHash: sha256Hex(bytes),
    bytes,
    text,
  };
}

function validateHeaderBinding(header, internal) {
  const grant = internal.grant;
  const namespace = header.namespace;
  const expected = {
    workspaceId: grant.workspaceId,
    browserInstanceId: grant.browserInstanceId,
    originScope: grant.originScope,
  };
  if (header.grantId !== internal.grantId) {
    fail('E_GRANT_DENIED', 'Archive grant does not match the bound grant.', 'Use an archive from this grant.');
  }
  for (const name of NAMESPACE_KEYS) {
    if (namespace[name] !== expected[name]) {
      fail('E_GRANT_DENIED', 'Archive namespace does not match the bound grant.', 'Use an archive from this grant namespace.');
    }
  }
}

function portableTombstoneOf(row) {
  return Object.freeze({
    type: 'tombstone',
    grantId: row.grant_id,
    kind: row.kind,
    targetHash: row.target_hash,
    reasonCode: row.reason_code,
    reasonText: row.reason_text,
    createdAt: row.created_at,
    priorCounts: JSON.parse(row.prior_counts_json),
    schemaVersion: row.schema_version,
    tombstoneId: row.tombstone_id,
  });
}

function portableRevisionOf(revision) {
  return Object.freeze({
    type: 'revision',
    grantId: revision.grantId,
    captureId: revision.captureId,
    revisionId: revision.revisionId,
    revisionLabel: revision.revisionLabel,
    text: revision.text,
    textSha256: revision.textSha256,
    bytes: revision.bytes,
    sourceUrl: revision.sourceUrl,
    observedAt: revision.observedAt,
    receivedAt: revision.receivedAt,
    expiresAt: revision.expiresAt,
    coverage: revision.coverage,
    extractionScope: revision.extractionScope,
    extractorVersion: revision.extractorVersion,
    provenance: revision.provenance,
  });
}

function validatePortableTombstone(entry, internal) {
  assertArchiveKeys(entry, TOMBSTONE_KEYS, 'Tombstone');
  if (entry.grantId !== internal.grantId) fail('E_ARCHIVE_INVALID', 'Tombstone grant does not match the bound grant.', 'Re-export the archive.');
  if (!KIND_VALUES.has(entry.kind)) fail('E_ARCHIVE_INVALID', 'Tombstone kind is not supported.', 'Re-export the archive.');
  archiveHash64(entry.targetHash, 'Tombstone targetHash');
  if (!REASONS.has(entry.reasonCode)) fail('E_ARCHIVE_INVALID', 'Tombstone reason is not supported.', 'Re-export the archive.');
  if (entry.reasonText !== '') fail('E_ARCHIVE_INVALID', 'Tombstone reason text must be empty.', 'Re-export the archive.');
  if (entry.schemaVersion !== SCHEMA_VERSION) fail('E_ARCHIVE_INVALID', 'Tombstone schema version is not supported.', 'Re-export the archive.');
  archiveSafeInteger(entry.createdAt, 'Tombstone createdAt');
  const counts = archiveCounts(entry.priorCounts, 'Tombstone priorCounts');
  const expectedId = tombstoneIdFor(entry.grantId, entry.kind, entry.targetHash);
  if (entry.tombstoneId !== expectedId) fail('E_ARCHIVE_INVALID', 'Tombstone identity is invalid.', 'Re-export the archive.');
  return { ...entry, priorCounts: counts };
}

function validatePortableRevision(entry, internal, at) {
  assertArchiveKeys(entry, REVISION_KEYS, 'Revision');
  if (entry.grantId !== internal.grantId) fail('E_ARCHIVE_INVALID', 'Revision grant does not match the bound grant.', 'Re-export the archive.');
  const captureId = archiveRequiredText(entry.captureId, 'Revision captureId', MAX_ID);
  const revisionLabel = archiveRequiredText(entry.revisionLabel, 'Revision revisionLabel', MAX_REVISION_LABEL);
  const text = entry.text;
  if (typeof text !== 'string' || !isWellFormedText(text)) {
    fail('E_ARCHIVE_INVALID', 'Revision text must be well-formed text.', 'Re-export the archive.');
  }
  const bytes = utf8Bytes(text);
  if (bytes < 1 || bytes > MAX_ARCHIVE_TEXT_BYTES) fail('E_ARCHIVE_INVALID', 'Revision text is outside the allowed size.', 'Export smaller records.');
  if (entry.bytes !== bytes) fail('E_ARCHIVE_INVALID', 'Revision byte length does not match the text.', 'Re-export the archive.');
  const textSha256 = sha256Hex(text);
  if (entry.textSha256 !== textSha256) fail('E_ARCHIVE_INVALID', 'Revision text hash does not match the text.', 'Re-export the archive.');
  const expectedRevisionId = `r_${sha256Hex(canonicalJson([internal.grantId, captureId, textSha256]))}`;
  if (entry.revisionId !== expectedRevisionId) fail('E_ARCHIVE_INVALID', 'Revision identity is invalid.', 'Re-export the archive.');
  let sourceUrl;
  try {
    sourceUrl = canonicalHttpUrl(entry.sourceUrl);
  } catch {
    fail('E_ARCHIVE_INVALID', 'Revision source URL is not supported.', 'Re-export the archive.');
  }
  if (new URL(sourceUrl).origin !== internal.grant.originScope) {
    fail('E_GRANT_DENIED', 'Revision source URL is outside the grant origin.', 'Use an archive from this grant origin.');
  }
  const observedAt = archiveSafeInteger(entry.observedAt, 'Revision observedAt');
  const receivedAt = archiveSafeInteger(entry.receivedAt, 'Revision receivedAt');
  const expiresAt = archiveSafeInteger(entry.expiresAt, 'Revision expiresAt');
  if (receivedAt > at) {
    fail('E_ARCHIVE_INVALID', 'Revision receivedAt is in the future.', 'Import the archive at or after its capture time.');
  }
  if (!COVERAGE_VALUES.has(entry.coverage)) fail('E_ARCHIVE_INVALID', 'Revision coverage is not supported.', 'Re-export the archive.');
  const extractionScope = archiveRequiredText(entry.extractionScope, 'Revision extractionScope', MAX_EXTRACTION_SCOPE);
  const extractorVersion = archiveRequiredText(entry.extractorVersion, 'Revision extractorVersion', MAX_EXTRACTOR_VERSION);
  const provenance = archiveProvenance(entry.provenance, 'Revision provenance');
  return {
    grantId: internal.grantId,
    captureId,
    revisionId: expectedRevisionId,
    revisionLabel,
    text,
    textSha256,
    bytes,
    sourceUrl,
    observedAt,
    receivedAt,
    expiresAt,
    coverage: entry.coverage,
    extractionScope,
    extractorVersion,
    provenance: provenance ?? { sourceKind: 'caller-supplied-text' },
  };
}

function linkTarget(path, label) {
  try {
    return realpathSync.native(path);
  } catch {
    fail('E_PATH_DENIED', `${label} is not an existing directory.`, 'Create the parent directory first.');
  }
}

function assertNoReparse(rawPath, label) {
  const absolute = resolve(rawPath);
  if (process.platform === 'win32' && /^[\\/]{2}/.test(absolute)) {
    fail('E_PATH_DENIED', `${label} must not be a network or device path.`, 'Use a local private directory.');
  }
  let current = absolute;
  for (;;) {
    let entry = null;
    try {
      entry = lstatSync(current);
    } catch {}
    if (entry && entry.isSymbolicLink()) {
      fail('E_PATH_DENIED', `${label} must not contain links.`, 'Use a direct local directory.');
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return absolute;
}

function assertArchiveLine(line) {
  if (Buffer.byteLength(line, 'utf8') > MAX_ARCHIVE_LINE_BYTES) {
    fail('E_ARCHIVE_TOO_LARGE', 'Archive line exceeds the size limit.', 'Export smaller records.');
  }
  return line;
}

function assertOutputPath(out) {
  if (typeof out !== 'string' || out.length === 0 || out.length > 4096) {
    fail('E_BAD_ARGS', 'out must be bounded non-empty text.', 'Pass an absolute export path.');
  }
  if (!isWellFormedText(out) || CONTROL_CHARS.test(out)) {
    fail('E_BAD_ARGS', 'out contains unsupported characters.', 'Pass a clean absolute path.');
  }
  const parentRaw = dirname(out);
  assertNoReparse(out, 'Export path');
  const parent = linkTarget(parentRaw, 'Export parent');
  let parentStat;
  try {
    parentStat = statSync(parent);
  } catch {
    fail('E_PATH_DENIED', 'Export parent cannot be inspected.', 'Create the parent directory first.');
  }
  if (!parentStat.isDirectory()) fail('E_PATH_DENIED', 'Export parent is not a directory.', 'Choose a directory.');
  if (process.platform === 'win32') {
    if (parent.startsWith('\\\\')) fail('E_PATH_DENIED', 'Export path must not be a network or device path.', 'Use a local private directory.');
    const localAppData = process.env.LOCALAPPDATA;
    if (typeof localAppData !== 'string' || localAppData.length === 0) {
      fail('E_PATH_DENIED', 'Export requires LOCALAPPDATA on this platform.', 'Configure LOCALAPPDATA.');
    }
    const rootPath = linkTarget(localAppData, 'LOCALAPPDATA root');
    if (!(parent === rootPath || parent.startsWith(rootPath + sep))) {
      fail('E_PATH_DENIED', 'Export path must resolve under LOCALAPPDATA.', 'Use a private application data directory.');
    }
    const cwdPath = linkTarget(process.cwd(), 'Current directory');
    if (parent === cwdPath || parent.startsWith(cwdPath + sep)) {
      fail('E_PATH_DENIED', 'Export path must not be inside the current directory.', 'Use a private application data directory.');
    }
  } else {
    const mode = parentStat.mode & 0o777;
    const uid = typeof process.getuid === 'function' ? process.getuid() : null;
    if (mode !== 0o700 || (uid !== null && parentStat.uid !== uid)) {
      fail('E_ACL_UNVERIFIED', 'Export parent must be an owned 0700 directory.', 'Use a private directory owned by this user.');
    }
  }
  const name = out.slice(parentRaw.length).replace(/^[\\/]+/, '');
  if (name.length === 0 || CONTROL_CHARS.test(name)) {
    fail('E_BAD_ARGS', 'out must name a file.', 'Pass an absolute export path.');
  }
  const target = resolve(parent, name);
  if (!target.startsWith(parent + sep)) fail('E_PATH_DENIED', 'Export path escapes its parent.', 'Pass a direct child path.');
  let existing = null;
  try {
    existing = lstatSync(target);
  } catch {}
  if (existing) {
    if (existing.isSymbolicLink()) fail('E_PATH_DENIED', 'Export target must not be a link.', 'Choose a new file name.');
    if (!existing.isFile()) fail('E_PATH_DENIED', 'Export target must be a regular file path.', 'Choose a new file name.');
    fail('E_EXISTS', 'Export target already exists.', 'Choose a new file name.');
  }
  return { parent, target };
}

function publishArchive(out, bytes) {
  const { parent, target } = assertOutputPath(out);
  const name = `.wm05-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.tmp`;
  const tempPath = resolve(parent, name);
  let handle = null;
  try {
    handle = openSync(tempPath, 'wx', 0o600);
    writeSync(handle, bytes, 0, bytes.length, 0);
    fsyncSync(handle);
    const stat = fstatSync(handle);
    if (!Number.isSafeInteger(stat.size) || stat.size !== bytes.length) {
      fail('E_IO', 'Export temporary file was not written completely.', 'Retry the export.');
    }
    closeSync(handle);
    handle = null;
    try {
      linkSync(tempPath, target);
    } catch (error) {
      if (error && error.code === 'EEXIST') fail('E_EXISTS', 'Export target already exists.', 'Choose a new file name.');
      fail('E_UNSUPPORTED', 'Export filesystem does not support safe publish.', 'Use the private application data volume.');
    }
  } catch (error) {
    if (handle !== null) {
      try {
        closeSync(handle);
      } catch {}
    }
    try {
      unlinkSync(tempPath);
    } catch {}
    if (error && typeof error.code === 'string' && error.code.startsWith('E_')) throw error;
    fail('E_IO', 'Export file could not be written.', 'Check the output directory and retry.');
  }
  try {
    unlinkSync(tempPath);
  } catch {
    fail('E_IO', 'Export temporary file could not be removed.', 'Inspect the output directory.');
  }
  const published = statSync(target);
  return { out: target, bytes: published.size };
}

function archiveRowsFor(internal, at) {
  const db = internal.db;
  const grantId = internal.grantId;
  return withReadSnapshot(db, () => {
    const blocked = db.prepare('SELECT kind, target_hash FROM tombstones WHERE grant_id = ?').all(grantId);
    const grantBlocked = blocked.some((row) => row.kind === 'grant');
    if (grantBlocked) fail('E_GRANT_REVOKED', 'Grant is revoked.', 'Use a new grant identifier issued by the host.');
    const captureBlocked = new Set(blocked.filter((row) => row.kind === 'capture').map((row) => row.target_hash));
    const expiryBlocked = new Set(blocked.filter((row) => row.kind === 'expiry').map((row) => row.target_hash));
    const tombstoneRows = db.prepare(`SELECT ${TOMBSTONE_COLUMNS} FROM tombstones WHERE grant_id = ? ORDER BY ledger_seq ASC`).all(grantId);
    const rawRows = db.prepare('SELECT r.grant_id, r.revision_id, r.capture_id, r.revision_label, r.text, r.text_sha256, r.bytes, c.source_url, r.observed_at, r.received_at, r.expires_at, r.coverage, r.extraction_scope, r.extractor_version, r.provenance_json FROM raw_revisions r JOIN captures c ON c.grant_id = r.grant_id AND c.capture_id = r.capture_id WHERE r.grant_id = ? AND c.state = ? AND r.expires_at > ? ORDER BY r.received_at ASC, r.revision_id ASC').all(grantId, 'active', at);
    const revisions = [];
    for (const row of rawRows) {
      if (captureBlocked.has(sha256Hex(row.capture_id))) continue;
      if (expiryBlocked.has(sha256Hex(row.revision_id))) continue;
      let provenance;
      try {
        provenance = JSON.parse(row.provenance_json);
      } catch {
        fail('E_DB_CORRUPT', 'Stored provenance is unreadable.', 'Quarantine the store and inspect it read-only.');
      }
      revisions.push(portableRevisionOf({
        grantId: row.grant_id,
        captureId: row.capture_id,
        revisionId: row.revision_id,
        revisionLabel: row.revision_label,
        text: row.text,
        textSha256: row.text_sha256,
        bytes: row.bytes,
        sourceUrl: row.source_url,
        observedAt: row.observed_at,
        receivedAt: row.received_at,
        expiresAt: row.expires_at,
        coverage: row.coverage,
        extractionScope: row.extraction_scope,
        extractorVersion: row.extractor_version,
        provenance,
      }));
    }
    return { tombstones: tombstoneRows.map(portableTombstoneOf), revisions };
  });
}

export function exportGrant(bound, options) {
  const internal = boundInternal(bound);
  const opts = readOptionsRecord(options, EXPORT_OPTION_KEYS, 'exportGrant');
  if (!internal.grant.policy.allowExport) {
    fail('E_GRANT_DENIED', 'Grant does not allow export.', 'Ask the host to authorize export.');
  }
  internal.assertAccess('export');
  const out = opts.out;
  if (typeof out !== 'string') fail('E_BAD_ARGS', 'out must be a path string.', 'Pass an absolute export path.');
  assertOutputPath(out);
  const at = archiveOptionNow(bound, opts.now);
  const rows = archiveRowsFor(internal, at);
  const header = Object.freeze({
    type: 'header',
    format: ARCHIVE_FORMAT,
    version: ARCHIVE_VERSION,
    grantId: internal.grantId,
    namespace: Object.freeze({
      workspaceId: internal.grant.workspaceId,
      browserInstanceId: internal.grant.browserInstanceId,
      originScope: internal.grant.originScope,
    }),
    exportedAt: at,
  });
  const entries = [header, ...rows.tombstones, ...rows.revisions];
  if (entries.length + 1 > MAX_ARCHIVE_LINES) {
    fail('E_ARCHIVE_TOO_LARGE', 'Archive exceeds the line limit.', 'Export fewer records.');
  }
  const lines = [];
  let bodyBytes = 0;
  for (const entry of entries) {
    const line = assertArchiveLine(canonicalJson(entry));
    bodyBytes += Buffer.byteLength(line, 'utf8') + 1;
    if (bodyBytes > MAX_ARCHIVE_BYTES) {
      fail('E_ARCHIVE_TOO_LARGE', 'Archive exceeds the size limit.', 'Export fewer records.');
    }
    lines.push(line);
  }
  const bodyText = `${lines.join('\n')}\n`;
  const trailer = {
    type: 'trailer',
    tombstones: rows.tombstones.length,
    revisions: rows.revisions.length,
    sha256: sha256Hex(bodyText),
  };
  const trailerLine = assertArchiveLine(canonicalJson(trailer));
  if (bodyBytes + Buffer.byteLength(trailerLine, 'utf8') + 1 > MAX_ARCHIVE_BYTES) {
    fail('E_ARCHIVE_TOO_LARGE', 'Archive exceeds the size limit.', 'Export fewer records.');
  }
  const bytes = Buffer.from(`${bodyText}${trailerLine}\n`, 'utf8');
  const published = publishArchive(out, bytes);
  return Object.freeze({
    format: ARCHIVE_FORMAT,
    version: ARCHIVE_VERSION,
    grantId: internal.grantId,
    out: published.out,
    exportedAt: at,
    tombstones: rows.tombstones.length,
    revisions: rows.revisions.length,
    bytes: published.bytes,
    sha256: sha256Hex(bytes),
  });
}

function readArchiveFile(file) {
  if (typeof file !== 'string' || file.length === 0 || file.length > 4096) {
    fail('E_BAD_ARGS', 'file must be bounded non-empty text.', 'Pass an absolute import path.');
  }
  if (!isWellFormedText(file) || CONTROL_CHARS.test(file)) {
    fail('E_BAD_ARGS', 'file contains unsupported characters.', 'Pass a clean absolute path.');
  }
  const absolute = resolve(file);
  assertNoReparse(absolute, 'Import path');
  const parent = linkTarget(dirname(absolute), 'Import parent');
  let target;
  try {
    target = realpathSync.native(absolute);
  } catch {
    fail('E_IO', 'Import file does not exist.', 'Pass an existing archive file.');
  }
  if (!(target === absolute || target.startsWith(parent + sep))) {
    fail('E_PATH_DENIED', 'Import path escapes its parent.', 'Pass a direct file path.');
  }
  let stat;
  try {
    stat = statSync(target);
  } catch {
    fail('E_IO', 'Import file cannot be inspected.', 'Check the archive path.');
  }
  if (!stat.isFile()) fail('E_IO', 'Import path is not a regular file.', 'Pass an archive file.');
  if (stat.size > MAX_ARCHIVE_BYTES) fail('E_ARCHIVE_TOO_LARGE', 'Archive exceeds the size limit.', 'Export fewer records.');
  const limit = Math.min(stat.size + 1, MAX_ARCHIVE_BYTES + 1);
  const buffer = Buffer.alloc(limit);
  let handle;
  try {
    handle = openSync(target, 'r');
  } catch {
    fail('E_IO', 'Import file cannot be opened.', 'Check file permissions.');
  }
  let read = 0;
  try {
    for (;;) {
      const chunk = readSync(handle, buffer, read, Math.min(65536, buffer.length - read), read);
      if (chunk === 0) break;
      read += chunk;
      if (read >= buffer.length) {
        fail('E_ARCHIVE_TOO_LARGE', 'Archive exceeds the size limit.', 'Export fewer records.');
      }
    }
  } finally {
    closeSync(handle);
  }
  return { bytes: buffer.subarray(0, read), file: target };
}

function expiredFor(raw, at, grant, persistedExpiry) {
  const retentionMs = grant.policy.retentionDays * DAY_MS;
  const cap = Number.isSafeInteger(raw.receivedAt + retentionMs) ? raw.receivedAt + retentionMs : Number.MAX_SAFE_INTEGER;
  const ceilings = [raw.expiresAt, cap];
  if (persistedExpiry !== null) ceilings.push(persistedExpiry);
  if (grant.policy.expiresAt !== null) ceilings.push(grant.policy.expiresAt);
  const expiresAt = Math.min(...ceilings);
  return { expiresAt, expired: expiresAt <= at || raw.receivedAt > at ? expiresAt : null };
}

export function importGrant(bound, options) {
  const internal = boundInternal(bound);
  const opts = readOptionsRecord(options, IMPORT_OPTION_KEYS, 'importGrant');
  if (internal.readOnly) fail('E_READONLY', 'Store is open read-only.', 'Open with mode readwrite.');
  if (!internal.grant.policy.allowIngest) fail('E_GRANT_DENIED', 'Grant does not allow ingest.', 'Ask the host to authorize ingest.');
  internal.assertAccess('ingest');
  if (typeof opts.file !== 'string') fail('E_BAD_ARGS', 'file must be a path string.', 'Pass an absolute import path.');
  const at = archiveOptionNow(bound, opts.now);
  const loaded = readArchiveFile(opts.file);
  const archive = parseArchiveBytes(loaded.bytes, internal.grantId);
  validateHeaderBinding(archive.header, internal);
  const tombstoneInputs = archive.tombstones.map((entry) => validatePortableTombstone(entry, internal));
  const revisionInputs = archive.revisions.map((entry) => validatePortableRevision(entry, internal, at));
  return internal.tx(() => {
    internal.assertAccess('ingest');
    const db = internal.db;
    const table = assertFtsTable(db, ftsTableName(internal));
    const grantId = internal.grantId;
    const ledgerBefore = validateLedger(db);
    const row = db.prepare(GRANT_SELECT).get(grantId);
    if (!row) fail('E_GRANT_DENIED', 'Grant is not authorized for this store.', 'Ask the host to configure this grant.');
    if (row.revoked_at !== null) fail('E_GRANT_REVOKED', 'Grant is revoked.', 'Use a new grant identifier issued by the host.');
    const persistedExpiry = row.expires_at;
    const localTombstones = new Set(db.prepare('SELECT kind, target_hash FROM tombstones WHERE grant_id = ?').all(grantId)
      .map((entry) => `${entry.kind}\u0000${entry.target_hash}`));
    if (tombstoneInputs.some((entry) => entry.kind === 'grant')) {
      fail('E_GRANT_REVOKED', 'Archive contains a grant tombstone.', 'Revoke the recipient grant explicitly through the host.');
    }
    const sourceCapture = new Set(tombstoneInputs.filter((entry) => entry.kind === 'capture').map((entry) => entry.targetHash));
    const sourceExpiry = new Set(tombstoneInputs.filter((entry) => entry.kind === 'expiry').map((entry) => entry.targetHash));
    const localCapture = new Set(db.prepare("SELECT target_hash FROM tombstones WHERE grant_id = ? AND kind = 'capture'").all(grantId).map((entry) => entry.target_hash));
    const localExpiry = new Set(db.prepare("SELECT target_hash FROM tombstones WHERE grant_id = ? AND kind = 'expiry'").all(grantId).map((entry) => entry.target_hash));
    let tombstonesApplied = 0;
    let tombstonesSkipped = 0;
    const seenTombstones = new Set();
    const liveCaptureHashes = new Set(db.prepare('SELECT DISTINCT capture_id FROM raw_revisions WHERE grant_id = ?').all(grantId).map((entry) => sha256Hex(entry.capture_id)));
    const liveRevisionHashes = new Set(db.prepare('SELECT revision_id FROM raw_revisions WHERE grant_id = ?').all(grantId).map((entry) => sha256Hex(entry.revision_id)));
    for (const entry of tombstoneInputs) {
      const key = `${entry.kind}\u0000${entry.targetHash}`;
      if (localTombstones.has(key) || seenTombstones.has(key)) {
        tombstonesSkipped += 1;
        continue;
      }
      seenTombstones.add(key);
      if (entry.kind === 'capture' && liveCaptureHashes.has(entry.targetHash)) {
        fail('E_IMPORT_TOMBSTONE_CONFLICT', 'Archive tombstone targets live recipient data.', 'Forget the recipient data locally before importing this archive.');
      }
      if (entry.kind === 'expiry' && liveRevisionHashes.has(entry.targetHash)) {
        fail('E_IMPORT_TOMBSTONE_CONFLICT', 'Archive tombstone targets live recipient data.', 'Forget the recipient data locally before importing this archive.');
      }
      tombstonesApplied += 1;
    }
    const sortedTombstones = [...tombstoneInputs].sort((left, right) => (left.createdAt === right.createdAt
      ? (left.tombstoneId < right.tombstoneId ? -1 : left.tombstoneId > right.tombstoneId ? 1 : 0)
      : left.createdAt - right.createdAt));
    let revisionsImported = 0;
    let revisionsSkipped = 0;
    let revisionsExpired = 0;
    const applied = [];
    for (const raw of revisionInputs) {
      const captureHash = sha256Hex(raw.captureId);
      const revisionHash = sha256Hex(raw.revisionId);
      if (sourceCapture.has(captureHash) || sourceExpiry.has(revisionHash) || localCapture.has(captureHash) || localExpiry.has(revisionHash)) {
        revisionsSkipped += 1;
        continue;
      }
      const expiry = expiredFor(raw, at, internal.grant, persistedExpiry);
      if (expiry.expired !== null) {
        revisionsExpired += 1;
        const existingExpired = db.prepare('SELECT 1 AS hit FROM raw_revisions WHERE grant_id = ? AND revision_id = ? LIMIT 1').get(grantId, raw.revisionId);
        if (existingExpired) {
          revisionsSkipped += 1;
        } else if (!db.prepare('SELECT 1 AS hit FROM tombstones WHERE grant_id = ? AND kind = ? AND target_hash = ? LIMIT 1').get(grantId, 'expiry', revisionHash)) {
          applied.push({ kind: 'expiry', targetHash: revisionHash, at: at, priorCounts: { captures: 0, revisions: 0, chunks: 0, links: 0, bytes: 0, ftsRows: 0 } });
        }
        continue;
      }
      const existing = db.prepare('SELECT r.revision_id, r.text_sha256, r.revision_label, r.bytes, r.observed_at, r.received_at, r.expires_at, c.source_url FROM raw_revisions r JOIN captures c ON c.grant_id = r.grant_id AND c.capture_id = r.capture_id WHERE r.grant_id = ? AND r.revision_id = ?').get(grantId, raw.revisionId);
      if (existing) {
        if (existing.revision_label !== raw.revisionLabel
          || existing.source_url !== raw.sourceUrl
          || existing.observed_at !== raw.observedAt
          || existing.received_at !== raw.receivedAt) {
          fail('E_IMPORT_CONFLICT', 'Revision maps to different recipient evidence.', 'Import into an empty grant or resolve the conflict.');
        }
        revisionsSkipped += 1;
        continue;
      }
      const capture = db.prepare('SELECT source_url, state FROM captures WHERE grant_id = ? AND capture_id = ?').get(grantId, raw.captureId);
      if (capture) {
        if (capture.source_url !== raw.sourceUrl) {
          fail('E_IMPORT_CONFLICT', 'Capture maps to a different source URL.', 'Import into an empty grant or resolve the conflict.');
        }
      }
      const labelRow = db.prepare('SELECT revision_id, text_sha256 FROM raw_revisions WHERE grant_id = ? AND capture_id = ? AND revision_label = ?').get(grantId, raw.captureId, raw.revisionLabel);
      if (labelRow && labelRow.text_sha256 !== raw.textSha256) {
        fail('E_IMPORT_CONFLICT', 'Revision label maps to different text.', 'Import into an empty grant or resolve the conflict.');
      }
      const captureCount = db.prepare("SELECT COUNT(*) AS total FROM captures WHERE grant_id = ? AND state = 'active'").get(grantId).total;
      if (!capture && captureCount >= internal.grant.policy.maxCaptures) {
        fail('E_QUOTA', 'Grant capture limit is reached.', 'Forget captures or raise the grant limit.');
      }
      const usedBytes = db.prepare('SELECT COALESCE(SUM(bytes), 0) AS total FROM raw_revisions WHERE grant_id = ?').get(grantId).total;
      if (!Number.isSafeInteger(usedBytes) || raw.bytes > internal.grant.policy.maxBytes - usedBytes) {
        fail('E_QUOTA', 'Grant byte limit is reached.', 'Forget data or raise the grant limit.');
      }
      if (!capture) {
        db.prepare('INSERT INTO captures (grant_id, capture_id, source_url, latest_revision_id, first_observed_at, state, bytes) VALUES (?, ?, ?, NULL, ?, ?, 0)')
          .run(grantId, raw.captureId, raw.sourceUrl, raw.observedAt, 'active');
      }
      db.prepare('INSERT INTO raw_revisions (grant_id, revision_id, capture_id, revision_label, text, text_sha256, bytes, observed_at, received_at, expires_at, coverage, extraction_scope, extractor_version, provenance_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(grantId, raw.revisionId, raw.captureId, raw.revisionLabel, raw.text, raw.textSha256, raw.bytes, raw.observedAt, raw.receivedAt, expiry.expiresAt, raw.coverage, raw.extractionScope, raw.extractorVersion, canonicalJson(raw.provenance));
      revisionsImported += 1;
    }
    const captureIds = db.prepare('SELECT DISTINCT capture_id FROM raw_revisions WHERE grant_id = ?').all(grantId).map((entry) => entry.capture_id);
    for (const captureId of captureIds) {
      const latest = db.prepare('SELECT revision_id FROM raw_revisions WHERE grant_id = ? AND capture_id = ? ORDER BY received_at DESC, revision_id DESC LIMIT 1').get(grantId, captureId);
      const totals = db.prepare('SELECT COALESCE(SUM(bytes), 0) AS total FROM raw_revisions WHERE grant_id = ? AND capture_id = ?').get(grantId, captureId);
      db.prepare('UPDATE captures SET latest_revision_id = ?, bytes = ? WHERE grant_id = ? AND capture_id = ?').run(latest.revision_id, totals.total, grantId, captureId);
    }
    for (const entry of sortedTombstones) {
      const key = `${entry.kind}\u0000${entry.targetHash}`;
      if (localTombstones.has(key)) continue;
      appendTombstone(db, { grantId, kind: entry.kind, targetHash: entry.targetHash, reason: entry.reasonCode, at: entry.createdAt, priorCounts: entry.priorCounts });
    }
    for (const entry of applied) {
      if (db.prepare('SELECT 1 AS hit FROM tombstones WHERE grant_id = ? AND kind = ? AND target_hash = ? LIMIT 1').get(grantId, entry.kind, entry.targetHash)) continue;
      appendTombstone(db, { grantId, kind: entry.kind, targetHash: entry.targetHash, reason: 'retention', at: entry.at, priorCounts: entry.priorCounts });
    }
    internal.checkQuota();
    return Object.freeze({
      format: ARCHIVE_FORMAT,
      version: ARCHIVE_VERSION,
      grantId,
      file: loaded.file,
      bytes: archive.bytes.length,
      sha256: archive.fullHash,
      archiveHash: archive.bodyHash,
      tombstonesApplied,
      tombstonesSkipped,
      revisionsImported,
      revisionsSkipped,
      revisionsExpired,
    });
  });
}

function reindexCount(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) {
    fail('E_BAD_ARGS', `indexer result ${label} must be a non-negative safe integer.`, 'Return bounded counts.');
  }
  return value;
}

function projectReindexResult(value) {
  if (!isPlainRecord(value)) fail('E_BAD_ARGS', 'indexer must return a plain result object.', 'Return bounded counts.');
  assertNoSymbols(value, 'indexer result');
  for (const name of Object.getOwnPropertyNames(value)) {
    if (!REINDEX_RESULT_KEYS.includes(name)) {
      fail('E_BAD_ARGS', 'indexer result contains an unsupported property.', 'Return only documented counters.');
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, name);
    if (!descriptor || !('value' in descriptor)) {
      fail('E_BAD_ARGS', 'indexer result must contain plain data properties.', 'Return counters, not accessors.');
    }
  }
  const revisions = reindexCount(value.revisions, 'revisions');
  const indexedChunks = reindexCount(value.indexedChunks, 'indexedChunks');
  const indexedLinks = value.indexedLinks === null ? null : reindexCount(value.indexedLinks, 'indexedLinks');
  if (typeof value.chunkerVersion !== 'string' || value.chunkerVersion.length === 0) {
    fail('E_BAD_ARGS', 'indexer result chunkerVersion must be a string.', 'Return the chunker version.');
  }
  const linkExtractorVersion = value.linkExtractorVersion;
  if (linkExtractorVersion !== null && (typeof linkExtractorVersion !== 'string' || linkExtractorVersion.length === 0)) {
    fail('E_BAD_ARGS', 'indexer result linkExtractorVersion must be a string or null.', 'Return the link extractor version.');
  }
  return Object.freeze({
    revisions,
    indexedChunks,
    indexedLinks,
    chunkerVersion: value.chunkerVersion,
    linkExtractorVersion,
  });
}

export function reindex(bound, options) {
  const internal = boundInternal(bound);
  const opts = readOptionsRecord(options, REINDEX_OPTION_KEYS, 'reindex');
  if (typeof opts.indexer !== 'function') {
    fail('E_UNSUPPORTED', 'Reindex requires an injected indexer.', 'Wire a production indexer before enabling reindex.');
  }
  if (internal.readOnly) fail('E_READONLY', 'Store is open read-only.', 'Open with mode readwrite.');
  if (!internal.grant.policy.allowIngest) fail('E_GRANT_DENIED', 'Grant does not allow ingest.', 'Ask the host to authorize ingest.');
  internal.assertAccess('ingest');
  const at = archiveOptionNow(bound, opts.now);
  return internal.tx(() => {
    const outcome = opts.indexer(internal, { now: at });
    if (outcome !== null && (typeof outcome === 'object' || typeof outcome === 'function') && typeof Object.getOwnPropertyDescriptor(outcome, 'then')?.value === 'function') {
      fail('E_BAD_ARGS', 'indexer must run synchronously.', 'Return a plain result, not a promise.');
    }
    return projectReindexResult(outcome);
  });
}

function validateLedger(db) {
  return withReadSnapshot(db, () => {
    const head = readHead(db);
    const rows = db.prepare(TOMBSTONE_ORDERED).all();
    let previous = '';
    const targets = new Set();
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      if (row.ledger_seq !== index + 1) invalidLedger();
      if (row.prev_hash !== previous) invalidLedger();
      if (typeof row.grant_id !== 'string' || row.grant_id.length === 0) invalidLedger();
      if (typeof row.kind !== 'string') invalidLedger();
      if (row.kind !== 'capture' && row.kind !== 'grant' && row.kind !== 'expiry') invalidLedger();
      if (!REASONS.has(row.reason_code)) invalidLedger();
      if (row.reason_text !== REASON_TEXT) invalidLedger();
      if (row.schema_version !== SCHEMA_VERSION) invalidLedger();
      if (!Number.isSafeInteger(row.created_at) || row.created_at < 0) invalidLedger();
      if (typeof row.prior_counts_json !== 'string') invalidLedger();
      if (typeof row.target_hash !== 'string' || !HEX64.test(row.target_hash)) invalidLedger();
      if (typeof row.chain_hash !== 'string' || !HEX64.test(row.chain_hash)) invalidLedger();
      if (row.tombstone_id !== tombstoneIdFor(row.grant_id, row.kind, row.target_hash)) invalidLedger();
      const targetKey = `${row.grant_id}\u0000${row.kind}\u0000${row.target_hash}`;
      if (targets.has(targetKey)) invalidLedger();
      targets.add(targetKey);
      if (chainHashFor(row) !== row.chain_hash) invalidLedger();
      previous = row.chain_hash;
    }
    if (head.last_seq !== rows.length || head.last_hash !== previous) invalidLedger();
    return { tombstones: rows.length, ledgerSeq: rows.length, ledgerHash: previous };
  });
}

function countsForCapture(db, table, grantId, captureId) {
  return {
    captures: safeCount(db.prepare('SELECT COUNT(*) AS total FROM captures WHERE grant_id = ? AND capture_id = ?').get(grantId, captureId).total, 'Capture count'),
    revisions: safeCount(db.prepare('SELECT COUNT(*) AS total FROM raw_revisions WHERE grant_id = ? AND capture_id = ?').get(grantId, captureId).total, 'Revision count'),
    chunks: safeCount(db.prepare('SELECT COUNT(*) AS total FROM chunks WHERE grant_id = ? AND capture_id = ?').get(grantId, captureId).total, 'Chunk count'),
    links: safeCount(db.prepare('SELECT COUNT(*) AS total FROM links WHERE grant_id = ? AND capture_id = ?').get(grantId, captureId).total, 'Link count'),
    bytes: safeCount(db.prepare('SELECT COALESCE(SUM(bytes), 0) AS total FROM raw_revisions WHERE grant_id = ? AND capture_id = ?').get(grantId, captureId).total, 'Byte count'),
    ftsRows: safeCount(db.prepare(`SELECT COUNT(*) AS total FROM "${table}" WHERE capture_id = ?`).get(captureId).total, 'Search row count'),
  };
}

function countsForRevision(db, table, grantId, revisionId) {
  return {
    captures: 0,
    revisions: safeCount(db.prepare('SELECT COUNT(*) AS total FROM raw_revisions WHERE grant_id = ? AND revision_id = ?').get(grantId, revisionId).total, 'Revision count'),
    chunks: safeCount(db.prepare('SELECT COUNT(*) AS total FROM chunks WHERE grant_id = ? AND revision_id = ?').get(grantId, revisionId).total, 'Chunk count'),
    links: safeCount(db.prepare('SELECT COUNT(*) AS total FROM links WHERE grant_id = ? AND source_revision_id = ?').get(grantId, revisionId).total, 'Link count'),
    bytes: safeCount(db.prepare('SELECT COALESCE(SUM(bytes), 0) AS total FROM raw_revisions WHERE grant_id = ? AND revision_id = ?').get(grantId, revisionId).total, 'Byte count'),
    ftsRows: safeCount(db.prepare(`SELECT COUNT(*) AS total FROM "${table}" WHERE revision_id = ?`).get(revisionId).total, 'Search row count'),
  };
}

function countsForGrant(db, table, grantId) {
  return {
    captures: safeCount(db.prepare('SELECT COUNT(*) AS total FROM captures WHERE grant_id = ?').get(grantId).total, 'Capture count'),
    revisions: safeCount(db.prepare('SELECT COUNT(*) AS total FROM raw_revisions WHERE grant_id = ?').get(grantId).total, 'Revision count'),
    chunks: safeCount(db.prepare('SELECT COUNT(*) AS total FROM chunks WHERE grant_id = ?').get(grantId).total, 'Chunk count'),
    links: safeCount(db.prepare('SELECT COUNT(*) AS total FROM links WHERE grant_id = ?').get(grantId).total, 'Link count'),
    bytes: safeCount(db.prepare('SELECT COALESCE(SUM(bytes), 0) AS total FROM raw_revisions WHERE grant_id = ?').get(grantId).total, 'Byte count'),
    ftsRows: safeCount(db.prepare(`SELECT COUNT(*) AS total FROM "${table}"`).get().total, 'Search row count'),
  };
}

function purgeCapture(db, table, grantId, captureId) {
  db.prepare(`DELETE FROM "${table}" WHERE capture_id = ?`).run(captureId);
  db.prepare('DELETE FROM links WHERE grant_id = ? AND capture_id = ?').run(grantId, captureId);
  db.prepare('DELETE FROM chunks WHERE grant_id = ? AND capture_id = ?').run(grantId, captureId);
  db.prepare('DELETE FROM raw_revisions WHERE grant_id = ? AND capture_id = ?').run(grantId, captureId);
}

function purgeRevision(db, table, grantId, revisionId) {
  db.prepare(`DELETE FROM "${table}" WHERE revision_id = ?`).run(revisionId);
  db.prepare('DELETE FROM links WHERE grant_id = ? AND source_revision_id = ?').run(grantId, revisionId);
  db.prepare('DELETE FROM chunks WHERE grant_id = ? AND revision_id = ?').run(grantId, revisionId);
  db.prepare('DELETE FROM raw_revisions WHERE grant_id = ? AND revision_id = ?').run(grantId, revisionId);
}

function purgeGrant(db, table, grantId) {
  db.prepare(`DELETE FROM "${table}"`).run();
  db.prepare('DELETE FROM links WHERE grant_id = ?').run(grantId);
  db.prepare('DELETE FROM chunks WHERE grant_id = ?').run(grantId);
  db.prepare('DELETE FROM raw_revisions WHERE grant_id = ?').run(grantId);
}

function markCaptureForgotten(db, grantId, captureId) {
  return changed(
    db.prepare("UPDATE captures SET state = 'forgotten', latest_revision_id = NULL, bytes = 0 WHERE grant_id = ? AND capture_id = ? AND (state <> 'forgotten' OR latest_revision_id IS NOT NULL OR bytes <> 0)").run(grantId, captureId),
    'Capture update',
  );
}

function markGrantForgotten(db, grantId) {
  return changed(
    db.prepare("UPDATE captures SET state = 'forgotten', latest_revision_id = NULL, bytes = 0 WHERE grant_id = ? AND (state <> 'forgotten' OR latest_revision_id IS NOT NULL OR bytes <> 0)").run(grantId),
    'Capture update',
  );
}

function repairCapture(db, grantId, captureId) {
  const capture = db.prepare('SELECT state, latest_revision_id, bytes FROM captures WHERE grant_id = ? AND capture_id = ?').get(grantId, captureId);
  if (!capture || capture.state !== 'active') return null;
  const latest = db.prepare('SELECT revision_id FROM raw_revisions WHERE grant_id = ? AND capture_id = ? ORDER BY received_at DESC, revision_id DESC LIMIT 1').get(grantId, captureId);
  const latestRevisionId = latest ? latest.revision_id : null;
  const bytes = safeCount(db.prepare('SELECT COALESCE(SUM(bytes), 0) AS total FROM raw_revisions WHERE grant_id = ? AND capture_id = ?').get(grantId, captureId).total, 'Byte count');
  if (capture.latest_revision_id === latestRevisionId && capture.bytes === bytes) {
    return Object.freeze({ captureId, latestRevisionId, bytes, changed: false });
  }
  db.prepare('UPDATE captures SET latest_revision_id = ?, bytes = ? WHERE grant_id = ? AND capture_id = ?').run(latestRevisionId, bytes, grantId, captureId);
  return Object.freeze({ captureId, latestRevisionId, bytes, changed: true });
}

function removedOf(counts) {
  return Object.freeze({
    revisions: counts.revisions,
    chunks: counts.chunks,
    links: counts.links,
    ftsRows: counts.ftsRows,
  });
}

export function forgetCapture(bound, captureId, options) {
  const internal = boundInternal(bound);
  const db = internal.db;
  assertWritable(internal);
  const id = boundedId(captureId, 'captureId');
  const opts = readOptions(options, 'user-request');
  const at = resolveNow(opts.now, internal);
  const table = assertFtsTable(db, ftsTableName(internal));
  const grantId = internal.grantId;
  return internal.tx(() => {
    validateLedger(db);
    const targetHash = sha256Hex(id);
    const prior = countsForCapture(db, table, grantId, id);
    const capture = db.prepare('SELECT state FROM captures WHERE grant_id = ? AND capture_id = ?').get(grantId, id) ?? null;
    purgeCapture(db, table, grantId, id);
    const marked = markCaptureForgotten(db, grantId, id);
    const existing = findTombstone(db, grantId, 'capture', targetHash);
    const appended = existing ? { appended: false, row: existing } : appendTombstone(db, { grantId, kind: 'capture', targetHash, reason: opts.reason, at, priorCounts: prior });
    const tombstone = appended.row;
    return Object.freeze({
      grantId,
      captureId: id,
      kind: 'capture',
      targetHash,
      tombstoneId: tombstone.tombstone_id,
      appended: appended.appended,
      ledgerSeq: tombstone.ledger_seq,
      captureFound: capture !== null,
      capturesMarkedForgotten: marked,
      removed: removedOf(prior),
      bytes: 0,
      latestRevisionId: null,
    });
  });
}

export function revokeGrant(store, grantId, options) {
  const internal = resolveForGrant(store, grantId);
  const db = internal.db;
  assertWritable(internal);
  const opts = readOptions(options, 'grant-revoked');
  const at = resolveNow(opts.now, internal);
  const table = assertFtsTable(db, ftsTableName(internal));
  const id = internal.grantId;
  return internal.tx(() => {
    validateLedger(db);
    const targetHash = sha256Hex(id);
    const prior = countsForGrant(db, table, id);
    purgeGrant(db, table, id);
    const marked = markGrantForgotten(db, id);
    const before = db.prepare('SELECT revoked_at FROM grants WHERE grant_id = ?').get(id) ?? null;
    const updated = db.prepare('UPDATE grants SET revoked_at = COALESCE(revoked_at, ?) WHERE grant_id = ?').run(at, id);
    const existing = findTombstone(db, id, 'grant', targetHash);
    const appended = existing ? { appended: false, row: existing } : appendTombstone(db, { grantId: id, kind: 'grant', targetHash, reason: opts.reason, at, priorCounts: prior });
    const tombstone = appended.row;
    const previousRevokedAt = before ? before.revoked_at : null;
    return Object.freeze({
      grantId: id,
      kind: 'grant',
      targetHash,
      tombstoneId: tombstone.tombstone_id,
      appended: appended.appended,
      ledgerSeq: tombstone.ledger_seq,
      revokedAt: previousRevokedAt ?? at,
      grantRowUpdated: changed(updated, 'Grant update') === 1,
      previousRevokedAt,
      capturesMarkedForgotten: marked,
      removed: removedOf(prior),
    });
  });
}

export function pruneExpired(bound, options) {
  const internal = boundInternal(bound);
  const db = internal.db;
  assertWritable(internal);
  const opts = readOptions(options, 'retention');
  const at = resolveNow(opts.now, internal);
  const table = assertFtsTable(db, ftsTableName(internal));
  const grantId = internal.grantId;
  return internal.tx(() => {
    validateLedger(db);
    const rows = db.prepare('SELECT revision_id, capture_id FROM raw_revisions WHERE grant_id = ? AND expires_at <= ? ORDER BY revision_id ASC').all(grantId, at);
    const removed = { revisions: 0, chunks: 0, links: 0, ftsRows: 0 };
    const affected = new Set();
    let appended = 0;
    for (const row of rows) {
      const revisionId = row.revision_id;
      if (typeof revisionId !== 'string' || revisionId.length === 0) {
        fail('E_DB_INCOMPATIBLE', 'Stored revision identity is invalid.', 'Quarantine the store and inspect it read-only.');
      }
      const targetHash = sha256Hex(revisionId);
      const prior = countsForRevision(db, table, grantId, revisionId);
      purgeRevision(db, table, grantId, revisionId);
      removed.revisions += prior.revisions;
      removed.chunks += prior.chunks;
      removed.links += prior.links;
      removed.ftsRows += prior.ftsRows;
      if (!findTombstone(db, grantId, 'expiry', targetHash)) {
        appendTombstone(db, { grantId, kind: 'expiry', targetHash, reason: opts.reason, at, priorCounts: prior });
        appended += 1;
      }
      if (typeof row.capture_id === 'string' && row.capture_id.length > 0) affected.add(row.capture_id);
    }
    const repaired = [];
    for (const captureId of [...affected].sort()) {
      const outcome = repairCapture(db, grantId, captureId);
      if (outcome && outcome.changed) repaired.push(outcome);
    }
    const head = readHead(db);
    return Object.freeze({
      grantId,
      kind: 'expiry',
      prunedRevisions: rows.length,
      tombstonesAppended: appended,
      removed: Object.freeze(removed),
      capturesRepaired: Object.freeze(repaired),
      ledgerSeq: head.last_seq,
      ledgerHash: head.last_hash,
    });
  });
}

function collectCaptureIds(db, table, grantId) {
  const ids = new Set();
  for (const row of db.prepare('SELECT capture_id FROM captures WHERE grant_id = ?').all(grantId)) {
    if (typeof row.capture_id === 'string') ids.add(row.capture_id);
  }
  for (const row of db.prepare('SELECT DISTINCT capture_id FROM chunks WHERE grant_id = ?').all(grantId)) {
    if (typeof row.capture_id === 'string') ids.add(row.capture_id);
  }
  for (const row of db.prepare('SELECT DISTINCT capture_id FROM links WHERE grant_id = ?').all(grantId)) {
    if (typeof row.capture_id === 'string') ids.add(row.capture_id);
  }
  for (const row of db.prepare(`SELECT DISTINCT capture_id FROM "${table}"`).all()) {
    if (typeof row.capture_id === 'string') ids.add(row.capture_id);
  }
  return ids;
}

function collectRevisionIds(db, table, grantId) {
  const ids = new Set();
  for (const row of db.prepare('SELECT revision_id FROM raw_revisions WHERE grant_id = ?').all(grantId)) {
    if (typeof row.revision_id === 'string') ids.add(row.revision_id);
  }
  for (const row of db.prepare('SELECT DISTINCT revision_id FROM chunks WHERE grant_id = ?').all(grantId)) {
    if (typeof row.revision_id === 'string') ids.add(row.revision_id);
  }
  for (const row of db.prepare('SELECT DISTINCT source_revision_id AS revision_id FROM links WHERE grant_id = ?').all(grantId)) {
    if (typeof row.revision_id === 'string') ids.add(row.revision_id);
  }
  for (const row of db.prepare(`SELECT DISTINCT revision_id FROM "${table}"`).all()) {
    if (typeof row.revision_id === 'string') ids.add(row.revision_id);
  }
  return ids;
}

function replayGrant(db, table, grantId, tombstone) {
  const prior = countsForGrant(db, table, grantId);
  purgeGrant(db, table, grantId);
  const marked = markGrantForgotten(db, grantId);
  const grant = db.prepare('SELECT revoked_at FROM grants WHERE grant_id = ?').get(grantId) ?? null;
  if (grant && grant.revoked_at === null) {
    db.prepare('UPDATE grants SET revoked_at = ? WHERE grant_id = ? AND revoked_at IS NULL').run(tombstone.created_at, grantId);
  }
  return { removed: prior, capturesMarkedForgotten: marked };
}

function replayCapture(db, table, grantId, tombstone, captureIds) {
  const removed = { revisions: 0, chunks: 0, links: 0, ftsRows: 0 };
  let marked = 0;
  for (const captureId of captureIds) {
    if (sha256Hex(captureId) !== tombstone.target_hash) continue;
    const prior = countsForCapture(db, table, grantId, captureId);
    purgeCapture(db, table, grantId, captureId);
    marked += markCaptureForgotten(db, grantId, captureId);
    removed.revisions += prior.revisions;
    removed.chunks += prior.chunks;
    removed.links += prior.links;
    removed.ftsRows += prior.ftsRows;
  }
  return { removed, capturesMarkedForgotten: marked };
}

function replayExpiry(db, table, grantId, tombstone, revisionIds) {
  const removed = { revisions: 0, chunks: 0, links: 0, ftsRows: 0 };
  const affected = new Set();
  for (const revisionId of revisionIds) {
    if (sha256Hex(revisionId) !== tombstone.target_hash) continue;
    const raw = db.prepare('SELECT capture_id FROM raw_revisions WHERE grant_id = ? AND revision_id = ?').get(grantId, revisionId) ?? null;
    const prior = countsForRevision(db, table, grantId, revisionId);
    purgeRevision(db, table, grantId, revisionId);
    removed.revisions += prior.revisions;
    removed.chunks += prior.chunks;
    removed.links += prior.links;
    removed.ftsRows += prior.ftsRows;
    if (raw && typeof raw.capture_id === 'string' && raw.capture_id.length > 0) affected.add(raw.capture_id);
  }
  return { removed, affected };
}

export function reconcileLedger(store, options) {
  const internal = resolveStoreInternal(store);
  const db = internal.db;
  assertWritable(internal);
  const opts = readOptions(options, 'reconcile');
  const at = resolveNow(opts.now, internal);
  return internal.tx(() => {
    const ledger = validateLedger(db);
    const grantIds = db.prepare('SELECT DISTINCT grant_id FROM tombstones ORDER BY grant_id ASC').all()
      .map((row) => row.grant_id)
      .filter((value) => typeof value === 'string' && value.length > 0);
    const replayed = { captures: 0, grants: 0, expiries: 0 };
    const removed = { revisions: 0, chunks: 0, links: 0, ftsRows: 0 };
    const repaired = [];
    let capturesMarkedForgotten = 0;
    for (const grantId of grantIds) {
      const table = ftsTableForGrant(db, grantId);
      const tombstones = db.prepare(`SELECT ${TOMBSTONE_COLUMNS} FROM tombstones WHERE grant_id = ? ORDER BY ledger_seq ASC`).all(grantId);
      let captureIds = null;
      let revisionIds = null;
      for (const tombstone of tombstones) {
        if (tombstone.kind === 'grant') {
          replayed.grants += 1;
          const outcome = replayGrant(db, table, grantId, tombstone);
          capturesMarkedForgotten += outcome.capturesMarkedForgotten;
          removed.revisions += outcome.removed.revisions;
          removed.chunks += outcome.removed.chunks;
          removed.links += outcome.removed.links;
          removed.ftsRows += outcome.removed.ftsRows;
        } else if (tombstone.kind === 'capture') {
          replayed.captures += 1;
          if (captureIds === null) captureIds = collectCaptureIds(db, table, grantId);
          const outcome = replayCapture(db, table, grantId, tombstone, captureIds);
          capturesMarkedForgotten += outcome.capturesMarkedForgotten;
          removed.revisions += outcome.removed.revisions;
          removed.chunks += outcome.removed.chunks;
          removed.links += outcome.removed.links;
          removed.ftsRows += outcome.removed.ftsRows;
        } else {
          replayed.expiries += 1;
          if (revisionIds === null) revisionIds = collectRevisionIds(db, table, grantId);
          const outcome = replayExpiry(db, table, grantId, tombstone, revisionIds);
          removed.revisions += outcome.removed.revisions;
          removed.chunks += outcome.removed.chunks;
          removed.links += outcome.removed.links;
          removed.ftsRows += outcome.removed.ftsRows;
          for (const captureId of outcome.affected) {
            const outcomeRepair = repairCapture(db, grantId, captureId);
            if (outcomeRepair && outcomeRepair.changed) repaired.push(outcomeRepair);
          }
        }
      }
    }
    const head = readHead(db);
    return Object.freeze({
      ok: true,
      at,
      grants: Object.freeze(grantIds),
      replayed: Object.freeze(replayed),
      removed: Object.freeze(removed),
      capturesMarkedForgotten,
      capturesRepaired: Object.freeze(repaired),
      ledgerSeq: head.last_seq,
      ledgerHash: head.last_hash,
    });
  });
}

export function verifyStore(store) {
  const internal = resolveStoreInternal(store);
  const ledger = validateLedger(internal.db);
  return Object.freeze({
    ok: true,
    tombstones: ledger.tombstones,
    ledgerSeq: ledger.ledgerSeq,
    ledgerHash: ledger.ledgerHash,
  });
}
