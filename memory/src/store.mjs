import { chmodSync, existsSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

import { fail } from './errors.mjs';
import { validateConfig } from './config.mjs';
import { assertPrivatePath, preparePrivatePath, resolveStorePath } from './fs-policy.mjs';
import { canonicalHttpUrl, canonicalJson, isWellFormedText, sha256Hex, utf8Bytes } from './text.mjs';

const SCHEMA_ID = 'web-memory-v1-integrity1';
const SCHEMA_VERSION = 1;
const APPLICATION_ID = 1464680781;
const SCHEMA_PATH = new URL('./schema.sql', import.meta.url);
const FTS_PATTERN = /^fts_g_[0-9a-f]{64}$/;
const FTS_TOKENIZER_VERSION = 'unicode61-remove-diacritics-0';
const MAX_TEXT_BYTES = 262144;
const MAX_EXTRACTION_SCOPE = 1024;
const MAX_EXTRACTOR_VERSION = 256;
const MAX_REVISION_LABEL = 256;
const MAX_ID = 256;
const MAX_NOTE = 1024;
const DAY_MS = 86400000;
const WAL_BUDGET_MS = 2500;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const COVERAGE_VALUES = new Set(['partial', 'completeWithinScope']);
const SOURCE_KINDS = new Set(['caller-supplied-text', 'capture-fixture']);
const DEFAULT_EXTRACTOR_VERSION = 'wm04-store-v1';
const REQUIRED_TABLES = [
  'meta',
  'grants',
  'grant_indexes',
  'captures',
  'raw_revisions',
  'chunks',
  'links',
  'tombstones',
  'ledger_state',
];
const REQUIRED_TRIGGER = 'raw_revisions_no_update';
const INGEST_KEYS = new Set([
  'captureId',
  'text',
  'sourceUrl',
  'observedAt',
  'coverage',
  'extractionScope',
  'extractorVersion',
  'revisionLabel',
  'provenance',
]);
const PROVENANCE_KEYS = new Set(['sourceKind', 'originalCaptureId', 'grantEpoch', 'note']);
const GRANT_SELECT = 'SELECT grant_id, workspace_id, browser_instance_id, origin_scope, label, policy_json, created_at, expires_at, revoked_at FROM grants WHERE grant_id = ?';
const REVISION_COLUMNS = 'r.grant_id, r.revision_id, r.capture_id, r.revision_label, r.text, r.text_sha256, r.bytes, c.source_url, r.observed_at, r.received_at, r.expires_at, r.coverage, r.extraction_scope, r.extractor_version, r.provenance_json';

function isPlainRecord(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function dataProperty(holder, name) {
  const descriptor = Object.getOwnPropertyDescriptor(holder, name);
  if (!descriptor) return { present: false, value: undefined };
  if (!('value' in descriptor)) fail('E_BAD_ARGS', 'Input must not contain accessor properties.', 'Pass plain data.');
  return { present: true, value: descriptor.value };
}

function rejectUnknown(holder, allowed, label) {
  for (const name of Object.getOwnPropertyNames(holder)) {
    if (!allowed.has(name)) fail('E_BAD_ARGS', `${label} contains an unsupported property.`, 'Remove unsupported properties.');
  }
  if (Object.getOwnPropertySymbols(holder).length > 0) {
    fail('E_BAD_ARGS', `${label} contains symbol keys.`, 'Pass string-keyed data.');
  }
}

function boundedText(value, label, maximum) {
  if (typeof value !== 'string' || value.length === 0 || value.length > maximum) {
    fail('E_BAD_ARGS', `${label} is outside the allowed range.`, `Use a non-empty value up to ${maximum} characters.`);
  }
  if (!isWellFormedText(value)) {
    fail('E_BAD_ARGS', `${label} is not well-formed text.`, 'Remove unpaired surrogate code units.');
  }
  if (CONTROL_CHARS.test(value)) {
    fail('E_BAD_ARGS', `${label} contains control characters.`, 'Remove control characters.');
  }
  return value;
}

function nonNegativeInteger(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) {
    fail('E_BAD_ARGS', `${label} must be a non-negative safe integer.`, 'Pass a safe integer.');
  }
  return value;
}

function readClock(now) {
  const value = now();
  if (!Number.isSafeInteger(value) || value < 0) {
    fail('E_BAD_ARGS', 'Clock returned an invalid timestamp.', 'Use a non-negative safe integer clock.');
  }
  return value;
}

function ftsTableFor(grantId) {
  const name = `fts_g_${sha256Hex(grantId)}`;
  if (!FTS_PATTERN.test(name)) {
    fail('E_DB_INCOMPATIBLE', 'Search index name is invalid.', 'Rebuild the store from raw revisions.');
  }
  return name;
}

function captureTombstoneHash(captureId) {
  return sha256Hex(captureId);
}

function grantTombstoneHash(grantId) {
  return sha256Hex(grantId);
}

function expiryTombstoneHash(revisionId) {
  return sha256Hex(revisionId);
}

function normalizeProvenance(raw) {
  if (raw === undefined || raw === null) return null;
  if (!isPlainRecord(raw)) fail('E_BAD_ARGS', 'provenance must be a plain object.', 'Pass plain provenance data.');
  rejectUnknown(raw, PROVENANCE_KEYS, 'provenance');
  const sourceKind = dataProperty(raw, 'sourceKind').value;
  if (!SOURCE_KINDS.has(sourceKind)) {
    fail('E_BAD_ARGS', 'provenance.sourceKind is not supported.', 'Use caller-supplied-text or capture-fixture.');
  }
  const originalCaptureId = dataProperty(raw, 'originalCaptureId').value;
  if (originalCaptureId !== undefined) boundedText(originalCaptureId, 'provenance.originalCaptureId', MAX_ID);
  const grantEpoch = dataProperty(raw, 'grantEpoch').value;
  if (grantEpoch !== undefined) nonNegativeInteger(grantEpoch, 'provenance.grantEpoch');
  const note = dataProperty(raw, 'note').value;
  if (note !== undefined) boundedText(note, 'provenance.note', MAX_NOTE);
  const normalized = { sourceKind };
  if (originalCaptureId !== undefined) normalized.originalCaptureId = originalCaptureId;
  if (grantEpoch !== undefined) normalized.grantEpoch = grantEpoch;
  if (note !== undefined) normalized.note = note;
  return normalized;
}

function normalizeIngest(input) {
  if (!isPlainRecord(input)) fail('E_BAD_ARGS', 'Ingest input must be a plain object.', 'Pass a plain object.');
  rejectUnknown(input, INGEST_KEYS, 'ingest');
  const text = dataProperty(input, 'text').value;
  if (typeof text !== 'string') fail('E_BAD_ARGS', 'text must be a string.', 'Pass text.');
  if (!isWellFormedText(text)) fail('E_BAD_ARGS', 'text is not well-formed text.', 'Remove unpaired surrogate code units.');
  const bytes = utf8Bytes(text);
  if (bytes < 1 || bytes > MAX_TEXT_BYTES) {
    fail('E_BAD_ARGS', 'text is outside the allowed size.', 'Use 1 to 262144 UTF-8 bytes.');
  }
  const sourceUrl = canonicalHttpUrl(dataProperty(input, 'sourceUrl').value);
  const observedAt = nonNegativeInteger(dataProperty(input, 'observedAt').value, 'observedAt');
  const coverage = dataProperty(input, 'coverage').value;
  if (!COVERAGE_VALUES.has(coverage)) {
    fail('E_BAD_ARGS', 'coverage is not supported.', 'Use partial or completeWithinScope.');
  }
  const extractionScope = boundedText(dataProperty(input, 'extractionScope').value, 'extractionScope', MAX_EXTRACTION_SCOPE);
  const extractorVersionRaw = dataProperty(input, 'extractorVersion').value;
  const extractorVersion = extractorVersionRaw === undefined
    ? DEFAULT_EXTRACTOR_VERSION
    : boundedText(extractorVersionRaw, 'extractorVersion', MAX_EXTRACTOR_VERSION);
  const revisionLabelRaw = dataProperty(input, 'revisionLabel').value;
  const revisionLabel = revisionLabelRaw === undefined
    ? null
    : boundedText(revisionLabelRaw, 'revisionLabel', MAX_REVISION_LABEL);
  const captureIdRaw = dataProperty(input, 'captureId').value;
  const suppliedCaptureId = captureIdRaw === undefined ? null : boundedText(captureIdRaw, 'captureId', MAX_ID);
  const provenance = normalizeProvenance(dataProperty(input, 'provenance').value);
  return {
    text,
    bytes,
    sourceUrl,
    observedAt,
    coverage,
    extractionScope,
    extractorVersion,
    revisionLabel,
    suppliedCaptureId,
    provenance,
  };
}

function parseProvenance(json) {
  try {
    return JSON.parse(json);
  } catch {
    fail('E_DB_CORRUPT', 'Stored provenance is unreadable.', 'Quarantine the store and inspect it read-only.');
  }
}

function parsePolicy(json) {
  try {
    return JSON.parse(json);
  } catch {
    fail('E_DB_CORRUPT', 'Stored grant policy is unreadable.', 'Quarantine the store and inspect it read-only.');
  }
}

function toRevision(row) {
  return Object.freeze({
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
    provenance: parseProvenance(row.provenance_json),
  });
}

function toChunk(row) {
  return Object.freeze({
    grantId: row.grant_id,
    revisionId: row.revision_id,
    captureId: row.capture_id,
    chunkId: row.chunk_id,
    ordinal: row.ordinal,
    startOffset: row.start_offset,
    endOffset: row.end_offset,
    offsetUnit: row.offset_unit,
    chunkerVersion: row.chunker_version,
    text: row.text,
    textSha256: row.text_sha256,
    searchText: row.search_text,
    headingPath: row.heading_path,
    blockKind: row.block_kind,
  });
}

function sqliteDescription(error) {
  if (!error || typeof error !== 'object') return '';
  return `${error.errcode ?? ''} ${error.errstr ?? ''} ${error.message ?? ''}`.toLowerCase();
}

function isCorruption(error) {
  const text = sqliteDescription(error);
  return text.includes('malformed') || text.includes('not a database') || text.includes('database disk image');
}

function isFull(error) {
  const text = sqliteDescription(error);
  return text.includes('database or disk is full') || text.includes('sqlite_full');
}

function asDomainError(error, fallbackMessage) {
  if (error && typeof error.code === 'string' && error.code.startsWith('E_')) throw error;
  const description = sqliteDescription(error);
  if (description.includes('e_raw_immutable')) {
    fail('E_RAW_IMMUTABLE', 'Raw revisions are immutable.', 'Insert a new revision instead of updating raw data.');
  }
  if (isCorruption(error)) {
    fail('E_DB_CORRUPT', 'Store file is not readable.', 'Quarantine the store and inspect it read-only.');
  }
  if (isFull(error)) fail('E_QUOTA', 'Store write exceeded available space.', 'Prune or raise the store limit.');
  fail('E_DB_UNAVAILABLE', fallbackMessage, 'Verify the store and retry.');
}

function assertSchemaObject(db) {
  let applicationId;
  let userVersion;
  let meta;
  let tables;
  let trigger;
  try {
    applicationId = db.prepare('PRAGMA application_id').get().application_id;
    userVersion = db.prepare('PRAGMA user_version').get().user_version;
    tables = new Set(
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name),
    );
    trigger = db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name = ?").get(REQUIRED_TRIGGER);
    meta = tables.has('meta') ? db.prepare('SELECT value FROM meta WHERE key = ?').get('schema_id') : null;
  } catch (error) {
    if (isCorruption(error)) asDomainError(error, 'Store file is not readable.');
    fail('E_DB_INCOMPATIBLE', 'Store schema is not readable.', 'Use a store created by this version.');
  }
  if (applicationId !== APPLICATION_ID || userVersion !== SCHEMA_VERSION) {
    fail('E_DB_INCOMPATIBLE', 'Store schema version is not supported.', 'Use a store created by this version.');
  }
  if (!meta || meta.value !== SCHEMA_ID) {
    fail('E_DB_INCOMPATIBLE', 'Store schema marker is missing.', 'Use a store created by this version.');
  }
  for (const table of REQUIRED_TABLES) {
    if (!tables.has(table)) fail('E_DB_INCOMPATIBLE', 'Store schema is incomplete.', 'Use a store created by this version.');
  }
  if (!trigger) fail('E_DB_INCOMPATIBLE', 'Store integrity trigger is missing.', 'Use a store created by this version.');
}

function foreignKeysFor(db, table) {
  return db.prepare(`PRAGMA foreign_key_list("${table}")`).all();
}

function hasThreeColumnRevisionForeignKey(db, childTable, revisionColumn) {
  const rows = foreignKeysFor(db, childTable);
  const groups = new Map();
  for (const row of rows) {
    if (row.table !== 'raw_revisions') continue;
    const key = row.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const expectedSources = ['capture_id', 'grant_id', revisionColumn].sort().join(',');
  for (const group of groups.values()) {
    if (group.length !== 3) continue;
    const targets = group.map((row) => row.to).sort();
    const sources = group.map((row) => row.from).sort();
    if (targets.join(',') === 'capture_id,grant_id,revision_id' && sources.join(',') === expectedSources) return true;
  }
  return false;
}

function assertIntegrityShape(db) {
  try {
    const uniqueIndexes = db.prepare('PRAGMA index_list("raw_revisions")').all().filter((row) => row.unique === 1);
    let revisionIdentity = false;
    for (const index of uniqueIndexes) {
      const columns = db.prepare(`PRAGMA index_info("${index.name}")`).all()
        .sort((left, right) => left.seqno - right.seqno)
        .map((row) => row.name);
      if (columns.join(',') === 'grant_id,revision_id,capture_id') revisionIdentity = true;
    }
    if (!revisionIdentity) {
      fail('E_DB_INCOMPATIBLE', 'Store schema identity is not supported.', 'Use a store created by this version.');
    }
    if (!hasThreeColumnRevisionForeignKey(db, 'chunks', 'revision_id') || !hasThreeColumnRevisionForeignKey(db, 'links', 'source_revision_id')) {
      fail('E_DB_INCOMPATIBLE', 'Store derived-row identity is not supported.', 'Use a store created by this version.');
    }
  } catch (error) {
    if (error && typeof error.code === 'string' && error.code.startsWith('E_')) throw error;
    if (isCorruption(error)) asDomainError(error, 'Store file is not readable.');
    fail('E_DB_INCOMPATIBLE', 'Store schema is not readable.', 'Use a store created by this version.');
  }
}

function schemaState(db) {
  const applicationId = db.prepare('PRAGMA application_id').get().application_id;
  const userVersion = db.prepare('PRAGMA user_version').get().user_version;
  const objects = db.prepare("SELECT COUNT(*) AS total FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").get().total;
  let schemaId = null;
  if (objects > 0) {
    const meta = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'meta'").get();
    if (meta) {
      const row = db.prepare('SELECT value FROM meta WHERE key = ?').get('schema_id');
      schemaId = row ? row.value : null;
    }
  }
  return { applicationId, userVersion, objects, schemaId };
}

function ftsRowExists(db, name) {
  try {
    return db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) ?? null;
  } catch (error) {
    return asDomainError(error, 'Store schema is not readable.');
  }
}

function assertFtsShape(db, name) {
  if (!ftsRowExists(db, name)) return false;
  const columns = db.prepare(`PRAGMA table_info("${name}")`).all().map((row) => row.name);
  const expected = ['search_text', 'chunk_id', 'revision_id', 'capture_id'];
  if (columns.length !== expected.length || expected.some((value, index) => columns[index] !== value)) {
    fail('E_DB_INCOMPATIBLE', 'Search index schema is not supported.', 'Rebuild the store from raw revisions.');
  }
  return true;
}

function createFtsTable(db, name) {
  if (assertFtsShape(db, name)) return;
  try {
    db.exec(`CREATE VIRTUAL TABLE "${name}" USING fts5(search_text, chunk_id UNINDEXED, revision_id UNINDEXED, capture_id UNINDEXED, tokenize='unicode61 remove_diacritics 0')`);
  } catch (error) {
    asDomainError(error, 'Search index could not be created.');
  }
  if (!assertFtsShape(db, name)) fail('E_DB_INCOMPATIBLE', 'Search index could not be verified.', 'Rebuild the store from raw revisions.');
}

function verifyStoredFts(db) {
  const rows = db.prepare('SELECT g.grant_id, gi.fts_table, gi.tokenizer_version FROM grants g LEFT JOIN grant_indexes gi ON gi.grant_id = g.grant_id ORDER BY g.grant_id').all();
  for (const row of rows) {
    const expectedTable = ftsTableFor(row.grant_id);
    if (row.fts_table !== expectedTable || row.tokenizer_version !== FTS_TOKENIZER_VERSION) {
      fail('E_DB_INCOMPATIBLE', 'Search index metadata is missing for a grant.', 'Rebuild the store from raw revisions.');
    }
    if (!assertFtsShape(db, expectedTable)) {
      fail('E_DB_INCOMPATIBLE', 'Search index is missing for a grant.', 'Rebuild the store from raw revisions.');
    }
  }
}

function ensureGrantIndexRow(db, grantId, at) {
  const expectedTable = ftsTableFor(grantId);
  const row = db.prepare('SELECT fts_table, tokenizer_version FROM grant_indexes WHERE grant_id = ?').get(grantId);
  if (row) {
    if (row.fts_table !== expectedTable || row.tokenizer_version !== FTS_TOKENIZER_VERSION) {
      fail('E_DB_INCOMPATIBLE', 'Search index metadata is not supported.', 'Rebuild the store from raw revisions.');
    }
    return;
  }
  db.prepare('INSERT INTO grant_indexes (grant_id, fts_table, tokenizer_version, built_at) VALUES (?, ?, ?, ?)')
    .run(grantId, expectedTable, FTS_TOKENIZER_VERSION, at);
}

export function openStore(options = {}) {
  if (!isPlainRecord(options)) fail('E_BAD_ARGS', 'Store options must be a plain object.', 'Pass store options.');
  const rawConfig = dataProperty(options, 'config').value;
  const config = validateConfig(rawConfig);
  const modeRaw = dataProperty(options, 'mode');
  const mode = modeRaw.present ? modeRaw.value : 'readonly';
  const createRaw = dataProperty(options, 'create');
  const create = createRaw.present ? createRaw.value : false;
  const nowRaw = dataProperty(options, 'now');
  const now = nowRaw.present ? nowRaw.value : Date.now;
  if (mode !== 'readwrite' && mode !== 'readonly') {
    fail('E_BAD_ARGS', 'Store mode must be readwrite or readonly.', 'Choose an explicit mode.');
  }
  if (typeof create !== 'boolean') fail('E_BAD_ARGS', 'create must be a boolean.', 'Pass true or false.');
  if (typeof now !== 'function') fail('E_BAD_ARGS', 'now must be a function.', 'Pass a clock.');
  if (create && mode !== 'readwrite') {
    fail('E_BAD_ARGS', 'Store creation requires readwrite mode.', 'Open with mode readwrite and create true.');
  }
  const pathSpec = resolveStorePath(config);
  const existed = existsSync(pathSpec.path);
  if (!existed && !(create && mode === 'readwrite')) {
    fail('E_DB_UNAVAILABLE', 'Store file is not available.', 'Create the store through the explicit initialization workflow.');
  }
  if (existed) assertPrivatePath(pathSpec, config);
  const prepared = existed ? pathSpec : preparePrivatePath(pathSpec, config);
  const readOnly = mode === 'readonly';
  let db;
  try {
    db = new DatabaseSync(prepared.path, { readOnly, timeout: 5000 });
  } catch (error) {
    asDomainError(error, 'Store file could not be opened.');
  }
  let closed = false;
  let txDepth = 0;
  const configGrants = new Map(config.grants.map((grant) => [grant.grantId, grant]));
  const trustedGrants = config.grants;

  function ensureOpen() {
    if (closed) fail('E_CLOSED', 'Store is closed.', 'Open the store again.');
  }

  function ensureIntegrityTrigger() {
    const trigger = db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name = ?").get(REQUIRED_TRIGGER);
    if (!trigger) fail('E_DB_INCOMPATIBLE', 'Store integrity trigger is missing.', 'Use a store created by this version.');
  }

  function readSchemaAsset() {
    try {
      return readFileSync(SCHEMA_PATH, 'utf8');
    } catch {
      fail('E_DB_UNAVAILABLE', 'Store schema asset is unavailable.', 'Reinstall the package.');
    }
  }

  function applyRuntimePragmas() {
    db.exec('PRAGMA synchronous=FULL');
    db.exec('PRAGMA foreign_keys=ON');
    db.exec('PRAGMA busy_timeout=5000');
  }

  function journalMode() {
    const row = db.prepare('PRAGMA journal_mode').get();
    return row ? Object.values(row)[0] : null;
  }

  function monotonicMilliseconds() {
    return Number(process.hrtime.bigint() / 1000000n);
  }

  function isBusyError(error) {
    const text = sqliteDescription(error);
    return text.includes('busy') || text.includes('locked');
  }

  function enableWal() {
    const deadline = monotonicMilliseconds() + WAL_BUDGET_MS;
    const pause = new Int32Array(new SharedArrayBuffer(4));
    try {
      if (journalMode() === 'wal') return;
      for (;;) {
        const remaining = deadline - monotonicMilliseconds();
        if (remaining <= 0) break;
        db.exec(`PRAGMA busy_timeout=${Math.max(1, Math.min(remaining, 250))}`);
        try {
          const row = db.prepare('PRAGMA journal_mode=WAL').get();
          if (row && Object.values(row)[0] === 'wal') return;
        } catch (error) {
          if (!isBusyError(error)) asDomainError(error, 'Store journal mode could not be set.');
        }
        const backoff = Math.min(deadline - monotonicMilliseconds(), 25);
        if (backoff > 0) Atomics.wait(pause, 0, 0, backoff);
      }
      if (journalMode() === 'wal') return;
      fail('E_DB_UNAVAILABLE', 'Store journal mode could not be set.', 'Retry when other store writers are idle.');
    } finally {
      try {
        db.exec('PRAGMA busy_timeout=5000');
      } catch {}
    }
  }

  function assertCompatibleStore() {
    assertSchemaObject(db);
    assertIntegrityShape(db);
    preflightNamespaces();
    verifyStoredFts(db);
  }

  function insertGrantRow(grant, at) {
    const policy = canonicalJson(grant.policy);
    db.prepare('INSERT INTO grants (grant_id, workspace_id, browser_instance_id, origin_scope, label, policy_json, created_at, expires_at, revoked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)')
      .run(grant.grantId, grant.workspaceId, grant.browserInstanceId, grant.originScope, grant.label, policy, at, grant.policy.expiresAt);
  }

  function floorExpiry(persisted, requested) {
    if (persisted === null) return requested;
    if (requested === null) return persisted;
    return Math.min(persisted, requested);
  }

  function reconcileGrants(at) {
    for (const grant of trustedGrants) {
      let row = db.prepare(GRANT_SELECT).get(grant.grantId);
      if (!row) {
        insertGrantRow(grant, at);
        createFtsTable(db, ftsTableFor(grant.grantId));
        ensureGrantIndexRow(db, grant.grantId, at);
        continue;
      }
      if (
        row.workspace_id !== grant.workspaceId ||
        row.browser_instance_id !== grant.browserInstanceId ||
        row.origin_scope !== grant.originScope
      ) {
        fail('E_GRANT_DENIED', 'Grant namespace does not match the store.', 'Use the original grant namespace or a new grant identifier.');
      }
      if (row.revoked_at === null) {
        db.prepare('UPDATE grants SET label = ?, policy_json = ?, expires_at = ? WHERE grant_id = ?')
          .run(grant.label, canonicalJson(grant.policy), floorExpiry(row.expires_at, grant.policy.expiresAt), grant.grantId);
        row = db.prepare(GRANT_SELECT).get(grant.grantId);
      }
      if (!assertFtsShape(db, ftsTableFor(grant.grantId))) {
        fail('E_DB_INCOMPATIBLE', 'Search index is missing for a grant.', 'Rebuild the store from raw revisions.');
      }
      ensureGrantIndexRow(db, grant.grantId, at);
    }
  }

  function preflightNamespaces() {
    for (const grant of trustedGrants) {
      const row = db.prepare(GRANT_SELECT).get(grant.grantId);
      if (!row) continue;
      if (
        row.workspace_id !== grant.workspaceId ||
        row.browser_instance_id !== grant.browserInstanceId ||
        row.origin_scope !== grant.originScope
      ) {
        fail('E_GRANT_DENIED', 'Grant namespace does not match the store.', 'Use the original grant namespace or a new grant identifier.');
      }
    }
  }

  function seedInsideLock(schema) {
    db.exec(`PRAGMA application_id=${APPLICATION_ID}`);
    db.exec(`PRAGMA user_version=${SCHEMA_VERSION}`);
    db.exec(schema);
    assertSchemaObject(db);
    assertIntegrityShape(db);
    ensureIntegrityTrigger();
    const at = readClock(now);
    for (const grant of trustedGrants) {
      insertGrantRow(grant, at);
      createFtsTable(db, ftsTableFor(grant.grantId));
      ensureGrantIndexRow(db, grant.grantId, at);
    }
    verifyStoredFts(db);
  }

  function createIfEmpty(schema) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const state = schemaState(db);
      if (state.objects > 0) {
        if (
          state.applicationId !== APPLICATION_ID ||
          state.userVersion !== SCHEMA_VERSION ||
          state.schemaId !== SCHEMA_ID
        ) {
          fail('E_DB_INCOMPATIBLE', 'Store schema is not supported.', 'Use a store created by this version.');
        }
        assertCompatibleStore();
        db.exec('COMMIT');
        return false;
      }
      if (state.applicationId !== 0 || state.userVersion !== 0) {
        fail('E_DB_INCOMPATIBLE', 'Store schema is not provably empty.', 'Use a store created by this version.');
      }
      seedInsideLock(schema);
      db.exec('COMMIT');
      return true;
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {}
      throw error;
    }
  }

  function initialize() {
    try {
      const state = schemaState(db);
      const empty = state.objects === 0 && state.applicationId === 0 && state.userVersion === 0;
      if (!empty) {
        assertCompatibleStore();
        if (readOnly) return;
        applyRuntimePragmas();
        enableWal();
        db.exec('BEGIN IMMEDIATE');
        try {
          reconcileGrants(readClock(now));
          db.exec('COMMIT');
        } catch (error) {
          try {
            db.exec('ROLLBACK');
          } catch {}
          throw error;
        }
        return;
      }
      if (!create || mode !== 'readwrite') {
        if (!existed) fail('E_DB_UNAVAILABLE', 'Store file is not available.', 'Create the store through the explicit initialization workflow.');
        fail('E_DB_INCOMPATIBLE', 'Store schema is missing.', 'Use a store created by this version.');
      }
      applyRuntimePragmas();
      if (createIfEmpty(readSchemaAsset())) {
        enableWal();
        if (process.platform !== 'win32') chmodSync(prepared.path, 0o600);
      }
    } catch (error) {
      try {
        db.close();
      } catch {}
      closed = true;
      if (error && typeof error.code === 'string' && error.code.startsWith('E_')) throw error;
      asDomainError(error, 'Store could not be initialized.');
    }
  }

  function tx(fn) {
    ensureOpen();
    if (readOnly) fail('E_READONLY', 'Store is open read-only.', 'Open with mode readwrite.');
    if (typeof fn !== 'function') fail('E_BAD_ARGS', 'Transaction callback must be a function.', 'Pass a function.');
    const savepoint = `wm04_sp_${txDepth}`;
    const outermost = txDepth === 0;
    try {
      if (outermost) db.exec('BEGIN IMMEDIATE');
      else db.exec(`SAVEPOINT ${savepoint}`);
      txDepth += 1;
      const result = fn();
      if (result !== null && typeof result === 'object' && typeof result.then === 'function') {
        fail('E_BAD_ARGS', 'Transaction callback must be synchronous.', 'Move asynchronous work outside the transaction.');
      }
      txDepth -= 1;
      if (outermost) db.exec('COMMIT');
      else db.exec(`RELEASE ${savepoint}`);
      return result;
    } catch (error) {
      txDepth = Math.max(0, txDepth - 1);
      try {
        if (outermost) db.exec('ROLLBACK');
        else db.exec(`ROLLBACK TO ${savepoint}`);
      } catch {}
      if (error && typeof error.code === 'string' && error.code.startsWith('E_')) throw error;
      asDomainError(error, 'Store transaction failed.');
    }
  }

  function grantRow(grantId) {
    try {
      return db.prepare(GRANT_SELECT).get(grantId) ?? null;
    } catch (error) {
      asDomainError(error, 'Grant state is not readable.');
    }
  }

  function grantState(grant, at) {
    const row = grantRow(grant.grantId);
    if (!row) return { state: 'missing', row: null };
    if (row.revoked_at !== null) return { state: 'revoked', row };
    const persistedExpiry = row.expires_at;
    const configExpiry = grant.policy.expiresAt;
    const effective = persistedExpiry === null
      ? configExpiry
      : configExpiry === null
        ? persistedExpiry
        : Math.min(persistedExpiry, configExpiry);
    if (effective !== null && effective <= at) return { state: 'expired', row };
    return { state: 'active', row };
  }

  function assertGrant(grant, at) {
    const status = grantState(grant, at);
    if (status.state === 'missing') fail('E_GRANT_DENIED', 'Grant is not authorized for this store.', 'Ask the host to configure this grant.');
    if (status.state === 'revoked') fail('E_GRANT_REVOKED', 'Grant is revoked.', 'Use a new grant identifier issued by the host.');
    if (status.state === 'expired') fail('E_GRANT_EXPIRED', 'Grant is expired.', 'Ask the host to issue a new grant.');
    return status.row;
  }

  function transactionQuota() {
    if (readOnly) return;
    const pageCount = db.prepare('PRAGMA page_count').get().page_count;
    const pageSize = db.prepare('PRAGMA page_size').get().page_size;
    if (pageCount * pageSize > config.persistence.maxStoreBytes) {
      fail('E_QUOTA', 'Store size exceeds the configured limit.', 'Prune expired data or raise the store limit.');
    }
  }

  function checkTombstones(grantId, captureId, revisionId) {
    const checks = [
      ['capture', captureTombstoneHash(captureId)],
      ['grant', grantTombstoneHash(grantId)],
    ];
    if (revisionId) checks.push(['expiry', expiryTombstoneHash(revisionId)]);
    for (const [kind, hash] of checks) {
      const row = db.prepare('SELECT 1 AS hit FROM tombstones WHERE grant_id = ? AND kind = ? AND target_hash = ? LIMIT 1')
        .get(grantId, kind, hash);
      if (row) fail('E_GRANT_DENIED', 'Capture is not available for this grant.', 'Use a different capture.');
    }
  }

  function tombstoneState(grantId) {
    const rows = db.prepare('SELECT kind, target_hash FROM tombstones WHERE grant_id = ?').all(grantId);
    const capture = new Set();
    const expiry = new Set();
    let grantBlocked = false;
    for (const row of rows) {
      if (row.kind === 'grant') grantBlocked = true;
      else if (row.kind === 'capture') capture.add(row.target_hash);
      else if (row.kind === 'expiry') expiry.add(row.target_hash);
    }
    return { grantBlocked, capture, expiry };
  }

  function expiresFrom(receivedAt, retentionDays) {
    const retentionMs = retentionDays * DAY_MS;
    const expiresAt = receivedAt + retentionMs;
    return Number.isSafeInteger(expiresAt) ? expiresAt : Number.MAX_SAFE_INTEGER;
  }

  function ingestFor(grantId) {
    const grant = configGrants.get(grantId);
    const frozenGrant = grant;

    function assertAccess(operation) {
      ensureOpen();
      if (operation !== 'read' && operation !== 'ingest' && operation !== 'export' && operation !== 'status') {
        fail('E_BAD_ARGS', 'Access operation is not supported.', 'Use read, ingest, export, or status.');
      }
      const at = readClock(now);
      assertGrant(grant, at);
      if (operation === 'ingest' && grant.policy.allowIngest !== true) {
        fail('E_GRANT_DENIED', 'Grant does not allow ingest.', 'Ask the host to authorize ingest.');
      }
      if (operation === 'read' && grant.policy.allowRead !== true) {
        fail('E_GRANT_DENIED', 'Grant does not allow reads.', 'Ask the host to authorize reads.');
      }
      if (operation === 'export' && grant.policy.allowExport !== true) {
        fail('E_GRANT_DENIED', 'Grant does not allow export.', 'Ask the host to authorize export.');
      }
      return grant;
    }

    function ingest(input) {
      assertAccess('ingest');
      const normalized = normalizeIngest(input);
      const sourceOrigin = new URL(normalized.sourceUrl).origin;
      if (sourceOrigin !== grant.originScope) {
        fail('E_GRANT_DENIED', 'Source URL is outside the grant origin.', 'Capture only pages inside the configured origin.');
      }
      const textSha256 = sha256Hex(normalized.text);
      const captureId = normalized.suppliedCaptureId ?? `c_${sha256Hex(canonicalJson([grantId, normalized.sourceUrl, textSha256]))}`;
      const revisionId = `r_${sha256Hex(canonicalJson([grantId, captureId, textSha256]))}`;
      const revisionLabel = normalized.revisionLabel ?? `sha256:${textSha256}`;
      return tx(() => {
        assertAccess('ingest');
        const at = readClock(now);
        checkTombstones(grantId, captureId, revisionId);
        const captureRow = db.prepare('SELECT capture_id, source_url, latest_revision_id, first_observed_at, state, bytes FROM captures WHERE grant_id = ? AND capture_id = ?')
          .get(grantId, captureId);
        if (captureRow) {
          if (captureRow.state !== 'active') {
            fail('E_GRANT_DENIED', 'Capture is not available for this grant.', 'Use a different capture.');
          }
          if (captureRow.source_url !== normalized.sourceUrl) {
            fail('E_GRANT_DENIED', 'Capture identifier maps to a different source URL.', 'Use a new capture identifier.');
          }
        }
        const existingRevision = db.prepare(`SELECT ${REVISION_COLUMNS} FROM raw_revisions r JOIN captures c ON c.grant_id = r.grant_id AND c.capture_id = r.capture_id WHERE r.grant_id = ? AND r.revision_id = ?`)
          .get(grantId, revisionId);
        if (existingRevision) {
          if (existingRevision.text_sha256 !== textSha256) {
            fail('E_REVISION_CONFLICT', 'Revision identifier maps to different text.', 'Use a new capture or revision identity.');
          }
          if (existingRevision.expires_at <= at) {
            fail('E_GRANT_DENIED', 'Revision is not available for this grant.', 'Capture the page again to create a new record.');
          }
          return Object.freeze({
            grantId,
            captureId,
            revisionId,
            duplicate: true,
            textSha256,
            bytes: existingRevision.bytes,
            observedAt: existingRevision.observed_at,
            receivedAt: existingRevision.received_at,
            expiresAt: existingRevision.expires_at,
          });
        }
        const labelRow = db.prepare('SELECT revision_id, text_sha256 FROM raw_revisions WHERE grant_id = ? AND capture_id = ? AND revision_label = ?')
          .get(grantId, captureId, revisionLabel);
        if (labelRow && labelRow.text_sha256 !== textSha256) {
          fail('E_REVISION_CONFLICT', 'Revision label already maps to different text.', 'Use a new revision label.');
        }
        if (!captureRow) {
          const captureCount = db.prepare("SELECT COUNT(*) AS total FROM captures WHERE grant_id = ? AND state = 'active'").get(grantId).total;
          if (captureCount >= grant.policy.maxCaptures) {
            fail('E_QUOTA', 'Grant capture limit is reached.', 'Forget captures or raise the grant limit.');
          }
        }
        const usedBytes = db.prepare('SELECT COALESCE(SUM(bytes), 0) AS total FROM raw_revisions WHERE grant_id = ?').get(grantId).total;
        if (!Number.isSafeInteger(usedBytes) || normalized.bytes > grant.policy.maxBytes - usedBytes) {
          fail('E_QUOTA', 'Grant byte limit is reached.', 'Forget data or raise the grant limit.');
        }
        const expiresAt = expiresFrom(at, grant.policy.retentionDays);
        const provenanceJson = canonicalJson(normalized.provenance ?? { sourceKind: 'caller-supplied-text' });
        if (!captureRow) {
          db.prepare('INSERT INTO captures (grant_id, capture_id, source_url, latest_revision_id, first_observed_at, state, bytes) VALUES (?, ?, ?, NULL, ?, ?, 0)')
            .run(grantId, captureId, normalized.sourceUrl, normalized.observedAt, 'active');
        }
        db.prepare('INSERT INTO raw_revisions (grant_id, revision_id, capture_id, revision_label, text, text_sha256, bytes, observed_at, received_at, expires_at, coverage, extraction_scope, extractor_version, provenance_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(grantId, revisionId, captureId, revisionLabel, normalized.text, textSha256, normalized.bytes, normalized.observedAt, at, expiresAt, normalized.coverage, normalized.extractionScope, normalized.extractorVersion, provenanceJson);
        const latest = db.prepare('SELECT revision_id FROM raw_revisions WHERE grant_id = ? AND capture_id = ? ORDER BY received_at DESC, revision_id DESC LIMIT 1')
          .get(grantId, captureId);
        const totals = db.prepare('SELECT COUNT(*) AS revisions, COALESCE(SUM(bytes), 0) AS bytes FROM raw_revisions WHERE grant_id = ? AND capture_id = ?')
          .get(grantId, captureId);
        db.prepare('UPDATE captures SET latest_revision_id = ?, bytes = ? WHERE grant_id = ? AND capture_id = ?')
          .run(latest.revision_id, totals.bytes, grantId, captureId);
        transactionQuota();
        return Object.freeze({
          grantId,
          captureId,
          revisionId,
          duplicate: false,
          textSha256,
          bytes: normalized.bytes,
          observedAt: normalized.observedAt,
          receivedAt: at,
          expiresAt,
        });
      });
    }

    function reader() {
      assertAccess('read');
      const trustedContext = Object.freeze({
        grantId: grant.grantId,
        grant: frozenGrant,
        namespace: Object.freeze({
          workspaceId: grant.workspaceId,
          browserInstanceId: grant.browserInstanceId,
          originScope: grant.originScope,
        }),
        readOnly,
      });
      function assertReadable() {
        assertAccess('read');
        const at = readClock(now);
        verifyGrantRow();
        return at;
      }
      function verifyGrantRow() {
        if (!grantRow(grantId)) {
          fail('E_GRANT_DENIED', 'Grant is not authorized for this store.', 'Ask the host to configure this grant.');
        }
      }
      function isBlocked(captureId, revisionId) {
        const checks = [['grant', grantTombstoneHash(grantId)]];
        if (captureId !== null) checks.push(['capture', captureTombstoneHash(captureId)]);
        if (revisionId !== null) checks.push(['expiry', expiryTombstoneHash(revisionId)]);
        for (const [kind, hash] of checks) {
          const hit = db.prepare('SELECT 1 AS hit FROM tombstones WHERE grant_id = ? AND kind = ? AND target_hash = ? LIMIT 1')
            .get(grantId, kind, hash);
          if (hit) return true;
        }
        return false;
      }
      function getRevision(revisionId) {
        const at = assertReadable();
        if (typeof revisionId !== 'string' || revisionId.length === 0 || revisionId.length > MAX_ID) {
          fail('E_BAD_ARGS', 'revisionId is outside the allowed range.', 'Pass a stored revision identifier.');
        }
        const row = db.prepare(`SELECT ${REVISION_COLUMNS} FROM raw_revisions r JOIN captures c ON c.grant_id = r.grant_id AND c.capture_id = r.capture_id WHERE r.grant_id = ? AND r.revision_id = ? AND c.state = 'active'`)
          .get(grantId, revisionId);
        if (!row || row.expires_at <= at) return null;
        if (isBlocked(row.capture_id, row.revision_id)) return null;
        return toRevision(row);
      }
      function getCapture(captureId) {
        const at = assertReadable();
        if (typeof captureId !== 'string' || captureId.length === 0 || captureId.length > MAX_ID) {
          fail('E_BAD_ARGS', 'captureId is outside the allowed range.', 'Pass a stored capture identifier.');
        }
        const row = db.prepare('SELECT grant_id, capture_id, source_url, latest_revision_id, first_observed_at, state, bytes FROM captures WHERE grant_id = ? AND capture_id = ?')
          .get(grantId, captureId);
        if (!row || row.state !== 'active' || row.latest_revision_id === null) return null;
        if (isBlocked(row.capture_id, row.latest_revision_id)) return null;
        const revision = db.prepare('SELECT expires_at FROM raw_revisions WHERE grant_id = ? AND capture_id = ? AND revision_id = ?')
          .get(grantId, captureId, row.latest_revision_id);
        if (!revision || revision.expires_at <= at) return null;
        return Object.freeze({
          grantId: row.grant_id,
          captureId: row.capture_id,
          sourceUrl: row.source_url,
          latestRevisionId: row.latest_revision_id,
          firstObservedAt: row.first_observed_at,
          state: row.state,
          bytes: row.bytes,
        });
      }
      function getChunk(chunkId) {
        const at = assertReadable();
        if (typeof chunkId !== 'string' || chunkId.length === 0 || chunkId.length > MAX_ID) {
          fail('E_BAD_ARGS', 'chunkId is outside the allowed range.', 'Pass a stored chunk identifier.');
        }
        const row = db.prepare(`SELECT chunks.*, raw_revisions.expires_at AS revision_expires_at FROM chunks JOIN raw_revisions ON raw_revisions.grant_id = chunks.grant_id AND raw_revisions.revision_id = chunks.revision_id AND raw_revisions.capture_id = chunks.capture_id JOIN captures ON captures.grant_id = raw_revisions.grant_id AND captures.capture_id = raw_revisions.capture_id WHERE chunks.grant_id = ? AND chunks.chunk_id = ? AND captures.state = 'active'`)
          .get(grantId, chunkId);
        if (!row || row.revision_expires_at <= at) return null;
        if (isBlocked(row.capture_id, row.revision_id)) return null;
        return toChunk(row);
      }
      function context() {
        assertAccess('read');
        return trustedContext;
      }
      function status() {
        return statusFor();
      }
      function internal() {
        return internalFor();
      }
      return Object.freeze({ getCapture, getRevision, getChunk, context, status, internal });
    }

    function countsFor(at) {
      const blocked = tombstoneState(grantId);
      if (blocked.grantBlocked) return { captures: 0, revisions: 0, chunks: 0, links: 0, bytes: 0 };
      const rows = db.prepare("SELECT c.capture_id, r.revision_id, r.bytes FROM raw_revisions r JOIN captures c ON c.grant_id = r.grant_id AND c.capture_id = r.capture_id WHERE r.grant_id = ? AND c.state = 'active' AND r.expires_at > ?")
        .all(grantId, at);
      const visible = rows.filter((row) => !blocked.capture.has(captureTombstoneHash(row.capture_id))
        && !blocked.expiry.has(expiryTombstoneHash(row.revision_id)));
      const captures = new Set(visible.map((row) => row.capture_id)).size;
      const revisions = visible.length;
      const bytes = visible.reduce((total, row) => total + row.bytes, 0);
      const hiddenChunks = db.prepare("SELECT chunks.chunk_id, raw_revisions.revision_id, raw_revisions.capture_id FROM chunks JOIN raw_revisions ON raw_revisions.grant_id = chunks.grant_id AND raw_revisions.revision_id = chunks.revision_id AND raw_revisions.capture_id = chunks.capture_id JOIN captures ON captures.grant_id = raw_revisions.grant_id AND captures.capture_id = raw_revisions.capture_id WHERE chunks.grant_id = ? AND captures.state = 'active' AND raw_revisions.expires_at > ?")
        .all(grantId, at);
      const chunks = hiddenChunks.filter((row) => !blocked.capture.has(captureTombstoneHash(row.capture_id))
        && !blocked.expiry.has(expiryTombstoneHash(row.revision_id))).length;
      const hiddenLinks = db.prepare("SELECT links.link_id, raw_revisions.revision_id, raw_revisions.capture_id FROM links JOIN raw_revisions ON raw_revisions.grant_id = links.grant_id AND raw_revisions.revision_id = links.source_revision_id AND raw_revisions.capture_id = links.capture_id JOIN captures ON captures.grant_id = raw_revisions.grant_id AND captures.capture_id = raw_revisions.capture_id WHERE links.grant_id = ? AND captures.state = 'active' AND raw_revisions.expires_at > ?")
        .all(grantId, at);
      const links = hiddenLinks.filter((row) => !blocked.capture.has(captureTombstoneHash(row.capture_id))
        && !blocked.expiry.has(expiryTombstoneHash(row.revision_id))).length;
      return { captures, revisions, chunks, links, bytes };
    }

    function statusFor() {
      ensureOpen();
      const at = readClock(now);
      const state = grantState(grant, at);
      const row = state.row;
      const counts = row ? countsFor(at) : { captures: 0, revisions: 0, chunks: 0, links: 0, bytes: 0 };
      const tombstones = row
        ? db.prepare('SELECT COUNT(*) AS total FROM tombstones WHERE grant_id = ?').get(grantId).total
        : 0;
      return Object.freeze({
        grantId: grant.grantId,
        workspaceId: grant.workspaceId,
        browserInstanceId: grant.browserInstanceId,
        originScope: grant.originScope,
        label: grant.label,
        state: state.state === 'missing' ? 'denied' : state.state,
        active: state.state === 'active',
        readOnly,
        schemaVersion: SCHEMA_VERSION,
        applicationId: APPLICATION_ID,
        createdAt: row ? row.created_at : null,
        expiresAt: row ? row.expires_at : null,
        revokedAt: row ? row.revoked_at : null,
        policy: grant.policy,
        retentionDays: grant.policy.retentionDays,
        counts,
        limits: {
          maxCaptures: grant.policy.maxCaptures,
          maxBytes: grant.policy.maxBytes,
          maxStoreBytes: config.persistence.maxStoreBytes,
        },
        tombstones,
      });
    }

    function internalFor() {
      ensureOpen();
      return Object.freeze({
        db,
        ftsTable: ftsTableFor(grantId),
        tx,
        now,
        grantId: grant.grantId,
        grant: frozenGrant,
        assertAccess,
        checkQuota: transactionQuota,
        readOnly,
      });
    }

    return Object.freeze({ ingest, reader, status: statusFor, internal: internalFor });
  }

  function bind(grantId) {
    ensureOpen();
    if (typeof grantId !== 'string' || grantId.length === 0) {
      fail('E_BAD_ARGS', 'grantId must be a non-empty string.', 'Pass a configured grant identifier.');
    }
    if (!configGrants.has(grantId)) fail('E_GRANT_DENIED', 'Grant is not configured.', 'Ask the host to configure this grant.');
    return ingestFor(grantId);
  }

  function close() {
    if (closed) return;
    closed = true;
    try {
      db.close();
    } catch (error) {
      asDomainError(error, 'Store could not be closed.');
    }
  }

  function verify() {
    ensureOpen();
    assertSchemaObject(db);
    assertIntegrityShape(db);
    ensureIntegrityTrigger();
    verifyStoredFts(db);
    let integrity;
    try {
      const check = db.prepare('PRAGMA quick_check').get();
      integrity = check ? Object.values(check)[0] : 'unknown';
    } catch (error) {
      asDomainError(error, 'Store verification failed.');
    }
    const rows = db.prepare('SELECT grant_id, revoked_at FROM grants ORDER BY grant_id').all();
    const grants = rows.map((row) => Object.freeze({
      grantId: row.grant_id,
      state: row.revoked_at === null ? 'active' : 'revoked',
    }));
    return Object.freeze({
      ok: integrity === 'ok',
      applicationId: APPLICATION_ID,
      schemaVersion: SCHEMA_VERSION,
      integrity,
      grants: Object.freeze(grants),
    });
  }

  initialize();
  return Object.freeze({ bind, close, verify });
}
