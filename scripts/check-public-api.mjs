// Public API snapshot guard.
//
// Usage:
//   node scripts/check-public-api.mjs            # verify docs/public-api.json
//   node scripts/check-public-api.mjs --update   # refresh the snapshot
//
// Every runtime module under lib/ is imported and its named exports are sorted.
// Intentional API changes must update the snapshot in the same PR.

import { readdirSync, statSync, readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const LIB = join(ROOT, "lib");
const SNAPSHOT = join(ROOT, "docs", "public-api.json");
const update = process.argv.includes("--update");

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

async function collect() {
  const modules = {};
  const files = walk(LIB).sort((a, b) => relative(ROOT, a).localeCompare(relative(ROOT, b)));
  for (const file of files) {
    const rel = relative(ROOT, file).replaceAll("\\", "/");
    try {
      const mod = await import(pathToFileURL(file).href);
      modules[rel] = Object.keys(mod).sort();
    } catch (e) {
      throw new Error(`${rel}: ${e?.message || e}`);
    }
  }
  return modules;
}

function diff(oldModules, newModules) {
  const problems = [];
  const oldKeys = Object.keys(oldModules);
  const newKeys = Object.keys(newModules);
  for (const key of oldKeys) {
    if (!newModules[key]) {
      problems.push(`missing module ${key}`);
      continue;
    }
    const removed = oldModules[key].filter((n) => !newModules[key].includes(n));
    const added = newModules[key].filter((n) => !oldModules[key].includes(n));
    if (removed.length) problems.push(`${key}: removed ${removed.join(", ")}`);
    if (added.length) problems.push(`${key}: added ${added.join(", ")}`);
  }
  for (const key of newKeys) if (!oldModules[key]) problems.push(`new module ${key}`);
  return problems;
}

try {
  const modules = await collect();
  const exportCount = Object.values(modules).reduce((n, names) => n + names.length, 0);
  if (update) {
    mkdirSync(dirname(SNAPSHOT), { recursive: true });
    writeFileSync(SNAPSHOT, `${JSON.stringify({ modules }, null, 2)}\n`);
    console.log(`OK    public-api snapshot: ${Object.keys(modules).length} modules, ${exportCount} exports`);
    process.exit(0);
  }
  if (!existsSync(SNAPSHOT)) {
    console.error("FAIL  public-api: docs/public-api.json missing; run with --update");
    process.exit(1);
  }
  const oldModules = JSON.parse(readFileSync(SNAPSHOT, "utf8")).modules ?? {};
  const problems = diff(oldModules, modules);
  if (problems.length) {
    console.error("FAIL  public-api: snapshot drift");
    for (const p of problems) console.error(`      ${p}`);
    console.error("      intentional change? run: node scripts/check-public-api.mjs --update");
    process.exit(1);
  }
  console.log(`OK    public-api: ${Object.keys(modules).length} modules, ${exportCount} exports, no drift`);
} catch (e) {
  console.error(`FAIL  public-api: ${e?.message || e}`);
  process.exit(1);
}
