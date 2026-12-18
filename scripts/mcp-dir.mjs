// scripts/mcp-dir.mjs — tim MCP source/runtime trong monorepo hoac may local
//
// Repo co mcp/ de clone/worktree la du. May dev co the chua npm ci trong mcp/,
// nen runtime (ws) co the fallback ve mot checkout MCP rieng. Duong dan do
// KHONG duoc hardcode: dat OPENCODE_CHROME_MCP_DIR, hoac de null.
//
// Khong co fallback "doan" nao khac: gate chay tren may khac phai tha duoc.

import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

function envDir(cwd) {
  const env = process.env.OPENCODE_CHROME_MCP_DIR;
  return env ? resolve(cwd, env) : null;
}

/** Source de doc contract/index.js (khong can node_modules). */
export function resolveMcpSource(cwd = process.cwd()) {
  const env = envDir(cwd);
  if (env) return env;
  return join(cwd, "mcp");
}

/** Runtime de import ws; uu tien mcp/ da npm ci, roi checkout do nguoi dung chi dinh. */
export function resolveMcpRuntime(cwd = process.cwd()) {
  const env = envDir(cwd);
  if (env) return env;
  const local = join(cwd, "mcp");
  if (existsSync(join(local, "node_modules", "ws", "index.js"))) return local;
  const external = process.env.OPENCODE_CHROME_MCP_RUNTIME;
  if (external && existsSync(join(external, "node_modules", "ws", "index.js"))) return resolve(cwd, external);
  return local;
}
