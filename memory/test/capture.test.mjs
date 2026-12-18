import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createCaptureSession, CaptureError } from '../src/capture.mjs';
import { createMemoryCache } from '../src/cache.mjs';

const ORIGIN = 'http://127.0.0.1:8080';
const CLOCK = 1700000000000;
const TEXT = 'Xin chào thế giới. Bảng dữ liệu: mục một, mục hai. Ký tự bổ sung: \u{1D49C} và \u{10400}.';
const PARTIAL_TEXT = ('Đoạn trích: ' + 'nội dung '.repeat(30)).slice(0, 247);

const ctx = (over = {}) => ({
  workspaceId: 'ws1',
  browserInstanceId: 'br1',
  originScope: ORIGIN,
  grantId: 'g1',
  grantEpoch: 1,
  ...over,
});

const grant = (over = {}) => ({
  grantId: 'g1',
  browserId: 'br1',
  tabId: 7,
  origin: ORIGIN,
  maxChars: 512,
  ...over,
});

const identity = (over = {}) => ({
  frameId: 'frame-1',
  loaderId: 'loader-1',
  url: `${ORIGIN}/capture.html`,
  origin: ORIGIN,
  securityOrigin: ORIGIN,
  mimeType: 'text/html',
  wrapperKind: 'data.result.frameTree',
  observedAt: CLOCK,
  ...over,
});

const read = (text, over = {}) => ({
  text,
  length: text.length,
  totalChars: text.length,
  truncated: false,
  partial: false,
  promptInjectionSanitizedCount: 0,
  scope: 'main-frame-loaded-text-prefix',
  maxChars: 512,
  observedAt: CLOCK,
  ...over,
});

class FakeProbe {
  constructor({ identities = [], reads = [], open = async () => ({ protocol: 2 }) } = {}) {
    this.identities = [...identities];
    this.reads = [...reads];
    this.openImpl = open;
    this.calls = [];
    this.closeCount = 0;
  }

  async open() {
    this.calls.push('open');
    return this.openImpl();
  }

  async readDocumentIdentity() {
    this.calls.push('identity');
    if (this.identities.length === 0) throw new Error('identity queue empty');
    return this.identities.shift();
  }

  async readText() {
    this.calls.push('read');
    if (this.reads.length === 0) throw new Error('read queue empty');
    return this.reads.shift();
  }

  close() {
    this.calls.push('close');
    this.closeCount += 1;
  }
}

function makeProbe({ identities, reads, open } = {}) {
  return new FakeProbe({
    identities: identities ?? [identity(), identity(), identity()],
    reads: reads ?? [read(TEXT), read(TEXT)],
    open,
  });
}

function makeSession(over = {}) {
  const state = { clock: over.clock ?? CLOCK };
  const clockCalls = [];
  const now = over.now ?? (() => {
    clockCalls.push(state.clock);
    return state.clock;
  });
  const cache = over.cache ?? createMemoryCache({ enabled: true, now: () => state.clock });
  const probe = over.probe ?? makeProbe(over.probeOptions);
  const contextInput = over.context ?? ctx();
  const grantInput = over.grant ?? grant();
  const session = createCaptureSession({
    enabled: true,
    probe,
    cache,
    context: contextInput,
    grant: grantInput,
    now,
    timeoutMs: over.timeoutMs ?? 1000,
    ...(over.signal === undefined ? {} : { signal: over.signal }),
  });
  return { session, cache, probe, contextInput, grantInput, clockCalls, state };
}

function createSignal() {
  const listeners = new Set();
  return {
    aborted: false,
    addEventListener(type, listener) {
      if (type === 'abort') listeners.add(listener);
    },
    removeEventListener(type, listener) {
      if (type === 'abort') listeners.delete(listener);
    },
    dispatch() {
      this.aborted = true;
      for (const listener of [...listeners]) listener();
    },
    listenerCount() {
      return listeners.size;
    },
  };
}

const codeOf = (code) => (error) => error instanceof CaptureError && error.code === code;

test('disabled by default performs no probe cache or clock work', async () => {
  let probeTouches = 0;
  let cacheTouches = 0;
  let clockTouches = 0;
  const probe = {
    get open() {
      probeTouches += 1;
      return async () => ({});
    },
    get readDocumentIdentity() {
      probeTouches += 1;
      return async () => identity();
    },
    get readText() {
      probeTouches += 1;
      return async () => read(TEXT);
    },
    close() {
      probeTouches += 1;
    },
  };
  const cache = {
    put() {
      cacheTouches += 1;
      return { stored: true };
    },
  };
  const session = createCaptureSession({
    probe,
    cache,
    now: () => {
      clockTouches += 1;
      return CLOCK;
    },
  });
  assert.deepEqual(await session.capture(), { stored: false, reason: 'disabled' });
  assert.deepEqual(await session.capture(), { stored: false, reason: 'disabled' });
  session.close();
  session.close();
  assert.equal(probeTouches, 0);
  assert.equal(cacheTouches, 0);
  assert.equal(clockTouches, 0);
});

test('disabled session ignores probe accessors and malformed optional fields', async () => {
  let accessorRuns = 0;
  const options = { enabled: false, context: null, grant: 'bad', now: 7, timeoutMs: -1 };
  Object.defineProperty(options, 'probe', {
    get() {
      accessorRuns += 1;
      return {};
    },
  });
  const session = createCaptureSession(options);
  assert.deepEqual(await session.capture(), { stored: false, reason: 'disabled' });
  session.close();
  assert.equal(accessorRuns, 0);
});

test('enabled construction performs no io and arms no timer', () => {
  const probe = makeProbe();
  const cache = createMemoryCache({ enabled: true, now: () => CLOCK });
  const originalSetTimeout = globalThis.setTimeout;
  let armed = 0;
  globalThis.setTimeout = (...args) => {
    armed += 1;
    return originalSetTimeout(...args);
  };
  try {
    const session = createCaptureSession({
      enabled: true,
      probe,
      cache,
      context: ctx(),
      grant: grant(),
      now: () => CLOCK,
      timeoutMs: 1000,
    });
    assert.equal(armed, 0);
    assert.equal(probe.calls.length, 0);
    assert.equal(probe.closeCount, 0);
    assert.equal(typeof session.capture, 'function');
    assert.equal(typeof session.close, 'function');
  } finally {
    globalThis.setTimeout = originalSetTimeout;
  }
});

test('enabled options reject missing dependencies and unsafe values', () => {
  const cache = createMemoryCache({ enabled: true, now: () => CLOCK });
  assert.throws(() => createCaptureSession(null), codeOf('E_BAD_ARGS'));
  assert.throws(() => createCaptureSession([]), codeOf('E_BAD_ARGS'));
  assert.throws(() => createCaptureSession({ enabled: 'yes' }), codeOf('E_BAD_ARGS'));
  assert.throws(
    () => createCaptureSession({ enabled: true, cache, context: ctx(), grant: grant() }),
    codeOf('E_BAD_ARGS'),
  );
  assert.throws(
    () => createCaptureSession({ enabled: true, probe: makeProbe(), context: ctx(), grant: grant() }),
    codeOf('E_BAD_ARGS'),
  );
  assert.throws(
    () => createCaptureSession({ enabled: true, probe: {}, cache, context: ctx(), grant: grant() }),
    codeOf('E_BAD_ARGS'),
  );
  for (const timeoutMs of [49, 30001, 50.5, '50', null]) {
    assert.throws(
      () => createCaptureSession({ enabled: true, probe: makeProbe(), cache, context: ctx(), grant: grant(), timeoutMs }),
      codeOf('E_BAD_ARGS'),
    );
  }
});

test('unknown option keys and accessors are rejected without echoing secrets', () => {
  const cache = createMemoryCache({ enabled: true, now: () => CLOCK });
  const key = `secret_token_${'x'.repeat(100)}`;
  assert.throws(
    () => createCaptureSession({
      enabled: true,
      probe: makeProbe(),
      cache,
      context: ctx(),
      grant: grant(),
      [key]: 'super-secret-value',
    }),
    (error) => {
      assert.equal(error.code, 'E_BAD_ARGS');
      assert.ok(!error.message.includes('secret_token'));
      assert.ok(!error.message.includes('super-secret-value'));
      return true;
    },
  );
  let executed = false;
  const options = { enabled: true, cache, context: ctx(), grant: grant() };
  Object.defineProperty(options, 'probe', {
    get() {
      executed = true;
      return makeProbe();
    },
  });
  assert.throws(() => createCaptureSession(options), codeOf('E_BAD_ARGS'));
  assert.equal(executed, false);
});

test('context and grant mismatches are denied before capture', () => {
  const cache = createMemoryCache({ enabled: true, now: () => CLOCK });
  const base = { enabled: true, probe: makeProbe(), cache, now: () => CLOCK, timeoutMs: 1000 };
  assert.throws(
    () => createCaptureSession({ ...base, context: ctx({ browserInstanceId: 'br2' }), grant: grant() }),
    codeOf('E_GRANT_DENIED'),
  );
  assert.throws(
    () => createCaptureSession({ ...base, context: ctx({ originScope: 'http://127.0.0.1:9999' }), grant: grant() }),
    codeOf('E_GRANT_DENIED'),
  );
  assert.throws(
    () => createCaptureSession({ ...base, context: ctx({ grantId: 'g2' }), grant: grant() }),
    codeOf('E_GRANT_DENIED'),
  );
  assert.throws(
    () => createCaptureSession({ ...base, context: ctx(), grant: grant({ origin: 'https://example.com:443' }) }),
    codeOf('E_GRANT_DENIED'),
  );
  assert.throws(
    () => createCaptureSession({ ...base, context: ctx(), grant: grant({ origin: 'http://127.0.0.1' }) }),
    codeOf('E_GRANT_DENIED'),
  );
  assert.throws(
    () => createCaptureSession({ ...base, context: ctx(), grant: grant({ origin: 'http://localhost:8080' }) }),
    codeOf('E_GRANT_DENIED'),
  );
  assert.throws(
    () => createCaptureSession({ ...base, context: ctx(), grant: grant({ origin: `${ORIGIN}/` }) }),
    codeOf('E_GRANT_DENIED'),
  );
  assert.throws(
    () => createCaptureSession({ ...base, context: ctx(), grant: grant({ maxChars: 100 }) }),
    codeOf('E_BAD_ARGS'),
  );
});

test('ipv6 loopback origin is supported', async () => {
  const origin = 'http://[::1]:8080';
  const id = identity({ url: `${origin}/capture.html`, origin, securityOrigin: origin });
  const probe = makeProbe({ identities: [id, id, id], reads: [read(TEXT), read(TEXT)] });
  const cache = createMemoryCache({ enabled: true, now: () => CLOCK });
  const session = createCaptureSession({
    enabled: true,
    probe,
    cache,
    context: ctx({ originScope: origin }),
    grant: grant({ origin }),
    now: () => CLOCK,
    timeoutMs: 1000,
  });
  const result = await session.capture();
  assert.equal(result.stored, true);
  assert.equal(cache.get(ctx({ originScope: origin }), result.captureId).sourceUrl, `${origin}/capture.html`);
});

test('capture stores the exact seven cache fields and returns bounded provenance', async () => {
  const { session, cache, probe } = makeSession();
  const result = await session.capture();
  assert.equal(result.stored, true);
  assert.equal(result.freshness, 'observed');
  assert.equal(result.coverage, 'completeWithinScope');
  assert.equal(result.observedAt, CLOCK);
  assert.match(result.captureId, /^[0-9a-f]{64}$/);
  assert.match(result.revision, /^[0-9a-f]{64}$/);
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.provenance));
  assert.deepEqual(Object.keys(result).sort(), [
    'captureId',
    'coverage',
    'freshness',
    'observedAt',
    'provenance',
    'revision',
    'stored',
  ]);
  assert.deepEqual(Object.keys(result.provenance).sort(), [
    'extractionVersion',
    'frameIdHash',
    'length',
    'loaderIdHash',
    'promptInjectionSanitizedCount',
    'scope',
    'sourceKind',
    'totalChars',
    'truncated',
  ]);
  assert.equal(result.provenance.sourceKind, 'read_text-output');
  assert.equal(result.provenance.scope, 'main-frame-loaded-text-prefix');
  assert.equal(result.provenance.extractionVersion, 'wm03-capture-v1');
  assert.equal(result.provenance.frameIdHash, createHash('sha256').update('frame-1').digest('hex'));
  assert.equal(result.provenance.loaderIdHash, createHash('sha256').update('loader-1').digest('hex'));
  assert.equal(result.provenance.length, TEXT.length);
  assert.equal(result.provenance.totalChars, TEXT.length);
  assert.equal(result.provenance.truncated, false);
  assert.equal(result.provenance.promptInjectionSanitizedCount, 0);
  assert.throws(() => {
    result.stored = false;
  }, TypeError);
  const stored = cache.get(ctx(), result.captureId);
  assert.deepEqual(Object.keys(stored).sort(), [
    'captureId',
    'coverage',
    'extractionScope',
    'observedAt',
    'revision',
    'sourceUrl',
    'text',
  ]);
  assert.equal(stored.text, TEXT);
  assert.equal(stored.sourceUrl, `${ORIGIN}/capture.html`);
  assert.equal(stored.observedAt, CLOCK);
  assert.equal(stored.coverage, 'completeWithinScope');
  assert.ok(stored.extractionScope.includes('main-frame-loaded-text-prefix'));
  assert.ok(stored.extractionScope.includes('read_text-output'));
  assert.equal(stored.revision, result.revision);
  assert.equal(probe.closeCount, 1);
  assert.deepEqual(probe.calls, ['open', 'identity', 'read', 'identity', 'read', 'identity', 'close']);
  const serialized = JSON.stringify(result);
  assert.ok(!serialized.includes(TEXT));
  assert.ok(!serialized.includes('frame-1'));
  assert.ok(!serialized.includes('loader-1'));
  assert.ok(!serialized.includes('/capture.html'));
  assert.ok(!serialized.includes(ORIGIN));
});

test('unicode text is preserved byte for byte', async () => {
  const text = 'Tiếng Việt: \u{1D49C} và \u{10400} cùng với dấu câu.';
  const probe = makeProbe({ reads: [read(text), read(text)] });
  const { session, cache } = makeSession({ probe });
  const result = await session.capture();
  const stored = cache.get(ctx(), result.captureId);
  assert.ok(Buffer.from(stored.text, 'utf8').equals(Buffer.from(text, 'utf8')));
  assert.equal(stored.text.length, text.length);
  assert.equal(result.provenance.length, text.length);
});

test('revision and capture id are stable across clocks', async () => {
  const first = await makeSession({ clock: 1000 }).session.capture();
  const second = await makeSession({ clock: 999999999 }).session.capture();
  assert.equal(first.revision, second.revision);
  assert.equal(first.captureId, second.captureId);
  assert.notEqual(first.observedAt, second.observedAt);
});

test('revision includes text and the exact source url', async () => {
  const first = await makeSession().session.capture();
  const changedProbe = makeProbe({ reads: [read(`${TEXT}!`), read(`${TEXT}!`)] });
  const changedText = await makeSession({ probe: changedProbe }).session.capture();
  assert.notEqual(changedText.revision, first.revision);
  assert.notEqual(changedText.captureId, first.captureId);
  const otherUrl = `${ORIGIN}/other.html`;
  const otherIdentity = identity({ url: otherUrl });
  const urlProbe = makeProbe({ identities: [otherIdentity, otherIdentity, otherIdentity] });
  const changedUrl = await makeSession({ probe: urlProbe }).session.capture();
  assert.notEqual(changedUrl.revision, first.revision);
  assert.notEqual(changedUrl.captureId, first.captureId);
});

test('identity changes across observations fail without a cache write', async () => {
  const mutations = [
    { url: `${ORIGIN}/other.html` },
    { loaderId: 'loader-2' },
    { frameId: 'frame-2' },
  ];
  for (const change of mutations) {
    const probe = makeProbe({ identities: [identity(), identity(change), identity(change)] });
    const { session, cache } = makeSession({ probe });
    await assert.rejects(session.capture(), codeOf('E_CAPTURE_UNSTABLE'));
    assert.equal(cache.stats(ctx()).entries, 0);
    assert.equal(probe.closeCount, 1);
  }
});

test('a final identity change after both reads prevents any cache write', async () => {
  const probe = makeProbe({ identities: [identity(), identity(), identity({ loaderId: 'loader-2' })] });
  const { session, cache } = makeSession({ probe });
  await assert.rejects(session.capture(), codeOf('E_CAPTURE_UNSTABLE'));
  assert.equal(cache.stats(ctx()).entries, 0);
  assert.equal(probe.closeCount, 1);
});

test('read text digest changes are unstable', async () => {
  const probe = makeProbe({ reads: [read('alpha'), read('alphb')] });
  const { session, cache } = makeSession({ probe });
  await assert.rejects(session.capture(), codeOf('E_CAPTURE_UNSTABLE'));
  assert.equal(cache.stats(ctx()).entries, 0);
});

test('read metadata changes across observations are unstable', async () => {
  const cases = [
    [
      read(PARTIAL_TEXT, { maxChars: 512, totalChars: 713, truncated: true, partial: true }),
      read(PARTIAL_TEXT, { maxChars: 512, totalChars: 714, truncated: true, partial: true }),
    ],
    [
      read(PARTIAL_TEXT),
      read(PARTIAL_TEXT, { maxChars: 512, totalChars: 713, truncated: true, partial: true }),
    ],
    [
      read(TEXT),
      read(TEXT, { promptInjectionSanitizedCount: 1 }),
    ],
  ];
  for (const [first, second] of cases) {
    const probe = makeProbe({ reads: [first, second] });
    const { session, cache } = makeSession({ probe });
    await assert.rejects(session.capture(), codeOf('E_CAPTURE_UNSTABLE'));
    assert.equal(cache.stats(ctx()).entries, 0);
  }
});

test('maxChars changes across reads are unstable without a fixed grant budget', async () => {
  const probe = makeProbe({ reads: [read(TEXT, { maxChars: 512 }), read(TEXT, { maxChars: 513 })] });
  const { session, cache } = makeSession({ probe, grant: grant({ maxChars: undefined }) });
  await assert.rejects(session.capture(), codeOf('E_CAPTURE_UNSTABLE'));
  assert.equal(cache.stats(ctx()).entries, 0);
});

test('partial captures record partial coverage and truncated provenance', async () => {
  assert.equal(PARTIAL_TEXT.length, 247);
  const partial = read(PARTIAL_TEXT, { maxChars: 200, totalChars: 713, truncated: true, partial: true });
  const probe = makeProbe({ reads: [partial, partial] });
  const { session, cache } = makeSession({ probe, grant: grant({ maxChars: 200 }) });
  const result = await session.capture();
  assert.equal(result.coverage, 'partial');
  assert.equal(result.provenance.truncated, true);
  assert.equal(result.provenance.totalChars, 713);
  assert.equal(result.provenance.length, 247);
  const stored = cache.get(ctx(), result.captureId);
  assert.equal(stored.coverage, 'partial');
  assert.equal(stored.text, PARTIAL_TEXT);
});

test('partial flag must match truncated flag and counts must agree', async () => {
  const badReads = [
    read('abc', { truncated: true, partial: false, totalChars: 700, maxChars: 200 }),
    read('abc', { truncated: false, partial: true }),
    read('abc', { length: 4 }),
    read('abc', { totalChars: 4 }),
    read('abc', { scope: 'page' }),
    read('abc', { maxChars: 100 }),
    read('abc', { promptInjectionSanitizedCount: -1 }),
    read('abc', { observedAt: Number.NaN }),
  ];
  for (const badRead of badReads) {
    const probe = makeProbe({ reads: [badRead, badRead] });
    const { session, cache } = makeSession({ probe });
    await assert.rejects(session.capture(), codeOf('E_METADATA_UNPROVEN'));
    assert.equal(cache.stats(ctx()).entries, 0);
  }
});

test('read maxChars must match the granted budget', async () => {
  const probe = makeProbe({ reads: [read(TEXT, { maxChars: 400 }), read(TEXT, { maxChars: 400 })] });
  const { session, cache } = makeSession({ probe });
  await assert.rejects(session.capture(), codeOf('E_METADATA_UNPROVEN'));
  assert.equal(cache.stats(ctx()).entries, 0);
});

test('malformed identity metadata is rejected with stable codes', async () => {
  const cases = [
    [identity({ frameId: '' }), 'E_METADATA_UNPROVEN'],
    [identity({ loaderId: 7 }), 'E_METADATA_UNPROVEN'],
    [identity({ url: 'not a url' }), 'E_METADATA_UNPROVEN'],
    [identity({ origin: 'http://127.0.0.1:9999' }), 'E_METADATA_UNPROVEN'],
    [identity({ securityOrigin: 'http://127.0.0.1:9999' }), 'E_GRANT_DENIED'],
    [identity({ mimeType: 'application/json' }), 'E_METADATA_UNPROVEN'],
    [identity({ observedAt: -1 }), 'E_METADATA_UNPROVEN'],
    [identity({ wrapperKind: '' }), 'E_METADATA_UNPROVEN'],
    [identity({ frameId: 'x'.repeat(257) }), 'E_METADATA_UNPROVEN'],
    [identity({ url: `${ORIGIN}/${'x'.repeat(3000)}` }), 'E_METADATA_UNPROVEN'],
    [identity({ extra: 'nope' }), 'E_METADATA_UNPROVEN'],
  ];
  for (const [badIdentity, code] of cases) {
    const probe = makeProbe({ identities: [badIdentity, badIdentity, badIdentity] });
    const { session, cache } = makeSession({ probe });
    await assert.rejects(session.capture(), codeOf(code));
    assert.equal(cache.stats(ctx()).entries, 0);
  }
});

test('identity urls with secrets are refused and never echoed', async () => {
  const secrets = [
    `${ORIGIN}/capture.html?token=super-secret-token`,
    `${ORIGIN}/capture.html#fragment`,
    'http://user:super-secret-password@127.0.0.1:8080/capture.html',
  ];
  for (const url of secrets) {
    const probe = makeProbe({ identities: [identity({ url }), identity({ url }), identity({ url })] });
    const { session, cache } = makeSession({ probe });
    await assert.rejects(session.capture(), (error) => {
      assert.equal(error.code, 'E_SENSITIVE_URL');
      assert.ok(!error.message.includes('super-secret'));
      assert.ok(!error.message.includes('token'));
      return true;
    });
    assert.equal(cache.stats(ctx()).entries, 0);
  }
});

test('invalid clock output fails after validation without storing', async () => {
  const clocks = [
    () => Number.NaN,
    () => -1,
    () => 1.5,
    () => '1',
    () => {
      throw new Error('super-secret-clock-message');
    },
  ];
  for (const now of clocks) {
    const probe = makeProbe();
    const { session, cache } = makeSession({ probe, now });
    await assert.rejects(session.capture(), (error) => {
      assert.equal(error.code, 'E_BAD_ARGS');
      assert.equal(error.message, 'clock must return a non-negative safe integer timestamp');
      return true;
    });
    assert.equal(cache.stats(ctx()).entries, 0);
    assert.equal(probe.closeCount, 1);
  }
});

test('cache size errors propagate safe codes and preserve prior entries', async () => {
  const cache = createMemoryCache({ enabled: true, maxEntryBytes: 400, now: () => CLOCK });
  const seed = {
    captureId: 'seed',
    text: 'kept',
    sourceUrl: `${ORIGIN}/seed.html`,
    observedAt: CLOCK,
    revision: 'rev-seed',
    coverage: 'completeWithinScope',
    extractionScope: 'main-frame-loaded-text-prefix:read_text-output',
  };
  cache.put(ctx(), seed);
  const before = cache.stats(ctx());
  const bigText = 'nội dung '.repeat(200);
  const bigRead = read(bigText, { maxChars: 8192, totalChars: bigText.length });
  const probe = makeProbe({ reads: [bigRead, bigRead] });
  const { session } = makeSession({ probe, cache, grant: grant({ maxChars: 8192 }) });
  await assert.rejects(session.capture(), codeOf('E_CACHE_ENTRY_TOO_LARGE'));
  assert.deepEqual(cache.stats(ctx()), before);
  assert.equal(cache.get(ctx(), 'seed').text, 'kept');
});

test('disabled cache never reports stored true', async () => {
  const cache = createMemoryCache({ enabled: false, now: () => CLOCK });
  const { session, probe } = makeSession({ cache });
  const result = await session.capture();
  assert.deepEqual(result, { stored: false, reason: 'cache-disabled' });
  assert.ok(Object.isFrozen(result));
  assert.equal(probe.closeCount, 1);
  assert.deepEqual(cache.stats(ctx()), { enabled: false, entries: 0, bytes: 0 });
});

test('external errors keep only allowlisted codes and generic messages', async () => {
  const cacheError = new Error('super-secret-cache-message');
  cacheError.code = 'SUPER_SECRET_CODE';
  const first = makeSession({ cache: { put() { throw cacheError; } } });
  await assert.rejects(first.session.capture(), (error) => {
    assert.equal(error.code, 'E_INTERNAL');
    assert.ok(!error.message.includes('super-secret-cache-message'));
    assert.ok(!error.message.includes('SUPER_SECRET_CODE'));
    return true;
  });
  const probeError = new Error('super-secret-probe-message');
  probeError.code = 'E_TAB_MISMATCH';
  const second = makeSession({ probe: makeProbe({ open: async () => { throw probeError; } }) });
  await assert.rejects(second.session.capture(), (error) => {
    assert.equal(error.code, 'E_TAB_MISMATCH');
    assert.equal(error.message, 'Capture dependency failed.');
    assert.ok(!error.message.includes('super-secret-probe-message'));
    return true;
  });
  const sizeError = new Error('super-secret-size-message');
  sizeError.code = 'E_CACHE_ENTRY_TOO_LARGE';
  const third = makeSession({ cache: { put() { throw sizeError; } } });
  await assert.rejects(third.session.capture(), (error) => {
    assert.equal(error.code, 'E_CACHE_ENTRY_TOO_LARGE');
    assert.equal(error.message, 'Capture dependency failed.');
    assert.ok(!error.message.includes('super-secret-size-message'));
    return true;
  });
});

test('abort closes the probe once and reports no remote cancellation', async () => {
  const signal = createSignal();
  const probe = makeProbe({ open: () => new Promise(() => {}) });
  const { session, cache } = makeSession({ probe, signal, timeoutMs: 5000 });
  const pending = session.capture();
  await Promise.resolve();
  signal.dispatch();
  await assert.rejects(pending, (error) => {
    assert.equal(error.code, 'E_ABORTED');
    assert.equal(error.remoteCancelled, false);
    return true;
  });
  assert.equal(probe.closeCount, 1);
  assert.equal(signal.listenerCount(), 0);
  assert.equal(cache.stats(ctx()).entries, 0);
});

test('an already aborted signal closes the probe without opening it', async () => {
  const signal = createSignal();
  signal.aborted = true;
  const { session, probe, cache } = makeSession({ probe: makeProbe(), signal });
  await assert.rejects(session.capture(), codeOf('E_ABORTED'));
  assert.deepEqual(probe.calls, ['close']);
  assert.equal(cache.stats(ctx()).entries, 0);
  assert.equal(signal.listenerCount(), 0);
});

test('timeout closes the probe once and stores nothing', async () => {
  const probe = makeProbe({ open: () => new Promise(() => {}) });
  const { session, cache } = makeSession({ probe, timeoutMs: 50 });
  const start = Date.now();
  await assert.rejects(session.capture(), codeOf('E_TIMEOUT'));
  const elapsed = Date.now() - start;
  assert.ok(elapsed >= 40, `elapsed ${elapsed}`);
  assert.ok(elapsed < 2000, `elapsed ${elapsed}`);
  assert.equal(probe.closeCount, 1);
  assert.equal(cache.stats(ctx()).entries, 0);
});

test('late probe completion after timeout cannot write to the cache', async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const probe = makeProbe({ open: () => gate });
  const { session, cache } = makeSession({ probe, timeoutMs: 50 });
  await assert.rejects(session.capture(), codeOf('E_TIMEOUT'));
  release({ protocol: 2 });
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(cache.stats(ctx()).entries, 0);
  assert.equal(probe.calls.includes('identity'), false);
  assert.equal(probe.closeCount, 1);
});

test('probe close is idempotent and capture is single use', async () => {
  const { session, probe } = makeSession();
  await session.capture();
  assert.equal(probe.closeCount, 1);
  session.close();
  assert.equal(probe.closeCount, 1);
  await assert.rejects(session.capture(), codeOf('E_CLOSED'));
  assert.equal(probe.closeCount, 1);
});

test('probe closes once when validation fails', async () => {
  const probe = makeProbe({ identities: [identity(), identity({ loaderId: 'loader-2' }), identity({ loaderId: 'loader-2' })] });
  const { session, cache } = makeSession({ probe });
  await assert.rejects(session.capture(), codeOf('E_CAPTURE_UNSTABLE'));
  assert.equal(probe.closeCount, 1);
  assert.equal(cache.stats(ctx()).entries, 0);
});

test('concurrent capture is rejected while the first is active', async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const probe = makeProbe({ open: () => gate });
  const { session } = makeSession({ probe, timeoutMs: 5000 });
  const first = session.capture();
  await assert.rejects(session.capture(), codeOf('E_BUSY'));
  release({ protocol: 2 });
  await first;
  await assert.rejects(session.capture(), codeOf('E_CLOSED'));
  assert.equal(probe.closeCount, 1);
});

test('capture does not accept context overrides', async () => {
  const { session, probe } = makeSession();
  await assert.rejects(session.capture({ context: ctx({ workspaceId: 'evil' }) }), codeOf('E_BAD_ARGS'));
  assert.equal(probe.calls.length, 0);
});

test('enabled session accepts defaults for now signal and timeout', async () => {
  const probe = makeProbe();
  const cache = createMemoryCache({ enabled: true });
  const session = createCaptureSession({
    enabled: true,
    probe,
    cache,
    context: ctx(),
    grant: grant(),
  });
  const result = await session.capture();
  assert.equal(result.stored, true);
  assert.equal(result.freshness, 'observed');
  assert.equal(cache.get(ctx(), result.captureId).text, TEXT);
  assert.equal(probe.closeCount, 1);
});

test('optional accessor settings are rejected without executing the getter', () => {
  const cache = createMemoryCache({ enabled: true, now: () => CLOCK });
  let executed = false;
  for (const name of ['timeoutMs', 'now', 'signal']) {
    const options = { enabled: true, probe: makeProbe(), cache, context: ctx(), grant: grant() };
    Object.defineProperty(options, name, {
      get() {
        executed = true;
        return undefined;
      },
    });
    assert.throws(() => createCaptureSession(options), codeOf('E_BAD_ARGS'));
  }
  assert.equal(executed, false);
});

test('a partial prefix may be longer than totalChars when it includes a marker', async () => {
  const partial = read(PARTIAL_TEXT, {
    maxChars: 200,
    totalChars: 201,
    truncated: true,
    partial: true,
  });
  const probe = makeProbe({ reads: [partial, partial] });
  const { session, cache } = makeSession({ probe, grant: grant({ maxChars: 200 }) });
  const result = await session.capture();
  assert.equal(result.stored, true);
  assert.equal(result.coverage, 'partial');
  assert.equal(result.provenance.length, 247);
  assert.equal(result.provenance.totalChars, 201);
  assert.equal(result.provenance.truncated, true);
  assert.equal(cache.get(ctx(), result.captureId).coverage, 'partial');
});

test('host context and grant are copied and cannot be mutated after construction', async () => {
  const contextInput = ctx();
  const grantInput = grant();
  const { session, cache } = makeSession({ context: contextInput, grant: grantInput });
  contextInput.workspaceId = 'evil';
  contextInput.originScope = 'http://127.0.0.1:9999';
  grantInput.tabId = 999;
  grantInput.browserId = 'evil';
  const result = await session.capture();
  assert.equal(result.stored, true);
  assert.notEqual(cache.get(ctx(), result.captureId), null);
  assert.equal(cache.get(ctx({ workspaceId: 'evil' }), result.captureId), null);
});

test('capture ids and cache entries are isolated by context', async () => {
  const cache = createMemoryCache({ enabled: true, now: () => CLOCK });
  const first = createCaptureSession({
    enabled: true,
    probe: makeProbe(),
    cache,
    context: ctx(),
    grant: grant(),
    now: () => CLOCK,
    timeoutMs: 1000,
  });
  const second = createCaptureSession({
    enabled: true,
    probe: makeProbe(),
    cache,
    context: ctx({ workspaceId: 'ws2' }),
    grant: grant(),
    now: () => CLOCK,
    timeoutMs: 1000,
  });
  const firstResult = await first.capture();
  const secondResult = await second.capture();
  assert.notEqual(firstResult.captureId, secondResult.captureId);
  assert.equal(cache.get(ctx(), firstResult.captureId).text, TEXT);
  assert.equal(cache.get(ctx({ workspaceId: 'ws2' }), firstResult.captureId), null);
  assert.equal(cache.get(ctx(), secondResult.captureId), null);
  assert.equal(cache.get(ctx({ workspaceId: 'ws2' }), secondResult.captureId).text, TEXT);
});

test('clock is read after all validation and before the single cache put', async () => {
  const order = [];
  const probe = new FakeProbe({
    identities: [identity(), identity(), identity()],
    reads: [read(TEXT), read(TEXT)],
  });
  for (const name of ['open', 'readDocumentIdentity', 'readText', 'close']) {
    const original = probe[name].bind(probe);
    probe[name] = (...args) => {
      order.push(name);
      return original(...args);
    };
  }
  const realCache = createMemoryCache({ enabled: true, now: () => CLOCK });
  const cache = {
    put(context, capture) {
      order.push('put');
      return realCache.put(context, capture);
    },
  };
  const session = createCaptureSession({
    enabled: true,
    probe,
    cache,
    context: ctx(),
    grant: grant(),
    now: () => {
      order.push('clock');
      return CLOCK;
    },
    timeoutMs: 1000,
  });
  await session.capture();
  assert.deepEqual(order, [
    'open',
    'readDocumentIdentity',
    'readText',
    'readDocumentIdentity',
    'readText',
    'readDocumentIdentity',
    'clock',
    'put',
    'close',
  ]);
});

test('fixture page is bounded and free of forms scripts and network calls', async () => {
  const html = await readFile(new URL('./fixtures/capture.html', import.meta.url), 'utf8');
  assert.match(html, /<title>Capture Fixture Article<\/title>/);
  assert.match(html, /<h2 id="english-heading">English section<\/h2>/);
  assert.match(html, /Phần tiếng Việt/);
  assert.match(html, /<table>/);
  assert.match(html, /<caption>Fixture values<\/caption>/);
  assert.match(html, /<a href="\/capture.html">/);
  assert.match(html, /<button type="button" id="state-a">Show state A<\/button>/);
  assert.ok(html.includes('&#x1D49C;'));
  assert.ok(html.includes('&#x10400;'));
  assert.ok(!/<form|<input|<script|<img|<iframe/i.test(html));
  assert.ok(!/fetch\(|XMLHttpRequest|https?:\/\//i.test(html));
  assert.ok(html.length < 8192);
});

test('module has no import-time io and no browser or network access', async () => {
  const source = await readFile(new URL('../src/capture.mjs', import.meta.url), 'utf8');
  for (const token of [
    'node:fs',
    'node:net',
    'node:http',
    'child_process',
    'XMLHttpRequest',
    'fetch(',
    'eval(',
    'new Function',
    'indexedDB',
    'localStorage',
  ]) {
    assert.ok(!source.includes(token), `unexpected token ${token}`);
  }
});
