import { createHash } from 'node:crypto';
import { fail } from './errors.mjs';
import { canonicalJson, normalizeSearchText, sha256Hex } from './text.mjs';

export const CHUNKER_VERSION = 'wm06-chunk-v1';
export const OFFSET_UNIT = 'utf16-code-unit';

const MAX_UTF8_BYTES = 262144;
const MAX_CHUNK_UNITS = 2048;
const WHITESPACE_WINDOW = 256;
const ENCODER = new TextEncoder();
const HEADING_LINE = /^(#{1,6})[ \t]+(.*)$/;
const BLANK_LINE = /^[ \t\r]*$/;

export class ChunkPlannerError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ChunkPlannerError';
    this.code = code;
  }
}

function badArgs() {
  return new ChunkPlannerError('E_BAD_ARGS', 'planChunks requires a well-formed string.');
}

function tooLarge() {
  return new ChunkPlannerError('E_ENTRY_TOO_LARGE', 'text exceeds the maximum UTF-8 byte size.');
}

function assertText(text) {
  if (typeof text !== 'string' || !text.isWellFormed()) throw badArgs();
  if (ENCODER.encode(text).length > MAX_UTF8_BYTES) throw tooLarge();
}

function toLines(text) {
  const lines = [];
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] !== '\n') continue;
    lines.push(lineAt(text, start, index));
    start = index + 1;
  }
  if (start < text.length) lines.push(lineAt(text, start, text.length));
  return lines;
}

function lineAt(text, start, end) {
  const raw = text.slice(start, end);
  return {
    text: end < text.length ? text.slice(start, end + 1) : raw,
    content: raw.endsWith('\r') ? raw.slice(0, -1) : raw,
  };
}

function headingOf(content) {
  const match = HEADING_LINE.exec(content);
  if (!match) return null;
  const title = match[2].trim();
  if (title === '') return null;
  return { level: match[1].length, title };
}

function isTableLine(content) {
  if (BLANK_LINE.test(content)) return false;
  let pipes = 0;
  for (const char of content) if (char === '|') pipes += 1;
  if (pipes >= 2) return true;
  return content.includes('\t') && content.replace(/\t/g, '').trim() !== '';
}

function buildBlocks(text) {
  const blocks = [];
  let current = null;
  let prefix = '';

  const close = () => {
    if (current !== null) blocks.push(current);
    current = null;
  };

  for (const line of toLines(text)) {
    const blank = BLANK_LINE.test(line.content);
    if (blank) {
      if (current === null) {
        prefix += line.text;
      } else {
        current.text += line.text;
        current.endsBlank = true;
      }
      continue;
    }
    if (current !== null && current.endsBlank) close();
    const heading = headingOf(line.content);
    if (heading !== null) {
      close();
      current = { kind: 'heading', heading, text: prefix + line.text, endsBlank: false };
      prefix = '';
      continue;
    }
    if (isTableLine(line.content)) {
      if (current !== null && current.kind === 'table') {
        current.text += line.text;
      } else {
        close();
        current = { kind: 'table', heading: null, text: prefix + line.text, endsBlank: false };
        prefix = '';
      }
      continue;
    }
    if (current === null) {
      current = { kind: 'text', heading: null, text: prefix + line.text, endsBlank: false };
      prefix = '';
      continue;
    }
    if (current.kind === 'table') {
      close();
      current = { kind: 'text', heading: null, text: line.text, endsBlank: false };
      continue;
    }
    current.text += line.text;
  }

  close();
  if (prefix !== '') blocks.push({ kind: 'text', heading: null, text: prefix, endsBlank: true });
  return blocks;
}

function isHighSurrogate(code) {
  return code >= 0xd800 && code <= 0xdbff;
}

function splitPoint(rest) {
  const limit = MAX_CHUNK_UNITS;
  let whitespace = -1;
  for (let index = limit - 1; index >= 0; index -= 1) {
    const char = rest[index];
    if (char === ' ' || char === '\t' || char === '\n' || char === '\r' || char === '\f' || char === '\v') {
      whitespace = index;
      break;
    }
  }
  if (whitespace >= limit - WHITESPACE_WINDOW) return whitespace + 1;
  if (isHighSurrogate(rest.charCodeAt(limit - 1)) && limit < rest.length) return limit - 1;
  return limit;
}

function splitLongLine(text) {
  const parts = [];
  let rest = text;
  while (rest.length > MAX_CHUNK_UNITS) {
    const cut = splitPoint(rest);
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest !== '') parts.push(rest);
  return parts;
}

function splitText(text) {
  const pieces = [];
  let buffer = '';
  for (const line of toLines(text)) {
    if (line.text.length > MAX_CHUNK_UNITS) {
      if (buffer !== '') {
        pieces.push(buffer);
        buffer = '';
      }
      const parts = splitLongLine(line.text);
      for (let index = 0; index < parts.length - 1; index += 1) pieces.push(parts[index]);
      buffer = parts[parts.length - 1];
      continue;
    }
    if (buffer.length + line.text.length > MAX_CHUNK_UNITS) {
      pieces.push(buffer);
      buffer = line.text;
      continue;
    }
    buffer += line.text;
  }
  if (buffer !== '') pieces.push(buffer);
  return pieces;
}

function toUnits(blocks) {
  const units = [];
  for (const block of blocks) {
    const pieces = splitText(block.text);
    pieces.forEach((piece, index) => {
      units.push({
        text: piece,
        heading: block.heading,
        startsChunk: index === 0 && block.heading !== null,
        endsBlock: index === pieces.length - 1 && block.endsBlank,
      });
    });
  }
  return units;
}

function pushHeading(stack, heading) {
  while (stack.length > 0 && stack[stack.length - 1].level >= heading.level) stack.pop();
  stack.push(heading);
}

function classify(text) {
  const kinds = new Set();
  for (const line of toLines(text)) {
    if (BLANK_LINE.test(line.content)) continue;
    if (headingOf(line.content) !== null) kinds.add('heading');
    else if (isTableLine(line.content)) kinds.add('table');
    else kinds.add('paragraph');
  }
  if (kinds.size === 0) return 'paragraph';
  if (kinds.size === 1) return kinds.values().next().value;
  return 'mixed';
}

function normalizeSearch(text) {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[đĐ]/g, (char) => (char === 'đ' ? 'd' : 'D'))
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function hashText(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function assemble(units) {
  const chunks = [];
  const stack = [];
  let current = null;

  const snapshot = () => Object.freeze(stack.map((entry) => entry.title));
  const start = () => {
    current = { text: '', headingPath: snapshot() };
  };
  const flush = () => {
    if (current === null || current.text === '') return;
    const text = current.text;
    chunks.push(
      Object.freeze({
        ordinal: chunks.length,
        startOffset: 0,
        endOffset: 0,
        text,
        textSha256: hashText(text),
        searchText: normalizeSearch(text),
        headingPath: current.headingPath,
        blockKind: classify(text),
      }),
    );
    current = null;
  };

  for (const unit of units) {
    if (unit.startsChunk) {
      flush();
      pushHeading(stack, unit.heading);
      start();
    } else if (current === null) {
      start();
    } else if (current.text.length + unit.text.length > MAX_CHUNK_UNITS) {
      flush();
      start();
    }
    current.text += unit.text;
    if (unit.endsBlock) flush();
  }
  flush();
  return chunks;
}

function withOffsets(chunks) {
  let cursor = 0;
  return chunks.map((chunk) => {
    const startOffset = cursor;
    cursor += chunk.text.length;
    return Object.freeze({
      ordinal: chunk.ordinal,
      startOffset,
      endOffset: cursor,
      text: chunk.text,
      textSha256: chunk.textSha256,
      searchText: chunk.searchText,
      headingPath: chunk.headingPath,
      blockKind: chunk.blockKind,
    });
  });
}

export function planChunks(text) {
  assertText(text);
  const chunks = withOffsets(assemble(toUnits(buildBlocks(text))));
  return Object.freeze({
    chunks: Object.freeze(chunks),
    totalChars: text.length,
    chunkerVersion: CHUNKER_VERSION,
    offsetUnit: OFFSET_UNIT,
  });
}

const MAX_REVISION_ID = 256;
const FTS_PREFIX = 'fts_g_';
const REVISION_COLUMNS = 'revision_id, capture_id, text, text_sha256, expires_at';
const CHUNK_COLUMNS = 'chunk_id, revision_id, capture_id, ordinal, start_offset, end_offset, offset_unit, chunker_version, text, text_sha256, search_text, heading_path, block_kind';
const FTS_COLUMNS = 'search_text, chunk_id, revision_id, capture_id';

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function badOptions(message) {
  fail('E_BAD_ARGS', message, 'Pass a trusted internal handle and a { now } option object.');
}

function expectedFtsTable(grantId) {
  return `${FTS_PREFIX}${sha256Hex(grantId)}`;
}

function readHandleField(handle, name) {
  const descriptor = Object.getOwnPropertyDescriptor(handle, name);
  if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
    badOptions(`internal.${name} must be a plain data property.`);
  }
  return descriptor.value;
}

function assertInternal(internal) {
  if (!isPlainObject(internal)) badOptions('internal must be a plain object.');
  if (Object.getOwnPropertySymbols(internal).length > 0) badOptions('internal must not carry symbols.');
  const grantId = readHandleField(internal, 'grantId');
  if (typeof grantId !== 'string' || grantId.length === 0) badOptions('internal.grantId must be a non-empty string.');
  const db = readHandleField(internal, 'db');
  if (!db || typeof db !== 'object' || typeof db.prepare !== 'function') badOptions('internal.db must be a database handle.');
  const ftsTable = readHandleField(internal, 'ftsTable');
  if (typeof ftsTable !== 'string' || ftsTable.length === 0) badOptions('internal.ftsTable must be a non-empty string.');
  const expected = expectedFtsTable(grantId);
  if (ftsTable !== expected) badOptions('internal.ftsTable does not match the grant namespace.');
  const tx = readHandleField(internal, 'tx');
  if (typeof tx !== 'function') badOptions('internal.tx must be a function.');
  const now = readHandleField(internal, 'now');
  if (typeof now !== 'function') badOptions('internal.now must be a function.');
  const assertAccess = readHandleField(internal, 'assertAccess');
  if (typeof assertAccess !== 'function') badOptions('internal.assertAccess must be a function.');
  const checkQuota = readHandleField(internal, 'checkQuota');
  if (typeof checkQuota !== 'function') badOptions('internal.checkQuota must be a function.');
  const readOnly = readHandleField(internal, 'readOnly');
  if (typeof readOnly !== 'boolean') badOptions('internal.readOnly must be a boolean.');
  return { db, ftsTable, tx, now, grantId, assertAccess, checkQuota, readOnly };
}

function assertTimestamp(value) {
  if (!Number.isSafeInteger(value) || value < 0) {
    fail('E_BAD_ARGS', 'now must be a non-negative safe integer timestamp.', 'Pass a millisecond timestamp or omit it.');
  }
  return value;
}

function resolveNow(handle, options) {
  if (options === undefined) return assertTimestamp(handle.now());
  if (!isPlainObject(options)) {
    fail('E_BAD_ARGS', 'Options must be a plain object.', 'Pass an options object or omit it.');
  }
  if (Object.getOwnPropertySymbols(options).length > 0) {
    fail('E_BAD_ARGS', 'Options must not carry symbols.', 'Pass only a now property.');
  }
  for (const name of Object.getOwnPropertyNames(options)) {
    if (name !== 'now') {
      fail('E_BAD_ARGS', 'Options contain an unsupported property.', 'Pass only a now property.');
    }
  }
  if (!Object.prototype.hasOwnProperty.call(options, 'now')) return assertTimestamp(handle.now());
  const descriptor = Object.getOwnPropertyDescriptor(options, 'now');
  if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
    fail('E_BAD_ARGS', 'Options.now must be a plain data property.', 'Pass a millisecond timestamp.');
  }
  return assertTimestamp(descriptor.value);
}

function hashFor(value) {
  return sha256Hex(value);
}

function tombstoneBlockers(db, grantId) {
  const rows = db.prepare('SELECT kind, target_hash FROM tombstones WHERE grant_id = ?').all(grantId);
  const capture = new Set();
  const expiry = new Set();
  let grantBlocked = false;
  for (const row of rows) {
    if (row.kind === 'grant') grantBlocked = grantBlocked || row.target_hash === hashFor(grantId);
    else if (row.kind === 'capture') capture.add(row.target_hash);
    else if (row.kind === 'expiry') expiry.add(row.target_hash);
  }
  return { grantBlocked, capture, expiry };
}

function blockedBy(blockers, captureId, revisionId) {
  return blockers.grantBlocked
    || blockers.capture.has(hashFor(captureId))
    || blockers.expiry.has(hashFor(revisionId));
}

function notFound() {
  return fail('E_NOT_FOUND', 'Revision is not available for indexing.', 'Capture the page again or pick a stored revision.');
}

function chunkRowFor(grantId, revision, captureId, chunk) {
  return {
    grant_id: grantId,
    revision_id: revision,
    capture_id: captureId,
    chunk_id: `k_${sha256Hex(canonicalJson([grantId, revision, CHUNKER_VERSION, chunk.ordinal, chunk.startOffset, chunk.endOffset]))}`,
    ordinal: chunk.ordinal,
    start_offset: chunk.startOffset,
    end_offset: chunk.endOffset,
    offset_unit: OFFSET_UNIT,
    chunker_version: CHUNKER_VERSION,
    text: chunk.text,
    text_sha256: chunk.textSha256,
    search_text: normalizeSearchText(chunk.text),
    heading_path: canonicalJson(chunk.headingPath),
    block_kind: chunk.blockKind,
  };
}

function readChunkRows(db, grantId, revisionId) {
  if (revisionId === null) {
    return db.prepare(`SELECT ${CHUNK_COLUMNS} FROM chunks WHERE grant_id = ? ORDER BY revision_id, ordinal`).all(grantId);
  }
  return db.prepare(`SELECT ${CHUNK_COLUMNS} FROM chunks WHERE grant_id = ? AND revision_id = ? ORDER BY ordinal`).all(grantId, revisionId);
}

function readFtsRows(db, table, revisionId) {
  if (revisionId === null) {
    return db.prepare(`SELECT ${FTS_COLUMNS} FROM "${table}" ORDER BY chunk_id`).all();
  }
  return db.prepare(`SELECT ${FTS_COLUMNS} FROM "${table}" WHERE revision_id = ? ORDER BY chunk_id`).all(revisionId);
}

function chunkSignature(rows) {
  return rows
    .map((row) => canonicalJson([
      row.chunk_id, row.revision_id, row.capture_id, row.ordinal, row.start_offset, row.end_offset,
      row.offset_unit, row.chunker_version, row.text, row.text_sha256, row.search_text,
      row.heading_path, row.block_kind,
    ]))
    .sort();
}

function ftsSignature(rows) {
  return rows
    .map((row) => canonicalJson([row.search_text, row.chunk_id, row.revision_id, row.capture_id]))
    .sort();
}

function sameRows(left, right, signature) {
  if (left.length !== right.length) return false;
  const a = signature(left);
  const b = signature(right);
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false;
  }
  return true;
}

function desiredFts(chunks) {
  return chunks.map((chunk) => ({
    search_text: chunk.search_text,
    chunk_id: chunk.chunk_id,
    revision_id: chunk.revision_id,
    capture_id: chunk.capture_id,
  }));
}

function deleteScoped(db, table, grantId, revisionId) {
  if (revisionId === null) {
    db.prepare('DELETE FROM chunks WHERE grant_id = ?').run(grantId);
    db.prepare(`DELETE FROM "${table}"`).run();
    return;
  }
  db.prepare('DELETE FROM chunks WHERE grant_id = ? AND revision_id = ?').run(grantId, revisionId);
  db.prepare(`DELETE FROM "${table}" WHERE revision_id = ?`).run(revisionId);
}

function insertRows(db, table, grantId, chunkRows) {
  const chunkInsert = db.prepare(`INSERT INTO chunks (grant_id, revision_id, capture_id, chunk_id, ordinal, start_offset, end_offset, offset_unit, chunker_version, text, text_sha256, search_text, heading_path, block_kind) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const ftsInsert = db.prepare(`INSERT INTO "${table}" (search_text, chunk_id, revision_id, capture_id) VALUES (?, ?, ?, ?)`);
  for (const row of chunkRows) {
    chunkInsert.run(
      grantId, row.revision_id, row.capture_id, row.chunk_id, row.ordinal, row.start_offset,
      row.end_offset, row.offset_unit, row.chunker_version, row.text, row.text_sha256,
      row.search_text, row.heading_path, row.block_kind,
    );
  }
  for (const row of desiredFts(chunkRows)) {
    ftsInsert.run(row.search_text, row.chunk_id, row.revision_id, row.capture_id);
  }
}

function reconcileDerived(handle, at, revisionId, chunkRows) {
  const { db, ftsTable, grantId } = handle;
  const existingChunks = readChunkRows(db, grantId, revisionId);
  const existingFts = readFtsRows(db, ftsTable, revisionId);
  const ftsDesired = desiredFts(chunkRows);
  const unchanged = sameRows(existingChunks, chunkRows, chunkSignature)
    && sameRows(existingFts, ftsDesired, ftsSignature);
  if (!unchanged) {
    deleteScoped(db, ftsTable, grantId, revisionId);
    insertRows(db, ftsTable, grantId, chunkRows);
  }
  db.prepare('UPDATE grant_indexes SET built_at = ? WHERE grant_id = ?').run(at, grantId);
}

export function indexRevision(internal, revisionId, options = undefined) {
  const handle = assertInternal(internal);
  if (typeof revisionId !== 'string' || revisionId.length === 0 || revisionId.length > MAX_REVISION_ID) {
    fail('E_BAD_ARGS', 'revisionId is outside the allowed range.', 'Pass a stored revision identifier.');
  }
  const at = resolveNow(handle, options);
  if (handle.readOnly) {
    fail('E_READONLY', 'Store is open read-only.', 'Open with mode readwrite to index.');
  }
  handle.assertAccess('ingest');
  return handle.tx(() => {
    handle.assertAccess('ingest');
    const row = handle.db
      .prepare(`SELECT ${REVISION_COLUMNS} FROM raw_revisions WHERE grant_id = ? AND revision_id = ?`)
      .get(handle.grantId, revisionId);
    if (!row) notFound();
    const capture = handle.db
      .prepare('SELECT state FROM captures WHERE grant_id = ? AND capture_id = ?')
      .get(handle.grantId, row.capture_id);
    if (!capture || capture.state !== 'active') notFound();
    if (row.expires_at <= at) notFound();
    const blockers = tombstoneBlockers(handle.db, handle.grantId);
    if (blockedBy(blockers, row.capture_id, row.revision_id)) notFound();
    const plan = planChunks(row.text);
    const chunkRows = plan.chunks.map((chunk) => chunkRowFor(handle.grantId, row.revision_id, row.capture_id, chunk));
    reconcileDerived(handle, at, row.revision_id, chunkRows);
    handle.checkQuota();
    return Object.freeze({
      revisionId: row.revision_id,
      chunkerVersion: CHUNKER_VERSION,
      indexedChunks: chunkRows.length,
    });
  });
}

export function rebuild(internal, options = undefined) {
  const handle = assertInternal(internal);
  const at = resolveNow(handle, options);
  if (handle.readOnly) {
    fail('E_READONLY', 'Store is open read-only.', 'Open with mode readwrite to rebuild.');
  }
  handle.assertAccess('ingest');
  return handle.tx(() => {
    handle.assertAccess('ingest');
    const blockers = tombstoneBlockers(handle.db, handle.grantId);
    if (blockers.grantBlocked) notFound();
    const revisions = handle.db
      .prepare(`SELECT ${REVISION_COLUMNS}, r.received_at FROM raw_revisions r WHERE r.grant_id = ? AND r.expires_at > ? ORDER BY r.received_at, r.revision_id`)
      .all(handle.grantId, at);
    const identified = handle.db
      .prepare('SELECT capture_id, state FROM captures WHERE grant_id = ?')
      .all(handle.grantId);
    const stateByCapture = new Map(identified.map((row) => [row.capture_id, row.state]));
    const chunkRows = [];
    let indexed = 0;
    for (const row of revisions) {
      if (stateByCapture.get(row.capture_id) !== 'active') continue;
      if (blockedBy(blockers, row.capture_id, row.revision_id)) continue;
      const plan = planChunks(row.text);
      for (const chunk of plan.chunks) {
        chunkRows.push(chunkRowFor(handle.grantId, row.revision_id, row.capture_id, chunk));
      }
      indexed += 1;
    }
    reconcileDerived(handle, at, null, chunkRows);
    handle.checkQuota();
    return Object.freeze({
      revisions: indexed,
      indexedChunks: chunkRows.length,
      chunkerVersion: CHUNKER_VERSION,
    });
  });
}
