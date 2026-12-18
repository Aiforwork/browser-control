import { closeSync, fstatSync, openSync, readFileSync, readSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { CHUNKER_VERSION, rebuild } from './chunks.mjs';
import { loadConfig } from './config.mjs';
import { fail } from './errors.mjs';
import { LINK_EXTRACTOR_VERSION, indexLinks } from './links.mjs';
import { exportGrant, forgetCapture, importGrant, pruneExpired, reindex, revokeGrant, verifyStore } from './privacy.mjs';
import { openStore } from './store.mjs';
import { sha256Hex } from './text.mjs';

const OK = 0;
const FAILED = 1;
const USAGE = 2;
const MAX_INPUT_BYTES = 1048576;
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

const COMMANDS = new Map([
  ['help', { scope: 'none', flags: ['help'], mutating: false }],
  ['init', { scope: 'store', flags: ['config', 'confirm', 'help'], mutating: true }],
  ['verify', { scope: 'store', flags: ['config', 'confirm', 'help'], mutating: false }],
  ['status', { scope: 'grant', flags: ['config', 'grant', 'confirm', 'help'], mutating: false }],
  ['ingest', { scope: 'grant', flags: ['config', 'grant', 'input', 'confirm', 'help'], mutating: true }],
  ['forget', { scope: 'grant', flags: ['config', 'grant', 'capture', 'confirm', 'help'], mutating: true }],
  ['revoke', { scope: 'grant', flags: ['config', 'grant', 'confirm', 'help'], mutating: true }],
  ['prune', { scope: 'grant', flags: ['config', 'grant', 'confirm', 'help'], mutating: true }],
  ['export', { scope: 'grant', flags: ['config', 'grant', 'out', 'confirm', 'help'], mutating: true }],
  ['import', { scope: 'grant', flags: ['config', 'grant', 'file', 'confirm', 'help'], mutating: true }],
  ['reindex', { scope: 'grant', flags: ['config', 'grant', 'confirm', 'help'], mutating: true }],
]);
const VALUE_FLAGS = new Set(['config', 'grant', 'input', 'capture', 'out', 'file']);
const REDACTED_KEYS = new Set(['out', 'file', 'path', 'storePath', 'configPath', 'grantId', 'text', 'sourceUrl', 'reasonText']);
const HELP_TEXT = [
  'Usage: runManage <command> [flags]',
  'Commands: help init verify status ingest forget revoke prune export import reindex',
  'Every mutation requires --confirm before any store or filesystem access.',
  'init/verify take --config; grant commands take --config and --grant.',
].join('\n');

function isPlainRecord(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function pathish(value) {
  return value.includes('\\') || value.includes('/')
    || /^[A-Za-z]:/.test(value) || value.startsWith('\\\\');
}

function clean(value) {
  if (Array.isArray(value)) return value.map((entry) => clean(entry));
  if (isPlainRecord(value)) {
    const output = {};
    for (const [name, entry] of Object.entries(value)) {
      if (REDACTED_KEYS.has(name)) continue;
      if (typeof entry === 'string' && pathish(entry)) continue;
      const projected = clean(entry);
      if (projected !== undefined) output[name] = projected;
    }
    return output;
  }
  if (typeof value === 'string' && pathish(value)) return undefined;
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol') return undefined;
  return value;
}

function usage(message) {
  const error = new Error(message);
  error.usage = true;
  return error;
}

function writer(target, fallback) {
  if (typeof target === 'function') return (text) => { target(text); };
  if (target !== null && typeof target === 'object' && typeof target.write === 'function') {
    return (text) => { target.write(text); };
  }
  return fallback;
}

function resolveCwd(value) {
  if (value === undefined) return process.cwd();
  if (typeof value !== 'string' || value.length === 0) throw usage('cwd must be a non-empty string.');
  return resolve(value);
}

function parse(argv, command) {
  if (!Array.isArray(argv)) throw usage('argv must be an array of strings.');
  const spec = COMMANDS.get(command);
  const values = new Map();
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (typeof token !== 'string' || token.length === 0) throw usage('Arguments must be non-empty strings.');
    if (!token.startsWith('--')) throw usage('Unexpected positional argument.');
    const name = token.slice(2);
    if (!spec.flags.includes(name)) throw usage('Unsupported flag for this command.');
    if (values.has(name)) throw usage('Duplicate flag.');
    if (VALUE_FLAGS.has(name)) {
      const next = argv[index + 1];
      if (typeof next !== 'string' || next.length === 0 || next.startsWith('--')) {
        throw usage('Flag requires a value.');
      }
      values.set(name, next);
      index += 1;
    } else {
      values.set(name, true);
    }
  }
  return values;
}

function requireFlag(values, name) {
  const value = values.get(name);
  if (typeof value !== 'string' || value.length === 0) throw usage('Missing required flag.');
  return value;
}

function readIngestInput(path) {
  let handle;
  try {
    handle = openSync(path, 'r');
  } catch {
    fail('E_IO', 'Ingest input cannot be opened.', 'Pass an existing JSON file.');
  }
  try {
    let stat;
    try {
      stat = fstatSync(handle);
    } catch {
      fail('E_IO', 'Ingest input cannot be inspected.', 'Pass an existing JSON file.');
    }
    if (!stat.isFile()) fail('E_BAD_ARGS', 'Ingest input must be a regular file.', 'Pass a JSON file.');
    if (!Number.isSafeInteger(stat.size) || stat.size < 1 || stat.size > MAX_INPUT_BYTES) {
      fail('E_BAD_ARGS', 'Ingest input is outside the allowed size.', 'Use a bounded JSON object.');
    }
    const buffer = Buffer.alloc(MAX_INPUT_BYTES + 1);
    let read = 0;
    try {
      for (;;) {
        if (read >= buffer.length) {
          fail('E_BAD_ARGS', 'Ingest input is outside the allowed size.', 'Use a bounded JSON object.');
        }
        const chunk = readSync(handle, buffer, read, buffer.length - read, read);
        if (chunk === 0) break;
        read += chunk;
        if (read > MAX_INPUT_BYTES) {
          fail('E_BAD_ARGS', 'Ingest input is outside the allowed size.', 'Use a bounded JSON object.');
        }
      }
    } catch (error) {
      if (error && typeof error.code === 'string' && error.code.startsWith('E_')) throw error;
      fail('E_IO', 'Ingest input could not be read.', 'Pass a readable JSON file.');
    }
    if (read === 0) fail('E_BAD_ARGS', 'Ingest input is empty.', 'Use a JSON object.');
    let text;
    try {
      text = UTF8.decode(buffer.subarray(0, read));
    } catch {
      fail('E_BAD_ARGS', 'Ingest input is not valid UTF-8.', 'Save the file as UTF-8.');
    }
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      fail('E_BAD_ARGS', 'Ingest input is not valid JSON.', 'Pass a JSON object.');
    }
    if (!isPlainRecord(parsed)) fail('E_BAD_ARGS', 'Ingest input must be a JSON object.', 'Pass a JSON object.');
    return parsed;
  } finally {
    closeSync(handle);
  }
}

export function productionIndexer(internal, options = undefined) {
  const now = isPlainRecord(options) && Number.isSafeInteger(options.now) ? options.now : internal.now();
  const chunked = rebuild(internal, { now });
  const blocked = new Set(internal.db
    .prepare('SELECT kind, target_hash FROM tombstones WHERE grant_id = ?')
    .all(internal.grantId)
    .map((row) => `${row.kind}\u0000${row.target_hash}`));
  const revisions = internal.db
    .prepare("SELECT r.revision_id, r.capture_id FROM raw_revisions r JOIN captures c ON c.grant_id = r.grant_id AND c.capture_id = r.capture_id WHERE r.grant_id = ? AND c.state = 'active' AND r.expires_at > ? ORDER BY r.received_at, r.revision_id")
    .all(internal.grantId, now);
  let indexedLinks = 0;
  for (const row of revisions) {
    if (blocked.has(`grant\u0000${sha256Hex(internal.grantId)}`)) break;
    if (blocked.has(`capture\u0000${sha256Hex(row.capture_id)}`)) continue;
    if (blocked.has(`expiry\u0000${sha256Hex(row.revision_id)}`)) continue;
    try {
      indexedLinks += indexLinks(internal, row.revision_id, { now }).indexedLinks;
    } catch (error) {
      if (!error || error.code !== 'E_NOT_FOUND') throw error;
    }
  }
  internal.checkQuota();
  return Object.freeze({
    revisions: chunked.revisions,
    indexedChunks: chunked.indexedChunks,
    indexedLinks,
    chunkerVersion: CHUNKER_VERSION,
    linkExtractorVersion: LINK_EXTRACTOR_VERSION,
  });
}

function resolveClock(now) {
  if (typeof now === 'number' && Number.isSafeInteger(now) && now >= 0) return () => now;
  if (typeof now === 'function') return now;
  return Date.now;
}

function errorPayload(error) {
  const code = error && typeof error.code === 'string' && error.code.startsWith('E_') ? error.code : 'E_INTERNAL';
  const message = code === 'E_INTERNAL' ? 'Command failed.' : String(error.message ?? 'Command failed.');
  const hint = code === 'E_INTERNAL' ? 'Retry with valid input.' : String(error.hint ?? 'Fix the command input.');
  return { error: code, message, hint };
}

function assertVerified(report, store) {
  if (!report || report.ok !== true) {
    fail('E_DB_CORRUPT', 'Store verification failed.', 'Quarantine the store and inspect it read-only.');
  }
  verifyStore(store);
}

export function runManage(argv, options = undefined) {
  const opts = isPlainRecord(options) ? options : {};
  const stdout = writer(opts.stdout, (text) => process.stdout.write(text));
  const stderr = writer(opts.stderr, (text) => process.stderr.write(text));
  const clock = resolveClock(opts.now);
  const indexer = typeof opts.indexer === 'function' ? opts.indexer : null;

  let cwd;
  let store = null;
  try {
    cwd = resolveCwd(opts.cwd);
    const tokens = Array.isArray(argv) ? argv : [];
    const first = tokens.length === 0 ? 'help' : tokens[0];
    if (first === '--help' || first === '-h') {
      stdout(`${HELP_TEXT}\n`);
      return OK;
    }
    if (typeof first !== 'string' || !COMMANDS.has(first)) throw usage('Unknown command.');
    const spec = COMMANDS.get(first);
    const values = parse(tokens.slice(1), first);
    if (first === 'help' || values.get('help') === true) {
      stdout(`${HELP_TEXT}\n`);
      return OK;
    }
    if (spec.mutating && values.get('confirm') !== true) {
      throw usage('Mutation requires --confirm before any access.');
    }
    const configPath = resolve(cwd, requireFlag(values, 'config'));
    if (first === 'init' || first === 'verify') {
      if (values.has('grant')) throw usage('Store commands do not accept --grant.');
    } else {
      requireFlag(values, 'grant');
    }
    const targets = {
      input: first === 'ingest' ? resolve(cwd, requireFlag(values, 'input')) : null,
      capture: first === 'forget' ? requireFlag(values, 'capture') : null,
      out: first === 'export' ? resolve(cwd, requireFlag(values, 'out')) : null,
      file: first === 'import' ? resolve(cwd, requireFlag(values, 'file')) : null,
    };

    const config = loadConfig(configPath);
    const now = clock();
    const storeOptions = { config, now: () => now };

    if (first === 'init') {
      store = openStore({ ...storeOptions, mode: 'readwrite', create: true });
      const report = store.verify();
      assertVerified(report, store);
      store.close();
      store = null;
      stdout(`${JSON.stringify({ command: first, status: 'ready', ...clean(report) })}\n`);
      return OK;
    }
    if (first === 'verify') {
      store = openStore({ ...storeOptions, mode: 'readonly', create: false });
      const report = store.verify();
      assertVerified(report, store);
      store.close();
      store = null;
      stdout(`${JSON.stringify({ command: first, status: 'verified', ...clean(report) })}\n`);
      return OK;
    }

    const grantId = requireFlag(values, 'grant');
    if (first === 'ingest') {
      store = openStore({ ...storeOptions, mode: 'readwrite', create: false });
      const bound = store.bind(grantId);
      const payload = readIngestInput(targets.input);
      const result = bound.ingest(payload);
      const output = { command: first, captureId: result.captureId, revisionId: result.revisionId, bytes: result.bytes };
      store.close();
      store = null;
      stdout(`${JSON.stringify(clean(output))}\n`);
      return OK;
    }
    if (first === 'status') {
      store = openStore({ ...storeOptions, mode: 'readonly', create: false });
      const status = store.bind(grantId).status();
      store.close();
      store = null;
      stdout(`${JSON.stringify({ command: first, ...clean(status) })}\n`);
      return OK;
    }
    if (first === 'export') {
      store = openStore({ ...storeOptions, mode: 'readwrite', create: false });
      const result = exportGrant(store.bind(grantId), { out: targets.out, now });
      store.close();
      store = null;
      stdout(`${JSON.stringify({ command: first, ...clean(result) })}\n`);
      return OK;
    }
    if (first === 'import') {
      store = openStore({ ...storeOptions, mode: 'readwrite', create: false });
      const result = importGrant(store.bind(grantId), { file: targets.file, now });
      store.close();
      store = null;
      stdout(`${JSON.stringify({ command: first, ...clean(result) })}\n`);
      return OK;
    }

    store = openStore({ ...storeOptions, mode: 'readwrite', create: false });
    if (first === 'forget') {
      const result = forgetCapture(store.bind(grantId), targets.capture, { now });
      store.close();
      store = null;
      stdout(`${JSON.stringify({ command: first, ...clean(result) })}\n`);
      return OK;
    }
    if (first === 'revoke') {
      const result = revokeGrant(store, grantId, { now });
      store.close();
      store = null;
      stdout(`${JSON.stringify({ command: first, ...clean(result) })}\n`);
      return OK;
    }
    if (first === 'prune') {
      const result = pruneExpired(store.bind(grantId), { now });
      store.close();
      store = null;
      stdout(`${JSON.stringify({ command: first, ...clean(result) })}\n`);
      return OK;
    }
    if (first === 'reindex') {
      const result = reindex(store.bind(grantId), { now, indexer: indexer ?? undefined });
      store.close();
      store = null;
      stdout(`${JSON.stringify({ command: first, ...clean(result) })}\n`);
      return OK;
    }
    throw usage('Unknown command.');
  } catch (error) {
    if (store !== null) {
      try {
        store.close();
      } catch {}
    }
    if (error && error.usage === true) {
      stderr(`${JSON.stringify({ error: 'E_USAGE', message: error.message, hint: 'Run help for usage.' })}\n`);
      return USAGE;
    }
    stderr(`${JSON.stringify(errorPayload(error))}\n`);
    return FAILED;
  } finally {
    if (store !== null) {
      try {
        store.close();
      } catch {}
    }
  }
}

const invokedDirectly = typeof process !== 'undefined'
  && Array.isArray(process.argv)
  && typeof process.argv[1] === 'string'
  && process.argv[1].length > 0
  && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  process.exitCode = runManage(process.argv.slice(2), {
    stdout: process.stdout,
    stderr: process.stderr,
    indexer: productionIndexer,
  });
}
