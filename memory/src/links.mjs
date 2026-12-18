import { createHash } from 'node:crypto';

export const LINK_EXTRACTOR_VERSION = 'wm08-links-v1';

const MAX_UTF8_BYTES = 262144;
const ID_LIMIT = 256;
const URL_LIMIT = 2048;
const LABEL_LIMIT = 512;
const DEST_LIMIT = 4096;
const AUTOLINK_LIMIT = 2048;
const INPUT_KEYS = ['text', 'sourceUrl', 'grantId', 'captureId', 'revisionId', 'now'];
const INPUT_KEY_SET = new Set(INPUT_KEYS);
const KIND_RANK = { markdown: 0, autolink: 1, 'bare-url': 2 };
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const TRAILING_PUNCTUATION = '.,!;:';
const ENCODER = new TextEncoder();

class LinkExtractorError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'LinkExtractorError';
    this.code = code;
  }
}

function badArgs(message) {
  return new LinkExtractorError('E_BAD_ARGS', message);
}

function tooLarge() {
  return new LinkExtractorError('E_ENTRY_TOO_LARGE', 'text exceeds the maximum UTF-8 byte size.');
}

function isPlainRecord(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function ownData(record, name, label, required) {
  const descriptor = Object.getOwnPropertyDescriptor(record, name);
  if (!descriptor) {
    if (required) throw badArgs(`${label} is required`);
    return undefined;
  }
  if (!('value' in descriptor)) throw badArgs(`${label} must not be an accessor`);
  return descriptor.value;
}

function normalizeInput(raw) {
  if (!isPlainRecord(raw)) throw badArgs('input must be a plain object');
  if (Object.getOwnPropertySymbols(raw).length > 0) throw badArgs('input contains an unsupported field');
  for (const name of Object.getOwnPropertyNames(raw)) {
    if (!INPUT_KEY_SET.has(name)) throw badArgs('input contains an unsupported field');
  }

  const text = ownData(raw, 'text', 'text', true);
  if (typeof text !== 'string' || !text.isWellFormed()) throw badArgs('text must be a well-formed string');
  if (ENCODER.encode(text).length > MAX_UTF8_BYTES) throw tooLarge();

  const grantId = boundedId(ownData(raw, 'grantId', 'grantId', true), 'grantId');
  const captureId = boundedId(ownData(raw, 'captureId', 'captureId', true), 'captureId');
  const revisionId = boundedId(ownData(raw, 'revisionId', 'revisionId', true), 'revisionId');
  const sourceUrl = normalizeSourceUrl(ownData(raw, 'sourceUrl', 'sourceUrl', true));

  const nowValue = ownData(raw, 'now', 'now', false);
  const now = nowValue === undefined ? Date.now : nowValue;
  if (typeof now !== 'function') throw badArgs('now must be a function');

  return { text, grantId, captureId, revisionId, sourceUrl, now };
}

function boundedId(value, label) {
  if (typeof value !== 'string' || value.length === 0 || value.length > ID_LIMIT) {
    throw badArgs(`${label} must be a non-empty bounded string`);
  }
  if (value.trim().length === 0 || CONTROL_CHARS.test(value)) {
    throw badArgs(`${label} must be a non-empty bounded string`);
  }
  return value;
}

function normalizeSourceUrl(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > URL_LIMIT) {
    throw badArgs('sourceUrl must be a bounded absolute http or https url');
  }
  if (CONTROL_CHARS.test(value) || value.includes('?') || value.includes('#')) {
    throw badArgs('sourceUrl must not contain query, fragment, or control data');
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw badArgs('sourceUrl must be a bounded absolute http or https url');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw badArgs('sourceUrl must be a bounded absolute http or https url');
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw badArgs('sourceUrl must not contain userinfo');
  }
  return parsed;
}

function readClock(now) {
  let value;
  try {
    value = now();
  } catch {
    throw badArgs('clock must return a non-negative safe integer timestamp');
  }
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw badArgs('clock must return a non-negative safe integer timestamp');
  }
  return value;
}

function canonicalTarget(rawTarget, base) {
  if (rawTarget.length === 0) return null;
  if (rawTarget.includes('?')) return null;
  let parsed;
  try {
    parsed = base === null ? new URL(rawTarget) : new URL(rawTarget, base);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.username !== '' || parsed.password !== '') return null;
  if (parsed.search !== '') return null;
  parsed.hash = '';
  const targetUrl = parsed.href;
  if (targetUrl.length === 0 || targetUrl.length > URL_LIMIT) return null;
  return { targetUrl, targetOrigin: parsed.origin };
}

function readLabel(text, open) {
  const limit = Math.min(text.length, open + 1 + LABEL_LIMIT);
  let index = open + 1;
  while (index < limit) {
    const char = text[index];
    if (char === ']') {
      const anchorText = text.slice(open + 1, index);
      if (anchorText.length === 0) return null;
      return { anchorText, close: index };
    }
    if (char === '[' || char === '\n' || char === '\r') return null;
    index += 1;
  }
  return null;
}

function readDestination(text, open) {
  const limit = Math.min(text.length, open + 1 + DEST_LIMIT);
  let index = open + 1;
  while (index < limit && (text[index] === ' ' || text[index] === '\t')) index += 1;
  const start = index;
  let depth = 0;
  while (index < limit) {
    const char = text[index];
    if (char === '\n' || char === '\r') return null;
    if (index >= start && (char === ' ' || char === '\t' || char === '[')) return null;
    if (char === '(') {
      depth += 1;
      index += 1;
      continue;
    }
    if (char === ')') {
      if (depth === 0) {
        const end = index;
        let destination = text.slice(start, end).trim();
        if (destination.startsWith('<') && destination.endsWith('>')) {
          destination = destination.slice(1, -1);
        }
        if (destination.length === 0 || /[\s<>]/.test(destination)) return null;
        return { destination, end: index + 1 };
      }
      depth -= 1;
    }
    index += 1;
  }
  return null;
}

function readAutolink(text, open) {
  if (!text.startsWith('http://', open + 1) && !text.startsWith('https://', open + 1)) return null;
  const limit = Math.min(text.length, open + 1 + AUTOLINK_LIMIT);
  let index = open + 1;
  while (index < limit) {
    const char = text[index];
    if (char === '>') {
      if (index === open + 1) return null;
      return { target: text.slice(open + 1, index), end: index + 1 };
    }
    if (char === '<' || /\s/.test(char)) return null;
    index += 1;
  }
  return null;
}

function isBareTerminator(char) {
  return char === '<' || char === '>' || char === '"' || char === "'" || char === '`'
    || char === '[' || char === ']' || char === '{' || char === '}' || char === '|'
    || char === '\\' || char === '^' || /\s/.test(char);
}

function readBare(text, start) {
  if (!text.startsWith('http://', start) && !text.startsWith('https://', start)) return null;
  if (start > 0) {
    const previous = text[start - 1];
    if (/[A-Za-z0-9_@\-/:]/.test(previous)) return null;
    if (previous === '<') return null;
  }
  const limit = text.length;
  let index = start;
  let depth = 0;
  while (index < limit) {
    const char = text[index];
    if (char === '(') {
      depth += 1;
      index += 1;
      continue;
    }
    if (char === ')') {
      if (depth === 0) break;
      depth -= 1;
      index += 1;
      continue;
    }
    if (isBareTerminator(char)) break;
    index += 1;
  }
  let end = index;
  while (end > start && TRAILING_PUNCTUATION.includes(text[end - 1])) end -= 1;
  if (end <= start) return null;
  return { target: text.slice(start, end), end };
}

function linkIdFor(grantId, sourceRevisionId, targetUrl, startOffset, endOffset) {
  const canonical = JSON.stringify([grantId, sourceRevisionId, targetUrl, startOffset, endOffset]);
  return `l_${createHash('sha256').update(canonical, 'utf8').digest('hex')}`;
}

function scan(text, sourceUrl, grantId, captureId, revisionId, observedAt) {
  const records = [];
  const seen = new Set();
  let index = 0;

  const push = (kind, anchorText, startOffset, endOffset, rawTarget, base) => {
    const target = canonicalTarget(rawTarget, base);
    if (target === null) return;
    const key = `${kind}|${startOffset}|${endOffset}|${target.targetUrl}|${anchorText}`;
    if (seen.has(key)) return;
    seen.add(key);
    records.push(Object.freeze({
      grantId,
      linkId: linkIdFor(grantId, revisionId, target.targetUrl, startOffset, endOffset),
      sourceRevisionId: revisionId,
      captureId,
      targetUrl: target.targetUrl,
      targetOrigin: target.targetOrigin,
      anchorText,
      startOffset,
      endOffset,
      offsetUnit: 'utf16-code-unit',
      kind,
      extractorVersion: LINK_EXTRACTOR_VERSION,
      observedAt,
    }));
  };

  while (index < text.length) {
    const char = text[index];
    if (char === '[') {
      const label = readLabel(text, index);
      if (label !== null && text[label.close + 1] === '(') {
        const destination = readDestination(text, label.close + 1);
        if (destination !== null) {
          const isImage = index > 0 && text[index - 1] === '!';
          if (!isImage) {
            push('markdown', label.anchorText, index, destination.end, destination.destination, sourceUrl);
          }
          index = destination.end;
          continue;
        }
      }
    } else if (char === '<') {
      const autolink = readAutolink(text, index);
      if (autolink !== null) {
        push('autolink', autolink.target, index, autolink.end, autolink.target, null);
        index = autolink.end;
        continue;
      }
    } else if (char === 'h') {
      const bare = readBare(text, index);
      if (bare !== null) {
        push('bare-url', bare.target, index, bare.end, bare.target, null);
        index = bare.end;
        continue;
      }
    }
    index += 1;
  }

  records.sort((left, right) => left.startOffset - right.startOffset
    || KIND_RANK[left.kind] - KIND_RANK[right.kind]
    || left.endOffset - right.endOffset);
  return records;
}

export function extractLinks(input) {
  const { text, grantId, captureId, revisionId, sourceUrl, now } = normalizeInput(input);
  const observedAt = readClock(now);
  return Object.freeze(scan(text, sourceUrl, grantId, captureId, revisionId, observedAt));
}

const LINK_COLUMNS = 'grant_id, link_id, source_revision_id, capture_id, target_url, target_origin, anchor_text, start_offset, end_offset, offset_unit, kind, extractor_version, observed_at';
const FTS_EXPECTED = /^fts_g_[0-9a-f]{64}$/;
const KIND_ORDER = "CASE kind WHEN 'markdown' THEN 0 WHEN 'autolink' THEN 1 ELSE 2 END";

function domainError(code, message, hint) {
  const error = new LinkExtractorError(code, message);
  error.hint = hint;
  return error;
}

function notFound() {
  return domainError('E_NOT_FOUND', 'Revision links are not available.', 'Use a stored revision inside this grant.');
}

function readIndexOptions(raw) {
  const options = raw === undefined ? {} : raw;
  if (!isPlainRecord(options)) throw badArgs('options must be a plain object');
  if (Object.getOwnPropertySymbols(options).length > 0) throw badArgs('options contains an unsupported field');
  for (const name of Object.getOwnPropertyNames(options)) {
    if (name !== 'now') throw badArgs('options contains an unsupported field');
    const descriptor = Object.getOwnPropertyDescriptor(options, name);
    if (!descriptor || !('value' in descriptor)) throw badArgs('options must not contain accessors');
  }
  const descriptor = Object.getOwnPropertyDescriptor(options, 'now');
  return { now: descriptor ? descriptor.value : undefined };
}

function assertTimestamp(value) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw badArgs('now must be a non-negative safe integer timestamp');
  }
  return value;
}

function resolveTimestamp(value, internal) {
  if (value !== undefined) return assertTimestamp(value);
  if (typeof internal.now !== 'function') throw badArgs('store clock is not callable');
  let clocked;
  try {
    clocked = internal.now();
  } catch {
    throw badArgs('store clock is not callable');
  }
  return assertTimestamp(clocked);
}

function assertStoreInternal(internal) {
  if (!isPlainRecord(internal)) throw badArgs('internal store handle is required');
  if (internal.db === null || typeof internal.db !== 'object'
    || typeof internal.db.prepare !== 'function' || typeof internal.tx !== 'function') {
    throw badArgs('internal store handle is required');
  }
  if (typeof internal.grantId !== 'string' || internal.grantId.length === 0) {
    throw badArgs('internal store handle is required');
  }
  if (typeof internal.assertAccess !== 'function' || typeof internal.checkQuota !== 'function') {
    throw badArgs('internal store handle is required');
  }
  if (internal.readOnly !== true && internal.readOnly !== false) {
    throw badArgs('internal store handle is required');
  }
  return internal;
}

function grantMetadata(internal) {
  const row = internal.db.prepare(`SELECT g.grant_id, g.workspace_id, g.browser_instance_id, g.origin_scope, gi.fts_table
    FROM grants g LEFT JOIN grant_indexes gi ON gi.grant_id = g.grant_id WHERE g.grant_id = ?`).get(internal.grantId);
  const grant = internal.grant;
  const expected = `fts_g_${createHash('sha256').update(internal.grantId, 'utf8').digest('hex')}`;
  if (!row || typeof row.fts_table !== 'string' || !FTS_EXPECTED.test(row.fts_table)
    || row.fts_table !== expected || row.fts_table !== internal.ftsTable) {
    throw domainError('E_DB_INCOMPATIBLE', 'Grant metadata is inconsistent.', 'Rebuild the store from raw revisions.');
  }
  if (grant === null || typeof grant !== 'object'
    || row.workspace_id !== grant.workspaceId
    || row.browser_instance_id !== grant.browserInstanceId
    || row.origin_scope !== grant.originScope) {
    throw domainError('E_DB_INCOMPATIBLE', 'Grant metadata is inconsistent.', 'Rebuild the store from raw revisions.');
  }
  return row;
}

function blockedAt(db, grantId, captureId, revisionId) {
  const targets = [
    ['grant', createHash('sha256').update(grantId, 'utf8').digest('hex')],
    ['capture', createHash('sha256').update(captureId, 'utf8').digest('hex')],
    ['expiry', createHash('sha256').update(revisionId, 'utf8').digest('hex')],
  ];
  for (const [kind, target] of targets) {
    const hit = db.prepare('SELECT 1 AS hit FROM tombstones WHERE grant_id = ? AND kind = ? AND target_hash = ? LIMIT 1')
      .get(grantId, kind, target);
    if (hit) return true;
  }
  return false;
}

function recordFromRow(row) {
  return Object.freeze({
    grantId: row.grant_id,
    linkId: row.link_id,
    sourceRevisionId: row.source_revision_id,
    captureId: row.capture_id,
    targetUrl: row.target_url,
    targetOrigin: row.target_origin,
    anchorText: row.anchor_text,
    startOffset: row.start_offset,
    endOffset: row.end_offset,
    offsetUnit: row.offset_unit,
    kind: row.kind,
    extractorVersion: row.extractor_version,
    observedAt: row.observed_at,
  });
}

function sameRows(existing, projected) {
  if (existing.length !== projected.length) return false;
  for (let index = 0; index < existing.length; index += 1) {
    const row = existing[index];
    const link = projected[index];
    if (row.grant_id !== link.grantId || row.link_id !== link.linkId
      || row.source_revision_id !== link.sourceRevisionId || row.capture_id !== link.captureId
      || row.target_url !== link.targetUrl || row.target_origin !== link.targetOrigin
      || row.anchor_text !== link.anchorText || row.start_offset !== link.startOffset
      || row.end_offset !== link.endOffset || row.offset_unit !== link.offsetUnit
      || row.kind !== link.kind || row.extractor_version !== link.extractorVersion
      || row.observed_at !== link.observedAt) return false;
  }
  return true;
}

function linkRows(db, grantId, revisionId) {
  return db.prepare(`SELECT ${LINK_COLUMNS} FROM links WHERE grant_id = ? AND source_revision_id = ? ORDER BY start_offset ASC, ${KIND_ORDER} ASC, end_offset ASC, link_id ASC`)
    .all(grantId, revisionId);
}

export function indexLinks(internal, revisionId, options) {
  const opts = readIndexOptions(options);
  const store = assertStoreInternal(internal);
  const id = boundedId(revisionId, 'revisionId');
  grantMetadata(store);
  if (store.readOnly) throw domainError('E_READONLY', 'Store is open read-only.', 'Open with mode readwrite.');
  store.assertAccess('ingest');
  return store.tx(() => {
    store.assertAccess('ingest');
    const at = resolveTimestamp(opts.now, store);
    const raw = store.db.prepare(`SELECT r.grant_id, r.revision_id, r.capture_id, r.text, r.observed_at, r.expires_at, c.source_url
      FROM raw_revisions r JOIN captures c ON c.grant_id = r.grant_id AND c.capture_id = r.capture_id
      WHERE r.grant_id = ? AND r.revision_id = ? AND c.state = 'active'`).get(store.grantId, id);
    if (!raw || raw.expires_at <= at || blockedAt(store.db, store.grantId, raw.capture_id, raw.revision_id)) {
      throw notFound();
    }
    const projected = extractLinks({
      text: raw.text,
      sourceUrl: raw.source_url,
      grantId: raw.grant_id,
      captureId: raw.capture_id,
      revisionId: raw.revision_id,
      now: () => raw.observed_at,
    });
    const result = Object.freeze({
      revisionId: raw.revision_id,
      indexedLinks: projected.length,
      extractorVersion: LINK_EXTRACTOR_VERSION,
    });
    const existing = linkRows(store.db, store.grantId, raw.revision_id);
    if (sameRows(existing, projected)) {
      store.checkQuota();
      return result;
    }
    store.db.prepare('DELETE FROM links WHERE grant_id = ? AND source_revision_id = ?').run(store.grantId, raw.revision_id);
    const insert = store.db.prepare(`INSERT INTO links (${LINK_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const link of projected) {
      insert.run(link.grantId, link.linkId, link.sourceRevisionId, link.captureId, link.targetUrl,
        link.targetOrigin, link.anchorText, link.startOffset, link.endOffset, link.offsetUnit,
        link.kind, link.extractorVersion, link.observedAt);
    }
    store.checkQuota();
    return result;
  });
}

function assertReader(reader) {
  if (reader === null || (typeof reader !== 'object' && typeof reader !== 'function')) {
    throw badArgs('reader is required');
  }
  for (const name of ['getRevision', 'context', 'internal']) {
    if (typeof reader[name] !== 'function') throw badArgs('reader is required');
  }
  return reader;
}

function readerContext(reader, revisionId, id) {
  const context = reader.context();
  const internal = assertStoreInternal(reader.internal());
  if (context === null || typeof context !== 'object' || context.grantId !== internal.grantId) {
    throw domainError('E_DB_INCOMPATIBLE', 'Reader metadata is inconsistent.', 'Rebuild the store from raw revisions.');
  }
  grantMetadata(internal);
  const revision = reader.getRevision(id);
  if (!revision || revision.grantId !== internal.grantId || revision.revisionId !== id) throw notFound();
  return { internal, revision };
}

export function listLinks(reader, revisionId) {
  const id = boundedId(revisionId, 'revisionId');
  const source = assertReader(reader);
  const { internal, revision } = readerContext(source, revisionId, id);
  const rows = linkRows(internal.db, internal.grantId, revision.revisionId);
  return Object.freeze(rows.map(recordFromRow));
}
