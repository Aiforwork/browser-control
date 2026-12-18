// Device capability matrix snapshot guard.
//
// Usage:
//   node scripts/device-matrix.mjs            # verify docs/human/DEVICE-CAPABILITY-MATRIX.json
//   node scripts/device-matrix.mjs --write    # refresh the snapshot
//
// The registry in lib/device-registry.mjs is the source of truth. The JSON is
// item-level so docs and eval can cite one id per capability; unsupported rows
// keep their `missing` list and are never counted as PASS.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SNAPSHOT = join(ROOT, "docs", "human", "DEVICE-CAPABILITY-MATRIX.json");
const write = process.argv.includes("--write");

const { deviceRegistrySnapshot } = await import(pathToFileURL(join(ROOT, "lib", "device-registry.mjs")).href);

try {
  const snapshot = deviceRegistrySnapshot();
  const text = `${JSON.stringify(snapshot, null, 2)}\n`;
  if (write) {
    mkdirSync(dirname(SNAPSHOT), { recursive: true });
    writeFileSync(SNAPSHOT, text);
    console.log(
      `OK    device-matrix: ${snapshot.counts.total} items, ${snapshot.counts.supported} supported ` +
        `(${snapshot.counts.implemented} implemented, ${snapshot.counts.emulated} emulated)`,
    );
    process.exit(0);
  }
  if (!existsSync(SNAPSHOT)) {
    console.error("FAIL  device-matrix: docs/human/DEVICE-CAPABILITY-MATRIX.json missing; run with --write");
    process.exit(1);
  }
  const current = readFileSync(SNAPSHOT, "utf8");
  if (current !== text) {
    const expectedLines = text.split("\n");
    const actualLines = current.split("\n");
    let line = 0;
    while (line < expectedLines.length && line < actualLines.length && expectedLines[line] === actualLines[line]) line++;
    console.error(`FAIL  device-matrix: snapshot drift at line ${line + 1}`);
    console.error(`      expected: ${expectedLines[line] ?? "(end)"}`);
    console.error(`      actual:   ${actualLines[line] ?? "(end)"}`);
    console.error("      intentional change? run: node scripts/device-matrix.mjs --write");
    process.exit(1);
  }
  console.log(
    `OK    device-matrix: ${snapshot.counts.total} items, ${snapshot.counts.supported} supported, no drift`,
  );
} catch (e) {
  console.error(`FAIL  device-matrix: ${e?.message || e}`);
  process.exit(1);
}
