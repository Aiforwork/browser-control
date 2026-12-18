/**
 * Which extension versions the live feature harness may drive.
 *
 * The harness was born on v2.13 and hard-coded that literal; after v2.14 it
 * refused to run even though the protocol was compatible. Accept any v2.x
 * at or above the protocol baseline, and let a v3 require an explicit update
 * instead of silently assuming compatibility.
 */
export const MIN_SUPPORTED_MAJOR = 2;
export const MIN_SUPPORTED_MINOR = 13;

export function parseExtensionVersion(text) {
  const match = /v(\d+)\.(\d+)\.(\d+)/.exec(String(text ?? ""));
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

export function isSupportedExtensionStatus(text) {
  const version = parseExtensionVersion(text);
  if (!version) return false;
  return version.major === MIN_SUPPORTED_MAJOR && version.minor >= MIN_SUPPORTED_MINOR;
}

export function compareExtensionStatus(textA, textB) {
  const a = parseExtensionVersion(textA) ?? { major: 0, minor: 0, patch: 0 };
  const b = parseExtensionVersion(textB) ?? { major: 0, minor: 0, patch: 0 };
  if (a.major !== b.major) return b.major - a.major;
  if (a.minor !== b.minor) return b.minor - a.minor;
  return b.patch - a.patch;
}
