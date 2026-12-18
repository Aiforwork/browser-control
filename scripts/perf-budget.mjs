// Perf budget report: raw, gzip, per-file gzip, package size, largest files.
// Usage: node scripts/perf-budget.mjs [--json]

import { readdirSync, statSync, readFileSync, existsSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = new Set(process.argv.slice(2));

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (name === "node_modules" || name.startsWith(".")) continue;
      walk(p, out);
    } else if (name.endsWith(".js") || name.endsWith(".mjs")) out.push(p);
  }
  return out;
}

const files = walk(join(ROOT, "lib")).sort();
const rows = files.map((f) => {
  const buf = readFileSync(f);
  return {
    file: relative(ROOT, f).replaceAll("\\", "/"),
    raw: buf.length,
    gzip: gzipSync(buf, { level: 9 }).length,
  };
});
const raw = rows.reduce((n, r) => n + r.raw, 0);
const gzip = gzipSync(Buffer.concat(files.map((f) => readFileSync(f))), { level: 9 }).length;
const perFileGzip = rows.reduce((n, r) => n + r.gzip, 0);
const dist = join(ROOT, "dist");
const versionOf = (name) => {
  const m = name.match(/v(\d+)\.(\d+)\.(\d+)/i);
  return m ? m.slice(1).map(Number) : [0, 0, 0];
};
const release = existsSync(dist)
  ? readdirSync(dist)
      .filter((f) => f.endsWith(".zip"))
      .sort((a, b) => {
        const A = versionOf(a), B = versionOf(b);
        for (let i = 0; i < 3; i++) if (A[i] !== B[i]) return A[i] - B[i];
        return 0;
      })
      .at(-1)
  : null;
const packageBytes = release ? statSync(join(ROOT, "dist", release)).size : 0;
const report = {
  modules: rows.length,
  rawBytes: raw,
  rawKb: Math.round((raw / 1024) * 10) / 10,
  gzipBytes: gzip,
  gzipKb: Math.round((gzip / 1024) * 10) / 10,
  perFileGzipKb: Math.round((perFileGzip / 1024) * 10) / 10,
  package: release ? { file: release, bytes: packageBytes, kb: Math.round((packageBytes / 1024) * 10) / 10 } : null,
  largest: rows.sort((a, b) => b.raw - a.raw).slice(0, 10).map((r) => ({
    file: r.file,
    rawKb: Math.round((r.raw / 1024) * 10) / 10,
    gzipKb: Math.round((r.gzip / 1024) * 10) / 10,
  })),
};

if (args.has("--json")) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`modules ${report.modules}`);
  console.log(`raw ${report.rawKb}KB | gzip ${report.gzipKb}KB | per-file gzip ${report.perFileGzipKb}KB`);
  console.log(`package ${report.package ? `${report.package.kb}KB (${report.package.file})` : "not built"}`);
  console.log("largest:");
  for (const r of report.largest) console.log(`  ${String(r.rawKb).padStart(6)}KB raw ${String(r.gzipKb).padStart(5)}KB gzip  ${r.file}`);
}
