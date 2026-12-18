import { closeSync, fstatSync, openSync, readSync, existsSync, statSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { canonicalJson, sha256Hex } from '../memory/src/text.mjs';
import { openStore } from '../memory/src/store.mjs';
import { CHUNKER_VERSION, indexRevision } from '../memory/src/chunks.mjs';
import { search, TOKENIZER_VERSION } from '../memory/src/search.mjs';

export const METRIC_VERSION = 'wm10-metrics-v1';
export const CORPUS_SHA256 = '341ed247632df0b5ac139f532e8de63b1f4c8c777b486b0b514333bcadf70bda';
export const THRESHOLD_KEYS = Object.freeze(['minNdcgAt10', 'minRecallAt10', 'minMrr', 'maxFailures']);

const MANIFEST_SCHEMA = 'web-memory-eval-manifest-v1';
const REPORT_SCHEMA = 'web-memory-eval-report-v1';
const CORPUS_SCHEMA = 'web-memory-corpus-v1';
const QUERIES_SCHEMA = 'web-memory-queries-v1';
const BENCHMARK_KIND = 'custom-adapted-synthetic-subset';
const ALGORITHM = 'sparse-fts5-bm25-lexical';
const COLD_WARM = 'cold-ingest-index-and-warm-query-measured-separately';
const DETERMINISM = Object.freeze({ metrics: 'deterministic', timing: 'nondeterministic' });
const ORIGIN_SCOPE = 'https://memory-eval.invalid';
const OWNED_PREFIX = 'wm10-sparse-';
const DOCUMENT_KEYS = [
  'type', 'docId', 'family', 'lang', 'title', 'text', 'sourceUrl', 'observedAt',
  'coverage', 'extractionScope', 'provenance', 'links',
];
const QUERY_KEYS = ['type', 'queryId', 'query', 'lang', 'family', 'split', 'qrels'];
const FORBIDDEN_DOCUMENT_KEYS = ['qrels', 'answer', 'answerText', 'queries', 'heldout', 'split', 'judgement', 'label'];
const MANIFEST_KEYS = [
  'algorithm', 'benchmark', 'chunkerVersion', 'coldWarm', 'corpusSha256', 'counts',
  'determinism', 'iterations', 'limits', 'manifestSha256', 'metricVersion',
  'queriesSha256', 'runtime', 'schema', 'seed', 'subset', 'thresholds', 'tokenizerVersion',
];
const SPLITS = ['pilot', 'heldout'];
const DEFAULT_TOP_K = 10;
const DEFAULT_ITERATIONS = 2000;
const DEFAULT_LIMITS = { maxDocuments: 512, maxQueries: 512, topK: DEFAULT_TOP_K, maxChars: 32768 };
const MAX_QUERY_CHARS = 512;
const MAX_FAILURES = 20;
const MAX_FAILURE_CHARS = 200;
const MAX_TOTAL_BYTES = 64 * 1024 * 1024;
const MAX_LINE_BYTES = 2 * 1024 * 1024;
const MAX_LINES = 200000;
const REPORT_CHAR_BUDGET = 65536;
const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
const SHIPPED_CORPUS = join(MODULE_DIR, 'web-memory-corpus.jsonl');

function fail(message) {
  throw new Error(message);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function boundedInt(value, name, min, max, fallback) {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < min || value > max) {
    fail(`${name} must be an integer between ${min} and ${max}.`);
  }
  return value;
}

function dedupeRanking(ranked) {
  if (!Array.isArray(ranked)) fail('ranking must be an array of document identifiers.');
  const seen = new Set();
  const ordered = [];
  for (const entry of ranked) {
    if (typeof entry !== 'string' || entry.length === 0) fail('ranking entries must be non-empty strings.');
    if (seen.has(entry)) continue;
    seen.add(entry);
    ordered.push(entry);
  }
  return ordered;
}

function normalizeQrels(qrels) {
  if (!isRecord(qrels)) fail('qrels must be a plain object of document identifier to grade.');
  const normalized = new Map();
  for (const [docId, grade] of Object.entries(qrels)) {
    if (docId.length === 0) fail('qrels document identifiers must be non-empty.');
    if (!Number.isInteger(grade) || grade < 0) fail('qrels grades must be non-negative integers.');
    if (grade > 0) normalized.set(docId, grade);
  }
  return normalized;
}

function dcg(grades) {
  let total = 0;
  for (let index = 0; index < grades.length; index += 1) {
    const grade = grades[index];
    if (grade > 0) total += (2 ** grade - 1) / Math.log2(index + 2);
  }
  return total;
}

export function ndcgAtK(ranked, qrels, k = DEFAULT_TOP_K) {
  if (!Number.isInteger(k) || k < 1) fail('k must be a positive integer.');
  const relevance = normalizeQrels(qrels);
  if (relevance.size === 0) return null;
  const ordered = dedupeRanking(ranked).slice(0, k);
  const ideal = [...relevance.values()].sort((a, b) => b - a).slice(0, k);
  const idealDcg = dcg(ideal);
  if (idealDcg === 0) return null;
  return dcg(ordered.map((docId) => relevance.get(docId) ?? 0)) / idealDcg;
}

export function recallAtK(ranked, qrels, k = DEFAULT_TOP_K) {
  if (!Number.isInteger(k) || k < 1) fail('k must be a positive integer.');
  const relevance = normalizeQrels(qrels);
  if (relevance.size === 0) return null;
  const ordered = new Set(dedupeRanking(ranked).slice(0, k));
  let found = 0;
  for (const docId of relevance.keys()) if (ordered.has(docId)) found += 1;
  return found / relevance.size;
}

export function mrr(ranked, qrels) {
  const relevance = normalizeQrels(qrels);
  if (relevance.size === 0) return null;
  const ordered = dedupeRanking(ranked);
  for (let index = 0; index < ordered.length; index += 1) {
    if (relevance.has(ordered[index])) return 1 / (index + 1);
  }
  return 0;
}

function makeRng(seed) {
  let state = (Number.isInteger(seed) ? seed : 0) >>> 0;
  return () => {
    state = (state + 0x9e3779b9) >>> 0;
    let z = state;
    z = Math.imul(z ^ (z >>> 16), 0x21f0aaad) >>> 0;
    z = Math.imul(z ^ (z >>> 15), 0x735a2d97) >>> 0;
    z = (z ^ (z >>> 15)) >>> 0;
    return z / 4294967296;
  };
}

function percentile(sorted, fraction) {
  if (sorted.length === 0) return null;
  if (sorted.length === 1) return sorted[0];
  const position = (sorted.length - 1) * fraction;
  const lower = Math.floor(position);
  const upper = Math.min(sorted.length - 1, lower + 1);
  const weight = position - lower;
  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
}

function conclusionFor(low, high) {
  if (low === null || high === null) return 'inconclusive';
  if (low > 0) return 'improved';
  if (high < 0) return 'regressed';
  return 'inconclusive';
}

function bootstrap(values, options) {
  const seed = Number.isInteger(options.seed) ? options.seed : 0;
  const iterations = boundedInt(options.iterations, 'iterations', 50, 100000, DEFAULT_ITERATIONS);
  if (values.length === 0) {
    return Object.freeze({
      low: null, high: null, mean: null, n: 0, iterations, seed, conclusion: 'inconclusive',
    });
  }
  for (const value of values) {
    if (typeof value !== 'number' || !Number.isFinite(value)) fail('bootstrap inputs must be finite numbers.');
  }
  const rng = makeRng(seed);
  const means = new Array(iterations);
  for (let run = 0; run < iterations; run += 1) {
    let sum = 0;
    for (let draw = 0; draw < values.length; draw += 1) {
      sum += values[Math.floor(rng() * values.length)];
    }
    means[run] = sum / values.length;
  }
  means.sort((a, b) => a - b);
  const low = percentile(means, 0.025);
  const high = percentile(means, 0.975);
  const mean = values.reduce((total, value) => total + value, 0) / values.length;
  return Object.freeze({
    low, high, mean, n: values.length, iterations, seed, conclusion: conclusionFor(low, high),
  });
}

export function pairedBootstrapCI(deltas, options = {}) {
  return bootstrap(deltas, options);
}

export function familyBootstrapCI(rows, options = {}) {
  if (!Array.isArray(rows)) fail('family bootstrap rows must be an array.');
  const byFamily = new Map();
  for (const row of rows) {
    if (!isRecord(row)) fail('family bootstrap rows must be plain objects.');
    if (typeof row.family !== 'string' || row.family.length === 0) fail('family bootstrap rows need a family.');
    if (typeof row.delta !== 'number' || !Number.isFinite(row.delta)) fail('family bootstrap rows need a finite delta.');
    const bucket = byFamily.get(row.family) ?? [];
    bucket.push(row.delta);
    byFamily.set(row.family, bucket);
  }
  const values = [...byFamily.values()].map((list) => list.reduce((total, value) => total + value, 0) / list.length);
  const result = bootstrap(values, options);
  return Object.freeze({ ...result, families: byFamily.size });
}

export function validateThresholds(raw) {
  if (!isRecord(raw)) fail('thresholds must be a plain object.');
  if (Object.keys(raw).length === 0) fail('thresholds must not be empty.');
  for (const key of Object.keys(raw)) {
    if (!THRESHOLD_KEYS.includes(key)) fail(`thresholds has an unknown key.`);
  }
  for (const key of THRESHOLD_KEYS) {
    if (!Object.hasOwn(raw, key)) fail(`thresholds is missing ${key}.`);
  }
  const validated = {};
  for (const key of ['minNdcgAt10', 'minRecallAt10', 'minMrr']) {
    const value = raw[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
      fail(`${key} must be a finite number from 0 to 1.`);
    }
    validated[key] = value;
  }
  const maxFailures = raw.maxFailures;
  if (!Number.isInteger(maxFailures) || maxFailures < 0) {
    fail('maxFailures must be a non-negative integer.');
  }
  validated.maxFailures = maxFailures;
  return Object.freeze(validated);
}

function compareMetric(checks, metric, required, actual) {
  const ok = typeof actual === 'number' && Number.isFinite(actual) && actual >= required;
  checks.push(Object.freeze({ metric, required, actual: typeof actual === 'number' ? actual : null, ok }));
  return ok;
}

export function evaluateThresholds({ thresholds, metrics, failureCount, attempted, queryCount, truncated }) {
  const minima = validateThresholds(thresholds);
  const checks = [];
  if (metrics === null || metrics === undefined) {
    checks.push(Object.freeze({ metric: 'maxFailures', required: minima.maxFailures, actual: failureCount ?? null, ok: false }));
    return Object.freeze({
      verdict: 'inconclusive',
      checks: Object.freeze(checks),
      reason: 'no-ranked-metrics',
      minima,
    });
  }
  if ((metrics.scored ?? 0) === 0) {
    checks.push(Object.freeze({
      metric: 'maxFailures', required: minima.maxFailures, actual: failureCount ?? 0,
      ok: (failureCount ?? 0) <= minima.maxFailures,
    }));
    return Object.freeze({
      verdict: 'inconclusive',
      checks: Object.freeze(checks),
      reason: 'no-scorable-ranked-queries',
      minima,
      degraded: (failureCount ?? 0) > 0 || (metrics.failed ?? 0) > 0,
    });
  }
  const allMetricsOk = compareMetric(checks, 'ndcgAt10', minima.minNdcgAt10, metrics.ndcgAt10)
    && compareMetric(checks, 'recallAt10', minima.minRecallAt10, metrics.recallAt10)
    && compareMetric(checks, 'mrr', minima.minMrr, metrics.mrr);
  const failuresOk = (failureCount ?? 0) <= minima.maxFailures;
  checks.push(Object.freeze({
    metric: 'maxFailures', required: minima.maxFailures, actual: failureCount ?? 0, ok: failuresOk,
  }));
  const degraded = (failureCount ?? 0) > 0 || (metrics.failed ?? 0) > 0;
  if (!allMetricsOk || !failuresOk) {
    return Object.freeze({
      verdict: 'fail',
      checks: Object.freeze(checks),
      reason: !allMetricsOk ? 'below-minimum' : 'failures-exceeded',
      minima,
      degraded,
    });
  }
  if (truncated === true) {
    return Object.freeze({ verdict: 'inconclusive', checks: Object.freeze(checks), reason: 'truncated-run', minima, degraded });
  }
  if (degraded) {
    return Object.freeze({
      verdict: 'inconclusive', checks: Object.freeze(checks), reason: 'survivor-only-metrics', minima, degraded,
    });
  }
  return Object.freeze({
    verdict: 'pass', checks: Object.freeze(checks), reason: 'all-gates-satisfied', minima, degraded,
  });
}

function readBoundedBuffer(path, kind) {
  let fd;
  try {
    fd = openSync(path, 'r');
  } catch (error) {
    fail(`${kind} file cannot be opened (${error.code ?? 'unknown error'}).`);
  }
  try {
    let size;
    try {
      size = fstatSync(fd).size;
    } catch {
      fail(`${kind} file cannot be inspected.`);
    }
    if (!Number.isInteger(size) || size < 0) fail(`${kind} file cannot be inspected.`);
    if (size === 0) fail(`${kind} file is empty.`);
    if (size > MAX_TOTAL_BYTES) fail(`${kind} file exceeds the 64 MiB limit.`);
    const buffer = Buffer.allocUnsafe(size);
    let offset = 0;
    while (offset < size) {
      let read;
      try {
        read = readSync(fd, buffer, offset, size - offset, offset);
      } catch {
        fail(`${kind} file cannot be read.`);
      }
      if (read <= 0) fail(`${kind} file ended unexpectedly.`);
      offset += read;
    }
    return buffer;
  } finally {
    try {
      closeSync(fd);
    } catch {
    }
  }
}

function decodeBounded(buffer, kind) {
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    fail(`${kind} file is not valid UTF-8.`);
  }
  if (text.includes('\uFFFD')) fail(`${kind} file is not valid UTF-8.`);
  if (text.includes('\r')) fail(`${kind} file must use LF line endings.`);
  return text;
}

export function readBoundedJsonFile(path, kind) {
  const text = decodeBounded(readBoundedBuffer(path, kind), kind);
  if (text.length === 0) fail(`${kind} file is empty.`);
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    fail(`${kind} file is not valid JSON.`);
  }
  if (!isRecord(parsed)) fail(`${kind} file must contain a JSON object.`);
  return parsed;
}

function readBoundedJsonLines(path, kind) {
  const expectedType = kind === 'documents' ? 'document' : 'query';
  const text = decodeBounded(readBoundedBuffer(path, kind), kind);
  if (!text.endsWith('\n')) fail(`${kind} file must end with a terminal LF.`);
  const lines = text.slice(0, -1).split('\n');
  if (lines.length > MAX_LINES) fail(`${kind} file exceeds ${MAX_LINES} lines.`);
  const records = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (Buffer.byteLength(line, 'utf8') > MAX_LINE_BYTES) fail(`${kind} line ${index + 1} exceeds the 2 MiB line limit.`);
    if (line.length === 0) fail(`${kind} line ${index + 1} is empty.`);
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      fail(`${kind} line ${index + 1} is not valid JSON.`);
    }
    if (!isRecord(parsed)) fail(`${kind} line ${index + 1} is not an object.`);
    if (parsed.type !== expectedType) fail(`${kind} line ${index + 1} must have type ${expectedType}.`);
    records.push(parsed);
  }
  return { records, text };
}

function assertDocument(record, line) {
  for (const key of Object.keys(record)) {
    if (FORBIDDEN_DOCUMENT_KEYS.includes(key)) fail(`document line ${line} must not carry ${key}.`);
    if (!DOCUMENT_KEYS.includes(key)) fail(`document line ${line} has an unknown field ${key}.`);
  }
  for (const key of DOCUMENT_KEYS) {
    if (!Object.hasOwn(record, key)) fail(`document line ${line} is missing ${key}.`);
  }
  if (typeof record.docId !== 'string' || record.docId.length === 0) fail(`document line ${line} has an invalid docId.`);
  if (typeof record.family !== 'string' || record.family.length === 0) fail(`document line ${line} has an invalid family.`);
  if (!['vi', 'en'].includes(record.lang)) fail(`document line ${line} has an unsupported language.`);
  if (typeof record.title !== 'string' || record.title.length === 0) fail(`document line ${line} has an invalid title.`);
  if (typeof record.text !== 'string' || record.text.length === 0) fail(`document line ${line} has invalid text.`);
  if (typeof record.sourceUrl !== 'string' || !record.sourceUrl.startsWith(`${ORIGIN_SCOPE}/`)) {
    fail(`document line ${line} has an unsupported sourceUrl.`);
  }
  if (!Number.isInteger(record.observedAt) || record.observedAt < 0) fail(`document line ${line} has an invalid observedAt.`);
  if (!['partial', 'completeWithinScope'].includes(record.coverage)) fail(`document line ${line} has an invalid coverage.`);
  if (typeof record.extractionScope !== 'string' || record.extractionScope.length === 0) {
    fail(`document line ${line} has an invalid extractionScope.`);
  }
  if (!isRecord(record.provenance) || record.provenance.sourceKind !== 'capture-fixture') {
    fail(`document line ${line} must record capture-fixture provenance.`);
  }
  if (typeof record.provenance.note !== 'string' || record.provenance.note.length === 0) {
    fail(`document line ${line} must record a provenance note.`);
  }
  if (!Array.isArray(record.links)) fail(`document line ${line} must carry a links array.`);
  for (const link of record.links) {
    if (typeof link !== 'string' || !link.startsWith(`${ORIGIN_SCOPE}/`)) fail(`document line ${line} has an invalid link.`);
  }
}

function assertQuery(record, line) {
  for (const key of Object.keys(record)) {
    if (!QUERY_KEYS.includes(key)) fail(`query line ${line} has an unknown field ${key}.`);
  }
  for (const key of QUERY_KEYS) {
    if (!Object.hasOwn(record, key)) fail(`query line ${line} is missing ${key}.`);
  }
  if (typeof record.queryId !== 'string' || record.queryId.length === 0) fail(`query line ${line} has an invalid queryId.`);
  if (typeof record.query !== 'string' || record.query.length === 0 || record.query.length > MAX_QUERY_CHARS) {
    fail(`query line ${line} has an invalid query.`);
  }
  if (!['vi', 'en'].includes(record.lang)) fail(`query line ${line} has an unsupported language.`);
  if (typeof record.family !== 'string' || record.family.length === 0) fail(`query line ${line} has an invalid family.`);
  if (!SPLITS.includes(record.split)) fail(`query line ${line} has an unsupported split.`);
  if (!isRecord(record.qrels)) fail(`query line ${line} needs qrels.`);
  for (const [docId, grade] of Object.entries(record.qrels)) {
    if (docId.length === 0) fail(`query line ${line} has an empty qrels key.`);
    if (!Number.isInteger(grade) || grade < 0 || grade > 3) fail(`query line ${line} has an invalid qrels grade.`);
  }
}

export function loadCorpus(path) {
  const { records, text } = readBoundedJsonLines(path, 'documents');
  const seen = new Set();
  const documents = [];
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    assertDocument(record, index + 1);
    if (seen.has(record.docId)) fail(`document line ${index + 1} repeats docId ${record.docId}.`);
    seen.add(record.docId);
    documents.push(Object.freeze(record));
  }
  const families = new Set(documents.map((document) => document.family));
  const languages = { vi: 0, en: 0 };
  for (const document of documents) languages[document.lang] += 1;
  const sha256 = sha256Hex(text);
  if (resolve(path) === SHIPPED_CORPUS && sha256 !== CORPUS_SHA256) {
    fail('The shipped corpus no longer matches its frozen SHA-256.');
  }
  return Object.freeze({
    schema: CORPUS_SCHEMA,
    path: resolve(path),
    sha256,
    documents: Object.freeze(documents),
    counts: Object.freeze({
      documents: documents.length,
      families: families.size,
      languages: Object.freeze(languages),
    }),
    families: Object.freeze([...families].sort()),
  });
}

export function loadQueries(path) {
  const { records, text } = readBoundedJsonLines(path, 'queries');
  const seen = new Set();
  const queries = [];
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    assertQuery(record, index + 1);
    if (seen.has(record.queryId)) fail(`query line ${index + 1} repeats queryId ${record.queryId}.`);
    seen.add(record.queryId);
    queries.push(Object.freeze({ ...record, qrels: Object.freeze({ ...record.qrels }) }));
  }
  return Object.freeze({
    schema: QUERIES_SCHEMA,
    path: resolve(path),
    sha256: sha256Hex(text),
    queries: Object.freeze(queries),
    counts: Object.freeze({
      queries: queries.length,
      pilot: queries.filter((query) => query.split === 'pilot').length,
      heldout: queries.filter((query) => query.split === 'heldout').length,
    }),
  });
}

function familySplitProblems(queries) {
  const byFamily = new Map();
  for (const query of queries) {
    const split = byFamily.get(query.family);
    if (split === undefined) byFamily.set(query.family, query.split);
    else if (split !== query.split) return 'family-split-mismatch';
  }
  return null;
}

function subsetFor(corpus, queries, limits) {
  const corpusDocuments = corpus.counts.documents;
  const queryCount = queries?.counts.queries ?? 0;
  const indexedDocuments = Math.min(corpusDocuments, limits.maxDocuments);
  const attemptedQueries = Math.min(queryCount, limits.maxQueries);
  return Object.freeze({
    partial: indexedDocuments < corpusDocuments || attemptedQueries < queryCount,
    indexedDocuments,
    corpusDocuments,
    attemptedQueries,
    queryCount,
  });
}

function manifestCore({ corpus, queries, options }) {
  const seed = Number.isInteger(options.seed) ? options.seed : 7;
  const iterations = boundedInt(options.iterations, 'iterations', 50, 100000, DEFAULT_ITERATIONS);
  const limits = Object.freeze({
    maxDocuments: boundedInt(options.limits?.maxDocuments, 'limits.maxDocuments', 1, 200000, DEFAULT_LIMITS.maxDocuments),
    maxQueries: boundedInt(options.limits?.maxQueries, 'limits.maxQueries', 1, 200000, DEFAULT_LIMITS.maxQueries),
    topK: boundedInt(options.limits?.topK, 'limits.topK', 1, 50, DEFAULT_LIMITS.topK),
    maxChars: boundedInt(options.limits?.maxChars, 'limits.maxChars', 1024, 32768, DEFAULT_LIMITS.maxChars),
  });
  const provenance = {};
  for (const document of corpus.documents) {
    const key = document.provenance.sourceKind;
    provenance[key] = (provenance[key] ?? 0) + 1;
  }
  const queryList = queries?.queries ?? [];
  const splits = { pilot: 0, heldout: 0 };
  for (const query of queryList) splits[query.split] += 1;
  const thresholds = options.thresholds === undefined || options.thresholds === null
    ? null
    : validateThresholds(options.thresholds);
  return Object.freeze({
    schema: MANIFEST_SCHEMA,
    metricVersion: METRIC_VERSION,
    algorithm: ALGORITHM,
    tokenizerVersion: TOKENIZER_VERSION,
    chunkerVersion: CHUNKER_VERSION,
    corpusSha256: corpus.sha256,
    queriesSha256: queries?.sha256 ?? null,
    counts: Object.freeze({
      documents: corpus.counts.documents,
      families: corpus.counts.families,
      languages: Object.freeze({ ...corpus.counts.languages }),
      provenance: Object.freeze({ ...provenance }),
      queries: queryList.length,
      queryFamilies: new Set(queryList.map((query) => query.family)).size,
      splits: Object.freeze({ pilot: splits.pilot, heldout: splits.heldout }),
    }),
    subset: options.subset === undefined || options.subset === null
      ? subsetFor(corpus, queries, limits)
      : Object.freeze({ ...options.subset }),
    seed,
    iterations,
    runtime: Object.freeze({ node: process.versions.node, platform: process.platform, arch: process.arch }),
    limits,
    coldWarm: COLD_WARM,
    determinism: DETERMINISM,
    thresholds,
    benchmark: Object.freeze({
      kind: BENCHMARK_KIND,
      official: false,
      leaderboard: false,
      certified: false,
      note: 'Original synthetic corpus with external caller-supplied queries; not an official BEIR, MuSiQue, ALCE, BrowserGym or WebArena run.',
    }),
  });
}

export function buildManifest({ corpus, queries = null, options = {} }) {
  if (!isRecord(corpus) || !Array.isArray(corpus.documents)) fail('buildManifest needs a loaded corpus.');
  if (queries !== null && (!isRecord(queries) || !Array.isArray(queries.queries))) {
    fail('buildManifest needs loaded queries or null.');
  }
  const core = manifestCore({ corpus, queries, options });
  const manifest = { ...core };
  return Object.freeze({ ...manifest, manifestSha256: manifestBodyHash(manifest) });
}

function manifestBodyHash(manifest) {
  const body = {};
  for (const key of MANIFEST_KEYS) {
    if (key === 'manifestSha256') continue;
    body[key] = manifest[key];
  }
  return sha256Hex(canonicalJson(body));
}

export function verifyManifest(manifest, { corpus, queries = null, thresholds = null, subset = null } = {}) {
  const problems = [];
  if (!isRecord(manifest)) return Object.freeze({ ok: false, problems: Object.freeze(['not-an-object']) });
  if (!isRecord(corpus) || !Array.isArray(corpus.documents)) fail('verifyManifest needs a loaded corpus.');
  for (const key of Object.keys(manifest)) {
    if (!MANIFEST_KEYS.includes(key)) problems.push('unknown-key');
  }
  for (const key of MANIFEST_KEYS) {
    if (!Object.hasOwn(manifest, key)) problems.push('missing-key');
  }
  if (manifestBodyHash(manifest) !== manifest.manifestSha256) problems.push('manifest-sha-mismatch');
  const expectedThresholds = thresholds === null || thresholds === undefined
    ? null
    : validateThresholds(thresholds);
  const expected = buildManifest({
    corpus,
    queries,
    options: {
      seed: manifest.seed,
      iterations: manifest.iterations,
      limits: manifest.limits,
      thresholds: expectedThresholds,
      subset: subset === null ? subsetFor(corpus, queries, manifest.limits ?? DEFAULT_LIMITS) : subset,
    },
  });
  if (manifest.corpusSha256 !== corpus.sha256) problems.push('corpus-sha-mismatch');
  if (manifest.queriesSha256 !== (queries?.sha256 ?? null)) problems.push('queries-sha-mismatch');
  if (familySplitProblems(queries?.queries ?? []) !== null) problems.push('family-split-mismatch');
  if (manifest.manifestSha256 !== expected.manifestSha256) problems.push('manifest-sha-mismatch');
  if (canonicalJson(manifest.counts) !== canonicalJson(expected.counts)) problems.push('counts-mismatch');
  for (const key of MANIFEST_KEYS) {
    if (key === 'manifestSha256' || key === 'counts') continue;
    if (canonicalJson(manifest[key]) !== canonicalJson(expected[key])) problems.push(`field-mismatch:${key}`);
  }
  const unique = [...new Set(problems)];
  return Object.freeze({ ok: unique.length === 0, problems: Object.freeze(unique), expected });
}

const EXECUTION_LIMIT_KEYS = ['maxDocuments', 'maxQueries', 'topK', 'maxChars'];

function executionMismatchProblems(manifest, { seed, iterations, limits }) {
  const problems = [];
  if (manifest.seed !== seed) problems.push('execution-mismatch:seed');
  if (manifest.iterations !== iterations) problems.push('execution-mismatch:iterations');
  for (const key of EXECUTION_LIMIT_KEYS) {
    if (manifest.limits?.[key] !== limits[key]) problems.push(`execution-mismatch:limits.${key}`);
  }
  return problems;
}

export function assertOwnedChild(parent, child) {
  if (typeof parent !== 'string' || parent.length === 0) fail('the intended parent directory is required.');
  if (typeof child !== 'string' || child.length === 0) fail('the owned child directory is required.');
  const parentResolved = resolve(parent);
  const childResolved = resolve(child);
  if (!childResolved.startsWith(`${parentResolved}${sep}`)) {
    fail('the removal target is not an owned directory strictly under the intended parent.');
  }
  if (!basename(childResolved).startsWith(OWNED_PREFIX)) {
    fail('the removal target is not an owned evaluation directory.');
  }
  return childResolved;
}

function sparseConfig(root, maxBytes) {
  return {
    version: 1,
    persistence: {
      enabled: true,
      path: join(root, 'memory.sqlite3'),
      allowCustomPath: true,
      plaintextConsent: { accepted: true, version: 1, acceptedAt: 1 },
      maxStoreBytes: maxBytes,
    },
    mcp: { grantId: 'eval' },
    grants: [{
      grantId: 'eval',
      workspaceId: 'eval-workspace',
      browserInstanceId: 'eval-browser',
      originScope: ORIGIN_SCOPE,
      label: 'Evaluation',
      allowRead: true,
      allowIngest: true,
      allowExport: false,
      retentionDays: 365,
      maxCaptures: 4096,
      maxBytes,
      expiresAt: null,
    }],
  };
}

function percentileMs(durations, fraction) {
  if (durations.length === 0) return null;
  const sorted = [...durations].sort((a, b) => a - b);
  return Math.round(percentile(sorted, fraction) * 1000) / 1000;
}

function scoreQuery(ranked, query) {
  const positive = Object.values(query.qrels).some((grade) => grade > 0);
  if (!positive) return null;
  return {
    ndcgAt10: ndcgAtK(ranked, query.qrels, 10),
    recallAt10: recallAtK(ranked, query.qrels, 10),
    mrr: mrr(ranked, query.qrels),
  };
}

function meanOf(values) {
  if (values.length === 0) return null;
  return values.reduce((total, value) => total + value, 0) / values.length;
}

function runSparse(corpus, queries, limits, storeOptions) {
  const parent = resolve(storeOptions.root);
  if (!existsSync(parent) || !statSync(parent).isDirectory()) {
    fail('the evaluation store root must be an existing directory.');
  }
  const root = assertOwnedChild(parent, mkdtempSync(join(parent, OWNED_PREFIX)));
  let opened = null;
  const failures = [];
  const durations = [];
  const scores = [];
  let noRelevant = 0;
  let chunks = 0;
  const indexedDocuments = Math.min(corpus.documents.length, limits.maxDocuments);
  const attemptedQueries = Math.min(queries.queries.length, limits.maxQueries);
  try {
    const store = openStore({
      config: sparseConfig(root, 256 * 1024 * 1024),
      mode: 'readwrite',
      create: true,
      now: () => Date.now(),
    });
    opened = store;
    const bound = store.bind('eval');
    const coldStart = process.hrtime.bigint();
    const revisionToDoc = new Map();
    for (const document of corpus.documents.slice(0, limits.maxDocuments)) {
      const result = bound.ingest({
        captureId: `c_${document.docId}`,
        text: document.text,
        sourceUrl: document.sourceUrl,
        observedAt: document.observedAt,
        coverage: document.coverage,
        extractionScope: document.extractionScope,
        provenance: document.provenance,
      });
      revisionToDoc.set(result.revisionId, document.docId);
      const indexed = indexRevision(bound.internal(), result.revisionId, { now: Date.now() });
      chunks += indexed.indexedChunks;
    }
    const coldMs = Math.round(Number(process.hrtime.bigint() - coldStart) / 1e4) / 100;
    const reader = bound.reader();
    const smoke = { documents: 0, top1Hits: 0, misses: [], status: 'measured' };
    for (const document of corpus.documents.slice(0, limits.maxDocuments)) {
      smoke.documents += 1;
      try {
        const response = search(reader, { query: document.title, limit: 1, maxChars: limits.maxChars });
        const hit = response.results[0];
        const docId = hit === undefined ? null : revisionToDoc.get(hit.revisionId);
        if (docId === document.docId) smoke.top1Hits += 1;
        else smoke.misses.push({ docId: document.docId, ranked: docId });
      } catch (error) {
        smoke.misses.push({ docId: document.docId, code: error.code ?? 'E_EVAL' });
      }
    }
    smoke.status = smoke.documents === 0 ? 'skipped' : (smoke.misses.length === 0 ? 'pass' : 'attention');
    smoke.note = 'Self-retrieval smoke check using each document title; labels come from corpus identity, so this is an index sanity check and never a quality or benchmark metric.';
    for (const query of queries.queries.slice(0, limits.maxQueries)) {
      const started = process.hrtime.bigint();
      try {
        const response = search(reader, { query: query.query, limit: limits.topK, maxChars: limits.maxChars });
        const ranked = [];
        for (const hit of response.results) {
          const docId = revisionToDoc.get(hit.revisionId);
          if (docId !== undefined) ranked.push(docId);
        }
        durations.push(Number(process.hrtime.bigint() - started) / 1e6);
        const scored = scoreQuery(ranked, query);
        if (scored === null) noRelevant += 1;
        else scores.push({ queryId: query.queryId, family: query.family, ...scored });
      } catch (error) {
        failures.push({
          queryId: query.queryId,
          code: error.code ?? 'E_EVAL',
          message: String(error.message ?? error).slice(0, MAX_FAILURE_CHARS),
        });
      }
    }
    const measured = scores.length > 0;
    const means = measured ? {
      ndcgAt10: meanOf(scores.map((row) => row.ndcgAt10)),
      recallAt10: meanOf(scores.map((row) => row.recallAt10)),
      mrr: meanOf(scores.map((row) => row.mrr)),
    } : { ndcgAt10: null, recallAt10: null, mrr: null };
    return {
      status: measured ? 'measured' : 'skipped',
      reason: measured ? null : (queries.queries.length === 0 ? 'no-queries-supplied' : 'no-scored-queries'),
      metrics: measured ? {
        ...means,
        means,
        scored: scores.length,
        noRelevant,
        attempted: attemptedQueries,
        failed: failures.length,
        denominator: 'scored-only',
        degraded: failures.length > 0,
        note: failures.length > 0
          ? 'Means cover scored queries only; failed and unscoreable queries are excluded and counted separately.'
          : 'Means cover every attempted and scoreable query.',
      } : null,
      perQuery: scores,
      latency: {
        coldMs,
        warm: { p50Ms: percentileMs(durations, 0.5), p95Ms: percentileMs(durations, 0.95), n: durations.length },
      },
      ingest: { documents: indexedDocuments, chunks },
      subset: Object.freeze({
        partial: indexedDocuments < corpus.counts.documents || attemptedQueries < queries.counts.queries,
        indexedDocuments,
        corpusDocuments: corpus.counts.documents,
        attemptedQueries,
        queryCount: queries.counts.queries,
      }),
      smoke,
      failures: failures.slice(0, MAX_FAILURES),
      failureCount: failures.length,
    };
  } finally {
    try {
      if (opened !== null) opened.close();
    } finally {
      if (existsSync(root)) {
        assertOwnedChild(parent, root);
        rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
      }
    }
  }
}

function emptySparse(reason) {
  return {
    status: 'skipped',
    reason,
    metrics: null,
    latency: null,
    ingest: null,
    subset: null,
    smoke: null,
    failures: [],
    failureCount: 0,
  };
}

function conditionEntry(id, sparse) {
  if (id === 'sparse') {
    return {
      id,
      kind: 'ranked',
      status: sparse.status,
      reason: sparse.reason,
      metrics: sparse.metrics,
      latency: sparse.latency,
      ingest: sparse.ingest,
      subset: sparse.subset,
      smoke: sparse.smoke,
      failures: sparse.failures,
      failureCount: sparse.failureCount,
    };
  }
  if (id === 'fulltext' || id === 'cache') {
    return {
      id,
      kind: 'unranked',
      status: 'unranked',
      reason: 'requires-answer-evidence-and-usage-measurement',
      metrics: null,
      latency: null,
      subset: null,
      smoke: null,
      failures: [],
      failureCount: 0,
    };
  }
  if (id === 'graph') {
    return {
      id,
      kind: 'unsupported',
      status: 'unsupported',
      reason: 'graph-boost-not-implemented',
      metrics: null,
      latency: null,
      subset: null,
      smoke: null,
      failures: [],
      failureCount: 0,
    };
  }
  fail(`Unknown condition ${id}.`);
}

function refusalReport({ reason, problems = [], corpus, queries, manifest, thresholds, limits, conditions }) {
  const subset = subsetFor(corpus, queries, limits);
  return {
    schema: REPORT_SCHEMA,
    status: 'refused',
    refusal: { reason, problems: [...problems] },
    benchmarkClaim: {
      kind: BENCHMARK_KIND,
      official: false,
      leaderboard: false,
      certified: false,
      note: 'Adapted synthetic subset with caller-supplied queries; results are not an official BEIR, MuSiQue, ALCE, BrowserGym or WebArena score.',
    },
    corpus: {
      sha256: corpus.sha256,
      documents: corpus.counts.documents,
      families: corpus.counts.families,
      languages: corpus.counts.languages,
    },
    queries: {
      sha256: queries?.sha256 ?? null,
      supplied: queries !== null,
      counts: queries?.counts ?? { queries: 0, pilot: 0, heldout: 0 },
    },
    hasHeldout: (queries?.counts.heldout ?? 0) > 0,
    split: splitLabel(queries),
    subset,
    manifest: {
      sha256: manifest?.manifestSha256 ?? null,
      supplied: manifest !== null,
      verified: false,
    },
    conditions: conditions.map((id) => conditionEntry(id, emptySparse(reason))),
    comparisons: [],
    totals: {
      queries: queries?.counts.queries ?? 0, attempted: 0, scored: 0, noRelevant: 0, failed: 0,
    },
    thresholds: {
      frozen: thresholds !== null && thresholds !== undefined,
      verdict: 'inconclusive',
      reason,
      minima: thresholds,
      checks: [],
      failureGate: null,
    },
    usage: { status: 'unknown', reason: 'no-provider-usage-measurement-supplied' },
    answerQuality: { status: 'unknown', reason: 'no-external-answer-judgement-supplied' },
    citation: { status: 'unknown', reason: 'no-passage-support-review-supplied' },
    modelJudgement: { status: 'unknown', reason: 'no-model-run-supplied' },
    unknowns: ['token-usage', 'answer-quality', 'citation-support', 'model-judgement', 'official-benchmark-status'],
    notes: ['The run was refused before any store was created or indexed.'],
  };
}

function splitLabel(queries) {
  const pilot = queries?.counts.pilot ?? 0;
  const heldout = queries?.counts.heldout ?? 0;
  if (heldout > 0 && pilot > 0) return 'mixed';
  if (heldout > 0) return 'heldout';
  if (pilot > 0) return 'pilot';
  return 'none';
}

export function runReport({
  corpusPath = SHIPPED_CORPUS,
  queriesPath = null,
  seed = 7,
  iterations = DEFAULT_ITERATIONS,
  store = null,
  conditions = ['sparse', 'fulltext', 'cache', 'graph'],
  limits = {},
  thresholds = null,
  manifest = null,
} = {}) {
  const corpus = loadCorpus(corpusPath);
  const queries = queriesPath === null ? null : loadQueries(queriesPath);
  const boundedLimits = Object.freeze({
    maxDocuments: boundedInt(limits.maxDocuments, 'limits.maxDocuments', 1, 200000, DEFAULT_LIMITS.maxDocuments),
    maxQueries: boundedInt(limits.maxQueries, 'limits.maxQueries', 1, 200000, DEFAULT_LIMITS.maxQueries),
    topK: boundedInt(limits.topK, 'limits.topK', 1, 50, DEFAULT_LIMITS.topK),
    maxChars: boundedInt(limits.maxChars, 'limits.maxChars', 1024, 32768, DEFAULT_LIMITS.maxChars),
  });
  const minima = thresholds === null || thresholds === undefined ? null : validateThresholds(thresholds);
  const subset = subsetFor(corpus, queries, boundedLimits);
  const heldout = (queries?.counts.heldout ?? 0) > 0;
  const suppliedManifest = manifest === null || manifest === undefined ? null : manifest;

  if (heldout) {
    if (minima === null) {
      return refusalReport({
        reason: 'heldout-requires-thresholds', corpus, queries, manifest: suppliedManifest,
        thresholds: null, limits: boundedLimits, conditions,
      });
    }
    if (subset.partial) {
      return refusalReport({
        reason: 'heldout-requires-full-corpus', corpus, queries, manifest: suppliedManifest,
        thresholds: minima, limits: boundedLimits, conditions,
      });
    }
    if (suppliedManifest === null) {
      return refusalReport({
        reason: 'heldout-requires-frozen-manifest', corpus, queries, manifest: null,
        thresholds: minima, limits: boundedLimits, conditions,
      });
    }
  }

  let manifestVerified = false;
  if (suppliedManifest !== null) {
    const verified = verifyManifest(suppliedManifest, {
      corpus, queries, thresholds: minima, subset,
    });
    const executionProblems = executionMismatchProblems(suppliedManifest, {
      seed, iterations, limits: boundedLimits,
    });
    const problems = [...verified.problems, ...executionProblems];
    if (problems.length > 0) {
      return refusalReport({
        reason: 'manifest-verification-failed', problems, corpus, queries,
        manifest: suppliedManifest, thresholds: minima, limits: boundedLimits, conditions,
      });
    }
    manifestVerified = true;
  }

  const manifestUsed = suppliedManifest !== null
    ? suppliedManifest
    : buildManifest({
      corpus,
      queries,
      options: { seed, iterations, limits: boundedLimits, thresholds: minima, subset },
    });

  const consent = store?.mode === 'temp' && store.consent === true && typeof store.root === 'string';
  let sparse;
  if (!consent) {
    sparse = emptySparse('temp-store-consent-missing');
  } else if (queries === null || queries.queries.length === 0) {
    sparse = runSparse(corpus, { queries: [], counts: { queries: 0 } }, boundedLimits, store);
    sparse.status = 'skipped';
    sparse.reason = 'no-queries-supplied';
    sparse.metrics = null;
  } else {
    sparse = runSparse(corpus, queries, boundedLimits, store);
  }
  const entries = conditions.map((id) => conditionEntry(id, sparse));
  const ranked = entries.filter((entry) => entry.kind === 'ranked' && entry.status === 'measured');
  const attempted = sparse.metrics?.attempted ?? 0;
  const scored = sparse.metrics?.scored ?? 0;

  let thresholdResult;
  if (minima === null) {
    thresholdResult = {
      frozen: false,
      verdict: 'inconclusive',
      reason: 'thresholds-not-supplied',
      minima: null,
      checks: [],
      failureGate: null,
    };
  } else {
    const evaluated = evaluateThresholds({
      thresholds: minima,
      metrics: sparse.metrics,
      failureCount: sparse.failureCount ?? 0,
      attempted,
      queryCount: queries?.counts.queries ?? 0,
      truncated: subset.partial || (queries !== null && attempted < (queries.counts.queries ?? 0)),
    });
    thresholdResult = {
      frozen: true,
      verdict: evaluated.verdict,
      reason: evaluated.reason,
      minima,
      checks: evaluated.checks,
      failureGate: {
        attempted,
        scored,
        noRelevant: sparse.metrics?.noRelevant ?? 0,
        failed: sparse.failureCount ?? 0,
        maxFailures: minima.maxFailures,
      },
    };
  }

  const status = minima === null ? 'exploratory' : 'gated';
  const report = {
    schema: REPORT_SCHEMA,
    status,
    benchmarkClaim: {
      kind: BENCHMARK_KIND,
      official: false,
      leaderboard: false,
      certified: false,
      note: 'Adapted synthetic subset with caller-supplied queries; results are not an official BEIR, MuSiQue, ALCE, BrowserGym or WebArena score.',
    },
    corpus: {
      sha256: corpus.sha256,
      documents: corpus.counts.documents,
      families: corpus.counts.families,
      languages: corpus.counts.languages,
    },
    queries: {
      sha256: queries?.sha256 ?? null,
      supplied: queries !== null,
      counts: queries?.counts ?? { queries: 0, pilot: 0, heldout: 0 },
    },
    hasHeldout: heldout,
    split: splitLabel(queries),
    subset: sparse.subset ?? subset,
    manifest: {
      sha256: manifestUsed.manifestSha256,
      supplied: suppliedManifest !== null,
      verified: manifestVerified,
      metricVersion: manifestUsed.metricVersion,
      tokenizerVersion: manifestUsed.tokenizerVersion,
      chunkerVersion: manifestUsed.chunkerVersion,
      algorithm: manifestUsed.algorithm,
      seed: manifestUsed.seed,
      iterations: manifestUsed.iterations,
      limits: manifestUsed.limits,
      runtime: manifestUsed.runtime,
      subset: manifestUsed.subset,
      thresholds: manifestUsed.thresholds,
      thresholdsFrozen: manifestUsed.thresholds !== null,
      determinism: manifestUsed.determinism,
    },
    conditions: entries,
    comparisons: [],
    totals: {
      queries: queries?.counts.queries ?? 0,
      attempted,
      scored,
      noRelevant: sparse.metrics?.noRelevant ?? 0,
      failed: sparse.failureCount ?? 0,
    },
    thresholds: thresholdResult,
    usage: { status: 'unknown', reason: 'no-provider-usage-measurement-supplied' },
    answerQuality: { status: 'unknown', reason: 'no-external-answer-judgement-supplied' },
    citation: { status: 'unknown', reason: 'no-passage-support-review-supplied' },
    modelJudgement: { status: 'unknown', reason: 'no-model-run-supplied' },
    unknowns: ['token-usage', 'answer-quality', 'citation-support', 'model-judgement', 'official-benchmark-status'],
    notes: [
      'Cold ingest/index timing and warm query latency are measured separately and never compared across corpora or grants.',
      'Ranking metrics apply only to the ranked sparse condition.',
      'Character counts are not token usage and no savings or SOTA claim is made.',
      queries === null
        ? 'No query file was supplied, so no ranking metric is reported.'
        : 'Caller-supplied queries only; heldout queries are not generated here.',
    ],
  };
  if (ranked.length > 1) {
    const [first, second] = ranked;
    const rows = second.perQuery.map((row) => {
      const other = first.perQuery.find((entry) => entry.queryId === row.queryId);
      return other ? { family: row.family, delta: row.ndcgAt10 - other.ndcgAt10 } : null;
    }).filter((row) => row !== null);
    report.comparisons.push({
      baseline: first.id,
      candidate: second.id,
      metric: 'ndcgAt10',
      paired: familyBootstrapCI(rows, { seed, iterations }),
    });
  }
  for (const entry of entries) delete entry.perQuery;
  const serialized = JSON.stringify(report);
  if (serialized.length > REPORT_CHAR_BUDGET) {
    report.notes.push('Report exceeded the character budget and per-query detail was dropped.');
    for (const entry of report.conditions) delete entry.perQuery;
  }
  return report;
}

function usage() {
  return [
    'web-memory-eval - bounded Web Memory retrieval evaluation',
    '',
    'Usage:',
    '  node bench/web-memory-eval.mjs --report [options]',
    '',
    'Options:',
    '  --report                 print a bounded JSON report',
    '  --corpus <path>          corpus JSONL (default: bench/web-memory-corpus.jsonl)',
    '  --queries <path>         optional caller-supplied query JSONL',
    '  --thresholds <path>      frozen thresholds JSON object',
    '  --manifest <path>        frozen manifest JSON object',
    '  --store-root <path>      existing owned directory for consenting sparse runs',
    '  --seed <int>             bootstrap seed',
    '  --iterations <int>       bootstrap iterations',
    '  --max-documents <int>    index at most this many documents',
    '  --max-queries <int>      run at most this many queries',
    '  --help                   print this text without reading or writing files',
    '',
    'Ranking metrics apply only to the ranked sparse condition. Heldout queries are never generated here,',
    'and a heldout run requires both a frozen manifest and frozen thresholds.',
  ];
}

function parseArgs(argv) {
  const parsed = { help: false, report: false };
  const numeric = {
    '--seed': 'seed',
    '--iterations': 'iterations',
    '--max-documents': 'maxDocuments',
    '--max-queries': 'maxQueries',
    '--top-k': 'topK',
  };
  const text = {
    '--corpus': 'corpus',
    '--queries': 'queries',
    '--store-root': 'storeRoot',
    '--thresholds': 'thresholds',
    '--manifest': 'manifest',
  };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === '--help' || flag === '-h') parsed.help = true;
    else if (flag === '--report') parsed.report = true;
    else if (Object.hasOwn(text, flag)) {
      const value = argv[index + 1];
      if (typeof value !== 'string' || value.length === 0) fail(`${flag} needs a value.`);
      parsed[text[flag]] = value;
      index += 1;
    } else if (Object.hasOwn(numeric, flag)) {
      const value = Number(argv[index + 1]);
      if (!Number.isInteger(value)) fail(`${flag} needs an integer.`);
      parsed[numeric[flag]] = value;
      index += 1;
    } else {
      fail(`Unknown argument ${flag}.`);
    }
  }
  return parsed;
}

function exitCodeFor(report) {
  if (report.status === 'refused') return 1;
  if (report.thresholds?.verdict === 'fail') return 1;
  if (report.hasHeldout && report.thresholds?.verdict !== 'pass') return 1;
  if ((report.totals?.failed ?? 0) > 0) return 1;
  return 0;
}

export function main(argv, io = {}) {
  const stdout = io.stdout ?? ((line) => process.stdout.write(`${line}\n`));
  const stderr = io.stderr ?? ((line) => process.stderr.write(`${line}\n`));
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (error) {
    stderr(error.message);
    return 2;
  }
  if (parsed.help) {
    for (const line of usage()) stdout(line);
    return 0;
  }
  if (!parsed.report) {
    stderr('Nothing to do: pass --report or --help.');
    return 2;
  }
  try {
    const thresholds = parsed.thresholds === undefined
      ? null
      : readBoundedJsonFile(resolve(parsed.thresholds), 'thresholds');
    const manifest = parsed.manifest === undefined
      ? null
      : readBoundedJsonFile(resolve(parsed.manifest), 'manifest');
    const report = runReport({
      corpusPath: parsed.corpus === undefined ? SHIPPED_CORPUS : resolve(parsed.corpus),
      queriesPath: parsed.queries === undefined ? null : resolve(parsed.queries),
      seed: parsed.seed ?? 7,
      iterations: parsed.iterations ?? DEFAULT_ITERATIONS,
      thresholds,
      manifest,
      store: parsed.storeRoot === undefined
        ? null
        : { mode: 'temp', root: resolve(parsed.storeRoot), consent: true },
      limits: {
        maxDocuments: parsed.maxDocuments ?? DEFAULT_LIMITS.maxDocuments,
        maxQueries: parsed.maxQueries ?? DEFAULT_LIMITS.maxQueries,
        topK: parsed.topK ?? DEFAULT_LIMITS.topK,
      },
    });
    stdout(JSON.stringify(report, null, 2));
    return exitCodeFor(report);
  } catch (error) {
    stderr(String(error.message ?? error).slice(0, MAX_FAILURE_CHARS));
    return 2;
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
