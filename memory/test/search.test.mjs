import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import { openStore } from '../src/store.mjs';
import { indexRevision } from '../src/chunks.mjs';
import { revokeGrant } from '../src/privacy.mjs';
import { sha256Hex } from '../src/text.mjs';

const NOW = 1700000000000;
const ORIGIN = 'https://example.com';
const PREFIX = 'wm07-search-';
const VN_TEXT = 'Đường phố Hà Nội đông người qua lại.\n';
const EN_TEXT = 'Quiet harbour at dawn, boats waiting.\n';
const SEARCH_KEYS = ['results', 'returned', 'hasMore', 'nextOffset', 'truncated', 'budget'];
const RESULT_KEYS = ['sourceUrl', 'score', 'revisionId', 'chunkId', 'ordinal', 'startOffset', 'endOffset', 'offsetUnit', 'coverage', 'observedAt', 'excerpt', 'freshness', 'provenance'];
const STALE_AFTER_MS = 24 * 60 * 60 * 1000;
const GRANT = {
  grantId: 'g1', workspaceId: 'ws1', browserInstanceId: 'br1', originScope: ORIGIN,
  label: 'Main', allowRead: true, allowIngest: true, allowExport: false,
  retentionDays: 30, maxCaptures: 100, maxBytes: 1048576, expiresAt: null,
};

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), PREFIX));
  const opened = [];
  const config = {
    version: 1,
    persistence: {
      enabled: true, path: join(dir, 'memory.sqlite3'), allowCustomPath: true,
      plaintextConsent: { accepted: true, version: 1, acceptedAt: 1 }, maxStoreBytes: 16777216,
    },
    mcp: { grantId: 'g1' },
    grants: [GRANT, { ...GRANT, grantId: 'g2', label: 'Second' }],
  };
  return {
    config,
    track(store) {
      opened.push(store);
      return store;
    },
    cleanup() {
      for (const store of opened) store.close();
      const target = resolve(dir);
      assert.equal(target.startsWith(resolve(tmpdir()) + sep), true, `temp path escaped the temp root: ${target}`);
      assert.equal(basename(target).startsWith(PREFIX), true, `unexpected temp dir name: ${target}`);
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
    },
  };
}

const open = (f) => f.track(openStore({ config: f.config, mode: 'readwrite', create: true, now: () => NOW }));

const ingest = (bound, over = {}) => bound.ingest({
  sourceUrl: `${ORIGIN}/page`, observedAt: NOW, coverage: 'completeWithinScope',
  extractionScope: 'main-frame-loaded-text', provenance: { sourceKind: 'caller-supplied-text' },
  ...over,
});async function loadSearch() {
  let mod;
  try {
    mod = await import('../src/search.mjs');
  } catch (error) {
    throw new Error(
      'memory/src/search.mjs is not implemented: expected exports '
      + `search, getRecord, status and TOKENIZER_VERSION wm07-nfd-strip-v1 (${error.code ?? error.message}).`,
    );
  }
  for (const name of ['search', 'getRecord', 'status']) {
    assert.equal(typeof mod[name], 'function', `search.mjs is missing the ${name} export`);
  }
  assert.equal(mod.TOKENIZER_VERSION, 'wm07-nfd-strip-v1');
  return mod;
}

const rawSnapshot = (db) => db
  .prepare('SELECT revision_id, text, text_sha256, bytes, observed_at, expires_at FROM raw_revisions WHERE grant_id = ? ORDER BY revision_id')
  .all('g1');

function seed(f) {
  const store = open(f);
  const bound = store.bind('g1');
  const vn = ingest(bound, { captureId: 'c_vn', sourceUrl: `${ORIGIN}/vn`, text: VN_TEXT });
  const en = ingest(bound, { captureId: 'c_en', sourceUrl: `${ORIGIN}/en`, text: EN_TEXT });
  const internal = bound.internal();
  indexRevision(internal, vn.revisionId, { now: NOW });
  indexRevision(internal, en.revisionId, { now: NOW });
  return { store, bound, internal, vn, en };
}

function assertOrdered(results) {
  const key = (hit) => [hit.score, hit.observedAt, hit.revisionId, hit.ordinal, hit.chunkId];
  for (let i = 1; i < results.length; i += 1) {
    const a = key(results[i - 1]);
    const b = key(results[i]);
    const slot = [0, 1, 2, 3, 4].find((index) => a[index] !== b[index]);
    if (slot === undefined) continue;
    assert.ok(slot <= 1 ? a[slot] > b[slot] : a[slot] < b[slot], 'results must order score DESC, observedAt DESC, ids ASC');
  }
}

test('fixture ingests VN and English docs, indexes chunks and matches FTS', () => {
  const f = fixture();
  try {
    const { store, bound, internal, vn, en } = seed(f);
    const reader = bound.reader();
    assert.equal(reader.getRevision(vn.revisionId).text, VN_TEXT);
    assert.equal(reader.getRevision(en.revisionId).text, EN_TEXT);
    assert.equal(reader.getRevision(vn.revisionId).sourceUrl, `${ORIGIN}/vn`);
    assert.equal(reader.getRevision(vn.revisionId).textSha256, sha256Hex(VN_TEXT));
    const chunkRows = (revisionId) => internal.db
      .prepare('SELECT chunk_id, search_text FROM chunks WHERE grant_id = ? AND revision_id = ? ORDER BY ordinal')
      .all('g1', revisionId);
    const vnMatch = chunkRows(vn.revisionId).find((row) => row.search_text.includes('duong'));
    assert.ok(vnMatch, 'normalized search text must contain the d-stroke-folded term');
    const match = (term) => internal.db
      .prepare(`SELECT chunk_id FROM "${internal.ftsTable}" WHERE search_text MATCH ?`).all(term).map((row) => row.chunk_id);
    assert.deepEqual(match('duong*'), [vnMatch.chunk_id]);
    assert.deepEqual(match('harbour*'), chunkRows(en.revisionId).map((row) => row.chunk_id));
    assert.equal(store.verify().ok, true);
  } finally {
    f.cleanup();
  }
});

test('search normalizes accents and d-stroke, scopes provenance, scores deterministically', async () => {
  const f = fixture();
  try {
    const { bound, internal, vn, en } = seed(f);
    const reader = bound.reader();
    const before = rawSnapshot(internal.db);
    const mod = await loadSearch();
    const result = mod.search(reader, { query: 'duong', maxChars: 32768 });
    assert.equal(Object.isFrozen(result), true);
    assert.equal(Object.isFrozen(result.results), true);
    for (const key of SEARCH_KEYS) assert.ok(key in result, `search output is missing ${key}`);
    assert.equal(result.returned, result.results.length);
    assert.ok(result.returned <= 10, 'default limit must be 10');
    assert.ok(result.budget.maxChars >= 1024 && result.budget.usedChars >= 0);
    assert.ok(result.results.length > 0, 'query "duong" must match the accented Vietnamese document');
    for (const hit of result.results) {
      for (const key of RESULT_KEYS) assert.ok(key in hit, `search result is missing ${key}`);
      assert.equal(Object.isFrozen(hit), true);
      assert.deepEqual([hit.offsetUnit, hit.sourceUrl, hit.revisionId], ['utf16-code-unit', `${ORIGIN}/vn`, vn.revisionId]);
      assert.ok(Number.isFinite(hit.score) && hit.score >= 0, 'score must be -bm25 (nonnegative)');
      assert.equal(typeof hit.excerpt, 'string');
      assert.ok(hit.excerpt.length > 0 && hit.excerpt.length <= 512, 'excerpt must be bounded');
      assert.ok(VN_TEXT.includes(hit.excerpt), 'excerpt must be a verbatim slice of stored raw text');
      assert.equal(hit.coverage, 'completeWithinScope');
      assert.deepEqual(hit.provenance, { sourceKind: 'caller-supplied-text' });
      assert.equal(typeof hit.freshness, 'object');
      assert.equal(hit.freshness.stale, false, 'observedAt equals now, so the hit is not stale');
      assert.equal(hit.freshness.status, 'unknown');
      assert.equal(hit.freshness.ageMs, 0);
    }
    assertOrdered(result.results);
    const english = mod.search(reader, { query: 'harbour', maxChars: 32768 });
    assert.ok(english.results.length > 0, 'English keyword must match the English document');
    assert.equal(english.results.every((hit) => hit.sourceUrl === `${ORIGIN}/en`), true);
    assert.equal(english.results.some((hit) => hit.revisionId === en.revisionId), true);
    const shape = (hits) => hits.map((hit) => [hit.chunkId, hit.score, hit.revisionId, hit.ordinal]);
    const repeat = mod.search(reader, { query: 'duong', maxChars: 32768 });
    assert.notEqual(repeat, result);
    assert.deepEqual(shape(repeat.results), shape(result.results));
    assert.deepEqual(rawSnapshot(internal.db), before);
  } finally {
    f.cleanup();
  }
});

test('getRecord returns verbatim text for revision and chunk, metadata only for capture', async () => {
  const f = fixture();
  try {
    const store = open(f);
    const bound = store.bind('g1');
    const raw = 'Zephyr \u{10437} sample line.\n\nSecond block.\n';
    const ingested = ingest(bound, { captureId: 'c_rec', sourceUrl: `${ORIGIN}/rec`, text: raw });
    const internal = bound.internal();
    indexRevision(internal, ingested.revisionId, { now: NOW });
    const reader = bound.reader();
    const chunkRow = internal.db
      .prepare('SELECT chunk_id, text, start_offset, end_offset FROM chunks WHERE grant_id = ? AND revision_id = ? ORDER BY ordinal')
      .all('g1', ingested.revisionId)[0];
    const mod = await loadSearch();
    const revision = mod.getRecord(reader, { kind: 'revision', id: ingested.revisionId, maxChars: 32768 });
    assert.equal(Object.isFrozen(revision), true);
    assert.deepEqual(
      [revision.text, revision.totalChars, revision.truncated, revision.nextOffset, revision.sourceUrl],
      [raw, raw.length, false, null, `${ORIGIN}/rec`],
    );
    assert.equal(revision.textSha256, sha256Hex(raw));
    assert.equal(revision.provenance.sourceKind, 'caller-supplied-text');
    assert.ok(revision.text.includes('\u{10437}'), 'supplementary code point must survive verbatim');
    const chunk = mod.getRecord(reader, { kind: 'chunk', id: chunkRow.chunk_id, maxChars: 32768 });
    assert.equal(Object.isFrozen(chunk), true);
    assert.deepEqual(
      [chunk.text, chunk.totalChars, chunk.truncated, chunk.startOffset, chunk.endOffset, chunk.offsetUnit],
      [chunkRow.text, chunkRow.text.length, false, chunkRow.start_offset, chunkRow.end_offset, 'utf16-code-unit'],
    );
    const capture = mod.getRecord(reader, { kind: 'capture', id: 'c_rec', maxChars: 32768 });
    assert.equal(Object.isFrozen(capture), true);
    assert.deepEqual([capture.captureId, capture.sourceUrl], ['c_rec', `${ORIGIN}/rec`]);
    assert.equal('text' in capture, false, 'capture records carry metadata only');
    assert.equal(JSON.stringify(capture).includes('Second block'), false);
  } finally {
    f.cleanup();
  }
});

test('status reports a durably revoked grant without creating a reader', async () => {
  const f = fixture();
  try {
    const store = open(f);
    const bound = store.bind('g1');
    const canary = 'CANARY-7f3a-duong';
    ingest(bound, { captureId: 'c_canary', text: `${canary} noi dung\n` });
    revokeGrant(store, 'g1', { now: NOW + 1000 });
    assert.throws(() => bound.reader(), (error) => error.code === 'E_GRANT_REVOKED');
    assert.equal(store.bind('g1').status().state, 'revoked');
    const mod = await loadSearch();
    const status = mod.status(bound);
    assert.equal(Object.isFrozen(status), true);
    assert.equal(status.state, 'revoked');
    assert.equal(status.active, false);
    assert.deepEqual([status.counts.captures, status.counts.revisions, status.counts.chunks], [0, 0, 0]);
    assert.equal(typeof status.schemaVersion, 'number');
    assert.equal(status.indexVersion, 'wm06-chunk-v1');
    assert.equal(status.tokenizerVersion, 'wm07-nfd-strip-v1');
    assert.equal(Object.isFrozen(status.capabilities), true);
    assert.deepEqual(
      [status.capabilities.search, status.capabilities.get, status.capabilities.rebuild],
      [true, true, true],
    );
    assert.ok(Array.isArray(status.warnings));
    assert.ok(status.warnings.includes('E_GRANT_REVOKED'));
    const serialized = JSON.stringify(status);
    assert.equal(serialized.includes(canary), false, 'status must not disclose stored text');
    assert.equal(serialized.includes('noi dung'), false);
  } finally {
    f.cleanup();
  }
});

test('getRecord maxChars bounds the full serialized record, not just text', async () => {
  const f = fixture();
  try {
    const store = open(f);
    const bound = store.bind('g1');
    const raw = `Zephyr \u{10437} ${'abcdefghij'.repeat(200)}\n`;
    const ingested = ingest(bound, { captureId: 'c_budget', sourceUrl: `${ORIGIN}/budget`, text: raw });
    indexRevision(bound.internal(), ingested.revisionId, { now: NOW });
    const reader = bound.reader();
    const mod = await loadSearch();

    const first = mod.getRecord(reader, { kind: 'revision', id: ingested.revisionId, maxChars: 1024 });
    assert.ok(JSON.stringify(first).length <= 1024, `record serialized to ${JSON.stringify(first).length} chars`);
    assert.ok(first.text.length < raw.length, 'a 1024-char budget cannot fit this text plus metadata');
    assert.equal(first.truncated, true);
    assert.equal(typeof first.nextOffset, 'number');

    let joined = first.text;
    let cursor = first.nextOffset;
    let pages = 1;
    while (cursor !== null) {
      const page = mod.getRecord(reader, { kind: 'revision', id: ingested.revisionId, offset: cursor, maxChars: 1024 });
      assert.ok(JSON.stringify(page).length <= 1024);
      assert.ok(page.text.length > 0, 'pagination must always make progress');
      assert.ok(page.text.isWellFormed());
      joined += page.text;
      cursor = page.nextOffset;
      pages += 1;
      assert.ok(pages < 40, 'pagination must terminate');
    }
    assert.equal(joined, raw, 'all pages must reconstruct the record exactly');
    assert.equal(mod.getRecord(reader, { kind: 'revision', id: ingested.revisionId, maxChars: 32768 }).truncated, false);
  } finally {
    f.cleanup();
  }
});

test('getRecord fails E_OUTPUT_TOO_SMALL when metadata plus one code point cannot fit', async () => {
  const f = fixture();
  try {
    const store = open(f);
    const bound = store.bind('g1');
    const longUrl = `${ORIGIN}/${'segment-'.repeat(60)}`;
    const ingested = ingest(bound, { captureId: 'c_wide', sourceUrl: longUrl, text: 'Zephyr body text\n' });
    const reader = bound.reader();
    const mod = await loadSearch();
    const tooSmall = (error) => error.code === 'E_OUTPUT_TOO_SMALL';
    assert.throws(() => mod.getRecord(reader, { kind: 'revision', id: ingested.revisionId, maxChars: 256 }), tooSmall);
    assert.throws(() => mod.getRecord(reader, { kind: 'capture', id: 'c_wide', maxChars: 256 }), tooSmall);    assert.ok(mod.getRecord(reader, { kind: 'capture', id: 'c_wide', maxChars: 32768 }).sourceUrl === longUrl);
  } finally {
    f.cleanup();
  }
});

test('getRecord snaps the page start when offset points inside a surrogate pair', async () => {
  const f = fixture();
  try {
    const store = open(f);
    const bound = store.bind('g1');
    const raw = `\u{10437}${'abcdefghij'.repeat(200)}\n`;
    const ingested = ingest(bound, { captureId: 'c_surrogate', sourceUrl: `${ORIGIN}/surrogate`, text: raw });
    const reader = bound.reader();
    const mod = await loadSearch();
    const page = mod.getRecord(reader, { kind: 'revision', id: ingested.revisionId, offset: 1, maxChars: 1024 });
    assert.ok(page.text.isWellFormed(), 'page text must not start with a lone low surrogate');
    assert.notEqual(page.text.charCodeAt(0), raw.charCodeAt(1));
    assert.equal(page.text.charCodeAt(0), raw.charCodeAt(2));
  } finally {
    f.cleanup();
  }
});

test('getRecord fits escaped text by serialized size and paginates exactly', async () => {
  const f = fixture();
  try {
    const store = open(f);
    const bound = store.bind('g1');
    const samples = ['\n', '\\', '"', '\t'];
    for (let index = 0; index < samples.length; index += 1) {
      const raw = samples[index].repeat(500);
      const ingested = ingest(bound, { captureId: `c_escaped_${index}`, sourceUrl: `${ORIGIN}/escaped/${index}`, text: raw });
      const reader = bound.reader();
      const mod = await loadSearch();
      const first = mod.getRecord(reader, { kind: 'revision', id: ingested.revisionId, maxChars: 1024 });
      assert.ok(JSON.stringify(first).length <= 1024, `escaped ${JSON.stringify(samples[index])} exceeded budget`);
      assert.equal(first.truncated, true);
      assert.ok(first.text.length > 0);
      assert.ok(first.text.isWellFormed());
      let joined = first.text;
      let cursor = first.nextOffset;
      let pages = 1;
      while (cursor !== null) {
        const page = mod.getRecord(reader, { kind: 'revision', id: ingested.revisionId, offset: cursor, maxChars: 1024 });
        assert.ok(JSON.stringify(page).length <= 1024);
        assert.ok(page.text.isWellFormed());
        assert.ok(page.text.length > 0, 'pagination must make progress');
        joined += page.text;
        cursor = page.nextOffset;
        pages += 1;
        assert.ok(pages < 200, 'pagination must terminate');
      }
      assert.equal(joined, raw, `escaped ${JSON.stringify(samples[index])} must reconstruct exactly`);
    }
    const tiny = ingest(bound, { captureId: 'c_tiny', sourceUrl: `${ORIGIN}/tiny`, text: '\n'.repeat(500) });
    const tinyReader = bound.reader();
    const mod = await loadSearch();
    assert.throws(
      () => mod.getRecord(tinyReader, { kind: 'revision', id: tiny.revisionId, maxChars: 256 }),
      (error) => error.code === 'E_OUTPUT_TOO_SMALL',
    );
  } finally {
    f.cleanup();
  }
});

test('getRecord returns an empty complete page at the terminal offset', async () => {
  const f = fixture();
  try {
    const store = open(f);
    const bound = store.bind('g1');
    const raw = 'Zephyr terminal text\n';
    const ingested = ingest(bound, { captureId: 'c_terminal', sourceUrl: `${ORIGIN}/terminal`, text: raw });
    const reader = bound.reader();
    const mod = await loadSearch();
    const page = mod.getRecord(reader, { kind: 'revision', id: ingested.revisionId, offset: raw.length, maxChars: 32768 });
    assert.equal(page.text, '');
    assert.equal(page.totalChars, raw.length);
    assert.equal(page.truncated, false);
    assert.equal(page.nextOffset, null);
    assert.throws(
      () => mod.getRecord(reader, { kind: 'revision', id: ingested.revisionId, offset: raw.length, maxChars: 256 }),
      (error) => error.code === 'E_OUTPUT_TOO_SMALL',
    );
  } finally {
    f.cleanup();
  }
});

test('search budget equals the serialized response length and never exceeds maxChars', async () => {
  const f = fixture();
  try {
    const store = open(f);
    const bound = store.bind('g1');
    const internal = bound.internal();
    for (let i = 0; i < 40; i += 1) {
      const rev = ingest(bound, {
        captureId: `c_alpha_${i}`,
        sourceUrl: `${ORIGIN}/alpha/${i}`,
        text: `Alpha document ${i} body line\n\nsecond block ${i}\n`,
      });
      indexRevision(internal, rev.revisionId, { now: NOW });
    }
    const reader = bound.reader();
    const mod = await loadSearch();
    const response = mod.search(reader, { query: 'alpha', limit: 50, maxChars: 4096 });
    const serialized = JSON.stringify(response);
    assert.ok(serialized.length <= 4096, `response is ${serialized.length} chars`);
    assert.equal(response.budget.usedChars, serialized.length, 'usedChars must equal the actual serialized length');
    assert.equal(response.budget.maxChars, 4096);
    assert.ok(response.returned > 0, 'a first result must fit inside 4096 chars');
    assert.equal(response.returned, response.results.length);
    const next = mod.search(reader, { query: 'alpha', limit: 50, maxChars: 4096, offset: response.nextOffset });
    assert.ok(next.results.length > 0);
    assert.ok(JSON.stringify(next).length <= 4096);
    assert.equal(next.budget.usedChars, JSON.stringify(next).length);
  } finally {
    f.cleanup();
  }
});

test('freshness marks hits older than 24h stale, keeps the exact boundary unknown', async () => {
  const f = fixture();
  try {
    const store = open(f);
    const bound = store.bind('g1');
    const internal = bound.internal();
    const day = 86400000;
    const boundary = ingest(bound, { captureId: 'c_edge', text: 'Needle boundary\n', observedAt: NOW - day });
    const old = ingest(bound, { captureId: 'c_old', text: 'Needle old\n', observedAt: NOW - day - 1 });
    const fresh = ingest(bound, { captureId: 'c_new', text: 'Needle new\n', observedAt: NOW - 1000 });
    for (const rev of [boundary, old, fresh]) indexRevision(internal, rev.revisionId, { now: NOW });
    const reader = bound.reader();
    const mod = await loadSearch();
    const hits = mod.search(reader, { query: 'needle', limit: 10, maxChars: 32768 }).results;
    const byRevision = new Map(hits.map((hit) => [hit.revisionId, hit]));
    assert.equal(byRevision.get(boundary.revisionId).freshness.stale, false);
    assert.equal(byRevision.get(boundary.revisionId).freshness.status, 'unknown');
    assert.equal(byRevision.get(old.revisionId).freshness.stale, true);
    assert.equal(byRevision.get(old.revisionId).freshness.status, 'stale');
    assert.equal(byRevision.get(fresh.revisionId).freshness.stale, false);
    assert.equal(byRevision.get(fresh.revisionId).freshness.status, 'unknown');
    for (const hit of hits) assert.equal(hit.freshness.stale, hit.freshness.status === 'stale');
  } finally {
    f.cleanup();
  }
});

test('search reports each stored chunker version instead of a constant', async () => {
  const f = fixture();
  try {
    const store = open(f);
    const bound = store.bind('g1');
    const ingested = ingest(bound, { captureId: 'c_ver', text: 'Placeholder body\n' });
    const internal = bound.internal();
    indexRevision(internal, ingested.revisionId, { now: NOW });
    internal.db.prepare(`INSERT INTO chunks (grant_id, revision_id, capture_id, chunk_id, ordinal, start_offset, end_offset, offset_unit, chunker_version, text, text_sha256, search_text, heading_path, block_kind)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      'g1', ingested.revisionId, 'c_ver', 'k_legacy', 99, 0, 16, 'utf16-code-unit',
      'wm06-chunk-v0', 'legacy chunker', sha256Hex('legacy chunker'), 'zephyr legacy', '[]', 'paragraph',
    );
    internal.db.prepare(`INSERT INTO "${internal.ftsTable}" (search_text, chunk_id, revision_id, capture_id) VALUES (?, ?, ?, ?)`)
      .run('zephyr legacy', 'k_legacy', ingested.revisionId, 'c_ver');
    const reader = bound.reader();
    const mod = await loadSearch();
    const hit = mod.search(reader, { query: 'zephyr', maxChars: 32768 }).results[0];
    assert.equal(hit.chunkerVersion, 'wm06-chunk-v0');
  } finally {
    f.cleanup();
  }
});

test('hidden and tombstoned matches are removed before offset and pagination', async () => {
  const f = fixture();
  try {
    const store = open(f);
    const bound = store.bind('g1');
    const internal = bound.internal();
    const revisions = [];
    for (let i = 0; i < 4; i += 1) {
      const rev = ingest(bound, { captureId: `c_page_${i}`, text: `Targetword page ${i}\n`, observedAt: NOW - i });
      indexRevision(internal, rev.revisionId, { now: NOW });
      revisions.push(rev);
    }
    internal.db.prepare(`INSERT INTO tombstones (tombstone_id, grant_id, kind, target_hash, reason_code, reason_text, created_at, prior_counts_json, schema_version, prev_hash, chain_hash, ledger_seq)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      't-hide-0', 'g1', 'capture', sha256Hex('c_page_0'), 'forget', 'forgotten', NOW, '{}', 1, '', 'h1', 1,
    );
    internal.db.prepare(`INSERT INTO tombstones (tombstone_id, grant_id, kind, target_hash, reason_code, reason_text, created_at, prior_counts_json, schema_version, prev_hash, chain_hash, ledger_seq)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      't-hide-1', 'g1', 'expiry', sha256Hex(revisions[1].revisionId), 'expiry', 'expired', NOW, '{}', 1, 'h1', 'h2', 2,
    );
    const reader = bound.reader();
    const mod = await loadSearch();
    const seen = [];
    let offset = 0;
    for (let guard = 0; guard < 6; guard += 1) {
      const page = mod.search(reader, { query: 'targetword', limit: 1, offset, maxChars: 32768 });
      for (const hit of page.results) seen.push(hit.revisionId);
      if (!page.hasMore) break;
      offset = page.nextOffset;
    }
    assert.equal(seen.includes(revisions[0].revisionId), false, 'tombstoned capture must never be returned');
    assert.equal(new Set(seen).size, seen.length, 'paging must not duplicate visible hits');
    assert.ok(seen.length >= 2, 'visible hits must still be paginatable after hidden rows');
    const direct = mod.search(reader, { query: 'targetword', limit: 50, maxChars: 32768 });
    assert.equal(direct.hasMore, false);
    assert.deepEqual(direct.results.map((hit) => hit.revisionId).sort(), [...new Set(seen)].sort());
  } finally {
    f.cleanup();
  }
});

test('another grant cannot change scoped results or scores', async () => {
  const f = fixture();
  try {
    const store = open(f);
    const one = store.bind('g1');
    const rev = ingest(one, { captureId: 'c_scope', text: 'Scope term body\n' });
    indexRevision(one.internal(), rev.revisionId, { now: NOW });
    const reader = one.reader();
    const mod = await loadSearch();
    const before = mod.search(reader, { query: 'scope', maxChars: 32768 });
    const other = store.bind('g2');
    for (let i = 0; i < 20; i += 1) {
      const foreign = ingest(other, { captureId: `c_foreign_${i}`, sourceUrl: `${ORIGIN}/foreign/${i}`, text: `Scope term body ${i}\n` });
      indexRevision(other.internal(), foreign.revisionId, { now: NOW });
    }
    const after = mod.search(reader, { query: 'scope', maxChars: 32768 });
    assert.deepEqual(after.results.map((hit) => [hit.chunkId, hit.score]), before.results.map((hit) => [hit.chunkId, hit.score]));
    assert.equal(after.results.every((hit) => hit.grantId === undefined || hit.grantId === 'g1'), true);
  } finally {
    f.cleanup();
  }
});

test('quoted OR query cannot inject FTS syntax and rejects unknown arguments', async () => {
  const f = fixture();
  try {
    const { bound } = seed(f);
    const reader = bound.reader();
    const mod = await loadSearch();
    for (const query of ['duong" OR "x', 'NEAR(duong, harbour)', 'duong*', 'duong OR harbour']) {
      const out = mod.search(reader, { query, maxChars: 32768 });
      assert.equal(Array.isArray(out.results), true);
      for (const hit of out.results) assert.equal(hit.revisionId === undefined, false);
    }
    assert.throws(() => mod.search(reader, { query: '"' }), (error) => error.code === 'E_BAD_ARGS');
    assert.throws(() => mod.search(reader, { query: 'duong', sql: 'DROP TABLE chunks' }), (error) => error.code === 'E_BAD_ARGS');
    assert.throws(() => mod.search(reader, { query: 'duong', limit: 0 }), (error) => error.code === 'E_BAD_ARGS');
    assert.throws(() => mod.search(reader, { query: '' }), (error) => error.code === 'E_BAD_ARGS');
    assert.throws(() => mod.getRecord(reader, { kind: 'table', id: 'chunks' }), (error) => error.code === 'E_BAD_ARGS');
  } finally {
    f.cleanup();
  }
});
