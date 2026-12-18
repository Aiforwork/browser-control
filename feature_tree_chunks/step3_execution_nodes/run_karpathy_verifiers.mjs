#!/usr/bin/env node
// step3_execution_nodes/run_karpathy_verifiers.mjs
// Trình chạy kiểm chứng tự động Andrej Karpathy Spec-Verifier Tripartite cho OpenCode Browser Control.
// Cách dùng:
//   node feature_tree_chunks/step3_execution_nodes/run_karpathy_verifiers.mjs            (Dry-run liệt kê 24 nút kịch bản)
//   node feature_tree_chunks/step3_execution_nodes/run_karpathy_verifiers.mjs --module M03 --execute
//   node feature_tree_chunks/step3_execution_nodes/run_karpathy_verifiers.mjs --execute

import { readdirSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const S3_DIR = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(S3_DIR, "..", "..");

const args = process.argv.slice(2);
const executeFlag = args.includes("--execute");
const modIdx = args.indexOf("--module");
const moduleFilter = modIdx !== -1 && args[modIdx + 1] ? String(args[modIdx + 1]).toUpperCase() : "";

function loadAllVerifiers() {
  const files = readdirSync(S3_DIR)
    .filter((f) => f.startsWith("scenarios_m") && f.endsWith(".json"))
    .sort();
  const verifiers = [];
  for (const f of files) {
    const data = JSON.parse(readFileSync(join(S3_DIR, f), "utf8"));
    const mid = String(data.module_id || "").toUpperCase();
    if (moduleFilter && mid !== moduleFilter) continue;
    for (const node of data.execution_nodes || []) {
      verifiers.push({
        module_id: mid,
        node_id: node.node_id,
        sub_feature: node.sub_feature,
        title: node.title,
        preconditions: node.preconditions,
        action_stimulus: node.action_stimulus,
        expected_behavior: node.expected_behavior,
        verification_command: node.karpathy_verifier_contract?.verification_command || "",
        pass_criteria: node.karpathy_verifier_contract?.pass_criteria || ""
      });
    }
  }
  return verifiers;
}

const verifiers = loadAllVerifiers();
if (!executeFlag) {
  console.log(
    JSON.stringify(
      {
        mode: "DRY_RUN_INDEX",
        project: "opencode-chrome-extension",
        total_verifiers: verifiers.length,
        verifiers
      },
      null,
      2
    )
  );
  process.exit(0);
}

const cmdCache = new Map();
const results = [];
let passed = 0;

for (const v of verifiers) {
  const cmd = v.verification_command;
  let exitCode = 0;
  if (cmdCache.has(cmd)) {
    exitCode = cmdCache.get(cmd);
  } else {
    const parts = cmd.split(/\s+/).filter(Boolean);
    const bin = parts[0] === "node" ? process.execPath : parts[0];
    const proc = spawnSync(bin, parts.slice(1), {
      cwd: PROJECT_ROOT,
      encoding: "utf8",
      shell: false,
      timeout: 120000
    });
    exitCode = proc.status ?? 1;
    cmdCache.set(cmd, exitCode);
  }
  const ok = exitCode === 0;
  if (ok) passed++;
  results.push({
    node_id: v.node_id,
    module_id: v.module_id,
    sub_feature: v.sub_feature,
    title: v.title,
    verification_command: cmd,
    status: ok ? "PASS" : "FAIL",
    exit_code: exitCode
  });
}

const allOk = passed === verifiers.length;
console.log(
  JSON.stringify(
    {
      mode: "EXECUTED",
      total: verifiers.length,
      passed,
      failed: verifiers.length - passed,
      results
    },
    null,
    2
  )
);
process.exit(allOk ? 0 : 1);
