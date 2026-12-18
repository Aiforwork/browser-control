import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { openStore } from '../src/store.mjs';
import { resolveStorePath } from '../src/fs-policy.mjs';
import { loadConfig, resolveGrant, validateConfig } from '../src/config.mjs';
import {
  canonicalHttpUrl,
  canonicalJson,
  isWellFormedText,
  normalizeSearchText,
  sha256Hex,
  tokenizeQuery,
  utf8Bytes,
} from '../src/text.mjs';

const CLOCK = 1700000000000;
const ORIGIN = 'https://example.com';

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
  grants: over.grants ?? [grant()],
});

const input = (over = {}) => ({
  text: 'Xin chào thế giới 日本語 — café',
  sourceUrl: `${ORIGIN}/page`,
  observedAt: CLOCK,
  coverage: 'completeWithinScope',
  extractionScope: 'main-frame-loaded-text',
  ...over,
});

function fixture(over = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'wm04-store-'));
  const path = join(dir, 'memory.sqlite3');
  const opened = [];
  return {
    dir,
    path,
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
      assertOwnedTempDir(dir, FIXTURE_PREFIX);
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
    },
  };
}

function openRw(f, options = {}) {
  const store = openStore({
    config: f.config,
    mode: 'readwrite',
    create: options.create ?? true,
    now: options.now ?? (() => CLOCK),
  });
  return f.track(store);
}

function hashFile(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

const STAGE_A_PREFIX = 'wm04-stagea-';
const FIXTURE_PREFIX = 'wm04-store-';
const CHUNK_INSERT = 'INSERT INTO chunks (grant_id, revision_id, capture_id, chunk_id, ordinal, start_offset, end_offset, offset_unit, chunker_version, text, text_sha256, search_text, heading_path, block_kind) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';
const LINK_INSERT = 'INSERT INTO links (grant_id, link_id, source_revision_id, capture_id, target_url, target_origin, anchor_text, start_offset, end_offset, offset_unit, kind, extractor_version, observed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';
const TOMBSTONE_INSERT = 'INSERT INTO tombstones (tombstone_id, grant_id, kind, target_hash, reason_code, reason_text, created_at, prior_counts_json, schema_version, prev_hash, chain_hash, ledger_seq) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';

function stageATempDir() {
  return mkdtempSync(join(tmpdir(), STAGE_A_PREFIX));
}

function assertOwnedTempDir(dir, prefix = STAGE_A_PREFIX) {
  const root = resolve(tmpdir());
  const target = resolve(dir);
  assert.equal(target.startsWith(root + sep), true, `temp path escaped the system temp root: ${target}`);
  assert.equal(basename(target).startsWith(prefix), true, `unexpected temp dir name: ${target}`);
}

function cleanupStageADir(dir) {
  assertOwnedTempDir(dir);
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
}

function verifyOutcome(store) {
  try {
    const result = store.verify();
    return { ok: result.ok === true, code: null };
  } catch (error) {
    return { ok: false, code: error.code ?? null };
  }
}

function childCreateScript({ storeUrl, configPath, readyPath, goPath }) {
  return `
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const { openStore } = await import(${JSON.stringify(storeUrl)});
const config = JSON.parse(readFileSync(${JSON.stringify(configPath)}, 'utf8'));
writeFileSync(${JSON.stringify(readyPath)}, 'ready');
const deadline = Date.now() + 20000;
while (!existsSync(${JSON.stringify(goPath)})) {
  if (Date.now() > deadline) {
    process.stderr.write('BARRIER_TIMEOUT');
    process.exit(3);
  }
  await new Promise((done) => setTimeout(done, 5));
}
try {
  const store = openStore({ config, mode: 'readwrite', create: true, now: () => ${CLOCK} });
  store.close();
} catch (error) {
  process.stderr.write(String(error && error.code) + ' ' + String(error && error.message));
  process.exit(2);
}
`;
}

function runChild(script) {
  return new Promise((settle) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { err += chunk; });
    const timer = setTimeout(() => {
      child.kill();
    }, 30000);
    child.on('close', (exitCode) => {
      clearTimeout(timer);
      settle({ exitCode, out, err });
    });
  });
}

function runChildIn({ script, cwd, env = {} }) {
  return new Promise((settle) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      cwd,
      env: { ...process.env, ...env },
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { err += chunk; });
    const timer = setTimeout(() => {
      child.kill();
    }, 30000);
    child.on('close', (exitCode) => {
      clearTimeout(timer);
      settle({ exitCode, out, err });
    });
  });
}

async function waitForFiles(paths, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (!paths.every((path) => existsSync(path))) {
    if (Date.now() > deadline) throw new Error('child barrier timed out');
    await new Promise((done) => setTimeout(done, 10));
  }
}

function openRwStore({ config, mode, create }) {
  return openStore({ config, mode, create, now: () => CLOCK });
}

function runChildInBounded({ script, deadlineMs }) {
  return new Promise((settle) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let out = '';
    let err = '';
    let killedByGuard = false;
    const guard = setTimeout(() => {
      killedByGuard = true;
      child.kill();
    }, deadlineMs);
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { err += chunk; });
    child.on('close', (exitCode) => {
      clearTimeout(guard);
      settle({ exitCode, out, err, killedByGuard });
    });
  });
}

async function runCreateRace() {
  const dir = stageATempDir();
  const dbPath = join(dir, 'memory.sqlite3');
  const configPath = join(dir, 'config.json');
  const goPath = join(dir, 'go');
  writeFileSync(configPath, JSON.stringify(makeConfig(dbPath)));
  const storeUrl = new URL('../src/store.mjs', import.meta.url).href;
  const children = [];
  const readyPaths = [];
  for (let index = 0; index < 4; index += 1) {
    const readyPath = join(dir, `ready-${index}`);
    readyPaths.push(readyPath);
    children.push(runChild(childCreateScript({ storeUrl, configPath, readyPath, goPath })));
  }
  await waitForFiles(readyPaths);
  writeFileSync(goPath, 'go');
  const results = await Promise.all(children);
  return { dir, dbPath, results };
}

test('durable grant expiry survives reopen with null or later config expiry', () => {
  const f = fixture({ grants: [grant({ expiresAt: CLOCK + 1000 })] });
  try {
    const store = openRw(f);
    const result = store.bind('g1').ingest(input({ captureId: 'c1' }));
    assert.equal(result.captureId, 'c1');
    store.close();

    f.config = makeConfig(f.path, { grants: [grant({ expiresAt: null })] });
    const reopened = f.track(openStore({ config: f.config, mode: 'readwrite', create: false, now: () => CLOCK + 5000 }));
    const bound = reopened.bind('g1');
    const stored = bound.internal().db.prepare('SELECT expires_at FROM grants WHERE grant_id = ?').get('g1').expires_at;
    assert.equal(stored, CLOCK + 1000);
    assert.equal(bound.status().state, 'expired');
    assert.throws(() => bound.reader(), code('E_GRANT_EXPIRED'));
    assert.throws(() => bound.ingest(input({ captureId: 'c2' })), code('E_GRANT_EXPIRED'));
    const rowCount = bound.internal().db.prepare('SELECT COUNT(*) AS n FROM raw_revisions WHERE grant_id = ?').get('g1').n;
    assert.equal(rowCount, 1);
    reopened.close();

    f.config = makeConfig(f.path, { grants: [grant({ expiresAt: CLOCK + 900000 })] });
    const later = f.track(openStore({ config: f.config, mode: 'readwrite', create: false, now: () => CLOCK + 5000 }));
    const laterBound = later.bind('g1');
    const raised = laterBound.internal().db.prepare('SELECT expires_at FROM grants WHERE grant_id = ?').get('g1').expires_at;
    assert.equal(raised, CLOCK + 1000);
    assert.throws(() => laterBound.reader(), code('E_GRANT_EXPIRED'));
    later.close();

    f.config = makeConfig(f.path, {
      grants: [
        grant({ expiresAt: null }),
        grant({ grantId: 'g2', label: 'Second', expiresAt: CLOCK + 900000 }),
      ],
      mcp: { grantId: 'g2' },
    });
    const fresh = f.track(openStore({ config: f.config, mode: 'readwrite', create: false, now: () => CLOCK + 5000 }));
    assert.throws(() => fresh.bind('g1').reader(), code('E_GRANT_EXPIRED'));
    const second = fresh.bind('g2');
    const secondResult = second.ingest(input({ captureId: 'c1', text: 'new authority' }));
    assert.equal(secondResult.duplicate, false);
    assert.equal(second.reader().getCapture('c1').captureId, 'c1');
    assert.equal(second.status().counts.revisions, 1);
    fresh.close();
  } finally {
    f.cleanup();
  }
});

test('concurrent explicit creation by separate processes converges on one verified schema', async () => {
  const dir = stageATempDir();
  try {
    const dbPath = join(dir, 'memory.sqlite3');
    const configPath = join(dir, 'config.json');
    const goPath = join(dir, 'go');
    writeFileSync(configPath, JSON.stringify(makeConfig(dbPath)));
    const storeUrl = new URL('../src/store.mjs', import.meta.url).href;
    const children = [];
    const readyPaths = [];
    for (let index = 0; index < 4; index += 1) {
      const readyPath = join(dir, `ready-${index}`);
      readyPaths.push(readyPath);
      children.push(runChild(childCreateScript({ storeUrl, configPath, readyPath, goPath })));
    }
    await waitForFiles(readyPaths);
    writeFileSync(goPath, 'go');
    const results = await Promise.all(children);
    for (const result of results) {
      assert.equal(result.exitCode, 0, `child creation failed: ${result.err}`);
    }
    const store = openStore({ config: makeConfig(dbPath), mode: 'readwrite', create: false, now: () => CLOCK });
    try {
      const bound = store.bind('g1');
      const db = bound.internal().db;
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM grants').get().n, 1);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM grant_indexes').get().n, 1);
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM meta WHERE key = 'schema_id'").get().n, 1);
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ?").get(bound.internal().ftsTable).n, 1);
      assert.equal(store.verify().ok, true);
    } finally {
      store.close();
    }
  } finally {
    cleanupStageADir(dir);
  }
});

test('failed schema initialization rolls back and leaves an explicitly creatable empty store', async () => {
  const dir = stageATempDir();
  try {
    const dbPath = join(dir, 'memory.sqlite3');
    const sandbox = join(dir, 'src');
    const srcDir = fileURLToPath(new URL('../src', import.meta.url));
    mkdirSync(sandbox);
    for (const name of readdirSync(srcDir)) {
      if (name.endsWith('.mjs') || name === 'schema.sql') cpSync(join(srcDir, name), join(sandbox, name));
    }
    const schemaCopy = join(sandbox, 'schema.sql');
    writeFileSync(
      schemaCopy,
      `${readFileSync(schemaCopy, 'utf8')}\nCREATE TABLE wm04_partial_probe (x TEXT);\nCREATE TABLE wm04_partial_probe (x TEXT);\n`,
    );
    const sandboxStore = await import(pathToFileURL(join(sandbox, 'store.mjs')).href);
    const config = makeConfig(dbPath);
    let failure = null;
    try {
      sandboxStore.openStore({ config, mode: 'readwrite', create: true, now: () => CLOCK });
    } catch (error) {
      failure = error;
    }
    assert.ok(failure, 'initialization must fail on the injected schema statement');
    assert.match(String(failure.code), /^E_/);
    assert.equal(existsSync(dbPath), true);

    const probe = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const objects = probe.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").get().n;
      assert.equal(objects, 0);
      assert.equal(probe.prepare('PRAGMA application_id').get().application_id, 0);
      assert.equal(probe.prepare('PRAGMA user_version').get().user_version, 0);
    } finally {
      probe.close();
    }

    const store = openStore({ config: makeConfig(dbPath), mode: 'readwrite', create: true, now: () => CLOCK });
    try {
      assert.equal(store.verify().ok, true);
      assert.equal(store.bind('g1').reader().context().grantId, 'g1');
    } finally {
      store.close();
    }
  } finally {
    cleanupStageADir(dir);
  }
});

test('foreign and corrupt stores are rejected without touching WAL or bytes', () => {
  const dir = stageATempDir();
  try {
    const foreignPath = join(dir, 'foreign.sqlite3');
    const foreign = new DatabaseSync(foreignPath);
    try {
      foreign.exec('PRAGMA journal_mode=WAL');
      foreign.exec('CREATE TABLE foreign_data (x TEXT)');
      foreign.prepare('INSERT INTO foreign_data (x) VALUES (?)').run('keep');
      const walPath = `${foreignPath}-wal`;
      assert.equal(existsSync(walPath), true);
      const foreignHash = hashFile(foreignPath);
      const walHash = hashFile(walPath);
      assert.throws(
        () => openStore({ config: makeConfig(foreignPath), mode: 'readwrite', now: () => CLOCK }),
        code('E_DB_INCOMPATIBLE'),
      );
      assert.equal(hashFile(foreignPath), foreignHash);
      assert.equal(hashFile(walPath), walHash);
      const tables = foreign.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((row) => row.name);
      assert.deepEqual(tables, ['foreign_data']);
    } finally {
      foreign.close();
    }

    const corruptPath = join(dir, 'corrupt.sqlite3');
    writeFileSync(corruptPath, Buffer.from('this is definitely not a sqlite database'));
    const corruptHash = hashFile(corruptPath);
    assert.throws(
      () => openStore({ config: makeConfig(corruptPath), mode: 'readwrite', now: () => CLOCK }),
      code('E_DB_CORRUPT'),
    );
    assert.equal(hashFile(corruptPath), corruptHash);
    assert.equal(existsSync(`${corruptPath}-wal`), false);
  } finally {
    cleanupStageADir(dir);
  }
});

test('derived rows cannot claim a capture that does not own their revision', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    const alpha = bound.ingest(input({ captureId: 'c1', text: 'alpha', revisionLabel: 'a' }));
    bound.ingest(input({ captureId: 'c2', text: 'beta', revisionLabel: 'b' }));
    const db = bound.internal().db;

    assert.throws(
      () => db.prepare(CHUNK_INSERT).run('g1', alpha.revisionId, 'c2', 'ch-cross', 0, 0, 5, 'utf16-code-unit', 'wm06-v1', 'alpha', sha256Hex('alpha'), 'alpha', '', 'paragraph'),
      /FOREIGN KEY|constraint/i,
    );
    assert.throws(
      () => db.prepare(LINK_INSERT).run('g1', 'l-cross', alpha.revisionId, 'c2', `${ORIGIN}/target`, ORIGIN, 'target', 0, 6, 'utf16-code-unit', 'markdown', 'wm06-v1', CLOCK),
      /FOREIGN KEY|constraint/i,
    );

    db.prepare(CHUNK_INSERT).run('g1', alpha.revisionId, 'c1', 'ch-ok', 0, 0, 5, 'utf16-code-unit', 'wm06-v1', 'alpha', sha256Hex('alpha'), 'alpha', '', 'paragraph');
    db.prepare(LINK_INSERT).run('g1', 'l-ok', alpha.revisionId, 'c1', `${ORIGIN}/target`, ORIGIN, 'target', 0, 6, 'utf16-code-unit', 'markdown', 'wm06-v1', CLOCK);
    assert.equal(bound.reader().getChunk('ch-ok').text, 'alpha');
    bound.internal().db.prepare("UPDATE captures SET state = 'forgotten' WHERE grant_id = ? AND capture_id = ?").run('g1', 'c1');
    assert.equal(bound.reader().getChunk('ch-ok'), null);
    store.close();
  } finally {
    f.cleanup();
  }
});

test('derived readers never expose rows whose capture disagrees with the owning revision', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    const alpha = bound.ingest(input({ captureId: 'c1', text: 'alpha', revisionLabel: 'a' }));
    bound.ingest(input({ captureId: 'c2', text: 'beta', revisionLabel: 'b' }));
    const db = bound.internal().db;
    db.exec('PRAGMA foreign_keys=OFF');
    try {
      db.prepare(CHUNK_INSERT).run('g1', alpha.revisionId, 'c2', 'ch-forged', 0, 0, 5, 'utf16-code-unit', 'wm06-v1', 'alpha', sha256Hex('alpha'), 'alpha', '', 'paragraph');
    } finally {
      db.exec('PRAGMA foreign_keys=ON');
    }
    db.prepare("UPDATE captures SET state = 'forgotten' WHERE grant_id = ? AND capture_id = ?").run('g1', 'c2');
    const whileOwnerActive = bound.reader().getChunk('ch-forged');
    if (whileOwnerActive !== null) {
      assert.equal(whileOwnerActive.captureId, 'c1');
    }
    db.prepare("UPDATE captures SET state = 'forgotten' WHERE grant_id = ? AND capture_id = ?").run('g1', 'c1');
    assert.equal(bound.reader().getChunk('ch-forged'), null);
    store.close();
  } finally {
    f.cleanup();
  }
});

test('expiry tombstones hide revisions, captures and chunks and block duplicate ingest', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    const result = bound.ingest(input({ captureId: 'c1', text: 'alpha', revisionLabel: 'a' }));
    const db = bound.internal().db;
    db.prepare(CHUNK_INSERT).run('g1', result.revisionId, 'c1', 'ch1', 0, 0, 5, 'utf16-code-unit', 'wm06-v1', 'alpha', sha256Hex('alpha'), 'alpha', '', 'paragraph');
    assert.ok(bound.reader().getRevision(result.revisionId));

    db.prepare(TOMBSTONE_INSERT).run('t-exp', 'g1', 'expiry', sha256Hex(result.revisionId), 'expiry', 'expired revision', CLOCK, '{}', 1, '', 'h1', 1);
    assert.equal(bound.reader().getRevision(result.revisionId), null);
    assert.equal(bound.reader().getCapture('c1'), null);
    assert.equal(bound.reader().getChunk('ch1'), null);
    assert.throws(
      () => bound.ingest(input({ captureId: 'c1', text: 'alpha', revisionLabel: 'a' })),
      code('E_GRANT_DENIED'),
    );
    store.close();
  } finally {
    f.cleanup();
  }
});

test('verify rejects missing or tampered per-grant FTS and metadata', () => {
  const cases = [
    (db, ftsTable) => db.exec(`DROP TABLE "${ftsTable}"`),
    (db) => db.prepare("UPDATE grant_indexes SET fts_table = ? WHERE grant_id = 'g1'").run(`fts_g_${'a'.repeat(64)}`),
    (db) => db.prepare("DELETE FROM grant_indexes WHERE grant_id = 'g1'").run(),
  ];
  for (const mutate of cases) {
    const f = fixture();
    try {
      const store = openRw(f);
      const bound = store.bind('g1');
      bound.ingest(input({ captureId: 'c1' }));
      mutate(bound.internal().db, bound.internal().ftsTable);
      const outcome = verifyOutcome(store);
      assert.equal(outcome.ok, false, `verify accepted a tampered store (${mutate.toString()})`);
      store.close();
    } finally {
      f.cleanup();
    }
  }
});

test('schema identity rejects the old marker and stores without composite revision identity', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    store.bind('g1').ingest(input({ captureId: 'c1' }));
    store.close();

    const db = new DatabaseSync(f.path);
    try {
      db.prepare("UPDATE meta SET value = 'web-memory-v1' WHERE key = 'schema_id'").run();
    } finally {
      db.close();
    }
    assert.throws(
      () => openStore({ config: f.config, mode: 'readwrite', create: false, now: () => CLOCK }),
      code('E_DB_INCOMPATIBLE'),
    );

    const repair = new DatabaseSync(f.path);
    try {
      repair.prepare("UPDATE meta SET value = 'web-memory-v1-integrity1' WHERE key = 'schema_id'").run();
      repair.exec('PRAGMA foreign_keys=OFF');
      repair.exec('ALTER TABLE chunks RENAME TO chunks_legacy');
      repair.exec('CREATE TABLE chunks (grant_id TEXT NOT NULL, revision_id TEXT NOT NULL, capture_id TEXT NOT NULL, chunk_id TEXT NOT NULL, ordinal INTEGER NOT NULL, start_offset INTEGER NOT NULL, end_offset INTEGER NOT NULL, offset_unit TEXT NOT NULL, chunker_version TEXT NOT NULL, text TEXT NOT NULL, text_sha256 TEXT NOT NULL, search_text TEXT NOT NULL, heading_path TEXT NOT NULL, block_kind TEXT NOT NULL, PRIMARY KEY (grant_id, chunk_id)) STRICT');
      repair.exec('DROP TABLE chunks_legacy');
    } finally {
      repair.close();
    }
    assert.throws(
      () => openStore({ config: f.config, mode: 'readwrite', create: false, now: () => CLOCK }),
      code('E_DB_INCOMPATIBLE'),
    );
  } finally {
    f.cleanup();
  }
});

test('default private store path resolves from a non-repo home and non-repo cwd', async () => {
  const dir = stageATempDir();
  try {
    const homeDir = join(dir, 'home');
    const cwdDir = join(dir, 'cwd');
    mkdirSync(homeDir);
    mkdirSync(cwdDir);
    const script = `
import { resolveStorePath } from ${JSON.stringify(new URL('../src/fs-policy.mjs', import.meta.url).href)};
const config = {
  version: 1,
  persistence: {
    enabled: true,
    path: null,
    allowCustomPath: false,
    plaintextConsent: { accepted: true, version: 1, acceptedAt: 1 },
    maxStoreBytes: 16777216,
  },
  mcp: { grantId: 'g1' },
  grants: [{ grantId: 'g1', workspaceId: 'ws1', browserInstanceId: 'br1', originScope: 'https://example.com', label: 'Main', allowRead: true, allowIngest: true, allowExport: false, retentionDays: 30, maxCaptures: 100, maxBytes: 1048576, expiresAt: null }],
};
try {
  const spec = resolveStorePath(config);
  process.stdout.write(JSON.stringify(spec));
} catch (error) {
  process.stderr.write(String(error && error.code) + ' ' + String(error && error.message));
  process.exit(2);
}
`;
    const env = process.platform === 'win32'
      ? { LOCALAPPDATA: homeDir }
      : { XDG_DATA_HOME: homeDir, HOME: homeDir };
    const result = await runChildIn({ script, cwd: cwdDir, env });
    assert.equal(result.exitCode, 0, `default path resolution failed: ${result.err}`);
    const spec = JSON.parse(result.out);
    assert.equal(spec.path.startsWith(homeDir), true);
    assert.equal(spec.custom, false);
    assert.equal(existsSync(spec.path), false);
    assert.equal(existsSync(cwdDir) && readdirSync(cwdDir).length, 0);
  } finally {
    cleanupStageADir(dir);
  }
});

test('explicit store paths inside any actual repository are denied from an unrelated cwd', async () => {
  const dir = stageATempDir();
  try {
    const repoDir = join(dir, 'repo');
    const nested = join(repoDir, 'packages', 'app');
    const cwdDir = join(dir, 'cwd');
    mkdirSync(nested, { recursive: true });
    mkdirSync(cwdDir);
    mkdirSync(join(repoDir, '.git'));
    writeFileSync(join(repoDir, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    const target = join(nested, 'memory.sqlite3');
    const script = `
import { resolveStorePath } from ${JSON.stringify(new URL('../src/fs-policy.mjs', import.meta.url).href)};
const config = {
  version: 1,
  persistence: {
    enabled: true,
    path: ${JSON.stringify(target)},
    allowCustomPath: true,
    plaintextConsent: { accepted: true, version: 1, acceptedAt: 1 },
    maxStoreBytes: 16777216,
  },
  mcp: { grantId: 'g1' },
  grants: [{ grantId: 'g1', workspaceId: 'ws1', browserInstanceId: 'br1', originScope: 'https://example.com', label: 'Main', allowRead: true, allowIngest: true, allowExport: false, retentionDays: 30, maxCaptures: 100, maxBytes: 1048576, expiresAt: null }],
};
try {
  resolveStorePath(config);
  process.stderr.write('RESOLVED');
  process.exit(3);
} catch (error) {
  process.stdout.write(String(error && error.code));
}
`;
    const result = await runChildIn({ script, cwd: cwdDir });
    assert.equal(result.exitCode, 0, `unexpected child failure: ${result.err}`);
    assert.equal(result.out, 'E_PATH_DENIED');
    assert.equal(existsSync(target), false);
  } finally {
    cleanupStageADir(dir);
  }
});

test('a .git file marking a worktree also denies explicit store paths inside it', async () => {
  const dir = stageATempDir();
  try {
    const worktree = join(dir, 'linked-tree');
    const nested = join(worktree, 'pkg');
    const cwdDir = join(dir, 'cwd');
    mkdirSync(nested, { recursive: true });
    mkdirSync(cwdDir);
    writeFileSync(join(worktree, '.git'), `gitdir: ${join(dir, 'actual-git-dir')}\n`);
    const target = join(nested, 'memory.sqlite3');
    const script = `
import { resolveStorePath } from ${JSON.stringify(new URL('../src/fs-policy.mjs', import.meta.url).href)};
const config = {
  version: 1,
  persistence: { enabled: true, path: ${JSON.stringify(target)}, allowCustomPath: true, plaintextConsent: { accepted: true, version: 1, acceptedAt: 1 }, maxStoreBytes: 16777216 },
  mcp: { grantId: 'g1' },
  grants: [{ grantId: 'g1', workspaceId: 'ws1', browserInstanceId: 'br1', originScope: 'https://example.com', label: 'Main', allowRead: true, allowIngest: true, allowExport: false, retentionDays: 30, maxCaptures: 100, maxBytes: 1048576, expiresAt: null }],
};
try {
  resolveStorePath(config);
  process.stderr.write('RESOLVED');
  process.exit(3);
} catch (error) {
  process.stdout.write(String(error && error.code));
}
`;
    const result = await runChildIn({ script, cwd: cwdDir });
    assert.equal(result.exitCode, 0, `unexpected child failure: ${result.err}`);
    assert.equal(result.out, 'E_PATH_DENIED');
    assert.equal(existsSync(target), false);
  } finally {
    cleanupStageADir(dir);
  }
});

test('a saved reader observes capture, grant and expiry tombstones committed by another connection', () => {
  const f = fixture();
  const writer = { current: null };
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    const result = bound.ingest(input({ captureId: 'c1', text: 'alpha', revisionLabel: 'a' }));
    bound.internal().db.prepare(CHUNK_INSERT).run('g1', result.revisionId, 'c1', 'ch1', 0, 0, 5, 'utf16-code-unit', 'wm06-v1', 'alpha', sha256Hex('alpha'), 'alpha', '', 'paragraph');
    const saved = bound.reader();
    assert.equal(saved.getRevision(result.revisionId).text, 'alpha');

    writer.current = new DatabaseSync(f.path);
    writer.current.prepare(TOMBSTONE_INSERT).run('t-exp', 'g1', 'expiry', sha256Hex(result.revisionId), 'expiry', 'expired revision', CLOCK, '{}', 1, '', 'h1', 1);
    assert.equal(saved.getRevision(result.revisionId), null);
    assert.equal(saved.getCapture('c1'), null);
    assert.equal(saved.getChunk('ch1'), null);
    assert.equal(bound.status().counts.revisions, 0);
    assert.equal(bound.status().counts.chunks, 0);

    writer.current.prepare(TOMBSTONE_INSERT).run('t-cap', 'g1', 'capture', sha256Hex('c1'), 'forget', 'forgotten capture', CLOCK, '{}', 1, 'h1', 'h2', 2);
    assert.equal(saved.getCapture('c1'), null);
    writer.current.prepare(TOMBSTONE_INSERT).run('t-grant', 'g1', 'grant', sha256Hex('g1'), 'revoke', 'revoked grant', CLOCK, '{}', 1, 'h2', 'h3', 3);
    assert.equal(saved.getRevision(result.revisionId), null);
    assert.throws(
      () => bound.ingest(input({ captureId: 'c2', text: 'beta' })),
      code('E_GRANT_DENIED'),
    );
    writer.current.close();
    writer.current = null;
    store.close();
  } finally {
    if (writer.current) {
      try {
        writer.current.close();
      } catch {}
    }
    f.cleanup();
  }
});

test('WAL switching fails within a bounded budget while another connection holds a read lock', async () => {
  const dir = stageATempDir();
  const lockHolder = { current: null };
  try {
    const dbPath = join(dir, 'memory.sqlite3');
    const storeUrl = new URL('../src/store.mjs', import.meta.url).href;
    const configPath = join(dir, 'config.json');
    const readyPath = join(dir, 'ready');
    writeFileSync(configPath, JSON.stringify(makeConfig(dbPath)));
    const created = openRwStore({ config: makeConfig(dbPath), mode: 'readwrite', create: true });
    created.close();
    const probe = new DatabaseSync(dbPath);
    probe.exec('PRAGMA journal_mode=DELETE');
    probe.close();
    const before = hashFile(dbPath);

    lockHolder.current = new DatabaseSync(dbPath);
    lockHolder.current.exec('BEGIN');
    lockHolder.current.prepare('SELECT COUNT(*) AS n FROM grants').get();

    const script = `
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const { openStore } = await import(${JSON.stringify(storeUrl)});
const config = JSON.parse(readFileSync(${JSON.stringify(configPath)}, 'utf8'));
writeFileSync(${JSON.stringify(readyPath)}, 'ready');
const started = Date.now();
try {
  const store = openStore({ config, mode: 'readwrite', create: false, now: () => ${CLOCK} });
  store.close();
  process.stdout.write(JSON.stringify({ code: null, elapsed: Date.now() - started }));
} catch (error) {
  process.stdout.write(JSON.stringify({ code: error && error.code, elapsed: Date.now() - started }));
}
`;
    const childResult = await runChildInBounded({ script, deadlineMs: 4000 });
    assert.equal(childResult.killedByGuard, false, `child exceeded the guard deadline: ${childResult.err}`);
    assert.equal(childResult.exitCode, 0, `child did not finish within the guard: ${childResult.err}`);
    const outcome = JSON.parse(childResult.out);
    assert.equal(outcome.code, 'E_DB_UNAVAILABLE');
    assert.ok(outcome.elapsed <= 3500, `WAL switch was not bounded: ${outcome.elapsed}ms`);
    assert.equal(hashFile(dbPath), before);

    lockHolder.current.exec('ROLLBACK');
    lockHolder.current.close();
    lockHolder.current = null;

    const reopened = openRwStore({ config: makeConfig(dbPath), mode: 'readwrite', create: false });
    const mode = reopened.bind('g1').internal().db.prepare('PRAGMA journal_mode').get().journal_mode;
    reopened.close();
    assert.equal(mode, 'wal');
  } finally {
    if (lockHolder.current) {
      try {
        lockHolder.current.exec('ROLLBACK');
      } catch {}
      try {
        lockHolder.current.close();
      } catch {}
    }
    cleanupStageADir(dir);
  }
});

test('concurrent creation with identical config stays reliable across repeated runs', async () => {
  const runs = 20;
  for (let run = 0; run < runs; run += 1) {
    const { dir, results } = await runCreateRace();
    try {
      for (const result of results) {
        assert.equal(result.exitCode, 0, `run ${run} child creation failed: ${result.err}`);
      }
    } finally {
      cleanupStageADir(dir);
    }
  }
});

test('internal checkQuota enforces the store byte limit inside a derived-write transaction', () => {
  const f = fixture({ persistence: { maxStoreBytes: 262144 } });
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    const internal = bound.internal();
    assert.equal(typeof internal.checkQuota, 'function');
    const result = bound.ingest(input({ captureId: 'c1', text: 'alpha', revisionLabel: 'a' }));
    const indexRows = 4000;
    assert.throws(
      () => internal.tx(() => {
        const insert = internal.db.prepare(`INSERT INTO "${internal.ftsTable}" (search_text, chunk_id, revision_id, capture_id) VALUES (?, ?, ?, ?)`);
        for (let index = 0; index < indexRows; index += 1) {
          insert.run(`alpha token ${index} ${'x'.repeat(64)}`, `ch_${index}`, result.revisionId, 'c1');
        }
        internal.checkQuota();
      }),
      code('E_QUOTA'),
    );
    const remaining = internal.db.prepare(`SELECT COUNT(*) AS n FROM "${internal.ftsTable}"`).get().n;
    assert.equal(remaining, 0);
    assert.equal(bound.reader().getRevision(result.revisionId).text, 'alpha');
    store.close();
  } finally {
    f.cleanup();
  }
});

test('text helpers hash and canonicalize deterministically', () => {
  assert.equal(sha256Hex('hello'), createHash('sha256').update('hello').digest('hex'));
  assert.equal(utf8Bytes('Xin chào'), Buffer.byteLength('Xin chào', 'utf8'));
  assert.equal(isWellFormedText('ok'), true);
  assert.equal(isWellFormedText('\ud800'), false);
  assert.equal(canonicalJson({ b: 2, a: [1, 'x', null, true] }), '{"a":[1,"x",null,true],"b":2}');
  assert.throws(() => canonicalJson({ a: undefined }), code('E_BAD_ARGS'));
});

test('canonical json rejects accessors, symbols, sparse arrays and prototypes', () => {
  const withGetter = {};
  Object.defineProperty(withGetter, 'a', { enumerable: true, get: () => 1 });
  assert.throws(() => canonicalJson(withGetter), code('E_BAD_ARGS'));
  const withSymbol = { a: 1 };
  withSymbol[Symbol('x')] = 1;
  assert.throws(() => canonicalJson(withSymbol), code('E_BAD_ARGS'));
  const sparse = [1, , 3];
  assert.throws(() => canonicalJson(sparse), code('E_BAD_ARGS'));
  assert.throws(() => canonicalJson(new Date(0)), code('E_BAD_ARGS'));
  assert.throws(() => canonicalJson({ a: Number.NaN }), code('E_BAD_ARGS'));
});

test('search normalization matches Vietnamese with and without accents', () => {
  assert.equal(normalizeSearchText('Xin chào ĐẤT nước'), 'xin chao dat nuoc');
  assert.deepEqual(tokenizeQuery('Xin chào chào ĐẤT'), ['xin', 'chao', 'dat']);
  assert.equal(tokenizeQuery('!!!').length, 0);
});

test('canonical url rejects credentials query fragment and empty markers', () => {
  assert.equal(canonicalHttpUrl('https://example.com/a/../b'), 'https://example.com/b');
  assert.throws(() => canonicalHttpUrl('https://example.com/a?'), code('E_BAD_ARGS'));
  assert.throws(() => canonicalHttpUrl('https://example.com/a#'), code('E_BAD_ARGS'));
  assert.throws(() => canonicalHttpUrl('https://example.com/a?q=1'), code('E_BAD_ARGS'));
  assert.throws(() => canonicalHttpUrl('https://user:pass@example.com/a'), code('E_BAD_ARGS'));
  assert.throws(() => canonicalHttpUrl('ftp://example.com/a'), code('E_BAD_ARGS'));
});

test('disabled persistence creates no directory or database', () => {
  const f = fixture({ persistence: { enabled: false, plaintextConsent: { accepted: false, version: 0, acceptedAt: 0 } } });
  try {
    assert.throws(() => openRw(f, { create: false }), code('E_DISABLED'));
    assert.equal(existsSync(f.path), false);
    assert.equal(existsSync(f.dir), true);
  } finally {
    f.cleanup();
  }
});

test('missing store in readonly mode is unavailable without creating files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wm04-store-'));
  const path = join(dir, 'nested', 'memory.sqlite3');
  const config = makeConfig(path);
  try {
    assert.throws(
      () => openStore({ config, mode: 'readonly', now: () => CLOCK }),
      code('E_DB_UNAVAILABLE'),
    );
    assert.equal(existsSync(join(dir, 'nested')), false);
    assert.equal(existsSync(path), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('create is only valid in readwrite mode', () => {
  const f = fixture();
  try {
    assert.throws(
      () => openStore({ config: f.config, mode: 'readonly', create: true, now: () => CLOCK }),
      code('E_BAD_ARGS'),
    );
    assert.equal(existsSync(f.path), false);
  } finally {
    f.cleanup();
  }
});

test('config rejects custom paths without opt-in and missing consent', () => {
  const f = fixture();
  try {
    const noOptIn = makeConfig(f.path, { persistence: { allowCustomPath: false } });
    assert.throws(() => validateConfig(noOptIn), code('E_CONFIG'));
    const noConsent = makeConfig(f.path, { persistence: { plaintextConsent: { accepted: false, version: 0, acceptedAt: 0 } } });
    assert.throws(() => validateConfig(noConsent), code('E_CONFIG'));
  } finally {
    f.cleanup();
  }
});

test('readwrite create provisions schema and readonly reopen reads it', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    const context = bound.reader().context();
    assert.equal(context.grantId, 'g1');
    assert.equal(context.readOnly, false);
    assert.deepEqual(context.namespace, {
      workspaceId: 'ws1',
      browserInstanceId: 'br1',
      originScope: ORIGIN,
    });
    assert.ok(Object.isFrozen(context));
    const internal = bound.internal();
    assert.deepEqual(
      Object.keys(internal).sort(),
      ['assertAccess', 'checkQuota', 'db', 'ftsTable', 'grant', 'grantId', 'now', 'readOnly', 'tx'].sort(),
    );
    assert.match(internal.ftsTable, /^fts_g_[0-9a-f]{64}$/);
    const columns = internal.db.prepare(`PRAGMA table_info("${internal.ftsTable}")`).all().map((row) => row.name);
    assert.deepEqual(columns, ['search_text', 'chunk_id', 'revision_id', 'capture_id']);
    const meta = internal.db.prepare('PRAGMA application_id').get();
    assert.equal(meta.application_id, 1464680781);
    assert.equal(internal.db.prepare('PRAGMA user_version').get().user_version, 1);
    assert.equal(store.verify().ok, true);
    store.close();
    const readonly = openStore({ config: f.config, mode: 'readonly', now: () => CLOCK });
    const readBound = readonly.bind('g1');
    assert.equal(readBound.reader().context().readOnly, true);
    assert.equal(readonly.verify().ok, true);
    readonly.close();
    assert.equal(existsSync(f.path), true);
  } finally {
    f.cleanup();
  }
});

test('ingest stores verbatim unicode text and metadata', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    const text = 'Xin chào thế giới 日本語 — café \u{1D49C} \u{10400}';
    const result = bound.ingest(input({ text, revisionLabel: 'first', captureId: 'c1' }));
    assert.equal(result.duplicate, false);
    assert.equal(result.captureId, 'c1');
    assert.match(result.revisionId, /^r_[0-9a-f]{64}$/);
    assert.equal(result.textSha256, sha256Hex(text));
    assert.equal(result.bytes, utf8Bytes(text));
    const revision = bound.reader().getRevision(result.revisionId);
    assert.equal(revision.text, text);
    assert.equal(revision.revisionLabel, 'first');
    assert.equal(revision.sourceUrl, `${ORIGIN}/page`);
    assert.equal(revision.coverage, 'completeWithinScope');
    assert.equal(revision.extractionScope, 'main-frame-loaded-text');
    assert.ok(Object.isFrozen(revision));
    store.close();
  } finally {
    f.cleanup();
  }
});

test('same capture and text is idempotent with deterministic default ids', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    const first = bound.ingest(input({ captureId: 'c1', revisionLabel: 'one' }));
    const second = bound.ingest(input({ captureId: 'c1', revisionLabel: 'one' }));
    assert.equal(second.duplicate, true);
    assert.equal(second.revisionId, first.revisionId);
    assert.equal(second.receivedAt, first.receivedAt);
    const row = bound.internal().db.prepare('SELECT COUNT(*) AS n FROM raw_revisions WHERE grant_id = ?').get('g1');
    assert.equal(row.n, 1);
    const defaultFirst = bound.ingest(input({ text: 'alpha' }));
    assert.match(defaultFirst.captureId, /^c_[0-9a-f]{64}$/);
    const defaultSecond = bound.ingest(input({ text: 'alpha' }));
    assert.equal(defaultSecond.captureId, defaultFirst.captureId);
    assert.equal(defaultSecond.duplicate, true);
    store.close();
  } finally {
    f.cleanup();
  }
});

test('same revision label with different text conflicts', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    bound.ingest(input({ captureId: 'c1', revisionLabel: 'label' }));
    assert.throws(
      () => bound.ingest(input({ captureId: 'c1', revisionLabel: 'label', text: 'different' })),
      code('E_REVISION_CONFLICT'),
    );
    store.close();
  } finally {
    f.cleanup();
  }
});

test('capture identity with a different source url conflicts', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    bound.ingest(input({ captureId: 'c1' }));
    assert.throws(
      () => bound.ingest(input({ captureId: 'c1', sourceUrl: `${ORIGIN}/other`, text: 'other text' })),
      code('E_GRANT_DENIED'),
    );
    store.close();
  } finally {
    f.cleanup();
  }
});

test('rejects invalid text sizes and malformed unicode', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    assert.throws(() => bound.ingest(input({ text: '' })), code('E_BAD_ARGS'));
    assert.throws(() => bound.ingest(input({ text: 'x'.repeat(262145) })), code('E_BAD_ARGS'));
    assert.throws(() => bound.ingest(input({ text: '\ud800' })), code('E_BAD_ARGS'));
    assert.throws(() => bound.ingest(input({ observedAt: 1.5 })), code('E_BAD_ARGS'));
    assert.throws(() => bound.ingest(input({ coverage: 'everything' })), code('E_BAD_ARGS'));
    assert.throws(() => bound.ingest(input({ captureId: 'c'.repeat(257) })), code('E_BAD_ARGS'));
    store.close();
  } finally {
    f.cleanup();
  }
});

test('rejects source urls outside the grant origin or with secrets', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    assert.throws(() => bound.ingest(input({ sourceUrl: 'https://other.example/page' })), code('E_GRANT_DENIED'));
    assert.throws(() => bound.ingest(input({ sourceUrl: `${ORIGIN}/page?token=secret` })), code('E_BAD_ARGS'));
    assert.throws(() => bound.ingest(input({ sourceUrl: `${ORIGIN}/page#frag` })), code('E_BAD_ARGS'));
    assert.throws(() => bound.ingest(input({ sourceUrl: 'https://user:pass@example.com/page' })), code('E_BAD_ARGS'));
    const error = (() => {
      try {
        bound.ingest(input({ sourceUrl: 'https://other.example/page' }));
      } catch (caught) {
        return caught;
      }
      return null;
    })();
    assert.equal(error.message.includes('other.example'), false);
    store.close();
  } finally {
    f.cleanup();
  }
});

test('raw revisions reject updates through the trusted handle', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    const result = bound.ingest(input({ captureId: 'c1' }));
    const db = bound.internal().db;
    assert.throws(
      () => db.prepare('UPDATE raw_revisions SET text = ? WHERE grant_id = ? AND revision_id = ?').run('x', 'g1', result.revisionId),
      /E_RAW_IMMUTABLE/,
    );
    assert.equal(bound.reader().getRevision(result.revisionId).text, input().text);
    store.close();
  } finally {
    f.cleanup();
  }
});

test('capture quota rolls back atomically', () => {
  const f = fixture({ grants: [grant({ maxCaptures: 1 })] });
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    bound.ingest(input({ captureId: 'c1', sourceUrl: `${ORIGIN}/one`, text: 'one' }));
    assert.throws(
      () => bound.ingest(input({ captureId: 'c2', sourceUrl: `${ORIGIN}/two`, text: 'two' })),
      code('E_QUOTA'),
    );
    assert.equal(bound.reader().getCapture('c2'), null);
    assert.equal(bound.reader().getCapture('c1').captureId, 'c1');
    assert.equal(bound.status().counts.captures, 1);
    store.close();
    const reopened = openRw(f, { create: false });
    assert.equal(reopened.bind('g1').reader().getCapture('c2'), null);
    reopened.close();
  } finally {
    f.cleanup();
  }
});

test('byte quota rolls back and keeps prior data readable', () => {
  const f = fixture({ grants: [grant({ maxBytes: 10 })] });
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    bound.ingest(input({ captureId: 'c1', text: 'small' }));
    assert.throws(
      () => bound.ingest(input({ captureId: 'c2', sourceUrl: `${ORIGIN}/two`, text: 'x'.repeat(20) })),
      code('E_QUOTA'),
    );
    assert.equal(bound.reader().getCapture('c2'), null);
    assert.equal(bound.reader().getCapture('c1').captureId, 'c1');
    store.close();
  } finally {
    f.cleanup();
  }
});

test('logical store size quota is enforced inside the transaction', () => {
  const f = fixture({ persistence: { maxStoreBytes: 4096 } });
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    assert.throws(() => bound.ingest(input({ captureId: 'c1' })), code('E_QUOTA'));
    const count = bound.internal().db.prepare('SELECT COUNT(*) AS n FROM captures').get();
    assert.equal(count.n, 0);
    store.close();
  } finally {
    f.cleanup();
  }
});

test('latest revision follows receivedAt then revisionId deterministically', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    const first = bound.ingest(input({ captureId: 'c1', text: 'first' }));
    const second = bound.ingest(input({ captureId: 'c1', text: 'second' }));
    const expected = [first.revisionId, second.revisionId].sort().at(-1);
    assert.equal(bound.reader().getCapture('c1').latestRevisionId, expected);
    store.close();
    const reopened = openRw(f, { create: false });
    assert.equal(reopened.bind('g1').reader().getCapture('c1').latestRevisionId, expected);
    reopened.close();
  } finally {
    f.cleanup();
  }
});

test('getCapture returns metadata without raw text', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    const bodyFixture = 'SECRET_CAPTURE_BODY';
    const result = bound.ingest(input({ captureId: 'c1', text: bodyFixture }));
    const capture = bound.reader().getCapture('c1');
    assert.deepEqual(
      Object.keys(capture).sort(),
      ['bytes', 'captureId', 'firstObservedAt', 'grantId', 'latestRevisionId', 'sourceUrl', 'state'].sort(),
    );
    assert.equal(capture.latestRevisionId, result.revisionId);
    assert.equal(JSON.stringify(capture).includes(bodyFixture), false);
    store.close();
  } finally {
    f.cleanup();
  }
});

test('forgotten captures are invisible and cannot be resurrected', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    const result = bound.ingest(input({ captureId: 'c1' }));
    const db = bound.internal().db;
    db.prepare("UPDATE captures SET state = 'forgotten' WHERE grant_id = ? AND capture_id = ?").run('g1', 'c1');
    assert.equal(bound.reader().getCapture('c1'), null);
    assert.equal(bound.reader().getRevision(result.revisionId), null);
    assert.throws(() => bound.ingest(input({ captureId: 'c1' })), code('E_GRANT_DENIED'));
    assert.equal(bound.reader().getCapture('c1'), null);
    store.close();
  } finally {
    f.cleanup();
  }
});

test('chunks are readable while active and hidden after forget', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    const result = bound.ingest(input({ captureId: 'c1', text: 'first chunk text' }));
    const db = bound.internal().db;
    db.prepare(`INSERT INTO chunks (grant_id, revision_id, capture_id, chunk_id, ordinal, start_offset, end_offset, offset_unit, chunker_version, text, text_sha256, search_text, heading_path, block_kind) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run('g1', result.revisionId, 'c1', 'ch1', 0, 0, 16, 'utf16-code-unit', 'wm06-v1', 'first chunk text', sha256Hex('first chunk text'), 'first chunk text', '', 'paragraph');
    const chunk = bound.reader().getChunk('ch1');
    assert.equal(chunk.text, 'first chunk text');
    assert.equal(chunk.offsetUnit, 'utf16-code-unit');
    assert.ok(Object.isFrozen(chunk));
    db.prepare("UPDATE captures SET state = 'forgotten' WHERE grant_id = ? AND capture_id = ?").run('g1', 'c1');
    assert.equal(bound.reader().getChunk('ch1'), null);
    store.close();
  } finally {
    f.cleanup();
  }
});

test('capture and grant tombstones block ingest', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    const db = bound.internal().db;
    const insert = db.prepare(`INSERT INTO tombstones (tombstone_id, grant_id, kind, target_hash, reason_code, reason_text, created_at, prior_counts_json, schema_version, prev_hash, chain_hash, ledger_seq) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    insert.run('t1', 'g1', 'capture', sha256Hex('c_tomb'), 'forget', 'forgotten capture', CLOCK, '{}', 1, '', 'h1', 1);
    assert.throws(() => bound.ingest(input({ captureId: 'c_tomb' })), code('E_GRANT_DENIED'));
    insert.run('t2', 'g1', 'grant', sha256Hex('g1'), 'revoke', 'revoked grant', CLOCK, '{}', 1, 'h1', 'h2', 2);
    assert.throws(() => bound.ingest(input({ captureId: 'c_other' })), code('E_GRANT_DENIED'));
    store.close();
  } finally {
    f.cleanup();
  }
});

test('retention expiry hides revisions and captures', () => {
  const f = fixture({ grants: [grant({ retentionDays: 1 })] });
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    const result = bound.ingest(input({ captureId: 'c1' }));
    assert.ok(result.expiresAt > CLOCK);
    store.close();
    const later = openStore({ config: f.config, mode: 'readwrite', create: false, now: () => CLOCK + 86400001 });
    const laterBound = later.bind('g1');
    assert.equal(laterBound.reader().getRevision(result.revisionId), null);
    assert.equal(laterBound.reader().getCapture('c1'), null);
    assert.equal(laterBound.status().counts.revisions, 0);
    later.close();
  } finally {
    f.cleanup();
  }
});

test('expired grants allow status but deny data operations', () => {
  const f = fixture({ grants: [grant({ expiresAt: CLOCK + 1000 })] });
  try {
    const store = openRw(f);
    store.bind('g1').ingest(input({ captureId: 'c1' }));
    store.close();
    const expired = openStore({ config: f.config, mode: 'readwrite', create: false, now: () => CLOCK + 1000 });
    const bound = expired.bind('g1');
    assert.equal(bound.status().state, 'expired');
    assert.equal(bound.status().active, false);
    assert.throws(() => bound.reader(), code('E_GRANT_EXPIRED'));
    assert.throws(() => bound.ingest(input({ captureId: 'c2' })), code('E_GRANT_EXPIRED'));
    expired.close();
  } finally {
    f.cleanup();
  }
});

test('revoked grants keep status and trusted internal access while data stays denied', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    bound.ingest(input({ captureId: 'c1' }));
    bound.internal().db.prepare('UPDATE grants SET revoked_at = ? WHERE grant_id = ?').run(CLOCK, 'g1');
    const rebound = store.bind('g1');
    assert.equal(rebound.status().state, 'revoked');
    assert.throws(() => rebound.reader(), code('E_GRANT_REVOKED'));
    assert.throws(() => rebound.ingest(input({ captureId: 'c2' })), code('E_GRANT_REVOKED'));
    assert.equal(typeof rebound.internal().db.prepare, 'function');
    assert.throws(() => rebound.internal().assertAccess('ingest'), code('E_GRANT_REVOKED'));
    store.close();
  } finally {
    f.cleanup();
  }
});

test('status never exposes captured text', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    bound.ingest(input({ captureId: 'c1', text: 'STATUS_SECRET_TEXT' }));
    const serialized = JSON.stringify(bound.status());
    assert.equal(serialized.includes('STATUS_SECRET_TEXT'), false);
    assert.equal(serialized.includes('page'), false);
    assert.equal(JSON.stringify(bound.reader().context()).includes('STATUS_SECRET_TEXT'), false);
    store.close();
  } finally {
    f.cleanup();
  }
});

test('config cannot rebind an existing grant namespace', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    store.bind('g1').ingest(input({ captureId: 'c1' }));
    store.close();
    f.config = makeConfig(f.path, { grants: [grant({ originScope: 'https://changed.example' })] });
    assert.throws(() => openRw(f, { create: false }), code('E_GRANT_DENIED'));
    assert.equal(existsSync(f.path), true);
  } finally {
    f.cleanup();
  }
});

test('mutating raw config after open does not change trusted grants', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    f.config.grants[0].originScope = 'https://evil.example';
    f.config.grants[0].allowRead = false;
    f.config.persistence.maxStoreBytes = 1;
    const bound = store.bind('g1');
    assert.equal(bound.ingest(input({ captureId: 'c1' })).captureId, 'c1');
    assert.throws(
      () => bound.ingest(input({ captureId: 'c2', sourceUrl: 'https://evil.example/page' })),
      code('E_GRANT_DENIED'),
    );
    assert.equal(bound.reader().getCapture('c1').captureId, 'c1');
    store.close();
  } finally {
    f.cleanup();
  }
});

test('loadConfig result opens the store idempotently', () => {
  const f = fixture();
  const configPath = join(f.dir, 'config.json');
  try {
    writeFileSync(configPath, JSON.stringify(f.config));
    const loaded = loadConfig(configPath);
    assert.equal(validateConfig(loaded), loaded);
    const store = openStore({ config: loaded, mode: 'readwrite', create: true, now: () => CLOCK });
    assert.equal(store.bind('g1').reader().context().grantId, 'g1');
    store.close();
  } finally {
    f.cleanup();
  }
});

test('resolveGrant uses an injected clock for expiry', () => {
  const config = validateConfig(makeConfig('/tmp/wm04-unused.sqlite3', { grants: [grant({ expiresAt: 1000 })] }));
  assert.equal(resolveGrant(config, 'g1', 999).grantId, 'g1');
  assert.throws(() => resolveGrant(config, 'g1', 1000), code('E_GRANT_EXPIRED'));
  assert.throws(() => resolveGrant(config, 'missing', 999), code('E_GRANT_DENIED'));
});

test('readonly mode performs no database writes', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const result = store.bind('g1').ingest(input({ captureId: 'c1' }));
    store.close();
    const before = hashFile(f.path);
    const readonly = openStore({ config: f.config, mode: 'readonly', now: () => CLOCK });
    const bound = readonly.bind('g1');
    assert.equal(bound.reader().getRevision(result.revisionId).text, input().text);
    assert.throws(() => bound.ingest(input({ captureId: 'c2' })), code('E_READONLY'));
    assert.equal(readonly.verify().ok, true);
    readonly.close();
    assert.equal(hashFile(f.path), before);
  } finally {
    f.cleanup();
  }
});

test('incompatible schema is rejected before pragmas and preserved', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wm04-store-'));
  const path = join(dir, 'memory.sqlite3');
  const config = makeConfig(path);
  try {
    const foreign = new DatabaseSync(path);
    foreign.exec('CREATE TABLE other (x TEXT)');
    foreign.close();
    const before = hashFile(path);
    assert.throws(
      () => openStore({ config, mode: 'readwrite', now: () => CLOCK }),
      code('E_DB_INCOMPATIBLE'),
    );
    assert.equal(hashFile(path), before);
    assert.equal(existsSync(path), true);
    const probe = new DatabaseSync(path, { readOnly: true });
    const mode = probe.prepare('PRAGMA journal_mode').get().journal_mode;
    probe.close();
    assert.notEqual(mode, 'wal');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('corrupt store is preserved and reported', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wm04-store-'));
  const path = join(dir, 'memory.sqlite3');
  const config = makeConfig(path);
  try {
    writeFileSync(path, Buffer.from('this is definitely not a sqlite database'));
    const before = hashFile(path);
    assert.throws(
      () => openStore({ config, mode: 'readwrite', now: () => CLOCK }),
      code('E_DB_CORRUPT'),
    );
    assert.equal(hashFile(path), before);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('symlinked store directories are rejected', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'wm04-store-'));
  const real = join(dir, 'real');
  const link = join(dir, 'link');
  mkdirSync(real);
  try {
    try {
      symlinkSync(real, link, process.platform === 'win32' ? 'junction' : 'dir');
    } catch (error) {
      t.skip(`symlink unavailable: ${error.code}`);
      return;
    }
    const config = makeConfig(join(link, 'memory.sqlite3'));
    assert.throws(
      () => openStore({ config, mode: 'readwrite', create: true, now: () => CLOCK }),
      code('E_PATH_DENIED'),
    );
    assert.equal(existsSync(join(real, 'memory.sqlite3')), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('network and unc paths are rejected generically', () => {
  const f = fixture();
  try {
    f.config.persistence.path = '\\\\server\\share\\memory.sqlite3';
    assert.throws(() => openRw(f), (error) => {
      assert.equal(error.code, 'E_PATH_DENIED');
      assert.equal(error.message.includes('server'), false);
      return true;
    });
    f.config.persistence.path = '//server/share/memory.sqlite3';
    assert.throws(() => openRw(f), code('E_PATH_DENIED'));
  } finally {
    f.cleanup();
  }
});

test('derived rows cascade when a capture row is removed by privacy tooling', () => {
  const f = fixture();
  try {
    const store = openRw(f);
    const bound = store.bind('g1');
    const result = bound.ingest(input({ captureId: 'c1' }));
    const db = bound.internal().db;
    db.prepare(`INSERT INTO chunks (grant_id, revision_id, capture_id, chunk_id, ordinal, start_offset, end_offset, offset_unit, chunker_version, text, text_sha256, search_text, heading_path, block_kind) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run('g1', result.revisionId, 'c1', 'ch1', 0, 0, 4, 'utf16-code-unit', 'wm06-v1', 'text', sha256Hex('text'), 'text', '', 'paragraph');
    db.prepare('DELETE FROM captures WHERE grant_id = ? AND capture_id = ?').run('g1', 'c1');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM raw_revisions').get().n, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM chunks').get().n, 0);
    store.close();
  } finally {
    f.cleanup();
  }
});

test('grant isolation keeps captures and indexes separate across binds', () => {
  const f = fixture({
    grants: [
      grant({ grantId: 'g1', originScope: 'https://example.com' }),
      grant({ grantId: 'g2', workspaceId: 'ws2', browserInstanceId: 'br2', originScope: 'https://second.example', label: 'Second' }),
    ],
    mcp: { grantId: 'g1' },
  });
  try {
    const store = openRw(f);
    const first = store.bind('g1');
    const second = store.bind('g2');
    const one = first.ingest(input({ captureId: 'c1', text: 'alpha only' }));
    const two = second.ingest(input({ captureId: 'c1', sourceUrl: 'https://second.example/page', text: 'beta only' }));
    assert.notEqual(one.revisionId, two.revisionId);
    assert.equal(first.reader().getRevision(two.revisionId), null);
    assert.equal(second.reader().getRevision(one.revisionId), null);
    assert.equal(first.reader().getCapture('c1').sourceUrl, 'https://example.com/page');
    assert.equal(second.reader().getCapture('c1').sourceUrl, 'https://second.example/page');
    assert.notEqual(first.internal().ftsTable, second.internal().ftsTable);
    assert.match(first.internal().ftsTable, /^fts_g_[0-9a-f]{64}$/);
    assert.match(second.internal().ftsTable, /^fts_g_[0-9a-f]{64}$/);
    assert.equal(first.reader().context().grantId, 'g1');
    assert.equal(second.reader().context().grantId, 'g2');
    assert.equal(first.status().counts.revisions, 1);
    assert.equal(second.status().counts.revisions, 1);
    assert.throws(
      () => first.ingest(input({ captureId: 'c9', sourceUrl: 'https://second.example/page', text: 'cross origin' })),
      code('E_GRANT_DENIED'),
    );
    const rebound = store.bind('g1');
    assert.equal(rebound.reader().getRevision(one.revisionId).text, 'alpha only');
    assert.equal(rebound.reader().getRevision(two.revisionId), null);
    assert.throws(() => store.bind('g3'), code('E_GRANT_DENIED'));
    store.close();
    const readonly = openStore({ config: f.config, mode: 'readonly', now: () => CLOCK });
    assert.equal(readonly.bind('g2').reader().getRevision(two.revisionId).text, 'beta only');
    readonly.close();
  } finally {
    f.cleanup();
  }
});

test('generic failures do not echo filesystem paths or input values', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wm04-store-'));
  try {
    assert.throws(
      () => loadConfig(join(dir, 'missing-config.json')),
      (error) => {
        assert.equal(error.code, 'E_CONFIG');
        assert.equal(error.message.includes(dir), false);
        return true;
      },
    );
    const config = makeConfig(join(dir, 'missing', 'memory.sqlite3'));
    assert.throws(
      () => openStore({ config, mode: 'readonly', now: () => CLOCK }),
      (error) => {
        assert.equal(error.code, 'E_DB_UNAVAILABLE');
        assert.equal(error.message.includes(dir), false);
        return true;
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
