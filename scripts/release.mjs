// scripts/release.mjs — lop artifact: dong goi zip tai lap duoc + manifest
//
// T59. Module nay chi lo byte: danh sach file ship, zip deterministic, doc lai
// zip de kiem CRC, manifest (version, bytes, SHA-256, fileCount, testCount,
// toolCount, permissions, unsigned). Cac luat drift (version/count/quyen/
// secret) nam o scripts/release-guard.mjs; CLI truyen guard vao buildRelease
// nen khong the ghi artifact khi chua validate.
//
// Zip phai deterministic: entry sort theo ten, DOS date co dinh 1980-01-01,
// deflate level 9. Build hai lan phai ra cung SHA-256.

import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { spawnSync } from "node:child_process";
import { join, dirname, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Quyen duy nhat duoc phep trong manifest MV3 (AGENTS.md muc 1). */
export const REQUIRED_PERMISSIONS = Object.freeze([
  "alarms",
  "contentSettings",
  "debugger",
  "downloads",
  "storage",
  "tabs",
]);

export const SIGNATURE = Object.freeze({
  status: "unsigned",
  signed: false,
  detail:
    "Unsigned build: no Chrome Web Store / .crx signature, no key in the zip. " +
    "Load the unpacked extension or distribute this zip as-is and say 'unsigned'.",
});

export const MANIFEST_FILE = "release-manifest.json";
export const ZIP_PREFIX = "opencode-browser-control-v";

const FIXED_FILES = ["CHANGELOG.md", "docs/MCP-CONNECT.md", "docs/PERF-TRACE.md", "docs/OBSERVATION.md", "README.md", "background.js", "manifest.json", "popup.css", "popup.html", "popup.js"];

// The MCP bridge ships with the extension so a zip recipient can connect an
// IDE without cloning the repo. `mcp/node_modules` is deliberately excluded:
// it is platform-specific and must be installed with `npm --prefix mcp install`.
const MCP_FILES = [
  "mcp/package.json",
  "mcp/package-lock.json",
  "mcp/README.md",
  "mcp/doctor.mjs",
  "mcp/launcher.mjs",
  "mcp/perf-insights.mjs",
  "mcp/src/perf-insights-controller.js",
  "mcp/src/bridge.js",
  "mcp/src/index.js",
  "mcp/src/obs-contract.mjs",
  "mcp/src/obs-owner.mjs",
  "mcp/src/obs-primitives.mjs",
  "mcp/src/observation-cursor.mjs",
  "mcp/src/observation-store.mjs",
  "mcp/src/observation-view.mjs",
  "mcp/src/citation.mjs",
  "mcp/src/extraction-cache.mjs",
  "mcp/src/observation-controller.mjs",
  "mcp/src/crawl-controller.mjs",
  "mcp/src/draw/image-decode.mjs",
  "mcp/src/draw/image-to-plan.mjs",
  "mcp/src/draw/scene-compiler.mjs",
  "mcp/src/draw/plan-store.mjs",
  "mcp/src/draw/visual-diff.mjs",
  "mcp/src/draw/ui-adapters.mjs",
  "mcp/src/draw/vector-fit.mjs",
  "mcp/src/draw/fast-canvas-bridge.mjs",
  "mcp/src/draw/draw-controller.mjs",
];

// ------------------------------------------------------------------ helpers

function toPosix(p) {
  return p.split(sep).join("/");
}

function walkRel(root, dir) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) out.push(...walkRel(root, p));
    else out.push(toPosix(relative(root, p)));
  }
  return out;
}

export function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

export function parseSemver(value) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(value ?? "").trim());
  if (!m) return null;
  return { raw: m[0], major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) };
}

/** -1 | 0 | 1, hoac null khi mot ben khong phai semver. */
export function compareVersions(a, b) {
  const x = parseSemver(a);
  const y = parseSemver(b);
  if (!x || !y) return null;
  for (const key of ["major", "minor", "patch"]) {
    if (x[key] !== y[key]) return x[key] < y[key] ? -1 : 1;
  }
  return 0;
}

export function zipNameFor(version) {
  return `${ZIP_PREFIX}${version}.zip`;
}

/** Danh sach file ship, sort co dinh. */
export function shippedFiles(root = ROOT) {
  const files = [...FIXED_FILES, ...walkRel(root, join(root, "lib")), ...walkRel(root, join(root, "icons"))];
  for (const name of MCP_FILES) if (existsSync(join(root, name))) files.push(name);
  if (files.includes("mcp/src/index.js")) {
    for (const name of ["mcp/package.json", "mcp/package-lock.json"]) {
      if (!files.includes(name)) throw new Error("MCP dependency metadata is missing from release: " + name);
    }
  }
  for (const name of files.filter(file => /^mcp\/.+\.(?:js|mjs)$/.test(file))) {
    const source = readFileSync(join(root, name), "utf8");
    const relativeImports = /\b(?:from|import\s*\(?|new\s+URL\s*\()\s*["'](\.[^"']+\.(?:js|mjs))["']/g;
    for (const match of source.matchAll(relativeImports)) {
      const dependency = toPosix(join(dirname(name), match[1]));
      if (!existsSync(join(root, dependency)) || !files.includes(dependency)) {
        throw new Error(`MCP runtime dependency is missing from release: ${dependency}`);
      }
    }
  }
  return [...new Set(files)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

// ------------------------------------------------------------------- zip io

function crc32(buf) {
  let crc = -1;
  for (let i = 0; i < buf.length; i++) {
    let c = (crc ^ buf[i]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ -1) >>> 0;
}

/** Zip toi gian, deterministic. `entries` duoc sort theo ten. */
export function zip(entries) {
  const sorted = [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const e of sorted) {
    const name = Buffer.from(e.name, "utf8");
    const data = e.data;
    const crc = crc32(data);
    const comp = deflateRawSync(data, { level: 9 });
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10); // time = 00:00
    local.writeUInt16LE(0x21, 12); // date 1980-01-01
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, comp);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(comp.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += local.length + name.length + comp.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(sorted.length, 8);
  eocd.writeUInt16LE(sorted.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, centralBuf, eocd]);
}

/**
 * Doc lai zip va kiem tra CRC tung entry. Dung cho release:verify va test:
 * khong tin manifest, phai doc lai byte thuc te.
 */
export function readZip(buf, { verifyCrc = true } = {}) {
  let eocd = -1;
  const min = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("not a zip: end-of-central-directory not found");
  const count = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const entries = [];
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error(`bad central header at ${p}`);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const compSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOff = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    if (buf.readUInt32LE(localOff) !== 0x04034b50) throw new Error(`bad local header for ${name}`);
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const start = localOff + 30 + lNameLen + lExtraLen;
    const comp = buf.subarray(start, start + compSize);
    const data = method === 8 ? inflateRawSync(comp) : Buffer.from(comp);
    if (data.length !== size) throw new Error(`size mismatch for ${name}`);
    if (verifyCrc && crc32(data) !== crc) throw new Error(`CRC mismatch for ${name}`);
    entries.push({ name, size, crc, method, data });
    p += 46 + nameLen + extraLen + commentLen;
  }
  if (p !== cdOffset + cdSize) throw new Error("central directory size mismatch");
  return entries;
}

// ------------------------------------------------------------ README parsing

/** Noi dung section `## <heading>` (khong gom heading ke tiep). */
export function mdSection(text, heading) {
  const re = new RegExp(`^##\\s+${heading}\\s*$`, "im");
  const m = re.exec(text);
  if (!m) return "";
  const start = m.index + m[0].length;
  const rest = text.slice(start);
  const next = /^##\s+/m.exec(rest);
  return next ? rest.slice(0, next.index) : rest;
}

/** Danh sach version trong changelog, moi nhat truoc. */
export function changelogVersions(readme) {
  const block = mdSection(readme, "Changelog");
  return [...block.matchAll(/^###\s+v?(\d+\.\d+\.\d+)\s*$/gm)].map((m) => m[1]);
}

/** Entry changelog cua mot version (tu `### x.y.z` den `###` ke tiep). */
export function changelogEntry(readme, version) {
  const block = mdSection(readme, "Changelog");
  const re = new RegExp(`^###\\s+v?${version.replace(/\./g, "\\.")}\\s*$`, "m");
  const m = re.exec(block);
  if (!m) return "";
  const rest = block.slice(m.index + m[0].length);
  const next = /^###\s+/m.exec(rest);
  return next ? rest.slice(0, next.index) : rest;
}

/** Text that represents the CURRENT release: the first version blurb at the
 * top plus the newest changelog entry. Historical entries are history. */
export function readmeCurrentText(readme) {
  const text = String(readme ?? "");
  const out = [];
  let inBlurb = false;
  for (const line of text.split(/\r?\n/)) {
    const isVersion = /^\*\*v?\d+\.\d+\.\d+\*\*/.test(line);
    if (isVersion) {
      if (inBlurb) break;
      inBlurb = true;
      out.push(line);
      continue;
    }
    if (inBlurb) {
      if (!line.trim()) break;
      out.push(line);
    }
  }
  const at = text.search(/^##\s+Changelog\s*$/m);
  if (at >= 0) {
    let count = 0;
    const entry = [];
    for (const line of text.slice(at).split(/\r?\n/)) {
      if (/^###\s+\d+\.\d+\.\d+/.test(line)) {
        count += 1;
        if (count > 1) break;
      }
      if (count === 1) entry.push(line);
    }
    out.push(entry.join("\n"));
  }
  return out.join("\n");
}

/** Moi claim "N tool(s)" trong phan current cua README. */
export function readmeToolClaims(readme) {
  return [...readmeCurrentText(readme).matchAll(/(\d+)\s+tool/gi)].map((m) => Number(m[1]));
}

/** Claim "**N test**" trong mot entry changelog. */
export function changelogTestCount(entry) {
  const m = /\*\*(\d+)\s+test/i.exec(entry) ?? /(\d+)\s+test/i.exec(entry);
  return m ? Number(m[1]) : null;
}

/** Version duoc README gioi thieu (vi du "**v2.15.0** adds ..."). */
export function readmeVersionClaim(readme) {
  const head = readme.slice(0, 4000);
  const version = /v(\d+\.\d+\.\d+)/.exec(head)?.[1];
  return version ?? null;
}

/** Dem tool that tu source lib/*.js (giong gate contract/docs). */
export function countTools(sourceByFile) {
  const names = [];
  for (const src of Object.values(sourceByFile)) {
    for (const m of src.matchAll(/(?:TOOLS|registry)\.set\(\s*["']([A-Za-z0-9_]+)["']/g)) names.push(m[1]);
  }
  return { count: names.length, names, duplicates: names.length - new Set(names).size };
}

// --------------------------------------------------------------------- model

/**
 * Doc moi thu release guard can, khong chay test. `testCount` phai duoc truyen
 * vao (tu runTestSuite hoac tu claim khi test fixture).
 */
export function loadModel({ root = ROOT, testCount } = {}) {
  const read = (rel) => readFileSync(join(root, rel), "utf8");
  const manifestText = read("manifest.json");
  const pkgText = read("package.json");
  const readme = read("README.md");
  const files = shippedFiles(root);
  const code = {};
  for (const name of files) {
    if (/\.(js|mjs|css|html|json)$/i.test(name) && name !== "manifest.json") code[name] = read(name);
  }
  const libSources = {};
  for (const name of files) {
    if (/^lib\/.*\.js$/.test(name)) libSources[name] = code[name];
  }
  const tools = countTools(libSources);
  let manifest = null;
  let pkg = null;
  try {
    manifest = JSON.parse(manifestText);
  } catch {
    manifest = null;
  }
  try {
    pkg = JSON.parse(pkgText);
  } catch {
    pkg = null;
  }
  return {
    root,
    manifest,
    manifestText,
    pkg,
    pkgText,
    readme,
    shippedFiles: files,
    code,
    toolCount: tools.count,
    duplicateTools: tools.duplicates,
    testCount: typeof testCount === "number" ? testCount : null,
    releasesDoc: existsSync(join(root, "docs/release/extension-release.md"))
      ? read("docs/release/extension-release.md")
      : "",
  };
}

// ------------------------------------------------------------------ test run

/**
 * Chay suite va tra ve so test pass that. `--test` cua Node tu glob
 * `test/**\/*.test.mjs`, cung lenh voi gate va CI.
 */
export function runTestSuite({ root = ROOT, timeout = 300000 } = {}) {
  const r = spawnSync(process.execPath, ["--test", "test/**/*.test.mjs"], {
    cwd: root,
    encoding: "utf8",
    shell: false,
    timeout,
  });
  const out = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
  const pass = /^(?:#|\u2139)\s*pass (\d+)$/m.exec(out)?.[1];
  const fail = /^(?:#|\u2139)\s*fail (\d+)$/m.exec(out)?.[1];
  if (r.status !== 0) {
    const tail = out.trim().split("\n").slice(-25).join("\n");
    return { ok: false, count: Number(pass ?? 0), failed: Number(fail ?? 0), detail: tail };
  }
  return { ok: true, count: Number(pass ?? 0), failed: Number(fail ?? 0), detail: `${pass ?? "?"} passed` };
}

// --------------------------------------------------------------------- build

/**
 * Tao zip + manifest. `validate` (scripts/release-guard.mjs) duoc goi TRUOC khi
 * ghi bat cu thu gi; CLI luon truyen vao. `write:false` de test khong cham dia.
 */
export function buildRelease({ root = ROOT, outDir = join(root, "dist"), testCount, write = true, validate = null } = {}) {
  const model = loadModel({ root, testCount });
  const problems = validate ? validate(model) : [];
  if (problems.length) return { ok: false, problems, model };

  const entries = model.shippedFiles.map((name) => ({ name, data: readFileSync(join(root, name)) }));
  const zipBuf = zip(entries);
  const commit = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8", shell: false });
  const status = spawnSync("git", ["status", "--porcelain", "--untracked-files=no"], { cwd: root, encoding: "utf8", shell: false });
  // HEAD identifies the base; the content digest identifies the actual shipped
  // bytes, including edits in a dirty checkout. Do not label those bytes HEAD.
  const tree = createHash("sha256");
  for (const entry of entries) tree.update(`${entry.name}\0${sha256(entry.data)}\n`);
  const source = {
    commit: commit.status === 0 ? commit.stdout.trim() : null,
    dirty: status.status === 0 ? Boolean(status.stdout.trim()) : null,
    treeSha256: tree.digest("hex"),
  };
  if (!/^[a-f0-9]{40}$/.test(source.commit ?? "") || source.dirty === null) {
    return { ok: false, problems: [{ code: "source", message: "Git source provenance unavailable; build from a Git checkout." }], model };
  }
  const manifest = {
    schemaVersion: 1,
    name: model.pkg.name,
    version: model.manifest.version,
    zip: zipNameFor(model.manifest.version),
    bytes: zipBuf.length,
    sha256: sha256(zipBuf),
    fileCount: entries.length,
    testCount: model.testCount,
    toolCount: model.toolCount,
    source,
    permissions: [...REQUIRED_PERMISSIONS],
    hostPermissions: [],
    signature: { ...SIGNATURE },
  };
  const zipPath = join(outDir, manifest.zip);
  const manifestPath = join(outDir, MANIFEST_FILE);
  if (write) {
    mkdirSync(outDir, { recursive: true });
    writeFileSync(zipPath, zipBuf);
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  }
  return { ok: true, problems: [], manifest, zip: zipBuf, zipPath, manifestPath, entries };
}
