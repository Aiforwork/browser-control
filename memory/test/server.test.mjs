import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { openStore } from '../src/store.mjs';
import { indexRevision } from '../src/chunks.mjs';
import { revokeGrant } from '../src/privacy.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const SERVER = resolve(HERE, '../src/server.mjs');
const NOW = Date.now();
const DAY_MS = 86400000;
const STALE_OBSERVED_AT = NOW - 2 * DAY_MS;
const ORIGIN = 'https://example.com';
const PREFIX = 'wm09-server-';
const VN_TEXT = 'Đường phố Hà Nội đông người qua lại.\n';
const EN_TEXT = 'Quiet harbour at dawn, boats waiting.\n';
const TOOL_NAMES = ['memory_search', 'memory_get', 'memory_status'];
const ERROR_KEYS = ['code', 'hint', 'message'];
const INVALID_PARAMS = -32602;

const GRANT = {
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
};

function makeConfig(path, grants) {
  return {
    version: 1,
    persistence: {
      enabled: true,
      path,
      allowCustomPath: true,
      plaintextConsent: { accepted: true, version: 1, acceptedAt: 1 },
      maxStoreBytes: 16777216,
    },
    mcp: { grantId: 'g1' },
    grants,
  };
}

function fixture(grants = [GRANT]) {
  const dir = mkdtempSync(join(tmpdir(), PREFIX));
  const config = makeConfig(join(dir, 'memory.sqlite3'), grants);
  const configPath = join(dir, 'config.json');
  writeFileSync(configPath, JSON.stringify(config), 'utf8');
  const opened = [];
  return {
    dir,
    configPath,
    config,
    track(store) {
      opened.push(store);
      return store;
    },
    open() {
      const store = openStore({ config, mode: 'readwrite', create: true, now: () => NOW });
      opened.push(store);
      return store;
    },
    seed(seedFn) {
      const store = this.open();
      seedFn(store);
      store.close();
    },
    cleanup() {
      for (const store of opened) {
        try {
          store.close();
        } catch {}
      }
      const target = resolve(dir);
      assert.equal(target.startsWith(resolve(tmpdir()) + sep), true, `temp path escaped the temp root: ${target}`);
      assert.equal(basename(target).startsWith(PREFIX), true, `unexpected temp dir name: ${target}`);
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
    },
  };
}

const INGEST_BASE = {
  sourceUrl: `${ORIGIN}/page`,
  observedAt: STALE_OBSERVED_AT,
  coverage: 'completeWithinScope',
  extractionScope: 'main-frame-loaded-text',
  provenance: { sourceKind: 'caller-supplied-text' },
};

function ingest(bound, over = {}) {
  return bound.ingest({ ...INGEST_BASE, ...over });
}

function seedTwoDocs(store) {
  const bound = store.bind('g1');
  const vn = ingest(bound, { captureId: 'c_vn', sourceUrl: `${ORIGIN}/vn`, text: VN_TEXT });
  const en = ingest(bound, { captureId: 'c_en', sourceUrl: `${ORIGIN}/en`, text: EN_TEXT });
  const internal = bound.internal();
  indexRevision(internal, vn.revisionId, { now: NOW });
  indexRevision(internal, en.revisionId, { now: NOW });
  return { vn, en };
}

function startServer(configPath, args = ['--config', configPath]) {
  const child = spawn(process.execPath, [SERVER, ...args], {
    cwd: HERE,
    env: { ...process.env, NO_COLOR: '1' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let buffered = '';
  let stderr = '';
  const waiters = new Map();
  let nextId = 1;
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffered += chunk;
    for (;;) {
      const index = buffered.indexOf('\n');
      if (index === -1) break;
      const line = buffered.slice(0, index);
      buffered = buffered.slice(index + 1);
      if (line.trim() === '') continue;
      const message = JSON.parse(line);
      const waiter = message.id === undefined ? undefined : waiters.get(message.id);
      if (!waiter) continue;
      waiters.delete(message.id);
      clearTimeout(waiter.timer);
      waiter.resolve(message);
    }
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });

  function request(method, params, timeoutMs = 5000) {
    const id = nextId;
    nextId += 1;
    return new Promise((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        waiters.delete(id);
        rejectPromise(new Error(`server did not answer ${method}; stderr: ${stderr}`));
      }, timeoutMs);
      waiters.set(id, { resolve: resolvePromise, timer });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  function notify(method, params) {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
  }

  function exited() {
    if (child.exitCode !== null) return Promise.resolve({ code: child.exitCode, signal: child.signalCode });
    return new Promise((resolvePromise) => {
      child.once('exit', (code, signal) => resolvePromise({ code, signal }));
    });
  }

  async function close() {
    if (child.exitCode === null) child.stdin.end();
    return exited();
  }

  return { child, request, notify, close, exited, stderr: () => stderr };
}

async function openSession(f) {
  const server = startServer(f.configPath);
  const init = await server.request('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'wm09-test', version: '0.0.0' },
  });
  server.notify('notifications/initialized', {});
  return { server, init };
}

function payloadOf(response) {
  assert.equal(response.result?.isError, false, JSON.stringify(response.result));
  assert.equal(response.result.content.length, 1, 'a successful tool call must return exactly one text block');
  assert.equal(response.result.content[0].type, 'text');
  assert.equal(
    Object.prototype.hasOwnProperty.call(response.result, 'structuredContent'),
    false,
    'successful results must not duplicate source content in structuredContent',
  );
  assert.deepEqual(Object.keys(response.result).sort(), ['content', 'isError']);
  return JSON.parse(response.result.content[0].text);
}

function errorOf(response) {
  assert.equal(response.error?.code, INVALID_PARAMS, JSON.stringify(response.error));
  return response.error;
}

function businessErrorOf(response) {
  assert.equal(response.result?.isError, true, JSON.stringify(response.result));
  assert.equal(response.result.content.length, 1);
  const body = JSON.parse(response.result.content[0].text);
  assert.deepEqual(Object.keys(body), ['error']);
  assert.deepEqual(Object.keys(body.error).sort(), ERROR_KEYS);
  assert.match(body.error.code, /^E_[A-Z0-9_]+$/);
  assert.equal(typeof body.error.message, 'string');
  assert.equal(typeof body.error.hint, 'string');
  assert.deepEqual(response.result.structuredContent, body.error);
  return body.error;
}

function assertStaticInvalidParams(response, forbidden = []) {
  const error = errorOf(response);
  assert.equal(typeof error.message, 'string');
  assert.ok(error.message.length > 0 && error.message.length <= 300, 'InvalidParams message must be bounded');
  for (const pattern of ['invalid_type', 'expected', 'path', 'received', 'zod', 'JSON.parse']) {
    assert.equal(error.message.includes(pattern), false, `InvalidParams leaked validator detail: ${pattern}`);
  }
  for (const value of forbidden) {
    assert.equal(error.message.includes(value), false, 'InvalidParams must not echo caller input');
  }
  return error;
}

function assertWellFormed(text) {
  assert.equal(text.isWellFormed(), true, 'page text must not split a surrogate pair');
}

test('fixture seeds a readable store and the pinned SDK dependency is importable', async () => {
  const f = fixture();
  try {
    f.seed(seedTwoDocs);
    const { readFileSync } = await import('node:fs');
    const sdkPackage = JSON.parse(readFileSync(
      new URL('../node_modules/@modelcontextprotocol/sdk/package.json', import.meta.url),
      'utf8',
    ));
    assert.equal(sdkPackage.version, '1.32.2');
    const serverSdk = await import('@modelcontextprotocol/sdk/server/index.js');
    const stdioSdk = await import('@modelcontextprotocol/sdk/server/stdio.js');
    assert.equal(typeof serverSdk.Server, 'function');
    assert.equal(typeof stdioSdk.StdioServerTransport, 'function');
  } finally {
    f.cleanup();
  }
});

test('initialize and tools/list expose exactly three bounded read-only tools', async () => {
  const f = fixture();
  let server;
  try {
    f.seed(seedTwoDocs);
    const session = await openSession(f);
    server = session.server;
    assert.equal(session.init.jsonrpc, '2.0');
    assert.equal(typeof session.init.result.serverInfo.name, 'string');
    assert.equal(typeof session.init.result.protocolVersion, 'string');
    const capabilities = session.init.result.capabilities ?? {};
    assert.deepEqual(Object.keys(capabilities), ['tools']);
    assert.equal('logging' in capabilities, false);
    assert.equal('resources' in capabilities, false);
    assert.equal('prompts' in capabilities, false);
    const list = await server.request('tools/list', {});
    assert.ok(Array.isArray(list.result.tools));
    assert.deepEqual(list.result.tools.map((tool) => tool.name).sort(), [...TOOL_NAMES].sort());
    for (const tool of list.result.tools) {
      assert.equal(tool.inputSchema.type, 'object', `${tool.name} input schema must be an object`);
      assert.equal(tool.inputSchema.additionalProperties, false, `${tool.name} must reject unknown arguments`);
      const properties = Object.keys(tool.inputSchema.properties ?? {});
      for (const forbidden of ['grantId', 'grant', 'namespace', 'path', 'sql', 'browser', 'ingest', 'write']) {
        assert.equal(properties.includes(forbidden), false, `${tool.name} must not accept ${forbidden}`);
      }
    }
  } finally {
    if (server) await server.close();
    f.cleanup();
  }
});

test('memory_search returns bounded evidence scoped to the configured grant', async () => {
  const second = { ...GRANT, grantId: 'g2', label: 'Second' };
  const f = fixture([GRANT, second]);
  let server;
  try {
    f.seed((store) => {
      seedTwoDocs(store);
      const other = store.bind('g2');
      const foreign = ingest(other, {
        captureId: 'c_other',
        sourceUrl: `${ORIGIN}/other`,
        text: 'Foreignharbourzz secret page text.\n',
      });
      indexRevision(other.internal(), foreign.revisionId, { now: NOW });
    });
    const session = await openSession(f);
    server = session.server;

    const hit = payloadOf(await server.request('tools/call', {
      name: 'memory_search',
      arguments: { query: 'duong' },
    }));
    assert.deepEqual(Object.keys(hit).sort(), ['budget', 'hasMore', 'nextOffset', 'results', 'returned', 'truncated', 'untrusted']);
    assert.ok(hit.returned >= 1);
    assert.ok(hit.budget.usedChars <= hit.budget.maxChars);
    assert.equal(hit.results[0].sourceUrl, `${ORIGIN}/vn`);
    assert.equal(hit.results[0].offsetUnit, 'utf16-code-unit');
    assert.ok(VN_TEXT.includes(hit.results[0].excerpt));
    assert.ok(hit.results.every((result) => result.freshness.status === 'stale'));

    const missing = payloadOf(await server.request('tools/call', {
      name: 'memory_search',
      arguments: { query: 'foreignharbourzz' },
    }));
    assert.equal(missing.returned, 0);
    assert.deepEqual(missing.results, []);

    const unsearchable = businessErrorOf(await server.request('tools/call', {
      name: 'memory_search',
      arguments: { query: '---' },
    }));
    assert.equal(unsearchable.code, 'E_BAD_ARGS');
  } finally {
    if (server) await server.close();
    f.cleanup();
  }
});

test('memory_get paginates UTF-16 text without splitting code points', async () => {
  const f = fixture();
  const text = `X${'😀'.repeat(300)}Đường phố`;
  let server;
  try {
    let seeded;
    f.seed((store) => {
      const bound = store.bind('g1');
      const revision = ingest(bound, { captureId: 'c_emoji', sourceUrl: `${ORIGIN}/emoji`, text });
      indexRevision(bound.internal(), revision.revisionId, { now: NOW });
      const chunk = bound.reader().internal().db
        .prepare('SELECT chunk_id FROM chunks WHERE grant_id = ? AND revision_id = ? ORDER BY ordinal LIMIT 1')
        .get('g1', revision.revisionId);
      seeded = { revision, chunkId: chunk.chunk_id };
    });
    const session = await openSession(f);
    server = session.server;

    let offset = 0;
    const pages = [];
    for (let guard = 0; guard < 200; guard += 1) {
      const page = payloadOf(await server.request('tools/call', {
        name: 'memory_get',
        arguments: { kind: 'chunk', id: seeded.chunkId, offset, maxChars: 1024 },
      }));
      assert.equal(page.kind, 'chunk');
      assert.equal(page.chunkId, seeded.chunkId);
      assert.equal(page.offsetUnit, 'utf16-code-unit');
      assert.equal(page.totalChars, text.length);
      assert.equal(typeof page.text, 'string');
      assertWellFormed(page.text);
      assert.ok(page.text.length >= 1);
      pages.push(page.text);
      if (page.nextOffset === null) {
        assert.equal(page.truncated, false);
        break;
      }
      assert.equal(page.truncated, true);
      assert.ok(page.nextOffset > offset);
      offset = page.nextOffset;
    }
    assert.equal(pages.join(''), text);

    const tooSmall = businessErrorOf(await server.request('tools/call', {
      name: 'memory_get',
      arguments: { kind: 'chunk', id: seeded.chunkId, maxChars: 256 },
    }));
    assert.equal(tooSmall.code, 'E_OUTPUT_TOO_SMALL');

    const notFound = businessErrorOf(await server.request('tools/call', {
      name: 'memory_get',
      arguments: { kind: 'revision', id: 'r_missing' },
    }));
    assert.equal(notFound.code, 'E_NOT_FOUND');

    const capture = payloadOf(await server.request('tools/call', {
      name: 'memory_get',
      arguments: { kind: 'capture', id: 'c_emoji' },
    }));
    assert.equal(capture.kind, 'capture');
    assert.equal(capture.sourceUrl, `${ORIGIN}/emoji`);
    assert.equal('text' in capture, false, 'capture records must contain metadata only');
  } finally {
    if (server) await server.close();
    f.cleanup();
  }
});

test('memory_status survives revoke and protocol errors stay bounded', async () => {
  const f = fixture();
  let server;
  try {
    f.seed((store) => {
      seedTwoDocs(store);
      revokeGrant(store, 'g1', { reason: 'user-request' });
    });
    const session = await openSession(f);
    server = session.server;

    const state = payloadOf(await server.request('tools/call', {
      name: 'memory_status',
      arguments: {},
    }));
    assert.equal(state.grantId, 'g1');
    assert.equal(state.state, 'revoked');
    assert.equal(state.active, false);
    assert.deepEqual(state.warnings, ['E_GRANT_REVOKED', 'E_READONLY']);
    assert.equal(state.readOnly, true);
    assert.equal('text' in state, false);

    const denied = businessErrorOf(await server.request('tools/call', {
      name: 'memory_search',
      arguments: { query: 'duong' },
    }));
    assert.equal(denied.code, 'E_GRANT_REVOKED');

    const unknownTool = await server.request('tools/call', { name: 'memory_write', arguments: {} });
    assertStaticInvalidParams(unknownTool, ['memory_write']);

    const unknownArgument = await server.request('tools/call', {
      name: 'memory_search',
      arguments: { query: 'duong', grantId: 'g2' },
    });
    assertStaticInvalidParams(unknownArgument, ['g2', 'grantId']);

    const longKey = `k${'x'.repeat(5000)}secret`;
    const longKeyCall = await server.request('tools/call', {
      name: 'memory_search',
      arguments: { query: 'duong', [longKey]: 'value' },
    });
    assertStaticInvalidParams(longKeyCall, [longKey.slice(0, 32), 'secret']);

    const badLimit = await server.request('tools/call', {
      name: 'memory_search',
      arguments: { query: 'duong', limit: 999 },
    });
    assertStaticInvalidParams(badLimit, ['999']);

    const badKind = await server.request('tools/call', {
      name: 'memory_get',
      arguments: { kind: 'grant', id: 'g1' },
    });
    assertStaticInvalidParams(badKind, ['grant']);

    const statusArg = await server.request('tools/call', {
      name: 'memory_status',
      arguments: { grantId: 'g2' },
    });
    assertStaticInvalidParams(statusArg, ['g2', 'grantId']);
  } finally {
    if (server) await server.close();
    f.cleanup();
  }
});

test('array, null and string arguments fail as static InvalidParams without validator dumps', async () => {
  const f = fixture();
  let server;
  try {
    f.seed(seedTwoDocs);
    const session = await openSession(f);
    server = session.server;
    const shapes = [
      ['array', [1, 2, 3]],
      ['null', null],
      ['string', 'query=harbour'],
      ['number', 7],
      ['boolean', true],
    ];
    for (const [label, value] of shapes) {
      for (const name of TOOL_NAMES) {
        const response = await server.request('tools/call', { name, arguments: value });
        assertStaticInvalidParams(response, label === 'string' ? ['harbour'] : []);
        assert.equal(response.result, undefined, `${label} arguments must not return a tool result`);
      }
    }
    const omitted = await server.request('tools/call', { name: 'memory_status' });
    assert.equal(omitted.result?.isError, false, 'omitted arguments are valid for memory_status');
  } finally {
    if (server) await server.close();
    f.cleanup();
  }
});

test('search, revision, chunk and capture outputs are flagged untrusted before budgeting', async () => {
  const f = fixture();
  let server;
  try {
    let seeded;
    f.seed((store) => {
      seeded = seedTwoDocs(store);
    });
    const session = await openSession(f);
    server = session.server;

    const hit = payloadOf(await server.request('tools/call', {
      name: 'memory_search',
      arguments: { query: 'duong', maxChars: 32768 },
    }));
    assert.equal(hit.untrusted, true);
    assert.equal(hit.results.every((result) => result.untrusted === true), true);
    assert.ok(JSON.stringify(hit).length <= hit.budget.maxChars);
    assert.equal(JSON.stringify(hit).length, hit.budget.usedChars, 'budget must measure the single emitted payload');

    const revision = payloadOf(await server.request('tools/call', {
      name: 'memory_get',
      arguments: { kind: 'revision', id: seeded.vn.revisionId, maxChars: 32768 },
    }));
    assert.equal(revision.untrusted, true);
    assert.equal(revision.kind, 'revision');

    const chunkRow = await server.request('tools/call', {
      name: 'memory_get',
      arguments: { kind: 'capture', id: 'c_vn', maxChars: 32768 },
    });
    const capture = payloadOf(chunkRow);
    assert.equal(capture.untrusted, true);
    assert.equal(capture.kind, 'capture');

    const state = payloadOf(await server.request('tools/call', {
      name: 'memory_status',
      arguments: {},
    }));
    assert.equal('untrusted' in state, false, 'status metadata is not source content');

    for (const tool of (await server.request('tools/list', {})).result.tools) {
      if (tool.name === 'memory_status') continue;
      assert.match(tool.description, /untrusted/i, `${tool.name} description must warn that source text is untrusted`);
      assert.equal(tool.annotations?.readOnlyHint, true, `${tool.name} must advertise readOnlyHint`);
    }
  } finally {
    if (server) await server.close();
    f.cleanup();
  }
});

test('startup failures exit 2 and a clean EOF exits 0', async () => {
  const f = fixture();
  try {
    const noConfig = startServer(null, []);
    const noConfigExit = await noConfig.exited();
    assert.equal(noConfigExit.code, 2);
    assert.match(noConfig.stderr(), /startup failed \(E_ARGS\)/);

    const missingStore = startServer(f.configPath);
    const missingExit = await missingStore.exited();
    assert.equal(missingExit.code, 2);
    assert.match(missingStore.stderr(), /^web-memory-mcp startup failed \(E_[A-Z0-9_]+\)$/m);

    f.seed(seedTwoDocs);
    const clean = startServer(f.configPath);
    const cleanExit = await clean.close();
    assert.equal(cleanExit.code, 0);
    assert.equal(clean.stderr(), '');
  } finally {
    f.cleanup();
  }
});

test('importing the server module starts no transport and creates no handles', async () => {
  const f = fixture();
  const before = process.listenerCount('SIGINT');
  try {
    f.seed(seedTwoDocs);
    const mod = await import('../src/server.mjs');
    assert.equal(typeof mod.createMemoryServer, 'function');
    assert.equal(typeof mod.parseConfigArgument, 'function');
    assert.equal(process.listenerCount('SIGINT'), before, 'import must not install signal handlers');
    assert.equal(process.exitCode ?? 0, 0);
    assert.throws(() => mod.parseConfigArgument([]), /--config is required/);
    assert.throws(() => mod.parseConfigArgument(['--config']), /--config requires exactly one path/);
    assert.throws(() => mod.parseConfigArgument(['--config', 'a', '--config', 'b']), /exactly one path/);
    assert.throws(() => mod.parseConfigArgument(['--grant', 'g1']), /Unsupported command-line argument/);
    assert.equal(mod.parseConfigArgument(['--config', f.configPath]), f.configPath);
  } finally {
    f.cleanup();
  }
});

test('server keeps the store read-only and never writes during tool calls', async () => {
  const f = fixture();
  let server;
  try {
    f.seed(seedTwoDocs);
    const database = openStore({ config: f.config, mode: 'readonly', create: false, now: () => NOW });
    f.track(database);
    const revisionCount = () => database.verify().grants.length;
    const beforeCount = revisionCount();
    const session = await openSession(f);
    server = session.server;
    await server.request('tools/call', { name: 'memory_status', arguments: {} });
    await server.request('tools/call', { name: 'memory_search', arguments: { query: 'harbour' } });
    assert.throws(
      () => database.bind('g1').ingest({ ...INGEST_BASE, text: 'should not persist' }),
      (error) => error.code === 'E_READONLY',
    );
    assert.equal(revisionCount(), beforeCount);
  } finally {
    if (server) await server.close();
    f.cleanup();
  }
});

test('store opened read-only keeps a fresh expiry floor', async () => {
  const expiresAt = Date.now() + 30 * DAY_MS;
  const f = fixture([{ ...GRANT, expiresAt }]);
  let server;
  try {
    f.seed(seedTwoDocs);
    const session = await openSession(f);
    server = session.server;
    const state = payloadOf(await server.request('tools/call', {
      name: 'memory_status',
      arguments: {},
    }));
    assert.equal(state.state, 'active');
    assert.equal(state.expiresAt, expiresAt);
  } finally {
    if (server) await server.close();
    f.cleanup();
  }
});
