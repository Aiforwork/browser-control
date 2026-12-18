// scripts/setup-git-hooks.mjs — bat toan bo hook guard cho repo + moi worktree
//
// Cai 2 lop enforce:
//   .githooks/pre-commit — lane policy tren file staged (agents/captcha/lanes.json)
//   .githooks/pre-push   — chan push truc tiep len main
//
// Chay lai sau khi clone hoac tao worktree moi.
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const HOOKS = ["pre-commit", "pre-push"];

try {
  execFileSync("git", ["config", "core.hooksPath", ".githooks"], { stdio: "inherit", cwd: ROOT });
  for (const name of HOOKS) {
    const file = join(ROOT, ".githooks", name);
    if (!existsSync(file)) throw new Error(`missing hook: .githooks/${name}`);
    try {
      chmodSync(file, 0o755);
    } catch {
      // Windows: git for windows ignores the bit; do not fail the setup.
    }
    console.log(`Da bat .githooks/${name}`);
  }
  console.log("");
  console.log("pre-commit: chan commit sai lane (agents/captcha/lanes.json, scripts/agent-policy.mjs).");
  console.log("            Bypass hop le duy nhat: AGENT_LANE=integrator git commit ...");
  console.log("pre-push:   chan push truc tiep len main.");
  console.log("            Bypass khi release: ALLOW_MAIN_PUSH=1 git push origin main");
} catch (e) {
  console.error("Khong bat duoc hook:", e?.message ?? e);
  process.exit(1);
}
