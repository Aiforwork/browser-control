import test from "node:test";
import assert from "node:assert/strict";
import { createFileUrlAccessGuard, readFileSchemeAccess } from "../../lib/file-scheme-access.mjs";

test("file URL guard reads the user-controlled Chrome setting", async () => {
  let calls = 0;
  const extensionApi = { async isAllowedFileSchemeAccess() { calls++; return true; } };
  const guard = createFileUrlAccessGuard(extensionApi);
  assert.equal(await guard("https://example.test"), true);
  assert.equal(await guard("file:///D:/fixture.html"), true);
  assert.equal(calls, 1);
});

test("file URL guard distinguishes disabled and unavailable access", async () => {
  assert.equal(await createFileUrlAccessGuard({ isAllowedFileSchemeAccess: async () => false })("file:///D:/fixture.html"), false);
  assert.equal(await createFileUrlAccessGuard({ isAllowedFileSchemeAccess: async () => "unknown" })("file:///D:/fixture.html"), null);
  assert.equal(await createFileUrlAccessGuard({ isAllowedFileSchemeAccess: async () => { throw new Error("unavailable"); } })("file:///D:/fixture.html"), null);
  assert.equal(await readFileSchemeAccess({}), null);
});
