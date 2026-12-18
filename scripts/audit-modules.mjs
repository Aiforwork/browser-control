// Module graph audit: size, fan-in/fan-out, import cycles.
//
// Usage:
//   node scripts/audit-modules.mjs          # human report
//   node scripts/audit-modules.mjs --json   # machine report
//   node scripts/audit-modules.mjs --check  # fail on import cycles
//
// This script is intentionally dependency-free and static: it never imports
// lib modules, so it can run before the app is loadable.

import { readdirSync, statSync, readFileSync } from "node:fs";
import { join, dirname, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const LIB = join(ROOT, "lib");
const args = new Set(process.argv.slice(2));
const json = args.has("--json");
const check = args.has("--check");

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (name === "node_modules" || name.startsWith(".")) continue;
      walk(p, out);
    } else if (name.endsWith(".js") || name.endsWith(".mjs")) {
      out.push(p);
    }
  }
  return out;
}

const files = walk(LIB).sort();
const fileSet = new Set(files);
const graph = new Map();
const size = new Map();

for (const file of files) {
  const rel = relative(ROOT, file).replaceAll("\\", "/");
  const src = readFileSync(file, "utf8");
  size.set(rel, { raw: Buffer.byteLength(src), gzip: gzipSync(Buffer.from(src), { level: 9 }).length });
  const deps = new Set();
  for (const match of src.matchAll(/(?:import|export)\s+(?:[^"'()]*?\s+from\s+)?["']([^"']+)["']/g)) {
    const spec = match[1];
    if (!spec.startsWith(".")) continue;
    const base = resolve(dirname(file), spec);
    const candidates = [base, `${base}.js`, `${base}.mjs`, join(base, "index.js"), join(base, "index.mjs")];
    const hit = candidates.find((candidate) => fileSet.has(candidate));
    if (hit) deps.add(relative(ROOT, hit).replaceAll("\\", "/"));
  }
  graph.set(rel, [...deps].sort());
}

const fanIn = new Map(files.map((f) => [relative(ROOT, f).replaceAll("\\", "/"), 0]));
for (const deps of graph.values()) for (const dep of deps) fanIn.set(dep, (fanIn.get(dep) ?? 0) + 1);

const cycles = [];
const seen = new Set();
const stack = [];
function dfs(node) {
  if (stack.includes(node)) {
    cycles.push([...stack.slice(stack.indexOf(node)), node]);
    return;
  }
  if (seen.has(node)) return;
  seen.add(node);
  stack.push(node);
  for (const dep of graph.get(node) ?? []) dfs(dep);
  stack.pop();
}
for (const node of graph.keys()) dfs(node);

const uniqueCycles = [...new Map(cycles.map((c) => [c.join(" -> "), c])).values()];
const modules = [...graph.entries()].map(([file, deps]) => ({
  file,
  rawKb: Math.round((size.get(file)?.raw ?? 0) / 102.4) / 10,
  gzipKb: Math.round((size.get(file)?.gzip ?? 0) / 102.4) / 10,
  imports: deps.length,
  fanIn: fanIn.get(file) ?? 0,
  deps,
}));
const totalRaw = modules.reduce((n, m) => n + m.rawKb, 0);
const totalGzip = gzipSync(Buffer.concat(files.map((file) => readFileSync(file))), { level: 9 }).length / 1024;
const biggest = [...modules].sort((a, b) => b.rawKb - a.rawKb).slice(0, 15);
const mostImported = [...modules].sort((a, b) => b.fanIn - a.fanIn).slice(0, 10);

const report = {
  ok: uniqueCycles.length === 0,
  modules: modules.length,
  totalRawKb: Math.round(totalRaw * 10) / 10,
  totalGzipKb: Math.round(totalGzip * 10) / 10,
  cycles: uniqueCycles,
  biggest,
  mostImported,
};

if (json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`modules ${report.modules} | raw ${report.totalRawKb}KB | gzip ${report.totalGzipKb}KB | cycles ${uniqueCycles.length}`);
  console.log("largest:");
  for (const m of biggest) console.log(`  ${m.rawKb.toString().padStart(6)}KB  ${m.file}`);
  console.log("most imported:");
  for (const m of mostImported) console.log(`  ${String(m.fanIn).padStart(6)}     ${m.file}`);
  if (uniqueCycles.length) {
    console.log("cycles:");
    for (const cycle of uniqueCycles) console.log(`  ${cycle.join(" -> ")}`);
  }
}

if (check && uniqueCycles.length) process.exit(1);
