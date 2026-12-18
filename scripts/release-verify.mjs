// scripts/release-verify.mjs — chan release drift
//
// Doc lai dist/release-manifest.json + zip, tinh lai SHA-256/bytes/fileCount tu
// byte that, chay lai preflight voi so test thuc te va fail neu lech. Chi thanh
// cong khi CA manifest lan zip deu ton tai. Khong tag, khong publish.
//
// Chay: npm run release:verify

import { relative } from "node:path";
import { ROOT, runTestSuite } from "./release.mjs";
import { verifyRelease } from "./release-guard.mjs";

const json = process.argv.includes("--json");

const suite = runTestSuite({ root: ROOT });
if (!suite.ok) {
  console.error(`FAIL  tests  suite is red, cannot verify a release\n${suite.detail}`);
  process.exit(1);
}

const result = verifyRelease({ root: ROOT, testCount: suite.count });
if (!result.ok) {
  if (json) console.log(JSON.stringify({ ok: false, problems: result.problems }, null, 2));
  else {
    console.error(`FAIL  release verify (${result.problems.length} problem(s))`);
    for (const p of result.problems) console.error(`  ${p.code}: ${p.message}`);
  }
  process.exit(1);
}

const { manifest, actual, entries } = result;
if (json) {
  console.log(JSON.stringify({ ok: true, manifest, actual, entries: entries.map((e) => e.name) }, null, 2));
} else {
  console.log(`OK    verified dist/${manifest.zip}`);
  console.log(`      ${entries.length} files, ${actual.bytes} bytes, sha256 ${actual.sha256}`);
  console.log(`      v${manifest.version}, ${manifest.toolCount} tools, ${manifest.testCount} tests, ${manifest.signature.status}`);
  console.log(`      manifest ${relative(ROOT, "dist/release-manifest.json").replaceAll("\\", "/")}`);
}
