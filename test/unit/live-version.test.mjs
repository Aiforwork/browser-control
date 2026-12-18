import test from "node:test";
import assert from "node:assert/strict";
import { isSupportedExtensionStatus, parseExtensionVersion } from "../live/version.mjs";

test("live harness accepts the current v2 protocol line", () => {
  assert.deepEqual(parseExtensionVersion("Extension san sang v2.14.0 (Chrome)"), {
    major: 2,
    minor: 14,
    patch: 0,
  });
  assert.equal(isSupportedExtensionStatus("Extension san sang v2.14.0"), true);
  assert.equal(isSupportedExtensionStatus("Extension san sang v2.15.0"), true);
  assert.equal(isSupportedExtensionStatus("Extension san sang v2.16.0"), true);
  assert.equal(isSupportedExtensionStatus("Extension san sang v2.17.0"), true);
  assert.equal(isSupportedExtensionStatus("Extension san sang v2.18.0"), true);
  assert.equal(isSupportedExtensionStatus("Extension san sang v2.19.0"), true);
  assert.equal(isSupportedExtensionStatus("Extension san sang v2.20.0"), true);
  assert.equal(isSupportedExtensionStatus("Extension san sang v2.21.0"), true);
  assert.equal(isSupportedExtensionStatus("Extension san sang v2.22.0"), true);
  assert.equal(isSupportedExtensionStatus("Extension san sang v2.23.0"), true);
  assert.equal(isSupportedExtensionStatus("Extension san sang v2.24.0"), true);
  assert.equal(isSupportedExtensionStatus("Extension san sang v2.25.0"), true);
  assert.equal(isSupportedExtensionStatus("Extension san sang v2.26.0"), true);
  assert.equal(isSupportedExtensionStatus("Extension san sang v2.27.0"), true);
  assert.equal(isSupportedExtensionStatus("Extension san sang v2.28.0"), true);
  assert.equal(isSupportedExtensionStatus("Extension san sang v2.29.0"), true);
  assert.equal(isSupportedExtensionStatus("Extension san sang v2.13.0"), true);
});

test("live harness rejects a missing, old-major or future-major version", () => {
  assert.equal(isSupportedExtensionStatus("Extension san sang"), false);
  assert.equal(isSupportedExtensionStatus("Extension san sang v1.9.0"), false);
  assert.equal(isSupportedExtensionStatus("Extension san sang v3.0.0"), false);
  assert.equal(isSupportedExtensionStatus("Extension san sang v2.12.9"), false);
});
