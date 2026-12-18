import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

// Chrome may create the file before its writer releases the Windows handle.
// Retry reads only; never relaunch a browser or accept a partial/invalid port.
export async function waitForDevToolsPort(path, {
  read = () => readFile(path, 'utf8'), now = () => Date.now(), wait = delay,
  timeoutMs = 15000, isExited = () => false,
} = {}) {
  const deadline = now() + timeoutMs;
  while (now() < deadline) {
    if (isExited()) throw new Error('Chromium exited before DevTools became ready');
    try {
      const text = await read();
      const [line, endpoint] = String(text).trim().split(/\r?\n/);
      const port = /^\d+$/.test(line) ? Number(line) : 0;
      if (port >= 1 && port <= 65535 && /^\/devtools\/browser\/[A-Za-z0-9-]+$/.test(endpoint ?? '')) return port;
    } catch (error) {
      if (!['ENOENT', 'EBUSY', 'EACCES', 'EPERM'].includes(error?.code)) throw error;
    }
    await wait(Math.min(30, Math.max(0, deadline - now())));
  }
  throw new Error('Timed out waiting for a readable, complete DevToolsActivePort');
}
