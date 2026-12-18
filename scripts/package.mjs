// scripts/package.mjs — dong goi extension thanh .zip + manifest release
//
// T59: validate truoc khi ghi (version/count/permission drift), sau do moi tao
// zip deterministic va dist/release-manifest.json (version, bytes, SHA-256,
// fileCount, testCount, toolCount, unsigned). Khong tag, khong publish.
//
// Chay: npm run package  (= npm run release:check)

import { relative } from "node:path";
import { ROOT, buildRelease, runTestSuite } from "./release.mjs";
import { validateRelease } from "./release-guard.mjs";

const json = process.argv.includes("--json");

const suite = runTestSuite({ root: ROOT });
if (!suite.ok) {
  console.error(`FAIL  tests  suite is red, refusing to package\n${suite.detail}`);
  process.exit(1);
}

const result = buildRelease({ root: ROOT, testCount: suite.count, validate: validateRelease });
if (!result.ok) {
  if (json) console.log(JSON.stringify({ ok: false, problems: result.problems }, null, 2));
  else {
    console.error(`FAIL  release preflight (${result.problems.length} problem(s)); nothing written`);
    for (const p of result.problems) console.error(`  ${p.code}: ${p.message}`);
  }
  process.exit(1);
}

const { manifest } = result;
if (json) {
  console.log(JSON.stringify({ ok: true, manifest }, null, 2));
} else {
  console.log(`OK    release v${manifest.version} = ${manifest.zip}`);
  console.log(`      ${manifest.fileCount} files, ${manifest.bytes} bytes, ${manifest.toolCount} tools, ${manifest.testCount} tests`);
  console.log(`      sha256 ${manifest.sha256}`);
  console.log(`      signature ${manifest.signature.status} (not signed, not tagged, not published)`);
  console.log(`      manifest ${relative(ROOT, result.manifestPath).replaceAll("\\", "/")}`);
}
