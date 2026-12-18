import { readFileSync } from 'node:fs';

import { fail } from './errors.mjs';

const CONFIG_KEYS = new Set(['version', 'persistence', 'mcp', 'grants']);
const PERSISTENCE_KEYS = new Set(['enabled', 'path', 'allowCustomPath', 'plaintextConsent', 'maxStoreBytes']);
const CONSENT_KEYS = new Set(['accepted', 'version', 'acceptedAt']);
const MCP_KEYS = new Set(['grantId']);
const GRANT_KEYS = new Set([
  'grantId',
  'workspaceId',
  'browserInstanceId',
  'originScope',
  'label',
  'allowRead',
  'allowIngest',
  'allowExport',
  'retentionDays',
  'maxCaptures',
  'maxBytes',
  'expiresAt',
]);
const ID_LIMIT = 256;
const LABEL_LIMIT = 256;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

const DEFAULTS = Object.freeze({
  maxStoreBytes: 536870912,
  retentionDays: 30,
  maxCaptures: 1000,
  maxBytes: 67108864,
});
const VALIDATED = new WeakSet();

function configError(message) {
  return fail('E_CONFIG', message, 'Fix the host configuration file.');
}

function isPlainRecord(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function record(value, label) {
  if (!isPlainRecord(value)) configError(`${label} must be a plain object.`);
  if (Object.getOwnPropertySymbols(value).length > 0) configError(`${label} must not contain symbol keys.`);
  return value;
}

function knownKeys(value, allowed, label) {
  for (const name of Object.getOwnPropertyNames(value)) {
    if (!allowed.has(name)) configError(`${label} contains an unsupported property.`);
    const descriptor = Object.getOwnPropertyDescriptor(value, name);
    if (!descriptor || !('value' in descriptor)) configError(`${label} must contain plain data only.`);
  }
}

function boolean(value, label, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') configError(`${label} must be a boolean.`);
  return value;
}

function integer(value, label, fallback, maximum) {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < 0 || (maximum !== undefined && value > maximum)) {
    configError(`${label} must be a bounded non-negative integer.`);
  }
  return value;
}

function positiveInteger(value, label, fallback) {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value <= 0) configError(`${label} must be a positive integer.`);
  return value;
}

function text(value, label, limit) {
  if (typeof value !== 'string' || value.length === 0 || value.length > limit || CONTROL_CHARS.test(value)) {
    configError(`${label} must be a bounded string.`);
  }
  return value;
}

function origin(value, label) {
  const raw = text(value, label, 2048);
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    configError(`${label} must be an absolute origin.`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') configError(`${label} must use http or https.`);
  if (parsed.username !== '' || parsed.password !== '') configError(`${label} must not contain credentials.`);
  if (parsed.origin !== raw) configError(`${label} must be an exact origin without a path, query, or fragment.`);
  return raw;
}

function normalizePolicy(raw) {
  return Object.freeze({
    allowRead: boolean(raw.allowRead, 'grant.allowRead', false),
    allowIngest: boolean(raw.allowIngest, 'grant.allowIngest', false),
    allowExport: boolean(raw.allowExport, 'grant.allowExport', false),
    retentionDays: positiveInteger(raw.retentionDays, 'grant.retentionDays', DEFAULTS.retentionDays),
    maxCaptures: positiveInteger(raw.maxCaptures, 'grant.maxCaptures', DEFAULTS.maxCaptures),
    maxBytes: positiveInteger(raw.maxBytes, 'grant.maxBytes', DEFAULTS.maxBytes),
    expiresAt: raw.expiresAt === null || raw.expiresAt === undefined ? null : integer(raw.expiresAt, 'grant.expiresAt', null),
  });
}

function normalizeGrant(raw) {
  record(raw, 'grant');
  knownKeys(raw, GRANT_KEYS, 'grant');
  const grantId = text(raw.grantId, 'grant.grantId', ID_LIMIT);
  const workspaceId = text(raw.workspaceId, 'grant.workspaceId', ID_LIMIT);
  const browserInstanceId = text(raw.browserInstanceId, 'grant.browserInstanceId', ID_LIMIT);
  const originScope = origin(raw.originScope, 'grant.originScope');
  const label = text(raw.label, 'grant.label', LABEL_LIMIT);
  const policy = normalizePolicy(raw);
  return Object.freeze({ grantId, workspaceId, browserInstanceId, originScope, label, policy });
}

export function validateConfig(raw) {
  if (isPlainRecord(raw) && VALIDATED.has(raw)) return raw;
  record(raw, 'config');
  knownKeys(raw, CONFIG_KEYS, 'config');
  if (raw.version !== 1) configError('config.version must be 1.');
  const persistenceRaw = record(raw.persistence, 'config.persistence');
  knownKeys(persistenceRaw, PERSISTENCE_KEYS, 'config.persistence');
  const enabled = boolean(persistenceRaw.enabled, 'config.persistence.enabled', false);
  const allowCustomPath = boolean(persistenceRaw.allowCustomPath, 'config.persistence.allowCustomPath', false);
  let path = persistenceRaw.path;
  if (path === undefined) path = null;
  if (path !== null) {
    path = text(path, 'config.persistence.path', 4096);
    if (!allowCustomPath) configError('config.persistence.path requires allowCustomPath.');
  }
  const consentRaw = record(persistenceRaw.plaintextConsent, 'config.persistence.plaintextConsent');
  knownKeys(consentRaw, CONSENT_KEYS, 'config.persistence.plaintextConsent');
  const consent = Object.freeze({
    accepted: boolean(consentRaw.accepted, 'config.persistence.plaintextConsent.accepted', false),
    version: integer(consentRaw.version, 'config.persistence.plaintextConsent.version', 0),
    acceptedAt: integer(consentRaw.acceptedAt, 'config.persistence.plaintextConsent.acceptedAt', 0),
  });
  if (enabled && (consent.accepted !== true || consent.version !== 1)) {
    configError('config.persistence requires plaintext consent version 1.');
  }
  const maxStoreBytes = positiveInteger(persistenceRaw.maxStoreBytes, 'config.persistence.maxStoreBytes', DEFAULTS.maxStoreBytes);
  const persistence = Object.freeze({ enabled, path, allowCustomPath, plaintextConsent: consent, maxStoreBytes });
  const mcpRaw = record(raw.mcp, 'config.mcp');
  knownKeys(mcpRaw, MCP_KEYS, 'config.mcp');
  const mcp = Object.freeze({ grantId: text(mcpRaw.grantId, 'config.mcp.grantId', ID_LIMIT) });
  if (!Array.isArray(raw.grants) || raw.grants.length === 0) configError('config.grants must be a non-empty array.');
  const seen = new Set();
  const grants = [];
  for (const entry of raw.grants) {
    const grant = normalizeGrant(entry);
    if (seen.has(grant.grantId)) configError('config.grants must contain unique grant identifiers.');
    seen.add(grant.grantId);
    grants.push(grant);
  }
  if (!seen.has(mcp.grantId)) configError('config.mcp.grantId must reference a configured grant.');
  const config = Object.freeze({ version: 1, persistence, mcp, grants: Object.freeze(grants) });
  VALIDATED.add(config);
  return config;
}

export function loadConfig(path) {
  if (typeof path !== 'string' || path.length === 0) configError('Config path must be a non-empty string.');
  let contents;
  try {
    contents = readFileSync(path, 'utf8');
  } catch {
    configError('Config file could not be read.');
  }
  let parsed;
  try {
    parsed = JSON.parse(contents);
  } catch {
    configError('Config file is not valid JSON.');
  }
  return validateConfig(parsed);
}

export function resolveGrant(config, grantId, now = Date.now()) {
  if (typeof grantId !== 'string' || grantId.length === 0) {
    fail('E_GRANT_DENIED', 'Grant is not available.', 'Use a configured grant identifier.');
  }
  if (!Number.isSafeInteger(now) || now < 0) fail('E_BAD_ARGS', 'Grant clock is invalid.', 'Pass a safe integer clock.');
  const grant = config.grants.find((entry) => entry.grantId === grantId);
  if (!grant) fail('E_GRANT_DENIED', 'Grant is not configured.', 'Ask the host to configure this grant.');
  if (grant.policy.expiresAt !== null && grant.policy.expiresAt <= now) {
    fail('E_GRANT_EXPIRED', 'Grant is expired.', 'Ask the host to issue a new grant.');
  }
  return grant;
}
