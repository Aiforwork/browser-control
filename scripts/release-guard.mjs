// scripts/release-guard.mjs — luat drift cua release
//
// T59. Hai lop:
//   1. validateRelease(model) — thuan tuy, tra ve `{ code, message }[]`.
//      Kiem version (manifest/package/README/changelog), so tool trong README,
//      so test trong changelog, 6 quyen + khong <all_urls>, file ship sach,
//      khong secret, va ranh gioi unsigned (khong tag/publish).
//   2. verifyRelease({ root, outDir }) — khong tin manifest: doc zip, tinh lai
//      SHA-256/bytes, parse central directory + CRC, roi chay lai preflight.
//
// Khong module nao o day tag hay publish; do la viec tay ngoai repo.

import { readFileSync, existsSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";

import {
  MANIFEST_FILE,
  REQUIRED_PERMISSIONS,
  ROOT,
  changelogEntry,
  changelogTestCount,
  changelogVersions,
  loadModel,
  mdSection,
  parseSemver,
  readZip,
  readmeToolClaims,
  readmeVersionClaim,
  sha256,
  zipNameFor,
} from "./release.mjs";

// Ban ship duoc phep chua nhung file nay. Bat cu thu khac (dist, test, secret,
// temp, key) la loi release, khong phai canh bao.
export const FORBIDDEN_PATH = [
  /(^|\/)(dist|node_modules|test|scripts|docs|agents|bench|skills)(\/|$)/,
  /(^|\/)\.(git|github|vscode|idea|opencode)(\/|$)/,
  /(^|\/)\.(DS_Store|gitignore|gitattributes)$/,
  /\.(pem|crx|key|p12|pfx|log|tmp|temp|bak|swp|map|zip|tgz|tar)$/i,
];

// Runtime user guides explicitly included in release.mjs; all other docs remain forbidden.
export const ALLOWED_SHIPPED_DOCS = Object.freeze(["docs/MCP-CONNECT.md", "docs/PERF-TRACE.md", "docs/OBSERVATION.md"]);

/** true = file khong duoc phep nam trong goi ship. */
export function isForbiddenShippedPath(name) {
  if (ALLOWED_SHIPPED_DOCS.includes(name)) return false;
  return FORBIDDEN_PATH.some((re) => re.test(name));
}

const SECRET_RE =
  /(AKIA[0-9A-Z]{16}|-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----|sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,})/;

const ALL_URLS = "<all_urls>";

function toPosix(p) {
  return p.split(sep).join("/");
}

// ---------------------------------------------------------------- validation

/**
 * Tra ve danh sach van de `{ code, message }`. Rong = release hop le.
 * Thuan tuy (khong I/O) de test duoc moi truong hop drift.
 */
export function validateRelease(model) {
  const problems = [];
  const add = (code, message) => problems.push({ code, message });

  // 1. version agreement: manifest.json = package.json = README changelog = intro
  const manifestVersion = model.manifest?.version;
  const pkgVersion = model.pkg?.version;
  if (!parseSemver(manifestVersion)) add("version", `manifest.json version is not semver: ${JSON.stringify(manifestVersion)}`);
  if (!parseSemver(pkgVersion)) add("version", `package.json version is not semver: ${JSON.stringify(pkgVersion)}`);
  if (parseSemver(manifestVersion) && parseSemver(pkgVersion) && manifestVersion !== pkgVersion) {
    add("version", `manifest.json=${manifestVersion} but package.json=${pkgVersion}`);
  }
  const versions = changelogVersions(model.readme);
  if (versions.length === 0) {
    add("version", "README has no '## Changelog' with '### x.y.z' entries");
  } else {
    if (model.manifest && versions[0] !== manifestVersion) {
      add("version", `changelog top version=${versions[0]} but manifest.json=${manifestVersion}`);
    }
    const intro = readmeVersionClaim(model.readme);
    if (intro && intro !== manifestVersion) {
      add("version", `README intro says v${intro} but manifest.json=${manifestVersion}`);
    }
  }

  // 2. README tool count == actual
  const claims = readmeToolClaims(model.readme);
  if (claims.length === 0) add("tool-count", "README has no 'N tool' claim to check");
  const wrong = [...new Set(claims.filter((n) => n !== model.toolCount))];
  if (wrong.length) add("tool-count", `README claims ${wrong.join(", ")} tools; code registers ${model.toolCount}`);
  if (model.duplicateTools > 0) add("tool-count", `${model.duplicateTools} duplicate tool registration(s)`);

  // 3. test count: changelog cua version hien tai khong duoc stale
  if (typeof model.testCount !== "number") {
    add("test-count", "actual test count unknown (pass testCount into the release check)");
  } else if (versions[0]) {
    const entry = changelogEntry(model.readme, versions[0]);
    if (!entry) {
      add("test-count", `changelog has no entry body for ${versions[0]}`);
    } else {
      const claimed = changelogTestCount(entry);
      if (claimed === null) add("test-count", `changelog ${versions[0]} does not state a test count`);
      else if (claimed !== model.testCount) {
        add("test-count", `changelog ${versions[0]} claims ${claimed} tests; suite has ${model.testCount}`);
      }
    }
  }

  // 4. least privilege: dung 6 quyen, khong host_permissions, khong <all_urls>
  const perms = model.manifest?.permissions ?? [];
  const sorted = [...perms].sort();
  const want = [...REQUIRED_PERMISSIONS].sort();
  if (sorted.join(",") !== want.join(",")) {
    add("permissions", `permissions=[${perms.join(", ")}] expected [${REQUIRED_PERMISSIONS.join(", ")}]`);
  }
  if ((model.manifest?.optional_permissions ?? []).length) {
    add("permissions", `optional_permissions not allowed: ${(model.manifest.optional_permissions ?? []).join(", ")}`);
  }
  if ((model.manifest?.host_permissions ?? []).length) {
    add("permissions", `host_permissions not allowed: ${(model.manifest.host_permissions ?? []).join(", ")}`);
  }
  if ((model.manifest?.content_scripts ?? []).length) add("permissions", "content_scripts not allowed");
  if ((model.manifestText ?? "").includes(ALL_URLS)) add("permissions", `manifest.json contains ${ALL_URLS}`);
  // `<all_urls>` chi duoc xuat hien nhu pattern cua chrome.contentSettings
  // (nguoi dung bat auto-download), khong bao gio la quyen/host cua manifest.
  // Vi vay guard chi soi manifest + danh sach quyen, khong cam chuoi trong code.

  // 5. shipped file hygiene: khong dist/temp/secret, khong file bien mat
  for (const name of model.shippedFiles) {
    if (isForbiddenShippedPath(name)) add("shipped-files", `forbidden file in package: ${name}`);
  }
  if (!model.shippedFiles.includes("manifest.json")) add("shipped-files", "manifest.json missing from package");
  for (const [name, src] of Object.entries(model.code)) {
    if (SECRET_RE.test(src)) add("secrets", `possible credential in shipped file ${name}`);
  }
  for (const name of [...model.shippedFiles].filter((f) => /\.(pem|crx|key|p12|pfx)$/i.test(f))) {
    add("signature", `signature material in package: ${name}`);
  }

  // 6. unsigned boundary: docs + README phai noi ro unsigned, khong tag/publish
  const releaseSection = mdSection(model.readme, "Release");
  if (!releaseSection) {
    add("unsigned", "README has no '## Release' section");
  } else {
    if (!/unsigned/i.test(releaseSection)) add("unsigned", "README '## Release' must label the build unsigned");
    if (/signed release|signed build/i.test(releaseSection)) add("unsigned", "README '## Release' claims a signed build");
    if (!/npm run release:verify/.test(releaseSection)) {
      add("unsigned", "README '## Release' must document npm run release:verify");
    }
  }
  if (!model.releasesDoc) {
    add("unsigned", "docs/release/extension-release.md is missing");
  } else {
    if (!/unsigned/i.test(model.releasesDoc)) {
      add("unsigned", "docs/release/extension-release.md must label the build unsigned");
    }
    if (!/release:verify/.test(model.releasesDoc)) {
      add("unsigned", "docs/release/extension-release.md must document npm run release:verify");
    }
  }
  const docText = `${releaseSection}\n${model.releasesDoc}`;
  for (const banned of [/\bgit\s+tag\b/i, /\bnpm\s+publish\b/i, /\bgh\s+release\s+create\b/i]) {
    const m = banned.exec(docText);
    if (m) add("unsigned", `release docs must not publish/tag automatically: "${m[0]}"`);
  }

  return problems;
}

// -------------------------------------------------------------------- verify

const SAME_KEYS = ["version", "zip", "fileCount", "testCount", "toolCount"];

/**
 * Verify doc lai artifact tren dia (khong tin manifest), so tung truong voi
 * byte thuc te + preflight moi. Tra ve van de; rong = release hop le.
 */
export function verifyRelease({ root = ROOT, outDir = join(root, "dist"), testCount } = {}) {
  const problems = [];
  const add = (code, message) => problems.push({ code, message });
  const manifestPath = join(outDir, MANIFEST_FILE);
  if (!existsSync(manifestPath)) {
    add("artifact", `missing ${toPosix(relative(root, manifestPath))} (run: npm run package)`);
    return { ok: false, problems };
  }
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch (e) {
    add("artifact", `cannot parse ${MANIFEST_FILE}: ${e.message}`);
    return { ok: false, problems };
  }
  if (manifest.schemaVersion !== 1) add("manifest", `unsupported schemaVersion ${manifest.schemaVersion}`);
  const expectedZip = zipNameFor(manifest.version);
  if (manifest.zip !== expectedZip) add("manifest", `manifest zip=${manifest.zip} expected ${expectedZip}`);
  const zipPath = join(outDir, manifest.zip ?? expectedZip);
  if (!existsSync(zipPath)) {
    add("artifact", `missing ${toPosix(relative(root, zipPath))} (run: npm run package)`);
    return { ok: false, problems };
  }

  const buf = readFileSync(zipPath);
  const actual = { bytes: buf.length, sha256: sha256(buf) };
  for (const key of ["bytes", "sha256"]) {
    if (manifest[key] !== actual[key]) add("manifest", `manifest ${key}=${manifest[key]} but zip has ${actual[key]}`);
  }

  let entries = [];
  try {
    entries = readZip(buf);
  } catch (e) {
    add("artifact", `zip is not readable: ${e.message}`);
    return { ok: false, problems };
  }
  if (manifest.fileCount !== entries.length) {
    add("manifest", `manifest fileCount=${manifest.fileCount} but zip holds ${entries.length}`);
  }
  if (!entries.some((e) => e.name === "manifest.json")) add("artifact", "zip does not contain manifest.json");
  for (const e of entries) {
    if (isForbiddenShippedPath(e.name)) add("shipped-files", `forbidden file in zip: ${e.name}`);
  }

  const model = loadModel({ root, testCount });
  for (const p of validateRelease(model)) add(p.code, p.message);

  for (const key of SAME_KEYS) {
    const want =
      key === "version"
        ? model.manifest?.version
        : key === "testCount"
          ? model.testCount
          : key === "toolCount"
            ? model.toolCount
            : key === "fileCount"
              ? model.shippedFiles.length
              : zipNameFor(model.manifest?.version);
    if (manifest[key] !== want) {
      add("manifest", `manifest ${key}=${JSON.stringify(manifest[key])} but repo says ${JSON.stringify(want)}`);
    }
  }
  if (entries.length !== model.shippedFiles.length) {
    add("artifact", `zip holds ${entries.length} files, repo ships ${model.shippedFiles.length}`);
  }
  const zipNames = new Set(entries.map((e) => e.name));
  const missing = model.shippedFiles.filter((f) => !zipNames.has(f));
  if (missing.length) add("artifact", `zip is missing: ${missing.join(", ")}`);
  const extra = [...zipNames].filter((f) => !model.shippedFiles.includes(f));
  if (extra.length) add("artifact", `zip has unexpected files: ${extra.join(", ")}`);

  const commit = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8", shell: false });
  if (commit.status !== 0 || manifest.source?.commit !== commit.stdout.trim()) {
    add("source", "manifest source commit does not match this checkout");
  }
  if (typeof manifest.source?.dirty !== "boolean") add("source", "manifest source dirty flag is missing");
  const tree = createHash("sha256");
  for (const entry of [...entries].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
    tree.update(`${entry.name}\0${sha256(entry.data)}\n`);
    if (model.shippedFiles.includes(entry.name) && !entry.data.equals(readFileSync(join(root, entry.name)))) {
      add("source", `zip content differs from source: ${entry.name}`);
    }
  }
  if (manifest.source?.treeSha256 !== tree.digest("hex")) add("source", "manifest shipped-source digest does not match zip");

  const listed = (manifest.permissions ?? []).slice().sort().join(",");
  if (listed !== [...REQUIRED_PERMISSIONS].sort().join(",")) add("permissions", `manifest permissions=[${manifest.permissions}]`);
  if ((manifest.hostPermissions ?? []).length) add("permissions", "manifest hostPermissions must be empty");
  if (manifest.signature?.status !== "unsigned" || manifest.signature?.signed !== false) {
    add("signature", `manifest signature must be unsigned/signed:false, got ${JSON.stringify(manifest.signature)}`);
  }

  return { ok: problems.length === 0, problems, manifest, actual, entries };
}
