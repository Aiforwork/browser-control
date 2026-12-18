// Validate the 20-lane subagent manifest.
// Usage: node scripts/check-lanes.mjs

import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(ROOT, "agents", "lanes.json"), "utf8"));
const lanes = manifest.lanes ?? [];
const problems = [];

if (lanes.length !== 20) problems.push(`expected 20 lanes, got ${lanes.length}`);

const ids = new Set();
for (const lane of lanes) {
  if (!lane.id) problems.push("lane missing id");
  else if (ids.has(lane.id)) problems.push(`duplicate lane id: ${lane.id}`);
  else ids.add(lane.id);
  if (![1, 2, 3, 4].includes(lane.batch)) problems.push(`${lane.id}: invalid batch`);
  if (!Array.isArray(lane.allowed) || !lane.allowed.length) problems.push(`${lane.id}: missing allowed`);
  if (!Array.isArray(lane.forbidden)) problems.push(`${lane.id}: missing forbidden`);
  if (!/^node --test /.test(lane.test ?? "")) problems.push(`${lane.id}: invalid test command`);
  if (!Array.isArray(lane.test_files) || !lane.test_files.length) problems.push(`${lane.id}: missing test_files`);
  for (const testFile of lane.test_files ?? []) {
    const target = testFile.includes("*") ? testFile.slice(0, testFile.indexOf("*")) : testFile;
    if (!existsSync(join(ROOT, target))) problems.push(`${lane.id}: test path missing: ${testFile}`);
  }
  if (lane.status === "ready") {
    for (const allowed of lane.allowed ?? []) {
      const target = allowed.endsWith("/**") ? allowed.slice(0, -3) : allowed;
      if (!existsSync(join(ROOT, target))) problems.push(`${lane.id}: allowed path missing: ${allowed}`);
    }
  }
  for (const shared of manifest.shared_integrator_only ?? []) {
    const hit = (lane.allowed ?? []).find((p) => p === shared || shared.startsWith(p.replace(/\*\*$/, "")));
    if (hit) problems.push(`${lane.id}: allowed path overlaps shared file ${shared}`);
  }
}

function isFile(path) {
  return /\.(mjs|js)$/.test(path);
}
function overlaps(a, b) {
  if (isFile(a) || isFile(b)) return a === b;
  const pa = a.replace(/\/\*\*$/, "");
  const pb = b.replace(/\/\*\*$/, "");
  return pa === pb || pa.startsWith(pb + "/") || pb.startsWith(pa + "/");
}
for (let i = 0; i < lanes.length; i++) {
  for (let j = i + 1; j < lanes.length; j++) {
    for (const a of lanes[i].allowed ?? []) {
      for (const b of lanes[j].allowed ?? []) {
        if (overlaps(a, b)) {
          problems.push(`path overlap: ${lanes[i].id}:${a} <-> ${lanes[j].id}:${b}`);
        }
      }
    }
  }
}

const owners = new Map();
for (const lane of lanes) if (lane.test_owner) for (const f of lane.test_files ?? []) owners.set(f, [...(owners.get(f) ?? []), lane.id]);
for (const [file, list] of owners) if (list.length > 1) problems.push(`test file has multiple owners: ${file}: ${list.join(", ")}`);
for (const file of new Set(lanes.flatMap((l) => l.test_files ?? []))) if (!owners.has(file)) problems.push(`test file has no owner: ${file}`);
const counts = [1, 2, 3, 4].map((b) => `${b}:${lanes.filter((l) => l.batch === b).length}`);
if (problems.length) {
  console.error("FAIL  lanes");
  for (const p of problems) console.error(`      ${p}`);
  process.exit(1);
}
console.log(`OK    lanes: ${lanes.length} (${counts.join(", ")}), shared lock ${manifest.shared_integrator_only.length} files`);
