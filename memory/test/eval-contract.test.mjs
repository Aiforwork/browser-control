import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const EVAL_MODULE = '../../bench/web-memory-eval.mjs';
const CORPUS_PATH = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'bench', 'web-memory-corpus.jsonl');
const PREFIX = 'wm10-eval-';
const REQUIRED_EXPORTS = [
  'METRIC_VERSION', 'CORPUS_SHA256', 'ndcgAtK', 'recallAtK', 'mrr',
  'pairedBootstrapCI', 'familyBootstrapCI', 'loadCorpus', 'loadQueries',
  'buildManifest', 'verifyManifest', 'runReport', 'main',
  'THRESHOLD_KEYS', 'validateThresholds', 'evaluateThresholds',
  'readBoundedJsonFile', 'assertOwnedChild',
];

async function loadEval() {
  let mod;
  try {
    mod = await import(EVAL_MODULE);
  } catch (error) {
    throw new Error(
      'bench/web-memory-eval.mjs is not implemented: expected exports '
      + `${REQUIRED_EXPORTS.join(', ')} (${error.code ?? error.message}).`,
    );
  }
  for (const name of REQUIRED_EXPORTS) {
    assert.ok(name in mod, `bench/web-memory-eval.mjs is missing the ${name} export`);
  }
  return mod;
}

function tempWorkspace() {
  const dir = mkdtempSync(join(tmpdir(), PREFIX));
  return {
    dir,
    write(name, text) {
      const target = join(dir, name);
      writeFileSync(target, text, 'utf8');
      return target;
    },
    cleanup() {
      const target = resolve(dir);
      assert.equal(target.startsWith(resolve(tmpdir()) + sep), true, `temp path escaped the temp root: ${target}`);
      assert.equal(basename(target).startsWith(PREFIX), true, `unexpected temp dir name: ${target}`);
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
    },
  };
}

const DOC = (over) => JSON.stringify({
  type: 'document',
  docId: 'doc-1',
  family: 'family-1',
  lang: 'en',
  title: 'Fixture',
  text: 'Placeholder fixture text.',
  sourceUrl: 'https://memory-eval.invalid/fixture/doc-1',
  observedAt: 1700000000000,
  coverage: 'completeWithinScope',
  extractionScope: 'main-frame-loaded-text',
  provenance: { sourceKind: 'capture-fixture', note: 'synthetic' },
  links: [],
  ...over,
});

const QUERY = (over) => JSON.stringify({
  type: 'query',
  queryId: 'q-1',
  query: 'fixture',
  lang: 'en',
  family: 'family-1',
  split: 'pilot',
  qrels: { 'doc-1': 2 },
  ...over,
});

function readCorpusLines() {
  return readFileSync(CORPUS_PATH, 'utf8').split('\n').filter((line) => line.length > 0);
}

test('shipped corpus is documents only, 24+ families, VN and EN, provenance and links', () => {
  const lines = readCorpusLines();
  assert.ok(lines.length >= 24, `corpus needs at least 24 document families, found ${lines.length} lines`);
  const families = new Map();
  const langs = new Set();
  for (const raw of lines) {
    const record = JSON.parse(raw);
    assert.equal(record.type, 'document', 'corpus lines must be document records only');
    for (const forbidden of ['qrels', 'answer', 'answerText', 'queries', 'heldout', 'split', 'judgement']) {
      assert.equal(Object.hasOwn(record, forbidden), false, `corpus must not carry ${forbidden}`);
    }
    assert.equal(typeof record.docId, 'string');
    assert.equal(typeof record.family, 'string');
    assert.ok(['vi', 'en'].includes(record.lang), `unexpected language ${record.lang}`);
    assert.equal(typeof record.title, 'string');
    assert.ok(record.text.length > 80, 'documents must carry indexable body text');
    assert.match(record.sourceUrl, /^https:\/\/memory-eval\.invalid\//);
    assert.equal(record.provenance.sourceKind, 'capture-fixture');
    assert.equal(typeof record.provenance.note, 'string');
    assert.ok(Array.isArray(record.links));
    for (const link of record.links) assert.match(link, /^https:\/\/memory-eval\.invalid\//);
    langs.add(record.lang);
    if (!families.has(record.family)) families.set(record.family, new Set());
    families.get(record.family).add(record.lang);
  }
  assert.ok(families.size >= 24, `expected at least 24 families, found ${families.size}`);
  assert.deepEqual([...langs].sort(), ['en', 'vi']);
  const translated = [...families.values()].filter((set) => set.size === 2).length;
  assert.ok(translated >= 8, `expected at least 8 VN/EN translated family pairs, found ${translated}`);
});

test('nDCG@k, Recall@k and MRR match hand-computed graded values', async () => {
  const { ndcgAtK, recallAtK, mrr } = await loadEval();
  const qrels = { d1: 2, d2: 1 };
  assert.equal(ndcgAtK(['d2', 'd1'], qrels, 2).toFixed(3), '0.797');
  assert.equal(ndcgAtK(['d2', 'd1'], qrels, 1).toFixed(3), '0.333');
  assert.equal(ndcgAtK(['d1'], qrels, 3).toFixed(3), '0.826', 'the ideal ranking includes the unretrieved graded document');
  assert.equal(recallAtK(['d2', 'd1'], qrels, 2), 1);
  assert.equal(recallAtK(['d2'], qrels, 1), 0.5);
  assert.equal(mrr(['x', 'd1'], qrels), 0.5);
  assert.equal(mrr(['x', 'y'], qrels), 0);

  const graded = { d1: 3, d2: 2, d3: 1 };
  assert.equal(ndcgAtK(['d3', 'd1', 'd2'], graded, 3).toFixed(3), '0.736');
  assert.equal(ndcgAtK(['d3', 'd1', 'd2'], graded, 2).toFixed(3), '0.609');
  assert.equal(recallAtK(['d3', 'd1', 'd2'], graded, 2).toFixed(3), '0.667');
});

test('metrics handle duplicates, unknown ids, absent and zero-grade labels', async () => {
  const { ndcgAtK, recallAtK, mrr } = await loadEval();
  const qrels = { d1: 2, d2: 0 };
  assert.equal(ndcgAtK(['d1', 'd1', 'ghost'], qrels, 2), 1);
  assert.equal(recallAtK(['d1', 'd1', 'ghost'], qrels, 2), 1);
  assert.equal(mrr(['ghost', 'd1'], qrels), 0.5);
  assert.equal(ndcgAtK(['d2'], { d2: 0 }, 10), null, 'a query with no positive label is not scoreable');
  assert.equal(recallAtK([], {}, 10), null);
  assert.equal(mrr([], {}), null);
  assert.ok(Number.isNaN(Number.NaN) === true);
  assert.throws(() => ndcgAtK(['d1'], qrels, 0), /k/, 'k must be a positive integer');
});

test('family-paired bootstrap is seeded, deterministic and states its conclusion', async () => {
  const { pairedBootstrapCI, familyBootstrapCI } = await loadEval();
  const rows = [];
  for (let i = 0; i < 12; i += 1) rows.push({ family: `f-${i % 4}`, delta: 0.25 });
  for (let i = 0; i < 4; i += 1) rows.push({ family: `f-${i}`, delta: 0.05 });
  const a = familyBootstrapCI(rows, { seed: 7, iterations: 400 });
  const b = familyBootstrapCI(rows, { seed: 7, iterations: 400 });
  const c = familyBootstrapCI(rows, { seed: 9, iterations: 400 });
  assert.deepEqual(a, b, 'same seed must reproduce the same interval');
  assert.equal(a.n, 4, 'n counts families, not repeated runs');
  assert.equal(a.conclusion, 'improved');
  assert.ok(a.low > 0 && a.high >= a.low);
  assert.notDeepEqual(a, c);

  const noisy = [{ family: 'f-1', delta: 0.4 }, { family: 'f-2', delta: -0.4 }];
  assert.equal(familyBootstrapCI(noisy, { seed: 3, iterations: 400 }).conclusion, 'inconclusive');
  assert.equal(familyBootstrapCI([], { seed: 3, iterations: 400 }).conclusion, 'inconclusive');
  const negative = [{ family: 'f-1', delta: -0.3 }, { family: 'f-2', delta: -0.2 }];
  assert.equal(familyBootstrapCI(negative, { seed: 3 }).conclusion, 'regressed');
  assert.equal(pairedBootstrapCI([0.2, 0.2, 0.2], { seed: 1 }).conclusion, 'improved');
  assert.equal(pairedBootstrapCI([0.2, -0.2], { seed: 1 }).conclusion, 'inconclusive');
});

test('manifest recomputes corpus/query hashes and rejects split leakage', async () => {
  const { buildManifest, verifyManifest, loadCorpus, loadQueries } = await loadEval();
  const ws = tempWorkspace();
  try {
    const corpusPath = ws.write('corpus.jsonl', `${DOC({})}\n${DOC({ docId: 'doc-2', family: 'family-2' })}\n`);
    const queriesPath = ws.write('queries.jsonl', `${QUERY({})}\n${QUERY({
      queryId: 'q-2', family: 'family-2', query: 'second', qrels: { 'doc-2': 1 },
    })}\n`);
    const corpus = loadCorpus(corpusPath);
    const queries = loadQueries(queriesPath);
    const manifest = buildManifest({ corpus, queries, options: { seed: 11, iterations: 200 } });
    assert.equal(manifest.corpusSha256, corpus.sha256);
    assert.equal(manifest.queriesSha256, queries.sha256);
    assert.equal(verifyManifest(manifest, { corpus, queries }).ok, true);
    assert.equal(manifest.counts.documents, 2);
    assert.equal(manifest.counts.queries, 2);
    assert.equal(manifest.tokenizerVersion, 'wm07-nfd-strip-v1');
    assert.equal(manifest.chunkerVersion, 'wm06-chunk-v1');
    assert.equal(manifest.seed, 11);
    assert.equal(manifest.thresholds, null, 'thresholds stay unfrozen until the pilot is complete');
    assert.equal(typeof manifest.manifestSha256, 'string');

    const tampered = ws.write('corpus.jsonl', `${DOC({ text: 'Tampered body text that no longer matches.' })}\n${DOC({ docId: 'doc-2', family: 'family-2' })}\n`);
    const tamperedCorpus = loadCorpus(tampered);
    const tamperedCheck = verifyManifest(manifest, { corpus: tamperedCorpus, queries });
    assert.equal(tamperedCheck.ok, false);
    assert.ok(tamperedCheck.problems.includes('corpus-sha-mismatch'));

    const leakedPath = ws.write('queries.jsonl', `${QUERY({})}\n${QUERY({
      queryId: 'q-2', family: 'family-1', query: 'sibling', split: 'heldout', qrels: { 'doc-1': 1 },
    })}\n`);
    const leaked = verifyManifest(manifest, { corpus, queries: loadQueries(leakedPath) });
    assert.equal(leaked.ok, false);
    assert.ok(leaked.problems.includes('family-split-mismatch'), 'translations of one family must share a split');
  } finally {
    ws.cleanup();
  }
});

test('sparse retrieval really indexes and ranks VN and EN documents', async () => {
  const { runReport } = await loadEval();
  const ws = tempWorkspace();
  try {
    const corpusPath = ws.write('corpus.jsonl', [
      DOC({
        docId: 'vi-ferry',
        family: 'harbour',
        lang: 'vi',
        title: 'Bến cảng buổi sớm',
        text: 'Bến cảng buổi sớm yên tĩnh, thuyền đánh cá chờ nước lớn. Ngư dân kiểm tra lưới trước khi ra khơi.',
        sourceUrl: 'https://memory-eval.invalid/vi/ferry',
      }),
      DOC({
        docId: 'en-ferry',
        family: 'harbour',
        lang: 'en',
        title: 'Harbour at dawn',
        text: 'The harbour at dawn is quiet; fishing boats wait for high water while crews check their nets.',
        sourceUrl: 'https://memory-eval.invalid/en/ferry',
      }),
      DOC({
        docId: 'vi-market',
        family: 'market',
        lang: 'vi',
        title: 'Chợ rau',
        text: 'Chợ rau mở cửa lúc năm giờ sáng, người bán xếp cải bắp và cà chua thành từng đống.',
        sourceUrl: 'https://memory-eval.invalid/vi/market',
      }),
      DOC({
        docId: 'en-market',
        family: 'market',
        lang: 'en',
        title: 'Vegetable market',
        text: 'The vegetable market opens at five in the morning and vendors stack cabbage and tomatoes.',
        sourceUrl: 'https://memory-eval.invalid/en/market',
      }),
    ].join('\n').concat('\n'));
    const queriesPath = ws.write('queries.jsonl', [
      QUERY({ queryId: 'q-vi', query: 'thuyền đánh cá lưới', family: 'harbour', lang: 'vi', qrels: { 'vi-ferry': 2 } }),
      QUERY({ queryId: 'q-en', query: 'fishing boats nets', family: 'harbour', lang: 'en', qrels: { 'en-ferry': 2 } }),
      QUERY({ queryId: 'q-missing', query: 'glacier telescope', family: 'market', lang: 'en', qrels: {} }),
    ].join('\n').concat('\n'));
    const report = runReport({
      corpusPath,
      queriesPath,
      seed: 5,
      iterations: 200,
      store: { mode: 'temp', root: ws.dir, consent: true },
      limits: { maxDocuments: 10, maxQueries: 10 },
    });
    const sparse = report.conditions.find((entry) => entry.id === 'sparse');
    assert.equal(sparse.status, 'measured');
    assert.equal(sparse.metrics.ndcgAt10, 1);
    assert.equal(sparse.metrics.recallAt10, 1);
    assert.equal(sparse.metrics.mrr, 1);
    assert.equal(sparse.metrics.scored, 2, 'the unanswerable query must not be scored');
    assert.equal(sparse.metrics.noRelevant, 1);
    assert.ok(sparse.latency.coldMs >= 0);
    assert.ok(sparse.latency.warm.p50Ms !== null);
    assert.equal(sparse.failures.length, 0);
    assert.equal(sparse.smoke.status, 'pass');
    assert.equal(sparse.smoke.documents, 4);
    assert.equal(sparse.smoke.top1Hits, 4);
  } finally {
    ws.cleanup();
  }
});

test('report separates cold ingest from warm latency, and marks unknown or unsupported work', async () => {
  const { runReport } = await loadEval();
  const ws = tempWorkspace();
  try {
    const corpusPath = ws.write('corpus.jsonl', `${DOC({})}\n`);
    const queriesPath = ws.write('queries.jsonl', `${QUERY({})}\n`);
    const report = runReport({
      corpusPath,
      queriesPath,
      seed: 2,
      store: { mode: 'temp', root: ws.dir, consent: true },
      conditions: ['sparse', 'fulltext', 'cache', 'graph'],
    });
    assert.equal(report.conditions.find((c) => c.id === 'fulltext').metrics, null);
    assert.equal(report.conditions.find((c) => c.id === 'fulltext').status, 'unranked');
    assert.equal(report.conditions.find((c) => c.id === 'cache').status, 'unranked');
    assert.equal(report.conditions.find((c) => c.id === 'graph').status, 'unsupported');
    assert.deepEqual(report.comparisons, [], 'an unsupported graph condition is never compared');
    assert.equal(report.usage.status, 'unknown');
    assert.equal(report.answerQuality.status, 'unknown');
    assert.equal(report.citation.status, 'unknown');
    assert.equal(report.unknowns.includes('token-usage'), true);
    assert.equal(report.benchmarkClaim.official, false);
    assert.equal(report.hasHeldout, false);
    assert.equal(report.split, 'pilot');

    const noConsent = runReport({ corpusPath, queriesPath, seed: 2, conditions: ['sparse'] });
    const blocked = noConsent.conditions.find((c) => c.id === 'sparse');
    assert.equal(blocked.status, 'skipped');
    assert.equal(blocked.reason, 'temp-store-consent-missing');
  } finally {
    ws.cleanup();
  }
});

test('--report prints bounded JSON with raw n, failures and a nonzero exit on failure', async () => {
  const { main } = await loadEval();
  const ws = tempWorkspace();
  try {
    const corpusPath = ws.write('corpus.jsonl', `${DOC({})}\n`);
    const queriesPath = ws.write('queries.jsonl', `${QUERY({})}\n`);
    const out = [];
    const code = main(['--report', '--corpus', corpusPath, '--queries', queriesPath, '--store-root', ws.dir], {
      stdout: (line) => out.push(line), stderr: () => {}, cwd: ws.dir,
    });
    assert.equal(code, 0);
    const parsed = JSON.parse(out.join('\n'));
    assert.equal(parsed.schema, 'web-memory-eval-report-v1');
    assert.equal(parsed.hasHeldout, false);
    assert.ok(parsed.totals.queries >= 1);
    assert.ok(Array.isArray(parsed.conditions[0].failures));
    assert.ok(out.join('\n').length < 65536, 'report output must stay bounded');

    const missing = main(['--report', '--corpus', join(ws.dir, 'nope.jsonl'), '--queries', queriesPath], {
      stdout: () => {}, stderr: () => {}, cwd: ws.dir,
    });
    assert.notEqual(missing, 0);
  } finally {
    ws.cleanup();
  }
});

test('search failures are reported with raw counts and exit nonzero', async () => {
  const { runReport, main } = await loadEval();
  const ws = tempWorkspace();
  try {
    const corpusPath = ws.write('corpus.jsonl', `${DOC({})}\n`);
    const queriesPath = ws.write('queries.jsonl', [
      QUERY({ queryId: 'q-ok', qrels: { 'doc-1': 2 } }),
      QUERY({ queryId: 'q-bad', query: '!!! ???', qrels: { 'doc-1': 1 } }),
    ].join('\n').concat('\n'));
    const report = runReport({
      corpusPath, queriesPath, seed: 1,
      store: { mode: 'temp', root: ws.dir, consent: true },
      conditions: ['sparse'],
    });
    const sparse = report.conditions[0];
    assert.equal(sparse.failureCount, 1);
    assert.equal(sparse.failures[0].queryId, 'q-bad');
    assert.match(sparse.failures[0].code, /^E_/);
    assert.equal(sparse.metrics.scored, 1, 'a failed query is never silently scored');
    assert.equal(report.totals.failed, 1);
    const code = main(['--report', '--corpus', corpusPath, '--queries', queriesPath, '--store-root', ws.dir], {
      stdout: () => {}, stderr: () => {},
    });
    assert.equal(code, 1, 'reported failures must not exit zero');
  } finally {
    ws.cleanup();
  }
});

test('verifyManifest rejects any tampered metadata or unknown key even with the old hash', async () => {
  const { buildManifest, verifyManifest, loadCorpus } = await loadEval();
  const ws = tempWorkspace();
  try {
    const corpusPath = ws.write('corpus.jsonl', `${DOC({})}\n`);
    const corpus = loadCorpus(corpusPath);
    const manifest = buildManifest({ corpus, queries: null, options: { seed: 4, iterations: 100 } });
    assert.equal(verifyManifest(manifest, { corpus }).ok, true);

    const tamper = [
      ['algorithm', 'sparse-fts5-bm25-hybrid'],
      ['tokenizerVersion', 'wm00-other'],
      ['chunkerVersion', 'wm06-other'],
      ['seed', 99],
      ['iterations', 101],
      ['thresholds', { minNdcgAt10: 0.5, minRecallAt10: 0.5, minMrr: 0.5, maxFailures: 0 }],
      ['coldWarm', 'ignored'],
      ['determinism', { metrics: 'nondeterministic', timing: 'nondeterministic' }],
    ];
    for (const [key, value] of tamper) {
      const forged = { ...manifest, [key]: value };
      const check = verifyManifest(forged, { corpus });
      assert.equal(check.ok, false, `tampered ${key} must be rejected`);
      assert.ok(check.problems.includes('manifest-sha-mismatch'), `tampered ${key} must report a hash mismatch`);
    }

    const limits = { ...manifest.limits, topK: 7 };
    assert.equal(verifyManifest({ ...manifest, limits }, { corpus }).ok, false, 'limits tampering must reject');
    const runtime = { ...manifest.runtime, node: '1.0.0' };
    assert.equal(verifyManifest({ ...manifest, runtime }, { corpus }).ok, false, 'runtime tampering must reject');
    const counts = { ...manifest.counts, documents: 99 };
    assert.ok(verifyManifest({ ...manifest, counts }, { corpus }).problems.includes('counts-mismatch'));

    const unknown = { ...manifest, extraField: 1 };
    const unknownCheck = verifyManifest(unknown, { corpus });
    assert.equal(unknownCheck.ok, false, 'unknown manifest keys must be rejected');
    assert.ok(unknownCheck.problems.includes('unknown-key'));

    assert.equal(verifyManifest(null, { corpus }).ok, false);
  } finally {
    ws.cleanup();
  }
});

test('thresholds object is exact, bounded and never defaulted', async () => {
  const { validateThresholds, THRESHOLD_KEYS } = await loadEval();
  assert.deepEqual([...THRESHOLD_KEYS].sort(), ['maxFailures', 'minMrr', 'minNdcgAt10', 'minRecallAt10']);
  const ok = { minNdcgAt10: 0.5, minRecallAt10: 0.25, minMrr: 0, maxFailures: 0 };
  assert.deepEqual(validateThresholds(ok), ok);
  for (const grade of [-0.1, 1.1, Number.NaN, '0.5', null]) {
    assert.throws(() => validateThresholds({ ...ok, minNdcgAt10: grade }), /minNdcgAt10/);
  }
  for (const bad of [-1, 1.5, 2.5, '0', undefined]) {
    assert.throws(() => validateThresholds({ ...ok, maxFailures: bad }), /maxFailures/);
  }
  assert.throws(() => validateThresholds({ ...ok, extra: 1 }), /unknown/);
  assert.throws(() => validateThresholds({ minNdcgAt10: 0.5, minRecallAt10: 0.5, minMrr: 0.5 }), /maxFailures/);
  assert.throws(() => validateThresholds(null), /object/);
});

test('heldout runs require a frozen manifest and thresholds verified before store I/O', async () => {
  const { runReport, buildManifest, loadCorpus, loadQueries } = await loadEval();
  const ws = tempWorkspace();
  const thresholds = { minNdcgAt10: 0.1, minRecallAt10: 0.1, minMrr: 0.1, maxFailures: 0 };
  try {
    const corpusPath = ws.write('corpus.jsonl', `${DOC({})}\n`);
    const queriesPath = ws.write('queries.jsonl', `${QUERY({ split: 'heldout' })}\n`);
    const corpus = loadCorpus(corpusPath);
    const queries = loadQueries(queriesPath);
    const manifest = buildManifest({ corpus, queries, options: { thresholds } });

    const noManifest = runReport({
      corpusPath, queriesPath, thresholds, seed: 3,
      store: { mode: 'temp', root: ws.dir, consent: true },
    });
    assert.equal(noManifest.status, 'refused');
    assert.equal(noManifest.refusal.reason, 'heldout-requires-frozen-manifest');
    assert.equal(noManifest.conditions[0].status, 'skipped');
    assert.equal(noManifest.thresholds.frozen, true);
    assert.equal(noManifest.thresholds.verdict, 'inconclusive');

    const noThresholds = runReport({
      corpusPath, queriesPath, manifest, seed: 3,
      store: { mode: 'temp', root: ws.dir, consent: true },
    });
    assert.equal(noThresholds.status, 'refused');
    assert.equal(noThresholds.refusal.reason, 'heldout-requires-thresholds');

    const stale = { ...manifest, seed: 999 };
    const mismatched = runReport({
      corpusPath, queriesPath, manifest: stale, thresholds, seed: 3,
      store: { mode: 'temp', root: ws.dir, consent: true },
    });
    assert.equal(mismatched.status, 'refused');
    assert.equal(mismatched.refusal.reason, 'manifest-verification-failed');
    assert.ok(mismatched.refusal.problems.includes('manifest-sha-mismatch'));

    assert.deepEqual(
      readFileSync(corpusPath, 'utf8'),
      `${DOC({})}\n`,
      'the corpus must not be rewritten by a refused run',
    );
    assert.equal(
      existsSync(join(ws.dir, 'memory.sqlite3')),
      false,
      'a refused heldout run must not create or index a store',
    );

    const pilot = runReport({
      corpusPath,
      queriesPath: ws.write('pilot.jsonl', `${QUERY({ queryId: 'p1', split: 'pilot' })}\n`),
      seed: 3,
      store: { mode: 'temp', root: ws.dir, consent: true },
    });
    assert.equal(pilot.status, 'exploratory', 'a pilot may run without frozen thresholds');
    assert.equal(pilot.thresholds.frozen, false);
    assert.equal(pilot.thresholds.verdict, 'inconclusive');
    assert.equal(pilot.thresholds.minima, null);
  } finally {
    ws.cleanup();
  }
});

test('supplied manifest must match effective execution options before any store I/O', async () => {
  const { runReport, buildManifest, loadCorpus, loadQueries } = await loadEval();
  const ws = tempWorkspace();
  const thresholds = { minNdcgAt10: 0.1, minRecallAt10: 0.1, minMrr: 0.1, maxFailures: 0 };
  const owned = () => readdirSync(ws.dir).filter((name) => name.startsWith('wm10-sparse-'));
  const store = { mode: 'temp', root: ws.dir, consent: true };
  try {
    const corpusPath = ws.write('corpus.jsonl', `${DOC({})}\n`);
    const heldoutPath = ws.write('heldout.jsonl', `${QUERY({ split: 'heldout' })}\n`);
    const pilotPath = ws.write('pilot.jsonl', `${QUERY({ queryId: 'p1', split: 'pilot' })}\n`);
    const corpus = loadCorpus(corpusPath);
    const manifest = buildManifest({
      corpus,
      queries: loadQueries(heldoutPath),
      options: { seed: 5, iterations: 100, thresholds },
    });
    assert.equal(manifest.limits.topK, 10, 'the frozen fixture manifest must be built for topK 10');

    const mismatchCases = [
      ['topK', { seed: 5, iterations: 100, limits: { topK: 1 } }, 'execution-mismatch:limits.topK'],
      ['maxChars', { seed: 5, iterations: 100, limits: { maxChars: 1024 } }, 'execution-mismatch:limits.maxChars'],
      ['maxDocuments', { seed: 5, iterations: 100, limits: { maxDocuments: 1 } }, 'execution-mismatch:limits.maxDocuments'],
      ['maxQueries', { seed: 5, iterations: 100, limits: { maxQueries: 1 } }, 'execution-mismatch:limits.maxQueries'],
      ['seed', { seed: 6, iterations: 100 }, 'execution-mismatch:seed'],
      ['iterations', { seed: 5, iterations: 99 }, 'execution-mismatch:iterations'],
    ];
    for (const [name, options, problem] of mismatchCases) {
      const refused = runReport({
        corpusPath, queriesPath: heldoutPath, thresholds, manifest, store, ...options,
      });
      assert.equal(refused.status, 'refused', `${name} mismatch must be refused, not silently overridden`);
      assert.equal(refused.refusal.reason, 'manifest-verification-failed');
      assert.ok(
        refused.refusal.problems.includes(problem),
        `${name} refusal must carry the static problem ${problem}, got ${refused.refusal.problems.join(',')}`,
      );
      assert.deepEqual(owned(), [], `${name} mismatch must refuse before any owned store directory exists`);
      assert.equal(existsSync(join(ws.dir, 'memory.sqlite3')), false);
    }

    const notADir = ws.write('not-a-directory.txt', 'store roots must be directories\n');
    const ordering = runReport({
      corpusPath,
      queriesPath: heldoutPath,
      thresholds,
      manifest,
      limits: { topK: 1 },
      store: { mode: 'temp', root: notADir, consent: true },
    });
    assert.equal(
      ordering.status,
      'refused',
      'the refusal must precede store setup: an invalid store root would throw inside runSparse',
    );
    assert.equal(ordering.refusal.reason, 'manifest-verification-failed');
    assert.equal(ordering.notes[0], 'The run was refused before any store was created or indexed.');

    const pilotManifest = buildManifest({
      corpus,
      queries: loadQueries(pilotPath),
      options: { seed: 5, iterations: 100 },
    });
    const pilotSeed = runReport({
      corpusPath, queriesPath: pilotPath, manifest: pilotManifest, seed: 9, iterations: 100, store,
    });
    assert.equal(pilotSeed.status, 'refused', 'a pilot manifest must not be silently ignored');
    assert.ok(pilotSeed.refusal.problems.includes('execution-mismatch:seed'));

    const tamperedPilot = { ...pilotManifest, iterations: 200 };
    const pilotTampered = runReport({
      corpusPath, queriesPath: pilotPath, manifest: tamperedPilot, seed: 5, iterations: 100, store,
    });
    assert.equal(pilotTampered.status, 'refused');
    assert.ok(pilotTampered.refusal.problems.includes('manifest-sha-mismatch'));
    assert.deepEqual(owned(), [], 'a refused pilot manifest must not create a store');
    assert.equal(pilotTampered.thresholds.frozen, false, 'no thresholds were supplied, so none may be claimed frozen');

    const pilotOk = runReport({
      corpusPath, queriesPath: pilotPath, manifest: pilotManifest, seed: 5, iterations: 100, store,
    });
    assert.equal(pilotOk.status, 'exploratory', 'a matching pilot manifest still runs');
    assert.equal(pilotOk.manifest.supplied, true);
    assert.equal(pilotOk.manifest.verified, true);

    const ok = runReport({
      corpusPath, queriesPath: heldoutPath, thresholds, manifest, seed: 5, iterations: 100, store,
    });
    assert.equal(ok.status, 'gated', 'a matching heldout manifest still runs');
    assert.equal(ok.manifest.verified, true);
    assert.equal(ok.manifest.sha256, manifest.manifestSha256);

    const noThresholds = runReport({
      corpusPath, queriesPath: heldoutPath, manifest, seed: 5, iterations: 100, store,
    });
    assert.equal(noThresholds.refusal.reason, 'heldout-requires-thresholds');
    assert.equal(noThresholds.thresholds.frozen, false);
    assert.deepEqual(owned(), []);
  } finally {
    ws.cleanup();
  }
});

test('thresholds gate metric minima and failures, never claiming pass on degraded metrics', async () => {
  const { evaluateThresholds, THRESHOLD_KEYS } = await loadEval();
  assert.ok(Array.isArray(THRESHOLD_KEYS));
  const thresholds = { minNdcgAt10: 0.5, minRecallAt10: 0.5, minMrr: 0.5, maxFailures: 0 };

  const passing = evaluateThresholds({
    thresholds,
    metrics: { ndcgAt10: 0.9, recallAt10: 0.9, mrr: 0.9, scored: 4, noRelevant: 0 },
    failureCount: 0,
    attempted: 4,
    queryCount: 4,
    truncated: false,
  });
  assert.equal(passing.verdict, 'pass');
  assert.equal(passing.checks.every((check) => check.ok === true), true);

  const below = evaluateThresholds({
    thresholds,
    metrics: { ndcgAt10: 0.4, recallAt10: 0.9, mrr: 0.9, scored: 4, noRelevant: 0 },
    failureCount: 0, attempted: 4, queryCount: 4, truncated: false,
  });
  assert.equal(below.verdict, 'fail');
  assert.equal(below.checks.find((check) => check.metric === 'ndcgAt10').ok, false);

  const failures = evaluateThresholds({
    thresholds,
    metrics: { ndcgAt10: 0.9, recallAt10: 0.9, mrr: 0.9, scored: 4, noRelevant: 0 },
    failureCount: 1, attempted: 5, queryCount: 4, truncated: false,
  });
  assert.equal(failures.verdict, 'fail');
  assert.equal(failures.checks.find((check) => check.metric === 'maxFailures').ok, false);

  const withEmptyQrels = evaluateThresholds({
    thresholds,
    metrics: { ndcgAt10: 0.9, recallAt10: 0.9, mrr: 0.9, scored: 2, noRelevant: 2 },
    failureCount: 0, attempted: 4, queryCount: 4, truncated: false,
  });
  assert.equal(
    withEmptyQrels.verdict, 'pass',
    'an empty-qrels row is counted separately and must not make an otherwise scored run inconclusive',
  );
  assert.equal(withEmptyQrels.checks.every((check) => check.ok), true);

  const noScorable = evaluateThresholds({
    thresholds,
    metrics: { ndcgAt10: null, recallAt10: null, mrr: null, scored: 0, noRelevant: 4 },
    failureCount: 0, attempted: 4, queryCount: 4, truncated: false,
  });
  assert.equal(noScorable.verdict, 'inconclusive', 'no scorable ranked query overall is inconclusive');

  const truncatedRun = evaluateThresholds({
    thresholds,
    metrics: { ndcgAt10: 0.9, recallAt10: 0.9, mrr: 0.9, scored: 4, noRelevant: 0 },
    failureCount: 0, attempted: 4, queryCount: 10, truncated: true,
  });
  assert.equal(truncatedRun.verdict, 'inconclusive');

  const unknown = evaluateThresholds({
    thresholds,
    metrics: null,
    failureCount: 0, attempted: 0, queryCount: 0, truncated: false,
  });
  assert.equal(unknown.verdict, 'inconclusive');
});

test('failed queries are reported as survivor-only means with explicit denominators', async () => {
  const { runReport } = await loadEval();
  const ws = tempWorkspace();
  try {
    const corpusPath = ws.write('corpus.jsonl', `${DOC({})}\n`);
    const queriesPath = ws.write('queries.jsonl', [
      QUERY({ queryId: 'q-ok', qrels: { 'doc-1': 2 } }),
      QUERY({ queryId: 'q-bad', query: '!!! ???', qrels: { 'doc-1': 1 } }),
      QUERY({ queryId: 'q-none', query: 'unanswerable', qrels: {} }),
    ].join('\n').concat('\n'));
    const report = runReport({
      corpusPath, queriesPath, seed: 1, conditions: ['sparse'],
      store: { mode: 'temp', root: ws.dir, consent: true },
      thresholds: { minNdcgAt10: 0.1, minRecallAt10: 0.1, minMrr: 0.1, maxFailures: 0 },
    });
    const sparse = report.conditions[0];
    assert.equal(sparse.metrics.attempted, 3);
    assert.equal(sparse.metrics.scored, 1);
    assert.equal(sparse.metrics.failed, 1);
    assert.equal(sparse.metrics.noRelevant, 1);
    assert.equal(sparse.metrics.denominator, 'scored-only');
    assert.equal(sparse.metrics.degraded, true);
    assert.equal(sparse.metrics.means.ndcgAt10, 1);
    assert.equal(report.thresholds.verdict, 'fail', 'failures beyond maxFailures must not pass');
    assert.equal(report.status, 'gated');
    assert.equal(
      report.thresholds.failureGate.noRelevant, 1,
      'the empty-qrels row is reported separately rather than hidden or scored',
    );
  } finally {
    ws.cleanup();
  }
});

test('subset runs expose partial coverage and heldout rejects truncation', async () => {
  const { runReport } = await loadEval();
  const ws = tempWorkspace();
  const thresholds = { minNdcgAt10: 0, minRecallAt10: 0, minMrr: 0, maxFailures: 5 };
  try {
    const corpusPath = ws.write('corpus.jsonl', `${DOC({})}\n${DOC({ docId: 'doc-2', family: 'f2' })}\n`);
    const queriesPath = ws.write('queries.jsonl', [
      QUERY({ queryId: 'p1', split: 'pilot', qrels: { 'doc-1': 1 } }),
      QUERY({ queryId: 'p2', split: 'pilot', qrels: { 'doc-2': 1 } }),
    ].join('\n').concat('\n'));
    const pilot = runReport({
      corpusPath, queriesPath, seed: 1, conditions: ['sparse'],
      store: { mode: 'temp', root: ws.dir, consent: true },
      limits: { maxDocuments: 1, maxQueries: 1 },
    });
    assert.equal(pilot.subset.partial, true);
    assert.equal(pilot.subset.indexedDocuments, 1);
    assert.equal(pilot.subset.corpusDocuments, 2);
    assert.equal(pilot.subset.attemptedQueries, 1);
    assert.equal(pilot.subset.queryCount, 2);
    assert.equal(pilot.manifest.subset.partial, true);

    const heldoutPath = ws.write('heldout.jsonl', `${QUERY({ queryId: 'h1', split: 'heldout' })}\n`);
    const refused = runReport({
      corpusPath, queriesPath: heldoutPath, seed: 1,
      store: { mode: 'temp', root: ws.dir, consent: true },
      limits: { maxDocuments: 1 },
      thresholds,
    });
    assert.equal(refused.status, 'refused');
    assert.equal(refused.refusal.reason, 'heldout-requires-full-corpus');
    assert.equal(existsSync(join(ws.dir, 'memory.sqlite3')), false);
  } finally {
    ws.cleanup();
  }
});

test('bounded readers reject oversize inputs without echoing paths or contents', async () => {
  const { loadCorpus, loadQueries, readBoundedJsonFile } = await loadEval();
  const ws = tempWorkspace();
  try {
    const corpusPath = ws.write('corpus.jsonl', `${DOC({})}\n`);
    assert.equal(loadCorpus(corpusPath).documents.length, 1);

    const bigLine = ws.write('big.jsonl', `${JSON.stringify({ type: 'document', pad: 'x'.repeat(2 * 1024 * 1024) })}\n`);
    assert.throws(() => loadCorpus(bigLine), (error) => !error.message.includes(bigLine) && /line/i.test(error.message));

    const badUtf8 = join(ws.dir, 'bad.jsonl');
    writeFileSync(badUtf8, Buffer.from([0x7b, 0xff, 0xfe, 0x7d, 0x0a]));
    assert.throws(() => loadCorpus(badUtf8), (error) => !error.message.includes(badUtf8));

    const many = ws.write('many.jsonl', `${Array.from({ length: 200001 }, () => '{}').join('\n')}\n`);
    assert.throws(() => loadQueries(many), (error) => /lines/i.test(error.message) && !error.message.includes(many));

    assert.equal(typeof readBoundedJsonFile, 'function');
    const thresholdsPath = ws.write('thresholds.json', JSON.stringify({ minNdcgAt10: 0, minRecallAt10: 0, minMrr: 0, maxFailures: 0 }));
    assert.deepEqual(readBoundedJsonFile(thresholdsPath, 'thresholds'), {
      minNdcgAt10: 0, minRecallAt10: 0, minMrr: 0, maxFailures: 0,
    });
  } finally {
    ws.cleanup();
  }
});

test('cleanup only removes an owned child strictly under the intended parent', async () => {
  const { assertOwnedChild } = await loadEval();
  const ws = tempWorkspace();
  try {
    const parent = ws.dir;
    const owned = join(parent, 'wm10-sparse-abc123');
    assert.equal(assertOwnedChild(parent, owned), resolve(owned));
    assert.throws(() => assertOwnedChild(parent, parent), /owned/i);
    assert.throws(() => assertOwnedChild(parent, dirname(parent)), /owned/i);
    assert.throws(() => assertOwnedChild(parent, join(parent, 'other-dir')), /owned|prefix/i);
    assert.throws(() => assertOwnedChild(parent, `${parent}-sibling/wm10-sparse-x`), /owned/i);
    assert.throws(() => assertOwnedChild(parent, join(parent, 'wm10-sparse-..') + sep + '..'), /owned/i);
  } finally {
    ws.cleanup();
  }
});

test('CLI accepts --thresholds and --manifest files and exits nonzero on failure', async () => {
  const { main, buildManifest, loadCorpus, loadQueries } = await loadEval();
  const ws = tempWorkspace();
  const thresholds = { minNdcgAt10: 0.1, minRecallAt10: 0.1, minMrr: 0.1, maxFailures: 0 };
  try {
    const corpusPath = ws.write('corpus.jsonl', `${DOC({})}\n`);
    const queriesPath = ws.write('queries.jsonl', `${QUERY({ split: 'heldout' })}\n`);
    const thresholdsPath = ws.write('thresholds.json', JSON.stringify(thresholds));
    const manifest = buildManifest({
      corpus: loadCorpus(corpusPath), queries: loadQueries(queriesPath), options: { thresholds, seed: 7 },
    });
    const manifestPath = ws.write('manifest.json', JSON.stringify(manifest));

    const okOut = [];
    const ok = main([
      '--report', '--corpus', corpusPath, '--queries', queriesPath,
      '--thresholds', thresholdsPath, '--manifest', manifestPath, '--store-root', ws.dir,
    ], { stdout: (line) => okOut.push(line), stderr: () => {} });
    assert.equal(ok, 0);
    const parsed = JSON.parse(okOut.join('\n'));
    assert.equal(parsed.thresholds.frozen, true);
    assert.ok(['pass', 'fail', 'inconclusive'].includes(parsed.thresholds.verdict));

    const inconclusive = main([
      '--report', '--corpus', corpusPath, '--queries', queriesPath,
      '--thresholds', thresholdsPath, '--store-root', ws.dir,
    ], { stdout: () => {}, stderr: () => {} });
    assert.notEqual(inconclusive, 0, 'a heldout refusal or inconclusive run must not exit zero');

    const badThresholds = ws.write('bad.json', JSON.stringify({ ...thresholds, minNdcgAt10: 2 }));
    const invalid = main(['--report', '--corpus', corpusPath, '--thresholds', badThresholds], {
      stdout: () => {}, stderr: () => {},
    });
    assert.notEqual(invalid, 0);
  } finally {
    ws.cleanup();
  }
});

test('eval tests resolve the frozen corpus independently of the process cwd', async () => {
  const { loadCorpus, CORPUS_SHA256 } = await loadEval();
  const previous = process.cwd();
  try {
    process.chdir(tmpdir());
    const corpus = loadCorpus(CORPUS_PATH);
    assert.equal(corpus.sha256, CORPUS_SHA256);
    assert.ok(corpus.documents.length >= 24);
  } finally {
    process.chdir(previous);
  }
});

test('--help performs no I/O and the corpus hash is frozen', async () => {
  const { main, CORPUS_SHA256, loadCorpus } = await loadEval();
  let calls = 0;
  const code = main(['--help'], {
    stdout: (line) => { assert.equal(typeof line, 'string'); calls += 1; },
    stderr: () => { calls += 1; },
    cwd: resolve('bench/does-not-exist'),
  });
  assert.equal(code, 0);
  assert.ok(calls > 0);
  assert.equal(loadCorpus(CORPUS_PATH).sha256, CORPUS_SHA256);
  assert.match(CORPUS_SHA256, /^[0-9a-f]{64}$/);
});
