import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createMemoryCache, MemoryCacheError } from '../src/cache.mjs';

const UNICODE_TEXT = 'Xin chào thế giới 日本語 — café';

const ctx = (over = {}) => ({
  workspaceId: 'ws1',
  browserInstanceId: 'br1',
  originScope: 'https://example.com',
  grantId: 'g1',
  grantEpoch: 1,
  ...over,
});

const cap = (over = {}) => ({
  captureId: 'c1',
  text: 'hello',
  sourceUrl: 'https://example.com/page',
  observedAt: 1700000000000,
  revision: 'rev-1',
  coverage: 'completeWithinScope',
  extractionScope: 'main-frame loaded text',
  ...over,
});

const make = (over = {}) => createMemoryCache({ enabled: true, ...over });

const codeOf = (code) => (error) => error instanceof MemoryCacheError && error.code === code;

test('disabled by default returns no storage results', () => {
  const cache = createMemoryCache();
  const context = ctx();
  assert.deepEqual(cache.put(context, cap()), { stored: false, reason: 'disabled' });
  assert.equal(cache.get(context, 'c1'), null);
  assert.equal(cache.delete(context, 'c1'), false);
  assert.equal(cache.clear(context), 0);
  assert.deepEqual(cache.stats(context), { enabled: false, entries: 0, bytes: 0 });
});

test('enabled cache round-trips capture exactly', () => {
  const cache = make();
  const context = ctx();
  const capture = cap({ text: UNICODE_TEXT });
  assert.deepEqual(cache.put(context, capture), { stored: true, captureId: 'c1' });
  const got = cache.get(context, 'c1');
  assert.deepEqual(got, capture);
  assert.ok(Buffer.from(got.text, 'utf8').equals(Buffer.from(UNICODE_TEXT, 'utf8')));
  assert.deepEqual(cache.stats(context).entries, 1);
  assert.ok(cache.stats(context).bytes > Buffer.byteLength(UNICODE_TEXT, 'utf8'));
});

test('input mutation after put does not change stored capture', () => {
  const cache = make();
  const context = ctx();
  const capture = cap({ text: 'original', revision: 'rev-1' });
  cache.put(context, capture);
  capture.text = 'mutated';
  capture.revision = 'rev-9';
  capture.captureId = 'other';
  capture.observedAt = 1;
  assert.equal(cache.get(context, 'c1').text, 'original');
  assert.equal(cache.get(context, 'c1').revision, 'rev-1');
  assert.equal(cache.get(context, 'c1').observedAt, 1700000000000);
  assert.equal(cache.get(context, 'other'), null);
});

test('result mutation after get does not change stored capture', () => {
  const cache = make();
  const context = ctx();
  cache.put(context, cap({ text: 'original', revision: 'rev-1' }));
  const first = cache.get(context, 'c1');
  first.text = 'mutated';
  first.revision = 'rev-2';
  first.sourceUrl = 'https://evil.example/';
  first.unexpected = true;
  const second = cache.get(context, 'c1');
  assert.equal(second.text, 'original');
  assert.equal(second.revision, 'rev-1');
  assert.equal(second.sourceUrl, 'https://example.com/page');
  assert.equal(second.unexpected, undefined);
});

test('namespace isolates captures per context field', () => {
  const variants = [
    { workspaceId: 'ws2' },
    { browserInstanceId: 'br2' },
    { originScope: 'https://other.example' },
    { grantId: 'g2' },
    { grantEpoch: 2 },
  ];
  for (const over of variants) {
    const primary = ctx();
    const other = ctx(over);
    const cache = make();
    cache.put(primary, cap({ text: 'primary' }));
    assert.equal(cache.get(other, 'c1'), null);
    assert.deepEqual(cache.stats(other), { enabled: true, entries: 0, bytes: 0 });
    assert.equal(cache.delete(other, 'c1'), false);
    assert.equal(cache.clear(other), 0);
    assert.equal(cache.get(primary, 'c1').text, 'primary');
  }
});

test('namespace ids are not joined with collision-prone delimiters', () => {
  const a = ctx({ workspaceId: 'a|b', browserInstanceId: 'c', originScope: 'o', grantId: 'g', grantEpoch: 0 });
  const b = ctx({ workspaceId: 'a', browserInstanceId: 'b|c', originScope: 'o', grantId: 'g', grantEpoch: 0 });
  const c = ctx({ workspaceId: 'a,b', browserInstanceId: 'c', originScope: 'o', grantId: 'g', grantEpoch: 0 });
  const cache = make();
  cache.put(a, cap({ text: 'a' }));
  assert.equal(cache.get(b, 'c1'), null);
  assert.equal(cache.get(c, 'c1'), null);
  assert.equal(cache.stats(b).entries, 0);
  assert.equal(cache.stats(c).entries, 0);
  assert.equal(cache.get(a, 'c1').text, 'a');
});

test('stats are scoped and do not leak other namespaces', () => {
  const cache = make();
  const first = ctx();
  const second = ctx({ grantId: 'g2' });
  cache.put(first, cap({ text: 'one' }));
  cache.put(second, cap({ text: 'two' }));
  const firstStats = cache.stats(first);
  const secondStats = cache.stats(second);
  assert.equal(firstStats.entries, 1);
  assert.equal(secondStats.entries, 1);
  assert.equal(firstStats.bytes, secondStats.bytes);
  cache.clear(first);
  assert.deepEqual(cache.stats(first), { enabled: true, entries: 0, bytes: 0 });
  assert.equal(cache.stats(second).entries, 1);
});

test('namespace overhead contributes to accounted bytes', () => {
  const small = make();
  const large = make();
  small.put(ctx({ workspaceId: 'w' }), cap());
  large.put(ctx({ workspaceId: 'w'.repeat(200) }), cap());
  assert.ok(large.stats(ctx({ workspaceId: 'w'.repeat(200) })).bytes > small.stats(ctx({ workspaceId: 'w' })).bytes);
});

test('byte accounting uses UTF-8 bytes not character count', () => {
  const ascii = make();
  const unicode = make();
  ascii.put(ctx(), cap({ text: 'a' }));
  unicode.put(ctx(), cap({ text: '😀' }));
  const delta = unicode.stats(ctx()).bytes - ascii.stats(ctx()).bytes;
  assert.equal(delta, 3);
});

test('ttl expires exactly at put time plus ttl', () => {
  let clock = 0;
  const cache = make({ ttlMs: 1000, now: () => clock });
  const context = ctx();
  cache.put(context, cap());
  clock = 999;
  assert.notEqual(cache.get(context, 'c1'), null);
  clock = 1000;
  assert.equal(cache.get(context, 'c1'), null);
  assert.deepEqual(cache.stats(context), { enabled: true, entries: 0, bytes: 0 });
});

test('get does not extend ttl', () => {
  let clock = 0;
  const cache = make({ ttlMs: 1000, now: () => clock });
  const context = ctx();
  cache.put(context, cap());
  clock = 900;
  assert.notEqual(cache.get(context, 'c1'), null);
  clock = 1000;
  assert.equal(cache.get(context, 'c1'), null);
});

test('stats purges expired entries without leaking counts', () => {
  let clock = 0;
  const cache = make({ ttlMs: 500, now: () => clock });
  const context = ctx();
  cache.put(context, cap());
  clock = 500;
  assert.deepEqual(cache.stats(context), { enabled: true, entries: 0, bytes: 0 });
});

test('lru evicts least recently used entry by max entries', () => {
  const cache = make({ maxEntries: 2 });
  const context = ctx();
  cache.put(context, cap({ captureId: 'c1', text: 'one' }));
  cache.put(context, cap({ captureId: 'c2', text: 'two' }));
  assert.notEqual(cache.get(context, 'c1'), null);
  cache.put(context, cap({ captureId: 'c3', text: 'three' }));
  assert.equal(cache.get(context, 'c2'), null);
  assert.notEqual(cache.get(context, 'c1'), null);
  assert.notEqual(cache.get(context, 'c3'), null);
  assert.equal(cache.stats(context).entries, 2);
});

test('lru is global across namespaces under byte quota', () => {
  const cache = make({ maxBytes: 700 });
  const first = ctx({ grantId: 'g1' });
  const second = ctx({ grantId: 'g2' });
  cache.put(first, cap({ captureId: 'c1', text: 'a'.repeat(250) }));
  const single = cache.stats(first).bytes;
  assert.ok(single > 0 && single < 700);
  cache.put(second, cap({ captureId: 'c2', text: 'b'.repeat(250) }));
  assert.deepEqual(cache.stats(first), { enabled: true, entries: 0, bytes: 0 });
  assert.equal(cache.get(first, 'c1'), null);
  assert.equal(cache.stats(second).entries, 1);
  assert.equal(cache.get(second, 'c2').text, 'b'.repeat(250));
});

test('entry size limit rejects before evicting prior state', () => {
  const cache = make({ maxEntryBytes: 400 });
  const context = ctx();
  cache.put(context, cap({ text: 'kept' }));
  const before = cache.stats(context);
  assert.throws(
    () => cache.put(context, cap({ captureId: 'c2', text: 'x'.repeat(600) })),
    codeOf('E_CACHE_ENTRY_TOO_LARGE'),
  );
  assert.deepEqual(cache.stats(context), before);
  assert.equal(cache.get(context, 'c1').text, 'kept');
  assert.equal(cache.get(context, 'c2'), null);
});

test('oversize replacement leaves the previous capture intact', () => {
  const cache = make({ maxEntryBytes: 400 });
  const context = ctx();
  cache.put(context, cap({ text: 'kept' }));
  const before = cache.stats(context);
  assert.throws(
    () => cache.put(context, cap({ text: 'y'.repeat(600) })),
    codeOf('E_CACHE_ENTRY_TOO_LARGE'),
  );
  assert.deepEqual(cache.stats(context), before);
  assert.equal(cache.get(context, 'c1').text, 'kept');
});

test('duplicate capture id replaces in place without double counting', () => {
  const cache = make();
  const context = ctx();
  cache.put(context, cap({ text: 'first' }));
  const firstBytes = cache.stats(context).bytes;
  cache.put(context, cap({ text: 'second-longer' }));
  const secondStats = cache.stats(context);
  assert.equal(secondStats.entries, 1);
  assert.ok(secondStats.bytes > firstBytes);
  assert.equal(cache.get(context, 'c1').text, 'second-longer');
});

test('invalid put is atomic and leaves cache unchanged', () => {
  const cache = make();
  const context = ctx();
  cache.put(context, cap({ text: 'kept' }));
  const before = cache.stats(context);
  assert.throws(() => cache.put(context, cap({ coverage: 'full' })), codeOf('E_BAD_ARGS'));
  assert.throws(() => cache.put(context, cap({ observedAt: Number.NaN })), codeOf('E_BAD_ARGS'));
  assert.throws(() => cache.put(context, cap({ sourceUrl: 'https://user:pass@example.com/x' })), codeOf('E_BAD_ARGS'));
  assert.deepEqual(cache.stats(context), before);
  assert.equal(cache.get(context, 'c1').text, 'kept');
});

test('clear and delete stay scoped to the context', () => {
  const cache = make();
  const first = ctx();
  const second = ctx({ grantEpoch: 3 });
  cache.put(first, cap({ captureId: 'c1' }));
  cache.put(first, cap({ captureId: 'c2' }));
  cache.put(second, cap({ captureId: 'c1' }));
  assert.equal(cache.delete(first, 'c1'), true);
  assert.equal(cache.delete(first, 'c1'), false);
  assert.equal(cache.get(second, 'c1').captureId, 'c1');
  assert.equal(cache.clear(first), 1);
  assert.deepEqual(cache.stats(first), { enabled: true, entries: 0, bytes: 0 });
  assert.equal(cache.stats(second).entries, 1);
});

test('invalid options fail explicitly', () => {
  assert.throws(() => createMemoryCache(null), codeOf('E_BAD_ARGS'));
  assert.throws(() => createMemoryCache([]), codeOf('E_BAD_ARGS'));
  assert.throws(() => createMemoryCache({ enabled: 'yes' }), codeOf('E_BAD_ARGS'));
  assert.throws(() => createMemoryCache({ maxEntries: 0 }), codeOf('E_BAD_ARGS'));
  assert.throws(() => createMemoryCache({ maxBytes: -1 }), codeOf('E_BAD_ARGS'));
  assert.throws(() => createMemoryCache({ maxEntryBytes: 1.5 }), codeOf('E_BAD_ARGS'));
  assert.throws(() => createMemoryCache({ ttlMs: 0 }), codeOf('E_BAD_ARGS'));
  assert.throws(() => createMemoryCache({ now: 123 }), codeOf('E_BAD_ARGS'));
});

test('invalid contexts are rejected before lookup', () => {
  const cache = make();
  const bad = [
    null,
    undefined,
    [],
    'ctx',
    ctx({ workspaceId: '' }),
    ctx({ workspaceId: 7 }),
    ctx({ browserInstanceId: '   ' }),
    ctx({ originScope: 'x'.repeat(257) }),
    ctx({ grantId: null }),
    ctx({ grantEpoch: -1 }),
    ctx({ grantEpoch: 1.5 }),
    ctx({ grantEpoch: '1' }),
    ctx({ grantEpoch: Number.MAX_SAFE_INTEGER + 2 }),
  ];
  for (const context of bad) {
    assert.throws(() => cache.put(context, cap()), codeOf('E_BAD_ARGS'));
    assert.throws(() => cache.get(context, 'c1'), codeOf('E_BAD_ARGS'));
    assert.throws(() => cache.delete(context, 'c1'), codeOf('E_BAD_ARGS'));
    assert.throws(() => cache.clear(context), codeOf('E_BAD_ARGS'));
    assert.throws(() => cache.stats(context), codeOf('E_BAD_ARGS'));
  }
});

test('invalid capture shapes are rejected', () => {
  const cache = make();
  const context = ctx();
  const bad = [
    null,
    undefined,
    [],
    'capture',
    cap({ captureId: '' }),
    cap({ captureId: 5 }),
    cap({ captureId: 'x'.repeat(257) }),
    cap({ text: 5 }),
    cap({ text: undefined }),
    cap({ sourceUrl: 'not a url' }),
    cap({ sourceUrl: 'https://user:secret@example.com/x' }),
    cap({ sourceUrl: 7 }),
    cap({ observedAt: '1700000000000' }),
    cap({ observedAt: Number.POSITIVE_INFINITY }),
    cap({ observedAt: -1 }),
    cap({ revision: '' }),
    cap({ revision: 'x'.repeat(257) }),
    cap({ coverage: 'full' }),
    cap({ extractionScope: '' }),
    cap({ extractionScope: 'x'.repeat(1025) }),
    cap({ cookies: 'session=abc' }),
    cap({ token: 'secret-token' }),
    cap({ formValue: 'typed-password' }),
    cap({ nested: { safe: true } }),
  ];
  for (const capture of bad) {
    assert.throws(() => cache.put(context, capture), codeOf('E_BAD_ARGS'));
  }
  assert.deepEqual(cache.stats(context), { enabled: true, entries: 0, bytes: 0 });
});

test('captures with more than the seven documented fields are rejected not stripped', () => {
  const cache = make();
  const context = ctx();
  const capture = cap();
  capture.extra = 'keep-or-reject';
  assert.throws(() => cache.put(context, capture), codeOf('E_BAD_ARGS'));
  assert.deepEqual(cache.stats(context), { enabled: true, entries: 0, bytes: 0 });
  const symbolKeyed = cap();
  symbolKeyed[Symbol('secret')] = 'value';
  assert.throws(() => cache.put(context, symbolKeyed), codeOf('E_BAD_ARGS'));
  const missing = cap();
  delete missing.revision;
  assert.throws(() => cache.put(context, missing), codeOf('E_BAD_ARGS'));
});

test('accessor fields are rejected without executing the getter', () => {
  const cache = make();
  const context = ctx();
  let executed = false;
  const capture = cap();
  Object.defineProperty(capture, 'text', {
    get: () => {
      executed = true;
      return 'leaked';
    },
    enumerable: true,
    configurable: true,
  });
  assert.throws(() => cache.put(context, capture), codeOf('E_BAD_ARGS'));
  assert.equal(executed, false);
  const nestedAccessor = cap();
  Object.defineProperty(nestedAccessor, 'cookies', {
    get: () => {
      executed = true;
      return 'session';
    },
    enumerable: true,
    configurable: true,
  });
  assert.throws(() => cache.put(context, nestedAccessor), codeOf('E_BAD_ARGS'));
  assert.equal(executed, false);
});

test('unknown cyclic metadata is rejected without traversal', () => {
  const cache = make();
  const context = ctx();
  const cyclic = cap();
  cyclic.extra = {};
  cyclic.extra.self = cyclic.extra;
  assert.throws(() => cache.put(context, cyclic), codeOf('E_BAD_ARGS'));
  assert.deepEqual(cache.stats(context), { enabled: true, entries: 0, bytes: 0 });
});

test('unknown property rejection does not echo adversarial keys or values', () => {
  const cache = make();
  const context = ctx();
  const secretKey = `cookie_token_${'s'.repeat(400)}`;
  const bad = cap();
  bad[secretKey] = 'session=super-secret-token';
  assert.throws(
    () => cache.put(context, bad),
    (error) => {
      assert.equal(error.code, 'E_BAD_ARGS');
      assert.ok(!error.message.includes('cookie_token'));
      assert.ok(!error.message.includes('super-secret-token'));
      assert.ok(!error.message.includes('s'.repeat(32)));
      assert.ok(error.message.length <= 80);
      return true;
    },
  );
  assert.equal(cache.stats(context).entries, 0);
});

test('invalid clock values fail explicitly at put read and stats', () => {
  const invalidClocks = [() => Number.NaN, () => undefined, () => '1700000000000', () => Number.POSITIVE_INFINITY, () => -1, () => 1.5, () => Number.MAX_SAFE_INTEGER + 2];
  for (const now of invalidClocks) {
    const cache = make({ now });
    const context = ctx();
    assert.throws(() => cache.put(context, cap()), codeOf('E_BAD_ARGS'));
    assert.throws(() => cache.get(context, 'c1'), codeOf('E_BAD_ARGS'));
    assert.throws(() => cache.delete(context, 'c1'), codeOf('E_BAD_ARGS'));
    assert.throws(() => cache.clear(context), codeOf('E_BAD_ARGS'));
    assert.throws(() => cache.stats(context), codeOf('E_BAD_ARGS'));
  }
});

test('invalid clock cannot evict or replace a prior good entry', () => {
  let clock = 0;
  const cache = make({ now: () => clock });
  const context = ctx();
  cache.put(context, cap({ text: 'kept' }));
  const before = cache.stats(context);
  clock = Number.NaN;
  assert.throws(() => cache.put(context, cap({ text: 'new' })), codeOf('E_BAD_ARGS'));
  assert.throws(() => cache.get(context, 'c1'), codeOf('E_BAD_ARGS'));
  assert.throws(() => cache.stats(context), codeOf('E_BAD_ARGS'));
  assert.throws(() => cache.delete(context, 'c1'), codeOf('E_BAD_ARGS'));
  assert.throws(() => cache.clear(context), codeOf('E_BAD_ARGS'));
  clock = 0;
  assert.deepEqual(cache.stats(context), before);
  assert.equal(cache.get(context, 'c1').text, 'kept');
});

test('disabled cache never invokes the clock', () => {
  let calls = 0;
  const cache = createMemoryCache({ enabled: false, now: () => { calls += 1; return 0; } });
  const context = ctx();
  assert.deepEqual(cache.put(context, cap()), { stored: false, reason: 'disabled' });
  assert.equal(cache.get(context, 'c1'), null);
  assert.equal(cache.delete(context, 'c1'), false);
  assert.equal(cache.clear(context), 0);
  assert.deepEqual(cache.stats(context), { enabled: false, entries: 0, bytes: 0 });
  assert.equal(calls, 0);
});

test('entry exactly at the inclusive entry byte quota is stored', () => {
  const probe = make();
  const context = ctx();
  probe.put(context, cap({ text: 'q' }));
  const exact = probe.stats(context).bytes;
  const cache = make({ maxEntryBytes: exact });
  assert.deepEqual(cache.put(context, cap({ text: 'q' })), { stored: true, captureId: 'c1' });
  assert.equal(cache.stats(context).bytes, exact);
});

test('entry one byte over the quota is rejected', () => {
  const probe = make();
  const context = ctx();
  probe.put(context, cap({ text: 'q' }));
  const exact = probe.stats(context).bytes;
  const cache = make({ maxEntryBytes: exact - 1 });
  assert.throws(() => cache.put(context, cap({ text: 'q' })), codeOf('E_CACHE_ENTRY_TOO_LARGE'));
  assert.deepEqual(cache.stats(context), { enabled: true, entries: 0, bytes: 0 });
});

test('replacement resets ttl from the new put time', () => {
  let clock = 0;
  const cache = make({ ttlMs: 1000, now: () => clock });
  const context = ctx();
  cache.put(context, cap({ text: 'first' }));
  clock = 800;
  cache.put(context, cap({ text: 'second' }));
  clock = 1500;
  assert.equal(cache.get(context, 'c1').text, 'second');
  clock = 1800;
  assert.equal(cache.get(context, 'c1'), null);
});

test('invalid capture id on read is rejected', () => {
  const cache = make();
  const context = ctx();
  for (const id of ['', 5, null, 'x'.repeat(257)]) {
    assert.throws(() => cache.get(context, id), codeOf('E_BAD_ARGS'));
    assert.throws(() => cache.delete(context, id), codeOf('E_BAD_ARGS'));
  }
});

test('error messages never echo source url or text', () => {
  const cache = make({ maxEntryBytes: 400 });
  const context = ctx();
  const secretText = 'super-secret-body-token';
  assert.throws(
    () => cache.put(context, cap({ text: secretText.repeat(100) })),
    (error) => {
      assert.equal(error.code, 'E_CACHE_ENTRY_TOO_LARGE');
      assert.ok(!error.message.includes(secretText));
      return true;
    },
  );
  const secretUrl = 'https://user:supersecret@example.com/path?token=abc123';
  assert.throws(
    () => cache.put(context, cap({ sourceUrl: secretUrl })),
    (error) => {
      assert.equal(error.code, 'E_BAD_ARGS');
      assert.ok(!error.message.includes('supersecret'));
      assert.ok(!error.message.includes('abc123'));
      return true;
    },
  );
});

test('stored bytes match the serialized utf-8 capture plus namespace overhead', () => {
  const cache = make();
  const context = ctx();
  const capture = cap({ text: UNICODE_TEXT });
  cache.put(context, capture);
  const namespaceBytes = Buffer.byteLength(JSON.stringify(['namespace', 'ws1', 'br1', 'https://example.com', 'g1', 1]), 'utf8');
  assert.equal(cache.stats(context).bytes, Buffer.byteLength(JSON.stringify(capture), 'utf8') + namespaceBytes);
});

test('expired entries release quota for new writes', () => {
  let clock = 0;
  const cache = make({ ttlMs: 100, maxEntries: 1, now: () => clock });
  const context = ctx();
  cache.put(context, cap({ captureId: 'c1' }));
  clock = 100;
  assert.deepEqual(cache.put(context, cap({ captureId: 'c2' })), { stored: true, captureId: 'c2' });
  assert.equal(cache.stats(context).entries, 1);
  assert.equal(cache.get(context, 'c2').captureId, 'c2');
});

test('eviction returns accounted bytes to zero', () => {
  const cache = make({ maxEntries: 1 });
  const context = ctx();
  cache.put(context, cap({ captureId: 'c1', text: 'a'.repeat(100) }));
  assert.ok(cache.stats(context).bytes > 0);
  cache.put(context, cap({ captureId: 'c2' }));
  assert.equal(cache.stats(context).entries, 1);
  cache.clear(context);
  assert.deepEqual(cache.stats(context), { enabled: true, entries: 0, bytes: 0 });
});

test('entry larger than the global byte budget is rejected', () => {
  const cache = make({ maxBytes: 300 });
  const context = ctx();
  assert.throws(
    () => cache.put(context, cap({ text: 'z'.repeat(400) })),
    codeOf('E_CACHE_ENTRY_TOO_LARGE'),
  );
  assert.deepEqual(cache.stats(context), { enabled: true, entries: 0, bytes: 0 });
});

test('disabled cache does not retain data across calls', () => {
  const cache = createMemoryCache({ enabled: false });
  const context = ctx();
  assert.equal(cache.put(context, cap()).stored, false);
  assert.equal(cache.put(context, cap()).stored, false);
  assert.deepEqual(cache.stats(context), { enabled: false, entries: 0, bytes: 0 });
});

test('operations are synchronous', () => {
  const cache = make();
  const context = ctx();
  const putResult = cache.put(context, cap());
  assert.ok(!(putResult instanceof Promise));
  assert.ok(!(cache.get(context, 'c1') instanceof Promise));
  assert.ok(!(cache.stats(context) instanceof Promise));
});

test('module performs no import-time io and has no timers or storage access', async () => {
  const source = await readFile(new URL('../src/cache.mjs', import.meta.url), 'utf8');
  for (const token of ['node:fs', 'node:net', 'node:http', 'child_process', 'setTimeout', 'setInterval', 'indexedDB', 'localStorage', 'fetch(']) {
    assert.ok(!source.includes(token), `unexpected token ${token}`);
  }
});
