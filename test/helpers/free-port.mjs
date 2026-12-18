import { createServer } from "node:net";
import { once } from "node:events";
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function lockPathFor(port) {
  return join(tmpdir(), `opencode-chrome-bridge-${port}.lock`);
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e?.code === "EPERM";
  }
}

export function lockHeldByLiveProcess(port) {
  const file = lockPathFor(port);
  if (!existsSync(file)) return false;
  let owner = 0;
  try {
    owner = Number(readFileSync(file, "utf8").trim());
  } catch {
    return true;
  }
  if (pidAlive(owner)) return true;
  try {
    unlinkSync(file);
  } catch {
    return true;
  }
  return false;
}

export async function freePort({ attempts = 200, deadlineMs = 10000 } = {}) {
  const startedAt = Date.now();
  let lastReason = "no attempt was made";

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (Date.now() - startedAt > deadlineMs) {
      lastReason = `deadline of ${deadlineMs}ms passed after ${attempt} attempts`;
      break;
    }

    const srv = createServer();
    srv.listen(0, "127.0.0.1");
    await once(srv, "listening");
    const { port } = srv.address();
    const held = lockHeldByLiveProcess(port);
    await new Promise((resolve) => srv.close(resolve));
    if (held) {
      lastReason = `port ${port} is held by a live bridge`;
      continue;
    }
    return port;
  }

  throw new Error(`freePort: gave up; last refusal: ${lastReason}`);
}
