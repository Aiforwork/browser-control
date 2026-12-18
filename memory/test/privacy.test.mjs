import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

import { openStore } from '../src/store.mjs';
import { canonicalJson, sha256Hex } from '../src/text.mjs';
import { forgetCapture, pruneExpired, reconcileLedger, revokeGrant, verifyStore } from '../src/privacy.mjs';

const CLOCK = 1700000000000;
const ORIGIN = 'https://example.com';
const DAY = 86400000;
const FIXTURE_PREFIX = 'wm05-privacy-';
const FTS_INSERT = (table) => `INSERT INTO "${table}" (search_text, chunk_id, revision_id, capture_id) VALUES (?, ?, ?, ?)`;
const CHUNK_INSERT = 'INSERT INTO chunks (grant_id, revision_id, capture_id, chunk_id, ordinal, start_offset, end_offset, offset_unit, chunker_version, text, text_sha256, search_text, heading_path, block_kind) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';
const LINK_INSERT = 'INSERT INTO links (grant_id, link_id, source_revision_id, capture_id, target_url, target_origin, anchor_text, start_offset, end_offset, offset_unit, kind, extractor_version, observed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';
const RAW_INSERT = 'INSERT INTO raw_revisions (grant_id, revision_id, capture_id, revision_label, text, text_sha256, bytes, observed_at, received_at, expires_at, coverage, extraction_scope, extractor_version, provenance_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';

const code = (expected) => (error) => {
  assert.equal(error.code, expected, error.stack);
  return true;
};

const grant = (over = {}) => ({
  grantId: 'g1',
  workspaceId: 'ws1',
  browserInstanceId: 'br1',
  originScope: ORIGIN,
  label: 'Main',
  allowRead: true,
  allowIngest: true,
  allowExport: false,
  retentionDays: 30,
  maxCaptures: 100,
  maxBytes: 1048576,
  expiresAt: null,
  ...over,
});

const makeConfig = (path, over = {}) => ({
  version: 1,
  persistence: {
    enabled: true,
    path,
    allowCustomPath: true,
    plaintextConsent: { accepted: true, version: 1, acceptedAt: 1 },
    maxStoreBytes: 16777216,
    ...(over.persistence ?? {}),
  },
  mcp: { grantId: 'g1' },
  grants: over.grants ?? [grant(), grant({ grantId: 'g2', workspaceId: 'ws2', browserInstanceId: 'br2', label: 'Second' })],
});

function input(over = {}) {
  return {
    text: 'alpha',
    sourceUrl: `${ORIGIN}/page`,
    observedAt: CLOCK,
    coverage: 'completeWithinScope',
    extractionScope: 'main-frame-loaded-text',
    ...over,
  };
}

function assertOwnedTempDir(dir) {
  const root = resolve(tmpdir());
  const target = resolve(dir);
  assert.equal(target.startsWith(root + sep), true, `temp path escaped the system temp root: ${target}`);
  assert.equal(basename(target).startsWith(FIXTURE_PREFIX), true, `unexpected temp dir name: ${target}`);
}

function fixture(over = {}) {
  const dir = mkdtempSync(join(tmpdir(), FIXTURE_PREFIX));
  const path = join(dir, 'memory.sqlite3');
  const clock = { value: CLOCK };
  const opened = [];
  const f = {
    dir,
    path,
    clock,
    config: makeConfig(path, over),
    track(store) {
      opened.push(store);
      return store;
    },
    cleanup() {
      for (const store of opened) {
        try {
          store.close();
        } catch {}
      }
      assertOwnedTempDir(dir);
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
    },
  };
  return f;
}

function openRw(f, options = {}) {
  const store = openStore({
    config: options.config ?? f.config,
    mode: 'readwrite',
    create: options.create ?? true,
    now: options.now ?? (() => f.clock.value),
  });
  return f.track(store);
}

let idSeq = 0;
function nextId(prefix) {
  idSeq += 1;
  return `${prefix}-${idSeq}`;
}

function insertDerived(internal, { captureId, revisionId, text }) {
  const grantId = internal.grantId;
  const chunkId = nextId('ch');
  const linkId = nextId('lk');
  internal.db.prepare(CHUNK_INSERT)
    .run(grantId, revisionId, captureId, chunkId, 0, 0, text.length, 'utf16-code-unit', 'wm06-chunk-v1', text, sha256Hex(text), text, '', 'paragraph');
  internal.db.prepare(LINK_INSERT)
    .run(grantId, linkId, revisionId, captureId, `${ORIGIN}/target-${linkId}`, ORIGIN, 'target', 0, 6, 'utf16-code-unit', 'markdown', 'wm06-chunk-v1', CLOCK);
  internal.db.prepare(FTS_INSERT(internal.ftsTable)).run(text, chunkId, revisionId, captureId);
  return { chunkId, linkId };
}

function seedCapture(bound, { captureId, text = 'alpha', label }) {
  const internal = bound.internal();
  const result = bound.ingest(input({ captureId, text, revisionLabel: label ?? nextId('label') }));
  const derived = insertDerived(internal, { captureId, revisionId: result.revisionId, text });
  return { ...result, ...derived, table: internal.ftsTable };
}

function insertRaw(internal, { captureId, revisionId, text, receivedAt, expiresAt, label }) {
  internal.db.prepare(RAW_INSERT)
    .run(internal.grantId, revisionId, captureId, label, text, sha256Hex(text), Buffer.byteLength(text, 'utf8'), CLOCK, receivedAt, expiresAt, 'completeWithinScope', 'main-frame-loaded-text', 'wm04-store-v1', '{"sourceKind":"caller-supplied-text"}');
}

function captureRowCount(db, table, grantId, captureId) {
  return {
    captures: db.prepare('SELECT COUNT(*) AS total FROM captures WHERE grant_id = ? AND capture_id = ?').get(grantId, captureId).total,
    raw: db.prepare('SELECT COUNT(*) AS total FROM raw_revisions WHERE grant_id = ? AND capture_id = ?').get(grantId, captureId).total,
    chunks: db.prepare('SELECT COUNT(*) AS total FROM chunks WHERE grant_id = ? AND capture_id = ?').get(grantId, captureId).total,
    links: db.prepare('SELECT COUNT(*) AS total FROM links WHERE grant_id = ? AND capture_id = ?').get(grantId, captureId).total,
    fts: db.prepare(`SELECT COUNT(*) AS total FROM "${table}" WHERE capture_id = ?`).get(captureId).total,
  };
}

function snapshotGrant(db, table, grantId) {
  return {
    captures: db.prepare('SELECT grant_id, capture_id, source_url, latest_revision_id, first_observed_at, state, bytes FROM captures WHERE grant_id = ? ORDER BY capture_id').all(grantId),
    raw: db.prepare('SELECT grant_id, revision_id, capture_id, revision_label, text, text_sha256, bytes, observed_at, received_at, expires_at, coverage, extraction_scope, extractor_version, provenance_json FROM raw_revisions WHERE grant_id = ? ORDER BY revision_id').all(grantId),
    chunks: db.prepare('SELECT grant_id, revision_id, capture_id, chunk_id, ordinal, text FROM chunks WHERE grant_id = ? ORDER BY chunk_id').all(grantId),
    links: db.prepare('SELECT grant_id, link_id, source_revision_id, capture_id, target_url FROM links WHERE grant_id = ? ORDER BY link_id').all(grantId),
    fts: db.prepare(`SELECT chunk_id, revision_id, capture_id FROM "${table}" ORDER BY chunk_id`).all(),
  };
}

function ledger(db) {
  const state = db.prepare('SELECT last_seq, last_hash FROM ledger_state WHERE id = 1').get();
  return {
    state: { ...state },
    tombstones: db.prepare('SELECT * FROM tombstones ORDER BY ledger_seq ASC').all().map((row) => ({ ...row })),
  };
}

function expectedTombstoneId(grantId, kind, targetHash) {
  return `t_${sha256Hex(canonicalJson([grantId, kind, targetHash]))}`;
}

function expectedChainHash(row) {
  return createHash('sha256').update(canonicalJson({
    schemaVersion: 1,
    tombstoneId: row.tombstone_id,
    grantId: row.grant_id,
    kind: row.kind,
    targetHash: row.target_hash,
    reasonCode: row.reason_code,
    reasonText: '',
    createdAt: row.created_at,
    priorCountsJson: row.prior_counts_json,
    ledgerSeq: row.ledger_seq,
    prevHash: row.prev_hash,
  }), 'utf8').digest('hex');
}

function assertChain(db) {
  const actual = ledger(db);
  let previous = '';
  actual.tombstones.forEach((row, index) => {
    assert.equal(row.ledger_seq, index + 1);
    assert.equal(row.prev_hash, previous);
    assert.equal(row.tombstone_id, expectedTombstoneId(row.grant_id, row.kind, row.target_hash));
    assert.equal(row.reason_text, '');
    assert.equal(row.schema_version, 1);
    assert.equal(row.chain_hash, expectedChainHash(row));
    previous = row.chain_hash;
  });
  assert.equal(actual.state.last_seq, actual.tombstones.length);
  assert.equal(actual.state.last_hash, previous);
}

function assertNoSecrets(value, secrets) {
  const text = JSON.stringify(value);
  for (const secret of secrets) assert.equal(text.includes(secret), false, `leaked ${secret}`);
}

function fileHash(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function wrapperWith(internal, over) {
  return { internal: () => ({ ...internal, ...over }) };
}

test('forgetCapture removes FTS before cascade, purges derived rows, marks the capture and appends an exact tombstone', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    const seeded = seedCapture(bound, { captureId: 'c1', text: 'alpha' });
    const db = bound.internal().db;
    const reader = bound.reader();
    assert.ok(reader.getCapture('c1'));
    assert.ok(reader.getRevision(seeded.revisionId));
    assert.ok(reader.getChunk(seeded.chunkId));

    const result = forgetCapture(bound, 'c1', { reason: 'user-request' });

    assert.equal(result.appended, true);
    assert.equal(result.captureFound, true);
    assert.equal(result.targetHash, sha256Hex('c1'));
    assert.equal(result.removed.revisions, 1);
    assert.equal(result.removed.chunks, 1);
    assert.equal(result.removed.links, 1);
    assert.equal(result.removed.ftsRows, 1);
    assert.deepEqual(captureRowCount(db, seeded.table, 'g1', 'c1'), { captures: 1, raw: 0, chunks: 0, links: 0, fts: 0 });
    const capture = db.prepare('SELECT state, latest_revision_id, bytes FROM captures WHERE grant_id = ? AND capture_id = ?').get('g1', 'c1');
    assert.deepEqual({ ...capture }, { state: 'forgotten', latest_revision_id: null, bytes: 0 });
    assert.equal(reader.getCapture('c1'), null);
    assert.equal(reader.getRevision(seeded.revisionId), null);
    assert.equal(reader.getChunk(seeded.chunkId), null);

    const rows = ledger(db).tombstones;
    assert.equal(rows.length, 1);
    assert.deepEqual({
      grant_id: rows[0].grant_id,
      kind: rows[0].kind,
      target_hash: rows[0].target_hash,
      reason_code: rows[0].reason_code,
      reason_text: rows[0].reason_text,
      created_at: rows[0].created_at,
      prior_counts_json: rows[0].prior_counts_json,
      ledger_seq: rows[0].ledger_seq,
      prev_hash: rows[0].prev_hash,
    }, {
      grant_id: 'g1',
      kind: 'capture',
      target_hash: sha256Hex('c1'),
      reason_code: 'user-request',
      reason_text: '',
      created_at: CLOCK,
      prior_counts_json: '{"bytes":5,"captures":1,"chunks":1,"ftsRows":1,"links":1,"revisions":1}',
      ledger_seq: 1,
      prev_hash: '',
    });
    assertChain(db);
    assert.deepEqual(verifyStore(store), { ok: true, tombstones: 1, ledgerSeq: 1, ledgerHash: rows[0].chain_hash });
    assert.equal(store.verify().ok, true);
    store.close();
  } finally {
    f.cleanup();
  }
});

test('forgetCapture is idempotent for the same id and tombstones unknown captures with honest zero counts', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    seedCapture(bound, { captureId: 'c1' });
    const db = bound.internal().db;
    const first = forgetCapture(bound, 'c1');
    const chainAfterFirst = ledger(db);
    const second = forgetCapture(bound, 'c1', { reason: 'retention', now: CLOCK + 5 });
    assert.equal(second.appended, false);
    assert.equal(second.removed.revisions, 0);
    assert.equal(second.capturesMarkedForgotten, 0);
    assert.deepEqual(ledger(db), chainAfterFirst);
    assert.equal(second.ledgerSeq, first.ledgerSeq);

    const unknown = forgetCapture(bound, 'c-never-seen');
    assert.equal(unknown.appended, true);
    assert.equal(unknown.captureFound, false);
    assert.deepEqual(unknown.removed, { revisions: 0, chunks: 0, links: 0, ftsRows: 0 });
    assert.deepEqual(ledger(db).tombstones[1].prior_counts_json, '{"bytes":0,"captures":0,"chunks":0,"ftsRows":0,"links":0,"revisions":0}');
    assert.throws(() => bound.ingest(input({ captureId: 'c-never-seen' })), code('E_GRANT_DENIED'));
    assert.throws(() => bound.ingest(input({ captureId: 'c1' })), code('E_GRANT_DENIED'));
    assertChain(db);
    store.close();
  } finally {
    f.cleanup();
  }
});

test('forgetCapture is grant-scoped and preserves other captures and grants exactly', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const g1 = store.bind('g1');
    const g2 = store.bind('g2');
    seedCapture(g1, { captureId: 'shared', text: 'alpha' });
    seedCapture(g1, { captureId: 'c2', text: 'beta' });
    seedCapture(g2, { captureId: 'shared', text: 'gamma' });
    const g2Before = snapshotGrant(g2.internal().db, g2.internal().ftsTable, 'g2');
    const c2Before = captureRowCount(g1.internal().db, g1.internal().ftsTable, 'g1', 'c2');

    forgetCapture(g1, 'shared');

    const db = g1.internal().db;
    assert.deepEqual(snapshotGrant(db, g2.internal().ftsTable, 'g2'), g2Before);
    assert.deepEqual(captureRowCount(db, g1.internal().ftsTable, 'g1', 'c2'), c2Before);
    assert.equal(g2.reader().getCapture('shared').captureId, 'shared');
    assert.equal(g2.reader().getRevision(g2Before.raw[0].revision_id).text, 'gamma');
    assert.equal(ledger(db).tombstones.length, 1);
    assert.equal(ledger(db).tombstones[0].grant_id, 'g1');

    const regrown = g2.ingest(input({ captureId: 'shared', text: 'gamma two', revisionLabel: 'second' }));
    assert.equal(regrown.duplicate, false);
    assert.equal(g2.reader().getRevision(regrown.revisionId).text, 'gamma two');
    assertChain(db);
    store.close();
  } finally {
    f.cleanup();
  }
});

test('revokeGrant purges its own data, persists revoked_at across reopen and preserves the other grant', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const g1 = store.bind('g1');
    const g2 = store.bind('g2');
    seedCapture(g1, { captureId: 'c1', text: 'alpha' });
    seedCapture(g2, { captureId: 'c2', text: 'beta' });
    const g2Before = snapshotGrant(g2.internal().db, g2.internal().ftsTable, 'g2');
    const result = revokeGrant(store, 'g1');
    assert.equal(result.appended, true);
    assert.equal(result.targetHash, sha256Hex('g1'));
    assert.equal(result.revokedAt, CLOCK);
    assert.equal(result.removed.revisions, 1);

    const db = g1.internal().db;
    assert.deepEqual(captureRowCount(db, g1.internal().ftsTable, 'g1', 'c1'), { captures: 1, raw: 0, chunks: 0, links: 0, fts: 0 });
    const capture = db.prepare('SELECT state, latest_revision_id, bytes FROM captures WHERE grant_id = ?').get('g1');
    assert.deepEqual({ ...capture }, { state: 'forgotten', latest_revision_id: null, bytes: 0 });
    assert.equal(db.prepare('SELECT revoked_at FROM grants WHERE grant_id = ?').get('g1').revoked_at, CLOCK);
    assert.deepEqual(snapshotGrant(db, g2.internal().ftsTable, 'g2'), g2Before);
    assertChain(db);
    store.close();

    const reopened = openRw(f, { create: false, now: () => CLOCK + 5000 });
    const rebound = reopened.bind('g1');
    assert.equal(rebound.status().state, 'revoked');
    assert.equal(rebound.status().revokedAt, CLOCK);
    assert.throws(() => rebound.reader(), code('E_GRANT_REVOKED'));
    assert.throws(() => rebound.ingest(input({ captureId: 'c3' })), code('E_GRANT_REVOKED'));
    const again = revokeGrant(reopened, 'g1', { reason: 'reconcile', now: CLOCK + 9999 });
    assert.equal(again.appended, false);
    assert.equal(again.ledgerSeq, result.ledgerSeq);
    assert.equal(again.previousRevokedAt, CLOCK);
    assert.equal(again.revokedAt, CLOCK);
    assert.equal(rebound.internal().db.prepare('SELECT COUNT(*) AS total FROM tombstones').get().total, 1);
    assert.equal(rebound.internal().db.prepare('SELECT revoked_at FROM grants WHERE grant_id = ?').get('g1').revoked_at, CLOCK);
    assertChain(rebound.internal().db);
    assert.equal(verifyStore(reopened).ok, true);
    reopened.close();
  } finally {
    f.cleanup();
  }
});

test('pruneExpired deletes expired raw and derived rows, keeps surviving raw unwritten and repairs the latest revision deterministically', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    const internal = bound.internal();
    const db = internal.db;
    const base = seedCapture(bound, { captureId: 'c1', text: 'keep-base', label: 'base' });
    insertRaw(internal, { captureId: 'c1', revisionId: 'r-old', text: 'old', receivedAt: CLOCK + 900, expiresAt: CLOCK + 400, label: 'old' });
    insertRaw(internal, { captureId: 'c1', revisionId: 'r-keep-a', text: 'keep-a', receivedAt: CLOCK + 800, expiresAt: CLOCK + 5000, label: 'a' });
    insertRaw(internal, { captureId: 'c1', revisionId: 'r-keep-b', text: 'keep-b', receivedAt: CLOCK + 800, expiresAt: CLOCK + 5000, label: 'b' });
    insertDerived(internal, { captureId: 'c1', revisionId: 'r-old', text: 'old' });
    insertDerived(internal, { captureId: 'c1', revisionId: 'r-keep-a', text: 'keep-a' });
    insertDerived(internal, { captureId: 'c1', revisionId: 'r-keep-b', text: 'keep-b' });
    db.prepare('UPDATE captures SET latest_revision_id = ?, bytes = ? WHERE grant_id = ? AND capture_id = ?')
      .run('r-old', Buffer.byteLength('keep-baseoldkeep-akeep-b', 'utf8'), 'g1', 'c1');
    const latestId = 'r-keep-b' > 'r-keep-a' ? 'r-keep-b' : 'r-keep-a';
    const expectedBytes = Buffer.byteLength('keep-base', 'utf8') + Buffer.byteLength('keep-a', 'utf8') + Buffer.byteLength('keep-b', 'utf8');
    const reader = bound.reader();

    const result = pruneExpired(bound, { now: CLOCK + 1000 });

    assert.equal(result.prunedRevisions, 1);
    assert.equal(result.tombstonesAppended, 1);
    assert.deepEqual(result.removed, { revisions: 1, chunks: 1, links: 1, ftsRows: 1 });
    assert.equal(result.capturesRepaired.length, 1);
    assert.equal(result.capturesRepaired[0].latestRevisionId, latestId);
    assert.equal(result.capturesRepaired[0].bytes, expectedBytes);
    const capture = db.prepare('SELECT latest_revision_id, bytes, source_url, state FROM captures WHERE grant_id = ? AND capture_id = ?').get('g1', 'c1');
    assert.deepEqual({ ...capture }, { latest_revision_id: latestId, bytes: expectedBytes, source_url: `${ORIGIN}/page`, state: 'active' });
    assert.deepEqual(
      db.prepare('SELECT revision_id, text FROM raw_revisions WHERE grant_id = ? ORDER BY revision_id').all('g1').map((row) => ({ ...row })),
      [
        { revision_id: base.revisionId, text: 'keep-base' },
        { revision_id: 'r-keep-a', text: 'keep-a' },
        { revision_id: 'r-keep-b', text: 'keep-b' },
      ].sort((left, right) => (left.revision_id < right.revision_id ? -1 : 1)),
    );
    assert.deepEqual(captureRowCount(db, internal.ftsTable, 'g1', 'c1'), { captures: 1, raw: 3, chunks: 3, links: 3, fts: 3 });
    assert.equal(reader.getRevision('r-old'), null);
    assert.equal(reader.getRevision('r-keep-a').text, 'keep-a');
    assert.equal(reader.getCapture('c1').latestRevisionId, latestId);
    const row = ledger(db).tombstones[0];
    assert.equal(row.kind, 'expiry');
    assert.equal(row.target_hash, sha256Hex('r-old'));
    assert.equal(row.reason_code, 'retention');
    assert.equal(row.prior_counts_json, '{"bytes":3,"captures":0,"chunks":1,"ftsRows":1,"links":1,"revisions":1}');
    assertChain(db);

    const again = pruneExpired(bound, { now: CLOCK + 1000 });
    assert.equal(again.prunedRevisions, 0);
    assert.equal(again.tombstonesAppended, 0);
    assert.equal(ledger(db).tombstones.length, 1);
    assert.equal(verifyStore(store).ok, true);
    store.close();
  } finally {
    f.cleanup();
  }
});

test('cleanup succeeds for revoked, expired and over-quota grants', () => {
  const f = fixture({ grants: [grant({ expiresAt: CLOCK + 1000 }), grant({ grantId: 'g2', workspaceId: 'ws2', browserInstanceId: 'br2', label: 'Second' })] });
  try {
    const store = openRw(f);
    const g1 = store.bind('g1');
    seedCapture(g1, { captureId: 'c1', text: 'alpha' });
    seedCapture(g1, { captureId: 'c2', text: 'beta' });
    f.clock.value = CLOCK + 2000;
    assert.equal(g1.status().state, 'expired');
    const expiredForget = forgetCapture(g1, 'c1');
    assert.equal(expiredForget.appended, true);
    const expiredRevoke = revokeGrant(store, 'g1');
    assert.equal(expiredRevoke.appended, true);
    f.clock.value = CLOCK + 4000;
    assert.equal(g1.status().state, 'revoked');
    const revokedForget = forgetCapture(g1, 'c2');
    assert.equal(revokedForget.appended, true);
    assert.deepEqual(revokedForget.removed, { revisions: 0, chunks: 0, links: 0, ftsRows: 0 });
    assert.equal(revokedForget.captureFound, true);
    assertChain(g1.internal().db);
    store.close();

    const quotaConfig = makeConfig(f.path, { persistence: { maxStoreBytes: 4096 } });
    const wide = openRw(f, { create: false });
    seedCapture(wide.bind('g2'), { captureId: 'c3', text: 'gamma' });
    wide.close();
    const tight = openRw(f, { create: false, config: quotaConfig });
    const bound = tight.bind('g2');
    assert.throws(() => bound.ingest(input({ captureId: 'c4', text: 'delta' })), code('E_QUOTA'));
    const overQuotaForget = forgetCapture(bound, 'c3');
    assert.equal(overQuotaForget.appended, true);
    assert.deepEqual(overQuotaForget.removed, { revisions: 1, chunks: 1, links: 1, ftsRows: 1 });
    assertChain(bound.internal().db);
    assert.equal(verifyStore(tight).ok, true);
    tight.close();
  } finally {
    f.cleanup();
  }
});

test('a deleting trigger failure rolls back tombstone, chain, raw, derived rows and capture state together', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    const seeded = seedCapture(bound, { captureId: 'c-boom', text: 'alpha' });
    const internal = bound.internal();
    const db = internal.db;
    db.exec("CREATE TRIGGER wm05_block_chunk_delete BEFORE DELETE ON chunks WHEN OLD.capture_id = 'c-boom' BEGIN SELECT RAISE(ABORT, 'wm05 injected delete failure'); END");
    assert.throws(() => forgetCapture(bound, 'c-boom'), code('E_DB_UNAVAILABLE'));
    assert.deepEqual(captureRowCount(db, internal.ftsTable, 'g1', 'c-boom'), { captures: 1, raw: 1, chunks: 1, links: 1, fts: 1 });
    const capture = db.prepare('SELECT state, latest_revision_id, bytes FROM captures WHERE grant_id = ? AND capture_id = ?').get('g1', 'c-boom');
    assert.equal(capture.state, 'active');
    assert.equal(capture.latest_revision_id, seeded.revisionId);
    assert.equal(capture.bytes, Buffer.byteLength('alpha', 'utf8'));
    assert.deepEqual(ledger(db), { state: { last_seq: 0, last_hash: '' }, tombstones: [] });
    assert.equal(bound.reader().getRevision(seeded.revisionId).text, 'alpha');
    assert.deepEqual(verifyStore(store), { ok: true, tombstones: 0, ledgerSeq: 0, ledgerHash: '' });
    db.exec('DROP TRIGGER wm05_block_chunk_delete');
    store.close();
  } finally {
    f.cleanup();
  }
});

test('the raw revision is only deleted after its FTS rows are gone', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    const seeded = seedCapture(bound, { captureId: 'c-order', text: 'alpha' });
    const internal = bound.internal();
    internal.db.exec(`CREATE TRIGGER wm05_fts_order BEFORE DELETE ON chunks WHEN (SELECT COUNT(*) FROM "${internal.ftsTable}" WHERE capture_id = OLD.capture_id) > 0 BEGIN SELECT RAISE(ABORT, 'wm05 fts not purged'); END`);
    const result = forgetCapture(bound, 'c-order');
    assert.equal(result.appended, true);
    assert.deepEqual(captureRowCount(internal.db, internal.ftsTable, 'g1', 'c-order'), { captures: 1, raw: 0, chunks: 0, links: 0, fts: 0 });
    assertChain(internal.db);
    store.close();
  } finally {
    f.cleanup();
  }
});

test('reconcileLedger validates the persisted chain then replays capture, grant and expiry tombstones transactionally', () => {
  const f = fixture({ grants: [grant({ retentionDays: 1 }), grant({ grantId: 'g2', workspaceId: 'ws2', browserInstanceId: 'br2', label: 'Second' })] });
  try {
    const store = openRw(f);
    const g1 = store.bind('g1');
    const g2 = store.bind('g2');
    const i1 = g1.internal();
    const i2 = g2.internal();
    seedCapture(g1, { captureId: 'c1', text: 'alpha' });
    insertRaw(i1, { captureId: 'c1', revisionId: 'r-exp', text: 'old', receivedAt: CLOCK + 500, expiresAt: CLOCK + 600, label: 'exp' });
    insertDerived(i1, { captureId: 'c1', revisionId: 'r-exp', text: 'old' });
    const pruned = pruneExpired(g1, { now: CLOCK + 700 });
    assert.equal(pruned.prunedRevisions, 1);
    const forgotten = forgetCapture(g1, 'c1');
    assert.equal(forgotten.appended, true);
    seedCapture(g2, { captureId: 'c2', text: 'beta' });
    const revoked = revokeGrant(store, 'g2');
    assert.equal(revoked.appended, true);
    const chainBefore = ledger(i1.db);
    assertChain(i1.db);

    insertRaw(i1, { captureId: 'c1', revisionId: 'r-exp', text: 'old', receivedAt: CLOCK + 500, expiresAt: CLOCK + 600, label: 'exp2' });
    insertRaw(i1, { captureId: 'c1', revisionId: 'r-restored', text: 'alpha', receivedAt: CLOCK + 900, expiresAt: CLOCK + 900000, label: 'restored' });
    insertDerived(i1, { captureId: 'c1', revisionId: 'r-exp', text: 'old' });
    insertDerived(i1, { captureId: 'c1', revisionId: 'r-restored', text: 'alpha' });
    i1.db.prepare("UPDATE captures SET state = 'active', latest_revision_id = 'r-restored', bytes = ? WHERE grant_id = 'g1' AND capture_id = 'c1'").run(Buffer.byteLength('alpha', 'utf8'));

    insertRaw(i2, { captureId: 'c2', revisionId: 'r-g2', text: 'beta', receivedAt: CLOCK, expiresAt: CLOCK + DAY, label: 'g2' });
    insertDerived(i2, { captureId: 'c2', revisionId: 'r-g2', text: 'beta' });
    i2.db.prepare("UPDATE captures SET state = 'active', latest_revision_id = 'r-g2', bytes = 4 WHERE grant_id = 'g2' AND capture_id = 'c2'").run();
    i2.db.prepare('UPDATE grants SET revoked_at = NULL WHERE grant_id = ?').run('g2');

    const result = reconcileLedger(store, { now: CLOCK + 10000 });

    assert.equal(result.ok, true);
    assert.deepEqual(result.replayed, { captures: 1, grants: 1, expiries: 1 });
    assert.equal(result.removed.revisions, 3);
    assert.deepEqual(captureRowCount(i1.db, i1.ftsTable, 'g1', 'c1'), { captures: 1, raw: 0, chunks: 0, links: 0, fts: 0 });
    const capture = i1.db.prepare('SELECT state, latest_revision_id, bytes FROM captures WHERE grant_id = ? AND capture_id = ?').get('g1', 'c1');
    assert.deepEqual({ ...capture }, { state: 'forgotten', latest_revision_id: null, bytes: 0 });
    assert.deepEqual(captureRowCount(i2.db, i2.ftsTable, 'g2', 'c2'), { captures: 1, raw: 0, chunks: 0, links: 0, fts: 0 });
    const g2Capture = i2.db.prepare('SELECT state, latest_revision_id, bytes FROM captures WHERE grant_id = ? AND capture_id = ?').get('g2', 'c2');
    assert.deepEqual({ ...g2Capture }, { state: 'forgotten', latest_revision_id: null, bytes: 0 });
    assert.equal(i2.db.prepare('SELECT revoked_at FROM grants WHERE grant_id = ?').get('g2').revoked_at, revoked.revokedAt);
    assert.deepEqual(ledger(i1.db), chainBefore);
    assert.equal(verifyStore(store).ok, true);
    store.close();
  } finally {
    f.cleanup();
  }
});

test('chain, sequence and head tampering fail closed with generic redacted errors and no further mutations', () => {
  const secrets = ['TOP_SECRET_TEXT', `${ORIGIN}/secret-path`];
  const cases = [
    (db) => db.prepare("UPDATE tombstones SET chain_hash = 'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff' WHERE ledger_seq = 1").run(),
    (db) => db.prepare("UPDATE tombstones SET prev_hash = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' WHERE ledger_seq = 1").run(),
    (db) => db.prepare('UPDATE tombstones SET ledger_seq = 5 WHERE ledger_seq = 1').run(),
    (db) => db.prepare('UPDATE ledger_state SET last_seq = 2 WHERE id = 1').run(),
    (db) => db.prepare("UPDATE ledger_state SET last_hash = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' WHERE id = 1").run(),
  ];
  for (const tamper of cases) {
    const f = fixture();
    try {
      const store = openRw(f);
      const bound = store.bind('g1');
      seedCapture(bound, { captureId: 'c1', text: secrets[0], label: 'secret' });
      seedCapture(bound, { captureId: 'c-safe', text: 'safe' });
      forgetCapture(bound, 'c1');
      const db = bound.internal().db;
      tamper(db);
      const tampered = ledger(db);
      for (const action of [
        () => verifyStore(store),
        () => reconcileLedger(store),
        () => forgetCapture(bound, 'c-safe'),
        () => pruneExpired(bound, { now: CLOCK + DAY }),
        () => revokeGrant(store, 'g1'),
      ]) {
        assert.throws(action, (error) => {
          assert.equal(error.code, 'E_LEDGER_INVALID', error.stack);
          assert.equal(error.message, 'Ledger integrity check failed.');
          assert.equal(error.hint, 'Quarantine the store and inspect it read-only.');
          assertNoSecrets({ message: error.message, hint: error.hint, stack: error.stack }, secrets);
          return true;
        });
      }
      assert.deepEqual(ledger(db), tampered);
      assert.equal(db.prepare('SELECT COUNT(*) AS total FROM raw_revisions WHERE grant_id = ?').get('g1').total, 1);
      store.close();
    } finally {
      f.cleanup();
    }
  }
});

test('invalid options, accessors, symbols, clocks, identifiers and reasons are rejected before any write', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    seedCapture(bound, { captureId: 'c1', text: 'keep' });
    const internal = bound.internal();
    const before = snapshotGrant(internal.db, internal.ftsTable, 'g1');
    const accessorOptions = {};
    Object.defineProperty(accessorOptions, 'now', { get: () => CLOCK, enumerable: true });
    const badClock = wrapperWith(internal, { now: () => -1 });
    const badCalls = [
      () => forgetCapture(bound, 'c1', { now: -1 }),
      () => forgetCapture(bound, 'c1', { now: 1.5 }),
      () => forgetCapture(bound, 'c1', { now: Number.MAX_SAFE_INTEGER + 1 }),
      () => forgetCapture(bound, 'c1', { reason: 'debug' }),
      () => forgetCapture(bound, 'c1', { extra: true }),
      () => forgetCapture(bound, 'c1', accessorOptions),
      () => forgetCapture(bound, 'c1', { [Symbol('now')]: CLOCK }),
      () => forgetCapture(bound, Symbol('capture')),
      () => forgetCapture(bound, 'x'.repeat(257)),
      () => forgetCapture(bound, 'c\u0000x'),
      () => forgetCapture(badClock, 'c1'),
      () => pruneExpired(bound, { now: -1 }),
      () => revokeGrant(store, 'g1', { now: -1 }),
      () => reconcileLedger(store, { now: -1 }),
      () => reconcileLedger(store, { reason: 'debug' }),
      () => revokeGrant(store, 'g-missing'),
      () => revokeGrant(store.bind('g2'), 'g1'),
      () => pruneExpired(wrapperWith(internal, { ftsTable: 'fts_g_XYZ' })),
      () => forgetCapture(wrapperWith(internal, { ftsTable: 'fts_g_' }), 'c1'),
      () => forgetCapture({}, 'c1'),
      () => verifyStore({}),
      () => verifyStore(bound),
      () => reconcileLedger(bound),
      () => verifyStore({ verify: () => ({ ok: true, grants: [] }), internal: () => internal }),
    ];
    for (const action of badCalls) assert.throws(action, (error) => typeof error.code === 'string' && error.code.startsWith('E_'));

    assert.throws(() => forgetCapture(bound, 'c1', { now: -1 }), code('E_BAD_ARGS'));
    assert.throws(() => forgetCapture(bound, 'c1', { reason: 'debug' }), code('E_BAD_ARGS'));
    assert.throws(() => forgetCapture(bound, 'c1', accessorOptions), code('E_BAD_ARGS'));
    assert.throws(() => forgetCapture(badClock, 'c1'), code('E_BAD_ARGS'));
    assert.throws(() => pruneExpired(wrapperWith(internal, { ftsTable: 'fts_g_XYZ' })), code('E_DB_INCOMPATIBLE'));
    assert.throws(() => revokeGrant(store, 'g-missing'), code('E_GRANT_DENIED'));
    assert.throws(() => revokeGrant(store.bind('g2'), 'g1'), code('E_GRANT_DENIED'));
    assert.deepEqual(snapshotGrant(internal.db, internal.ftsTable, 'g1'), before);
    assert.deepEqual(ledger(internal.db).tombstones, []);
    assert.equal(internal.db.prepare('SELECT COUNT(*) AS total FROM tombstones').get().total, 0);
    store.close();
  } finally {
    f.cleanup();
  }
});

test('read-only stores verify but refuse every cleanup operation without mutating', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    seedCapture(store.bind('g1'), { captureId: 'c1' });
    store.close();
    const ro = openStore({ config: f.config, mode: 'readonly', create: false, now: () => CLOCK });
    const bound = ro.bind('g1');
    assert.throws(() => forgetCapture(bound, 'c1'), code('E_READONLY'));
    assert.throws(() => pruneExpired(bound, { now: CLOCK + DAY }), code('E_READONLY'));
    assert.throws(() => revokeGrant(ro, 'g1'), code('E_READONLY'));
    assert.throws(() => reconcileLedger(ro), code('E_READONLY'));
    assert.deepEqual(verifyStore(ro), { ok: true, tombstones: 0, ledgerSeq: 0, ledgerHash: '' });
    assert.equal(bound.status().counts.revisions, 1);
    ro.close();
  } finally {
    f.cleanup();
  }
});

test('ledger and errors carry hashes and counts but never captured text or source URLs', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    const secretText = 'PRIVATE_PAGE_TEXT_9f3a';
    seedCapture(bound, { captureId: 'c-secret', text: secretText });
    forgetCapture(bound, 'c-secret');
    const rows = ledger(bound.internal().db).tombstones;
    assertNoSecrets(rows, [secretText, `${ORIGIN}/page`, 'c-secret']);
    assert.equal(JSON.stringify(rows).includes(sha256Hex('c-secret')), true);
    assert.throws(
      () => forgetCapture(bound, secretText, { now: -1 }),
      (error) => {
        assertNoSecrets({ message: error.message, hint: error.hint, stack: error.stack }, [secretText, `${ORIGIN}/page`]);
        return true;
      },
    );
    store.close();
  } finally {
    f.cleanup();
  }
});

test('a mismatched or missing FTS table is rejected as incompatible before mutation', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    seedCapture(bound, { captureId: 'c1' });
    const internal = bound.internal();
    internal.db.exec(`DROP TABLE "${internal.ftsTable}"`);
    assert.throws(() => forgetCapture(bound, 'c1'), code('E_DB_INCOMPATIBLE'));
    assert.equal(internal.db.prepare('SELECT COUNT(*) AS total FROM tombstones').get().total, 0);
    assert.equal(internal.db.prepare('SELECT COUNT(*) AS total FROM raw_revisions').get().total, 1);
    store.close();
  } finally {
    f.cleanup();
  }
});

test('a retained reader and an independent SQLite connection observe committed forgetting without revival', () => {
  const f = fixture();
  let independent = null;
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    const seeded = seedCapture(bound, { captureId: 'c1', text: 'alpha' });
    const reader = bound.reader();
    assert.equal(reader.getRevision(seeded.revisionId).text, 'alpha');
    forgetCapture(bound, 'c1');
    assert.equal(reader.getCapture('c1'), null);
    assert.equal(reader.getRevision(seeded.revisionId), null);
    assert.equal(reader.getChunk(seeded.chunkId), null);
    assert.equal(bound.status().counts.revisions, 0);

    independent = new DatabaseSync(f.path);
    const raw = independent.prepare('SELECT COUNT(*) AS total FROM raw_revisions').get().total;
    const derived = independent.prepare('SELECT COUNT(*) AS total FROM chunks').get().total;
    const links = independent.prepare('SELECT COUNT(*) AS total FROM links').get().total;
    const fts = independent.prepare(`SELECT COUNT(*) AS total FROM "${seeded.table}"`).get().total;
    const tombstone = independent.prepare('SELECT kind, target_hash, reason_code FROM tombstones').get();
    assert.deepEqual({ raw, derived, links, fts }, { raw: 0, derived: 0, links: 0, fts: 0 });
    assert.deepEqual({ ...tombstone }, { kind: 'capture', target_hash: sha256Hex('c1'), reason_code: 'user-request' });
    independent.close();
    independent = null;

    bound.internal().db.prepare("UPDATE captures SET state = 'active', latest_revision_id = 'r-forged' WHERE grant_id = 'g1' AND capture_id = 'c1'").run();
    assert.equal(reader.getCapture('c1'), null);
    assert.throws(() => bound.ingest(input({ captureId: 'c1' })), code('E_GRANT_DENIED'));
    assert.equal(reader.getCapture('c1'), null);
    store.close();
  } finally {
    if (independent) {
      try {
        independent.close();
      } catch {}
    }
    f.cleanup();
  }
});

test('verifyStore reads the ledger head and rows from one consistent snapshot while another connection appends', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    bound.ingest(input({ captureId: 'c1', text: 'alpha', revisionLabel: 'a' }));
    bound.ingest(input({ captureId: 'c2', text: 'beta', revisionLabel: 'b' }));
    const internal = bound.internal();
    const second = openRw(f, { create: false });
    const secondBound = second.bind('g1');
    let fired = false;
    const intercepted = {
      prepare(sql) {
        const statement = internal.db.prepare(sql);
        if (fired || !sql.includes('FROM ledger_state') || !sql.includes('last_seq')) return statement;
        return {
          get(...args) {
            const value = statement.get(...args);
            fired = true;
            const outcome = forgetCapture(secondBound, 'c2');
            assert.equal(outcome.appended, true);
            assert.equal(outcome.ledgerSeq, 1);
            return value;
          },
        };
      },
      exec(sql) {
        return internal.db.exec(sql);
      },
    };

    const during = verifyStore({
      verify: () => store.verify(),
      bind: () => ({ internal: () => ({ ...internal, db: intercepted }) }),
    });

    assert.equal(fired, true);
    assert.deepEqual(during, { ok: true, tombstones: 0, ledgerSeq: 0, ledgerHash: '' });
    assert.deepEqual(verifyStore(store), (() => {
      const rows = ledger(internal.db).tombstones;
      return { ok: true, tombstones: 1, ledgerSeq: 1, ledgerHash: rows[0].chain_hash };
    })());
    assert.equal(store.verify().ok, true);
    assert.equal(internal.db.prepare('SELECT COUNT(*) AS total FROM tombstones').get().total, 1);
    store.close();
    second.close();
  } finally {
    f.cleanup();
  }
});

test('verifyStore stays consistent across repeated concurrent appends from a second connection', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    const internal = bound.internal();
    const total = 40;
    for (let index = 0; index < total; index += 1) {
      bound.ingest(input({ captureId: `c${index}`, text: `text-${index}`, revisionLabel: `l${index}` }));
    }
    const second = openRw(f, { create: false });
    const secondBound = second.bind('g1');
    for (let index = 0; index < total; index += 1) {
      const before = verifyStore(store);
      assert.equal(before.ok, true);
      assert.equal(before.tombstones, index);
      forgetCapture(secondBound, `c${index}`);
      const after = verifyStore(store);
      assert.equal(after.ok, true);
      assert.equal(after.tombstones, index + 1);
    }
    assert.equal(verifyStore(store).tombstones, total);
    assert.equal(internal.db.prepare('SELECT COUNT(*) AS total FROM tombstones').get().total, total);
    store.close();
    second.close();
    const fresh = openRw(f, { create: false });
    const rows = ledger(fresh.bind('g1').internal().db).tombstones;
    assert.equal(rows.length, total);
    assert.equal(fresh.verify().ok, true);
    assert.equal(verifyStore(fresh).tombstones, total);
    fresh.close();
  } finally {
    f.cleanup();
  }
});

test('verifyStore and reconcileLedger fail closed when the core store verification reports a physical fault', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    seedCapture(bound, { captureId: 'c1', text: 'alpha' });
    const internal = bound.internal();
    const before = {
      ledger: ledger(internal.db),
      rows: captureRowCount(internal.db, internal.ftsTable, 'g1', 'c1'),
    };
    const faulted = {
      ok: false,
      applicationId: 1,
      schemaVersion: 1,
      integrity: 'btreeInitPage() returns error code 11',
      grants: [{ grantId: 'g1', state: 'active' }],
    };
    const facade = {
      verify: () => faulted,
      bind: () => bound,
    };
    for (const action of [() => verifyStore(facade), () => reconcileLedger(facade)]) {
      assert.throws(action, (error) => {
        assert.equal(error.code, 'E_DB_CORRUPT', error.stack);
        assert.equal(error.message, 'Store file is not readable.');
        assert.equal(error.hint, 'Quarantine the store and inspect it read-only.');
        assert.equal(JSON.stringify({ ...error }).includes('btreeInitPage'), false);
        return true;
      });
    }
    assert.deepEqual(ledger(internal.db), before.ledger);
    assert.deepEqual(captureRowCount(internal.db, internal.ftsTable, 'g1', 'c1'), before.rows);
    assert.equal(verifyStore(store).ok, true);
    store.close();
  } finally {
    f.cleanup();
  }
});

test('verifyStore and reconcileLedger reject a genuinely corrupted store file and leave it untouched', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    seedCapture(bound, { captureId: 'c1', text: 'alpha' });
    bound.internal().db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    store.close();
    const hashBefore = fileHash(f.path);
    const pageSize = 4096;
    const handle = openSync(f.path, 'r+');
    try {
      const corruption = Buffer.alloc(pageSize * 8, 0xff);
      writeSync(handle, corruption, 0, corruption.length, pageSize * 6);
    } finally {
      closeSync(handle);
    }
    assert.equal(fileHash(f.path) === hashBefore, false);
    let coreOk = null;
    let coreIntegrity = null;
    let opened = null;
    try {
      try {
        opened = openStore({ config: f.config, mode: 'readwrite', create: false, now: () => CLOCK });
      } catch (error) {
        coreIntegrity = error.code;
      }
      if (opened) {
        const report = opened.verify();
        coreOk = report.ok;
        coreIntegrity = report.integrity;
      }
      assert.equal(coreOk, false);
      assert.equal(typeof coreIntegrity, 'string');
      assert.equal(coreIntegrity === 'ok', false);
      const target = opened;
      const hashBeforeFunctions = fileHash(f.path);
      assert.throws(() => verifyStore(target), (error) => {
        assert.equal(error.code, 'E_DB_CORRUPT', error.stack);
        return true;
      });
      assert.throws(() => reconcileLedger(target), (error) => {
        assert.equal(error.code, 'E_DB_CORRUPT', error.stack);
        return true;
      });
      assert.equal(fileHash(f.path), hashBeforeFunctions);
      assert.equal(readdirSync(f.dir).some((name) => name.includes('quarantine')), false);
    } finally {
      if (opened) {
        try {
          opened.close();
        } catch {}
      }
    }
  } finally {
    f.cleanup();
  }
});

test('the module exports exactly the eight archive and cleanup functions and performs no I/O at import time', () => {
  const dir = mkdtempSync(join(tmpdir(), FIXTURE_PREFIX));
  try {
    const moduleUrl = new URL('../src/privacy.mjs', import.meta.url).href;
    const script = `
process.chdir(${JSON.stringify(dir)});
const mod = await import(${JSON.stringify(moduleUrl)});
process.stdout.write(Object.keys(mod).sort().join(','));
`;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: dir, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, 'exportGrant,forgetCapture,importGrant,pruneExpired,reconcileLedger,reindex,revokeGrant,verifyStore');
    assert.deepEqual(readdirSync(dir), []);
  } finally {
    assertOwnedTempDir(dir);
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
  }
});

const MAX_ARCHIVE_LINE_BYTES = 2097152;
const UTF8 = new TextDecoder('utf-8', { fatal: true });
const EXPORT_KEYS = ['bytes', 'exportedAt', 'format', 'grantId', 'out', 'revisions', 'sha256', 'tombstones', 'version'];
const IMPORT_KEYS = ['archiveHash', 'bytes', 'file', 'format', 'grantId', 'revisionsExpired', 'revisionsImported', 'revisionsSkipped', 'sha256', 'tombstonesApplied', 'tombstonesSkipped', 'version'];
const HEADER_KEYS = ['exportedAt', 'format', 'grantId', 'namespace', 'type', 'version'];
const NAMESPACE_KEYS = ['browserInstanceId', 'originScope', 'workspaceId'];
const TOMBSTONE_KEYS = ['createdAt', 'grantId', 'kind', 'priorCounts', 'reasonCode', 'reasonText', 'schemaVersion', 'targetHash', 'tombstoneId', 'type'];
const PRIOR_COUNT_KEYS = ['bytes', 'captures', 'chunks', 'ftsRows', 'links', 'revisions'];
const REVISION_KEYS = ['bytes', 'captureId', 'coverage', 'expiresAt', 'extractionScope', 'extractorVersion', 'grantId', 'observedAt', 'provenance', 'receivedAt', 'revisionId', 'revisionLabel', 'sourceUrl', 'text', 'textSha256', 'type'];
const TRAILER_KEYS = ['revisions', 'sha256', 'tombstones', 'type'];

const PRIVACY_URL = new URL('../src/privacy.mjs', import.meta.url).href;

async function privacySurface() {
  return import(PRIVACY_URL);
}

function requiredExport(module, name) {
  assert.equal(typeof module[name], 'function', `${name} must be exported by privacy.mjs`);
  return module[name];
}

function exportableGrants() {
  return [
    grant({ allowExport: true }),
    grant({ grantId: 'g2', workspaceId: 'ws2', browserInstanceId: 'br2', label: 'Second', allowExport: true }),
  ];
}

function archiveHeader(over = {}) {
  return {
    type: 'header',
    format: 'web-memory-export',
    version: 1,
    grantId: 'g1',
    namespace: { workspaceId: 'ws1', browserInstanceId: 'br1', originScope: ORIGIN },
    exportedAt: CLOCK + 777,
    ...over,
  };
}

function portableTombstone(row, over = {}) {
  return {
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
    ...over,
  };
}

function portableRevision(revision, over = {}) {
  return {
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
    ...over,
  };
}

function sealBody(bodyText, { tombstones, revisions }) {
  const trailer = { type: 'trailer', tombstones, revisions, sha256: sha256Hex(bodyText) };
  return Buffer.from(`${bodyText}${canonicalJson(trailer)}\n`, 'utf8');
}

function buildArchive({ header = archiveHeader(), tombstones = [], revisions = [] } = {}) {
  const bodyText = `${[header, ...tombstones, ...revisions].map((entry) => canonicalJson(entry)).join('\n')}\n`;
  return sealBody(bodyText, { tombstones: tombstones.length, revisions: revisions.length });
}

function parseArchive(bytes) {
  const text = UTF8.decode(bytes);
  assert.equal(text.startsWith('\ufeff'), false);
  assert.equal(text.includes('\r'), false);
  assert.equal(text.endsWith('\n'), true);
  const lines = text.slice(0, -1).split('\n');
  assert.ok(lines.length >= 2);
  for (const line of lines) assert.equal(canonicalJson(JSON.parse(line)), line);
  const objects = lines.map((line) => JSON.parse(line));
  const header = objects[0];
  const trailer = objects[objects.length - 1];
  assert.equal(header.type, 'header');
  assert.equal(trailer.type, 'trailer');
  assert.deepEqual(Object.keys(header).sort(), HEADER_KEYS);
  assert.deepEqual(Object.keys(header.namespace).sort(), NAMESPACE_KEYS);
  assert.deepEqual(Object.keys(trailer).sort(), TRAILER_KEYS);
  const middle = objects.slice(1, -1);
  const firstRevision = middle.findIndex((entry) => entry.type === 'revision');
  const tombstones = firstRevision === -1 ? middle : middle.slice(0, firstRevision);
  const revisions = firstRevision === -1 ? [] : middle.slice(firstRevision);
  assert.equal(tombstones.every((entry) => entry.type === 'tombstone'), true);
  assert.equal(revisions.every((entry) => entry.type === 'revision'), true);
  assert.equal(trailer.tombstones, tombstones.length);
  assert.equal(trailer.revisions, revisions.length);
  const trailerStart = bytes.length - Buffer.byteLength(lines[lines.length - 1], 'utf8') - 1;
  const body = bytes.subarray(0, trailerStart);
  const bodyHash = createHash('sha256').update(body).digest('hex');
  assert.equal(trailer.sha256, bodyHash);
  return { text, lines, objects, header, trailer, tombstones, revisions, body, trailerStart, bodyHash };
}

function reseal(bytes, transform) {
  const parsed = parseArchive(bytes);
  const outcome = transform({ lines: parsed.lines.slice(0, -1), parsed });
  const bodyText = typeof outcome === 'string' ? outcome : `${outcome.join('\n')}\n`;
  return sealBody(bodyText, parsed.trailer);
}

function reverseKeys(record) {
  return Object.fromEntries(Object.entries(record).reverse());
}

function malformedArchives(valid) {
  const parsed = parseArchive(valid);
  const bodyText = `${parsed.lines.slice(0, -1).join('\n')}\n`;
  const bodyLines = (transform) => reseal(valid, ({ lines }) => { transform(lines); return lines; });
  const headerLine = parsed.lines[0];
  const revisionIndex = parsed.lines.findIndex((line, index) => index > 0 && JSON.parse(line).type === 'revision');
  const revision = parsed.revisions[0];

  const duplicateKey = bodyLines((lines) => {
    lines[0] = headerLine.replace('"format":"web-memory-export"', '"format":"web-memory-export","format":"web-memory-export"');
  });
  const escapedDuplicateKey = bodyLines((lines) => {
    lines[0] = `${headerLine.slice(0, -1)},"\\u0066ormat":"web-memory-export"}`;
  });
  const nestedDuplicateKey = bodyLines((lines) => {
    lines[0] = headerLine.replace('"workspaceId":"ws1"', '"workspaceId":"ws1","workspaceId":"ws1"');
  });
  const whitespace = bodyLines((lines) => {
    lines[0] = headerLine.replace('"type":"header"', '"type": "header"');
  });
  const reordered = bodyLines((lines) => {
    lines[0] = JSON.stringify(reverseKeys(parsed.header));
  });
  const missingField = bodyLines((lines) => {
    const withoutText = { ...revision };
    delete withoutText.text;
    lines[revisionIndex] = canonicalJson(withoutText);
  });
  const crlf = reseal(valid, () => `${parsed.lines.slice(0, -1).join('\r\n')}\r\n`);
  const bom = reseal(valid, () => `\ufeff${bodyText}`);
  const tamperedTrailer = Buffer.concat([
    parsed.body,
    Buffer.from(`${parsed.lines[parsed.lines.length - 1].replace(/"sha256":"[0-9a-f]{64}"/, `"sha256":"${'0'.repeat(64)}"`)}\n`, 'utf8'),
  ]);
  const oversizedText = 'x'.repeat(MAX_ARCHIVE_LINE_BYTES);
  const oversized = buildArchive({
    header: parsed.header,
    revisions: [{ ...revision, text: oversizedText, textSha256: sha256Hex(oversizedText), bytes: MAX_ARCHIVE_LINE_BYTES }],
  });

  return [
    { label: 'header duplicate key', bytes: duplicateKey, resealed: true },
    { label: 'header escaped-equivalent duplicate key', bytes: escapedDuplicateKey, resealed: true },
    { label: 'nested duplicate key', bytes: nestedDuplicateKey, resealed: true },
    { label: 'header whitespace', bytes: whitespace, resealed: true },
    { label: 'header key order', bytes: reordered, resealed: true },
    { label: 'missing revision field', bytes: missingField, resealed: true },
    { label: 'CRLF line endings', bytes: crlf, resealed: true },
    { label: 'UTF-8 BOM', bytes: bom, resealed: true },
    { label: 'trailer hash tamper', bytes: tamperedTrailer, resealed: false },
    { label: 'missing terminal LF', bytes: valid.subarray(0, valid.length - 1), resealed: false },
    { label: 'truncated bytes', bytes: valid.subarray(0, Math.floor(valid.length / 2)), resealed: false },
    { label: 'oversized line', bytes: oversized, resealed: true },
  ];
}

function trailerHashAt(bytes) {
  assert.equal(bytes[bytes.length - 1], 0x0a);
  const trailerStart = bytes.lastIndexOf(0x0a, bytes.length - 2) + 1;
  const trailer = JSON.parse(bytes.subarray(trailerStart, bytes.length - 1).toString('utf8'));
  return { sha256: trailer.sha256, bodyHash: createHash('sha256').update(bytes.subarray(0, trailerStart)).digest('hex') };
}

function archiveState(bound) {
  const internal = bound.internal();
  return {
    captures: internal.db.prepare('SELECT * FROM captures WHERE grant_id = ? ORDER BY capture_id').all(internal.grantId).map((row) => ({ ...row })),
    raw: internal.db.prepare('SELECT * FROM raw_revisions WHERE grant_id = ? ORDER BY revision_id').all(internal.grantId).map((row) => ({ ...row })),
    chunks: internal.db.prepare('SELECT * FROM chunks WHERE grant_id = ? ORDER BY chunk_id').all(internal.grantId).map((row) => ({ ...row })),
    links: internal.db.prepare('SELECT * FROM links WHERE grant_id = ? ORDER BY link_id').all(internal.grantId).map((row) => ({ ...row })),
    fts: internal.db.prepare(`SELECT rowid, search_text, chunk_id, revision_id, capture_id FROM "${internal.ftsTable}" ORDER BY rowid`).all().map((row) => ({ ...row })),
    ledger: { ...internal.db.prepare('SELECT last_seq, last_hash FROM ledger_state WHERE id = 1').get() },
    tombstones: internal.db.prepare('SELECT * FROM tombstones WHERE grant_id = ? ORDER BY ledger_seq ASC').all(internal.grantId).map((row) => ({ ...row })),
    revokedAt: internal.db.prepare('SELECT revoked_at FROM grants WHERE grant_id = ?').get(internal.grantId).revoked_at,
  };
}

function domainError(error) {
  assert.equal(typeof error.code, 'string', error.stack);
  assert.equal(error.code.startsWith('E_'), true, error.code);
  return true;
}

test('archive v1 fixture producer emits canonical portable lines with an exact byte trailer hash', () => {
  const f = fixture({ grants: exportableGrants() });
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    seedCapture(bound, { captureId: 'c-unicode', text: 'Xin chào 𐐀 — 日本語', label: 'unicode' });
    seedCapture(bound, { captureId: 'c-forgotten', text: 'gone', label: 'gone' });
    forgetCapture(bound, 'c-forgotten');
    const internal = bound.internal();
    const rawRows = internal.db.prepare('SELECT r.*, c.source_url FROM raw_revisions r JOIN captures c ON c.grant_id = r.grant_id AND c.capture_id = r.capture_id WHERE r.grant_id = ? ORDER BY r.revision_id').all('g1');
    const tombRows = internal.db.prepare('SELECT * FROM tombstones WHERE grant_id = ? ORDER BY ledger_seq ASC').all('g1');
    const header = archiveHeader();
    const tombstones = tombRows.map((row) => portableTombstone(row));
    const revisions = rawRows.map((row) => ({
      type: 'revision',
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
      provenance: JSON.parse(row.provenance_json),
    }));
    const bytes = buildArchive({ header, tombstones, revisions });
    const parsed = parseArchive(bytes);
    assert.deepEqual(parsed.header, header);
    assert.equal(parsed.tombstones.length, 1);
    assert.equal(parsed.revisions.length, 1);
    assert.deepEqual(parsed.tombstones[0], portableTombstone(tombRows[0]));
    assert.deepEqual(parsed.revisions[0], revisions[0]);
    assert.deepEqual(Object.keys(parsed.revisions[0]).sort(), REVISION_KEYS);
    assert.deepEqual(Object.keys(parsed.tombstones[0]).sort(), TOMBSTONE_KEYS);
    assert.deepEqual(Object.keys(parsed.tombstones[0].priorCounts).sort(), PRIOR_COUNT_KEYS);
    assert.equal(parsed.tombstones[0].tombstoneId, expectedTombstoneId('g1', 'capture', sha256Hex('c-forgotten')));
    assert.equal(parsed.revisions[0].revisionId, `r_${sha256Hex(canonicalJson(['g1', 'c-unicode', parsed.revisions[0].textSha256]))}`);
    assert.equal(parsed.trailer.sha256, sha256Hex(bytes.subarray(0, bytes.length - Buffer.byteLength(parsed.lines[parsed.lines.length - 1], 'utf8') - 1)));
    assertChain(internal.db);
    store.close();
  } finally {
    f.cleanup();
  }
});

test('exportGrant and importGrant roundtrip exact Unicode revisions, portable tombstones and source evidence', async () => {
  const module = await privacySurface();
  const exportGrant = requiredExport(module, 'exportGrant');
  const importGrant = requiredExport(module, 'importGrant');
  const grants = exportableGrants();
  const source = fixture({ grants });
  const target = fixture({ grants });
  try {
    const sourceStore = openRw(source);
    const sourceBound = sourceStore.bind('g1');
    const kept = seedCapture(sourceBound, { captureId: 'c-unicode', text: 'Xin chào 𐐀 — 日本語 каталог', label: 'unicode-label' });
    seedCapture(sourceBound, { captureId: 'c-forgotten', text: 'gone', label: 'gone' });
    forgetCapture(sourceBound, 'c-forgotten');
    const sourceReader = sourceBound.reader();
    const sourceRevision = sourceReader.getRevision(kept.revisionId);
    const internal = sourceBound.internal();
    const before = archiveState(sourceBound);
    const out = join(source.dir, 'g1-export.jsonl');
    const exported = exportGrant(sourceBound, { out, now: CLOCK + 10 });
    assert.deepEqual(Object.keys(exported).sort(), EXPORT_KEYS);
    assert.equal(exported.format, 'web-memory-export');
    assert.equal(exported.version, 1);
    assert.equal(exported.grantId, 'g1');
    assert.equal(exported.out, out);
    assert.equal(exported.bytes, statSync(out).size);
    assert.equal(exported.sha256, fileHash(out));
    assert.equal(exported.exportedAt, CLOCK + 10);
    assert.equal(exported.tombstones, 1);
    assert.equal(exported.revisions, 1);
    assert.deepEqual(archiveState(sourceBound), before);

    const bytes = readFileSync(out);
    const parsed = parseArchive(bytes);
    assert.deepEqual(parsed.header, {
      type: 'header',
      format: 'web-memory-export',
      version: 1,
      grantId: 'g1',
      namespace: { workspaceId: 'ws1', browserInstanceId: 'br1', originScope: ORIGIN },
      exportedAt: CLOCK + 10,
    });
    assert.equal(parsed.tombstones.length, 1);
    assert.deepEqual(parsed.tombstones[0], portableTombstone(internal.db.prepare('SELECT * FROM tombstones WHERE grant_id = ? ORDER BY ledger_seq ASC').get('g1')));
    assert.deepEqual(parsed.revisions[0], portableRevision(sourceRevision));
    assert.deepEqual(parsed.revisions[0].provenance, { sourceKind: 'caller-supplied-text' });
    assert.deepEqual(parsed.trailer, { type: 'trailer', tombstones: 1, revisions: 1, sha256: parsed.bodyHash });
    assert.equal(parsed.trailer.sha256, createHash('sha256').update(bytes.subarray(0, parsed.trailerStart)).digest('hex'));
    assert.notEqual(parsed.trailer.sha256, exported.sha256);
    assert.equal(exported.sha256, createHash('sha256').update(bytes).digest('hex'));

    const targetStore = openRw(target);
    const targetBound = targetStore.bind('g1');
    const beforeImport = archiveState(targetBound);
    const imported = importGrant(targetBound, { file: out, now: CLOCK + 2000 });
    assert.deepEqual(Object.keys(imported).sort(), IMPORT_KEYS);
    assert.equal(imported.format, 'web-memory-export');
    assert.equal(imported.version, 1);
    assert.equal(imported.grantId, 'g1');
    assert.equal(imported.file, out);
    assert.equal(imported.bytes, bytes.length);
    assert.equal(imported.sha256, fileHash(out));
    assert.match(imported.archiveHash, /^[0-9a-f]{64}$/);
    assert.equal(imported.archiveHash, parsed.bodyHash);
    assert.equal(imported.tombstonesApplied, 1);
    assert.equal(imported.tombstonesSkipped, 0);
    assert.equal(imported.revisionsImported, 1);
    assert.equal(imported.revisionsSkipped, 0);
    assert.equal(imported.revisionsExpired, 0);

    const got = targetBound.reader().getRevision(sourceRevision.revisionId);
    assert.deepEqual(got, sourceRevision);
    assert.deepEqual(targetBound.reader().getCapture('c-unicode').sourceUrl, sourceRevision.sourceUrl);
    const targetInternal = targetBound.internal();
    const targetRow = targetInternal.db.prepare('SELECT r.*, c.source_url FROM raw_revisions r JOIN captures c ON c.grant_id = r.grant_id AND c.capture_id = r.capture_id WHERE r.grant_id = ? AND r.revision_id = ?').get('g1', sourceRevision.revisionId);
    assert.equal(targetRow.received_at, sourceRevision.receivedAt);
    assert.equal(targetRow.expires_at, sourceRevision.expiresAt);
    assert.equal(targetRow.revision_label, 'unicode-label');
    assert.equal(targetRow.text, sourceRevision.text);
    const tombstone = targetInternal.db.prepare('SELECT * FROM tombstones WHERE grant_id = ?').get('g1');
    assert.equal(tombstone.kind, 'capture');
    assert.equal(tombstone.target_hash, sha256Hex('c-forgotten'));
    assert.equal(tombstone.reason_code, 'user-request');
    assertChain(targetInternal.db);
    assert.notDeepEqual(archiveState(targetBound), beforeImport);
    assert.equal(targetBound.status().counts.revisions, 1);
    sourceStore.close();
    targetStore.close();
  } finally {
    source.cleanup();
    target.cleanup();
  }
});

test('archive fixture toolkit reseals body mutations with an exact valid trailer hash', () => {
  const source = fixture({ grants: exportableGrants() });
  try {
    const store = openRw(source);
    const bound = store.bind('g1');
    const kept = seedCapture(bound, { captureId: 'c1', text: 'alpha', label: 'a' });
    seedCapture(bound, { captureId: 'c-forgotten', text: 'gone', label: 'gone' });
    forgetCapture(bound, 'c-forgotten');
    const internal = bound.internal();
    const revision = bound.reader().getRevision(kept.revisionId);
    const tombstones = internal.db.prepare('SELECT * FROM tombstones WHERE grant_id = ? ORDER BY ledger_seq ASC').all('g1').map((row) => portableTombstone(row));
    const valid = buildArchive({ header: archiveHeader(), tombstones, revisions: [portableRevision(revision)] });
    const parsed = parseArchive(valid);
    assert.equal(parsed.bodyHash, sha256Hex(parsed.body));
    const identical = reseal(valid, ({ lines }) => lines);
    assert.equal(identical.equals(valid), true, 'identity reseal must reproduce the archive byte-for-byte');
    assert.equal(parseArchive(identical).trailer.sha256, parsed.trailer.sha256);
    assert.equal(parseArchive(identical).lines.filter((line) => JSON.parse(line).type === 'trailer').length, 1);
    assert.equal(parseArchive(identical).lines.length, parsed.lines.length);
    for (const variant of malformedArchives(valid)) {
      if (!variant.resealed) continue;
      const { sha256, bodyHash } = trailerHashAt(variant.bytes);
      assert.match(sha256, /^[0-9a-f]{64}$/, variant.label);
      assert.equal(sha256, bodyHash, `${variant.label} trailer hash must cover exactly the body bytes`);
      assert.notEqual(bodyHash, parsed.bodyHash, `${variant.label} must actually change the body`);
      const text = UTF8.decode(variant.bytes);
      const lines = text.slice(0, -1).split('\n');
      const bodyLines = lines.slice(0, -1);
      assert.equal(JSON.parse(lines[lines.length - 1]).type, 'trailer', `${variant.label} must end with a trailer`);
      assert.equal(bodyLines.some((line) => line.includes('"type":"trailer"')), false, `${variant.label} must not embed a trailer in the body`);
      assert.equal(variant.bytes.toString('utf8').split('"type":"trailer"').length - 1, 1, `${variant.label} must keep exactly one trailer`);
    }
    store.close();
  } finally {
    source.cleanup();
  }
});

test('importGrant rejects malformed, non-canonical, duplicate-key, truncated, BOM, CR and hash-tampered archives before writes', async () => {
  const module = await privacySurface();
  const exportGrant = requiredExport(module, 'exportGrant');
  const importGrant = requiredExport(module, 'importGrant');
  const grants = exportableGrants();
  const source = fixture({ grants });
  const target = fixture({ grants });
  try {
    const sourceStore = openRw(source);
    const sourceBound = sourceStore.bind('g1');
    seedCapture(sourceBound, { captureId: 'c1', text: 'alpha', label: 'a' });
    const out = join(source.dir, 'valid.jsonl');
    exportGrant(sourceBound, { out, now: CLOCK + 10 });
    const variants = malformedArchives(readFileSync(out));
    const targetStore = openRw(target);
    const targetBound = targetStore.bind('g1');
    const before = archiveState(targetBound);
    for (const variant of variants) {
      const file = join(target.dir, `invalid-${variant.label.replace(/[^a-z0-9]+/gi, '-')}.jsonl`);
      writeFileSync(file, variant.bytes);
      assert.throws(() => importGrant(targetBound, { file, now: CLOCK + 2000 }), domainError, variant.label);
      assert.deepEqual(archiveState(targetBound), before, variant.label);
      assert.equal(targetBound.status().state, 'active');
    }
    assert.equal(before.raw.length, 0);
    assert.equal(before.tombstones.length, 0);
    sourceStore.close();
    targetStore.close();
  } finally {
    source.cleanup();
    target.cleanup();
  }
});

test('importGrant applies one transaction and rolls back every row when a later insert fails', async () => {
  const module = await privacySurface();
  const exportGrant = requiredExport(module, 'exportGrant');
  const importGrant = requiredExport(module, 'importGrant');
  const grants = exportableGrants();
  const source = fixture({ grants });
  const target = fixture({ grants });
  try {
    const sourceStore = openRw(source);
    const sourceBound = sourceStore.bind('g1');
    seedCapture(sourceBound, { captureId: 'c1', text: 'alpha', label: 'a' });
    seedCapture(sourceBound, { captureId: 'c2', text: 'beta', label: 'b' });
    const out = join(source.dir, 'two.jsonl');
    exportGrant(sourceBound, { out, now: CLOCK + 10 });
    const parsed = parseArchive(readFileSync(out));
    assert.equal(parsed.revisions.length, 2);
    const secondId = parsed.revisions[1].revisionId;
    const targetStore = openRw(target);
    const targetBound = targetStore.bind('g1');
    const internal = targetBound.internal();
    internal.db.exec(`CREATE TRIGGER wm05b_block_second_import BEFORE INSERT ON raw_revisions WHEN NEW.revision_id = '${secondId}' BEGIN SELECT RAISE(ABORT, 'wm05b injected import failure'); END`);
    const before = archiveState(targetBound);
    assert.throws(() => importGrant(targetBound, { file: out, now: CLOCK + 2000 }), domainError);
    assert.deepEqual(archiveState(targetBound), before);
    assert.equal(internal.db.prepare('SELECT COUNT(*) AS total FROM captures').get().total, 0);
    assert.equal(internal.db.prepare('SELECT COUNT(*) AS total FROM raw_revisions').get().total, 0);
    internal.db.exec('DROP TRIGGER wm05b_block_second_import');
    const imported = importGrant(targetBound, { file: out, now: CLOCK + 2000 });
    assert.equal(imported.revisionsImported, 2);
    assert.equal(targetBound.status().counts.revisions, 2);
    sourceStore.close();
    targetStore.close();
  } finally {
    source.cleanup();
    target.cleanup();
  }
});

test('export and import enforce grant, namespace, permission, read-only and revoked state without writes', async () => {
  const module = await privacySurface();
  const exportGrant = requiredExport(module, 'exportGrant');
  const importGrant = requiredExport(module, 'importGrant');
  const source = fixture({ grants: exportableGrants() });
  const target = fixture({ grants: exportableGrants() });
  try {
    const sourceStore = openRw(source);
    const sourceBound = sourceStore.bind('g1');
    seedCapture(sourceBound, { captureId: 'c1', text: 'alpha' });
    const out = join(source.dir, 'g1.jsonl');
    exportGrant(sourceBound, { out, now: CLOCK + 10 });
    const parsed = parseArchive(readFileSync(out));

    const noExport = fixture({ grants: [grant({ allowExport: false }), grant({ grantId: 'g2', workspaceId: 'ws2', browserInstanceId: 'br2', label: 'Second' })] });
    try {
      const store = openRw(noExport);
      const bound = store.bind('g1');
      seedCapture(bound, { captureId: 'c1', text: 'alpha' });
      assert.throws(() => exportGrant(bound, { out: join(noExport.dir, 'x.jsonl') }), code('E_GRANT_DENIED'));
      assert.equal(existsSync(join(noExport.dir, 'x.jsonl')), false);
      store.close();
    } finally {
      noExport.cleanup();
    }

    const targetStore = openRw(target);
    const targetBound = targetStore.bind('g1');
    const before = archiveState(targetBound);
    const namespaceMismatch = buildArchive({ header: archiveHeader({ namespace: { workspaceId: 'other', browserInstanceId: 'br1', originScope: ORIGIN } }), tombstones: parsed.tombstones, revisions: parsed.revisions });
    const grantMismatch = buildArchive({ header: archiveHeader({ grantId: 'g2' }), tombstones: [], revisions: [] });
    const namespaceFile = join(target.dir, 'namespace.jsonl');
    const grantFile = join(target.dir, 'grant.jsonl');
    writeFileSync(namespaceFile, namespaceMismatch);
    writeFileSync(grantFile, grantMismatch);
    assert.throws(() => importGrant(targetBound, { file: namespaceFile, now: CLOCK + 2000 }), code('E_GRANT_DENIED'));
    assert.throws(() => importGrant(targetBound, { file: grantFile, now: CLOCK + 2000 }), code('E_GRANT_DENIED'));
    assert.deepEqual(archiveState(targetBound), before);

    revokeGrant(targetStore, 'g1');
    const revokedBefore = archiveState(targetBound);
    assert.throws(() => importGrant(targetBound, { file: out, now: CLOCK + 2000 }), code('E_GRANT_REVOKED'));
    assert.throws(() => exportGrant(targetBound, { out: join(target.dir, 'revoked.jsonl') }), code('E_GRANT_REVOKED'));
    assert.deepEqual(archiveState(targetBound), revokedBefore);

    const noIngest = fixture({ grants: [grant({ allowIngest: false, allowExport: true }), grant({ grantId: 'g2', workspaceId: 'ws2', browserInstanceId: 'br2', label: 'Second', allowIngest: false })] });
    try {
      const store = openRw(noIngest);
      const bound = store.bind('g1');
      assert.throws(() => importGrant(bound, { file: out, now: CLOCK + 2000 }), code('E_GRANT_DENIED'));
      store.close();
    } finally {
      noIngest.cleanup();
    }

    targetStore.close();

    const roImport = fixture({ grants: exportableGrants() });
    try {
      const seedStore = openRw(roImport);
      seedCapture(seedStore.bind('g1'), { captureId: 'c1', text: 'alpha' });
      seedStore.close();
      const dbBefore = fileHash(roImport.path);
      const ro = openStore({ config: roImport.config, mode: 'readonly', create: false, now: () => CLOCK + 2000 });
      assert.throws(() => importGrant(ro.bind('g1'), { file: out, now: CLOCK + 2000 }), code('E_READONLY'));
      ro.close();
      assert.equal(fileHash(roImport.path), dbBefore);
    } finally {
      roImport.cleanup();
    }

    sourceStore.close();
    const sourceDbBefore = fileHash(source.path);
    const roOut = join(source.dir, 'readonly.jsonl');
    const roSource = openStore({ config: source.config, mode: 'readonly', create: false, now: () => CLOCK + 10 });
    const roExported = exportGrant(roSource.bind('g1'), { out: roOut, now: CLOCK + 10 });
    assert.deepEqual(Object.keys(roExported).sort(), EXPORT_KEYS);
    assert.equal(roExported.grantId, 'g1');
    assert.equal(roExported.revisions, 1);
    assert.equal(roExported.bytes, statSync(roOut).size);
    assert.equal(roExported.sha256, fileHash(roOut));
    roSource.close();
    assert.equal(existsSync(roOut), true);
    assert.equal(fileHash(source.path), sourceDbBefore);
  } finally {
    source.cleanup();
    target.cleanup();
  }
});

test('importGrant is non-destructive: local forget survives older archives, duplicate tombstones skip and cross-grant data is preserved', async () => {
  const module = await privacySurface();
  const exportGrant = requiredExport(module, 'exportGrant');
  const importGrant = requiredExport(module, 'importGrant');
  const grants = exportableGrants();
  const source = fixture({ grants });
  const target = fixture({ grants });
  try {
    const sourceStore = openRw(source);
    const sourceBound = sourceStore.bind('g1');
    const kept = seedCapture(sourceBound, { captureId: 'c-live', text: 'alpha', label: 'a' });
    const out = join(source.dir, 'g1.jsonl');
    exportGrant(sourceBound, { out, now: CLOCK + 10 });
    const parsed = parseArchive(readFileSync(out));
    assert.equal(parsed.revisions.length, 1);

    const targetStore = openRw(target);
    const targetBound = targetStore.bind('g1');
    const g2Bound = targetStore.bind('g2');
    const replacement = targetBound.ingest(input({ captureId: 'c-live', text: 'alpha', revisionLabel: 'a' }));
    assert.equal(replacement.revisionId, kept.revisionId);
    const g2Seeded = seedCapture(g2Bound, { captureId: 'c2', text: 'gamma', label: 'g2' });
    const g2Before = snapshotGrant(g2Bound.internal().db, g2Bound.internal().ftsTable, 'g2');
    forgetCapture(targetBound, 'c-live');
    const forgotten = archiveState(targetBound);
    const imported = importGrant(targetBound, { file: out, now: CLOCK + 2000 });
    assert.equal(imported.revisionsImported, 0);
    assert.equal(imported.revisionsSkipped, 1);
    assert.equal(targetBound.reader().getRevision(kept.revisionId), null);
    assert.deepEqual(archiveState(targetBound), forgotten);
    assert.deepEqual(snapshotGrant(g2Bound.internal().db, g2Bound.internal().ftsTable, 'g2'), g2Before);
    assert.equal(g2Bound.reader().getRevision(g2Seeded.revisionId).text, 'gamma');

    const tombstoneOnly = buildArchive({ header: archiveHeader(), tombstones: [portableTombstone(targetBound.internal().db.prepare('SELECT * FROM tombstones WHERE grant_id = ?').get('g1'))], revisions: [] });
    const tombstoneFile = join(target.dir, 'tombstone.jsonl');
    writeFileSync(tombstoneFile, tombstoneOnly);
    const chainBefore = archiveState(targetBound);
    const again = importGrant(targetBound, { file: tombstoneFile, now: CLOCK + 3000 });
    assert.equal(again.tombstonesSkipped, 1);
    assert.equal(again.tombstonesApplied, 0);
    assert.deepEqual(archiveState(targetBound), chainBefore);
    sourceStore.close();
    targetStore.close();
  } finally {
    source.cleanup();
    target.cleanup();
  }
});

test('importGrant rejects a new source tombstone that targets live recipient data and refuses a source grant tombstone without revoking the recipient', async () => {
  const module = await privacySurface();
  const importGrant = requiredExport(module, 'importGrant');
  const grants = exportableGrants();
  const target = fixture({ grants });
  try {
    const targetStore = openRw(target);
    const targetBound = targetStore.bind('g1');
    seedCapture(targetBound, { captureId: 'c-live', text: 'alpha', label: 'a' });
    const before = archiveState(targetBound);
    const captureTombstone = {
      type: 'tombstone',
      grantId: 'g1',
      kind: 'capture',
      targetHash: sha256Hex('c-live'),
      reasonCode: 'user-request',
      reasonText: '',
      createdAt: CLOCK,
      priorCounts: { captures: 1, revisions: 1, chunks: 1, links: 1, bytes: 5, ftsRows: 1 },
      schemaVersion: 1,
      tombstoneId: expectedTombstoneId('g1', 'capture', sha256Hex('c-live')),
    };
    const conflictFile = join(target.dir, 'conflict.jsonl');
    writeFileSync(conflictFile, buildArchive({ header: archiveHeader(), tombstones: [captureTombstone], revisions: [] }));
    assert.throws(() => importGrant(targetBound, { file: conflictFile, now: CLOCK + 1000 }), code('E_IMPORT_TOMBSTONE_CONFLICT'));
    assert.deepEqual(archiveState(targetBound), before);
    assert.equal(targetBound.reader().getCapture('c-live').captureId, 'c-live');

    const grantTombstone = {
      type: 'tombstone',
      grantId: 'g1',
      kind: 'grant',
      targetHash: sha256Hex('g1'),
      reasonCode: 'grant-revoked',
      reasonText: '',
      createdAt: CLOCK,
      priorCounts: { captures: 1, revisions: 1, chunks: 1, links: 1, bytes: 5, ftsRows: 1 },
      schemaVersion: 1,
      tombstoneId: expectedTombstoneId('g1', 'grant', sha256Hex('g1')),
    };
    const grantFile = join(target.dir, 'grant-tombstone.jsonl');
    writeFileSync(grantFile, buildArchive({ header: archiveHeader(), tombstones: [grantTombstone], revisions: [] }));
    assert.throws(() => importGrant(targetBound, { file: grantFile, now: CLOCK + 1000 }), code('E_GRANT_REVOKED'));
    assert.deepEqual(archiveState(targetBound), before);
    assert.equal(targetBound.internal().db.prepare('SELECT revoked_at FROM grants WHERE grant_id = ?').get('g1').revoked_at, null);
    assert.equal(targetBound.reader().getCapture('c-live').captureId, 'c-live');
    targetStore.close();
  } finally {
    target.cleanup();
  }
});

test('expired archive revisions are skipped without deleting a live recipient revision and import never refreshes TTL', async () => {
  const module = await privacySurface();
  const importGrant = requiredExport(module, 'importGrant');
  const grants = exportableGrants();
  const target = fixture({ grants });
  const empty = fixture({ grants });
  try {
    const PAST = CLOCK - 10 * DAY;
    const IMPORT_AT = CLOCK + 1000;
    const targetStore = openRw(target);
    const targetBound = targetStore.bind('g1');
    const seeded = seedCapture(targetBound, { captureId: 'c1', text: 'alpha', label: 'a' });
    const revision = targetBound.reader().getRevision(seeded.revisionId);
    const expired = buildArchive({
      header: archiveHeader(),
      revisions: [portableRevision(revision, { observedAt: PAST, receivedAt: PAST, expiresAt: CLOCK - 1 })],
    });
    const staleFile = join(target.dir, 'stale.jsonl');
    writeFileSync(staleFile, expired);
    const before = archiveState(targetBound);
    const imported = importGrant(targetBound, { file: staleFile, now: IMPORT_AT });
    assert.equal(imported.revisionsImported, 0);
    assert.equal(imported.revisionsSkipped, 1);
    assert.equal(imported.revisionsExpired, 1);
    assert.equal(targetBound.reader().getRevision(seeded.revisionId).expiresAt, revision.expiresAt);
    assert.deepEqual(archiveState(targetBound), before);

    const emptyStore = openRw(empty);
    const emptyBound = emptyStore.bind('g1');
    const importedEmpty = importGrant(emptyBound, { file: staleFile, now: IMPORT_AT });
    assert.equal(importedEmpty.revisionsImported, 0);
    assert.equal(importedEmpty.revisionsExpired, 1);
    assert.equal(emptyBound.reader().getRevision(revision.revisionId), null);
    const tombstones = emptyBound.internal().db.prepare('SELECT * FROM tombstones WHERE grant_id = ? ORDER BY ledger_seq ASC').all('g1');
    assert.equal(tombstones.length, 1);
    assert.equal(tombstones[0].kind, 'expiry');
    assert.equal(tombstones[0].target_hash, sha256Hex(revision.revisionId));
    assert.equal(tombstones[0].reason_code, 'retention');
    assert.equal(emptyBound.internal().db.prepare('SELECT COUNT(*) AS total FROM raw_revisions').get().total, 0);
    assertChain(emptyBound.internal().db);

    const pastImport = fixture({ grants });
    try {
      const pastStore = openRw(pastImport);
      const pastBound = pastStore.bind('g1');
      const existing = seedCapture(pastBound, { captureId: 'c-live', text: 'alpha', label: 'a' });
      const existingBefore = pastBound.reader().getRevision(existing.revisionId);
      const retentionMs = grants[0].retentionDays * DAY;
      const cappedExpiry = PAST + retentionMs;
      const pastRevisionId = `r_${sha256Hex(canonicalJson(['g1', 'c-from-past', sha256Hex('alpha')]))}`;
      const fromPast = buildArchive({
        header: archiveHeader(),
        revisions: [{
          type: 'revision',
          grantId: 'g1',
          captureId: 'c-from-past',
          revisionId: pastRevisionId,
          revisionLabel: 'a',
          text: 'alpha',
          textSha256: sha256Hex('alpha'),
          bytes: 5,
          sourceUrl: `${ORIGIN}/page`,
          observedAt: PAST,
          receivedAt: PAST,
          expiresAt: CLOCK + 60 * DAY,
          coverage: 'completeWithinScope',
          extractionScope: 'main-frame-loaded-text',
          extractorVersion: 'wm04-store-v1',
          provenance: { sourceKind: 'caller-supplied-text' },
        }],
      });
      const pastFile = join(pastImport.dir, 'past.jsonl');
      writeFileSync(pastFile, fromPast);
      const result = importGrant(pastBound, { file: pastFile, now: CLOCK });
      assert.equal(result.revisionsImported, 1);
      assert.equal(result.revisionsExpired, 0);
      const stored = pastBound.reader().getRevision(pastRevisionId);
      assert.equal(stored.receivedAt, PAST);
      assert.equal(stored.observedAt, PAST);
      assert.equal(stored.expiresAt, cappedExpiry);
      assert.equal(stored.expiresAt < CLOCK + retentionMs, true);
      assert.deepEqual(pastBound.reader().getRevision(existing.revisionId), existingBefore);
      assertChain(pastBound.internal().db);
      pastStore.close();
    } finally {
      pastImport.cleanup();
    }

    targetStore.close();
    emptyStore.close();
  } finally {
    target.cleanup();
    empty.cleanup();
  }
});

test('reindex calls an injected indexer exactly once inside the grant transaction and fails closed without one', async () => {
  const module = await privacySurface();
  const reindex = requiredExport(module, 'reindex');
  const f = fixture({ grants: exportableGrants() });
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    const seeded = seedCapture(bound, { captureId: 'c1', text: 'alpha', label: 'a' });
    const internal = bound.internal();
    const link = internal.db.prepare('SELECT link_id, anchor_text FROM links WHERE grant_id = ? LIMIT 1').get('g1');
    assert.equal(typeof link.link_id, 'string');
    const before = archiveState(bound);
    const calls = [];
    const result = reindex(bound, {
      now: CLOCK + 10,
      indexer: (grant, options) => {
        calls.push({ grant, options });
        assert.equal(grant.db.isTransaction, true);
        assert.equal(typeof grant.db.prepare, 'function');
        assert.equal(grant.grantId, 'g1');
        assert.equal(typeof grant.tx, 'function');
        assert.equal(typeof grant.checkQuota, 'function');
        assert.equal(grant.readOnly, false);
        assert.deepEqual(options, { now: CLOCK + 10 });
        grant.checkQuota();
        return { revisions: 1, indexedChunks: 1, indexedLinks: 1, chunkerVersion: 'wm06-chunk-v1', linkExtractorVersion: 'wm08-links-v1' };
      },
    });
    assert.equal(calls.length, 1);
    assert.equal(Object.isFrozen(result), true);
    assert.deepEqual(Object.keys(result).sort(), ['chunkerVersion', 'indexedChunks', 'indexedLinks', 'linkExtractorVersion', 'revisions']);
    assert.equal(result.revisions, 1);
    assert.equal(result.indexedChunks, 1);
    assert.equal(result.indexedLinks, 1);
    assert.equal(result.chunkerVersion, 'wm06-chunk-v1');
    assert.equal(result.linkExtractorVersion, 'wm08-links-v1');
    assert.deepEqual(archiveState(bound), before);
    assert.equal(bound.reader().getRevision(seeded.revisionId).text, 'alpha');

    assert.throws(() => reindex(bound, {
      now: CLOCK + 10,
      indexer: (grant) => {
        assert.equal(grant.db.isTransaction, true);
        grant.db.prepare('UPDATE links SET anchor_text = ? WHERE grant_id = ? AND link_id = ?').run('WM05_CANARY_MUTATED_ANCHOR', 'g1', link.link_id);
        assert.equal(archiveState(bound).links.find((entry) => entry.link_id === link.link_id).anchor_text, 'WM05_CANARY_MUTATED_ANCHOR');
        throw new Error('WM05_CANARY_ROLLBACK_4b7e');
      },
    }), (error) => {
      assert.equal(typeof error.code, 'string', error.stack);
      assert.equal(error.code.startsWith('E_'), true, error.code);
      assert.equal(JSON.stringify({ message: error.message, hint: error.hint }).includes('WM05_CANARY_ROLLBACK_4b7e'), false);
      return true;
    });
    assert.deepEqual(archiveState(bound), before);

    for (const bad of [undefined, null, 'indexer', 1, {}]) {
      assert.throws(() => reindex(bound, { now: CLOCK + 10, indexer: bad }), code('E_UNSUPPORTED'), String(bad));
    }
    assert.throws(() => reindex(bound, { now: CLOCK + 10 }), code('E_UNSUPPORTED'));
    assert.deepEqual(archiveState(bound), before);

    const rejected = new Error('indexer rejected');
    const thenable = { then: () => { throw rejected; } };
    assert.throws(() => reindex(bound, { now: CLOCK + 10, indexer: () => thenable }), (error) => {
      assert.equal(error.code, 'E_BAD_ARGS', error.stack);
      return true;
    });
    assert.throws(() => reindex(bound, { now: CLOCK + 10, indexer: () => Promise.resolve({ revisions: 1 }) }), (error) => {
      assert.equal(error.code, 'E_BAD_ARGS', error.stack);
      return true;
    });
    assert.deepEqual(archiveState(bound), before);

    const canary = 'WM05_CANARY_INDEXER_FAILURE_9f3a';
    assert.throws(() => reindex(bound, { now: CLOCK + 10, indexer: () => { throw new Error(canary); } }), (error) => {
      assert.equal(typeof error.code, 'string', error.stack);
      assert.equal(error.code.startsWith('E_'), true, error.code);
      assert.equal(typeof error.message, 'string');
      assert.equal(error.message.includes(canary), false);
      assert.equal(JSON.stringify({ message: error.message, hint: error.hint }).includes(canary), false);
      return true;
    });
    assert.deepEqual(archiveState(bound), before);

    const noRead = fixture({ grants: [grant({ allowRead: false, allowExport: true }), grant({ grantId: 'g2', workspaceId: 'ws2', browserInstanceId: 'br2', label: 'Second' })] });
    try {
      const noReadStore = openRw(noRead);
      const noReadBound = noReadStore.bind('g1');
      assert.throws(() => noReadBound.reader(), code('E_GRANT_DENIED'));
      const noReadCalls = [];
      const ingestOnly = reindex(noReadBound, {
        now: CLOCK + 10,
        indexer: (grant, options) => {
          noReadCalls.push(options);
          assert.equal(grant.grantId, 'g1');
          assert.equal(grant.assertAccess('ingest').grantId, 'g1');
          return { revisions: 0, indexedChunks: 0, indexedLinks: 0, chunkerVersion: 'wm06-chunk-v1', linkExtractorVersion: null };
        },
      });
      assert.equal(noReadCalls.length, 1);
      assert.equal(ingestOnly.revisions, 0);
      assert.equal(ingestOnly.chunkerVersion, 'wm06-chunk-v1');
      assert.equal(ingestOnly.linkExtractorVersion, null);
      noReadStore.close();
    } finally {
      noRead.cleanup();
    }

    const noIngest = fixture({ grants: [grant({ allowIngest: false }), grant({ grantId: 'g2', workspaceId: 'ws2', browserInstanceId: 'br2', label: 'Second' })] });
    try {
      const noIngestStore = openRw(noIngest);
      const callsNoIngest = [];
      assert.throws(() => reindex(noIngestStore.bind('g1'), { now: CLOCK + 10, indexer: () => { callsNoIngest.push(1); } }), code('E_GRANT_DENIED'));
      assert.equal(callsNoIngest.length, 0);
      noIngestStore.close();
    } finally {
      noIngest.cleanup();
    }

    const readOnlyStore = openStore({ config: f.config, mode: 'readonly', create: false, now: () => CLOCK + 10 });
    const callsReadOnly = [];
    assert.throws(() => reindex(readOnlyStore.bind('g1'), { now: CLOCK + 10, indexer: () => { callsReadOnly.push(1); return { revisions: 0, indexedChunks: 0, indexedLinks: 0, chunkerVersion: 'wm06-chunk-v1', linkExtractorVersion: null }; } }), code('E_READONLY'));
    assert.equal(callsReadOnly.length, 0);
    readOnlyStore.close();
    assert.deepEqual(archiveState(bound), before);
    store.close();
  } finally {
    f.cleanup();
  }
});


function archiveRevisionInput({ captureId = 'c-new', text = 'beta', revisionLabel = 'b', over = {} } = {}) {
  return {
    type: 'revision',
    grantId: 'g1',
    captureId,
    revisionId: `r_${sha256Hex(canonicalJson(['g1', captureId, sha256Hex(text)]))}`,
    revisionLabel,
    text,
    textSha256: sha256Hex(text),
    bytes: Buffer.byteLength(text, 'utf8'),
    sourceUrl: `${ORIGIN}/page`,
    observedAt: CLOCK,
    receivedAt: CLOCK,
    expiresAt: CLOCK + 5 * DAY,
    coverage: 'completeWithinScope',
    extractionScope: 'main-frame-loaded-text',
    extractorVersion: 'wm04-store-v1',
    provenance: { sourceKind: 'caller-supplied-text' },
    ...over,
  };
}

test('exportGrant rejects oversized lines and totals before publishing and leaves no output behind', async () => {
  const module = await privacySurface();
  const exportGrant = requiredExport(module, 'exportGrant');

  const lineCase = fixture({ grants: exportableGrants() });
  try {
    const store = openRw(lineCase);
    const bound = store.bind('g1');
    seedCapture(bound, { captureId: 'c-seed', text: 'seed', label: 'seed' });
    insertRaw(bound.internal(), {
      captureId: 'c-seed',
      revisionId: 'r-oversize-line',
      text: 'y'.repeat(MAX_ARCHIVE_LINE_BYTES),
      receivedAt: CLOCK,
      expiresAt: CLOCK + 10 * DAY,
      label: 'oversize-line',
    });
    const out = join(lineCase.dir, 'oversize-line.jsonl');
    assert.throws(() => exportGrant(bound, { out, now: CLOCK + 10 }), code('E_ARCHIVE_TOO_LARGE'));
    assert.equal(existsSync(out), false);
    assert.deepEqual(readdirSync(lineCase.dir).filter((name) => name.endsWith('.jsonl') || name.startsWith('.wm05-')), []);
    store.close();
  } finally {
    lineCase.cleanup();
  }

  const totalCase = fixture({ grants: exportableGrants() });
  try {
    const store = openRw(totalCase);
    const bound = store.bind('g1');
    seedCapture(bound, { captureId: 'c-total', text: 'seed', label: 'seed' });
    for (let index = 0; index < 65; index += 1) {
      insertRaw(bound.internal(), {
        captureId: 'c-total',
        revisionId: `r-oversize-total-${String(index).padStart(3, '0')}`,
        text: 'z'.repeat(1048576),
        receivedAt: CLOCK,
        expiresAt: CLOCK + 10 * DAY,
        label: `oversize-total-${index}`,
      });
    }
    const out = join(totalCase.dir, 'oversize-total.jsonl');
    assert.throws(() => exportGrant(bound, { out, now: CLOCK + 10 }), code('E_ARCHIVE_TOO_LARGE'));
    assert.equal(existsSync(out), false);
    assert.deepEqual(readdirSync(totalCase.dir).filter((name) => name.endsWith('.jsonl') || name.startsWith('.wm05-')), []);
    store.close();
  } finally {
    totalCase.cleanup();
  }
});

test('importGrant rejects a future receivedAt before writes and a later valid import still succeeds', async () => {
  const module = await privacySurface();
  const importGrant = requiredExport(module, 'importGrant');
  const source = fixture({ grants: exportableGrants() });
  const target = fixture({ grants: exportableGrants() });
  try {
    const sourceStore = openRw(source);
    const sourceBound = sourceStore.bind('g1');
    const seeded = seedCapture(sourceBound, { captureId: 'c-source', text: 'alpha', label: 'a' });
    const revision = sourceBound.reader().getRevision(seeded.revisionId);
    const targetStore = openRw(target);
    const targetBound = targetStore.bind('g1');
    const before = archiveState(targetBound);
    const future = CLOCK + 6000;
    const futureFile = join(target.dir, 'future.jsonl');
    writeFileSync(futureFile, buildArchive({
      header: archiveHeader(),
      revisions: [portableRevision(revision, { receivedAt: future })],
    }));
    assert.throws(() => importGrant(targetBound, { file: futureFile, now: CLOCK + 1000 }), code('E_ARCHIVE_INVALID'));
    assert.deepEqual(archiveState(targetBound), before);
    assert.equal(targetBound.internal().db.prepare('SELECT COUNT(*) AS total FROM tombstones').get().total, 0);
    assert.equal(targetBound.reader().getRevision(revision.revisionId), null);

    const later = importGrant(targetBound, { file: futureFile, now: future + 1000 });
    assert.equal(later.revisionsImported, 1);
    assert.equal(later.revisionsExpired, 0);
    assert.equal(targetBound.reader().getRevision(revision.revisionId).text, 'alpha');
    sourceStore.close();
    targetStore.close();
  } finally {
    source.cleanup();
    target.cleanup();
  }
});

test('importGrant reports a domain error for null and primitive archive body lines', async () => {
  const module = await privacySurface();
  const importGrant = requiredExport(module, 'importGrant');
  for (const [label, body] of [['null', 'null'], ['number', '5'], ['string', '"body"']]) {
    const target = fixture({ grants: exportableGrants() });
    try {
      const store = openRw(target);
      const bound = store.bind('g1');
      const before = archiveState(bound);
      const bodyText = `${canonicalJson(archiveHeader())}\n${body}\n`;
      const file = join(target.dir, `primitive-${label}.jsonl`);
      writeFileSync(file, sealBody(bodyText, { tombstones: 1, revisions: 0 }));
      assert.throws(() => importGrant(bound, { file, now: CLOCK + 1000 }), code('E_ARCHIVE_INVALID'), label);
      assert.deepEqual(archiveState(bound), before, label);
      store.close();
    } finally {
      target.cleanup();
    }
  }
});

test('importGrant rejects conflicting duplicate revisions atomically and keeps documented expiry behavior', async () => {
  const module = await privacySurface();
  const importGrant = requiredExport(module, 'importGrant');
  const target = fixture({ grants: exportableGrants() });
  try {
    const store = openRw(target);
    const bound = store.bind('g1');
    const seeded = seedCapture(bound, { captureId: 'c-live', text: 'alpha', label: 'a' });
    const revision = bound.reader().getRevision(seeded.revisionId);
    const before = archiveState(bound);
    const newRevision = archiveRevisionInput();
    const conflicting = [
      ['label', [portableRevision(revision), portableRevision(revision, { revisionLabel: 'other' })]],
      ['source url', [portableRevision(revision), portableRevision(revision, { sourceUrl: `${ORIGIN}/other` })]],
      ['observedAt', [portableRevision(revision), portableRevision(revision, { observedAt: CLOCK + 1 })]],
      ['receivedAt', [portableRevision(revision), portableRevision(revision, { receivedAt: CLOCK + 1 })]],
    ];
    for (const [label, revisions] of conflicting) {
      const file = join(target.dir, `conflict-${label.replace(/[^a-z0-9]+/gi, '-')}.jsonl`);
      writeFileSync(file, buildArchive({ header: archiveHeader(), revisions }));
      assert.throws(() => importGrant(bound, { file, now: CLOCK + 2000 }), code('E_IMPORT_CONFLICT'), label);
      assert.deepEqual(archiveState(bound), before, label);
    }

    const differingExpiry = [portableRevision(revision, { expiresAt: revision.expiresAt - 1 }), newRevision];
    const expiryFile = join(target.dir, 'expiry-diff.jsonl');
    writeFileSync(expiryFile, buildArchive({ header: archiveHeader(), revisions: differingExpiry }));
    const expiryImport = importGrant(bound, { file: expiryFile, now: CLOCK + 2000 });
    assert.equal(expiryImport.revisionsSkipped, 1);
    assert.equal(expiryImport.revisionsImported, 1);
    assert.deepEqual(bound.reader().getRevision(revision.revisionId), revision);

    const recipientConflict = fixture({ grants: exportableGrants() });
    try {
      const otherStore = openRw(recipientConflict);
      const otherBound = otherStore.bind('g1');
      const seededOther = seedCapture(otherBound, { captureId: 'c-live', text: 'alpha', label: 'a' });
      const otherBefore = archiveState(otherBound);
      const otherRevision = otherBound.reader().getRevision(seededOther.revisionId);
      for (const [label, over] of [['label', { revisionLabel: 'x' }], ['url', { sourceUrl: `${ORIGIN}/other` }]]) {
        const file = join(recipientConflict.dir, `recipient-${label}.jsonl`);
        writeFileSync(file, buildArchive({ header: archiveHeader(), revisions: [portableRevision(otherRevision, over), newRevision] }));
        assert.throws(() => importGrant(otherBound, { file, now: CLOCK + 2000 }), code('E_IMPORT_CONFLICT'), label);
        assert.deepEqual(archiveState(otherBound), otherBefore, label);
      }
      otherStore.close();
    } finally {
      recipientConflict.cleanup();
    }
    store.close();
  } finally {
    target.cleanup();
  }
});

test('importGrant counts duplicate tombstones once and appends exactly one ledger entry', async () => {
  const module = await privacySurface();
  const importGrant = requiredExport(module, 'importGrant');
  const target = fixture({ grants: exportableGrants() });
  try {
    const store = openRw(target);
    const bound = store.bind('g1');
    const tombstone = {
      type: 'tombstone',
      grantId: 'g1',
      kind: 'capture',
      targetHash: sha256Hex('c-gone'),
      reasonCode: 'user-request',
      reasonText: '',
      createdAt: CLOCK,
      priorCounts: { captures: 1, revisions: 1, chunks: 1, links: 1, bytes: 5, ftsRows: 1 },
      schemaVersion: 1,
      tombstoneId: expectedTombstoneId('g1', 'capture', sha256Hex('c-gone')),
    };
    const file = join(target.dir, 'duplicate-tombstones.jsonl');
    writeFileSync(file, buildArchive({ header: archiveHeader(), tombstones: [tombstone, tombstone], revisions: [] }));
    const imported = importGrant(bound, { file, now: CLOCK + 1000 });
    assert.equal(imported.tombstonesApplied, 1);
    assert.equal(imported.tombstonesSkipped, 1);
    const internal = bound.internal();
    assert.equal(internal.db.prepare('SELECT COUNT(*) AS total FROM tombstones WHERE grant_id = ?').get('g1').total, 1);
    assert.equal(internal.db.prepare('SELECT last_seq FROM ledger_state WHERE id = 1').get().last_seq, 1);
    assertChain(internal.db);
    store.close();
  } finally {
    target.cleanup();
  }
});

test('export and import reject reparse ancestors, UNC and device paths without output', async (t) => {
  const module = await privacySurface();
  const exportGrant = requiredExport(module, 'exportGrant');
  const importGrant = requiredExport(module, 'importGrant');
  const f = fixture({ grants: exportableGrants() });
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    seedCapture(bound, { captureId: 'c1', text: 'alpha', label: 'a' });
    const realDir = join(f.dir, 'real-target');
    mkdirSync(realDir);
    const linkDir = join(f.dir, 'linked-target');
    let linked = false;
    try {
      symlinkSync(realDir, linkDir, 'junction');
      linked = true;
    } catch {}
    if (linked) {
      assert.throws(() => exportGrant(bound, { out: join(linkDir, 'via-link.jsonl'), now: CLOCK + 10 }), code('E_PATH_DENIED'));
      assert.deepEqual(readdirSync(realDir), []);
    } else if (process.platform !== 'win32') {
      t.skip('directory links unavailable');
    }
    if (process.platform === 'win32') {
      assert.throws(() => exportGrant(bound, { out: '\\\\server\\share\\x.jsonl', now: CLOCK + 10 }), code('E_PATH_DENIED'));
      assert.throws(() => exportGrant(bound, { out: `\\\\?\\${f.dir}\\device.jsonl`, now: CLOCK + 10 }), code('E_PATH_DENIED'));
      assert.throws(() => importGrant(bound, { file: `\\\\?\\${f.dir}\\missing.jsonl`, now: CLOCK + 10 }), code('E_PATH_DENIED'));
    }
    store.close();
  } finally {
    f.cleanup();
  }
});

test('reindex allows a null indexedLinks count until link wiring exists', async () => {
  const module = await privacySurface();
  const reindex = requiredExport(module, 'reindex');
  const f = fixture({ grants: exportableGrants() });
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    const result = reindex(bound, {
      now: CLOCK + 10,
      indexer: () => ({ revisions: 0, indexedChunks: 0, indexedLinks: null, chunkerVersion: 'wm06-chunk-v1', linkExtractorVersion: null }),
    });
    assert.equal(result.indexedLinks, null);
    assert.equal(result.linkExtractorVersion, null);
    store.close();
  } finally {
    f.cleanup();
  }
});

test('importGrant rejects empty required revision fields with unchanged state', async () => {
  const module = await privacySurface();
  const importGrant = requiredExport(module, 'importGrant');
  const target = fixture({ grants: exportableGrants() });
  try {
    const store = openRw(target);
    const bound = store.bind('g1');
    const before = archiveState(bound);
    const base = archiveRevisionInput();
    const emptyCapture = { ...base, captureId: '' };
    emptyCapture.revisionId = `r_${sha256Hex(canonicalJson(['g1', '', base.textSha256]))}`;
    const variants = [
      ['captureId', emptyCapture],
      ['revisionLabel', { ...base, revisionLabel: '' }],
      ['extractionScope', { ...base, extractionScope: '' }],
      ['extractorVersion', { ...base, extractorVersion: '' }],
    ];
    for (const [label, revision] of variants) {
      const file = join(target.dir, `empty-${label}.jsonl`);
      writeFileSync(file, buildArchive({ header: archiveHeader(), revisions: [revision] }));
      assert.throws(() => importGrant(bound, { file, now: CLOCK + 1000 }), code('E_ARCHIVE_INVALID'), label);
      assert.deepEqual(archiveState(bound), before, label);
    }
    store.close();
  } finally {
    target.cleanup();
  }
});

const MANAGE_URL = new URL('../src/manage.mjs', import.meta.url).href;

async function manageSurface() {
  return import(MANAGE_URL);
}

function captureIo() {
  const out = [];
  const err = [];
  return { out, err, stdout: (line) => out.push(line), stderr: (line) => err.push(line) };
}

function writeConfig(dir, over = {}) {
  const path = join(dir, 'config.json');
  writeFileSync(path, JSON.stringify({
    version: 1,
    persistence: {
      enabled: true,
      path: join(dir, 'memory.sqlite3'),
      allowCustomPath: true,
      plaintextConsent: { accepted: true, version: 1, acceptedAt: 1 },
      maxStoreBytes: 16777216,
    },
    mcp: { grantId: 'g1' },
    grants: exportableGrants().map((entry) => ({
      ...entry,
      allowRead: true,
      allowIngest: true,
      allowExport: true,
    })),
    ...over,
  }, null, 2));
  return path;
}

test('runManage help, invalid arguments and missing confirm perform no filesystem access', async () => {
  const module = await manageSurface();
  const runManage = module.runManage;
  assert.equal(typeof runManage, 'function');
  const dir = mkdtempSync(join(tmpdir(), FIXTURE_PREFIX));
  try {
    const io = captureIo();
    assert.equal(runManage(['help'], { stdout: io.stdout, stderr: io.stderr }), 0);
    assert.match(io.out.join(''), /Usage: runManage/);
    assert.deepEqual(io.err, []);
    assert.deepEqual(readdirSync(dir), []);

    const missingConfig = join(dir, 'absent.json');
    const cases = [
      [['init'], 2],
      [['init', '--config', missingConfig], 2],
      [['init', '--config', missingConfig, '--confirm', '--grant', 'g1'], 2],
      [['verify', '--config', missingConfig, '--config', missingConfig], 2],
      [['status', '--config', missingConfig], 2],
      [['bogus', '--config', missingConfig, '--confirm'], 2],
      [['ingest', '--config', missingConfig, '--grant', 'g1', '--confirm', '--input'], 2],
    ];
    for (const [argv, expected] of cases) {
      const nested = captureIo();
      assert.equal(runManage(argv, { stdout: nested.stdout, stderr: nested.stderr }), expected, argv.join(' '));
      assert.equal(nested.out.length, 0, argv.join(' '));
      const payload = JSON.parse(nested.err.join(''));
      assert.equal(payload.error, 'E_USAGE', argv.join(' '));
      assert.equal(payload.message.includes(dir), false, argv.join(' '));
      assert.deepEqual(readdirSync(dir), [], argv.join(' '));
    }
  } finally {
    assertOwnedTempDir(dir);
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
  }
});

test('runManage init creates the store and ingest accepts only caller text JSON metadata', async () => {
  const module = await manageSurface();
  const runManage = module.runManage;
  const dir = mkdtempSync(join(tmpdir(), FIXTURE_PREFIX));
  try {
    const configPath = writeConfig(dir);
    const initIo = captureIo();
    assert.equal(runManage(['init', '--config', configPath, '--confirm'], { stdout: initIo.stdout, stderr: initIo.stderr, now: () => CLOCK }), 0, initIo.err.join(''));
    assert.equal(existsSync(join(dir, 'memory.sqlite3')), true);
    const initPayload = JSON.parse(initIo.out.join(''));
    assert.equal(initPayload.command, 'init');
    assert.equal(initPayload.ok, true);
    assert.equal(initIo.out.join('').includes(dir), false);

    const inputPath = join(dir, 'ingest.json');
    writeFileSync(inputPath, JSON.stringify({
      captureId: 'c-cli',
      text: 'cli text',
      sourceUrl: `${ORIGIN}/cli`,
      observedAt: CLOCK,
      coverage: 'completeWithinScope',
      extractionScope: 'main-frame-loaded-text',
    }));
    const ingestIo = captureIo();
    assert.equal(runManage(['ingest', '--config', configPath, '--grant', 'g1', '--input', inputPath, '--confirm'], { stdout: ingestIo.stdout, stderr: ingestIo.stderr, now: () => CLOCK }), 0, ingestIo.err.join(''));
    const ingestPayload = JSON.parse(ingestIo.out.join(''));
    assert.equal(ingestPayload.command, 'ingest');
    assert.equal(ingestPayload.bytes, 8);
    assert.equal(typeof ingestPayload.revisionId, 'string');
    assert.equal(ingestIo.out.join('').includes('cli text'), false);
    assert.equal(ingestIo.out.join('').includes(inputPath), false);

    const badInput = join(dir, 'bad.json');
    writeFileSync(badInput, JSON.stringify({ text: 'x', sourceUrl: `${ORIGIN}/cli`, observedAt: CLOCK, query: 'secret' }));
    const badIo = captureIo();
    assert.equal(runManage(['ingest', '--config', configPath, '--grant', 'g1', '--input', badInput, '--confirm'], { stdout: badIo.stdout, stderr: badIo.stderr, now: () => CLOCK }), 1);
    assert.equal(badIo.out.length, 0);
    assert.equal(JSON.parse(badIo.err.join('')).error, 'E_BAD_ARGS');

    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    const store = openStore({ config, mode: 'readonly', create: false, now: () => CLOCK });
    assert.equal(store.bind('g1').status().counts.revisions, 1);
    store.close();
  } finally {
    assertOwnedTempDir(dir);
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
  }
});

test('runManage forget and revoke persist through reopen', async () => {
  const module = await manageSurface();
  const runManage = module.runManage;
  const dir = mkdtempSync(join(tmpdir(), FIXTURE_PREFIX));
  try {
    const configPath = writeConfig(dir);
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    const setup = openStore({ config, mode: 'readwrite', create: true, now: () => CLOCK });
    setup.bind('g1').ingest(input({ captureId: 'c-forget', text: 'forget me' }));
    setup.bind('g2').ingest(input({ captureId: 'c-keep', text: 'keep me', sourceUrl: `${ORIGIN}/keep` }));
    setup.close();

    const forgetIo = captureIo();
    assert.equal(runManage(['forget', '--config', configPath, '--grant', 'g1', '--capture', 'c-forget', '--confirm'], { stdout: forgetIo.stdout, stderr: forgetIo.stderr, now: () => CLOCK + 10 }), 0, forgetIo.err.join(''));
    const forgetPayload = JSON.parse(forgetIo.out.join(''));
    assert.equal(forgetPayload.command, 'forget');
    assert.equal(forgetPayload.kind, 'capture');

    const revokeIo = captureIo();
    assert.equal(runManage(['revoke', '--config', configPath, '--grant', 'g2', '--confirm'], { stdout: revokeIo.stdout, stderr: revokeIo.stderr, now: () => CLOCK + 10 }), 0, revokeIo.err.join(''));
    assert.equal(JSON.parse(revokeIo.out.join('')).command, 'revoke');

    const reopened = openStore({ config, mode: 'readonly', create: false, now: () => CLOCK + 10 });
    assert.equal(reopened.bind('g1').reader().getCapture('c-forget'), null);
    assert.equal(reopened.bind('g2').status().state, 'revoked');
    reopened.close();
  } finally {
    assertOwnedTempDir(dir);
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
  }
});

test('runManage export, import and reindex project metadata without paths and wire the production indexer', async () => {
  const module = await manageSurface();
  const runManage = module.runManage;
  assert.equal(typeof module.productionIndexer, 'function');
  const source = mkdtempSync(join(tmpdir(), FIXTURE_PREFIX));
  const target = mkdtempSync(join(tmpdir(), FIXTURE_PREFIX));
  try {
    const sourceConfigPath = writeConfig(source);
    const sourceConfig = JSON.parse(readFileSync(sourceConfigPath, 'utf8'));
    const seed = openStore({ config: sourceConfig, mode: 'readwrite', create: true, now: () => CLOCK });
    seed.bind('g1').ingest(input({ captureId: 'c-export', text: 'export me ' + `${ORIGIN}/link` }));
    seed.close();

    const out = join(source, 'g1.jsonl');
    const exportIo = captureIo();
    assert.equal(runManage(['export', '--config', sourceConfigPath, '--grant', 'g1', '--out', out, '--confirm'], { stdout: exportIo.stdout, stderr: exportIo.stderr, now: () => CLOCK + 10 }), 0, exportIo.err.join(''));
    const exported = JSON.parse(exportIo.out.join(''));
    assert.equal(exported.command, 'export');
    assert.equal(exported.revisions, 1);
    assert.equal(exportIo.out.join('').includes(out), false);
    assert.equal(exported.out, undefined);

    const targetConfigPath = writeConfig(target);
    const initIo = captureIo();
    assert.equal(runManage(['init', '--config', targetConfigPath, '--confirm'], { stdout: initIo.stdout, stderr: initIo.stderr, now: () => CLOCK + 20 }), 0);
    const importIo = captureIo();
    assert.equal(runManage(['import', '--config', targetConfigPath, '--grant', 'g1', '--file', out, '--confirm'], { stdout: importIo.stdout, stderr: importIo.stderr, now: () => CLOCK + 20 }), 0, importIo.err.join(''));
    const imported = JSON.parse(importIo.out.join(''));
    assert.equal(imported.revisionsImported, 1);
    assert.equal(imported.file, undefined);
    assert.equal(importIo.out.join('').includes(target), false);

    const noIndexerIo = captureIo();
    assert.equal(runManage(['reindex', '--config', targetConfigPath, '--grant', 'g1', '--confirm'], { stdout: noIndexerIo.stdout, stderr: noIndexerIo.stderr, now: () => CLOCK + 30 }), 1);
    assert.equal(JSON.parse(noIndexerIo.err.join('')).error, 'E_UNSUPPORTED');

    const reindexIo = captureIo();
    assert.equal(runManage(['reindex', '--config', targetConfigPath, '--grant', 'g1', '--confirm'], {
      stdout: reindexIo.stdout,
      stderr: reindexIo.stderr,
      now: () => CLOCK + 30,
      indexer: module.productionIndexer,
    }), 0, reindexIo.err.join(''));
    const reindexed = JSON.parse(reindexIo.out.join(''));
    assert.deepEqual(Object.keys(reindexed).sort(), ['chunkerVersion', 'command', 'indexedChunks', 'indexedLinks', 'linkExtractorVersion', 'revisions']);
    assert.equal(reindexed.revisions, 1);
    assert.equal(reindexed.indexedChunks >= 1, true);
    assert.equal(reindexed.indexedLinks, 1);
    assert.equal(reindexed.chunkerVersion, 'wm06-chunk-v1');
    assert.equal(reindexed.linkExtractorVersion, 'wm08-links-v1');

    const config = JSON.parse(readFileSync(targetConfigPath, 'utf8'));
    const store = openStore({ config, mode: 'readonly', create: false, now: () => CLOCK + 30 });
    assert.equal(store.bind('g1').status().counts.links, 1);
    store.close();
  } finally {
    assertOwnedTempDir(source);
    assertOwnedTempDir(target);
    rmSync(source, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
    rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
  }
});

test('runManage emits static redacted errors and never leaks configuration or paths', async () => {
  const module = await manageSurface();
  const runManage = module.runManage;
  const dir = mkdtempSync(join(tmpdir(), FIXTURE_PREFIX));
  try {
    const configPath = writeConfig(dir);
    const setup = openStore({ config: JSON.parse(readFileSync(configPath, 'utf8')), mode: 'readwrite', create: true, now: () => CLOCK });
    setup.close();
    const missing = join(dir, 'absent.jsonl');
    const io = captureIo();
    assert.equal(runManage(['import', '--config', configPath, '--grant', 'g1', '--file', missing, '--confirm'], { stdout: io.stdout, stderr: io.stderr, now: () => CLOCK }), 1);
    assert.equal(io.out.length, 0);
    const payload = JSON.parse(io.err.join(''));
    assert.equal(payload.error, 'E_IO');
    assert.equal(typeof payload.message, 'string');
    const combined = io.err.join('');
    assert.equal(combined.includes(dir), false);
    assert.equal(combined.includes('config.json'), false);

    const badConfig = join(dir, 'broken.json');
    writeFileSync(badConfig, '{not json');
    const beforeBadConfig = readdirSync(dir).sort();
    const configIo = captureIo();
    assert.equal(runManage(['status', '--config', badConfig, '--grant', 'g1'], { stdout: configIo.stdout, stderr: configIo.stderr, now: () => CLOCK }), 1);
    assert.equal(JSON.parse(configIo.err.join('')).error, 'E_CONFIG');
    assert.equal(configIo.err.join('').includes(badConfig), false);

    assert.deepEqual(readdirSync(dir).sort(), beforeBadConfig);
  } finally {
    assertOwnedTempDir(dir);
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
  }
});

test('runManage accepts writable streams and honors an injected cwd for every relative path', async () => {
  const module = await manageSurface();
  const runManage = module.runManage;
  const dir = mkdtempSync(join(tmpdir(), FIXTURE_PREFIX));
  try {
    writeConfig(dir);
    const { Writable } = await import('node:stream');
    const chunks = [];
    const sink = new Writable({
      write(chunk, encoding, callback) {
        chunks.push(chunk.toString('utf8'));
        callback();
      },
    });
    assert.equal(runManage(['init', '--config', 'config.json', '--confirm'], {
      stdout: sink,
      stderr: sink,
      cwd: dir,
      now: () => CLOCK,
    }), 0);
    assert.equal(chunks.length > 0, true);
    assert.equal(JSON.parse(chunks.join('')).command, 'init');
    assert.equal(existsSync(join(dir, 'memory.sqlite3')), true);

    writeFileSync(join(dir, 'ingest.json'), JSON.stringify({
      captureId: 'c-cwd',
      text: 'cwd text',
      sourceUrl: `${ORIGIN}/cwd`,
      observedAt: CLOCK,
      coverage: 'completeWithinScope',
      extractionScope: 'main-frame-loaded-text',
    }));
    const ingestChunks = [];
    const ingestSink = new Writable({ write(chunk, encoding, callback) { ingestChunks.push(chunk.toString('utf8')); callback(); } });
    assert.equal(runManage(['ingest', '--config', 'config.json', '--grant', 'g1', '--input', 'ingest.json', '--confirm'], {
      stdout: ingestSink,
      stderr: ingestSink,
      cwd: dir,
      now: () => CLOCK,
    }), 0, ingestChunks.join(''));
    assert.equal(JSON.parse(ingestChunks.join('')).bytes, 8);

    const exportChunks = [];
    const exportSink = new Writable({ write(chunk, encoding, callback) { exportChunks.push(chunk.toString('utf8')); callback(); } });
    assert.equal(runManage(['export', '--config', 'config.json', '--grant', 'g1', '--out', 'cwd-export.jsonl', '--confirm'], {
      stdout: exportSink,
      stderr: exportSink,
      cwd: dir,
      now: () => CLOCK + 10,
    }), 0, exportChunks.join(''));
    assert.equal(existsSync(join(dir, 'cwd-export.jsonl')), true);
    assert.equal(exportChunks.join('').includes(dir), false);
  } finally {
    assertOwnedTempDir(dir);
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
  }
});

test('runManage refuses to report verified or ready for a corrupt store', async () => {
  const module = await manageSurface();
  const runManage = module.runManage;
  const dir = mkdtempSync(join(tmpdir(), FIXTURE_PREFIX));
  try {
    const configPath = writeConfig(dir);
    const storePath = join(dir, 'memory.sqlite3');
    const initIo = captureIo();
    assert.equal(runManage(['init', '--config', configPath, '--confirm'], { stdout: initIo.stdout, stderr: initIo.stderr, now: () => CLOCK }), 0);
    writeFileSync(storePath, Buffer.alloc(4096, 0x41));
    const verifyIo = captureIo();
    const verifyExit = runManage(['verify', '--config', configPath], { stdout: verifyIo.stdout, stderr: verifyIo.stderr, now: () => CLOCK });
    assert.notEqual(verifyExit, 0);
    assert.equal(verifyIo.out.length, 0);
    const payload = JSON.parse(verifyIo.err.join(''));
    assert.equal(payload.error.startsWith('E_'), true);
    assert.equal(verifyIo.err.join('').includes('verified'), false);
    assert.equal(verifyIo.err.join('').includes(storePath), false);
  } finally {
    assertOwnedTempDir(dir);
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
  }
});

test('manage.mjs runs as a real node CLI with production reindex and bounded ingest input', async () => {
  const dir = mkdtempSync(join(tmpdir(), FIXTURE_PREFIX));
  try {
    const configPath = writeConfig(dir);
    const managePath = fileURLToPath(new URL('../src/manage.mjs', import.meta.url));
    const help = spawnSync(process.execPath, [managePath, '--help'], { cwd: dir, encoding: 'utf8' });
    assert.equal(help.status, 0, help.stderr);
    assert.match(help.stdout, /Usage: runManage/);
    assert.equal(help.stderr, '');

    const init = spawnSync(process.execPath, [managePath, 'init', '--config', configPath, '--confirm'], { cwd: dir, encoding: 'utf8' });
    assert.equal(init.status, 0, init.stderr);
    assert.equal(JSON.parse(init.stdout).ok, true);

    writeFileSync(join(dir, 'cli.json'), JSON.stringify({
      captureId: 'c-child',
      text: `child text ${ORIGIN}/child`,
      sourceUrl: `${ORIGIN}/child`,
      observedAt: CLOCK,
      coverage: 'completeWithinScope',
      extractionScope: 'main-frame-loaded-text',
    }));
    const ingest = spawnSync(process.execPath, [managePath, 'ingest', '--config', configPath, '--grant', 'g1', '--input', join(dir, 'cli.json'), '--confirm'], { cwd: dir, encoding: 'utf8' });
    assert.equal(ingest.status, 0, ingest.stderr);
    assert.equal(JSON.parse(ingest.stdout).command, 'ingest');

    const reindex = spawnSync(process.execPath, [managePath, 'reindex', '--config', configPath, '--grant', 'g1', '--confirm'], { cwd: dir, encoding: 'utf8' });
    assert.equal(reindex.status, 0, reindex.stderr);
    const reindexed = JSON.parse(reindex.stdout);
    assert.equal(reindexed.indexedLinks, 1);
    assert.equal(reindexed.chunkerVersion, 'wm06-chunk-v1');
    assert.equal(reindexed.linkExtractorVersion, 'wm08-links-v1');

    const status = spawnSync(process.execPath, [managePath, 'status', '--config', configPath, '--grant', 'g1'], { cwd: dir, encoding: 'utf8' });
    assert.equal(status.status, 0, status.stderr);
    assert.equal(JSON.parse(status.stdout).counts.links, 1);

    const oversized = join(dir, 'oversized.json');
    writeFileSync(oversized, Buffer.concat([Buffer.from('{"text":"'), Buffer.alloc(1048577, 0x41)]));
    const rejected = spawnSync(process.execPath, [managePath, 'ingest', '--config', configPath, '--grant', 'g1', '--input', oversized, '--confirm'], { cwd: dir, encoding: 'utf8' });
    assert.equal(rejected.status, 1);
    assert.equal(JSON.parse(rejected.stderr).error, 'E_BAD_ARGS');
    assert.equal(rejected.stdout, '');

    const missing = spawnSync(process.execPath, [managePath, 'status', '--config', configPath, '--grant', 'g1', '--nope', 'x'], { cwd: dir, encoding: 'utf8' });
    assert.equal(missing.status, 2);
    assert.equal(JSON.parse(missing.stderr).error, 'E_USAGE');
  } finally {
    assertOwnedTempDir(dir);
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
  }
});

test('runManage verify and init fail on a tampered tombstone chain even when core store verification passes', async () => {
  const module = await manageSurface();
  const runManage = module.runManage;
  const dir = mkdtempSync(join(tmpdir(), FIXTURE_PREFIX));
  try {
    const configPath = writeConfig(dir);
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    const setup = openStore({ config, mode: 'readwrite', create: true, now: () => CLOCK });
    setup.bind('g1').ingest(input({ captureId: 'c-chain', text: 'chain text' }));
    setup.close();

    const forgetIo = captureIo();
    assert.equal(runManage(['forget', '--config', configPath, '--grant', 'g1', '--capture', 'c-chain', '--confirm'], { stdout: forgetIo.stdout, stderr: forgetIo.stderr, now: () => CLOCK + 10 }), 0, forgetIo.err.join(''));

    const storePath = join(dir, 'memory.sqlite3');
    const tamper = new DatabaseSync(storePath);
    try {
      const row = tamper.prepare('SELECT ledger_seq, chain_hash FROM tombstones ORDER BY ledger_seq ASC LIMIT 1').get();
      assert.equal(Number.isSafeInteger(row.ledger_seq), true);
      tamper.prepare('UPDATE tombstones SET chain_hash = ? WHERE ledger_seq = ?').run('0'.repeat(64), row.ledger_seq);
    } finally {
      tamper.close();
    }

    const verifyIo = captureIo();
    const verifyExit = runManage(['verify', '--config', configPath], { stdout: verifyIo.stdout, stderr: verifyIo.stderr, now: () => CLOCK + 20 });
    assert.notEqual(verifyExit, 0);
    assert.equal(verifyIo.out.length, 0);
    const verifyPayload = JSON.parse(verifyIo.err.join(''));
    assert.equal(verifyPayload.error, 'E_LEDGER_INVALID');
    assert.equal(verifyIo.err.join('').includes('verified'), false);
    assert.equal(verifyIo.err.join('').includes(storePath), false);

    const initIo = captureIo();
    const initExit = runManage(['init', '--config', configPath, '--confirm'], { stdout: initIo.stdout, stderr: initIo.stderr, now: () => CLOCK + 20 });
    assert.notEqual(initExit, 0);
    assert.equal(initIo.out.length, 0);
    assert.equal(JSON.parse(initIo.err.join('')).error, 'E_LEDGER_INVALID');
    assert.equal(initIo.err.join('').includes('ready'), false);
  } finally {
    assertOwnedTempDir(dir);
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
  }
});
