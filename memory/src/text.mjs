import { createHash } from 'node:crypto';
import { fail } from './errors.mjs';

const TOKEN_LIMIT = 32;
const TOKEN_LENGTH = 128;
const URL_LIMIT = 4096;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

export function sha256Hex(value) {
  if (typeof value === 'string') {
    return createHash('sha256').update(value, 'utf8').digest('hex');
  }
  if (value instanceof Uint8Array) {
    return createHash('sha256').update(Buffer.from(value)).digest('hex');
  }
  return fail('E_BAD_ARGS', 'Hash input must be text or bytes.', 'Pass a string or Uint8Array.');
}

function canonicalize(value, seen) {
  if (value === null) return 'null';
  const type = typeof value;
  if (type === 'string') return JSON.stringify(value);
  if (type === 'boolean') return value ? 'true' : 'false';
  if (type === 'number') {
    if (!Number.isFinite(value)) {
      fail('E_BAD_ARGS', 'Canonical JSON rejects non-finite numbers.', 'Use finite numbers.');
    }
    return JSON.stringify(Object.is(value, -0) ? 0 : value);
  }
  if (type !== 'object') {
    fail('E_BAD_ARGS', 'Canonical JSON accepts only JSON values.', 'Remove unsupported values.');
  }
  if (seen.has(value)) {
    fail('E_BAD_ARGS', 'Canonical JSON rejects cyclic values.', 'Pass an acyclic value.');
  }
  seen.add(value);
  let result;
  if (Array.isArray(value)) {
    const length = Object.getOwnPropertyDescriptor(value, 'length').value;
    const parts = [];
    for (let index = 0; index < length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      if (!descriptor) {
        fail('E_BAD_ARGS', 'Canonical JSON rejects sparse arrays.', 'Fill every array slot.');
      }
      if (!Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
        fail('E_BAD_ARGS', 'Canonical JSON rejects accessors.', 'Pass plain data properties.');
      }
      parts.push(canonicalize(descriptor.value, seen));
    }
    const ownNames = Object.getOwnPropertyNames(value);
    if (ownNames.length !== length + 1) {
      fail('E_BAD_ARGS', 'Canonical JSON rejects extra array properties.', 'Remove extra properties.');
    }
    if (Object.getOwnPropertySymbols(value).length > 0) {
      fail('E_BAD_ARGS', 'Canonical JSON rejects symbols.', 'Remove symbol properties.');
    }
    result = `[${parts.join(',')}]`;
  } else {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      fail('E_BAD_ARGS', 'Canonical JSON accepts only plain objects.', 'Pass a plain object.');
    }
    if (Object.getOwnPropertySymbols(value).length > 0) {
      fail('E_BAD_ARGS', 'Canonical JSON rejects symbols.', 'Remove symbol properties.');
    }
    const keys = Object.keys(value).sort();
    if (keys.length !== Object.getOwnPropertyNames(value).length) {
      fail('E_BAD_ARGS', 'Canonical JSON rejects non-enumerable properties.', 'Pass enumerable data only.');
    }
    const parts = [];
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
        fail('E_BAD_ARGS', 'Canonical JSON rejects accessors.', 'Pass plain data properties.');
      }
      parts.push(`${JSON.stringify(key)}:${canonicalize(descriptor.value, seen)}`);
    }
    result = `{${parts.join(',')}}`;
  }
  seen.delete(value);
  return result;
}

export function canonicalJson(value) {
  return canonicalize(value, new Set());
}

export function utf8Bytes(value) {
  if (typeof value !== 'string') {
    fail('E_BAD_ARGS', 'Byte length requires text.', 'Pass a string.');
  }
  return Buffer.byteLength(value, 'utf8');
}

export function isWellFormedText(value) {
  return typeof value === 'string' && value.isWellFormed();
}

export function normalizeSearchText(value) {
  if (typeof value !== 'string') {
    fail('E_BAD_ARGS', 'Search normalization requires text.', 'Pass a string.');
  }
  return value
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[đĐ]/g, 'd')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function tokenizeQuery(query) {
  if (typeof query !== 'string') {
    fail('E_BAD_ARGS', 'Query tokenization requires text.', 'Pass a string.');
  }
  const tokens = [];
  const seen = new Set();
  for (const match of normalizeSearchText(query).matchAll(/[\p{L}\p{N}_]+/gu)) {
    const token = Array.from(match[0]).slice(0, TOKEN_LENGTH).join('');
    if (token.length === 0 || seen.has(token)) continue;
    seen.add(token);
    tokens.push(token);
    if (tokens.length >= TOKEN_LIMIT) break;
  }
  return tokens;
}

export function canonicalHttpUrl(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > URL_LIMIT) {
    fail('E_BAD_ARGS', 'URL must be bounded non-empty text.', 'Pass an absolute http(s) URL.');
  }
  if (value !== value.trim() || CONTROL_CHARS.test(value) || value.includes('\\')) {
    fail('E_BAD_ARGS', 'URL contains unsupported characters.', 'Pass a clean absolute http(s) URL.');
  }
  if (value.includes('?') || value.includes('#')) {
    fail('E_BAD_ARGS', 'URL must not contain query or fragment markers.', 'Pass only the page URL.');
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    fail('E_BAD_ARGS', 'URL is not absolute.', 'Pass an absolute http(s) URL.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    fail('E_BAD_ARGS', 'URL scheme is unsupported.', 'Use http or https.');
  }
  if (url.username.length > 0 || url.password.length > 0) {
    fail('E_BAD_ARGS', 'URL must not contain user information.', 'Remove credentials from the URL.');
  }
  return `${url.origin}${url.pathname}`;
}
