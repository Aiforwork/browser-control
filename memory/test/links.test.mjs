import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import { MemoryError } from '../src/errors.mjs';
import { LINK_EXTRACTOR_VERSION, extractLinks } from '../src/links.mjs';
import * as linksModule from '../src/links.mjs';
import { forgetCapture, pruneExpired, revokeGrant } from '../src/privacy.mjs';
import { openStore } from '../src/store.mjs';

const SOURCE = 'https://example.com/docs/page.html';
const NOW = () => 1700000000000;
const BASE = {
  text: '',
  sourceUrl: SOURCE,
  grantId: 'grant-1',
  captureId: 'capture-1',
  revisionId: 'revision-1',
};
const RECORD_KEYS = [
  'anchorText',
  'captureId',
  'endOffset',
  'extractorVersion',
  'grantId',
  'kind',
  'linkId',
  'observedAt',
  'offsetUnit',
  'sourceRevisionId',
  'startOffset',
  'targetOrigin',
  'targetUrl',
];
const KINDS = ['markdown', 'autolink', 'bare-url'];

const sha256 = (value) => createHash('sha256').update(value, 'utf8').digest('hex');
const codeOf = (code) => (error) => error instanceof Error && error.code === code;

function call(overrides = {}) {
  return extractLinks({ ...BASE, now: NOW, ...overrides });
}

function assertLinks(text, links, expected = {}) {
  const sourceUrl = expected.sourceUrl ?? SOURCE;
  const grantId = expected.grantId ?? BASE.grantId;
  const captureId = expected.captureId ?? BASE.captureId;
  const revisionId = expected.revisionId ?? BASE.revisionId;
  const observedAt = expected.observedAt ?? 1700000000000;

  assert.ok(Array.isArray(links));
  assert.ok(Object.isFrozen(links));

  let previous = -1;
  const ids = new Set();
  for (const link of links) {
    assert.deepEqual(Object.keys(link).sort(), RECORD_KEYS);
    assert.ok(Object.isFrozen(link));
    assert.equal(link.grantId, grantId);
    assert.equal(link.captureId, captureId);
    assert.equal(link.sourceRevisionId, revisionId);
    assert.equal(link.offsetUnit, 'utf16-code-unit');
    assert.equal(link.extractorVersion, LINK_EXTRACTOR_VERSION);
    assert.equal(link.observedAt, observedAt);
    assert.ok(KINDS.includes(link.kind));
    assert.ok(Number.isSafeInteger(link.startOffset));
    assert.ok(Number.isSafeInteger(link.endOffset));
    assert.ok(link.startOffset >= 0);
    assert.ok(link.endOffset > link.startOffset);
    assert.ok(link.endOffset <= text.length);
    assert.ok(link.startOffset >= previous);
    previous = link.startOffset;
    const literal = text.slice(link.startOffset, link.endOffset);
    assert.ok(literal.length > 0);
    if (link.kind === 'markdown') assert.ok(literal.startsWith('[') && literal.endsWith(')'));
    if (link.kind === 'autolink') assert.ok(literal.startsWith('<') && literal.endsWith('>'));
    if (link.kind === 'bare-url') assert.equal(literal, link.anchorText);
    assert.ok(link.anchorText.length > 0);
    assert.ok(link.targetUrl.startsWith('http://') || link.targetUrl.startsWith('https://'));
    assert.ok(link.targetUrl.includes('#') === false);
    assert.ok(link.targetUrl.includes('?') === false);
    assert.equal(new URL(link.targetUrl).origin, link.targetOrigin);
    assert.match(link.linkId, /^l_[0-9a-f]{64}$/);
    const expectedId = `l_${sha256(JSON.stringify([
      link.grantId,
      link.sourceRevisionId,
      link.targetUrl,
      link.startOffset,
      link.endOffset,
    ]))}`;
    assert.equal(link.linkId, expectedId);
    assert.ok(!ids.has(link.linkId));
    ids.add(link.linkId);
    assert.ok(!('rawText' in link));
    assert.ok(!('text' in link));
  }
  assert.equal(sourceUrl, expected.sourceUrl ?? SOURCE);
  return links;
}

test('empty input yields an empty frozen result and reads the clock once', () => {
  let reads = 0;
  const links = extractLinks({
    ...BASE,
    now: () => {
      reads += 1;
      return 7;
    },
  });
  assert.deepEqual(links, []);
  assert.ok(Object.isFrozen(links));
  assert.equal(reads, 1);
  assert.deepEqual(assertLinks('', call()), []);
});

test('markdown links keep the literal label and the whole markup span', () => {
  const text = 'Đọc [hướng dẫn](./vi/h%C6%B0%E1%BB%9Bng-d%E1%BA%ABn.html) và [docs](./docs/intro).';
  const links = assertLinks(text, call({ text }));
  assert.equal(links.length, 2);
  assert.equal(links[0].kind, 'markdown');
  assert.equal(links[0].anchorText, 'hướng dẫn');
  assert.equal(links[0].targetUrl, 'https://example.com/docs/vi/h%C6%B0%E1%BB%9Bng-d%E1%BA%ABn.html');
  assert.equal(links[0].targetOrigin, 'https://example.com');
  assert.equal(text.slice(links[0].startOffset, links[0].endOffset), '[hướng dẫn](./vi/h%C6%B0%E1%BB%9Bng-d%E1%BA%ABn.html)');
  assert.equal(links[1].anchorText, 'docs');
  assert.equal(links[1].targetUrl, 'https://example.com/docs/docs/intro');
  assert.equal(text.slice(links[1].startOffset, links[1].endOffset), '[docs](./docs/intro)');
});

test('relative references resolve against the source url', () => {
  const text = [
    '[up](../x/y)',
    '[root](/z)',
    '[proto](//cdn.example.com/q)',
    '[dot](./next.html)',
  ].join(' ');
  const links = assertLinks(text, call({ text }));
  assert.deepEqual(
    links.map((link) => link.targetUrl),
    [
      'https://example.com/x/y',
      'https://example.com/z',
      'https://cdn.example.com/q',
      'https://example.com/docs/next.html',
    ],
  );
});

test('fragment-only and fragment stripping produce self edges without following them', () => {
  const text = '[top](#section) [same](./page.html#part)';
  const links = assertLinks(text, call({ text }));
  assert.equal(links.length, 2);
  assert.equal(links[0].targetUrl, SOURCE);
  assert.equal(links[0].targetOrigin, 'https://example.com');
  assert.equal(text.slice(links[0].startOffset, links[0].endOffset), '[top](#section)');
  assert.equal(links[1].targetUrl, 'https://example.com/docs/page.html');
  assert.equal(text.slice(links[1].startOffset, links[1].endOffset), '[same](./page.html#part)');
});

test('angle autolinks and bare urls are recognized literally', () => {
  const text = 'See <https://example.com/x> and (visit https://example.com/a(b) plus https://example.com/c).';
  const links = assertLinks(text, call({ text }));
  assert.equal(links.length, 3);
  assert.equal(links[0].kind, 'autolink');
  assert.equal(links[0].anchorText, 'https://example.com/x');
  assert.equal(text.slice(links[0].startOffset, links[0].endOffset), '<https://example.com/x>');
  assert.equal(links[1].kind, 'bare-url');
  assert.equal(links[1].targetUrl, 'https://example.com/a(b)');
  assert.equal(links[2].kind, 'bare-url');
  assert.equal(links[2].anchorText, 'https://example.com/c');
  assert.equal(text.slice(links[2].startOffset, links[2].endOffset), 'https://example.com/c');
});

test('bare urls never double count inside markdown or autolinks', () => {
  const text = '[https://a.example/x](https://b.example/y) <https://c.example/z>';
  const links = assertLinks(text, call({ text }));
  assert.equal(links.length, 2);
  assert.deepEqual(links.map((link) => link.kind), ['markdown', 'autolink']);
  assert.deepEqual(links.map((link) => link.targetUrl), ['https://b.example/y', 'https://c.example/z']);
});

test('unsupported protocols and query secrets are rejected without echo', () => {
  const text = [
    '[q](https://example.com/p?token=CANARY123)',
    '[js](javascript:alert(1))',
    '[data](data:text/html,CANARY123)',
    '[file](file:///etc/passwd)',
    '[chrome](chrome://settings)',
    '[mail](mailto:a@example.com)',
    '[empty](https://example.com/p?)',
    'https://example.com/raw?token=CANARY123',
    '[ok](https://example.com/ok)',
  ].join(' ');
  const links = assertLinks(text, call({ text }));
  assert.equal(links.length, 1);
  assert.equal(links[0].targetUrl, 'https://example.com/ok');
  assert.ok(!JSON.stringify(links).includes('CANARY123'));
  assert.ok(!JSON.stringify(links).includes('javascript'));
});

test('userinfo in a reference is rejected', () => {
  const text = '[u](https://user:pass@example.com/x) <https://user@example.com/y>';
  const links = assertLinks(text, call({ text }));
  assert.deepEqual(links, []);
});

test('repeated urls keep distinct offsets, stable ids and unique records', () => {
  const text = '[x](https://example.com/same) then https://example.com/same';
  const links = assertLinks(text, call({ text }));
  assert.equal(links.length, 2);
  assert.notEqual(links[0].linkId, links[1].linkId);
  assert.equal(links[0].targetUrl, links[1].targetUrl);
  assert.ok(links[0].startOffset < links[1].startOffset);
  assert.equal(new Set(links.map((link) => link.linkId)).size, links.length);
});

test('links to the same target from different revisions are isolated', () => {
  const text = '[x](https://example.com/x)';
  const first = assertLinks(text, call({ text }), { revisionId: 'revision-1' });
  const second = assertLinks(text, call({ text, revisionId: 'revision-2' }), { revisionId: 'revision-2' });
  assert.equal(first.length, 1);
  assert.equal(second.length, 1);
  assert.notEqual(first[0].linkId, second[0].linkId);
  assert.equal(second[0].sourceRevisionId, 'revision-2');
  assert.equal(first[0].linkId, assertLinks(text, call({ text }))[0].linkId);
});

test('source changes re-resolve relative targets and identifiers', () => {
  const text = '[x](child)';
  const first = assertLinks(text, call({ text }));
  const second = assertLinks(text, call({ text, sourceUrl: 'https://other.example/d/e/' }), {
    sourceUrl: 'https://other.example/d/e/',
  });
  assert.equal(first[0].targetUrl, 'https://example.com/docs/child');
  assert.equal(second[0].targetUrl, 'https://other.example/d/e/child');
  assert.notEqual(first[0].linkId, second[0].linkId);
});

test('zero-width and unicode text keeps exact utf16 offsets', () => {
  const text = '😀 Đọc [tài liệu](./vi/t%C3%A0i.html) nhé 😀.';
  const links = assertLinks(text, call({ text }));
  assert.equal(links.length, 1);
  assert.equal(links[0].startOffset, text.indexOf('['));
  assert.equal(links[0].endOffset, text.indexOf(')') + 1);
  assert.equal(text.slice(links[0].startOffset, links[0].endOffset), '[tài liệu](./vi/t%C3%A0i.html)');
  assert.equal(links[0].anchorText, 'tài liệu');
  assert.equal(links[0].targetUrl, 'https://example.com/docs/vi/t%C3%A0i.html');
});

test('no inferred edges: prose without literal links yields nothing', () => {
  const text = 'Trang chủ, tài liệu và liên hệ. See the docs and the homepage. [label without target]';
  const links = assertLinks(text, call({ text }));
  assert.deepEqual(links, []);
});

test('malformed markdown keeps only honest literal evidence', () => {
  const text = '[a](https://example.com/open [b] (space) [ok](https://example.com/ok)';
  const links = assertLinks(text, call({ text }));
  assert.deepEqual(links.map((link) => link.kind), ['bare-url', 'markdown']);
  assert.equal(links[0].anchorText, 'https://example.com/open');
  assert.equal(text.slice(links[0].startOffset, links[0].endOffset), 'https://example.com/open');
  assert.equal(links[1].targetUrl, 'https://example.com/ok');
  const trailing = assertLinks('[a](https://example.com/x', call({ text: '[a](https://example.com/x' }));
  assert.deepEqual(trailing.map((link) => link.kind), ['bare-url']);
  assert.equal(trailing[0].anchorText, 'https://example.com/x');
  const whitespace = assertLinks('[a](https://example.com/a b)', call({ text: '[a](https://example.com/a b)' }));
  assert.deepEqual(whitespace.map((link) => link.kind), ['bare-url']);
  assert.equal(whitespace[0].targetUrl, 'https://example.com/a');
});

test('balanced parentheses in markdown targets are preserved', () => {
  const text = '[wiki](https://en.wikipedia.org/wiki/Function_(mathematics))';
  const links = assertLinks(text, call({ text }));
  assert.equal(links.length, 1);
  assert.equal(links[0].targetUrl, 'https://en.wikipedia.org/wiki/Function_(mathematics)');
  assert.equal(text.slice(links[0].startOffset, links[0].endOffset), text);
});

test('results are frozen copies and deterministic across calls', () => {
  const text = 'a [x](https://example.com/x) b <https://example.com/y> c https://example.com/z';
  const first = assertLinks(text, call({ text }));
  const second = call({ text });
  assert.deepEqual(first, second);
  assert.notEqual(first, second);
  assert.notEqual(first[0], second[0]);
  assert.throws(() => {
    first[0].targetUrl = 'https://evil.example/';
  }, TypeError);
  assert.throws(() => {
    first.push(first[0]);
  }, TypeError);
  assert.throws(() => {
    first[0].linkId = 'l_x';
  }, TypeError);
});

test('clock is read once per call and validated', () => {
  let reads = 0;
  const links = extractLinks({
    ...BASE,
    text: '[x](https://example.com/x)',
    now: () => {
      reads += 1;
      return 42;
    },
  });
  assert.equal(reads, 1);
  assert.equal(links[0].observedAt, 42);

  for (const value of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 2, '5', null]) {
    assert.throws(() => call({ text: '[x](https://example.com/x)', now: () => value }), codeOf('E_BAD_ARGS'));
  }
  assert.throws(
    () => call({ text: '[x](https://example.com/x)', now: () => { throw new Error('clock down'); } }),
    codeOf('E_BAD_ARGS'),
  );
  assert.throws(() => call({ now: 42 }), codeOf('E_BAD_ARGS'));
});

test('default clock produces a non-negative safe integer', () => {
  const before = Date.now();
  const links = extractLinks({ ...BASE, text: '[x](https://example.com/x)' });
  const after = Date.now();
  assert.ok(links[0].observedAt >= before);
  assert.ok(links[0].observedAt <= after);
  assert.ok(Number.isSafeInteger(links[0].observedAt));
});

test('input must be a plain object with exact own data fields', () => {
  for (const value of [undefined, null, 42, 'x', true, [], () => {}, Object.create({ text: 'x' })]) {
    assert.throws(() => extractLinks(value), codeOf('E_BAD_ARGS'));
  }

  let touched = 0;
  const accessor = { ...BASE, now: NOW };
  Object.defineProperty(accessor, 'text', {
    enumerable: true,
    get() {
      touched += 1;
      return 'x';
    },
  });
  assert.throws(() => extractLinks(accessor), codeOf('E_BAD_ARGS'));
  assert.equal(touched, 0);

  assert.throws(() => extractLinks({ ...BASE, now: NOW, extra: 1 }), codeOf('E_BAD_ARGS'));
  assert.throws(() => extractLinks({ ...BASE, now: NOW, [Symbol('s')]: 1 }), codeOf('E_BAD_ARGS'));
  const missing = { ...BASE, now: NOW };
  delete missing.grantId;
  assert.throws(() => extractLinks(missing), codeOf('E_BAD_ARGS'));
});

test('text must be well formed and bounded by utf8 bytes', () => {
  assert.throws(() => call({ text: '\ud800' }), codeOf('E_BAD_ARGS'));
  assert.throws(() => call({ text: 'a\udc00b' }), codeOf('E_BAD_ARGS'));
  assert.throws(() => call({ text: 42 }), codeOf('E_BAD_ARGS'));
  assert.throws(() => call({ text: 'a'.repeat(262145) }), codeOf('E_ENTRY_TOO_LARGE'));
  assert.throws(() => call({ text: 'ế'.repeat(131072) }), codeOf('E_ENTRY_TOO_LARGE'));
  const exact = 'a'.repeat(262144);
  assert.deepEqual(assertLinks(exact, call({ text: exact })), []);
  assert.equal(call({ text: '😀' }).length, 0);
});

test('ids and source url are bounded and validated', () => {
  for (const field of ['grantId', 'captureId', 'revisionId']) {
    assert.throws(() => call({ [field]: '' }), codeOf('E_BAD_ARGS'));
    assert.throws(() => call({ [field]: 'a'.repeat(257) }), codeOf('E_BAD_ARGS'));
    assert.throws(() => call({ [field]: 42 }), codeOf('E_BAD_ARGS'));
  }
  for (const sourceUrl of [
    'not a url',
    '/relative/page',
    'javascript:alert(1)',
    'file:///tmp/page.html',
    'https://user:pass@example.com/x',
    'https://example.com/x?q=1',
    'https://example.com/x#frag',
    'https://example.com/x?',
    'https://example.com/x#',
    `https://example.com/${'a'.repeat(3000)}`,
  ]) {
    assert.throws(() => call({ sourceUrl }), codeOf('E_BAD_ARGS'));
  }
});

test('error messages never echo secret references', () => {
  const secretUrl = 'https://example.com/x?token=CANARY999';
  assert.throws(
    () => call({ sourceUrl: secretUrl }),
    (error) => {
      assert.equal(error.code, 'E_BAD_ARGS');
      assert.ok(!String(error.message).includes('CANARY999'));
      return true;
    },
  );
});

test('adversarial markdown stays bounded and deterministic', () => {
  const cases = [
    '['.repeat(65536),
    '[a]('.repeat(20000),
    '[a](b'.repeat(20000),
    '<http://'.repeat(20000),
  ];
  for (const text of cases) {
    const started = Date.now();
    const first = call({ text });
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 2000, `scan took ${elapsed}ms`);
    assert.deepEqual(first, call({ text }));
  }
});

test('many valid links stay ordered and complete', () => {
  const parts = [];
  for (let index = 0; index < 1000; index += 1) parts.push(`[l${index}](https://example.com/p/${index})`);
  const text = parts.join(' ');
  const links = assertLinks(text, call({ text }));
  assert.equal(links.length, 1000);
  assert.equal(links[0].targetUrl, 'https://example.com/p/0');
  assert.equal(links[999].targetUrl, 'https://example.com/p/999');
});

test('extraction never performs network access', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = () => {
    calls += 1;
    throw new Error('fetch must not be called');
  };
  try {
    const links = call({ text: '[x](https://example.com/x) https://example.com/y' });
    assert.equal(links.length, 2);
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = original;
  }
});

test('module is synchronous, dependency free and takes no injected store or import io', async () => {
  const links = call({ text: '[x](https://example.com/x)' });
  assert.ok(!(links instanceof Promise));
  assert.equal(extractLinks.indexLinks, undefined);
  assert.equal(extractLinks.listLinks, undefined);
  const source = await readFile(new URL('../src/links.mjs', import.meta.url), 'utf8');
  const imports = [...source.matchAll(/^import\s.+$/gm)].map((match) => match[0]);
  assert.deepEqual(imports, ["import { createHash } from 'node:crypto';"]);
  for (const token of [
    'fetch(',
    'node:fs',
    'node:net',
    'node:http',
    'node:sqlite',
    'child_process',
    'setTimeout',
    'setInterval',
    'indexedDB',
    'localStorage',
  ]) {
    assert.ok(!source.includes(token), `unexpected token ${token}`);
  }
  assert.ok(source.includes('export const LINK_EXTRACTOR_VERSION'));
  assert.ok(source.includes('export function extractLinks'));
});

const STORE_TEXT = 'Đọc [hướng dẫn](https://example.com/a) và https://example.com/b.';
const STORE_TEXT_TWO = 'Xem [khác](https://example.com/c) và https://example.com/d.';

function makeConfig(path, grantOverrides = {}) {
  const grant = {
    grantId: 'grant-1',
    workspaceId: 'ws-1',
    browserInstanceId: 'browser-1',
    originScope: 'https://example.com',
    label: 'links-test',
    allowRead: true,
    allowIngest: true,
    allowExport: true,
    retentionDays: 30,
    maxCaptures: 100,
    maxBytes: 16 * 1024 * 1024,
    expiresAt: null,
    ...grantOverrides,
  };
  return {
    version: 1,
    persistence: {
      enabled: true,
      path,
      allowCustomPath: true,
      plaintextConsent: { accepted: true, version: 1, acceptedAt: 1700000000000 },
      maxStoreBytes: 64 * 1024 * 1024,
    },
    mcp: { grantId: grant.grantId },
    grants: [grant],
  };
}

function cleanupTemp(dir) {
  const root = resolve(tmpdir()) + sep;
  if (resolve(dir).startsWith(root)) rmSync(dir, { recursive: true, force: true });
}

async function withStore(grantOverrides, run) {
  const dir = mkdtempSync(join(tmpdir(), 'wm08-links-'));
  const dbPath = join(dir, 'memory.sqlite3');
  const config = makeConfig(dbPath, grantOverrides);
  let store = null;
  try {
    store = openStore({ config, mode: 'readwrite', create: true, now: NOW });
    return await run({ dir, dbPath, config, store, bound: store.bind('grant-1') });
  } finally {
    try {
      store?.close();
    } catch {}
    cleanupTemp(dir);
  }
}

function ingest(bound, captureId, text, observedAt = 1700000000000) {
  return bound.ingest({
    captureId,
    text,
    sourceUrl: SOURCE,
    observedAt,
    coverage: 'completeWithinScope',
    extractionScope: 'main-frame-loaded-text-prefix:read_text-output',
    extractorVersion: 'wm03-capture-v1',
    provenance: { sourceKind: 'caller-supplied-text' },
  });
}

function requireLinksApi() {
  if (typeof linksModule.indexLinks !== 'function' || typeof linksModule.listLinks !== 'function') {
    assert.fail('links persistence api is missing');
  }
  return { indexLinks: linksModule.indexLinks, listLinks: linksModule.listLinks };
}

test('real store fixture stores raw revision text and verifies', async () => {
  await withStore({}, async ({ store, bound }) => {
    const reader = bound.reader();
    const ingested = ingest(bound, 'capture-1', STORE_TEXT);
    assert.equal(typeof ingested.revisionId, 'string');
    const raw = reader.getRevision(ingested.revisionId);
    assert.equal(raw.text, STORE_TEXT);
    assert.equal(raw.sourceUrl, SOURCE);
    assert.equal(store.verify().ok, true);
  });
});

test('indexLinks projects raw links and listLinks reads the exact records', async () => {
  const { indexLinks, listLinks } = requireLinksApi();
  await withStore({}, async ({ bound }) => {
    const reader = bound.reader();
    const ingested = ingest(bound, 'capture-1', STORE_TEXT);
    const raw = reader.getRevision(ingested.revisionId);
    const internal = bound.internal();
    const projected = extractLinks({
      text: raw.text,
      sourceUrl: raw.sourceUrl,
      grantId: raw.grantId,
      captureId: raw.captureId,
      revisionId: raw.revisionId,
      now: () => raw.observedAt,
    });
    const result = indexLinks(internal, raw.revisionId, { now: raw.observedAt });
    assert.ok(result instanceof Promise === false);
    assert.ok(Object.isFrozen(result));
    assert.deepEqual(Object.keys(result).sort(), ['extractorVersion', 'indexedLinks', 'revisionId']);
    assert.equal(result.revisionId, raw.revisionId);
    assert.equal(result.indexedLinks, projected.length);
    assert.equal(result.extractorVersion, LINK_EXTRACTOR_VERSION);
    const listed = listLinks(reader, raw.revisionId);
    assert.ok(listed instanceof Promise === false);
    assert.ok(Object.isFrozen(listed));
    assert.deepEqual(listed, projected);
    for (const row of listed) assert.ok(Object.isFrozen(row));
    for (const row of projected) {
      assert.deepEqual(Object.keys(row).sort(), RECORD_KEYS);
      assert.equal(row.observedAt, raw.observedAt);
      assert.equal(row.linkId, `l_${sha256(JSON.stringify([
        raw.grantId,
        raw.revisionId,
        row.targetUrl,
        row.startOffset,
        row.endOffset,
      ]))}`);
    }
  });
});

test('repeated index keeps rows stable and preserves other revisions', async () => {
  const { indexLinks, listLinks } = requireLinksApi();
  await withStore({}, async ({ bound }) => {
    const first = ingest(bound, 'capture-1', STORE_TEXT);
    const second = ingest(bound, 'capture-2', STORE_TEXT_TWO);
    const reader = bound.reader();
    const internal = bound.internal();
    const firstRaw = reader.getRevision(first.revisionId);
    const secondRaw = reader.getRevision(second.revisionId);
    const captureBefore = reader.getCapture('capture-1') ?? null;
    indexLinks(internal, first.revisionId, { now: firstRaw.observedAt });
    const firstRows = listLinks(reader, first.revisionId);
    indexLinks(internal, second.revisionId, { now: secondRaw.observedAt });
    const secondRows = listLinks(reader, second.revisionId);
    const originalFetch = globalThis.fetch;
    let fetches = 0;
    globalThis.fetch = () => {
      fetches += 1;
      throw new Error('indexLinks must not fetch');
    };
    try {
      indexLinks(internal, first.revisionId, { now: firstRaw.observedAt });
    } finally {
      globalThis.fetch = originalFetch;
    }
    assert.equal(fetches, 0);
    assert.deepEqual(listLinks(reader, first.revisionId), firstRows);
    assert.deepEqual(listLinks(reader, second.revisionId), secondRows);
    assert.notDeepEqual(firstRows, secondRows);
    assert.equal(reader.getRevision(first.revisionId).text, firstRaw.text);
    assert.equal(reader.getRevision(second.revisionId).text, secondRaw.text);
    assert.deepEqual(reader.getCapture('capture-1'), captureBefore);
  });
});

test('ingest-only grants index without read while readonly stores refuse indexing', async () => {
  const { indexLinks, listLinks } = requireLinksApi();
  await withStore({ allowRead: false, allowIngest: true }, async ({ bound }) => {
    const ingested = ingest(bound, 'capture-1', STORE_TEXT);
    const internal = bound.internal();
    const result = indexLinks(internal, ingested.revisionId, { now: 1700000000000 });
    assert.ok(result instanceof Promise === false);
    assert.ok(Object.isFrozen(result));
    assert.equal(result.indexedLinks, 2);
    assert.throws(() => bound.reader(), codeOf('E_GRANT_DENIED'));
  });
  await withStore({ allowRead: true, allowIngest: true }, async ({ config, store, bound }) => {
    const ingested = ingest(bound, 'capture-1', STORE_TEXT);
    const writerInternal = bound.internal();
    store.close();
    const readonlyStore = openStore({ config, mode: 'readonly', create: false, now: NOW });
    try {
      const readonlyBound = readonlyStore.bind('grant-1');
      assert.throws(
        () => indexLinks(readonlyBound.internal(), ingested.revisionId, { now: 1700000000000 }),
        codeOf('E_READONLY'),
      );
      assert.throws(() => listLinks(readonlyBound.internal(), ingested.revisionId), codeOf('E_BAD_ARGS'));
      assert.throws(() => listLinks(writerInternal, ingested.revisionId), codeOf('E_BAD_ARGS'));
    } finally {
      readonlyStore.close();
    }
  });
});

test('idempotent reindex checks quota once and rolls back on quota failure', async () => {
  const { indexLinks, listLinks } = requireLinksApi();
  await withStore({}, async ({ bound }) => {
    const reader = bound.reader();
    const ingested = ingest(bound, 'capture-1', STORE_TEXT);
    const internal = bound.internal();
    indexLinks(internal, ingested.revisionId, { now: 1700000000000 });
    const before = {
      links: listLinks(reader, ingested.revisionId),
      raw: reader.getRevision(ingested.revisionId),
      capture: reader.getCapture('capture-1'),
    };
    const realCheckQuota = internal.checkQuota;
    let checks = 0;
    const failing = Object.freeze({
      ...internal,
      checkQuota() {
        checks += 1;
        throw new MemoryError('E_QUOTA', 'Store quota check failed.', 'Prune expired data.');
      },
    });
    assert.equal(internal.checkQuota, realCheckQuota);
    assert.throws(
      () => indexLinks(failing, ingested.revisionId, { now: 1700000000000 }),
      codeOf('E_QUOTA'),
    );
    assert.equal(checks, 1);
    assert.deepEqual(listLinks(reader, ingested.revisionId), before.links);
    assert.deepEqual(reader.getRevision(ingested.revisionId), before.raw);
    assert.deepEqual(reader.getCapture('capture-1'), before.capture);
    let normalChecks = 0;
    const counted = Object.freeze({
      ...internal,
      checkQuota() {
        normalChecks += 1;
        realCheckQuota.call(internal);
      },
    });
    indexLinks(counted, ingested.revisionId, { now: 1700000000000 });
    assert.equal(normalChecks, 1);
  });
});
