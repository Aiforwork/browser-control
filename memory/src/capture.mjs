import { createHash } from 'node:crypto';

const EXTRACTOR_VERSION = 'wm03-capture-v1';
const DEFAULT_TIMEOUT_MS = 30000;
const MIN_TIMEOUT_MS = 50;
const MAX_TIMEOUT_MS = 30000;
const MIN_CHARS = 200;
const MAX_CHARS = 8192;
const TRUNCATION_MARKER_ALLOWANCE = 128;
const ID_LIMIT = 256;
const WRAPPER_LIMIT = 64;
const URL_LIMIT = 2048;
const MIME_LIMIT = 256;
const READ_SCOPE = 'main-frame-loaded-text-prefix';
const EXTRACTION_SCOPE = 'main-frame-loaded-text-prefix:read_text-output';
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

const OPTION_KEYS = new Set(['enabled', 'probe', 'cache', 'context', 'grant', 'signal', 'now', 'timeoutMs']);
const CONTEXT_KEYS = ['workspaceId', 'browserInstanceId', 'originScope', 'grantId', 'grantEpoch'];
const CONTEXT_KEY_SET = new Set(CONTEXT_KEYS);
const GRANT_KEY_SET = new Set(['grantId', 'browserId', 'tabId', 'origin', 'maxChars']);
const IDENTITY_KEYS = [
  'frameId',
  'loaderId',
  'url',
  'origin',
  'securityOrigin',
  'mimeType',
  'wrapperKind',
  'observedAt',
];
const IDENTITY_KEY_SET = new Set(IDENTITY_KEYS);
const READ_KEYS = [
  'text',
  'length',
  'totalChars',
  'truncated',
  'partial',
  'promptInjectionSanitizedCount',
  'scope',
  'maxChars',
  'observedAt',
];
const READ_KEY_SET = new Set(READ_KEYS);

const SAFE_CODES = new Set([
  'E_ABORTED',
  'E_BAD_ARGS',
  'E_BLOCKED_PAGE',
  'E_BROWSER_MISMATCH',
  'E_BUSY',
  'E_CACHE_ENTRY_TOO_LARGE',
  'E_CAPTURE_UNSTABLE',
  'E_CDP_TIMEOUT',
  'E_CLOSED',
  'E_CONFIG',
  'E_DEBUGGER_BUSY',
  'E_DIALOG_OPEN',
  'E_DISABLED',
  'E_GRANT_DENIED',
  'E_HELLO_TIMEOUT',
  'E_INTERNAL',
  'E_METADATA_UNPROVEN',
  'E_NO_TAB',
  'E_POLICY_DENIED',
  'E_PRECONDITION',
  'E_PROTOCOL_MISMATCH',
  'E_REMOTE',
  'E_RESPONSE_TOO_LARGE',
  'E_SENSITIVE_URL',
  'E_TAB_CLOSED',
  'E_TAB_MISMATCH',
  'E_TIMEOUT',
  'E_UNSUPPORTED',
]);

const STOP = Object.freeze({ stop: true });

export class CaptureError extends Error {
  constructor(code, message, options = {}) {
    super(message);
    this.name = 'CaptureError';
    this.code = code;
    this.remoteCancelled = options.remoteCancelled === true;
  }
}

function badArgs(message) {
  return new CaptureError('E_BAD_ARGS', message);
}

function denied(message = 'Capture context or grant is not permitted.') {
  return new CaptureError('E_GRANT_DENIED', message);
}

function metadata(message = 'Probe metadata is missing or malformed.') {
  return new CaptureError('E_METADATA_UNPROVEN', message);
}

function unstable() {
  return new CaptureError('E_CAPTURE_UNSTABLE', 'Capture observations are not stable.');
}

function sensitiveUrl() {
  return new CaptureError('E_SENSITIVE_URL', 'Capture url contains credentials, query, or fragment data.');
}

function sha256(value) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function isPlainRecord(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isObjectLike(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasSymbols(value) {
  return Object.getOwnPropertySymbols(value).length > 0;
}

function boundedStringOrNull(value, limit) {
  if (typeof value !== 'string') return null;
  if (value.length === 0 || value.length > limit || value.trim().length === 0) return null;
  if (CONTROL_CHARS.test(value)) return null;
  return value;
}

function integerOrNull(value, min, max) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) return null;
  if (value < min || value > max) return null;
  return value;
}

function requiredField(record, name, label, fail) {
  const descriptor = Object.getOwnPropertyDescriptor(record, name);
  if (!descriptor) throw fail(`${label}.${name} is required`);
  if (!('value' in descriptor)) throw fail(`${label}.${name} must not be an accessor property`);
  return descriptor.value;
}

function optionalField(record, name, label, fail) {
  const descriptor = Object.getOwnPropertyDescriptor(record, name);
  if (!descriptor) return undefined;
  if (!('value' in descriptor)) throw fail(`${label}.${name} must not be an accessor property`);
  return descriptor.value;
}

function checkKnownFields(record, allowed, label, fail) {
  if (hasSymbols(record)) throw fail(`${label} contains an unsupported field`);
  for (const name of Object.getOwnPropertyNames(record)) {
    if (!allowed.has(name)) throw fail(`${label} contains an unsupported field`);
    const descriptor = Object.getOwnPropertyDescriptor(record, name);
    if (!descriptor || !('value' in descriptor)) {
      throw fail(`${label} must not contain accessor properties`);
    }
  }
}

function methodOf(target, name) {
  let current = target;
  while (current !== null) {
    const descriptor = Object.getOwnPropertyDescriptor(current, name);
    if (descriptor) {
      if (!('value' in descriptor)) return null;
      return typeof descriptor.value === 'function' ? descriptor.value : null;
    }
    current = Object.getPrototypeOf(current);
  }
  return null;
}

function normalizeGrantOrigin(value) {
  const text = boundedStringOrNull(value, URL_LIMIT);
  if (text === null) throw denied();
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    throw denied();
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw denied();
  if (parsed.username !== '' || parsed.password !== '') throw denied();
  if (parsed.pathname !== '/' || parsed.search !== '' || parsed.hash !== '') throw denied();
  const host = parsed.hostname;
  if (host !== '127.0.0.1' && host !== '[::1]') throw denied();
  if (parsed.port === '') throw denied();
  const port = Number(parsed.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw denied();
  const canonical = `${parsed.protocol}//${host}:${parsed.port}`;
  if (text !== canonical) throw denied();
  return canonical;
}

function normalizeContext(raw) {
  if (!isPlainRecord(raw)) throw badArgs('context must be a plain object');
  checkKnownFields(raw, CONTEXT_KEY_SET, 'context', badArgs);
  const workspaceId = boundedStringOrNull(requiredField(raw, 'workspaceId', 'context', badArgs), ID_LIMIT);
  const browserInstanceId = boundedStringOrNull(requiredField(raw, 'browserInstanceId', 'context', badArgs), ID_LIMIT);
  const originScope = boundedStringOrNull(requiredField(raw, 'originScope', 'context', badArgs), ID_LIMIT);
  const grantId = boundedStringOrNull(requiredField(raw, 'grantId', 'context', badArgs), ID_LIMIT);
  const grantEpoch = integerOrNull(requiredField(raw, 'grantEpoch', 'context', badArgs), 0, Number.MAX_SAFE_INTEGER);
  if (workspaceId === null) throw badArgs('context.workspaceId must be a non-empty bounded string');
  if (browserInstanceId === null) throw badArgs('context.browserInstanceId must be a non-empty bounded string');
  if (originScope === null) throw badArgs('context.originScope must be a non-empty bounded string');
  if (grantId === null) throw badArgs('context.grantId must be a non-empty bounded string');
  if (grantEpoch === null) throw badArgs('context.grantEpoch must be a non-negative safe integer');
  return Object.freeze({ workspaceId, browserInstanceId, originScope, grantId, grantEpoch });
}

function normalizeGrant(raw) {
  if (!isPlainRecord(raw)) throw badArgs('grant must be a plain object');
  checkKnownFields(raw, GRANT_KEY_SET, 'grant', badArgs);
  const grantId = boundedStringOrNull(requiredField(raw, 'grantId', 'grant', badArgs), ID_LIMIT);
  const browserId = boundedStringOrNull(requiredField(raw, 'browserId', 'grant', badArgs), ID_LIMIT);
  const tabId = integerOrNull(requiredField(raw, 'tabId', 'grant', badArgs), 1, Number.MAX_SAFE_INTEGER);
  const originValue = requiredField(raw, 'origin', 'grant', badArgs);
  if (grantId === null) throw badArgs('grant.grantId must be a non-empty bounded string');
  if (browserId === null) throw badArgs('grant.browserId must be a non-empty bounded string');
  if (tabId === null) throw badArgs('grant.tabId must be a positive safe integer');
  const origin = normalizeGrantOrigin(originValue);
  let maxChars = null;
  if (Object.prototype.hasOwnProperty.call(raw, 'maxChars')) {
    const value = requiredField(raw, 'maxChars', 'grant', badArgs);
    if (value !== undefined) {
      maxChars = integerOrNull(value, MIN_CHARS, MAX_CHARS);
      if (maxChars === null) throw badArgs('grant.maxChars must be an integer between 200 and 8192');
    }
  }
  return Object.freeze({ grantId, browserId, tabId, origin, maxChars });
}

function normalizeOptions(options) {
  if (options === undefined) options = {};
  if (!isPlainRecord(options)) throw badArgs('options must be a plain object');
  const enabledDescriptor = Object.getOwnPropertyDescriptor(options, 'enabled');
  if (enabledDescriptor && !('value' in enabledDescriptor)) {
    throw badArgs('options must not contain accessor properties');
  }
  const enabled = enabledDescriptor ? enabledDescriptor.value : false;
  if (typeof enabled !== 'boolean') throw badArgs('enabled must be a boolean');
  if (!enabled) return { enabled: false };
  checkKnownFields(options, OPTION_KEYS, 'options', badArgs);
  const probe = requiredField(options, 'probe', 'options', badArgs);
  const cache = requiredField(options, 'cache', 'options', badArgs);
  const context = normalizeContext(requiredField(options, 'context', 'options', badArgs));
  const grant = normalizeGrant(requiredField(options, 'grant', 'options', badArgs));
  const timeoutValue = optionalField(options, 'timeoutMs', 'options', badArgs);
  const timeoutMs = timeoutValue === undefined ? DEFAULT_TIMEOUT_MS : timeoutValue;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < MIN_TIMEOUT_MS || timeoutMs > MAX_TIMEOUT_MS) {
    throw badArgs('timeoutMs must be an integer between 50 and 30000');
  }
  const nowValue = optionalField(options, 'now', 'options', badArgs);
  const now = nowValue === undefined ? Date.now : nowValue;
  if (typeof now !== 'function') throw badArgs('now must be a function');
  const signal = optionalField(options, 'signal', 'options', badArgs);
  let signalApi = null;
  if (signal !== undefined) {
    if (!isObjectLike(signal)) throw badArgs('signal must be an AbortSignal-like object');
    const addListener = methodOf(signal, 'addEventListener');
    const removeListener = methodOf(signal, 'removeEventListener');
    let aborted;
    try {
      aborted = signal.aborted;
    } catch {
      throw badArgs('signal must be an AbortSignal-like object');
    }
    if (typeof aborted !== 'boolean' || addListener === null || removeListener === null) {
      throw badArgs('signal must be an AbortSignal-like object');
    }
    signalApi = { addListener, removeListener };
  }
  if (!isObjectLike(probe)) throw badArgs('probe must provide open, readDocumentIdentity, readText, and close');
  const probeApi = {
    open: methodOf(probe, 'open'),
    readDocumentIdentity: methodOf(probe, 'readDocumentIdentity'),
    readText: methodOf(probe, 'readText'),
    close: methodOf(probe, 'close'),
  };
  if (
    probeApi.open === null ||
    probeApi.readDocumentIdentity === null ||
    probeApi.readText === null ||
    probeApi.close === null
  ) {
    throw badArgs('probe must provide open, readDocumentIdentity, readText, and close');
  }
  if (!isObjectLike(cache)) throw badArgs('cache must provide put');
  const put = methodOf(cache, 'put');
  if (put === null) throw badArgs('cache must provide put');
  if (context.browserInstanceId !== grant.browserId) throw denied();
  if (context.originScope !== grant.origin) throw denied();
  if (context.grantId !== grant.grantId) throw denied();
  return {
    enabled: true,
    probe,
    probeApi,
    cache,
    put,
    context,
    grant,
    now,
    timeoutMs,
    signal,
    signalApi,
  };
}

function normalizeIdentity(raw, grant) {
  if (!isPlainRecord(raw)) throw metadata('Probe identity is not an object.');
  checkKnownFields(raw, IDENTITY_KEY_SET, 'Probe identity', metadata);
  const frameId = boundedStringOrNull(requiredField(raw, 'frameId', 'Probe identity', metadata), ID_LIMIT);
  const loaderId = boundedStringOrNull(requiredField(raw, 'loaderId', 'Probe identity', metadata), ID_LIMIT);
  const url = boundedStringOrNull(requiredField(raw, 'url', 'Probe identity', metadata), URL_LIMIT);
  const origin = boundedStringOrNull(requiredField(raw, 'origin', 'Probe identity', metadata), URL_LIMIT);
  const securityRaw = requiredField(raw, 'securityOrigin', 'Probe identity', metadata);
  const mimeType = boundedStringOrNull(requiredField(raw, 'mimeType', 'Probe identity', metadata), MIME_LIMIT);
  const wrapperKind = boundedStringOrNull(requiredField(raw, 'wrapperKind', 'Probe identity', metadata), WRAPPER_LIMIT);
  const observedAt = integerOrNull(
    requiredField(raw, 'observedAt', 'Probe identity', metadata),
    0,
    Number.MAX_SAFE_INTEGER,
  );
  if (frameId === null) throw metadata('Probe identity frameId is missing or malformed.');
  if (loaderId === null) throw metadata('Probe identity loaderId is missing or malformed.');
  if (url === null) throw metadata('Probe identity url is missing or malformed.');
  if (origin === null) throw metadata('Probe identity origin is missing or malformed.');
  if (mimeType === null) throw metadata('Probe identity mimeType is missing or malformed.');
  if (wrapperKind === null) throw metadata('Probe identity wrapperKind is missing or malformed.');
  if (observedAt === null) throw metadata('Probe identity observedAt is missing or malformed.');
  let securityOrigin = null;
  if (securityRaw !== null) {
    securityOrigin = boundedStringOrNull(securityRaw, URL_LIMIT);
    if (securityOrigin === null) throw metadata('Probe identity securityOrigin is missing or malformed.');
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw metadata('Probe identity url is not a valid url.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw metadata('Probe identity url is not an http or https page.');
  }
  if (url.includes('?') || url.includes('#')) throw sensitiveUrl();
  if (parsed.username !== '' || parsed.password !== '') throw sensitiveUrl();
  if (parsed.search !== '' || parsed.hash !== '') throw sensitiveUrl();
  if (parsed.origin !== grant.origin) throw denied();
  if (origin !== parsed.origin) throw metadata('Probe identity origin does not match its url.');
  if (securityOrigin !== null && securityOrigin !== parsed.origin) throw denied();
  const mediaType = mimeType.split(';', 1)[0].trim().toLowerCase();
  if (mediaType !== 'text/html' && mediaType !== 'application/xhtml+xml') {
    throw metadata('Probe identity mimeType is not html.');
  }
  return {
    frameId,
    loaderId,
    url,
    origin: parsed.origin,
    securityOrigin,
    mimeType,
    wrapperKind,
    observedAt,
  };
}

function normalizeRead(raw, grant) {
  if (!isPlainRecord(raw)) throw metadata('Probe read is not an object.');
  checkKnownFields(raw, READ_KEY_SET, 'Probe read', metadata);
  const text = requiredField(raw, 'text', 'Probe read', metadata);
  if (typeof text !== 'string') throw metadata('Probe read text must be a string.');
  const length = integerOrNull(requiredField(raw, 'length', 'Probe read', metadata), 0, Number.MAX_SAFE_INTEGER);
  const totalChars = integerOrNull(requiredField(raw, 'totalChars', 'Probe read', metadata), 0, Number.MAX_SAFE_INTEGER);
  const truncated = requiredField(raw, 'truncated', 'Probe read', metadata);
  const partial = requiredField(raw, 'partial', 'Probe read', metadata);
  const sanitized = integerOrNull(
    requiredField(raw, 'promptInjectionSanitizedCount', 'Probe read', metadata),
    0,
    Number.MAX_SAFE_INTEGER,
  );
  const scope = requiredField(raw, 'scope', 'Probe read', metadata);
  const maxChars = integerOrNull(requiredField(raw, 'maxChars', 'Probe read', metadata), MIN_CHARS, MAX_CHARS);
  const observedAt = integerOrNull(
    requiredField(raw, 'observedAt', 'Probe read', metadata),
    0,
    Number.MAX_SAFE_INTEGER,
  );
  if (length === null) throw metadata('Probe read length is missing or malformed.');
  if (totalChars === null) throw metadata('Probe read totalChars is missing or malformed.');
  if (typeof truncated !== 'boolean') throw metadata('Probe read truncated must be a boolean.');
  if (typeof partial !== 'boolean') throw metadata('Probe read partial must be a boolean.');
  if (sanitized === null) throw metadata('Probe read promptInjectionSanitizedCount is missing or malformed.');
  if (scope !== READ_SCOPE) throw metadata('Probe read scope is not the supported main-frame prefix scope.');
  if (maxChars === null) throw metadata('Probe read maxChars must be an integer between 200 and 8192.');
  if (observedAt === null) throw metadata('Probe read observedAt is missing or malformed.');
  if (length !== text.length) throw metadata('Probe read length does not match its text.');
  if (grant.maxChars !== null && maxChars !== grant.maxChars) {
    throw metadata('Probe read maxChars does not match the granted budget.');
  }
  if (text.length > maxChars + TRUNCATION_MARKER_ALLOWANCE) {
    throw metadata('Probe read text exceeds the configured character budget.');
  }
  if (partial !== truncated) throw metadata('Probe read partial must match truncated.');
  if (truncated) {
    if (totalChars <= maxChars) {
      throw metadata('Probe read truncation metadata contradicts the text prefix.');
    }
  } else {
    if (totalChars !== length) throw metadata('Probe read totalChars does not match a complete text.');
    if (length > maxChars) throw metadata('Probe read text exceeds maxChars without truncation.');
  }
  return {
    text,
    length,
    totalChars,
    truncated,
    partial,
    promptInjectionSanitizedCount: sanitized,
    scope,
    maxChars,
    observedAt,
  };
}

function sameIdentity(left, right) {
  return left.frameId === right.frameId && left.loaderId === right.loaderId && left.url === right.url;
}

function sameRead(left, right) {
  return (
    sha256(left.text) === sha256(right.text) &&
    left.length === right.length &&
    left.totalChars === right.totalChars &&
    left.truncated === right.truncated &&
    left.promptInjectionSanitizedCount === right.promptInjectionSanitizedCount &&
    left.maxChars === right.maxChars &&
    left.scope === right.scope
  );
}

function computeRevision(identity, read, textDigest) {
  return sha256(JSON.stringify([
    EXTRACTOR_VERSION,
    identity.url,
    sha256(identity.frameId),
    sha256(identity.loaderId),
    textDigest,
    read.scope,
    read.truncated,
    read.length,
    read.totalChars,
    read.maxChars,
    read.promptInjectionSanitizedCount,
  ]));
}

function computeCaptureId(context, grant, revision) {
  return sha256(JSON.stringify([
    context.workspaceId,
    context.browserInstanceId,
    context.originScope,
    context.grantId,
    context.grantEpoch,
    grant.tabId,
    revision,
  ]));
}

function readClock(now) {
  const message = 'clock must return a non-negative safe integer timestamp';
  let value;
  try {
    value = now();
  } catch {
    throw badArgs(message);
  }
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw badArgs(message);
  return value;
}

function normalizeFailure(error) {
  if (error instanceof CaptureError) {
    if (SAFE_CODES.has(error.code)) return error;
    return new CaptureError('E_INTERNAL', 'Capture dependency failed.');
  }
  return externalFailure(error);
}

function externalFailure(error) {
  let code = null;
  try {
    code = error !== null && typeof error === 'object' ? error.code : null;
  } catch {
    code = null;
  }
  if (typeof code === 'string' && SAFE_CODES.has(code)) {
    return new CaptureError(code, 'Capture dependency failed.');
  }
  return new CaptureError('E_INTERNAL', 'Capture dependency failed.');
}

async function callProbe(fn) {
  try {
    return await fn();
  } catch (error) {
    throw externalFailure(error);
  }
}

function createDisabledSession() {
  const result = Object.freeze({ stored: false, reason: 'disabled' });
  return Object.freeze({
    capture: async () => result,
    close: () => {},
  });
}

export function createCaptureSession(options = {}) {
  const config = normalizeOptions(options);
  if (!config.enabled) return createDisabledSession();
  const { probe, probeApi, cache, put, context, grant, now, timeoutMs, signal, signalApi } = config;
  let closed = false;
  let used = false;
  let busy = false;
  let probeClosed = false;
  let cancelActive = null;

  function closeProbe() {
    if (probeClosed) return;
    probeClosed = true;
    try {
      probeApi.close.call(probe);
    } catch {}
  }

  function close() {
    if (closed) return;
    closed = true;
    if (cancelActive === null) {
      closeProbe();
      return;
    }
    const cancel = cancelActive;
    cancelActive = null;
    cancel(new CaptureError('E_CLOSED', 'Capture session is closed.'));
  }

  function commit() {
    if (!sameIdentity(identityA, identityB) || !sameIdentity(identityB, identityC)) throw unstable();
    if (!sameRead(readA, readB)) throw unstable();
    const textDigest = sha256(readA.text);
    const revision = computeRevision(identityB, readA, textDigest);
    const captureId = computeCaptureId(context, grant, revision);
    const coverage = readA.truncated ? 'partial' : 'completeWithinScope';
    if (doneFlag()) throw STOP;
    const observedAt = readClock(now);
    if (doneFlag()) throw STOP;
    const capture = {
      captureId,
      text: readA.text,
      sourceUrl: identityB.url,
      observedAt,
      revision,
      coverage,
      extractionScope: EXTRACTION_SCOPE,
    };
    let putResult;
    try {
      putResult = put.call(cache, context, capture);
    } catch (error) {
      throw normalizeFailure(error);
    }
    if (putResult === null || typeof putResult !== 'object' || putResult.stored !== true) {
      return Object.freeze({ stored: false, reason: 'cache-disabled' });
    }
    const provenance = Object.freeze({
      sourceKind: 'read_text-output',
      scope: readA.scope,
      extractionVersion: EXTRACTOR_VERSION,
      frameIdHash: sha256(identityB.frameId),
      loaderIdHash: sha256(identityB.loaderId),
      promptInjectionSanitizedCount: readA.promptInjectionSanitizedCount,
      length: readA.length,
      totalChars: readA.totalChars,
      truncated: readA.truncated,
    });
    return Object.freeze({
      stored: true,
      captureId,
      revision,
      coverage,
      observedAt,
      freshness: 'observed',
      provenance,
    });
  }

  let identityA = null;
  let identityB = null;
  let identityC = null;
  let readA = null;
  let readB = null;
  let doneFlag = () => false;

  function run() {
    return new Promise((resolve, reject) => {
      let done = false;
      let timer = null;
      let abortHandler = null;
      doneFlag = () => done;

      const removeAbort = () => {
        if (signalApi !== null && abortHandler !== null) {
          try {
            signalApi.removeListener.call(signal, 'abort', abortHandler);
          } catch {}
          abortHandler = null;
        }
      };

      const finish = (error, value) => {
        if (done) return;
        done = true;
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        removeAbort();
        cancelActive = null;
        busy = false;
        if (error) reject(normalizeFailure(error));
        else resolve(value);
      };

      const stop = (error) => {
        if (done) return;
        closeProbe();
        finish(error);
      };

      const ensureActive = () => {
        if (done) throw STOP;
      };

      const handleAbort = () => {
        if (done) return;
        closeProbe();
        finish(new CaptureError(
          'E_ABORTED',
          'Capture aborted locally; the remote was not cancelled.',
          { remoteCancelled: false },
        ));
      };

      cancelActive = stop;

      if (signalApi !== null) {
        let abortedNow;
        try {
          abortedNow = signal.aborted === true;
        } catch {
          stop(badArgs('signal must be an AbortSignal-like object'));
          return;
        }
        if (abortedNow) {
          handleAbort();
          return;
        }
      }

      timer = setTimeout(() => {
        if (done) return;
        closeProbe();
        finish(new CaptureError('E_TIMEOUT', 'Capture timed out.'));
      }, timeoutMs);
      if (timer !== null && typeof timer.unref === 'function') timer.unref();

      if (signalApi !== null) {
        abortHandler = handleAbort;
        try {
          signalApi.addListener.call(signal, 'abort', abortHandler, { once: true });
        } catch {
          abortHandler = null;
          stop(badArgs('signal must be an AbortSignal-like object'));
          return;
        }
      }

      if (done) return;

      (async () => {
        await callProbe(() => probeApi.open.call(probe));
        ensureActive();
        identityA = normalizeIdentity(await callProbe(() => probeApi.readDocumentIdentity.call(probe)), grant);
        ensureActive();
        readA = normalizeRead(await callProbe(() => probeApi.readText.call(probe)), grant);
        ensureActive();
        identityB = normalizeIdentity(await callProbe(() => probeApi.readDocumentIdentity.call(probe)), grant);
        ensureActive();
        readB = normalizeRead(await callProbe(() => probeApi.readText.call(probe)), grant);
        ensureActive();
        identityC = normalizeIdentity(await callProbe(() => probeApi.readDocumentIdentity.call(probe)), grant);
        ensureActive();
        return commit();
      })().then((value) => {
        if (done) return;
        closeProbe();
        finish(null, value);
      }).catch((error) => {
        if (done) return;
        closeProbe();
        finish(error);
      });
    });
  }

  function capture(...args) {
    if (closed) return Promise.reject(new CaptureError('E_CLOSED', 'Capture session is closed.'));
    if (args.length > 0) return Promise.reject(badArgs('capture does not accept arguments'));
    if (busy) return Promise.reject(new CaptureError('E_BUSY', 'Capture is already running.'));
    if (used) return Promise.reject(new CaptureError('E_CLOSED', 'Capture session is closed.'));
    used = true;
    busy = true;
    return run();
  }

  return Object.freeze({ capture, close });
}
