// test/integration/release-package.test.mjs — T59: build that zip and check it
//
// Build that vao thu muc tam, roi tu tinh lai SHA-256 bang crypto cua Node,
// doc lai central directory + CRC, so tung byte voi source. Them cac case am:
// manifest bi sua, zip bi xoa, zip co file la (key/pem).

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  MANIFEST_FILE,
  ROOT,
  buildRelease,
  changelogEntry,
  changelogVersions,
  readZip,
  sha256,
  zip,
  zipNameFor,
} from "../../scripts/release.mjs";
import { validateRelease, verifyRelease } from "../../scripts/release-guard.mjs";

const readme = readFileSync(join(ROOT, "README.md"), "utf8");
const version = changelogVersions(readme)[0];
const claim = Number(/\*\*(\d+)\s+test/i.exec(changelogEntry(readme, version))?.[1]);

const tmpDirs = [];
function tmpOut() {
  const dir = mkdtempSync(join(tmpdir(), "occ-release-"));
  tmpDirs.push(dir);
  return dir;
}
test.after(() => {
  for (const dir of tmpDirs) rmSync(dir, { recursive: true, force: true });
});

const codes = (problems) => problems.map((p) => p.code);

test("package writes a deterministic zip plus a manifest", () => {
  const outDir = tmpOut();
  const first = buildRelease({ root: ROOT, outDir, testCount: claim, validate: validateRelease });
  assert.equal(first.ok, true, JSON.stringify(first.problems));
  assert.ok(existsSync(first.zipPath));
  assert.ok(existsSync(join(outDir, MANIFEST_FILE)));

  const manifest = JSON.parse(readFileSync(join(outDir, MANIFEST_FILE), "utf8"));
  assert.equal(manifest.version, version);
  assert.equal(manifest.zip, zipNameFor(version));
  assert.equal(manifest.testCount, claim);
  assert.equal(manifest.fileCount, first.entries.length);
  assert.equal(manifest.signature.status, "unsigned");
  assert.equal(manifest.signature.signed, false);
  assert.equal(manifest.hostPermissions.length, 0);

  // Doc lap: hash tu byte tren dia, khong dung manifest.
  const onDisk = readFileSync(join(outDir, manifest.zip));
  const digest = createHash("sha256").update(onDisk).digest("hex");
  assert.equal(manifest.sha256, digest);
  assert.equal(manifest.bytes, onDisk.length);

  // Build lai: cung source -> cung SHA-256 (khong timestamp, sort on dinh).
  const second = buildRelease({ root: ROOT, outDir: tmpOut(), testCount: claim, validate: validateRelease });
  assert.equal(second.ok, true);
  assert.equal(sha256(second.zip), digest, "release zip must be reproducible");
});

test("zip holds exactly the shipped files with intact CRC", () => {
  const outDir = tmpOut();
  const built = buildRelease({ root: ROOT, outDir, testCount: claim, validate: validateRelease });
  assert.equal(built.ok, true);

  const entries = readZip(built.zip);
  assert.equal(entries.length, built.entries.length);
  for (const entry of entries) {
    const source = readFileSync(join(ROOT, entry.name));
    assert.deepEqual(entry.data, source, `content mismatch for ${entry.name}`);
  }
  const names = entries.map((e) => e.name);
  assert.deepEqual(names, [...names].sort(), "entries are sorted");
  for (const required of ["manifest.json", "background.js", "popup.html", "README.md"]) {
    assert.ok(names.includes(required), `${required} must ship`);
  }
  assert.equal(names.some((n) => n.startsWith("dist/") || n.startsWith("test/") || n.startsWith("scripts/")), false);
});

test("readZip rejects a corrupted byte (CRC guard)", () => {
  const built = buildRelease({ root: ROOT, outDir: tmpOut(), testCount: claim, validate: validateRelease });
  assert.equal(built.ok, true);
  const broken = Buffer.from(built.zip);
  // Byte dau tien cua phan compressed data cua entry dau tien nam sau local
  // header + ten + extra; dao mot byte bat ky trong vung data se lam CRC lech.
  const localStart = 0;
  const nameLen = broken.readUInt16LE(localStart + 26);
  const extraLen = broken.readUInt16LE(localStart + 28);
  const dataStart = localStart + 30 + nameLen + extraLen;
  broken[dataStart + 8] ^= 0xff;
  assert.throws(() => readZip(broken), /CRC mismatch|size mismatch|invalid|inflate/i);
});

test("verify passes on a fresh artifact", () => {
  const outDir = tmpOut();
  const built = buildRelease({ root: ROOT, outDir, testCount: claim, validate: validateRelease });
  assert.equal(built.ok, true);
  const verified = verifyRelease({ root: ROOT, outDir, testCount: claim, validate: validateRelease });
  assert.deepEqual(verified.problems, []);
  assert.equal(verified.ok, true);
  assert.equal(verified.actual.sha256, built.manifest.sha256);
  assert.equal(verified.entries.length, built.manifest.fileCount);
});

test("verify fails when the manifest is tampered with", () => {
  const outDir = tmpOut();
  const built = buildRelease({ root: ROOT, outDir, testCount: claim, validate: validateRelease });
  assert.equal(built.ok, true);
  const path = join(outDir, MANIFEST_FILE);
  const manifest = JSON.parse(readFileSync(path, "utf8"));
  manifest.sha256 = "0".repeat(64);
  writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);

  const result = verifyRelease({ root: ROOT, outDir, testCount: claim, validate: validateRelease });
  assert.equal(result.ok, false);
  assert.ok(codes(result.problems).includes("manifest"));
  assert.match(result.problems.find((p) => p.code === "manifest").message, /sha256/);
});

test("verify fails when the zip is missing", () => {
  const outDir = tmpOut();
  const built = buildRelease({ root: ROOT, outDir, testCount: claim, validate: validateRelease });
  assert.equal(built.ok, true);
  rmSync(built.zipPath);

  const result = verifyRelease({ root: ROOT, outDir, testCount: claim, validate: validateRelease });
  assert.equal(result.ok, false);
  assert.ok(codes(result.problems).includes("artifact"));
});

test("verify fails when the manifest is missing", () => {
  const outDir = tmpOut();
  const built = buildRelease({ root: ROOT, outDir, testCount: claim, validate: validateRelease });
  assert.equal(built.ok, true);
  rmSync(join(outDir, MANIFEST_FILE));

  const result = verifyRelease({ root: ROOT, outDir, testCount: claim, validate: validateRelease });
  assert.equal(result.ok, false);
  assert.ok(codes(result.problems).includes("artifact"));
  assert.match(result.problems[0].message, /run: npm run package/);
});

test("verify fails when the zip smuggles a key file", () => {
  const outDir = tmpOut();
  const built = buildRelease({ root: ROOT, outDir, testCount: claim, validate: validateRelease });
  assert.equal(built.ok, true);

  const polluted = zip([
    ...built.entries,
    { name: "release.pem", data: Buffer.from(`-----BEGIN ${"PRIVATE KEY"}-----\nnot-a-real-key\n`) },
  ]);
  writeFileSync(built.zipPath, polluted);
  const manifest = JSON.parse(readFileSync(join(outDir, MANIFEST_FILE), "utf8"));
  manifest.bytes = polluted.length;
  manifest.sha256 = sha256(polluted);
  manifest.fileCount = built.entries.length + 1;
  writeFileSync(join(outDir, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`);

  const result = verifyRelease({ root: ROOT, outDir, testCount: claim, validate: validateRelease });
  assert.equal(result.ok, false);
  const found = codes(result.problems);
  assert.ok(found.includes("shipped-files") || found.includes("signature"), `got ${found.join(", ")}`);
});

test("verify fails on test-count drift between manifest and suite", () => {
  const outDir = tmpOut();
  const built = buildRelease({ root: ROOT, outDir, testCount: claim, validate: validateRelease });
  assert.equal(built.ok, true);
  const result = verifyRelease({ root: ROOT, outDir, testCount: claim + 1 });
  assert.equal(result.ok, false);
  assert.ok(codes(result.problems).includes("test-count"));
});

test("release ships the observation runtime and binds the actual source bytes", () => {
  const built = buildRelease({ root: ROOT, outDir: tmpOut(), testCount: claim, validate: validateRelease });
  assert.equal(built.ok, true);
  const names = new Set(built.entries.map(e => e.name));
  for (const name of ["obs-contract", "obs-owner", "obs-primitives", "observation-cursor", "observation-store", "observation-view", "citation", "extraction-cache"]) {
    assert.ok(names.has(`mcp/src/${name}.mjs`), `${name} runtime must ship`);
  }
  assert.match(built.manifest.source.commit, /^[a-f0-9]{40}$/);
  assert.equal(typeof built.manifest.source.dirty, "boolean");
  const expected = createHash("sha256");
  for (const entry of built.entries) expected.update(`${entry.name}\0${sha256(entry.data)}\n`);
  assert.equal(built.manifest.source.treeSha256, expected.digest("hex"));
});

test("verify rejects forged provenance and a self-consistent zip with altered runtime", () => {
  const outDir = tmpOut();
  const built = buildRelease({ root: ROOT, outDir, testCount: claim, validate: validateRelease });
  assert.equal(built.ok, true);
  const path = join(outDir, MANIFEST_FILE);
  const forged = { ...built.manifest, source: { ...built.manifest.source, commit: "0".repeat(40) } };
  writeFileSync(path, JSON.stringify(forged));
  assert.ok(codes(verifyRelease({ root: ROOT, outDir, testCount: claim }).problems).includes("source"));
  const changed = built.entries.map(e => e.name === "background.js" ? { ...e, data: Buffer.from("// replaced runtime\n") } : e);
  const changedZip = zip(changed);
  writeFileSync(built.zipPath, changedZip);
  writeFileSync(path, JSON.stringify({ ...built.manifest, bytes: changedZip.length, sha256: sha256(changedZip) }));
  const result = verifyRelease({ root: ROOT, outDir, testCount: claim });
  assert.equal(result.ok, false);
  assert.ok(result.problems.some(p => p.code === "source" && /background\.js/.test(p.message)));
});
