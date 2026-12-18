import test from 'node:test';
import assert from 'node:assert/strict';
import { waitForDevToolsPort } from '../live/devtools-port.mjs';
const valid = '61133\n/devtools/browser/test-id\n';
function harness(values, extra = {}) {
  let clock = 0, reads = 0;
  return { options: { now: () => clock, wait: async ms => { clock += ms; }, timeoutMs: 90,
    read: async () => { const value = values[Math.min(reads++, values.length - 1)]; if (value instanceof Error) throw value; return value; }, ...extra }, reads: () => reads };
}
for (const code of ['EBUSY', 'ENOENT', 'EACCES']) test(`DevTools startup retries ${code} without relaunch`, async () => {
  const h = harness([Object.assign(new Error('temporary'), { code }), valid]);
  assert.equal(await waitForDevToolsPort('unused', h.options), 61133);
  assert.equal(h.reads(), 2);
});
test('DevTools startup waits for complete valid port and endpoint', async () => {
  const h = harness(['', '99999\n/devtools/browser/test-id\n', valid]);
  assert.equal(await waitForDevToolsPort('unused', h.options), 61133);
});
test('DevTools startup lock has a bounded failure', async () => {
  const h = harness([Object.assign(new Error('temporary'), { code: 'EBUSY' })]);
  await assert.rejects(waitForDevToolsPort('unused', h.options), /Timed out/);
  assert.equal(h.reads(), 3);
});
test('DevTools startup preserves unexpected read errors', async () => {
  const error = Object.assign(new Error('disk failure'), { code: 'EIO' });
  await assert.rejects(waitForDevToolsPort('unused', harness([error]).options), error);
});
test('DevTools startup refuses a process already exited', async () => {
  const h = harness([valid], { isExited: () => true });
  await assert.rejects(waitForDevToolsPort('unused', h.options), /Chromium exited/);
  assert.equal(h.reads(), 0);
});
