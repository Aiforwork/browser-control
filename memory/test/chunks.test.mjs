import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import * as chunkModule from '../src/chunks.mjs';
import {
  CHUNKER_VERSION,
  OFFSET_UNIT,
  ChunkPlannerError,
  planChunks,
} from '../src/chunks.mjs';
import { MemoryError } from '../src/errors.mjs';
import { openStore } from '../src/store.mjs';
import { canonicalJson, normalizeSearchText, sha256Hex } from '../src/text.mjs';

const CHUNK_KEYS = [
  'blockKind',
  'endOffset',
  'headingPath',
  'ordinal',
  'searchText',
  'startOffset',
  'text',
  'textSha256',
];
const PLAN_KEYS = ['chunkerVersion', 'chunks', 'offsetUnit', 'totalChars'];
const MAX_CHUNK = 2048;

const sha256 = (value) => createHash('sha256').update(value, 'utf8').digest('hex');
const hasLoneSurrogate = (value) => !value.isWellFormed();

function assertPlan(raw) {
  const plan = planChunks(raw);
  assert.deepEqual(Object.keys(plan).sort(), PLAN_KEYS);
  assert.equal(plan.chunkerVersion, CHUNKER_VERSION);
  assert.equal(plan.offsetUnit, OFFSET_UNIT);
  assert.equal(plan.totalChars, raw.length);
  assert.equal(plan.chunks.map((chunk) => chunk.text).join(''), raw);
  assert.ok(Object.isFrozen(plan));
  assert.ok(Object.isFrozen(plan.chunks));

  let cursor = 0;
  plan.chunks.forEach((chunk, index) => {
    assert.deepEqual(Object.keys(chunk).sort(), CHUNK_KEYS);
    assert.equal(chunk.ordinal, index);
    assert.equal(chunk.startOffset, cursor);
    assert.equal(chunk.endOffset, cursor + chunk.text.length);
    assert.equal(raw.slice(chunk.startOffset, chunk.endOffset), chunk.text);
    assert.ok(chunk.text.length > 0);
    assert.ok(chunk.text.length <= MAX_CHUNK);
    assert.ok(!hasLoneSurrogate(chunk.text));
    assert.equal(chunk.textSha256, sha256(chunk.text));
    assert.ok(Array.isArray(chunk.headingPath));
    assert.ok(Object.isFrozen(chunk.headingPath));
    assert.ok(['heading', 'table', 'paragraph', 'mixed'].includes(chunk.blockKind));
    assert.ok(Object.isFrozen(chunk));
    cursor = chunk.endOffset;
  });
  assert.equal(cursor, raw.length);
  return plan;
}

const codeOf = (code) => (error) => error instanceof ChunkPlannerError && error.code === code;

test('empty text yields an empty plan', () => {
  const plan = assertPlan('');
  assert.equal(plan.totalChars, 0);
  assert.deepEqual(plan.chunks, []);
});

test('single paragraph keeps its line ending and exact offsets', () => {
  const raw = 'Hello world\n';
  const plan = assertPlan(raw);
  assert.equal(plan.chunks.length, 1);
  assert.deepEqual(
    { ...plan.chunks[0] },
    {
      ordinal: 0,
      startOffset: 0,
      endOffset: raw.length,
      text: raw,
      textSha256: sha256(raw),
      searchText: 'hello world',
      headingPath: [],
      blockKind: 'paragraph',
    },
  );
});

test('vietnamese text normalizes for search without changing chunk text', () => {
  const raw = 'Xin chào thế giới\n\nTôi là Đức.\n';
  const plan = assertPlan(raw);
  assert.equal(plan.chunks.length, 2);
  assert.equal(plan.chunks[0].text, 'Xin chào thế giới\n\n');
  assert.equal(plan.chunks[1].text, 'Tôi là Đức.\n');
  assert.equal(plan.chunks[0].searchText, 'xin chao the gioi');
  assert.equal(plan.chunks[1].searchText, 'toi la duc');
  assert.equal(plan.chunks[0].blockKind, 'paragraph');
  assert.equal(plan.chunks[1].blockKind, 'paragraph');
});

test('search text maps d-stroke, strips marks and collapses punctuation', () => {
  const plan = assertPlan('Ế ĐỨC,  ok!\n');
  assert.equal(plan.chunks[0].searchText, 'e duc ok');
});

test('supplementary characters are preserved verbatim', () => {
  const raw = '😀 emoji 😀\n😀\n';
  const plan = assertPlan(raw);
  assert.equal(plan.chunks[0].text, raw);
  assert.equal(plan.chunks[0].searchText, 'emoji');
});

test('crlf line endings stay exact and blank lines stay attached', () => {
  const raw = 'A\r\n\r\nB\r\n';
  const plan = assertPlan(raw);
  assert.equal(plan.chunks.length, 2);
  assert.equal(plan.chunks[0].text, 'A\r\n\r\n');
  assert.equal(plan.chunks[1].text, 'B\r\n');
});

test('crlf without a trailing newline is preserved', () => {
  const raw = 'Line one\r\nLine two';
  const plan = assertPlan(raw);
  assert.equal(plan.chunks.length, 1);
  assert.equal(plan.chunks[0].text, raw);
});

test('blank-only text stays lossless', () => {
  const raw = '\n\n';
  const plan = assertPlan(raw);
  assert.equal(plan.chunks.length, 1);
  assert.equal(plan.chunks[0].blockKind, 'paragraph');
});

test('long unbroken line splits at the utf16 limit', () => {
  const raw = 'a'.repeat(5000);
  const plan = assertPlan(raw);
  assert.deepEqual(plan.chunks.map((chunk) => chunk.text.length), [2048, 2048, 904]);
  assert.ok(plan.chunks.every((chunk) => chunk.blockKind === 'paragraph'));
});

test('long line prefers whitespace boundaries', () => {
  const raw = `${'a'.repeat(2000)} ${'b'.repeat(2000)}`;
  const plan = assertPlan(raw);
  assert.equal(plan.chunks[0].text.length, 2001);
  assert.ok(plan.chunks[0].text.endsWith(' '));
  assert.ok(plan.chunks[1].text.startsWith('b'));
});

test('split never breaks a surrogate pair', () => {
  const raw = `a${'😀'.repeat(2000)}`;
  const plan = assertPlan(raw);
  assert.deepEqual(plan.chunks.map((chunk) => chunk.text.length), [2047, 1954]);
  for (const chunk of plan.chunks) {
    assert.ok(chunk.text.isWellFormed());
    const last = chunk.text.charCodeAt(chunk.text.length - 1);
    assert.ok(!(last >= 0xd800 && last <= 0xdbff), 'chunk must not end on a high surrogate');
  }
});

test('surrogate pair at a codepoint limit is not split even from whitespace', () => {
  const raw = `${' '.repeat(2047)}😀${'a'.repeat(10)}`;
  const plan = assertPlan(raw);
  assert.ok(plan.chunks[0].text.length <= MAX_CHUNK);
  assert.ok(plan.chunks.every((chunk) => chunk.text.isWellFormed()));
});

test('headings flush and heading paths nest by level', () => {
  const raw = [
    '# Title',
    'Intro',
    '',
    '## Part A',
    'Text A',
    '',
    '### Deep',
    'Text B',
    '',
    '## Part B',
    'Text C',
    '',
  ].join('\n');
  const plan = assertPlan(raw);
  assert.equal(plan.chunks.length, 4);
  assert.deepEqual(plan.chunks.map((chunk) => chunk.headingPath), [
    ['Title'],
    ['Title', 'Part A'],
    ['Title', 'Part A', 'Deep'],
    ['Title', 'Part B'],
  ]);
  assert.equal(plan.chunks[0].blockKind, 'mixed');
  assert.ok(plan.chunks[0].text.startsWith('# Title\n'));
  assert.ok(plan.chunks[3].text.startsWith('## Part B\n'));
});

test('heading-only chunk classifies as heading', () => {
  const plan = assertPlan('# Only\n');
  assert.equal(plan.chunks.length, 1);
  assert.equal(plan.chunks[0].blockKind, 'heading');
  assert.deepEqual(plan.chunks[0].headingPath, ['Only']);
});

test('heading without a space is plain text', () => {
  const plan = assertPlan('#NotAHeading\n');
  assert.equal(plan.chunks[0].blockKind, 'paragraph');
  assert.deepEqual(plan.chunks[0].headingPath, []);
});

test('pipe table rows stay together and split from paragraphs', () => {
  const raw = 'Intro\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\nAfter\n';
  const plan = assertPlan(raw);
  assert.equal(plan.chunks.length, 3);
  assert.equal(plan.chunks[0].text, 'Intro\n\n');
  assert.equal(plan.chunks[0].blockKind, 'paragraph');
  assert.equal(plan.chunks[1].text, '| a | b |\n| --- | --- |\n| 1 | 2 |\n\n');
  assert.equal(plan.chunks[1].blockKind, 'table');
  assert.equal(plan.chunks[2].text, 'After\n');
  assert.equal(plan.chunks[2].blockKind, 'paragraph');
});

test('tsv rows classify as table', () => {
  const plan = assertPlan('a\tb\nc\td\n');
  assert.equal(plan.chunks.length, 1);
  assert.equal(plan.chunks[0].blockKind, 'table');
});

test('table rows split only when the size limit requires it', () => {
  const row = `| ${'x'.repeat(600)} |\n`;
  const raw = row.repeat(4);
  const plan = assertPlan(raw);
  assert.ok(plan.chunks.length >= 2);
  assert.ok(plan.chunks.every((chunk) => chunk.blockKind === 'table'));
  assert.ok(plan.chunks.every((chunk) => chunk.text.length <= MAX_CHUNK));
});

test('many complete lines respect the size bound', () => {
  const raw = `${'x'.repeat(100)}\n`.repeat(100);
  const plan = assertPlan(raw);
  assert.ok(plan.chunks.every((chunk) => chunk.text.length <= MAX_CHUNK));
  assert.ok(plan.chunks.every((chunk) => chunk.text.endsWith('\n')));
});

test('planning is deterministic and results are frozen copies', () => {
  const raw = '# H\n\nbody text\n';
  const first = assertPlan(raw);
  const second = planChunks(raw);
  assert.deepEqual(first, second);
  assert.notEqual(first, second);
  assert.notEqual(first.chunks, second.chunks);
  assert.notEqual(first.chunks[0], second.chunks[0]);
  assert.throws(() => {
    first.chunks[0].text = 'mutated';
  }, TypeError);
  assert.throws(() => {
    first.chunks.pop();
  }, TypeError);
  assert.throws(() => {
    first.chunks[0].headingPath.push('mutated');
  }, TypeError);
  assert.throws(() => {
    first.totalChars = 0;
  }, TypeError);
  assert.equal(planChunks(raw).chunks.map((chunk) => chunk.text).join(''), raw);
});

test('plain object output has no revision or coverage fields', () => {
  const plan = assertPlan('text\n');
  assert.equal('coverage' in plan, false);
  assert.equal('truncated' in plan, false);
  assert.equal('revision' in plan, false);
});

test('rejects non-string input with bad args', () => {
  for (const value of [undefined, null, 42, true, {}, [], Symbol('x'), () => {}]) {
    assert.throws(() => planChunks(value), codeOf('E_BAD_ARGS'));
  }
});

test('rejects lone surrogates with bad args', () => {
  assert.throws(() => planChunks('\ud800'), codeOf('E_BAD_ARGS'));
  assert.throws(() => planChunks('a\udc00b'), codeOf('E_BAD_ARGS'));
  assert.throws(() => planChunks('\ud800\ud800'), codeOf('E_BAD_ARGS'));
  assert.equal(assertPlan('\ud83d\ude00').chunks[0].text, '\ud83d\ude00');
});

test('accepts exactly 262144 utf8 bytes and rejects one byte more', () => {
  const exact = 'a'.repeat(262144);
  const plan = assertPlan(exact);
  assert.equal(plan.totalChars, 262144);
  assert.throws(() => planChunks('a'.repeat(262145)), codeOf('E_ENTRY_TOO_LARGE'));
});

test('quota counts utf8 bytes, not js string length', () => {
  assert.throws(
    () => planChunks('ế'.repeat(131072)),
    codeOf('E_ENTRY_TOO_LARGE'),
  );
  const emoji = '😀'.repeat(65536);
  assert.equal(emoji.length, 131072);
  const plan = assertPlan(emoji);
  assert.equal(plan.totalChars, 131072);
  assert.ok(plan.chunks.every((chunk) => chunk.text.length <= MAX_CHUNK));
});

test('module has no io, timers or import side effects', async () => {
  const source = await readFile(new URL('../src/chunks.mjs', import.meta.url), 'utf8');
  for (const token of [
    'node:fs',
    'node:net',
    'node:http',
    'child_process',
    'setTimeout',
    'setInterval',
    'indexedDB',
    'localStorage',
    'fetch(',
  ]) {
    assert.ok(!source.includes(token), `unexpected token ${token}`);
  }
});

test('planning is synchronous', () => {
  assert.ok(!(planChunks('x') instanceof Promise));
});

const NOW = 1700000000000;
const DAY_MS = 86400000;
const STAGE_B_PREFIX = 'wm06-index-';
const INDEX_KEYS = ['chunkerVersion', 'indexedChunks', 'revisionId'];
const REBUILD_KEYS = ['chunkerVersion', 'indexedChunks', 'revisions'];
const CHUNK_INSERT = 'INSERT INTO chunks (grant_id, revision_id, capture_id, chunk_id, ordinal, start_offset, end_offset, offset_unit, chunker_version, text, text_sha256, search_text, heading_path, block_kind) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';
const TOMBSTONE_INSERT = 'INSERT INTO tombstones (tombstone_id, grant_id, kind, target_hash, reason_code, reason_text, created_at, prior_counts_json, schema_version, prev_hash, chain_hash, ledger_seq) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';

function requireIndexer() {
  if (typeof chunkModule.indexRevision !== 'function' || typeof chunkModule.rebuild !== 'function') {
    throw new Error(
      'Stage B indexer is not implemented: memory/src/chunks.mjs must export '
      + 'indexRevision(internal, revisionId, { now }) and rebuild(internal, { now }).',
    );
  }
}

function stageBDir() {
  return mkdtempSync(join(tmpdir(), STAGE_B_PREFIX));
}

function assertOwnedStageBDir(dir) {
  const root = resolve(tmpdir());
  const target = resolve(dir);
  assert.equal(target.startsWith(root + sep), true, `temp path escaped the system temp root: ${target}`);
  assert.equal(basename(target).startsWith(STAGE_B_PREFIX), true, `unexpected temp dir name: ${target}`);
}

const stageBGrant = (over = {}) => ({
  grantId: 'g1',
  workspaceId: 'ws1',
  browserInstanceId: 'br1',
  originScope: 'https://example.com',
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

function stageBConfig(path, over = {}) {
  return {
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
    grants: over.grants ?? [stageBGrant()],
  };
}

function stageBFixture(over = {}) {
  const dir = stageBDir();
  const path = join(dir, 'memory.sqlite3');
  const opened = [];
  return {
    dir,
    path,
    config: stageBConfig(path, over),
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
      assertOwnedStageBDir(dir);
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
    },
  };
}

function stageBOpen(f, { now = NOW, create = true, config = f.config } = {}) {
  return f.track(openStore({ config, mode: 'readwrite', create, now: () => now }));
}

const stageBInput = (over = {}) => ({
  text: 'Xin chao the gioi\n\n# Tieu de\n\nNoi dung.\n',
  sourceUrl: 'https://example.com/page',
  observedAt: NOW,
  coverage: 'completeWithinScope',
  extractionScope: 'main-frame-loaded-text',
  ...over,
});

const codeOfStageB = (expected) => (error) => {
  assert.equal(error && error.code, expected, error && error.stack);
  return true;
};

const ftsTableFor = (grantId) => `fts_g_${sha256Hex(grantId)}`;

function chunkRows(db, grantId, revisionId = null) {
  const sql = revisionId === null
    ? 'SELECT * FROM chunks WHERE grant_id = ? ORDER BY revision_id, ordinal'
    : 'SELECT * FROM chunks WHERE grant_id = ? AND revision_id = ? ORDER BY ordinal';
  const args = revisionId === null ? [grantId] : [grantId, revisionId];
  return db.prepare(sql).all(...args);
}

function ftsRows(db, table) {
  return db.prepare(`SELECT rowid, search_text, chunk_id, revision_id, capture_id FROM "${table}" ORDER BY rowid`).all();
}

function rawRows(db, grantId) {
  return db.prepare('SELECT revision_id, text, text_sha256, bytes, coverage, extraction_scope, received_at, expires_at FROM raw_revisions WHERE grant_id = ? ORDER BY revision_id').all(grantId);
}

function captureRows(db, grantId) {
  return db.prepare('SELECT capture_id, source_url, latest_revision_id, state, bytes FROM captures WHERE grant_id = ? ORDER BY capture_id').all(grantId);
}

test('stage B fixture seeds real chunks and FTS rows through the trusted handle', () => {
  const f = stageBFixture();
  try {
    const raw = 'Fixture smoke\n\n𐐷 phiên bản\n';
    const store = stageBOpen(f);
    const bound = store.bind('g1');
    const ingested = bound.ingest(stageBInput({ captureId: 'c_smoke', text: raw }));
    const internal = bound.internal();
    const plan = planChunks(raw);
    assert.ok(plan.chunks.length >= 2);

    const insertChunk = internal.db.prepare(CHUNK_INSERT);
    const insertFts = internal.db.prepare(`INSERT INTO "${internal.ftsTable}" (search_text, chunk_id, revision_id, capture_id) VALUES (?, ?, ?, ?)`);
    internal.tx(() => {
      for (const chunk of plan.chunks) {
        const chunkId = `k_${sha256Hex(canonicalJson(['g1', ingested.revisionId, CHUNKER_VERSION, chunk.ordinal, chunk.startOffset, chunk.endOffset]))}`;
        insertChunk.run('g1', ingested.revisionId, 'c_smoke', chunkId, chunk.ordinal, chunk.startOffset, chunk.endOffset, OFFSET_UNIT, CHUNKER_VERSION, chunk.text, chunk.textSha256, normalizeSearchText(chunk.text), canonicalJson(chunk.headingPath), chunk.blockKind);
        insertFts.run(chunk.searchText, chunkId, ingested.revisionId, 'c_smoke');
      }
    });

    const rows = chunkRows(internal.db, 'g1', ingested.revisionId);
    assert.equal(rows.length, plan.chunks.length);
    assert.equal(rows.map((row) => row.text).join(''), raw);
    assert.equal(ftsRows(internal.db, internal.ftsTable).length, plan.chunks.length);
    assert.equal(internal.db.prepare(`SELECT COUNT(*) AS total FROM "${internal.ftsTable}" WHERE search_text MATCH ?`).get('phien*').total, 1);
    assert.ok('𐐷'.length === 2 && [...raw].length === raw.length - 1);
    assert.equal(
      rows.reduce((total, row) => total + (row.end_offset - row.start_offset), 0),
      raw.length,
    );
    assert.equal(store.verify().ok, true);
  } finally {
    f.cleanup();
  }
});

test('stage B exposes indexRevision and rebuild as functions', () => {
  assert.equal(typeof chunkModule.indexRevision, 'function', 'indexRevision export is missing');
  assert.equal(typeof chunkModule.rebuild, 'function', 'rebuild export is missing');
});

test('indexRevision stores exact plan slices, deterministic ids and searchable FTS rows', () => {
  requireIndexer();
  const f = stageBFixture();
  try {
    const raw = '# Tiêu đề\n\nXin chào thế giới 𐐷\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\nCafé Đức\n';
    const store = stageBOpen(f);
    const bound = store.bind('g1');
    const ingested = bound.ingest(stageBInput({ captureId: 'c_idx', text: raw, coverage: 'partial' }));
    const internal = bound.internal();
    assert.equal(internal.ftsTable, ftsTableFor('g1'));

    const result = chunkModule.indexRevision(internal, ingested.revisionId, { now: NOW + 500 });
    assert.deepEqual(Object.keys(result).sort(), INDEX_KEYS);
    assert.ok(Object.isFrozen(result));
    assert.equal(result.revisionId, ingested.revisionId);
    assert.equal(result.chunkerVersion, CHUNKER_VERSION);

    const plan = planChunks(raw);
    assert.equal(result.indexedChunks, plan.chunks.length);
    assert.equal(plan.offsetUnit, 'utf16-code-unit');
    assert.equal(plan.chunks.reduce((total, chunk) => total + chunk.text.length, 0), raw.length);
    assert.equal(plan.chunks[plan.chunks.length - 1].endOffset, raw.length);

    const rawAfter = rawRows(internal.db, 'g1');
    assert.equal(rawAfter.length, 1);
    assert.equal(rawAfter[0].coverage, 'partial');
    assert.equal(rawAfter[0].text, raw);
    assert.equal(rawAfter[0].text_sha256, ingested.textSha256);

    const rows = chunkRows(internal.db, 'g1', ingested.revisionId);
    assert.equal(rows.length, plan.chunks.length);
    rows.forEach((row, index) => {
      const chunk = plan.chunks[index];
      assert.equal(row.ordinal, index);
      assert.equal(row.start_offset, chunk.startOffset);
      assert.equal(row.end_offset, chunk.endOffset);
      assert.equal(row.text, chunk.text);
      assert.equal(row.text, raw.slice(chunk.startOffset, chunk.endOffset));
      assert.equal(row.text_sha256, chunk.textSha256);
      assert.equal(row.search_text, chunk.searchText);
      assert.equal(row.search_text, normalizeSearchText(chunk.text));
      assert.equal(row.heading_path, canonicalJson(chunk.headingPath));
      assert.equal(row.block_kind, chunk.blockKind);
      assert.equal(row.chunker_version, CHUNKER_VERSION);
      assert.equal(row.offset_unit, 'utf16-code-unit');
      assert.equal(
        row.chunk_id,
        `k_${sha256Hex(canonicalJson(['g1', ingested.revisionId, CHUNKER_VERSION, chunk.ordinal, chunk.startOffset, chunk.endOffset]))}`,
      );
    });

    assert.equal(rows.map((row) => row.text).join(''), raw, 'chunks must reconstruct the raw revision byte for byte');

    const matches = internal.db
      .prepare(`SELECT chunk_id FROM "${internal.ftsTable}" WHERE search_text MATCH ?`)
      .all('chao*');
    assert.equal(matches.length, 1);
    assert.equal(matches[0].chunk_id, rows[plan.chunks.findIndex((chunk) => chunk.searchText.includes('chao'))].chunk_id);
    assert.equal(ftsRows(internal.db, internal.ftsTable).length, plan.chunks.length);
    assert.equal(store.verify().ok, true);
  } finally {
    f.cleanup();
  }
});

test('indexing the same revision twice is idempotent and deterministic', () => {
  requireIndexer();
  const f = stageBFixture();
  try {
    const store = stageBOpen(f);
    const bound = store.bind('g1');
    const ingested = bound.ingest(stageBInput({ captureId: 'c_idem', text: 'Mot\n\nHai\n\nBa\n' }));
    const internal = bound.internal();

    const first = chunkModule.indexRevision(internal, ingested.revisionId, { now: NOW });
    const chunkSnapshot = chunkRows(internal.db, 'g1');
    const ftsSnapshot = ftsRows(internal.db, internal.ftsTable);
    const second = chunkModule.indexRevision(internal, ingested.revisionId, { now: NOW + 1000 });

    assert.deepEqual(second, first);
    assert.notEqual(first, second);

    const defaulted = chunkModule.indexRevision(internal, ingested.revisionId);
    assert.deepEqual(defaulted, first);
    assert.deepEqual(chunkRows(internal.db, 'g1'), chunkSnapshot);
    assert.deepEqual(ftsRows(internal.db, internal.ftsTable), ftsSnapshot);
  } finally {
    f.cleanup();
  }
});

test('rebuild indexes every active revision including historical ones, deterministically', () => {
  requireIndexer();
  const f = stageBFixture();
  try {
    const store = stageBOpen(f);
    const bound = store.bind('g1');
    const firstRevision = bound.ingest(stageBInput({ captureId: 'c_hist', text: 'Phien ban mot\n' }));
    const secondRevision = bound.ingest(stageBInput({ captureId: 'c_hist', text: 'Phien ban hai\n\nChi tiet\n' }));
    assert.notEqual(firstRevision.revisionId, secondRevision.revisionId);
    const internal = bound.internal();

    const rebuilt = chunkModule.rebuild(internal, { now: NOW + 2000 });
    assert.deepEqual(Object.keys(rebuilt).sort(), REBUILD_KEYS);
    assert.ok(Object.isFrozen(rebuilt));
    assert.equal(rebuilt.chunkerVersion, CHUNKER_VERSION);
    assert.equal(rebuilt.revisions, 2);
    assert.equal(
      rebuilt.indexedChunks,
      planChunks('Phien ban mot\n').chunks.length + planChunks('Phien ban hai\n\nChi tiet\n').chunks.length,
    );
    const snapshot = chunkRows(internal.db, 'g1');
    const ftsSnapshot = ftsRows(internal.db, internal.ftsTable);
    assert.equal(snapshot.length, rebuilt.indexedChunks);
    assert.equal(ftsSnapshot.length, rebuilt.indexedChunks);

    const again = chunkModule.rebuild(internal, { now: NOW + 3000 });
    assert.deepEqual(again, rebuilt);
    assert.deepEqual(chunkRows(internal.db, 'g1'), snapshot);
    assert.deepEqual(ftsRows(internal.db, internal.ftsTable), ftsSnapshot);
  } finally {
    f.cleanup();
  }
});

test('indexing needs allowIngest, not allowRead', () => {
  requireIndexer();
  const f = stageBFixture({ grants: [stageBGrant({ allowRead: false })] });
  try {
    const store = stageBOpen(f);
    const bound = store.bind('g1');
    const ingested = bound.ingest(stageBInput({ captureId: 'c_writeonly', text: 'Write only text\n' }));
    assert.throws(() => bound.reader(), codeOfStageB('E_GRANT_DENIED'));

    const internal = bound.internal();
    const result = chunkModule.indexRevision(internal, ingested.revisionId, { now: NOW });
    assert.equal(result.indexedChunks, planChunks('Write only text\n').chunks.length);
    assert.equal(chunkRows(internal.db, 'g1', ingested.revisionId).length, result.indexedChunks);
  } finally {
    f.cleanup();
  }
});

test('cross-grant indexing keeps records and FTS isolated', () => {
  const grants = [stageBGrant(), stageBGrant({ grantId: 'g2', label: 'Second' })];
  requireIndexer();
  const f = stageBFixture({ grants });
  try {
    const store = stageBOpen(f);
    const one = store.bind('g1');
    const two = store.bind('g2');
    const oneRevision = one.ingest(stageBInput({ captureId: 'c_one', text: 'Alpha one\n' }));
    const twoRevision = two.ingest(stageBInput({ captureId: 'c_two', text: 'Beta two\n' }));
    const oneInternal = one.internal();
    const twoInternal = two.internal();
    assert.notEqual(oneInternal.ftsTable, twoInternal.ftsTable);

    chunkModule.indexRevision(oneInternal, oneRevision.revisionId, { now: NOW });
    const oneChunks = chunkRows(oneInternal.db, 'g1');
    const oneFts = ftsRows(oneInternal.db, oneInternal.ftsTable);

    chunkModule.indexRevision(twoInternal, twoRevision.revisionId, { now: NOW });
    chunkModule.rebuild(twoInternal, { now: NOW + 1000 });

    assert.deepEqual(chunkRows(oneInternal.db, 'g1'), oneChunks);
    assert.deepEqual(ftsRows(oneInternal.db, oneInternal.ftsTable), oneFts);
    assert.deepEqual(chunkRows(twoInternal.db, 'g1'), oneChunks);
    assert.deepEqual(ftsRows(twoInternal.db, oneInternal.ftsTable), oneFts);
    const twoChunks = chunkRows(twoInternal.db, 'g2');
    assert.ok(twoChunks.length > 0);
    for (const row of twoChunks) {
      assert.equal(row.grant_id, 'g2');
    }
    assert.ok(twoChunks.every((row) => row.chunk_id.startsWith('k_')));
    const twoFts = ftsRows(twoInternal.db, twoInternal.ftsTable);
    assert.equal(twoFts.length, twoChunks.length);
    assert.ok(twoFts.every((row) => row.revision_id === twoRevision.revisionId));
    assert.ok(twoFts.every((row) => row.capture_id === 'c_two'));
    const oneChunkIds = new Set(oneChunks.map((row) => row.chunk_id));
    assert.ok(twoFts.every((row) => !oneChunkIds.has(row.chunk_id)));
    assert.ok(oneFts.every((row) => row.revision_id === oneRevision.revisionId));
    assert.ok(oneFts.every((row) => row.capture_id === 'c_one'));
    assert.equal(
      twoInternal.db.prepare(`SELECT COUNT(*) AS total FROM "${twoInternal.ftsTable}" WHERE search_text MATCH ?`).get('alpha*').total,
      0,
    );
    assert.equal(
      twoInternal.db.prepare(`SELECT COUNT(*) AS total FROM "${twoInternal.ftsTable}" WHERE search_text MATCH ?`).get('beta*').total,
      1,
    );
  } finally {
    f.cleanup();
  }
});

test('indexing and rebuilding never mutate raw revisions or captures', () => {
  requireIndexer();
  const f = stageBFixture();
  try {
    const store = stageBOpen(f);
    const bound = store.bind('g1');
    const ingested = bound.ingest(stageBInput({ captureId: 'c_raw', text: 'Raw text stays\n\nSecond block\n' }));
    const internal = bound.internal();
    const rawBefore = rawRows(internal.db, 'g1');
    const captureBefore = captureRows(internal.db, 'g1');
    const revision = bound.reader().getRevision(ingested.revisionId);

    chunkModule.indexRevision(internal, ingested.revisionId, { now: NOW });
    chunkModule.rebuild(internal, { now: NOW + 10 });

    assert.deepEqual(rawRows(internal.db, 'g1'), rawBefore);
    assert.deepEqual(captureRows(internal.db, 'g1'), captureBefore);
    const after = bound.reader().getRevision(ingested.revisionId);
    assert.equal(after.text, revision.text);
    assert.equal(after.textSha256, revision.textSha256);
    assert.equal(after.bytes, revision.bytes);
    assert.equal(sha256Hex(after.text), revision.textSha256);
  } finally {
    f.cleanup();
  }
});

test('missing, forgotten, expired and tombstoned revisions fail as generic E_NOT_FOUND without writes', () => {
  requireIndexer();
  const f = stageBFixture();
  try {
    const store = stageBOpen(f);
    const bound = store.bind('g1');
    const hiddenRevision = bound.ingest(stageBInput({ captureId: 'c_hidden', text: 'Hidden secret payload\n' }));
    const liveRevision = bound.ingest(stageBInput({ captureId: 'c_live', text: 'Live visible payload\n' }));
    const grantRevision = bound.ingest(stageBInput({ captureId: 'c_grant', text: 'Grant tombstone payload\n' }));
    const internal = bound.internal();

    const assertNoWrites = () => {
      assert.equal(chunkRows(internal.db, 'g1').length, 0);
      assert.equal(ftsRows(internal.db, internal.ftsTable).length, 0);
    };

    assert.throws(() => chunkModule.indexRevision(internal, 'r_missing_identity_value', { now: NOW }), (error) => {
      assert.equal(error.code, 'E_NOT_FOUND');
      assert.ok(!String(error.message).includes('r_missing_identity_value'));
      return true;
    });
    assertNoWrites();

    assert.throws(
      () => chunkModule.indexRevision(internal, hiddenRevision.revisionId, { now: hiddenRevision.expiresAt }),
      codeOfStageB('E_NOT_FOUND'),
    );
    assertNoWrites();

    internal.db.prepare("UPDATE captures SET state = 'forgotten' WHERE grant_id = ? AND capture_id = ?").run('g1', 'c_hidden');
    assert.throws(() => chunkModule.indexRevision(internal, hiddenRevision.revisionId, { now: NOW }), (error) => {
      assert.equal(error.code, 'E_NOT_FOUND');
      assert.ok(!String(error.message).includes('Hidden secret payload'));
      return true;
    });
    assertNoWrites();

    internal.db.prepare(TOMBSTONE_INSERT)
      .run('t-cap', 'g1', 'capture', sha256Hex('c_live'), 'forget', 'forgotten capture', NOW, '{}', 1, '', 'h1', 1);
    assert.throws(() => chunkModule.indexRevision(internal, liveRevision.revisionId, { now: NOW }), (error) => {
      assert.equal(error.code, 'E_NOT_FOUND');
      assert.ok(!String(error.message).includes('Live visible payload'));
      return true;
    });
    assertNoWrites();

    internal.db.prepare(TOMBSTONE_INSERT)
      .run('t-grant', 'g1', 'grant', sha256Hex('g1'), 'revoke', 'revoked grant', NOW, '{}', 1, 'h1', 'h2', 2);
    assert.throws(
      () => chunkModule.indexRevision(internal, grantRevision.revisionId, { now: NOW }),
      codeOfStageB('E_NOT_FOUND'),
    );
    assert.throws(() => chunkModule.rebuild(internal, { now: NOW }), codeOfStageB('E_NOT_FOUND'));
    assertNoWrites();
  } finally {
    f.cleanup();
  }
});

test('read-only and revoked grants cannot index', () => {
  requireIndexer();
  const f = stageBFixture();
  try {
    const store = stageBOpen(f);
    const bound = store.bind('g1');
    const ingested = bound.ingest(stageBInput({ captureId: 'c_acl', text: 'ACL text\n' }));
    const revisionId = ingested.revisionId;
    store.close();

    const readonly = f.track(openStore({ config: f.config, mode: 'readonly', now: () => NOW }));
    assert.throws(
      () => chunkModule.indexRevision(readonly.bind('g1').internal(), revisionId, { now: NOW }),
      codeOfStageB('E_READONLY'),
    );
    readonly.close();

    const revokedStore = stageBOpen(f, { create: false });
    const revokedBound = revokedStore.bind('g1');
    revokedBound.internal().db.prepare('UPDATE grants SET revoked_at = ? WHERE grant_id = ?').run(NOW, 'g1');
    assert.throws(
      () => chunkModule.indexRevision(revokedBound.internal(), revisionId, { now: NOW }),
      codeOfStageB('E_GRANT_REVOKED'),
    );
    assert.throws(() => chunkModule.rebuild(revokedBound.internal(), { now: NOW }), codeOfStageB('E_GRANT_REVOKED'));
    assert.equal(chunkRows(revokedBound.internal().db, 'g1').length, 0);
    revokedStore.close();
  } finally {
    f.cleanup();
  }
});

test('ingest-denied grant cannot index even when the revision exists', () => {
  requireIndexer();
  const f = stageBFixture();
  try {
    const writer = stageBOpen(f);
    const ingested = writer.bind('g1').ingest(stageBInput({ captureId: 'c_noingest', text: 'No ingest text\n' }));
    writer.close();

    const denied = f.track(openStore({
      config: stageBConfig(f.path, { grants: [stageBGrant({ allowIngest: false })] }),
      mode: 'readwrite',
      create: false,
      now: () => NOW,
    }));
    const deniedBound = denied.bind('g1');
    assert.throws(
      () => chunkModule.indexRevision(deniedBound.internal(), ingested.revisionId, { now: NOW }),
      codeOfStageB('E_GRANT_DENIED'),
    );
    assert.throws(() => chunkModule.rebuild(deniedBound.internal(), { now: NOW }), codeOfStageB('E_GRANT_DENIED'));
    assert.equal(chunkRows(deniedBound.internal().db, 'g1').length, 0);
    assert.equal(ftsRows(deniedBound.internal().db, deniedBound.internal().ftsTable).length, 0);
  } finally {
    f.cleanup();
  }
});

test('a SQL failure mid-index rolls back new chunks and FTS rows and keeps prior ones', () => {
  requireIndexer();
  const f = stageBFixture();
  try {
    const store = stageBOpen(f);
    const bound = store.bind('g1');
    const prior = bound.ingest(stageBInput({ captureId: 'c_prior', text: 'Prior revision\n' }));
    const target = bound.ingest(stageBInput({ captureId: 'c_fail', text: 'Line one\n\nLine two\n\nLine three\n' }));
    const internal = bound.internal();
    chunkModule.indexRevision(internal, prior.revisionId, { now: NOW });
    const priorChunks = chunkRows(internal.db, 'g1', prior.revisionId);
    const priorFts = ftsRows(internal.db, internal.ftsTable);
    assert.ok(priorChunks.length > 0);

    internal.db.exec("CREATE TRIGGER wm06_injected_fail BEFORE INSERT ON chunks WHEN NEW.ordinal = 1 BEGIN SELECT RAISE(ABORT, 'E_INJECTED_FAILURE'); END");

    assert.throws(
      () => chunkModule.indexRevision(internal, target.revisionId, { now: NOW }),
      (error) => {
        assert.equal(typeof error.code, 'string');
        assert.ok(error.code.startsWith('E_'));
        return true;
      },
    );

    internal.db.exec('DROP TRIGGER wm06_injected_fail');
    assert.equal(chunkRows(internal.db, 'g1', target.revisionId).length, 0);
    assert.deepEqual(chunkRows(internal.db, 'g1', prior.revisionId), priorChunks);
    assert.deepEqual(ftsRows(internal.db, internal.ftsTable), priorFts);
    assert.equal(store.verify().ok, true);
  } finally {
    f.cleanup();
  }
});

test('quota failure from the trusted wrapper rolls back and preserves the database', () => {
  requireIndexer();
  const f = stageBFixture();
  try {
    const store = stageBOpen(f);
    const bound = store.bind('g1');
    const ingested = bound.ingest(stageBInput({ captureId: 'c_quota', text: 'Quota text\n\nMore\n' }));
    const internal = bound.internal();
    const rawBefore = rawRows(internal.db, 'g1');

    const guarded = {
      ...internal,
      checkQuota() {
        throw new MemoryError('E_QUOTA', 'Store size exceeds the configured limit.', 'Prune expired data or raise the store limit.');
      },
    };

    assert.throws(
      () => chunkModule.indexRevision(guarded, ingested.revisionId, { now: NOW }),
      codeOfStageB('E_QUOTA'),
    );
    assert.equal(chunkRows(internal.db, 'g1').length, 0);
    assert.equal(ftsRows(internal.db, internal.ftsTable).length, 0);
    assert.deepEqual(rawRows(internal.db, 'g1'), rawBefore);
    assert.equal(store.verify().ok, true);
  } finally {
    f.cleanup();
  }
});

test('rebuild removes stale, orphaned and expired derived rows', () => {
  requireIndexer();
  const f = stageBFixture();
  try {
    const first = stageBOpen(f);
    const firstBound = first.bind('g1');
    const oldRevision = firstBound.ingest(stageBInput({ captureId: 'c_old', text: 'Old revision\n' }));
    const firstInternal = firstBound.internal();
    chunkModule.indexRevision(firstInternal, oldRevision.revisionId, { now: NOW });
    assert.ok(chunkRows(firstInternal.db, 'g1', oldRevision.revisionId).length > 0);
    first.close();

    const later = NOW + 40 * DAY_MS;
    const second = stageBOpen(f, { now: later, create: false });
    const bound = second.bind('g1');
    const liveRevision = bound.ingest(stageBInput({ captureId: 'c_live', text: 'Live revision\n\nBody\n' }));
    const internal = bound.internal();
    chunkModule.indexRevision(internal, liveRevision.revisionId, { now: later });

    internal.db.prepare(CHUNK_INSERT).run(
      'g1', liveRevision.revisionId, 'c_live', 'k_orphan', 999, 0, 1, 'utf16-code-unit',
      CHUNKER_VERSION, 'x', sha256Hex('x'), 'x', '[]', 'paragraph',
    );
    internal.db.prepare(CHUNK_INSERT).run(
      'g1', liveRevision.revisionId, 'c_live', 'k_stale', 998, 0, 1, 'utf16-code-unit',
      'wm06-chunk-v0', 'y', sha256Hex('y'), 'y', '[]', 'paragraph',
    );
    const staleFts = `INSERT INTO "${internal.ftsTable}" (search_text, chunk_id, revision_id, capture_id) VALUES (?, ?, ?, ?)`;
    internal.db.prepare(staleFts).run('x', 'k_orphan', liveRevision.revisionId, 'c_live');
    internal.db.prepare(staleFts).run('ghost', 'k_ghost', liveRevision.revisionId, 'c_live');

    const rebuilt = chunkModule.rebuild(internal, { now: NOW + 41 * DAY_MS });
    assert.equal(rebuilt.revisions, 1);
    assert.equal(rebuilt.indexedChunks, planChunks('Live revision\n\nBody\n').chunks.length);

    assert.equal(chunkRows(internal.db, 'g1', oldRevision.revisionId).length, 0, 'expired derived rows must be purged');
    const liveRows = chunkRows(internal.db, 'g1', liveRevision.revisionId);
    assert.equal(liveRows.length, rebuilt.indexedChunks);
    assert.ok(liveRows.every((row) => row.chunker_version === CHUNKER_VERSION));
    assert.ok(liveRows.every((row) => row.chunk_id !== 'k_orphan' && row.chunk_id !== 'k_stale'));

    const indexed = new Set(chunkRows(internal.db, 'g1').map((row) => row.chunk_id));
    const fts = ftsRows(internal.db, internal.ftsTable);
    assert.equal(fts.length, indexed.size);
    for (const row of fts) assert.ok(indexed.has(row.chunk_id), `orphan FTS row survived: ${row.chunk_id}`);

    assert.equal(rawRows(internal.db, 'g1').length, 2, 'rebuild must not delete raw revisions');
  } finally {
    f.cleanup();
  }
});

test('invalid arguments and invalid clocks raise E_BAD_ARGS before any write', () => {
  requireIndexer();
  const f = stageBFixture();
  try {
    const store = stageBOpen(f);
    const bound = store.bind('g1');
    const ingested = bound.ingest(stageBInput({ captureId: 'c_args', text: 'Args text\n' }));
    const internal = bound.internal();

    for (const revisionId of [undefined, null, '', 42, {}, []]) {
      assert.throws(
        () => chunkModule.indexRevision(internal, revisionId, { now: NOW }),
        codeOfStageB('E_BAD_ARGS'),
      );
    }
    for (const now of [-1, 1.5, 'soon', null, Number.MAX_SAFE_INTEGER + 2, () => NOW]) {
      assert.throws(
        () => chunkModule.indexRevision(internal, ingested.revisionId, { now }),
        codeOfStageB('E_BAD_ARGS'),
      );
      assert.throws(() => chunkModule.rebuild(internal, { now }), codeOfStageB('E_BAD_ARGS'));
    }
    assert.throws(() => chunkModule.rebuild(internal, { now: NOW, extra: true }), codeOfStageB('E_BAD_ARGS'));
    assert.equal(chunkRows(internal.db, 'g1').length, 0);
    assert.equal(ftsRows(internal.db, internal.ftsTable).length, 0);
    assert.equal(store.verify().ok, true);
  } finally {
    f.cleanup();
  }
});
