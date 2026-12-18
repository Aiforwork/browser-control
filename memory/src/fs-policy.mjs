import { fileURLToPath } from 'node:url';
import { chmodSync, existsSync, lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, parse, resolve, sep } from 'node:path';

import { fail } from './errors.mjs';

const POSIX_ROOT = join('opencode', 'web-memory');
const DB_NAME = 'memory.sqlite3';
const MAX_PATH_CHARS = 4096;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

function pathError(message, hint = 'Use the host default path or an absolute local path.') {
  return fail('E_PATH_DENIED', message, hint);
}

function consentGranted(config) {
  const consent = config?.persistence?.plaintextConsent;
  return consent?.accepted === true && consent?.version === 1;
}

function defaultBase() {
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA;
    if (!local) pathError('Default data directory is unavailable.');
    return join(local, POSIX_ROOT);
  }
  const xdg = process.env.XDG_DATA_HOME;
  if (xdg && isAbsolute(xdg)) return join(xdg, POSIX_ROOT);
  return join(homedir(), '.local', 'share', POSIX_ROOT);
}

function rejectUnsafe(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_PATH_CHARS) {
    pathError('Store path must be a bounded non-empty string.');
  }
  if (CONTROL_CHARS.test(raw)) pathError('Store path contains control characters.');
  if (raw.startsWith('\\\\') || raw.startsWith('//')) pathError('Network and UNC paths are not supported.');
  if (!isAbsolute(raw)) pathError('Store path must be absolute.');
}

function checkFinalSymlink(target) {
  let stats;
  try {
    stats = lstatSync(target);
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    pathError('Store path could not be inspected.');
  }
  if (stats.isSymbolicLink()) pathError('Store path must not be a symbolic link.');
  return true;
}

function assertNoSymlinkAncestors(target) {
  const resolved = resolve(target);
  const root = parse(resolved).root;
  const segments = resolved.slice(root.length).split(sep).filter((part) => part.length > 0);
  let current = root;
  for (const segment of segments) {
    current = join(current, segment);
    let stats;
    try {
      stats = lstatSync(current);
    } catch (error) {
      if (error?.code === 'ENOENT') return;
      pathError('Store path could not be inspected.');
    }
    if (stats.isSymbolicLink()) pathError('Store path must not traverse symbolic links.');
  }
}

function isInside(candidate, base) {
  const normalizedCandidate = resolve(candidate).toLowerCase();
  const normalizedBase = resolve(base).toLowerCase();
  return normalizedCandidate === normalizedBase || normalizedCandidate.startsWith(`${normalizedBase}${sep}`);
}

function findRepositoryRoot(start) {
  let current = resolve(start);
  const root = parse(current).root;
  for (;;) {
    if (existsSync(join(current, '.git'))) return current;
    if (current === root) return null;
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function moduleRepositoryRoot() {
  try {
    return findRepositoryRoot(dirname(fileURLToPath(import.meta.url)));
  } catch {
    return null;
  }
}

function targetRepositoryRoot(target) {
  return findRepositoryRoot(dirname(target));
}

function isInsideRepository(candidate, repositoryRoot) {
  return repositoryRoot !== null && isInside(candidate, repositoryRoot);
}

function implementedDirectory() {
  return dirname(fileURLToPath(import.meta.url));
}

export function resolveStorePath(config) {
  if (!config || config.persistence?.enabled !== true) {
    fail('E_DISABLED', 'Web memory persistence is disabled.', 'Enable persistence in the host configuration first.');
  }
  if (!consentGranted(config)) {
    fail('E_CONSENT_REQUIRED', 'Plaintext storage consent is required.', 'Record plaintext consent version 1 before using persistence.');
  }
  const custom = config.persistence.path !== null && config.persistence.path !== undefined;
  if (custom && config.persistence.allowCustomPath !== true) {
    fail('E_CONFIG', 'Custom store paths are not allowed.', 'Enable persistence.allowCustomPath in the host configuration.');
  }
  const target = custom ? resolve(config.persistence.path) : join(defaultBase(), DB_NAME);
  rejectUnsafe(target);
  if (
    isInside(target, implementedDirectory()) ||
    isInsideRepository(target, moduleRepositoryRoot()) ||
    isInsideRepository(target, targetRepositoryRoot(target))
  ) {
    pathError('Store path must be outside the working tree.', 'Choose a host data directory.');
  }
  if (!custom && dirname(target) !== defaultBase()) {
    pathError('Store path does not match the private default directory.');
  }
  return Object.freeze({
    path: target,
    directory: dirname(target),
    custom,
    aclVerified: false,
    privateModeRequired: process.platform !== 'win32',
  });
}

export function assertPrivatePath(pathSpec, config) {
  if (!config || config.persistence?.enabled !== true) {
    fail('E_DISABLED', 'Web memory persistence is disabled.', 'Enable persistence in the host configuration first.');
  }
  if (typeof pathSpec?.path !== 'string' || typeof pathSpec?.directory !== 'string') {
    pathError('Store path is not resolved.');
  }
  rejectUnsafe(pathSpec.path);
  rejectUnsafe(pathSpec.directory);
  if (pathSpec.custom !== true && pathSpec.path !== join(resolve(pathSpec.directory), DB_NAME)) {
    pathError('Store path is not in the resolved private directory.');
  }
  assertNoSymlinkAncestors(pathSpec.directory);
  assertNoSymlinkAncestors(pathSpec.path);
  const directoryExists = checkFinalSymlink(pathSpec.directory);
  if (!directoryExists) return false;
  if (pathSpec.privateModeRequired) {
    const directoryMode = lstatSync(pathSpec.directory).mode & 0o777;
    if ((directoryMode & 0o077) !== 0) pathError('Store directory permissions are too open.', 'Use directory mode 0700.');
  }
  const targetExists = checkFinalSymlink(pathSpec.path);
  if (!targetExists) return true;
  const stats = lstatSync(pathSpec.path);
  if (!stats.isFile()) pathError('Store path is not a regular file.');
  if (pathSpec.privateModeRequired && (stats.mode & 0o077) !== 0) {
    pathError('Store file permissions are too open.', 'Use file mode 0600.');
  }
  return true;
}

export function preparePrivatePath(pathSpec, config) {
  assertPrivatePath(pathSpec, config);
  if (pathSpec.custom && config.persistence.allowCustomPath !== true) {
    pathError('Custom store paths require explicit configuration.');
  }
  mkdirSync(pathSpec.directory, { recursive: true, mode: 0o700 });
  const resolvedDirectory = resolve(realpathSync(pathSpec.directory)).toLowerCase();
  if (resolvedDirectory !== resolve(pathSpec.directory).toLowerCase()) {
    pathError('Store directory contains a symbolic link.');
  }
  if (process.platform !== 'win32') {
    chmodSync(pathSpec.directory, 0o700);
    try {
      chmodSync(pathSpec.path, 0o600);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
  }
  return Object.freeze({
    path: pathSpec.path,
    directory: pathSpec.directory,
    custom: pathSpec.custom,
    aclVerified: false,
    privateModeRequired: pathSpec.privateModeRequired,
  });
}
