// bench/eval-policies.mjs — chay cung 10 scenario voi fast/default/strict
// Khong tu doi default; chi so sanh va de xuat.

import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const policies = ["fast", "default", "strict"];
const results = [];

for (const policy of policies) {
  console.log(`\n=== ${policy} ===`);
  const r = spawnSync(process.execPath, ["bench/agent-eval.mjs"], {
    cwd: process.cwd(),
    env: { ...process.env, EVAL_POLICY: policy },
    encoding: "utf8",
    timeout: 120000,
  });
  process.stdout.write(r.stdout || "");
  if (r.status !== 0) process.stderr.write(r.stderr || "");
  if (!existsSync("bench/last-eval.json")) {
    results.push({ policy, ok: false, error: "missing last-eval.json" });
    continue;
  }
  const doc = JSON.parse(readFileSync("bench/last-eval.json", "utf8"));
  const timeouts = doc.rows.filter((x) => /timeout|E_NOT_INTERACTIVE/i.test(x.error ?? "")).length;
  results.push({
    policy,
    ok: r.status === 0,
    passed: doc.passed,
    scenarios: doc.scenarios,
    passAt1: doc.passAt1,
    calls: doc.calls,
    p50: doc.latency.p50,
    p95: doc.latency.p95,
    timeoutRate: doc.scenarios ? timeouts / doc.scenarios : 0,
  });
}

const ranked = [...results].sort(
  (a, b) => (b.passAt1 ?? -1) - (a.passAt1 ?? -1) || (a.p95 ?? 1e9) - (b.p95 ?? 1e9),
);
const recommendation = ranked[0]?.policy ?? null;
const out = { at: new Date().toISOString(), results, recommendation };
writeFileSync("bench/policy-eval.json", `${JSON.stringify(out, null, 2)}\n`);

console.log("\npolicy  pass@1  p50  p95  timeoutRate  calls");
for (const r of results) {
  console.log(
    `${r.policy.padEnd(7)} ${String(r.passed ?? "?").padStart(2)}/${r.scenarios ?? "?"}  ` +
      `${r.p50 ?? "?"}ms  ${r.p95 ?? "?"}ms  ${((r.timeoutRate ?? 0) * 100).toFixed(1)}%  ${r.calls ?? "?"}`,
  );
}
console.log(`recommendation: ${recommendation} (khong tu doi default)`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
