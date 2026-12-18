const ENCODER = new TextEncoder();
const ID_LIMIT = 256;
const SCOPE_LIMIT = 1024;
const URL_LIMIT = 2048;
const COVERAGE_VALUES = ['partial', 'completeWithinScope'];
const CAPTURE_FIELDS = [
  'captureId',
  'text',
  'sourceUrl',
  'observedAt',
  'revision',
  'coverage',
  'extractionScope',
];
const CAPTURE_FIELD_SET = new Set(CAPTURE_FIELDS);
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

export class MemoryCacheError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'MemoryCacheError';
    this.code = code;
  }
}

function badArgs(message) {
  return new MemoryCacheError('E_BAD_ARGS', message);
}

function entryTooLarge(message) {
  return new MemoryCacheError('E_CACHE_ENTRY_TOO_LARGE', message);
}

function utf8Bytes(value) {
  return ENCODER.encode(value).length;
}

function isRecord(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function dataProperty(holder, name) {
  const descriptor = Object.getOwnPropertyDescriptor(holder, name);
  if (!descriptor || !('value' in descriptor)) return { present: false, value: undefined };
  return { present: true, value: descriptor.value };
}

function boundedString(value, label, limit) {
  if (typeof value !== 'string' || value.length === 0 || value.length > limit || value.trim().length === 0) {
    throw badArgs(`${label} must be a non-empty bounded string`);
  }
  return value;
}

function positiveInteger(value, label, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw badArgs(`${label} must be a positive safe integer`);
  }
  return value;
}

function normalizeOptions(options) {
  if (options === undefined) options = {};
  if (!isRecord(options)) throw badArgs('options must be a plain object');
  const enabled = options.enabled === undefined ? false : options.enabled;
  if (typeof enabled !== 'boolean') throw badArgs('enabled must be a boolean');
  const now = options.now === undefined ? Date.now : options.now;
  if (typeof now !== 'function') throw badArgs('now must be a function');
  return {
    enabled,
    maxEntries: positiveInteger(options.maxEntries, 'maxEntries', 64),
    maxBytes: positiveInteger(options.maxBytes, 'maxBytes', 8388608),
    maxEntryBytes: positiveInteger(options.maxEntryBytes, 'maxEntryBytes', 262144),
    ttlMs: positiveInteger(options.ttlMs, 'ttlMs', 300000),
    now,
  };
}

function normalizeContext(context) {
  if (!isRecord(context)) throw badArgs('context must be a plain object');
  const workspaceId = boundedString(dataProperty(context, 'workspaceId').value, 'context.workspaceId', ID_LIMIT);
  const browserInstanceId = boundedString(dataProperty(context, 'browserInstanceId').value, 'context.browserInstanceId', ID_LIMIT);
  const originScope = boundedString(dataProperty(context, 'originScope').value, 'context.originScope', ID_LIMIT);
  const grantId = boundedString(dataProperty(context, 'grantId').value, 'context.grantId', ID_LIMIT);
  const grantEpoch = dataProperty(context, 'grantEpoch').value;
  if (!Number.isSafeInteger(grantEpoch) || grantEpoch < 0) {
    throw badArgs('context.grantEpoch must be a non-negative safe integer');
  }
  const fields = [workspaceId, browserInstanceId, originScope, grantId, grantEpoch];
  return {
    signature: JSON.stringify(fields),
    overhead: utf8Bytes(JSON.stringify(['namespace', ...fields])),
  };
}

function readCaptureField(holder, name) {
  const descriptor = Object.getOwnPropertyDescriptor(holder, name);
  if (!descriptor) throw badArgs(`capture.${name} is required`);
  if (!('value' in descriptor)) throw badArgs(`capture.${name} must not be an accessor property`);
  return descriptor.value;
}

function normalizeCapture(capture) {
  if (!isRecord(capture)) throw badArgs('capture must be a plain object');
  if (Object.getOwnPropertySymbols(capture).length > 0) throw badArgs('capture must not contain symbol keys');
  const own = Object.getOwnPropertyNames(capture);
  for (const name of own) {
    if (!CAPTURE_FIELD_SET.has(name)) throw badArgs('capture has an unsupported property');
  }
  const value = {};
  for (const name of CAPTURE_FIELDS) {
    value[name] = readCaptureField(capture, name);
  }
  const captureId = boundedString(value.captureId, 'capture.captureId', ID_LIMIT);
  if (typeof value.text !== 'string') throw badArgs('capture.text must be a string');
  const sourceUrl = validateSourceUrl(value.sourceUrl);
  if (!Number.isSafeInteger(value.observedAt) || value.observedAt < 0) {
    throw badArgs('capture.observedAt must be a non-negative safe integer');
  }
  const revision = boundedString(value.revision, 'capture.revision', ID_LIMIT);
  if (!COVERAGE_VALUES.includes(value.coverage)) {
    throw badArgs('capture.coverage must be partial or completeWithinScope');
  }
  const extractionScope = boundedString(value.extractionScope, 'capture.extractionScope', SCOPE_LIMIT);
  return { capture: value, captureId, sourceUrl, revision, extractionScope };
}

function cloneStoredCapture(capture) {
  const copy = {};
  for (const name of CAPTURE_FIELDS) copy[name] = capture[name];
  return copy;
}

function validateSourceUrl(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > URL_LIMIT) {
    throw badArgs('capture.sourceUrl must be a non-empty bounded string');
  }
  if (CONTROL_CHARS.test(value)) throw badArgs('capture.sourceUrl must not contain control characters');
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw badArgs('capture.sourceUrl must be an absolute URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw badArgs('capture.sourceUrl must use http or https');
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw badArgs('capture.sourceUrl must not embed credentials');
  }
  return value;
}

function requireCaptureId(value) {
  return boundedString(value, 'captureId', ID_LIMIT);
}

function entryKey(signature, captureId) {
  return JSON.stringify([signature, captureId]);
}

function readClock(now) {
  const value = now();
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw badArgs('clock must return a non-negative safe integer timestamp');
  }
  return value;
}

export function createMemoryCache(options = {}) {
  const config = normalizeOptions(options);
  const entries = new Map();
  let totalBytes = 0;

  function expires(entry, now) {
    return now >= entry.putAt + config.ttlMs;
  }

  function purgeExpired(now) {
    for (const [key, entry] of entries) {
      if (expires(entry, now)) {
        entries.delete(key);
        totalBytes -= entry.bytes;
      }
    }
  }

  function put(context, capture) {
    const namespace = normalizeContext(context);
    const normalized = normalizeCapture(capture);
    if (!config.enabled) return { stored: false, reason: 'disabled' };
    const bytes = utf8Bytes(JSON.stringify(normalized.capture)) + namespace.overhead;
    if (bytes > config.maxEntryBytes || bytes > config.maxBytes) {
      throw entryTooLarge('capture exceeds the configured byte limit');
    }
    const now = readClock(config.now);
    purgeExpired(now);
    const key = entryKey(namespace.signature, normalized.captureId);
    const previous = entries.get(key);
    if (previous) {
      entries.delete(key);
      totalBytes -= previous.bytes;
    }
    while (entries.size > 0 && (entries.size + 1 > config.maxEntries || totalBytes + bytes > config.maxBytes)) {
      const oldestKey = entries.keys().next().value;
      const oldest = entries.get(oldestKey);
      entries.delete(oldestKey);
      totalBytes -= oldest.bytes;
    }
    entries.set(key, {
      signature: namespace.signature,
      captureId: normalized.captureId,
      capture: normalized.capture,
      putAt: now,
      bytes,
    });
    totalBytes += bytes;
    return { stored: true, captureId: normalized.captureId };
  }

  function get(context, captureId) {
    const namespace = normalizeContext(context);
    const id = requireCaptureId(captureId);
    if (!config.enabled) return null;
    const now = readClock(config.now);
    const key = entryKey(namespace.signature, id);
    const entry = entries.get(key);
    if (!entry) return null;
    if (expires(entry, now)) {
      entries.delete(key);
      totalBytes -= entry.bytes;
      return null;
    }
    entries.delete(key);
    entries.set(key, entry);
    return cloneStoredCapture(entry.capture);
  }

  function remove(context, captureId) {
    const namespace = normalizeContext(context);
    const id = requireCaptureId(captureId);
    if (!config.enabled) return false;
    purgeExpired(readClock(config.now));
    const key = entryKey(namespace.signature, id);
    const entry = entries.get(key);
    if (!entry) return false;
    entries.delete(key);
    totalBytes -= entry.bytes;
    return true;
  }

  function clear(context) {
    const namespace = normalizeContext(context);
    if (!config.enabled) return 0;
    purgeExpired(readClock(config.now));
    let removed = 0;
    for (const [key, entry] of entries) {
      if (entry.signature === namespace.signature) {
        entries.delete(key);
        totalBytes -= entry.bytes;
        removed += 1;
      }
    }
    return removed;
  }

  function stats(context) {
    const namespace = normalizeContext(context);
    if (!config.enabled) return { enabled: false, entries: 0, bytes: 0 };
    purgeExpired(readClock(config.now));
    let count = 0;
    let bytes = 0;
    for (const entry of entries.values()) {
      if (entry.signature === namespace.signature) {
        count += 1;
        bytes += entry.bytes;
      }
    }
    return { enabled: true, entries: count, bytes };
  }

  return { put, get, delete: remove, clear, stats };
}
