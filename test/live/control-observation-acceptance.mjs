// NX04b (BR08) - production `snapshot` acceptance apparatus for bounded control observation.
//
// WHAT THIS IS: an acceptance harness for the design frozen at
//   docs/DESIGN-NX04-CONTROL-OBSERVATION.md
//   sha256 a64d8a74931dcf657cbec6eca85aaa76ef7f0a14ff35ae15fc8c49dc19b51fc2 (57344 B)
// It is the QA counterpart of the platform probe (test/live/control-observation-probe.mjs):
// the probe measured what Chrome's AX tree exposes; this file asserts what the PRODUCT must
// report for those shapes, through the real packaged bridge and the real `snapshot` tool.
//
// TWO MODES, and the default is the safe one:
//   node test/live/control-observation-acceptance.mjs
//       OFFLINE CONTROLS ONLY. No Chrome, no bridge, no extension, no real ports, no npm.
//       Deterministic: schema validators, canonical-token codec, observation gating,
//       fixture contract (including the real page script under a stub DOM), deadline and
//       owned-resource logic, startup/teardown accounting, per-run output naming.
//   node test/live/control-observation-acceptance.mjs --live
//       FROZEN LIVE PATH. Requires BR08_LIVE_BUDGET=1|2, the accepted design/probe hashes,
//       AND a clean packaged artifact from the crawl lane whose bytes/sha256/tree match
//       its release manifest plus the root-supplied BR08_EXPECTED_ARTIFACT_SHA256.
//       Refuses otherwise. NOT EXECUTED in the authoring task.
//
// WHAT THIS DOES NOT PROVE (stated, not implied):
//   - It is not a product PASS. Offline controls prove the apparatus can fail; they say
//     nothing about the product behaviour.
//   - The live path executes a named SUBSET of the design cases. Everything else stays
//     unit-level or unproven; the report names the subset.
//   - Nothing here measures human-visible popup content, AT announcement, other Chrome
//     builds, OOPIF/shadow-DOM controls or real virtualized libraries.
//   - `visibilityMeasured:false` is honoured: this file never reports visibility.
//
// OWNED FILES: this file, plus per-run dist/br08-acc-<tag>.{json,log}. Each run writes NEW
// names; no prior run file is ever opened for writing. The overwrite-refusal control writes
// only inside an owned temp directory and removes it in the same control.
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';

const HERE = fileURLToPath(import.meta.url);
const ROOT = resolve(dirname(HERE), '..', '..');
const RUN_TAG = `br08-acc-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomBytes(3).toString('hex')}`;
const OUT_DIR = join(ROOT, 'dist');
const OUT_JSON = join(OUT_DIR, `${RUN_TAG}.json`);
const OUT_LOG = join(OUT_DIR, `${RUN_TAG}.log`);

const DESIGN_DOC = join(ROOT, 'docs', 'DESIGN-NX04-CONTROL-OBSERVATION.md');
const PROBE_FILE = join(ROOT, 'test', 'live', 'control-observation-probe.mjs');
const DESIGN_SHA_EXPECTED = /^[0-9a-f]{64}$/.test(String(process.env.BR08_EXPECTED_DESIGN_SHA256 || '').trim().toLowerCase())
  ? String(process.env.BR08_EXPECTED_DESIGN_SHA256).trim().toLowerCase()
  : 'b50fd612107f4253a0f4e59d22988dde03905fe49df322403f34402e2a56f0bb';
// The default above is the FINAL ACCEPTED design (§11 public controlSummary amendment, commit
// 11156f4). Root may still override via BR08_EXPECTED_DESIGN_SHA256 when a later amendment is
// accepted; this harness never pins a hash it has not been given.
// Current cosmetic/reverse-sha probe source. It is a gate for "the frozen probe file is
// still the reviewed one", NOT a requirement that the old executed platform file exists.
const PROBE_SHA_EXPECTED = 'c8f5c6539d265b8a612ddfc0de50242b57fa02332727b92715134d64a2c6cd53';
// HISTORICAL EVIDENCE ONLY: the SHA of the platform probe binary that produced §0.3 of
// the accepted design. Root already verified it; the live path must not require it.
const PROBE_SHA_HISTORICAL = '2073bf7fc0db986ab6b22c4d66b236b96aaebb0a595b16c47930717342b3d319';
// Read-only clean artifact lane. The manifest is the only accepted source of truth.
// The CURRENT candidate lane is supplied out of band (`BR08_ARTIFACT_DIR`) or defaults to this
// worktree's own `dist/`. The previous hardcoded sibling `browser-crawl-20261110/dist` was a
// PRE-FEATURE artifact: pointing at it accepts a build that does not contain this feature at all.
// Nothing here is written; the baseline lane stays untouched and is never overwritten.
//
// Extracted as a pure function so offline control O12p can falsify BOTH branches without
// touching the filesystem. The manifest path is still derived from the resolved directory.
function resolveArtifactDir({ env = process.env, root = ROOT, resolvePath = resolve } = {}) {
  const override = String(env?.BR08_ARTIFACT_DIR ?? '').trim();
  return override ? resolvePath(override) : resolvePath(root, 'dist');
}
const ARTIFACT_DIR = resolveArtifactDir();
const ARTIFACT_MANIFEST = join(ARTIFACT_DIR, 'release-manifest.json');

const LIVE = process.argv.includes('--live');
const LIVE_BUDGET = Number(process.env.BR08_LIVE_BUDGET || 0);
const MAX_LIVE_STARTUPS = 2;
const LIVE_DEADLINE_MS = Number(process.env.BR08_DEADLINE_MS || 240_000);
// Root supplies the candidate artifact hash out of band. Absence is a refusal, never a
// bypass: this harness never trusts a manifest hash it also reads from the same directory.
const EXPECTED_ARTIFACT_SHA256 = String(process.env.BR08_EXPECTED_ARTIFACT_SHA256 || '').trim().toLowerCase();

// SELF-HASH gate. Deliberately NOT circular: the harness never asserts its own hash from inside
// itself (that would require editing the hash into the file it hashes). Root supplies the
// expected hash of the frozen harness out of band; the harness re-computes its own bytes.
//   - LIVE: the variable is MANDATORY. Absent/malformed is a refusal, a mismatch is a refusal.
//   - OFFLINE: absence is neutral (the offline apparatus needs no pin), but a SUPPLIED value is
//     still enforced. Absence is never reported as "verified".
const EXPECTED_HARNESS_SHA256 = String(process.env.BR08_EXPECTED_HARNESS_SHA256 || '').trim().toLowerCase();
const HARNESS_SHA256_PROVIDED = /^[0-9a-f]{64}$/.test(EXPECTED_HARNESS_SHA256);

// ---------------------------------------------------------------------------------------
// Contract constants - copied from design section 2.3 (caps) and 2.6a (schema).
// A change here is a contract change and must be re-reviewed against the frozen doc.
// ---------------------------------------------------------------------------------------
const CAPS = Object.freeze({
  MAX_OBS_NODES: 2000,
  MAX_OBS_EDGES: 4000,
  MAX_CONTROLS: 20,
  MAX_OPTIONS_PER_CONTROL: 200,
  MAX_LABELS_PER_CONTROL: 8,
  MAX_LABEL_CHARS: 160,
  MAX_CONTROLS_CHARS: 4096,
});

const CONTROL_ROLES = ['combobox', 'listbox', 'menu'];
const STRUCTURES = ['menulistpopup', 'controls-relation', 'self-listbox', 'none'];
const SCANS = ['complete', 'partial', 'absent'];
const SELECTED_STATES = ['single', 'multiple', 'none', 'unknown'];
const SET_SIZE_STATES = ['present', 'absent'];
const TOKEN_CODES = {
  structure: { mlp: 'menulistpopup', ctl: 'controls-relation', self: 'self-listbox', none: 'none' },
  scan: { c: 'complete', p: 'partial', a: 'absent' },
  selectedState: { s: 'single', m: 'multiple', n: 'none', u: 'unknown' },
  setSizeInAx: { p: 'present', a: 'absent' },
};
const SUM_FIELDS = [
  'structure', 'multiple', 'expanded', 'optionsCount', 'scan', 'optionsCapHit',
  'selectedState', 'selectedCount', 'activeDescendantRef', 'labelsTruncated',
  'optionsWithoutBackendId', 'setSizeInAx', 'optionLabels',
];

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const sha256File = (path) => (existsSync(path) ? sha256(readFileSync(path)) : null);
const isInt = (v) => Number.isInteger(v);
const inRange = (v, lo, hi) => isInt(v) && v >= lo && v <= hi;

// ---------------------------------------------------------------------------------------
// §2.6a schema validation. Returns an array of violations; empty means conforming.
// Deliberately strict: unknown keys are violations, so an extra/renamed field cannot
// pass silently as "close enough".
// ---------------------------------------------------------------------------------------
const CONTROL_ROW_KEYS = [
  'ref', 'role', 'name', 'structure', 'multiple', 'expanded', 'scan', 'optionsCount',
  'optionsCapHit', 'optionsWithoutBackendId', 'selectedState', 'selectedCount',
  'activeDescendantRef', 'setSizeInAx', 'optionLabels', 'labelsTruncated',
  'visibilityMeasured', 'advisory', 'untrusted',
];
const CONTROL_SCAN_KEYS = [
  'nodesVisited', 'edgesFollowed', 'cycleSkipped', 'missingChildren',
  'intervalDefects', 'nodesRemaining', 'capped', 'controlsObserved', 'controlsEmitted',
];
const REF_RE = /^e\d+$/;

function violationsForControlRow(row, index) {
  const bad = [];
  const at = `data.controls[${index}]`;
  if (!row || typeof row !== 'object' || Array.isArray(row)) return [`${at}: not an object`];
  for (const key of Object.keys(row)) if (!CONTROL_ROW_KEYS.includes(key)) bad.push(`${at}.${key}: unknown key`);
  for (const key of CONTROL_ROW_KEYS) if (!(key in row)) bad.push(`${at}.${key}: missing`);

  if (!(row.ref === null || (typeof row.ref === 'string' && REF_RE.test(row.ref)))) {
    bad.push(`${at}.ref: expected null or ^e\\d+$, got ${JSON.stringify(row.ref)}`);
  }
  if (!CONTROL_ROLES.includes(row.role)) bad.push(`${at}.role: ${JSON.stringify(row.role)} not in ${CONTROL_ROLES.join('|')}`);
  if (typeof row.name !== 'string') bad.push(`${at}.name: not a string`);
  else if ([...row.name].length > CAPS.MAX_LABEL_CHARS + 1) bad.push(`${at}.name: exceeds clip bound`);
  if (!STRUCTURES.includes(row.structure)) bad.push(`${at}.structure: ${JSON.stringify(row.structure)}`);
  if (!(row.multiple === null || typeof row.multiple === 'boolean')) bad.push(`${at}.multiple: expected boolean|null`);
  if (!(row.expanded === null || typeof row.expanded === 'boolean')) bad.push(`${at}.expanded: expected boolean|null`);
  if (!SCANS.includes(row.scan)) bad.push(`${at}.scan: ${JSON.stringify(row.scan)} not in ${SCANS.join('|')}`);

  // optionsCount domain: null, or an observed count. `null` is legal only when nothing
  // was observed (scan absent, or partial with nothing seen) - never 0 for "unknown".
  if (!(row.optionsCount === null || inRange(row.optionsCount, 0, CAPS.MAX_OPTIONS_PER_CONTROL))) {
    bad.push(`${at}.optionsCount: ${JSON.stringify(row.optionsCount)} outside 0..${CAPS.MAX_OPTIONS_PER_CONTROL}`);
  }
  if (row.optionsCount === null && row.scan === 'complete') bad.push(`${at}.optionsCount: null with scan=complete`);
  if (row.scan === 'absent' && row.optionsCount !== null) bad.push(`${at}.optionsCount: must be null when scan=absent`);

  if (typeof row.optionsCapHit !== 'boolean') bad.push(`${at}.optionsCapHit: not boolean`);
  if (row.optionsCapHit === true && row.scan === 'complete') bad.push(`${at}.optionsCapHit: true with scan=complete`);
  if (row.scan === 'partial' && row.optionsCapHit === false && row.optionsCount === null) {
    // partial with nothing observed is legal; partial with a count must say whether a cap bound it.
    // No violation is asserted here beyond the type checks: the design allows partial for
    // cycle/missing-child damage that is not a cap hit.
  }

  if (!inRange(row.optionsWithoutBackendId, 0, row.optionsCount === null ? CAPS.MAX_OPTIONS_PER_CONTROL : row.optionsCount)) {
    bad.push(`${at}.optionsWithoutBackendId: ${JSON.stringify(row.optionsWithoutBackendId)} exceeds optionsCount`);
  }
  if (!SELECTED_STATES.includes(row.selectedState)) bad.push(`${at}.selectedState: ${JSON.stringify(row.selectedState)}`);
  const countNull = row.selectedCount === null;
  const countInt = inRange(row.selectedCount, 0, CAPS.MAX_OPTIONS_PER_CONTROL);
  if (!(countNull || countInt)) bad.push(`${at}.selectedCount: ${JSON.stringify(row.selectedCount)}`);
  if (row.selectedState === 'unknown' && !countNull) bad.push(`${at}.selectedCount: must be null when selectedState=unknown`);
  if (row.selectedState === 'none' && row.selectedCount !== 0) bad.push(`${at}.selectedCount: must be 0 when selectedState=none`);
  if (row.selectedState === 'single' && row.selectedCount !== 1) bad.push(`${at}.selectedCount: must be 1 when selectedState=single`);
  // `multiple` is a plural verdict: one selected option is `single`, never `multiple`, and a
  // count can never exceed the options that were actually observed.
  if (row.selectedState === 'multiple') {
    if (!isInt(row.selectedCount)) bad.push(`${at}.selectedCount: must be an integer when selectedState=multiple`);
    else {
      if (row.selectedCount < 2) bad.push(`${at}.selectedCount: multiple requires >=2, got ${row.selectedCount}`);
      if (row.optionsCount !== null && row.selectedCount > row.optionsCount) {
        bad.push(`${at}.selectedCount: ${row.selectedCount} exceeds observed optionsCount ${row.optionsCount}`);
      }
    }
  }
  // Design 2.5 rule 1: a partial/absent scan can never assert a selection verdict.
  if (row.scan !== 'complete' || row.structure === 'none') {
    if (row.selectedState !== 'unknown') bad.push(`${at}.selectedState: must be unknown when scan!==complete or structure===none`);
  }
  // Design 2.5 rule 5: `none` needs positive evidence on every option.
  if (row.selectedState === 'none' && row.optionsCount !== 0 && row.optionsCount !== null) {
    bad.push(`${at}.selectedState: none asserted over ${row.optionsCount} observed options`);
  }
  // Design 2.6: an unobservable option set has no labels, and labels never imply truncation.
  if (row.structure === 'none' && Array.isArray(row.optionLabels) && row.optionLabels.length > 0) {
    bad.push(`${at}.optionLabels: must be empty when structure=none`);
  }
  if (row.structure === 'none' && row.labelsTruncated !== false) bad.push(`${at}.labelsTruncated: must be false when structure=none`);

  if (!(row.activeDescendantRef === null || (typeof row.activeDescendantRef === 'string' && REF_RE.test(row.activeDescendantRef)))) {
    bad.push(`${at}.activeDescendantRef: expected null or ^e\\d+$`);
  }
  if (!SET_SIZE_STATES.includes(row.setSizeInAx)) bad.push(`${at}.setSizeInAx: ${JSON.stringify(row.setSizeInAx)}`);
  if (!Array.isArray(row.optionLabels)) bad.push(`${at}.optionLabels: not an array`);
  else {
    if (row.optionLabels.length > CAPS.MAX_LABELS_PER_CONTROL) bad.push(`${at}.optionLabels: ${row.optionLabels.length} > ${CAPS.MAX_LABELS_PER_CONTROL}`);
    row.optionLabels.forEach((label, i) => {
      if (typeof label !== 'string') bad.push(`${at}.optionLabels[${i}]: not a string`);
      else if ([...label].length > CAPS.MAX_LABEL_CHARS + 1) bad.push(`${at}.optionLabels[${i}]: exceeds clip bound`);
    });
    if (row.optionsCount !== null && row.optionsCount > row.optionLabels.length) {
      if (typeof row.labelsTruncated !== 'boolean') bad.push(`${at}.labelsTruncated: not boolean`);
      else if (row.labelsTruncated === false) bad.push(`${at}.labelsTruncated: false but optionLabels < optionsCount`);
    }
    // A label list can never be longer than the options actually observed. `labelsTruncated`
    // only waives a SHORT list (the 8-label cap); it can never waive an over-long one.
    if (row.optionsCount !== null && row.optionLabels.length > row.optionsCount) {
      bad.push(`${at}.optionLabels: ${row.optionLabels.length} exceeds observed optionsCount ${row.optionsCount}`);
    }
  }
  if (typeof row.labelsTruncated !== 'boolean') bad.push(`${at}.labelsTruncated: not boolean`);
  // Literals: these are the anti-overclaim fields. A truthy stand-in is a violation.
  if (row.visibilityMeasured !== false) bad.push(`${at}.visibilityMeasured: must be literal false`);
  if (row.advisory !== true) bad.push(`${at}.advisory: must be literal true`);
  if (row.untrusted !== true) bad.push(`${at}.untrusted: must be literal true`);
  return bad;
}

function violationsForControlScan(scan) {
  const bad = [];
  const at = 'data.controlScan';
  if (!scan || typeof scan !== 'object' || Array.isArray(scan)) return [`${at}: not an object`];
  for (const key of Object.keys(scan)) if (!CONTROL_SCAN_KEYS.includes(key)) bad.push(`${at}.${key}: unknown key`);
  for (const key of CONTROL_SCAN_KEYS) if (!(key in scan)) bad.push(`${at}.${key}: missing`);
  if (!inRange(scan.nodesVisited, 0, CAPS.MAX_OBS_NODES)) bad.push(`${at}.nodesVisited: outside 0..${CAPS.MAX_OBS_NODES}`);
  if (!inRange(scan.edgesFollowed, 0, CAPS.MAX_OBS_EDGES)) bad.push(`${at}.edgesFollowed: outside 0..${CAPS.MAX_OBS_EDGES}`);
  if (!(inRange(scan.cycleSkipped, 0, Number.MAX_SAFE_INTEGER))) bad.push(`${at}.cycleSkipped: negative/non-int`);
  if (!(inRange(scan.missingChildren, 0, Number.MAX_SAFE_INTEGER))) bad.push(`${at}.missingChildren: negative/non-int`);
  if (!inRange(scan.intervalDefects, 0, CAPS.MAX_CONTROLS)) bad.push(`${at}.intervalDefects: outside 0..${CAPS.MAX_CONTROLS}`);
  if (!(scan.nodesRemaining === null || inRange(scan.nodesRemaining, 0, Number.MAX_SAFE_INTEGER))) bad.push(`${at}.nodesRemaining: expected null|int`);
  if (typeof scan.capped !== 'boolean') bad.push(`${at}.capped: not boolean`);
  if (scan.capped === true && scan.nodesRemaining === null) bad.push(`${at}.nodesRemaining: null while capped=true`);
  if (!inRange(scan.controlsObserved, 0, Number.MAX_SAFE_INTEGER)) bad.push(`${at}.controlsObserved: invalid`);
  if (!inRange(scan.controlsEmitted, 0, CAPS.MAX_CONTROLS)) bad.push(`${at}.controlsEmitted: outside 0..${CAPS.MAX_CONTROLS}`);
  if (isInt(scan.controlsEmitted) && isInt(scan.controlsObserved) && scan.controlsEmitted > scan.controlsObserved) {
    bad.push(`${at}.controlsEmitted: exceeds controlsObserved`);
  }
  return bad;
}

/** Validate one `snapshot` observation payload. `data` is the tool's `data` object. */
function validateObservationData(data) {
  const bad = [];
  if (!data || typeof data !== 'object') return ['data: not an object'];
  if (!Array.isArray(data.controls)) bad.push('data.controls: not an array');
  else {
    if (data.controls.length > CAPS.MAX_CONTROLS) bad.push(`data.controls: ${data.controls.length} > MAX_CONTROLS`);
    data.controls.forEach((row, i) => bad.push(...violationsForControlRow(row, i)));
  }
  bad.push(...violationsForControlScan(data.controlScan));
  if (typeof data.controlsTruncated !== 'boolean') bad.push('data.controlsTruncated: not boolean');
  if (isInt(data.controlScan?.controlsEmitted) && Array.isArray(data.controls)) {
    if (data.controlScan.controlsEmitted !== data.controls.length) {
      bad.push('data.controlScan.controlsEmitted: does not equal data.controls.length');
    }
  }
  // MAX_CONTROLS_CHARS includes the scan and the truncation marker (design 2.6a). The budget is
  // a HARD bound on the emitted payload: `controlsTruncated:true` explains a SHORT row list, it
  // never licenses an over-budget payload. The product checks the same serialized shape, so a
  // conforming run can always satisfy this; an over-budget payload is a product defect.
  const serialized = JSON.stringify({ controls: data.controls, controlScan: data.controlScan, controlsTruncated: data.controlsTruncated });
  const serializedBytes = Buffer.byteLength(serialized, 'utf8');
  if (serializedBytes > CAPS.MAX_CONTROLS_CHARS) {
    bad.push(`data: serialized ${serializedBytes} B exceeds MAX_CONTROLS_CHARS ${CAPS.MAX_CONTROLS_CHARS} (marker=${String(data.controlsTruncated)})`);
  }
  return bad;
}

/** Every key the observation slice may add. Used for the `observation`-absent gate. */
const CONTROL_ADDED_KEYS = [...CONTROL_ROW_KEYS];
const FLAG_TOKENS = ['options=', 'options=?', 'opth=', 'sel=', 'ad=', 'scan=', 'sum=', 'sumh='];

function observationAbsentViolations(data, text) {
  const bad = [];
  for (const key of ['controls', 'controlScan', 'controlsTruncated']) {
    if (data && Object.prototype.hasOwnProperty.call(data, key)) bad.push(`data.${key}: present while observation is absent`);
  }
  const rendered = String(text ?? '');
  for (const token of FLAG_TOKENS) {
    if (rendered.includes(token)) bad.push(`text: contains ${token} while observation is absent`);
  }
  return bad;
}

// ---------------------------------------------------------------------------------------
// §2.7 canonical `sum=` token codec. The token is the correctness carrier, so the apparatus
// must be able to parse it exactly and prove that string equality is a sound proxy for
// summary equality (and that escaping cannot inject a physical line break).
// ---------------------------------------------------------------------------------------
const CONTROL_CHARS = /[\u0000-\u001F\u007F\u0085\u2028\u2029]/g;
const hex4 = (ch) => `\\u${ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`;

function escapeLabel(label) {
  return String(label)
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(CONTROL_CHARS, hex4);
}

function encodeSum(row) {
  const tri = (v) => (v === true ? '1' : v === false ? '0' : '?');
  const codes = {
    structure: Object.keys(TOKEN_CODES.structure).find((k) => TOKEN_CODES.structure[k] === row.structure) ?? 'none',
    scan: Object.keys(TOKEN_CODES.scan).find((k) => TOKEN_CODES.scan[k] === row.scan) ?? 'a',
    selectedState: Object.keys(TOKEN_CODES.selectedState).find((k) => TOKEN_CODES.selectedState[k] === row.selectedState) ?? 'u',
    setSizeInAx: Object.keys(TOKEN_CODES.setSizeInAx).find((k) => TOKEN_CODES.setSizeInAx[k] === row.setSizeInAx) ?? 'a',
  };
  return [
    codes.structure,
    tri(row.multiple),
    tri(row.expanded),
    row.optionsCount === null ? '?' : String(row.optionsCount),
    codes.scan,
    row.optionsCapHit === true ? '1' : '0',
    codes.selectedState,
    row.selectedCount === null ? '?' : String(row.selectedCount),
    row.activeDescendantRef === null ? '-' : row.activeDescendantRef,
    row.labelsTruncated === true ? '1' : '0',
    String(row.optionsWithoutBackendId ?? 0),
    codes.setSizeInAx,
    String(row.optionLabels.length),
    ...row.optionLabels.map(escapeLabel),
  ].join('|');
}

/** Split a `sum=` token into its fixed fields plus labels, honouring the escape rules. */
function decodeSum(token) {
  const parts = [];
  let current = '';
  for (let i = 0; i < token.length; i += 1) {
    const ch = token[i];
    if (ch === '\\') {
      const next = token[i + 1];
      if (next === '\\') { current += '\\'; i += 1; continue; }
      if (next === '|') { current += '|'; i += 1; continue; }
      if (next === 'u') {
        const hex = token.slice(i + 2, i + 6);
        if (!/^[0-9a-f]{4}$/i.test(hex)) throw new Error(`bad \\u escape at ${i}`);
        current += String.fromCharCode(parseInt(hex, 16));
        i += 5;
        continue;
      }
      throw new Error(`bad escape at ${i}`);
    }
    if (ch === '|') { parts.push(current); current = ''; continue; }
    current += ch;
  }
  parts.push(current);
  if (parts.length < 13) throw new Error(`sum token has ${parts.length} fields, expected >= 13`);
  const fixed = parts.slice(0, 12);
  const labelCount = Number(parts[12]);
  if (!Number.isInteger(labelCount)) throw new Error('label count is not an integer');
  const labels = parts.slice(13);
  if (labels.length !== labelCount) throw new Error(`label count ${labelCount} != ${labels.length} parsed`);
  return { fixed, labelCount, labels };
}

// ---------------------------------------------------------------------------------------
// Static fixtures. SMALL ISOLATED PAGES, not one 9-control page, on purpose:
// `MAX_CONTROLS_CHARS` (4096 B) is a global prefix budget, so a wide page legitimately drops
// later rows. A fixture whose later rows are dropped cannot prove their feature, so each case
// page carries at most two controls and the acceptance assertions never assume "all of them
// survived". Where the product DOES truncate, the case asserts the declared marker honestly
// instead of waiving the feature proof.
//
// The page NEVER changes state on its own: it only applies the value the harness armed through
// /__ctl/arm. Polling is the transport, not the trigger.
// ---------------------------------------------------------------------------------------
const FIXTURE_STYLE = 'body{font:14px system-ui;margin:8px}.case{margin:0 0 12px}#c3-list{display:none}#c4-list{display:block}#ctl-state{font:12px monospace;color:#333}';

const FIXTURE_SCRIPT = `(function () {
  var applied = 1;
  function apply(state) {
    if (state === applied) return;
    var o1 = document.getElementById('c4-o1');
    var o3 = document.getElementById('c4-o3');
    var cb = document.getElementById('c4');
    var list = document.getElementById('c4-list');
    var sel = document.getElementById('c2');
    if (state === 2) {
      if (o1) { o1.textContent = 'c4-opt-1-renamed'; o1.removeAttribute('aria-selected'); }
      if (o3) o3.setAttribute('aria-selected', 'true');
      if (sel && sel.options) { for (var i = 0; i < sel.options.length; i += 1) sel.options[i].selected = i === 0; }
    }
    if (state === 3) {
      if (cb) cb.setAttribute('aria-expanded', 'false');
      if (list) list.style.display = 'none';
      if (sel && sel.options) { for (var j = 0; j < sel.options.length; j += 1) sel.options[j].selected = j < 2; }
    }
    applied = state;
    var marker = document.getElementById('ctl-state');
    if (marker) marker.textContent = 'state=' + state;
  }
  function poll() {
    fetch('/__ctl/state', { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (v) { if (v && typeof v.state === 'number') apply(v.state); })
      .catch(function () {})
      .then(function () { setTimeout(poll, 100); });
  }
  poll();
})();`;

function fixturePage(title, body) {
  return `<!doctype html>\n<html><head><meta charset="utf-8"><title>${title}</title><style>${FIXTURE_STYLE}</style></head><body>\n<p id="ctl-state">state=1</p>\n${body}\n<script>${FIXTURE_SCRIPT}</script>\n</body></html>`;
}

const FIXTURE_PAGES = Object.freeze({
  // A1 - closed native single select: popup structure, 5 observed options, one selected.
  native: {
    html: fixturePage('br08 native single', `<div class="case">
  <select id="c1" aria-label="br08:c1-native-single">
    <optgroup label="c1-group-a">
      <option value="a1">c1-opt-a1</option>
      <option value="a2" disabled>c1-opt-a2-disabled</option>
      <option value="a3" hidden>c1-opt-a3-hidden</option>
    </optgroup>
    <optgroup label="c1-group-b">
      <option value="b1">c1-opt-b1</option>
      <option value="b2" selected>c1-opt-b2-selected</option>
    </optgroup>
  </select>
  <select id="c1-known" aria-label="br08:c1-known-single">
    <option value="k1" selected>c1-known-opt-1-selected</option>
    <option value="k2">c1-known-opt-2</option>
    <option value="k3">c1-known-opt-3</option>
  </select>
</div>`),
    required: ['id="c1"', 'optgroup', 'c1-opt-a2-disabled', 'c1-opt-a3-hidden', 'c1-opt-b2-selected', 'selected',
      'id="c1-known"', 'c1-known-opt-1-selected'],
    controls: 2,
  },
  // A3 - native multiple: self-listbox with the multiselectable property.
  multiple: {
    html: fixturePage('br08 native multiple', `<div class="case">
  <select id="c2" aria-label="br08:c2-native-multiple" multiple size="4">
    <option value="m1" selected>c2-opt-m1-selected</option>
    <option value="m2" selected>c2-opt-m2-selected</option>
    <option value="m3" disabled>c2-opt-m3-disabled</option>
    <option value="m4">c2-opt-m4</option>
  </select>
  <select id="c2-known" aria-label="br08:c2-known-multiple" multiple size="3">
    <option value="n1" selected>c2-known-opt-1-selected</option>
    <option value="n2" selected>c2-known-opt-2-selected</option>
    <option value="n3">c2-known-opt-3</option>
  </select>
</div>`),
    required: ['id="c2"', 'multiple', 'c2-opt-m1-selected', 'c2-opt-m3-disabled',
      'id="c2-known"', 'c2-known-opt-1-selected', 'c2-known-opt-2-selected'],
    controls: 2,
  },
  // A4 - collapsed ARIA combobox: controlled listbox absent from AX while display:none.
  collapsed: {
    html: fixturePage('br08 collapsed combobox', `<div class="case">
  <div id="c3" role="combobox" tabindex="0" aria-label="br08:c3-collapsed"
       aria-expanded="false" aria-haspopup="listbox" aria-controls="c3-list">c3 current text</div>
  <ul id="c3-list" role="listbox" aria-label="br08:c3-list">
    <li role="option" aria-selected="true">c3-opt-1-selected</li>
    <li role="option" aria-disabled="true">c3-opt-2-disabled</li>
    <li role="option">c3-opt-3</li>
  </ul>
</div>`),
    required: ['id="c3"', 'aria-expanded="false"', 'aria-controls="c3-list"', 'display:none', 'c3-opt-1-selected'],
    controls: 1,
  },
  // A2 / C1 / C2 / D1 - expanded combobox plus the listbox it names. Kept deliberately
  // shallow (no wrapper div, no h1) so a small `depth` can filter option entries while the
  // control line stays rendered: that is the design's C1 "summary-only change" condition.
  expanded: {
    html: fixturePage('br08 expanded combobox', `<div id="c4" role="combobox" tabindex="0" aria-label="br08:c4-expanded"
     aria-expanded="true" aria-haspopup="listbox" aria-controls="c4-list">c4 current text</div>
<button type="button" disabled aria-label="br08:anchor-1">anchor-1</button>
<button type="button" disabled aria-label="br08:anchor-2">anchor-2</button>
<button type="button" disabled aria-label="br08:anchor-3">anchor-3</button>
<button type="button" disabled aria-label="br08:anchor-4">anchor-4</button>
<button type="button" disabled aria-label="br08:anchor-5">anchor-5</button>
<button type="button" disabled aria-label="br08:anchor-6">anchor-6</button>
<ul id="c4-list" role="listbox" aria-label="br08:c4-list">
  <li id="c4-o1" role="option" aria-selected="true">c4-opt-1-selected</li>
  <li id="c4-o2" role="option" aria-disabled="true">c4-opt-2-disabled</li>
  <li id="c4-o3" role="option">c4-opt-3</li>
</ul>`),
    required: ['id="c4"', 'aria-expanded="true"', 'aria-controls="c4-list"', 'id="c4-o1"', 'c4-opt-3',
      'br08:anchor-1', 'br08:anchor-2', 'br08:anchor-3', 'br08:anchor-4', 'br08:anchor-5', 'br08:anchor-6'],
    controls: 2,
  },
  // E8 - a declared 1000-item set with 2 observed options: observed count is 2, never 1000.
  virtualized: {
    html: fixturePage('br08 virtualized listbox', `<div class="case">
  <div id="c5" role="listbox" aria-label="br08:c5-virtualized">
    <div role="option" aria-posinset="1" aria-setsize="1000" aria-selected="true">c5-opt-1</div>
    <div role="option" aria-posinset="2" aria-setsize="1000">c5-opt-2</div>
  </div>
</div>`),
    required: ['id="c5"', 'aria-setsize="1000"', 'aria-posinset', 'c5-opt-2'],
    controls: 1,
  },
  // A5 - an unrelated listbox must own its own options and lend nothing to a neighbour.
  unrelated: {
    html: fixturePage('br08 unrelated listbox', `<div class="case">
  <div id="c6" role="listbox" aria-label="br08:c6-unrelated" aria-multiselectable="true">
    <div role="option" aria-selected="false">c6-opt-1</div>
    <div role="option" aria-selected="true">c6-opt-2</div>
  </div>
</div>`),
    required: ['id="c6"', 'aria-multiselectable="true"', 'c6-opt-2'],
    controls: 1,
  },
  // E8 / A5b - out-of-range declared setsize plus a second, visible, one-option listbox.
  oor: {
    html: fixturePage('br08 declared setsize + extra listbox', `<div class="case">
  <div id="c7" role="listbox" aria-label="br08:c7-oor" aria-multiselectable="false">
    <div role="option" aria-posinset="1" aria-setsize="9999">c7-opt-1</div>
    <div role="option" aria-posinset="2" aria-setsize="9999">c7-opt-2</div>
  </div>
</div>
<div class="case">
  <ul id="c8-list" role="listbox" aria-label="br08:c8-visible-extra">
    <li role="option">c8-opt-1</li>
  </ul>
</div>`),
    required: ['id="c7"', 'aria-setsize="9999"', 'id="c8-list"', 'c8-opt-1'],
    controls: 2,
  },
  // A10 - active descendant is a focus signal, not a selection; the idref must resolve to a
  // real observed option ref.
  focus: {
    html: fixturePage('br08 active descendant', `<div class="case">
  <div id="f1" role="listbox" tabindex="0" aria-label="br08:f1-active" aria-activedescendant="f-o2">
    <div id="f-o1" role="option" aria-selected="true">f-opt-1</div>
    <div id="f-o2" role="option" aria-selected="false">f-opt-2</div>
    <div id="f-o3" role="option" aria-selected="false">f-opt-3</div>
  </div>
</div>`),
    required: ['id="f1"', 'aria-activedescendant="f-o2"', 'id="f-o2"', 'f-opt-3'],
    controls: 1,
  },
  // C3 - one option explicitly selected, one with no `selected` property at all: the control
  // must degrade to unknown instead of claiming single.
  missing: {
    html: fixturePage('br08 missing selected property', `<div class="case">
  <div id="m1" role="listbox" aria-label="br08:m1-missing-selected">
    <div role="option" aria-selected="true">m-opt-1-selected</div>
    <div role="option">m-opt-2-no-selected</div>
  </div>
</div>`),
    required: ['id="m1"', 'aria-selected="true"', 'm-opt-2-no-selected'],
    controls: 1,
  },
});


/**
 * Create the fixture server and register it with the owned registry BEFORE `listen()` is
 * called. A rejection between allocation and listen would otherwise leave an owned server
 * unregistered, which is exactly the setup-failure leak this harness must be able to report.
 * The returned promise resolves after listen; the registry entry exists either way.
 */
function createFixtureServer(state, registry = null) {
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/fixture' || url.pathname.startsWith('/page/')) {
      const key = url.pathname === '/fixture' ? 'expanded' : url.pathname.slice('/page/'.length);
      const page = FIXTURE_PAGES[key];
      if (!page) {
        res.writeHead(404, { 'content-type': 'text/plain' });
        return res.end('no such fixture page');
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(page.html);
    }
    if (url.pathname === '/__ctl/state') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      return res.end(JSON.stringify({ state: state.value, armedAt: state.armedAt }));
    }
    if (url.pathname === '/__ctl/arm') {
      const next = Number(url.searchParams.get('state'));
      if (![1, 2, 3].includes(next)) {
        res.writeHead(400, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error: 'state must be 1|2|3' }));
      }
      state.value = next;
      state.armedAt = new Date().toISOString();
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      return res.end(JSON.stringify({ armed: next }));
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  });
  // Register the owned handle BEFORE listen: see the function docstring above.
  const closeOwned = async () => {
    server.closeAllConnections?.();
    await new Promise((done) => server.close(() => done()));
  };
  registry?.own('fixture-server', server, closeOwned);
  const listening = new Promise((resolveServer, rejectServer) => {
    server.once('error', rejectServer);
    server.listen(0, '127.0.0.1', () => resolveServer(server));
  });
  return listening;
}

// ---------------------------------------------------------------------------------------
// Deadline + owned-resource primitives. These are the parts that must be proven to fail
// safely, so they are exercised by offline controls rather than trusted by inspection.
// ---------------------------------------------------------------------------------------
class DeadlineError extends Error {
  constructor(label) {
    super(`deadline: ${label}`);
    this.code = 'E_DEADLINE_EXCEEDED';
  }
}

/** Reject at `ms` AND cancel the underlying owned work via `onCancel`. */
function withDeadline(promise, ms, label, onCancel) {
  let timer = null;
  let cancelled = false;
  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    try { onCancel?.(); } catch { /* owned cancel only */ }
  };
  const timeout = new Promise((_, reject) => {
    // Deliberately NOT unref'd. An unref'd timer cannot fire when the raced promise is a
    // pure pending promise (no handle), so the process would drain the event loop and the
    // deadline would never trigger. The timer is always cleared in `finally`, so it never
    // delays a natural exit.
    timer = setTimeout(() => { cancel(); reject(new DeadlineError(label)); }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Bounded HTTP fetch. `fetch()` alone has no deadline: connect, TLS and body read can all
 * hang past any outer Promise.race, leaving a live socket the harness thinks it cancelled.
 * This wraps the ACTUAL request plus body read in one AbortController and an explicit timer,
 * so the deadline cancels the transport rather than abandoning it.
 */
async function fetchBounded(url, { ms = 15_000, label = 'fetch', readBody = true, asText = true } = {}) {
  const controller = new AbortController();
  let timer = null;
  const abort = () => { try { controller.abort(); } catch { /* owned */ } };
  timer = setTimeout(abort, ms);
  try {
    return await withDeadline((async () => {
      const response = await fetch(url, { signal: controller.signal, cache: 'no-store' });
      const body = readBody ? (asText ? await response.text() : await response.json()) : null;
      return { status: response.status, ok: response.ok, body, headers: response.headers };
    })(), ms, label, abort).finally(() => clearTimeout(timer));
  } catch (error) {
    // Both paths mean the same thing to a caller: the transport was cancelled by the
    // deadline. Normalise the wording so an abort is never attributed to an HTTP error.
    if (error instanceof DeadlineError || error?.name === 'AbortError') {
      throw new Error(`${label}: exceeded ${ms}ms (transport aborted)`);
    }
    throw error;
  }
}

/** Bounded JSON GET. */
const fetchJson = async (url, ms = 15_000, label = 'fetch-json') => {
  const out = await fetchBounded(url, { ms, label, readBody: true, asText: false });
  return out.body;
};

/** Bounded text GET. */
const fetchText = async (url, ms = 15_000, label = 'fetch-text') => {
  const out = await fetchBounded(url, { ms, label, readBody: true, asText: true });
  return out.body;
};

/** Owned-resource registry: registration at allocation, reverse-order release, no sweeps. */
function createOwnedRegistry(now = () => new Date().toISOString()) {
  const entries = [];
  return {
    entries,
    own(kind, handle, release, meta = null) {
      // `meta` is the ownership ledger for handles whose process identity is not the handle
      // itself (the public stdio transport's child pid). It is recorded at allocation so a
      // later failure cannot lose the only proof that a child was started.
      const entry = { kind, handle, release, at: now(), released: false, error: null, meta };
      entries.push(entry);
      return handle;
    },
    async releaseAll() {
      const failures = [];
      for (const entry of [...entries].reverse()) {
        if (entry.released) continue;
        try {
          await entry.release?.();
          entry.released = true;
        } catch (error) {
          entry.error = String(error?.message ?? error);
          failures.push({ kind: entry.kind, message: entry.error });
        }
      }
      return failures;
    },
    outstanding() {
      return entries.filter((entry) => !entry.released);
    },
  };
}

/** Containment guard: a scratch path must sit directly under the OS temp root. */
function containedScratchPath(candidate, prefix, tempRoot = tmpdir()) {
  const target = resolve(candidate);
  const root = resolve(tempRoot);
  return target.startsWith(root + sep) && basename(target).startsWith(prefix);
}

// ---------------------------------------------------------------------------------------
// Evidence writing. Unique per-run names; never reopens an existing file. Everything written
// passes through a secret scrubber first: a token or config secret that reaches a note, an
// error string or a nested detail must never be serialized into evidence.
// ---------------------------------------------------------------------------------------
const notes = [];
const note = (step, detail) => notes.push({ at: new Date().toISOString(), step, detail });
const REDACTED = '[redacted]';
// Private, gitignored ownership ledger. `dist/` is gitignored, so this never ships. It is
// written AT ALLOCATION (not only at the end), so root can still verify what this run owned and
// whether it was removed even if the process aborts before writeEvidence runs.
const OWNERSHIP_FILE = join(OUT_DIR, `${RUN_TAG}.ownership.json`);

/** Append/update the private ownership ledger. Best-effort: a failure never masks a run result. */
function writeOwnershipLedger(snapshot) {
  try {
    mkdirSync(OUT_DIR, { recursive: true });
    writeFileSync(OWNERSHIP_FILE, `${JSON.stringify({
      runTag: RUN_TAG,
      worktree: ROOT,
      updatedAt: new Date().toISOString(),
      note: 'private ownership evidence (gitignored dist/); paths and child PIDs owned by THIS run only',
      ...snapshot,
    }, null, 2)}\n`);
    return OWNERSHIP_FILE;
  } catch {
    return null;
  }
}

/** Deep-copy `value`, replacing every occurrence of each secret with a placeholder. */
function scrubSecrets(value, secrets = []) {
  const needles = secrets.map((s) => String(s ?? '')).filter((s) => s.length >= 8);
  const walk = (input) => {
    if (typeof input === 'string') {
      let out = input;
      for (const needle of needles) out = out.split(needle).join(REDACTED);
      return out;
    }
    if (Array.isArray(input)) return input.map(walk);
    if (input && typeof input === 'object') {
      const out = {};
      for (const [key, nested] of Object.entries(input)) out[walk(key)] = walk(nested);
      return out;
    }
    return input;
  };
  return walk(value);
}

function writeEvidence(report, secrets = []) {
  mkdirSync(OUT_DIR, { recursive: true });
  if (existsSync(OUT_JSON) || existsSync(OUT_LOG)) {
    throw new Error(`refusing to overwrite existing evidence: ${RUN_TAG}`);
  }
  const safe = scrubSecrets(report, secrets);
  writeFileSync(OUT_JSON, `${JSON.stringify(safe, null, 2)}\n`, { flag: 'wx' });
  const lines = [
    `${RUN_TAG} ${safe.generatedAt}`,
    `mode=${safe.mode} verdict=${safe.verdict} productPass=false`,
    `source_sha256=${safe.hashes.source}`,
    `design_sha256=${safe.hashes.design} design_matches_frozen=${safe.hashes.designMatchesFrozen}`,
    `probe_sha256=${safe.hashes.probe} probe_expected_cosmetic=${safe.hashes.probeMatchesCosmetic} probe_historical=${PROBE_SHA_HISTORICAL}`,
    `fixture_sha256=${safe.hashes.fixture}`,
    `harness_sha256=${safe.hashes.harnessSelf} harness_expected=${safe.hashes.harnessExpected ?? 'not-supplied'}`,
    `artifact_sha256=${safe.hashes.artifact ?? 'absent'}`,
    `artifact_expected_sha256=${EXPECTED_ARTIFACT_SHA256 || 'absent'}`,
    ...(safe.controls ?? []).map((c) => `control ${c.id} ${c.ok ? 'PASS' : 'FAIL'} ${c.detail ?? ''}`.trim()),
  ];
  writeFileSync(OUT_LOG, `${lines.join('\n')}\n`, { flag: 'wx' });
}

// ---------------------------------------------------------------------------------------
// OFFLINE CONTROLS. Each one has a positive case and at least one deliberately broken case,
// so a validator that returns "ok" unconditionally cannot pass.
// ---------------------------------------------------------------------------------------
function validRow(overrides = {}) {
  return {
    ref: 'e101',
    role: 'combobox',
    name: 'br08:c1-native-single',
    structure: 'menulistpopup',
    multiple: false,
    expanded: false,
    scan: 'complete',
    optionsCount: 5,
    optionsCapHit: false,
    optionsWithoutBackendId: 0,
    selectedState: 'single',
    selectedCount: 1,
    activeDescendantRef: null,
    setSizeInAx: 'absent',
    optionLabels: ['c1-opt-a1', 'c1-opt-a2-disabled'],
    labelsTruncated: true,
    visibilityMeasured: false,
    advisory: true,
    untrusted: true,
    ...overrides,
  };
}

function validScan(overrides = {}) {
  return {
    nodesVisited: 72,
    edgesFollowed: 90,
    cycleSkipped: 0,
    missingChildren: 0,
    intervalDefects: 0,
    nodesRemaining: null,
    capped: false,
    controlsObserved: 1,
    controlsEmitted: 1,
    ...overrides,
  };
}

function validData(overrides = {}) {
  return { controls: [validRow()], controlScan: validScan(), controlsTruncated: false, ...overrides };
}

function offlineControls() {
  const controls = [];
  const record = (id, ok, detail) => controls.push({ id, ok, detail });
  const expectPass = (id, data) => {
    const bad = validateObservationData(data);
    record(id, bad.length === 0, bad.length ? bad.slice(0, 4).join('; ') : 'conforming row accepted');
  };
  const expectFail = (id, data, needle) => {
    const bad = validateObservationData(data);
    const hit = bad.some((line) => line.includes(needle));
    record(id, bad.length > 0 && hit, hit ? `rejected: ${needle}` : `no violation mentioning ${needle}; got ${bad.slice(0, 3).join('; ')}`);
  };

  // O1 - schema conformance.
  expectPass('O1a-valid-row', validData());
  expectPass('O1b-multi-select', validData({ controls: [validRow({ multiple: true, selectedState: 'multiple', selectedCount: 2, role: 'listbox', structure: 'self-listbox' })] }));
  expectPass('O1c-collapsed-absent', validData({
    controls: [validRow({
      structure: 'none', expanded: false, scan: 'absent', optionsCount: null, optionsCapHit: false,
      selectedState: 'unknown', selectedCount: null, optionLabels: [], labelsTruncated: false, setSizeInAx: 'absent',
    })],
  }));
  expectFail('O1d-zero-for-absent', validData({ controls: [validRow({ scan: 'absent', optionsCount: 0, structure: 'none', selectedState: 'unknown', selectedCount: null, optionLabels: [], labelsTruncated: false })] }), 'must be null when scan=absent');
  expectFail('O1e-none-over-options', validData({ controls: [validRow({ selectedState: 'none', selectedCount: 0 })] }), 'none asserted over');
  expectFail('O1f-partial-with-verdict', validData({ controls: [validRow({ scan: 'partial', selectedState: 'single', selectedCount: 1 })] }), 'must be unknown');
  expectFail('O1g-advisory-false', validData({ controls: [validRow({ advisory: false })] }), 'advisory');
  expectFail('O1h-visibility-true', validData({ controls: [validRow({ visibilityMeasured: true })] }), 'visibilityMeasured');
  expectFail('O1i-untrusted-false', validData({ controls: [validRow({ untrusted: false })] }), 'untrusted');
  expectFail('O1j-unknown-key', validData({ controls: [{ ...validRow(), optionsTotal: 5 }] }), 'unknown key');
  expectFail('O1k-label-cap-overflow', validData({ controls: [validRow({ optionLabels: Array.from({ length: 9 }, (_, i) => `l${i}`) })] }), 'optionLabels');
  expectFail('O1l-labels-not-truncated', validData({ controls: [validRow({ optionLabels: ['only-one'], labelsTruncated: false })] }), 'labelsTruncated: false but');
  expectFail('O1m-options-over-cap', validData({ controls: [validRow({ optionsCount: 201 })] }), 'outside 0..200');
  expectFail('O1n-emitted-mismatch', validData({ controlScan: validScan({ controlsEmitted: 0, controlsObserved: 1 }) }), 'controlsEmitted');
  expectFail('O1o-scan-nodes-over-cap', validData({ controlScan: validScan({ nodesVisited: 2001 }) }), 'nodesVisited');
  expectFail('O1p-capped-null-remaining', validData({ controlScan: validScan({ capped: true, nodesRemaining: null }) }), 'nodesRemaining');
  expectFail('O1q-ref-format', validData({ controls: [validRow({ ref: 's1i5' })] }), 'ref');
  expectFail('O1r-emitted-vs-rows', validData({ controls: [], controlScan: validScan({ controlsObserved: 2, controlsEmitted: 1 }) }), 'controlsEmitted: does not equal');
  // A7 - `multiple` is a plural verdict bounded by what was actually observed.
  expectFail('O1s-multiple-count-one', validData({ controls: [validRow({ multiple: true, selectedState: 'multiple', selectedCount: 1, role: 'listbox', structure: 'self-listbox' })] }), 'multiple requires >=2');
  expectFail('O1t-multiple-exceeds-options', validData({ controls: [validRow({ multiple: true, selectedState: 'multiple', selectedCount: 6, optionsCount: 5, role: 'listbox', structure: 'self-listbox' })] }), 'exceeds observed optionsCount');
  expectFail('O1u-multiple-count-null', validData({ controls: [validRow({ multiple: true, selectedState: 'multiple', selectedCount: null, role: 'listbox', structure: 'self-listbox' })] }), 'must be an integer');
  // A8 - labels can never outnumber the observed options, and the truncation flag cannot waive it.
  expectFail('O1v-labels-exceed-options', validData({ controls: [validRow({ optionsCount: 2, optionLabels: ['a', 'b', 'c'], labelsTruncated: true })] }), 'exceeds observed optionsCount');
  // A6 - the 4096 B budget is a hard bound: the truncation marker explains a SHORT list only.
  {
    const fat = validRow({
      name: 'br08:fat',
      optionsCount: 200,
      optionLabels: Array.from({ length: 8 }, (_, i) => `${'x'.repeat(160)}#${i}`),
      labelsTruncated: true,
    });
    const fatRows = Array.from({ length: 4 }, (_, i) => ({ ...fat, name: `br08:fat${i}` }));
    const over = validData({ controls: fatRows, controlScan: validScan({ controlsObserved: fatRows.length, controlsEmitted: fatRows.length }), controlsTruncated: true });
    const overBytes = Buffer.byteLength(JSON.stringify({ controls: fatRows, controlScan: over.controlScan, controlsTruncated: true }));
    const bad = validateObservationData(over);
    record('O1w-oversize-rejected-with-marker', bad.some((line) => line.includes('exceeds MAX_CONTROLS_CHARS')),
      bad.find((line) => line.includes('MAX_CONTROLS_CHARS')) ?? `oversize payload accepted (${overBytes} B)`);
    // The same payload under the budget with an honest marker must still be accepted, so the
    // rule above is a budget rule and not a blanket rejection of truncated payloads.
    const small = validData({ controls: [validRow({ optionsCount: 1, optionLabels: ['one'], labelsTruncated: false })], controlsTruncated: true });
    const smallBad = validateObservationData(small);
    record('O1x-truncated-under-budget-accepted', smallBad.length === 0, smallBad.slice(0, 3).join('; ') || 'truncation marker alone is not a violation');
  }

  // O2 - canonical token codec and exactness.
  {
    const row = validRow();
    const token = encodeSum(row);
    let decoded = null;
    let error = null;
    try { decoded = decodeSum(token); } catch (e) { error = String(e.message); }
    record('O2a-roundtrip', error === null && decoded.fixed[0] === 'mlp' && decoded.fixed[3] === '5', error ?? `fixed=${decoded?.fixed.join(',')}`);
    record('O2b-label-escape-pipe', encodeSum(validRow({ optionLabels: ['a|b'] })).includes('a\\|b'), 'pipe escaped');
    record('O2c-label-escape-backslash', encodeSum(validRow({ optionLabels: ['a\\b'] })).includes('a\\\\b'), 'backslash escaped');
    // A newline must never appear as a physical line break in the token.
    const nlToken = encodeSum(validRow({ optionLabels: ['line1\nline2', 'tab\there', 'u2028\u2028x'] }));
    record('O2d-no-physical-newline', !/[\n\r\t\u2028\u2029]/.test(nlToken), 'control chars escaped');
    const nlDecoded = (() => { try { return decodeSum(nlToken); } catch (e) { return { error: String(e.message) }; } })();
    record('O2e-escape-decodes-back', nlDecoded.labels?.[0] === 'line1\nline2' && nlDecoded.labels?.[1] === 'tab\there', JSON.stringify(nlDecoded.labels ?? nlDecoded));

    // Exactness: every contract field must change the token string.
    const mutations = {
      structure: { structure: 'none', scan: 'absent', optionsCount: null, selectedState: 'unknown', selectedCount: null, optionLabels: [], labelsTruncated: false },
      multipleTrue: { multiple: true },
      multipleUnknown: { multiple: null },
      expandedTrue: { expanded: true },
      expandedUnknown: { expanded: null },
      optionsCount: { optionsCount: 4 },
      scan: { scan: 'partial', optionsCapHit: true, selectedState: 'unknown', selectedCount: null },
      optionsCapHit: { optionsCapHit: true, scan: 'partial', selectedState: 'unknown', selectedCount: null },
      selectedState: { selectedState: 'multiple', selectedCount: 2 },
      selectedCount: { selectedCount: 2 },
      activeDescendantRef: { activeDescendantRef: 'e999' },
      labelsTruncated: { labelsTruncated: false },
      optionsWithoutBackendId: { optionsWithoutBackendId: 1 },
      setSizeInAx: { setSizeInAx: 'present' },
      optionLabels: { optionLabels: ['c1-opt-a1'] },
    };
    const base = encodeSum(validRow());
    const unchanged = [];
    for (const [name, patch] of Object.entries(mutations)) {
      const next = encodeSum(validRow(patch));
      if (next === base) unchanged.push(name);
    }
    record('O2f-field-change-changes-token', unchanged.length === 0, unchanged.length ? `token unchanged for: ${unchanged.join(',')}` : `${Object.keys(mutations).length} field mutations change the token`);

    // Unknown vs false must be distinguishable (design revision 4).
    record('O2g-unknown-vs-false', encodeSum(validRow({ multiple: null })) !== encodeSum(validRow({ multiple: false })), '? vs 0 differ');
    record('O2h-expanded-unknown-vs-false', encodeSum(validRow({ expanded: null })) !== encodeSum(validRow({ expanded: false })), '? vs 0 differ');
    record('O2i-field-order', SUM_FIELDS.length === 13 && decoded?.fixed.length === 12, `SUM_FIELDS=${SUM_FIELDS.length} fixed=${decoded?.fixed.length}`);
  }

  // O3 - observation-absent gate.
  {
    const textOff = 'e101 combobox "c1" expanded=false\n  e102 option "a1"';
    record('O3a-absent-clean', observationAbsentViolations({ tabId: 1, count: 2 }, textOff).length === 0, 'no observation keys, no tokens');
    record('O3b-absent-controls', observationAbsentViolations({ controls: [] }, textOff).some((v) => v.includes('data.controls')), 'controls flagged');
    record('O3c-absent-scan', observationAbsentViolations({ controlScan: validScan() }, textOff).some((v) => v.includes('data.controlScan')), 'controlScan flagged');
    record('O3d-absent-token', observationAbsentViolations({}, 'e101 combobox sel=single/1').some((v) => v.includes('sel=')), 'sel= flagged');
    record('O3e-absent-sum', observationAbsentViolations({}, 'e101 combobox sum=mlp|0').some((v) => v.includes('sum=')), 'sum= flagged');
    record('O3f-absent-no-selected-false', !observationAbsentViolations({}, 'e102 option "a1" expanded=false').length, 'no selected=false injection flagged');
  }

  // O4 - fixture contract + deterministic armed transition (in-process HTTP, no browser).
  return { controls };
}

// ---------------------------------------------------------------------------------------
// Minimal DOM/transport stub for the REAL fixture page script. This is not a browser and not
// a product mock: it executes the exact `FIXTURE_SCRIPT` text shipped by the fixture and
// asserts the state transitions the live path depends on. It proves the page script's logic;
// it does not prove browser rendering, which stays a stated live-only limitation.
// ---------------------------------------------------------------------------------------
function runFixtureScript({ html, initialState = 1, armTo = [2, 3], selectedBefore = [false, false], selectCount = 4 }) {
  const scriptMatch = /<script>([\s\S]*?)<\/script>/.exec(html);
  if (!scriptMatch) throw new Error('fixture page has no <script> block');
  const script = scriptMatch[1];

  const nodes = new Map();
  const mkNode = (id, attrs = {}, text = '') => {
    const node = {
      id,
      textContent: text,
      style: {},
      attributes: { ...attrs },
      getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null; },
      setAttribute(name, value) { this.attributes[name] = String(value); },
      removeAttribute(name) { delete this.attributes[name]; },
    };
    nodes.set(id, node);
    return node;
  };
  const marker = mkNode('ctl-state', {}, `state=${initialState}`);
  const o1 = mkNode('c4-o1', { 'aria-selected': 'true' }, 'c4-opt-1-selected');
  const o3 = mkNode('c4-o3', {}, 'c4-opt-3');
  const combobox = mkNode('c4', { 'aria-expanded': 'true' });
  const list = mkNode('c4-list', {});
  const options = Array.from({ length: selectCount }, (_, i) => ({ selected: selectedBefore[i] === true }));
  const select = mkNode('c2', {});
  select.options = options;

  const timers = [];
  const state = { value: initialState };
  const document = { getElementById: (id) => nodes.get(id) ?? null };
  const sandbox = {
    document,
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
    fetch: async (url) => ({
      json: async () => ({ state: state.value, url }),
    }),
    console,
  };
  runInNewContext(script, sandbox, { timeout: 2000 });

  const drain = async () => {
    // The page script chains fetch().then(...).then(...).then(setTimeout). A bare timer shift
    // never reaches `apply()` because the promise chain has not settled yet, so each round
    // flushes microtasks FIRST and then runs the timers that became due.
    for (let round = 0; round < 12; round += 1) {
      for (let i = 0; i < 12; i += 1) await Promise.resolve();
      if (!timers.length) {
        if (round > 1) break;
        continue;
      }
      const fn = timers.shift();
      fn();
    }
  };

  return {
    nodes,
    async arm(next) { state.value = next; await drain(); },
    async settle() { await drain(); },
    snapshot() {
      return {
        marker: marker.textContent,
        o1: { text: o1.textContent, selected: o1.attributes['aria-selected'] ?? null },
        o3: { text: o3.textContent, selected: o3.attributes['aria-selected'] ?? null },
        expanded: combobox.attributes['aria-expanded'] ?? null,
        listDisplay: list.style.display ?? null,
        selectSelected: options.map((o) => o.selected),
      };
    },
  };
}

async function fixtureControls() {
  const controls = [];
  const record = (id, ok, detail) => controls.push({ id, ok, detail });
  const state = { value: 1, armedAt: null };
  const fixtureRegistry = createOwnedRegistry();
  const server = await createFixtureServer(state, fixtureRegistry);
  try {
    record('O4-pre-registered-before-listen',
      fixtureRegistry.entries.length === 1 && fixtureRegistry.entries[0].kind === 'fixture-server',
      `registry entries at listen time=${fixtureRegistry.entries.length}`);
    const port = server.address().port;
    const base = `http://127.0.0.1:${port}`;

    // Each page is fetched and checked against ITS OWN required markers. A page whose case
    // markers are missing cannot be used to prove that case, so the control fails loudly.
    const served = {};
    const pageProblems = [];
    for (const [key, page] of Object.entries(FIXTURE_PAGES)) {
      const html = await fetchText(`${base}/page/${key}`, 10_000, `fixture-${key}`);
      served[key] = html;
      const missing = page.required.filter((needle) => !html.includes(needle));
      if (missing.length) pageProblems.push(`${key}: ${missing.join(',')}`);
      if (html.includes('/__ctl/state') === false) pageProblems.push(`${key}: no control endpoint in page script`);
    }
    record('O4a-fixture-required-cases', pageProblems.length === 0,
      pageProblems.length ? pageProblems.join(' | ') : `${Object.keys(FIXTURE_PAGES).length} isolated pages with their own markers`);
    record('O4b-fixture-pages-isolated',
      new Set(Object.values(served).map((html) => sha256(html))).size === Object.keys(FIXTURE_PAGES).length,
      'every page is a distinct document');
    const unknownPage = await fetchBounded(`${base}/page/not-a-case`, { ms: 10_000, label: 'fixture-unknown', readBody: false })
      .then((r) => r.status).catch(() => 0);
    record('O4b2-unknown-page-404', unknownPage === 404, `status=${unknownPage}`);
    // The expanded page is the default /fixture target used by the live path.
    const defaultHtml = await fetchText(`${base}/fixture`, 10_000, 'fixture-default');
    record('O4b3-default-fixture-is-expanded', defaultHtml === served.expanded, 'default route serves the expanded-combobox page');
    record('O4b4-prefix-budget-small-pages',
      Object.values(FIXTURE_PAGES).every((page) => page.controls <= 2),
      `max controls per page=${Math.max(...Object.values(FIXTURE_PAGES).map((p) => p.controls))} (4096 B prefix budget cannot drop a needed row)`);

    const initial = await fetchJson(`${base}/__ctl/state`, 10_000, 'ctl-state');
    record('O4c-fixture-initial-state', initial.state === 1, `state=${initial.state}`);
    const arm2 = await fetchJson(`${base}/__ctl/arm?state=2`, 10_000, 'ctl-arm-2');
    const after2 = await fetchJson(`${base}/__ctl/state`, 10_000, 'ctl-state-2');
    record('O4d-arm-state-2', arm2.armed === 2 && after2.state === 2, `armed=${arm2.armed} now=${after2.state}`);
    const arm3 = await fetchJson(`${base}/__ctl/arm?state=3`, 10_000, 'ctl-arm-3');
    record('O4e-arm-state-3', arm3.armed === 3, `armed=${arm3.armed}`);
    const bad = await fetchBounded(`${base}/__ctl/arm?state=9`, { ms: 10_000, label: 'ctl-arm-bad', readBody: false })
      .then((r) => r.status).catch(() => 0);
    record('O4f-arm-rejects-unknown', bad === 400, `status=${bad}`);

    // O4h - the REAL page script, executed under a stub DOM, must apply the armed transitions
    // to the nodes and text the live assertions read. This replaces the previous hardcoded
    // `true`; the remaining gap (browser rendering/AX exposure) is named, not assumed.
    {
      const page = FIXTURE_PAGES.expanded.html;
      const run = runFixtureScript({ html: page, initialState: 1, selectedBefore: [true, true, false, false] });
      await run.settle();
      const s0 = run.snapshot();
      await run.arm(2);
      const s2 = run.snapshot();
      await run.arm(3);
      const s3 = run.snapshot();
      record('O4h-page-script-applies-state-2',
        s0.marker === 'state=1' && s2.marker === 'state=2'
          && s2.o1.text === 'c4-opt-1-renamed' && s2.o1.selected === null
          && s2.o3.selected === 'true'
          && JSON.stringify(s2.selectSelected) === JSON.stringify([true, false, false, false]),
        `marker=${s2.marker} o1=${JSON.stringify(s2.o1)} o3=${JSON.stringify(s2.o3)} select=${JSON.stringify(s2.selectSelected)}`);
      record('O4h2-page-script-applies-state-3',
        s3.marker === 'state=3' && s3.expanded === 'false' && s3.listDisplay === 'none'
          && s3.o1.text === 'c4-opt-1-renamed'
          && JSON.stringify(s3.selectSelected) === JSON.stringify([true, true, false, false]),
        `expanded=${s3.expanded} display=${s3.listDisplay} select=${JSON.stringify(s3.selectSelected)}`);
      record('O4h3-page-script-never-self-advances',
        s0.marker === 'state=1' && s0.expanded === 'true' && s0.o1.text === 'c4-opt-1-selected' && s0.o1.selected === 'true',
        `baseline=${JSON.stringify(s0)}`);
      // Re-arming the SAME state is a no-op, so state cannot drift from a repeated poll.
      const again = runFixtureScript({ html: page, initialState: 3 });
      await again.arm(3);
      record('O4h4-same-state-is-idempotent', again.snapshot().marker === 'state=3', 'repeat arm of the active state kept the state');
    }
  } finally {
    server.closeAllConnections?.();
    await new Promise((done) => server.close(() => done()));
  }
  return controls;
}

async function deadlineControls() {
  const controls = [];
  const record = (id, ok, detail) => controls.push({ id, ok, detail });

  // O5 - deadline actually cancels owned work.
  {
    let cancelled = false;
    const never = new Promise(() => {});
    const started = Date.now();
    let code = null;
    try {
      await withDeadline(never, 40, 'owned-never', () => { cancelled = true; });
    } catch (error) {
      code = error.code;
    }
    const elapsed = Date.now() - started;
    record('O5a-deadline-rejects', code === 'E_DEADLINE_EXCEEDED', `code=${code}`);
    record('O5b-deadline-cancels-owner', cancelled === true, 'onCancel invoked');
    record('O5c-deadline-bounded', elapsed < 2000, `elapsed=${elapsed}ms`);

    let resolved = false;
    try {
      await withDeadline(Promise.resolve('ok'), 5000, 'fast', () => { cancelled = true; });
      resolved = true;
    } catch { /* deadline must not fire early */ }
    record('O5d-no-early-deadline', resolved === true, 'fast promise resolves before its deadline');
  }

  // O6 - owned registry: reverse release, failure collected, outstanding reported.
  {
    const order = [];
    const registry = createOwnedRegistry();
    registry.own('first', 'a', async () => order.push('first'));
    registry.own('second', 'b', async () => order.push('second'));
    registry.own('broken', 'c', async () => { throw new Error('release-failed'); });
    const failures = await registry.releaseAll();
    record('O6a-reverse-order', order.join(',') === 'second,first', `order=${order.join(',')}`);
    record('O6b-failure-collected', failures.length === 1 && failures[0].kind === 'broken', JSON.stringify(failures));
    // A failed release must remain OUTSTANDING: reporting it cleared would be a fabricated
    // clean teardown, which is the exact failure mode this harness must not hide.
    record('O6c-failed-release-stays-outstanding',
      registry.outstanding().length === 1 && registry.outstanding()[0].kind === 'broken',
      `outstanding=${registry.outstanding().map((e) => e.kind).join(',')}`);
    record('O6d-entries-registered-at-allocate', registry.entries.length === 3 && registry.entries.every((e) => typeof e.at === 'string'), 'all allocations timestamped');
  }

  // O7 - containment guard rejects paths outside the owned temp prefix.
  {
    const good = join(tmpdir(), 'br08-acc-selftest-abc');
    record('O7a-accepts-owned-path', containedScratchPath(good, 'br08-acc-selftest-') === true, good);
    record('O7b-rejects-foreign-prefix', containedScratchPath(join(tmpdir(), 'other-abc'), 'br08-acc-selftest-') === false, 'foreign prefix rejected');
    record('O7c-rejects-outside-temp', containedScratchPath(join(dirname(tmpdir()), 'escape-dir'), 'br08-acc-') === false, 'outside temp rejected');
    // ACTUAL traversal: a candidate that resolves ABOVE the temp root while carrying the owned
    // basename prefix must be rejected. (The previous case only proved a basename mismatch.)
    const traversal = join(tmpdir(), 'br08-acc-selftest-x', '..', '..', '..', 'br08-acc-selftest-escape');
    record('O7d-rejects-real-traversal',
      containedScratchPath(traversal, 'br08-acc-selftest-') === false
        && basename(resolve(traversal)).startsWith('br08-acc-selftest-')
        && !resolve(traversal).startsWith(resolve(tmpdir()) + sep),
      `resolved=${resolve(traversal)}`);
    // A sibling directory inside temp whose NAME starts with the prefix is accepted; a directory
    // one level ABOVE tmp is not, even with a matching basename.
    record('O7e-prefix-is-not-containment',
      containedScratchPath(join(dirname(tmpdir()), 'br08-acc-selftest-sibling'), 'br08-acc-selftest-') === false,
      'matching basename above temp is rejected');
  }

  // O8 - per-run evidence naming never collides and never overwrites.
  {
    const a = join(OUT_DIR, `br08-acc-${randomBytes(4).toString('hex')}.json`);
    const b = join(OUT_DIR, `br08-acc-${randomBytes(4).toString('hex')}.json`);
    record('O8a-unique-run-names', a !== b, `${basename(a)} != ${basename(b)}`);
    record('O8b-current-run-name', basename(OUT_JSON) === `${RUN_TAG}.json` && basename(OUT_LOG) === `${RUN_TAG}.log`,
      `${basename(OUT_JSON)} / ${basename(OUT_LOG)}`);
    // O8c - ACTUAL refusal, not a "file does not exist yet" claim. A second create with the same
    // name must throw EEXIST and the first content must survive byte-for-byte.
    const dir = mkdtempSync(join(tmpdir(), 'br08-acc-selftest-'));
    try {
      const probe = join(dir, 'evidence.json');
      const first = writeFileSync(probe, '{"first":true}\n', { flag: 'wx' });
      let code = null;
      try { writeFileSync(probe, '{"second":true}\n', { flag: 'wx' }); } catch (error) { code = error?.code ?? String(error?.message ?? error); }
      const after = readFileSync(probe, 'utf8');
      record('O8c-refuses-overwrite', code === 'EEXIST' && after === '{"first":true}\n',
        `code=${code} preserved=${after === '{"first":true}\n'}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // O9 - SETUP-FAILURE PATHS (root review items). Each proves the failure is bounded,
  //      registered and observable, not merely "handled by a catch".
  //
  // O9a - HTTP connect/body hang must be aborted by the deadline. A server that accepts
  //       and never writes would previously pin the harness on fetch() forever.
  {
    const blackhole = createServer(() => { /* accept, never respond */ });
    const registry = createOwnedRegistry();
    registry.own('blackhole', blackhole, async () => {
      blackhole.closeAllConnections?.();
      await new Promise((done) => blackhole.close(() => done()));
    });
    await new Promise((resolveListen) => blackhole.listen(0, '127.0.0.1', resolveListen));
    const port = blackhole.address().port;
    const started = Date.now();
    let message = null;
    try {
      await fetchText(`http://127.0.0.1:${port}/hang`, 150, 'blackhole');
    } catch (error) {
      message = String(error?.message ?? error);
    }
    const elapsed = Date.now() - started;
    record('O9a-fetch-deadline-aborts-hang', /exceeded 150ms/.test(message ?? '') && elapsed < 3000,
      `message=${message} elapsed=${elapsed}ms`);
    const released = await registry.releaseAll();
    record('O9b-blackhole-released', released.length === 0 && registry.outstanding().length === 0,
      `failures=${JSON.stringify(released)}`);
  }

  // O9c - a transport abort is reported as a deadline, never as an HTTP status.
  {
    const controllerless = await fetchBounded('http://127.0.0.1:1/never-listens', { ms: 300, label: 'refused', readBody: false })
      .then(() => 'resolved').catch((error) => String(error?.message ?? error));
    record('O9c-connect-error-classified', /refused|ECONNREFUSED|fetch failed|deadline|exceeded/i.test(controllerless),
      `outcome=${controllerless}`);
  }

  // O9d - fixture server is registered BEFORE listen; a listen failure still has an owned handle.
  {
    const registry = createOwnedRegistry();
    const occupied = createServer(() => {});
    await new Promise((resolveListen) => occupied.listen(0, '127.0.0.1', resolveListen));
    const busyPort = occupied.address().port;
    const doomed = createServer(() => {});
    let entryExistsBeforeListen = false;
    registry.own('fixture-server', doomed, async () => { doomed.closeAllConnections?.(); await new Promise((done) => doomed.close(() => done())); });
    entryExistsBeforeListen = registry.entries.length === 1;
    const listenError = await new Promise((resolveListen) => {
      doomed.once('error', (error) => resolveListen(String(error?.code ?? error?.message ?? error)));
      doomed.listen(busyPort, '127.0.0.1', () => resolveListen(null));
    });
    const failures = await registry.releaseAll();
    record('O9d-listen-failure-registered', entryExistsBeforeListen === true && listenError === 'EADDRINUSE' && failures.length === 0,
      `registered=${entryExistsBeforeListen} listen=${listenError} releaseFailures=${failures.length}`);
    occupied.closeAllConnections?.();
    await new Promise((done) => occupied.close(() => done()));
  }

  // O10 - STARTUP ACCOUNTING: a mocked spawn that fails immediately after allocation must
  //       still report startupCount===1 and complete a bounded owned teardown. NO real Chrome.
  {
    const registry = createOwnedRegistry();
    const ctx = createLiveContext();
    const events = { spawned: 0 };

    const makeMockChild = () => {
      const child = new EventEmitter();
      child.pid = 424242;          // owned-looking pid, never a real process
      child.exitCode = null;
      child.signalCode = null;
      child.kill = (signal) => {
        if (child.exitCode !== null) return false;
        child.exitCode = 0;
        child.signalCode = signal ?? null;
        setImmediate(() => child.emit('exit', 0, signal ?? null));
        return true;
      };
      child.stderr = new EventEmitter();
      child.stdout = new EventEmitter();
      // Deterministic "spawn failed" signal, delivered without any real process.
      setImmediate(() => { child.exitCode = 1; child.emit('exit', 1, null); });
      return child;
    };

    const spawnFn = () => { events.spawned += 1; return makeMockChild(); };
    const chromePathFn = () => 'mock-chrome-never-spawned';

    let reason = null;
    try {
      const out = await liveSession({
        artifact: { zip: 'mock.zip', sha256: 'mock' },
        registry,
        deadlineAt: Date.now() + 5_000,
        ctx,
        record: () => {},
        spawnFn,
        chromePathFn,
        // Skip the real unpack+npm stages: this control asserts startup accounting, and a
        // missing artifact must not be the reason the spawn site is never reached.
        prepareFn: async () => ({ ok: true }),
      });
      reason = out?.reason ?? null;
    } catch (error) {
      reason = `threw:${String(error?.message ?? error)}`;
    }

    const teardown = await teardownLive({}, registry);
    record('O10a-startup-counted-at-allocation', ctx.startupCount === 1,
      `startupCount=${ctx.startupCount} spawned=${events.spawned}`);
    record('O10b-failure-reported', reason !== null, `reason=${reason}`);
    record('O10c-owned-child-released', registry.outstanding().length === 0,
      `outstanding=${registry.outstanding().map((e) => e.kind).join(',') || 'none'}`);
    record('O10d-teardown-bounded', teardown.failures.length === 0,
      `failures=${JSON.stringify(teardown.failures)}`);
    record('O10e-no-real-chrome', events.spawned === 1 && ctx.startups.every((s) => s.exe === 'mock-chrome-never-spawned'),
      `spawned=${events.spawned} exe=${ctx.startups.map((s) => s.exe).join(',')}`);
    record('O10f-startup-survives-throw', ctx.summary().startupCount === 1, JSON.stringify(ctx.summary().startups));
  }

  // O11 - case-id invariants: an empty/partial/duplicated/extra case list can never be a pass.
  // `missing`, `empty`, `duplicate` and `unknown-required` are all distinct rejections here; a
  // weak `extra.includes` check alone would not prove the evaluator refuses a run.
  {
    const full = REQUIRED_LIVE_CASES.map((id) => ({ id, ok: true }));
    const empty = evaluateLiveCases([]);
    const partial = evaluateLiveCases(full.slice(0, 5));
    const failing = evaluateLiveCases(full.map((c) => (c.id === 'A2' ? { ...c, ok: false } : c)));
    const dupes = evaluateLiveCases([...full, full[0]]);
    const unknown = evaluateLiveCases([...full, { id: 'NOT_A_REAL_CASE', ok: true }]);
    // Unknown id REPLACING a required one: must report BOTH the extra and the missing id, and
    // must not pass by count coincidence.
    const swapped = evaluateLiveCases([...full.slice(1), { id: 'NOT_A_REAL_CASE', ok: true }]);
    record('O11a-full-set-passes', evaluateLiveCases(full).ok === true, `total=${evaluateLiveCases(full).total}`);
    record('O11b-empty-cannot-pass', empty.ok === false && empty.total === 0 && empty.missing.length === REQUIRED_LIVE_CASES.length,
      `missing=${empty.missing.length}`);
    record('O11c-partial-cannot-pass', partial.ok === false && partial.missing.length === REQUIRED_LIVE_CASES.length - 5,
      `missing=${partial.missing.length}`);
    record('O11d-failed-case-cannot-pass', failing.ok === false && failing.failed.includes('A2'), `failed=${failing.failed.join(',')}`);
    record('O11e-duplicates-cannot-pass', dupes.ok === false && dupes.duplicates === 1, `duplicates=${dupes.duplicates}`);
    record('O11f-unknown-case-cannot-pass', unknown.ok === false && unknown.extra.includes('NOT_A_REAL_CASE'),
      `ok=${unknown.ok} extra=${unknown.extra.join(',')}`);
    record('O11f2-swapped-id-cannot-pass',
      swapped.ok === false && swapped.missing.length === 1 && swapped.extra.length === 1,
      `missing=${swapped.missing.join(',')} extra=${swapped.extra.join(',')}`);
    record('O11g-required-set-valid',
      REQUIRED_LIVE_CASES.length >= 20
        && new Set(REQUIRED_LIVE_CASES).size === REQUIRED_LIVE_CASES.length
        && REQUIRED_LIVE_CASES.every((id) => !UNEXECUTED_DESIGN_CASES.includes(id)),
      `required=${REQUIRED_LIVE_CASES.length} unexecuted=${UNEXECUTED_DESIGN_CASES.length} disjoint`);
    // Shape-invalid lists: a non-array and objects without an `ok:true` cannot pass.
    record('O11h-nonarray-cannot-pass', evaluateLiveCases(null).ok === false && evaluateLiveCases('nope').ok === false,
      'non-array input rejected');
    record('O11i-implicit-pass-cannot-pass',
      evaluateLiveCases(REQUIRED_LIVE_CASES.map((id) => ({ id }))).ok === false,
      'a case without ok:true counts as failed');
  }

  // O12 - LIVE PRECONDITIONS against the REAL production manifest shape, offline, with a
  // temporary owned artifact so no real lane is mutated. Every refusal path is exercised and
  // the one accepting path must require the root-supplied expected hash.
  {
    const dir = mkdtempSync(join(tmpdir(), 'br08-acc-preflight-'));
    try {
      const zipName = 'opencode-browser-control-v9.9.9.zip';
      const zipBytes = Buffer.from('PK\u0003\u0004 fake-but-stable-artifact-bytes');
      const zipSha = sha256(zipBytes);
      const zipPath = join(dir, zipName);
      writeFileSync(zipPath, zipBytes);
      const goodManifest = {
        schemaVersion: 1,
        name: 'opencode-browser-control',
        version: '9.9.9',
        zip: zipName,
        bytes: zipBytes.length,
        sha256: zipSha,
        source: {
          commit: '0123456789abcdef0123456789abcdef01234567',
          dirty: false,
          treeSha256: 'a'.repeat(64),
        },
      };
      const manifestPath = join(dir, 'release-manifest.json');
      const writeManifest = (value) => writeFileSync(manifestPath, `${JSON.stringify(value, null, 2)}\n`);
      // The O12 controls isolate the ARTIFACT gates. Design/probe hashes are real inputs and are
      // asserted separately (O12b2), so passing them explicitly keeps this block focused.
      const pre = (expectedSha) => livePreconditions({
        manifestPath,
        artifactDir: dir,
        expectedSha,
        harnessExpected: sha256File(HERE),
        designSha: DESIGN_SHA_EXPECTED,
        probeSha: PROBE_SHA_EXPECTED,
        requireRun: false,
      });

      writeManifest(goodManifest);
      const accepted = pre(zipSha);
      record('O12a-clean-manifest-accepted', accepted.blocked.length === 0
        && accepted.artifact?.bytes === zipBytes.length
        && accepted.artifact?.sha256 === zipSha
        && accepted.artifact?.source?.dirty === false
        && accepted.artifact?.expectedSha256 === zipSha,
        { blocked: accepted.blocked, bytes: accepted.artifact?.bytes ?? null, sha: accepted.artifact?.sha256 ?? null });
      // The historical executed probe must NOT be a prerequisite, and the design/probe gates
      // must still be green for the accepting path above to be meaningful.
      record('O12b-historical-probe-not-required', accepted.blocked.every((b) => !b.includes('probe_executed')),
        `blocked=${accepted.blocked.join(',') || 'none'}`);
      // The REAL design/probe files are checked here: the current working design hash is not the
      // last accepted one (architect amendment in flight), so this records the honest gate state
      // instead of pinning a hash nobody supplied.
      const realGate = livePreconditions({ requireRun: false });
      const realDesignSha = sha256File(DESIGN_DOC);
      const designGateHonest = realGate.blocked.includes('design_hash_changed')
        ? realDesignSha !== DESIGN_SHA_EXPECTED
        : realDesignSha === DESIGN_SHA_EXPECTED;
      record('O12b2-design-gate-uses-supplied-hash', designGateHonest,
        { designSha: realDesignSha, expected: DESIGN_SHA_EXPECTED, blocked: realGate.blocked });

      record('O12c-absent-expected-hash-refused', pre('').blocked.includes('expected_artifact_sha_absent_or_malformed'),
        pre('').blocked.join(','));
      record('O12d-malformed-expected-hash-refused', pre('not-a-sha').blocked.includes('expected_artifact_sha_absent_or_malformed'),
        pre('not-a-sha').blocked.join(','));
      record('O12e-wrong-expected-hash-refused', pre('b'.repeat(64)).blocked.includes('artifact_expected_sha_mismatch'),
        pre('b'.repeat(64)).blocked.join(','));

      writeManifest({ ...goodManifest, sha256: 'c'.repeat(64) });
      const shaMismatch = pre(zipSha);
      record('O12f-manifest-sha-mismatch-refused',
        shaMismatch.blocked.includes('artifact_sha_mismatch') && !shaMismatch.blocked.includes('artifact_expected_sha_mismatch'),
        shaMismatch.blocked.join(','));

      writeManifest({ ...goodManifest, bytes: zipBytes.length + 1 });
      record('O12g-bytes-mismatch-refused', pre(zipSha).blocked.some((b) => b.startsWith('artifact_bytes_mismatch')),
        pre(zipSha).blocked.join(','));

      writeManifest({ ...goodManifest, source: { ...goodManifest.source, dirty: true } });
      record('O12h-dirty-source-refused', pre(zipSha).blocked.includes('artifact_source_dirty'),
        pre(zipSha).blocked.join(','));

      writeManifest({ ...goodManifest, source: { ...goodManifest.source, commit: 'not-a-commit' } });
      record('O12i-bad-commit-refused', pre(zipSha).blocked.includes('artifact_source_commit_invalid'),
        pre(zipSha).blocked.join(','));

      writeManifest({ ...goodManifest, source: { ...goodManifest.source, treeSha256: 'short' } });
      record('O12j-bad-tree-refused', pre(zipSha).blocked.includes('artifact_source_tree_invalid'),
        pre(zipSha).blocked.join(','));

      writeManifest({ ...goodManifest, source: undefined });
      record('O12k-absent-source-refused', pre(zipSha).blocked.includes('artifact_source_absent'),
        pre(zipSha).blocked.join(','));

      writeManifest({ ...goodManifest, zip: '../escape.zip' });
      record('O12l-traversal-zip-refused',
        pre(zipSha).blocked.includes('artifact_zip_name_not_canonical'),
        pre(zipSha).blocked.join(','));
      writeManifest({ ...goodManifest, zip: 'C:/absolute/path.zip' });
      record('O12l2-absolute-zip-refused', pre(zipSha).blocked.includes('artifact_zip_name_not_canonical'),
        pre(zipSha).blocked.join(','));

      writeManifest({ ...goodManifest, zip: 'missing.zip' });
      record('O12m-missing-zip-refused', pre(zipSha).blocked.includes('artifact_zip_absent'),
        pre(zipSha).blocked.join(','));

      writeManifest(goodManifest);
      writeFileSync(manifestPath, '{ not json');
      record('O12n-unreadable-manifest-refused', pre(zipSha).blocked.some((b) => b.startsWith('artifact_manifest_unreadable')),
        pre(zipSha).blocked.join(','));
      // No manifest at all, and no acceptance-by-absence.
      rmSync(manifestPath, { force: true });
      record('O12o-absent-manifest-refused', pre(zipSha).blocked.includes('artifact_manifest_absent'),
        pre(zipSha).blocked.join(','));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // O12p - ARTIFACT LANE SELECTION. The default lane must be THIS worktree's `dist/`, never the
  // PRE-FEATURE sibling crawl lane: pointing at that baseline would accept an artifact built
  // before this feature existed. A root-supplied `BR08_ARTIFACT_DIR` overrides it read-only (the
  // baseline is never overwritten). Pure function, no filesystem access, both branches falsified.
  {
    const fakeRoot = join('C:', 'work', 'browser-controls');
    const defaultLane = resolveArtifactDir({ env: {}, root: fakeRoot });
    record('O12p-default-lane-is-worktree-dist',
      defaultLane === resolve(fakeRoot, 'dist')
        && defaultLane.includes(join('work', 'browser-controls', 'dist'))
        && !defaultLane.includes('browser-crawl-20261110'),
      { defaultLane });

    const overrideLane = resolveArtifactDir({ env: { BR08_ARTIFACT_DIR: 'C:/candidate/dist' }, root: fakeRoot });
    record('O12p2-env-override-wins',
      overrideLane === resolve('C:/candidate/dist'),
      { overrideLane });

    // Blank/whitespace env is not an override; it must fall back to the default lane rather than
    // resolving to the process CWD (which could point anywhere).
    const blankLane = resolveArtifactDir({ env: { BR08_ARTIFACT_DIR: '   ' }, root: fakeRoot });
    record('O12p3-blank-override-falls-back',
      blankLane === defaultLane,
      { blankLane, defaultLane });
  }

  // O13 - npm CLI resolution (defect: require.resolve('npm/bin/npm-cli.js') throws
  // MODULE_NOT_FOUND on a real Node install). The real resolver must find the executable-
  // adjacent CLI on this machine, and the injected variants must fail closed.
  {
    const resolved = resolveNpmCli();
    record('O13a-real-npm-cli-resolves', typeof resolved === 'string' && existsSync(resolved) && /npm-cli\.js$/.test(resolved),
      `resolved=${resolved}`);
    const viaEnv = resolveNpmCli({ execPath: 'C:/nope/node.exe', env: { npm_execpath: 'C:/npm/npm-cli.js' }, exists: (candidate) => candidate === 'C:/npm/npm-cli.js' });
    record('O13b-env-execpath-preferred', viaEnv === 'C:/npm/npm-cli.js', `resolved=${viaEnv}`);
    const adjacent = resolveNpmCli({
      execPath: join('C:', 'nodejs', 'node.exe'),
      env: {},
      exists: (candidate) => candidate.endsWith(join('node_modules', 'npm', 'bin', 'npm-cli.js')),
    });
    record('O13c-adjacent-fallback', typeof adjacent === 'string' && adjacent.includes(join('node_modules', 'npm', 'bin', 'npm-cli.js')),
      `resolved=${adjacent}`);
    record('O13d-fails-closed', resolveNpmCli({ execPath: 'C:/nope/node.exe', env: {}, exists: () => false }) === null,
      'no candidate -> null, so the install child is never spawned');
    // A shell wrapper is never accepted as the CLI; resolution falls to the executable-adjacent
    // candidates (and to null when those are absent).
    const cmdEnv = resolveNpmCli({
      execPath: join('C:', 'nodejs', 'node.exe'),
      env: { npm_execpath: 'C:/npm/npm.cmd' },
      exists: (candidate) => candidate.endsWith(join('node_modules', 'npm', 'bin', 'npm-cli.js')),
    });
    record('O13e-env-non-js-rejected',
      cmdEnv !== 'C:/npm/npm.cmd' && typeof cmdEnv === 'string' && cmdEnv.endsWith('npm-cli.js')
        && resolveNpmCli({ execPath: 'C:/nope/node.exe', env: { npm_execpath: 'C:/npm/npm.cmd' }, exists: (candidate) => candidate === 'C:/npm/npm.cmd' }) === null,
      `resolved=${cmdEnv}`);
  }

  // O14 - SETTLEMENT SEMANTICS (Windows lifecycle boundary): a child can be settled with
  // `exitCode === null` AND `signalCode === 'SIGTERM'`. An exit event already observed must not
  // be awaited again. Kill-only is never settlement.
  {
    const mk = ({ exitCode = null, signalCode = null, emitExit = null }) => {
      const child = new EventEmitter();
      child.pid = 424243;
      child.exitCode = exitCode;
      child.signalCode = signalCode;
      child.kill = () => true;
      if (emitExit) setImmediate(() => { child.exitCode = emitExit.code ?? child.exitCode; child.signalCode = emitExit.signal ?? child.signalCode; child.emit('exit', emitExit.code ?? null, emitExit.signal ?? null); });
      return child;
    };
    const signalled = await awaitChildSettled(mk({ signalCode: 'SIGTERM' }), 500, 'O14-already-signalled');
    record('O14a-signal-only-is-settled',
      signalled.settled === true && signalled.source === 'signalCode_set' && signalled.signal === 'SIGTERM',
      signalled);
    const codeSet = await awaitChildSettled(mk({ exitCode: 0 }), 500, 'O14-already-exited');
    record('O14b-code-only-is-settled', codeSet.settled === true && codeSet.source === 'exitCode_set', codeSet);
    const evented = await awaitChildSettled(mk({ emitExit: { code: 0 } }), 500, 'O14-event');
    record('O14c-exit-event-is-settled', evented.settled === true && evented.source === 'exit_event', evented);
    const never = await awaitChildSettled(mk({}), 60, 'O14-never');
    record('O14d-no-settlement-without-event', never.settled === false && never.source === 'timeout', never);
    record('O14e-no-child-is-not-settled', (await awaitChildSettled(null, 100, 'O14-null')).settled === false, 'null child');
    // The already-observed exit is NOT awaited a second time: this must resolve immediately,
    // not consume the full bound.
    const started = Date.now();
    await awaitChildSettled(mk({ exitCode: 3 }), 30_000, 'O14-fast');
    record('O14f-already-observed-exit-does-not-rewait', Date.now() - started < 1000, `elapsed=${Date.now() - started}ms`);
    // pidIsGone is an exact-own-PID probe and never a sweep.
    record('O14g-pid-probe-exact', pidIsGone(process.pid) === false && pidIsGone(0) === null && pidIsGone(null) === null,
      `self=${pidIsGone(process.pid)} zero=${pidIsGone(0)}`);
  }

  // O15 - teardown ownership. Three offline paths with mock children only:
  //   a) Browser.close is dispatched from an OPEN socket and the ACK is recorded separately.
  //   b) A closed socket must NOT report browserCloseSent=true (no fabricated dispatch).
  //   c) A pre-spawn failure with an owned npm child must still remove the work dir once that
  //      npm child settled, and must NOT remove it while the npm child is unsettled.
  {
    const makeSession = ({ readyState, sendImpl }) => {
      const socket = { readyState };
      const conn = {
        socket,
        pendingCount: () => 0,
        send: sendImpl ?? (async () => ({ ok: true })),
      };
      return { browserConn: conn };
    };
    const emptyRegistry = () => createOwnedRegistry();

    // a) open socket, send resolves
    {
      const registry = emptyRegistry();
      const session = makeSession({ readyState: 1 });
      const teardown = await teardownLive(session, registry);
      record('O15a-close-dispatched-from-open-socket',
        teardown.observed.browserCloseSent === true && teardown.observed.browserCloseAcked === true
          && teardown.observed.socketsWereOpenAtBrowserClose === true,
        teardown.observed);
    }
    // b) socket already closed: no dispatch, no fabricated ACK
    {
      const registry = emptyRegistry();
      let sendCalls = 0;
      const session = makeSession({ readyState: 3, sendImpl: async () => { sendCalls += 1; return { ok: true }; } });
      const teardown = await teardownLive(session, registry);
      record('O15b-closed-socket-no-fake-dispatch',
        teardown.observed.browserCloseSent === false && teardown.observed.browserCloseAcked === false
          && teardown.observed.browserCloseSkippedReason === 'socket_not_open' && sendCalls === 0,
        { ...teardown.observed, sendCalls });
    }
    // b2) send throws before leaving the socket -> not sent
    {
      const registry = emptyRegistry();
      const session = makeSession({ readyState: 1, sendImpl: () => { throw new Error('ws_send_failed'); } });
      const teardown = await teardownLive(session, registry);
      record('O15b2-failed-dispatch-not-sent',
        teardown.observed.browserCloseSent === false && teardown.observed.browserCloseSkippedReason === 'dispatch_failed',
        teardown.observed);
    }
    // b3) sent but ACK never arrives -> sent stays true, acked stays false, no hang
    {
      const registry = emptyRegistry();
      const session = makeSession({ readyState: 1, sendImpl: () => new Promise(() => {}) });
      const started = Date.now();
      const teardown = await teardownLive(session, registry);
      record('O15b3-sent-without-ack-is-recorded-honestly',
        teardown.observed.browserCloseSent === true && teardown.observed.browserCloseAcked === false
          && Date.now() - started < 30_000,
        { sent: teardown.observed.browserCloseSent, acked: teardown.observed.browserCloseAcked, elapsed: Date.now() - started });
    }
    // c) work dir lifetime with an npm child and no Chrome child
    {
      // `settledAtOnce` gives the receipt immediately. `stubborn` ignores kill so settlement can
      // never be claimed: that must WITHHOLD the work dir instead of removing it.
      const mkNpm = ({ settledAtOnce = false, stubborn = false } = {}) => {
        const child = new EventEmitter();
        child.pid = null;
        child.exitCode = settledAtOnce ? 0 : null;
        child.signalCode = null;
        child.kill = () => {
          if (stubborn) return true;
          child.exitCode = 0;
          setImmediate(() => child.emit('exit', 0, null));
          return true;
        };
        return child;
      };
      const settleRegistry = (child) => {
        const registry = emptyRegistry();
        const dir = mkdtempSync(join(tmpdir(), 'br08-acc-'));
        registry.own('work-dir', dir, null);
        registry.own('npm-ci', child, () => {});
        return { registry, dir };
      };
      const settledCase = settleRegistry(mkNpm({ settledAtOnce: true }));
      const settledTeardown = await teardownLive({}, settledCase.registry);
      record('O15c-pre-spawn-failure-removes-owned-workdir',
        settledTeardown.observed.profileRemoved === true && settledTeardown.observed.pidSettlementNotApplicable === true
          && settledTeardown.failures.length === 0 && existsSync(settledCase.dir) === false,
        { observed: settledTeardown.observed, failures: settledTeardown.failures });

      const unsettledCase = settleRegistry(mkNpm({ stubborn: true }));
      const unsettledTeardown = await teardownLive({}, unsettledCase.registry, { settleMs: 60, killMs: 60 });
      record('O15d-unsettled-npm-withholds-workdir',
        unsettledTeardown.observed.profileRemovalWithheld === true
          && unsettledTeardown.failures.some((f) => f.kind === 'work-dir')
          && unsettledTeardown.failures.some((f) => f.kind === 'npm-ci')
          && existsSync(unsettledCase.dir) === true,
        { observed: unsettledTeardown.observed, failures: unsettledTeardown.failures });
      // The directory is owned by this control and removed here; the harness itself never
      // sweeps another owner's path.
      rmSync(unsettledCase.dir, { recursive: true, force: true });
      record('O15d2-unsettled-dir-owned-by-harness', existsSync(unsettledCase.dir) === false, 'owned cleanup completed');
    }
    // d) no browser connection at all: nothing to send, and no crash.
    {
      const registry = emptyRegistry();
      const teardown = await teardownLive({}, registry);
      record('O15e-no-connection-no-claim',
        teardown.observed.browserCloseAttempted === false && teardown.observed.browserCloseSent === false
          && teardown.observed.browserCloseSkippedReason === 'no_browser_connection',
        teardown.observed);
    }
    // e) the happy-path teardown leaves NOTHING behind: an owned work dir, a settled Chrome mock
    //    whose exact PID is gone, and a dispatched close. This is the contract the live path needs
    //    for `cleanupOk`; it is asserted here without spawning any process.
    {
      const registry = emptyRegistry();
      const dir = mkdtempSync(join(tmpdir(), 'br08-acc-'));
      registry.own('work-dir', dir, null);
      const deadChromePid = findDeadPid();
      const chromeMock = new EventEmitter();
      chromeMock.pid = deadChromePid;        // verified dead on THIS host, not assumed
      chromeMock.exitCode = 0;               // already settled
      chromeMock.signalCode = null;
      chromeMock.kill = () => true;
      registry.own('chrome', chromeMock, () => {});
      const session = makeSession({ readyState: 1 });
      const teardown = await teardownLive(session, registry);
      record('O15f-clean-teardown-leaves-nothing',
        deadChromePid !== null
          && teardown.failures.length === 0
          && teardown.observed.browserCloseSent === true
          && teardown.observed.chromeSettlement?.settled === true
          && teardown.observed.pidProof?.accepted === true
          && teardown.observed.profileRemoved === true
          && existsSync(dir) === false,
        { deadPid: deadChromePid, observed: teardown.observed, failures: teardown.failures, dirExists: existsSync(dir) });
      // The reverse: a settled receipt but a PID that is provably NOT gone must withhold removal
      // and be reported. `process.pid` is always live here and is never killed.
      const livePidRegistry = emptyRegistry();
      const livePidDir = mkdtempSync(join(tmpdir(), 'br08-acc-'));
      livePidRegistry.own('work-dir', livePidDir, null);
      const liveChild = new EventEmitter();
      liveChild.pid = process.pid;
      liveChild.exitCode = 0;
      liveChild.signalCode = null;
      liveChild.kill = () => true;
      livePidRegistry.own('chrome', liveChild, () => {});
      const withheld = await teardownLive({}, livePidRegistry);
      record('O15g-live-pid-withholds-removal',
        withheld.observed.pidGone === false && withheld.observed.profileRemovalWithheld === true
          && withheld.failures.some((f) => f.kind === 'chrome')
          && existsSync(livePidDir) === true,
        { pidGone: withheld.observed.pidGone, withheld: withheld.observed.profileRemovalWithheld, failures: withheld.failures });
      rmSync(livePidDir, { recursive: true, force: true });
      record('O15g2-owned-dir-released-by-control', existsSync(livePidDir) === false, 'control-owned cleanup');
    }
  }
  // O16 - FALSIFIABILITY of the rendered-join helpers. These are what make H1-wire-sum-token,
  // C1 and D1 non-vacuous, so each helper must be shown to REJECT a plausible wrong input, not
  // only to accept a right one. No browser involved.
  {
    const rowA = validRow({ ref: 'e1101', name: 'br08:alpha', optionLabels: ['a1', 'a2'], optionsCount: 2, labelsTruncated: false });
    const rowB = validRow({ ref: 'e2202', name: 'br08:beta', optionLabels: ['b1'], optionsCount: 1, labelsTruncated: false });
    const sumA = encodeSum(rowA);
    const sumB = encodeSum(rowB);
    const lineA = `- combobox "br08:alpha" [expanded=false] [scan=complete] [sum=${sumA}] [ref=e1101]`;
    const lineB = `- listbox "br08:beta" [expanded=false] [scan=complete] [sum=${sumB}] [ref=e2202]`;

    // Positive: each row finds its own line and its own token.
    record('O16a-join-positive', lineForRef(`${lineA}\n${lineB}`, 'e1101') === lineA && lineForRef(`${lineA}\n${lineB}`, 'e2202') === lineB,
      'exact-ref join resolves each row to its own line');
    // Negative 1: a NEIGHBOUR's sum token must not satisfy the other row. This is precisely the
    // vacuous `text.includes('sum=')` behaviour that was removed.
    const swapped = `${lineA.replace(`sum=${sumA}`, 'sum=ctl|1|0|9|c|0|s|1|-|0|0|a|0')}\n${lineB}`;
    record('O16b-neighbour-token-rejected', !lineForRef(swapped, 'e1101').includes(`sum=${sumA}`),
      'a wrong sum on the matching ref line is visible to the assertion');
    // Negative 2: no line for the ref at all -> null, so the case fails instead of skipping.
    record('O16c-absent-ref-line-rejected', lineForRef(`${lineA}\n${lineB}`, 'e9999') === null, 'absent ref yields null');
    record('O16d-malformed-ref-rejected', lineForRef(`${lineA}`, 'not-a-ref') === null && lineForRef(`${lineA}`, null) === null,
      'a non-ref never matches a rendered line');
    // Negative 3: a ref that only appears in a TEXT line is not a control line.
    const textLine = `    - text: see [ref=e1101] for details`;
    record('O16e-text-line-is-not-control-line', lineForRef(textLine, 'e1101') === null,
      'a textual mention of the ref is not a rendered control entry');

    // Depth derivation: the depth drives the whole C1 "options filtered" condition, so it must be
    // read from the actual rendered indentation and must reject a non-entry line.
    record('O16f-depth-from-indent',
      renderedDepth('- combobox "x" [ref=e1]') === 0
        && renderedDepth('  - combobox "x" [ref=e1]') === 1
        && renderedDepth('  - listbox "y" [ref=e2]') === 1,
      'depth follows the rendered indentation');
    // Diff lines keep the entry role after the marker, so a `~`/`+` prefixed control line still
    // yields its role and depth.
    record('O16g-diff-line-role-and-depth',
      renderedEntryRole('~ combobox "x" [ref=e1]') === 'combobox'
        && renderedEntryRole('+   - listbox "y" [ref=e2]') === 'listbox'
        && renderedEntryRole('- option "o1" [ref=e3]') === 'option'
        && renderedDepth('~ combobox "x" [ref=e1]') === 0,
      'diff markers are stripped before role/depth are read');
    record('O16h-option-role-detected', renderedEntryRole('    - option "a1" [ref=e5]') === 'option',
      'option entries are detectable, which is what proves depth filtering');

    // A9 semantics: the stale-label gate must be non-vacuous. Model the three states directly.
    const staleGate = ({ capturedRenamed, blob }) => capturedRenamed === true
      && !blob.includes('c4-opt-1-renamed') && !blob.includes('c4-opt-1-selected');
    record('O16i-stale-gate-needs-capture',
      staleGate({ capturedRenamed: false, blob: 'nothing' }) === false,
      'a run that never captured the label cannot pass the stale-label case');
    record('O16j-stale-gate-detects-leak',
      staleGate({ capturedRenamed: true, blob: 'c4-opt-1-renamed' }) === false
        && staleGate({ capturedRenamed: true, blob: 'c4-opt-1-selected' }) === false
        && staleGate({ capturedRenamed: true, blob: 'clean' }) === true,
      'both the original and the renamed label are leaks');
  }

  // O17 - the CHANNEL / READINESS / PROBE seams, extracted so their failure modes are provable
  // without a browser. Each control feeds the exact wrong shapes the live path used to accept.
  {
    // a) Defect 2: callToolExact returns {text, data}. An MCP-shaped envelope must NOT be read
    //    as the snapshot text, and the real extension shape must both be read.
    const extShape = { text: 'Page: x\n- combobox "c" [ref=e1]', data: { controls: [] } };
    const mcpShape = { content: [{ type: 'text', text: 'wrapped' }], data: { controls: [] } };
    const fromExt = channelsOf(extShape);
    const fromMcp = channelsOf(mcpShape);
    record('O17a-extension-channels-read',
      fromExt.text === extShape.text && fromExt.data === extShape.data,
      { text: fromExt.text, hasData: fromExt.data !== null });
    record('O17b-mcp-envelope-is-not-the-text',
      fromMcp.text === null,
      { text: fromMcp.text, note: 'content[0].text is not the extension channel at this layer' });
    record('O17c-missing-channels-are-null',
      channelsOf(null).text === null && channelsOf(null).data === null
        && channelsOf({}).text === null && channelsOf({}).data === null,
      'absent result never fabricates a channel');

    // b) Defect 5: `!!waited.data` accepted a domain-false wait. Only value===true plus a finite
    //    elapsed counts, and a timeout-shaped payload must be refused.
    const okWait = readinessVerdict({ data: { tabId: 1, elapsedMs: 12, value: true } });
    const falseWait = readinessVerdict({ data: { tabId: 1, elapsedMs: 12, value: false } });
    const noValue = readinessVerdict({ data: { tabId: 1, elapsedMs: 12 } });
    const noElapsed = readinessVerdict({ data: { tabId: 1, value: true } });
    const badElapsed = readinessVerdict({ data: { tabId: 1, value: true, elapsedMs: 'soon' } });
    const noData = readinessVerdict({});
    record('O17d-readiness-positive', okWait.ok === true && okWait.elapsedMs === 12, okWait);
    record('O17e-domain-false-refused', falseWait.ok === false && noValue.ok === false,
      { falseValue: falseWait, missingValue: noValue });
    record('O17f-elapsed-required', noElapsed.ok === false && badElapsed.ok === false && noData.ok === false,
      { noElapsed, badElapsed, noData });

    // c) Defect 4: the control depth is derived from the rendered line, and an unrendered control
    //    yields depth:null (a failed precondition), never a silent default of 20.
    const deep = { data: { controls: [{ ref: 'e77', name: 'br08:c4-expanded' }] }, text: '    - combobox "c" [ref=e77]' };
    const shallow = { data: { controls: [{ ref: 'e77', name: 'br08:c4-expanded' }] }, text: '- combobox "c" [ref=e77]' };
    const absent = { data: { controls: [{ ref: 'e77', name: 'br08:c4-expanded' }] }, text: 'Page: x' };
    record('O17g-probe-depth-from-line', controlProbe(deep, 'e77').depth === 2 && controlProbe(shallow, 'e77').depth === 0,
      { deep: controlProbe(deep, 'e77').depth, shallow: controlProbe(shallow, 'e77').depth });
    record('O17h-probe-unrendered-is-null', controlProbe(absent, 'e77').depth === null,
      'an unreached control must fail the precondition instead of defaulting');
    record('O17i-probe-ref-mismatch-is-null', controlProbe(deep, 'e999').depth === null && controlProbe(deep, null).depth === null,
      'a wrong or missing ref never matches');

    // d) The full C1 predicate, as a pure function of the three snapshots. A delta blob change
    //    with an unrelated page mutation must not satisfy the control-op condition.
    const rowA2 = validRow({ ref: 'e501', name: 'br08:c4-expanded', optionLabels: ['a'] });
    const rowB2 = validRow({ ref: 'e501', name: 'br08:c4-expanded', optionLabels: ['b'] });
    const tA = encodeSum(rowA2);
    const tB = encodeSum(rowB2);
    record('O17j-c1-positive', c1Verdict({
      tokenBefore: tA, tokenAfter: tB, line: `~ combobox "c4" [sum=${tB}] [ref=e501]`, optionsFiltered: true, realDiff: true,
    }) === true, 'a genuine control ~ op with its own new token passes');
    record('O17k-c1-unrelated-marker-cannot-satisfy', c1Verdict({
      tokenBefore: tA,
      tokenAfter: tB,
      // Only the state-marker text entry is in the diff; the control line has no new token.
      line: `~ text: state=2 [ref=e999]`,
      optionsFiltered: true,
      realDiff: true,
    }) === false, 'a marker-text delta cannot stand in for the control op');
    record('O17l-c1-option-diff-cannot-satisfy', c1Verdict({
      tokenBefore: tA, tokenAfter: tB, line: `~ option "a" [ref=e501]`, optionsFiltered: true, realDiff: true,
    }) === false, 'a non-control ~ line on the same ref is rejected');
    record('O17m-c1-stale-token-cannot-satisfy', c1Verdict({
      tokenBefore: tA, tokenAfter: tB, line: `~ combobox "c4" [sum=${tA}] [ref=e501]`, optionsFiltered: true, realDiff: true,
    }) === false, 'the OLD token on the new line is rejected');
    record('O17n-c1-unfiltered-options-cannot-satisfy', c1Verdict({
      tokenBefore: tA, tokenAfter: tB, line: `~ combobox "c4" [sum=${tB}] [ref=e501]`, optionsFiltered: false, realDiff: true,
    }) === false, 'a run that rendered option entries never exercised the summary-only condition');
    record('O17o-c1-reused-diff-cannot-satisfy', c1Verdict({
      tokenBefore: tA, tokenAfter: tB, line: `~ combobox "c4" [sum=${tB}] [ref=e501]`, optionsFiltered: true, realDiff: false,
    }) === false, 'a reused/exact-unchanged diff is not a real diff');
  }

  // O19 - PUBLIC WIRE SHAPE (§11.3). The public MCP channel is `text` only, so the header and
  // the per-control `sum=` markers are the entire public contract. The parser below is strict:
  // an unknown key, a reordered key, a missing field, a non-allowlisted payload or a coerced
  // number must all be rejected. Every negative here is a real failure mode, not decoration.
  {
    const good = '[control-summary advisory=true untrusted=true visibilityMeasured=false emitted=2 observed=3 truncated=false capped=false]';
    const parsed = parseControlHeader(good);
    record('O19a-header-parses', parsed.ok === true
      && parsed.fields.emitted === '2' && parsed.fields.observed === '3'
      && parsed.fields.truncated === 'false' && parsed.fields.capped === 'false',
      parsed);

    const unknownHeader = '[control-summary advisory=true untrusted=true visibilityMeasured=false emitted=unknown observed=unknown truncated=unknown capped=unknown]';
    const unknownParsed = parseControlHeader(unknownHeader);
    // Only the four measured fields may be `unknown`; the three literals are fixed by contract.
    record('O19b-unknown-rendering-parses', unknownParsed.ok === true
      && ['emitted', 'observed', 'truncated', 'capped'].every((k) => unknownParsed.fields[k] === 'unknown'),
      unknownParsed);
    // Unknown must not be silently coerced into a measured value.
    record('O19c-unknown-is-not-zero', unknownParsed.ok === true
      && unknownParsed.fields.emitted !== '0' && unknownParsed.fields.truncated !== 'false',
      unknownParsed.fields);

    record('O19d-rejects-page-text',
      parseControlHeader('[control-summary] Hello page 2 selected').ok === false
        && parseControlHeader('e101 combobox sum=mlp|0').ok === false,
      'a non-header line is rejected');
    record('O19e-rejects-unknown-key',
      parseControlHeader(good.replace('capped=false', 'labels="secret"')).ok === false,
      'an extra allowlist-external key is rejected');
    record('O19f-rejects-reordered-keys',
      parseControlHeader('[control-summary advisory=true untrusted=true visibilityMeasured=false observed=3 emitted=2 truncated=false capped=false]').ok === false,
      'fixed order is required');
    record('O19g-rejects-missing-field',
      parseControlHeader('[control-summary advisory=true untrusted=true visibilityMeasured=false emitted=2 observed=3 truncated=false]').ok === false,
      'a missing field is rejected');
    record('O19h-rejects-non-literal-flags',
      parseControlHeader('[control-summary advisory=false untrusted=true visibilityMeasured=false emitted=2 observed=3 truncated=false capped=false]').ok === false,
      'advisory/untrusted/visibility literals are fixed');
    record('O19i-rejects-trailing-content',
      parseControlHeader(`${good} extra`).ok === false,
      'trailing page content is rejected');
    record('O19j-rejects-wrong-value-domain',
      parseControlHeader('[control-summary advisory=true untrusted=true visibilityMeasured=false emitted=-1 observed=3 truncated=maybe capped=false]').ok === false,
      'negative integer and non-boolean are rejected');
    // A header claiming completeness while rows were dropped is a false claim, not a parse bug.
    record('O19k-extracts-first-line-only', firstLine(parseControlHeader(`${good}\nPage: x`).raw ?? '') === good,
      'header is positional first-line');
  }

  // O20 - packaged SDK containment. Resolution is rooted at the PACKAGED mcp/package.json and
  // must stay inside that package's own node_modules, so an ancestor or global SDK can never be
  // borrowed and presented as packaged proof.
  {
    const root = join('C:', 'unpacked', 'mcp', 'node_modules');
    const inside = join(root, '@modelcontextprotocol', 'sdk', 'dist', 'esm', 'client', 'index.js');
    record('O20a-accepts-contained', containedSdkPath(root, inside).ok === true, containedSdkPath(root, inside));
    record('O20b-rejects-ancestor-escape',
      containedSdkPath(root, join(root, '..', '..', 'node_modules', 'sdk', 'client', 'index.js')).ok === false,
      'an ancestor node_modules is rejected');
    record('O20c-rejects-absolute-elsewhere',
      containedSdkPath(root, join('C:', 'global', 'node_modules', 'sdk', 'client', 'index.js')).ok === false,
      'a global install is rejected');
    record('O20d-rejects-root-itself', containedSdkPath(root, root).ok === false, 'the modules root is not a module file');
  }

  // O21 - the tiny-budget header floor. `call()` slices from the END, so a budget smaller than
  // the header would cut it unless the header length raises the floor. `applyBudget` mirrors the
  // shipped formula (`Math.max(120, floor, round(budgetTokens*3.2))`), including the fact that
  // the header is ALREADY part of `rawText` by then. The no-floor model is what the amendment
  // fixed, so it must visibly fail.
  {
    const header = '[control-summary advisory=true untrusted=true visibilityMeasured=false emitted=2 observed=3 truncated=false capped=false]';
    const body = `e101 combobox "c" [sum=mlp|0|0|3|c|0|s|1|-|0|0|a|1|x] [ref=e1]\n${'x'.repeat(4000)}`;
    const composed = `${header}\n${body}`;
    const kept = applyBudget(header, composed, 1);
    record('O21a-header-survives-tiny-budget', kept.startsWith(header) && kept.includes('budgetTokens=1'),
      { first: kept.slice(0, 40), len: kept.length });
    record('O21b-tail-is-what-gets-cut', kept.length < composed.length, `cut=${composed.length - kept.length}`);
    // RED model: the pre-amendment formula had no header floor.
    const withoutFloor = (h, text, budget) => {
      const cap = Math.max(120, Math.round(budget * 3.2));
      return text.length > cap ? `${text.slice(0, cap)}\n…[budgetTokens=${budget} (${cap}/${text.length} chars)]` : text;
    };
    const cut = withoutFloor(header, composed, 1);
    record('O21c-floor-is-load-bearing', cut.startsWith(header) === false, `withoutFloor=${cut.slice(0, 40)}`);
    record('O21d-zero-budget-is-untouched', applyBudget('', body, 0) === body && applyBudget(header, composed, 0) === composed,
      'budget 0 means no cap, whatever the header');
  }

  // O22 - INTERNAL PRODUCER SENTINELS (§11.3 / J5). The lock is about internal field VALUES and
  // object shapes, never about words a page may legitimately contain as its own text.
  {
    const sentinels = { instanceId: 'inst-9f3c-sentinel', revision: 'rev-77-sentinel', epoch: 42, loaderId: 'LOADER-ABC' };
    const clean = 'e101 combobox "identity epoch revision" [sum=mlp|0|0|3|c|0|s|1|-|0|0|a|1|x] [ref=e1]';
    record('O22a-legitimate-page-words-allowed', publicLeakViolations(clean, sentinels).length === 0,
      'page words identity/epoch/revision are not a leak');
    record('O22b-detects-sentinel-value',
      publicLeakViolations(`e101 combobox "${sentinels.instanceId}" [ref=e1]`, sentinels).some((v) => v.includes('sentinel-value')),
      'an internal identity value is a leak');
    record('O22c-detects-loader-id',
      publicLeakViolations(`Page: x loader=${sentinels.loaderId}`, sentinels).some((v) => v.includes('sentinel-value')),
      'a loader id is a leak');
    record('O22d-detects-producer-object-shape',
      publicLeakViolations('{"observation":{"identity":null,"revision":"r","epoch":0}}', sentinels).some((v) => v.includes('producer-object')),
      'the producer object shape is a leak even with redacted values');
    record('O22e-ignores-empty-sentinels',
      publicLeakViolations('nothing here', { instanceId: '', revision: null, epoch: null, loaderId: undefined }).length === 0,
      'absent sentinels never produce a false leak');
  }

  // O23 - PUBLIC CASE COVERAGE. A public run is only meaningful when every declared public case
  // ran once, carried a non-vacuous control ref, and the header parsed completely. Coverage that
  // can be satisfied by an empty or ref-less list is not coverage. A public NEGATIVE, moreover,
  // is vacuous unless the POSITIVE proof exists in the same run.
  {
    const goodHeaderLine = '[control-summary advisory=true untrusted=true visibilityMeasured=false emitted=1 observed=1 truncated=false capped=false]';
    const goodRef = 'e101';
    const token = encodeSum(validRow({ ref: goodRef }));
    const goodText = `Page: fixture\n- combobox "br08:c1-native-single" [options=5] [sel=single/1] [ad=-] [scan=complete] [sum=${token}] [ref=${goodRef}]`;
    const proof = publicPositiveProof({ text: goodText, rows: [validRow({ ref: goodRef })], headerParsed: parseControlHeader(goodHeaderLine) });
    record('O23h-positive-proof-actual-join', proof.ok === true && proof.joined === 1, proof);

    const full = PUBLIC_CASES.map((id) => ({ id, ok: true, ref: goodRef }));
    const parsedGood = parseControlHeader(goodHeaderLine);
    const ok = publicCaseCoverage(full, parsedGood, proof);
    record('O23a-full-coverage-passes', ok.ok === true && ok.missing.length === 0, ok);
    record('O23b-empty-coverage-fails', publicCaseCoverage([], null, null).ok === false, 'no public case ran');
    record('O23c-missing-case-fails',
      publicCaseCoverage(full.slice(0, 2), null, proof).ok === false
        && publicCaseCoverage(full.slice(0, 2), null, proof).missing.length === PUBLIC_CASES.length - 2,
      'a partial public set cannot pass');
    record('O23d-refless-case-fails',
      // `ok:true` with a null ref must still fail, so the ref check is independently exercised:
      // a case that "passed" without a control ref proves nothing about the summary.
      publicCaseCoverage(full.map((c) => ({ ...c, ref: null })), parsedGood, proof).ok === false,
      'a public case without a control ref is vacuous');
    record('O23d2-refless-is-named',
      publicCaseCoverage(full.map((c) => ({ ...c, ref: 'not-a-ref' })), parsedGood, proof).refless.length === PUBLIC_CASES.length,
      'non-conforming refs are reported by case id, not just aggregated');
    record('O23e-unparsed-header-fails',
      publicCaseCoverage(full, parseControlHeader('not a header'), proof).ok === false,
      'an unparsed header cannot certify a public pass');
    record('O23f-public-ids-are-declared',
      PUBLIC_CASES.every((id) => REQUIRED_LIVE_CASES.includes(id))
        && PUBLIC_CASES.every((id) => !UNEXECUTED_DESIGN_CASES.includes(id)),
      `public=${PUBLIC_CASES.length} required=${REQUIRED_LIVE_CASES.length}`);
    record('O23g-public-ids-are-namespaced', PUBLIC_CASES.every((id) => id.startsWith('P-')),
      'public ids cannot be confused with design case ids');

    // THE RED CASE the previous apparatus missed: a product that does NOT implement the feature
    // at all still passes every negative (no header, no tokens, no leak). Without the positive
    // proof the coverage must REFUSE, and each unbacked negative must be named.
    const featureAbsentCases = PUBLIC_CASES.map((id) => ({ id, ok: true, ref: goodRef }));
    const unbacked = publicCaseCoverage(featureAbsentCases, null, null);
    record('O23i-feature-absent-negatives-cannot-pass',
      unbacked.ok === false
        && unbacked.positiveProven === false
        && unbacked.unbackedNegatives.includes('P-off-no-header')
        && unbacked.unbackedNegatives.includes('P-off-no-summary')
        && unbacked.unbackedNegatives.includes('P-no-internal-leak')
        && unbacked.unbackedNegatives.includes('P-tiny-budget-header'),
      { ok: unbacked.ok, positiveProven: unbacked.positiveProven, unbacked: unbacked.unbackedNegatives });

    // A run that executed ONLY the negatives cannot satisfy the positive-case requirement either.
    const negativesOnly = featureAbsentCases.filter((c) => !PUBLIC_POSITIVE_CASES.includes(c.id));
    const negativesOnlyVerdict = publicCaseCoverage(negativesOnly, null, null);
    record('O23i2-negatives-only-cannot-pass',
      negativesOnlyVerdict.ok === false
        && negativesOnlyVerdict.missingPositives.length === PUBLIC_POSITIVE_CASES.length,
      { missingPositives: negativesOnlyVerdict.missingPositives, ok: negativesOnlyVerdict.ok });

    // The final PASS predicate must itself require the public plane. A perfect host/public
    // NEGATIVE run with no positive proof cannot become a scoped product PASS.
    {
      const base = { offlineOk: true, assertionsExecuted: true, casesPassed: true, cleanupOk: true, withinBudget: true };
      record('O23q-scoped-pass-requires-public-plane',
        scopedLivePass({ ...base, publicCoverageOk: true }) === true
          && scopedLivePass({ ...base, publicCoverageOk: false }) === false
          && scopedLivePass({ ...base, publicCoverageOk: null }) === false,
        'publicCoverageOk is mandatory, not advisory');
      record('O23r-scoped-pass-still-requires-every-other-gate',
        ['offlineOk', 'assertionsExecuted', 'casesPassed', 'cleanupOk', 'withinBudget']
          .every((key) => scopedLivePass({ ...base, publicCoverageOk: true, [key]: false }) === false),
        'no gate is waivable by another gate');
    }

    // A bare "positive ok" flag is not proof: the join itself must hold.
    record('O23j-bare-positive-flag-is-not-proof',
      publicCaseCoverage(featureAbsentCases, null, { ok: false }).ok === false,
      'positiveProof.ok=false is refused');
    record('O23k-positive-without-own-ref-join-fails',
      publicPositiveProof({ text: 'Page: fixture', rows: [validRow({ ref: goodRef })], headerParsed: parsedGood }).ok === false,
      'a row with no rendered line cannot back a positive');
    record('O23l-neighbour-token-is-not-own-token',
      publicPositiveProof({
        text: `- combobox "x" [sum=${encodeSum(validRow({ optionsCount: 4, optionLabels: ['c1-opt-a1'] }))}] [ref=${goodRef}]`,
        rows: [validRow({ ref: goodRef })],
        headerParsed: parsedGood,
      }).ok === false,
      'another row\'s canonical token cannot satisfy the own-ref join');
    record('O23m-emitted-count-must-be-measured',
      publicPositiveProof({
        text: goodText,
        rows: [validRow({ ref: goodRef })],
        headerParsed: parseControlHeader('[control-summary advisory=true untrusted=true visibilityMeasured=false emitted=unknown observed=unknown truncated=false capped=false]'),
      }).ok === false,
      'emitted=unknown cannot certify a measured positive');
    record('O23n-emitted-must-match-host-rows',
      publicPositiveProof({
        text: goodText,
        rows: [validRow({ ref: goodRef })],
        headerParsed: parseControlHeader('[control-summary advisory=true untrusted=true visibilityMeasured=false emitted=2 observed=2 truncated=false capped=false]'),
      }).ok === false,
      'a header count that disagrees with the host rows is a failure');
    record('O23o-one-bad-row-spoils-proof',
      publicPositiveProof({
        text: `${goodText}\n- listbox "other" [scan=complete] [sum=WRONG] [ref=e202]`,
        rows: [validRow({ ref: goodRef }), validRow({ ref: 'e202', role: 'listbox' })],
        headerParsed: parseControlHeader('[control-summary advisory=true untrusted=true visibilityMeasured=false emitted=2 observed=2 truncated=false capped=false]'),
      }).ok === false,
      'a single mismatched neighbour token must not be covered by a matching row');
    // A public ref the HOST never observed cannot be vouched for, even with a well-formed token.
    // (`emitted` still equals the host row count and only one sum line is present, so the ONLY
    // reason this may fail is the unresolvable ref.)
    record('O23p-public-ref-not-in-host-truth-fails',
      publicPositiveProof({
        text: `- listbox "ghost" [options=1] [sel=none/0] [ad=-] [scan=complete] [sum=${encodeSum(validRow({ ref: 'e303', role: 'listbox' }))}] [ref=e303]`,
        rows: [validRow({ ref: goodRef }), validRow({ ref: 'e202', role: 'listbox' })],
        headerParsed: parseControlHeader('[control-summary advisory=true untrusted=true visibilityMeasured=false emitted=2 observed=2 truncated=false capped=false]'),
      }).reason === 'public_ref_not_observed_by_host',
      'a public control with no host row is a join failure');
  }

  // O24 - PACKAGED SDK RESOLUTION uses the real manifest. Resolution is rooted at the PACKAGED
  // `mcp/package.json` and must stay inside that package's node_modules. Falsified with a fake
  // resolver set: a manifest-rooted hit inside is accepted, an escaped hit is refused hard.
  {
    const fakeRoot = join('C:', 'unpacked', 'mcp');
    const fakeModules = join(fakeRoot, 'node_modules');
    const insidePath = join(fakeModules, '@modelcontextprotocol', 'sdk', 'dist', 'esm', 'client', 'index.js');
    const outsidePath = join('C:', 'global', 'node_modules', '@modelcontextprotocol', 'sdk', 'client', 'index.js');
    const makeRequireFrom = (mapping) => () => ({ resolve: (spec) => mapping[spec] ?? insidePath });

    const okResolved = resolvePackagedSdk(join('C:', 'unpacked'), {
      exists: (p) => p === join(fakeRoot, 'package.json'),
      requireFrom: makeRequireFrom({}),
    });
    record('O24a-resolves-inside-packaged', resolve(fakeModules, '@modelcontextprotocol', 'sdk', 'dist', 'esm', 'client', 'index.js') === resolve(okResolved.clientPath)
      && /dist[/\\]esm[/\\]client[/\\]index\.js$/.test(okResolved.clientPath),
      okResolved);

    let escaped = null;
    try {
      resolvePackagedSdk(join('C:', 'unpacked'), {
        exists: (p) => p === join(fakeRoot, 'package.json'),
        requireFrom: makeRequireFrom({
          '@modelcontextprotocol/sdk/client/index.js': outsidePath,
          '@modelcontextprotocol/sdk/client/stdio.js': insidePath,
        }),
      });
    } catch (error) { escaped = String(error?.message ?? error); }
    record('O24b-escaped-resolution-refused', typeof escaped === 'string' && escaped.includes('escaped_packaged_node_modules'),
      escaped);

    let missingManifest = null;
    try { resolvePackagedSdk(join('C:', 'unpacked'), { exists: () => false, requireFrom: makeRequireFrom({}) }); }
    catch (error) { missingManifest = String(error?.message ?? error); }
    record('O24c-missing-manifest-refused', typeof missingManifest === 'string' && missingManifest.includes('package.json missing'),
      missingManifest);

    // The REAL packaged manifest must resolve for a real import spec, so the helper is not only
    // exercised against fakes. This worktree has mcp/node_modules installed.
    let realOk = null;
    try {
      const real = resolvePackagedSdk(ROOT);
      realOk = { client: existsSync(real.clientPath), stdio: existsSync(real.stdioPath) };
    } catch (error) { realOk = { error: String(error?.message ?? error) }; }
    record('O24d-real-worktree-sdk-resolves', realOk.client === true && realOk.stdio === true, realOk);
  }

  // O25 - PUBLIC STDIO OWNERSHIP. The transport and its child PID must be registered BEFORE a
  // failing connect can strand them, and the PID must come from the documented SDK getter, be
  // captured before close clears it, and be PROVEN settled. No real child is spawned: the real
  // opener is driven with an injected SDK class whose transport has the installed shape.
  {
    // A PID that is verified dead on THIS host, so "settled" is a real observation and not a
    // lucky number. Controls are skipped-as-failed if no such PID can be found, never assumed.
    const deadPid = findDeadPid();
    const otherDeadPid = deadPid === null ? null : findDeadPid(deadPid + 1, 1_000);
    const makeTransport = ({ pid = null, startPid = pid, startImpl = null, closeImpl = null } = {}) => {
      let current = pid;
      const transport = {
        startCalls: 0,
        closeCalls: 0,
        onclose: null,
        onerror: null,
        onmessage: null,
        get pid() { return current; },
        async start() {
          this.startCalls += 1;
          if (startImpl) await startImpl(this);
          current = startPid;
        },
        async close() {
          this.closeCalls += 1;
          current = null;              // the installed SDK clears `_process` in close()
          if (closeImpl) await closeImpl(this);
        },
      };
      return transport;
    };
    const makeClientClass = ({ connectImpl } = {}) => class FakeClient {
      constructor() { this.connected = false; }
      async connect(transport) {
        this.connected = true;
        if (connectImpl) return connectImpl(transport);
        return transport.start();
      }
    };
    const loadSdkWith = (transport, client = makeClientClass()) => async () => ({
      Client: client,
      StdioClientTransport: class { constructor() { return transport; } },
      clientPath: 'fake-client', stdioPath: 'fake-stdio',
    });
    const fakeEntryExists = () => true;

    // a) success: pid captured at the ACTUAL allocation point (inside start), before connect
    // returns, and recorded on the ownership entry so teardown can judge it after close.
    {
      const registry = createOwnedRegistry();
      const ctx = createLiveContext();
      const transport = makeTransport({ pid: deadPid, startPid: deadPid });
      const out = await openPublicStdio({
        unpacked: 'C:/unpacked', bridgeUrl: 'ws://127.0.0.1:1234', token: 't',
        registry, ctx, loadSdk: loadSdkWith(transport), exists: fakeEntryExists, pidWaitMs: 50,
      });
      const entry = registry.entries.find((e) => e.kind === 'public-stdio');
      record('O25a-transport-registered-before-connect',
        deadPid !== null && entry !== undefined && out.ok === true && transport.startCalls === 1,
        { deadPid, entries: registry.entries.map((e) => e.kind), startCalls: transport.startCalls });
      record('O25b-pid-observed-at-allocation',
        deadPid !== null && out.pid === deadPid && entry?.meta?.pidAtStart === deadPid
          && entry?.meta?.spawnResolved === true && entry?.meta?.connect === 'ok',
        { deadPid, meta: entry?.meta ?? null });
      // The ownership record survives close(), which clears the live getter.
      const teardown = await teardownLive({}, registry, { closeMs: 100, settleMs: 100, killMs: 100 });
      record('O25c-close-ends-transport-and-pid-frozen',
        deadPid !== null && transport.closeCalls === 1 && transport.pid === null
          && teardown.observed.publicStdio?.pid === deadPid
          && teardown.observed.publicStdio?.pidSource === 'ownership_record',
        teardown.observed.publicStdio);
      // The PID was verified dead on this host, so settlement is a real observation.
      record('O25d-pid-gone-is-observed', deadPid !== null
        && teardown.observed.publicStdio?.pidGone === true
        && teardown.failures.length === 0,
        { publicStdio: teardown.observed.publicStdio, failures: teardown.failures });
    }

    // b) connect THROWS after allocation: the child PID is still reported, and teardown must
    // NOT claim a clean close of an unproven child.
    {
      const registry = createOwnedRegistry();
      const ctx = createLiveContext();
      const transport = makeTransport({ pid: otherDeadPid, startPid: otherDeadPid });
      const failingClient = makeClientClass({ connectImpl: async (t) => { await t.start(); throw new Error('initialize_timeout'); } });
      const out = await openPublicStdio({
        unpacked: 'C:/unpacked', bridgeUrl: 'ws://127.0.0.1:1234', token: 't',
        registry, ctx, loadSdk: loadSdkWith(transport, failingClient), exists: fakeEntryExists, pidWaitMs: 50,
      });
      record('O25e-connect-throw-reports-owned-pid',
        otherDeadPid !== null && out.ok === false && out.reason === 'public_stdio_connect_failed'
          && out.pid === otherDeadPid && out.ownership?.connect === 'failed',
        { reason: out.reason, pid: out.pid, ownership: out.ownership });
      const teardown = await teardownLive({}, registry, { closeMs: 100, settleMs: 100, killMs: 100 });
      record('O25f-connect-throw-settlement-checked',
        otherDeadPid !== null && teardown.observed.publicStdio?.pid === otherDeadPid
          && teardown.observed.publicStdio?.pidGone === true,
        teardown.observed.publicStdio);
    }

    // c) a spawned child whose PID is NEVER observable must be refused, not passed, and must
    // block work-dir removal. This is the null-PID false-PASS the defect described.
    {
      const registry = createOwnedRegistry();
      const ctx = createLiveContext();
      const transport = makeTransport({ pid: null, startPid: null });
      const out = await openPublicStdio({
        unpacked: 'C:/unpacked', bridgeUrl: 'ws://127.0.0.1:1234', token: 't',
        registry, ctx, loadSdk: loadSdkWith(transport), exists: fakeEntryExists, pidWaitMs: 60,
      });
      record('O25g-null-pid-is-refused-not-passed',
        out.ok === false && out.reason === 'public_stdio_pid_unobserved' && out.pid === null
          && out.ownership?.spawnAttempted === true,
        { reason: out.reason, pid: out.pid, ownership: out.ownership });
      const dir = mkdtempSync(join(tmpdir(), 'br08-acc-'));
      registry.own('work-dir', dir, null);
      const teardown = await teardownLive({}, registry, { closeMs: 100, settleMs: 100, killMs: 100 });
      record('O25h-null-pid-blocks-cleanup',
        teardown.observed.profileRemoved === false
          && teardown.failures.some((f) => f.kind === 'public-stdio')
          && teardown.failures.some((f) => f.kind === 'work-dir'),
        { publicStdio: teardown.observed.publicStdio, failures: teardown.failures, removed: teardown.observed.profileRemoved });
      rmSync(dir, { recursive: true, force: true });
      record('O25i-control-owned-dir-released', existsSync(dir) === false, 'control-owned cleanup');
    }

    // d) a LATE child: start() resolves before the pid getter is populated. The bounded
    // observer must still capture it (no invented getter, no zero-wait pass).
    {
      const registry = createOwnedRegistry();
      const ctx = createLiveContext();
      const transport = makeTransport({
        pid: null,
        startPid: null,
        startImpl: (t) => { setTimeout(() => { t._latePid = otherDeadPid; }, 20); },
      });
      // Patch the getter's backing value after the delay, exactly like a real spawn settling.
      Object.defineProperty(transport, 'pid', { get() { return this._latePid ?? null; } });
      const out = await openPublicStdio({
        unpacked: 'C:/unpacked', bridgeUrl: 'ws://127.0.0.1:1234', token: 't',
        registry, ctx, loadSdk: loadSdkWith(transport), exists: fakeEntryExists, pidWaitMs: 500,
      });
      record('O25j-late-pid-is-observed', otherDeadPid !== null && out.ok === true && out.pid === otherDeadPid,
        { ok: out.ok, pid: out.pid, ownership: out.ownership });
      const teardown = await teardownLive({}, registry, { closeMs: 100, settleMs: 100, killMs: 100 });
      record('O25k-late-pid-settles', otherDeadPid !== null
        && teardown.observed.publicStdio?.pid === otherDeadPid
        && teardown.observed.publicStdio?.pidGone === true,
        teardown.observed.publicStdio);
    }

    // e) a transport that stays LIVE must block removal and be reported, not silently pass.
    {
      const stuckRegistry = createOwnedRegistry();
      const stuckTransport = { pid: process.pid, close: async () => {} };
      stuckRegistry.own('public-stdio', stuckTransport, async () => { await stuckTransport.close(); });
      const stuckDir = mkdtempSync(join(tmpdir(), 'br08-acc-'));
      stuckRegistry.own('work-dir', stuckDir, null);
      const stuck = await teardownLive({}, stuckRegistry, { closeMs: 100, settleMs: 100, killMs: 100 });
      record('O25l-live-sdk-pid-blocks-cleanup',
        stuck.observed.publicStdio?.pidGone === false
          && stuck.failures.some((f) => f.kind === 'public-stdio')
          && stuck.observed.profileRemoved === false,
        { publicStdio: stuck.observed.publicStdio, failures: stuck.failures, removed: stuck.observed.profileRemoved });
      rmSync(stuckDir, { recursive: true, force: true });
      record('O25m-control-owned-dir-released-live', existsSync(stuckDir) === false, 'owned cleanup by this control');
    }

    // f) the shipped entry point is the DIRECT child. The launcher must not be used: it spawns
    // the server as a grandchild, which is exactly what made `transport.pid` non-authoritative.
    {
      const source = readFileSync(HERE, 'utf8');
      record('O25n-opener-targets-direct-entry',
        /join\(unpacked, 'mcp', 'src', 'index\.js'\)/.test(source)
          && /args: \[entry\]/.test(source)
          && /args: \[launcher\]/.test(source) === false,
        'no launcher/grandchild spawn in the public stdio path');
    }

    // g) connect TIMEOUT with an allocated child: the deadline closes the transport and the
    // owned PID must still be reported from the allocation record, then proven settled.
    {
      const registry = createOwnedRegistry();
      const ctx = createLiveContext();
      const timeoutPid = deadPid;
      const transport = makeTransport({ pid: timeoutPid, startPid: timeoutPid });
      const hangingClient = makeClientClass({ connectImpl: async (t) => { await t.start(); return new Promise(() => {}); } });
      const started = Date.now();
      const out = await openPublicStdio({
        unpacked: 'C:/unpacked', bridgeUrl: 'ws://127.0.0.1:1234', token: 't',
        registry, ctx, loadSdk: loadSdkWith(transport, hangingClient), exists: fakeEntryExists,
        pidWaitMs: 50, connectMs: 60,
      });
      record('O25o-connect-timeout-is-bounded-and-reports-pid',
        timeoutPid !== null && out.ok === false && out.reason === 'public_stdio_connect_failed'
          && out.pid === timeoutPid && Date.now() - started < 3_000
          && transport.closeCalls >= 1,
        { reason: out.reason, pid: out.pid, closeCalls: transport.closeCalls, elapsedMs: Date.now() - started });
      const teardown = await teardownLive({}, registry, { closeMs: 100, settleMs: 100, killMs: 100 });
      record('O25p-connect-timeout-still-settles',
        timeoutPid !== null && teardown.observed.publicStdio?.pid === timeoutPid
          && teardown.observed.publicStdio?.pidGone === true,
        teardown.observed.publicStdio);
    }

    // h) OWNERSHIP EVIDENCE at allocation: exact work/profile/unpacked paths plus the child PIDs
    // are recorded in the live context BEFORE any await can fail. Root uses this to verify
    // removal without listing anything it does not own.
    {
      const ctx = createLiveContext();
      const work = mkdtempSync(join(tmpdir(), 'br08-acc-'));
      try {
        ctx.notePath('work-dir', work, containedScratchPath(work, 'br08-acc-'));
        ctx.notePath('profile', join(work, 'profile'), true);
        ctx.notePath('unpacked-extension', join(work, 'extension'), true);
        ctx.noteChild('chrome', 12345);
        ctx.noteChild('npm-ci', null);
        const summary = ctx.summary();
        record('O25q-ownership-paths-recorded-at-allocation',
          summary.paths.length === 3
            && summary.paths.every((p) => p.path.startsWith(work) && typeof p.at === 'string')
            && summary.paths[0].contained === true
            && summary.children.length === 2
            && summary.children[0].pid === 12345
            && summary.children[1].pid === null,
          summary);
        // A non-contained path is recorded WITH a false verdict rather than dropped: the evidence
        // must show the refusal, not hide it.
        ctx.notePath('foreign', join(dirname(tmpdir()), 'br08-acc-escape'), containedScratchPath(join(dirname(tmpdir()), 'br08-acc-escape'), 'br08-acc-'));
        const last = ctx.summary().paths.at(-1);
        record('O25r-uncontained-path-recorded-as-refused',
          last.kind === 'foreign' && last.contained === false,
          last);
        // The flush hook is how the private ledger is populated AT allocation, not only at the
        // end, so an aborted run still leaves root-verifiable ownership evidence.
        const flushed = [];
        const flushingCtx = createLiveContext({ flush: (snap) => flushed.push(snap) });
        flushingCtx.notePath('work-dir', work, true);
        flushingCtx.noteChild('chrome', 12345);
        flushingCtx.countStartup({ pid: 12345, exe: 'x' });
        record('O25s-ownership-flush-runs-at-allocation',
          flushed.length === 3
            && flushed[2].startupCount === 1
            && flushed[2].paths.length === 1
            && flushed[2].children.length === 1,
          { flushes: flushed.length, last: flushed.at(-1) });
      } finally {
        rmSync(work, { recursive: true, force: true });
      }
    }
  }

  // O26 - HEADER KEY-SET INTEGRITY, exercised independently of key order. A header with an
  // allowlist-external key in the CORRECT base order must still be rejected by the count check;
  // otherwise "fixed order" would silently tolerate extra payload.
  {
    const good = '[control-summary advisory=true untrusted=true visibilityMeasured=false emitted=2 observed=3 truncated=false capped=false]';
    const withExtra = good.replace('capped=false', 'capped=false labels=x');
    const extraParsed = parseControlHeader(withExtra);
    record('O26a-extra-key-rejected-despite-order', extraParsed.ok === false
      && String(extraParsed.reason).startsWith('key_count'),
      extraParsed);
    const withFewer = '[control-summary advisory=true untrusted=true visibilityMeasured=false emitted=2 observed=3 truncated=false]';
    record('O26b-fewer-key-rejected', parseControlHeader(withFewer).ok === false,
      parseControlHeader(withFewer));
  }

  // O27 - SELF-HASH LIVE GATE. Root supplies the frozen harness hash out of band; a LIVE run
  // MUST carry it and must match the actual file bytes. The value is never inferred from the
  // file itself, so the gate is not circular. Offline stays neutral (no env needed).
  {
    const dir = mkdtempSync(join(tmpdir(), 'br08-acc-selfhash-'));
    try {
      const zipName = 'opencode-browser-control-v9.9.9.zip';
      const zipBytes = Buffer.from('PK\u0003\u0004 stable');
      writeFileSync(join(dir, zipName), zipBytes);
      const manifestPath = join(dir, 'release-manifest.json');
      writeFileSync(manifestPath, `${JSON.stringify({
        schemaVersion: 1, name: 'opencode-browser-control', version: '9.9.9', zip: zipName,
        bytes: zipBytes.length, sha256: sha256(zipBytes),
        source: { commit: '0'.repeat(40), dirty: false, treeSha256: 'a'.repeat(64) },
      }, null, 2)}\n`);
      const selfSha = sha256File(HERE);
      const base = {
        manifestPath, artifactDir: dir, expectedSha: sha256(zipBytes),
        designSha: DESIGN_SHA_EXPECTED, probeSha: PROBE_SHA_EXPECTED, requireRun: false,
      };
      record('O27a-self-hash-is-computable', /^[0-9a-f]{64}$/.test(selfSha),
        { selfSha: selfSha.slice(0, 16) });

      // Correct root-supplied value: no self-hash block on the artifact gate.
      const matching = livePreconditions({ ...base, harnessExpected: selfSha });
      record('O27b-supplied-match-is-not-blocked',
        matching.selfSha === selfSha && !matching.blocked.includes('harness_sha_mismatch')
          && !matching.blocked.includes('harness_sha_absent_or_malformed'),
        { blocked: matching.blocked });

      // A WRONG root-supplied value is always a mismatch, even on the non-live path.
      const wrong = livePreconditions({ ...base, harnessExpected: 'f'.repeat(64) });
      record('O27c-supplied-mismatch-is-blocked',
        wrong.blocked.includes('harness_sha_mismatch'),
        { blocked: wrong.blocked });

      // The LIVE path must never run without the root-supplied hash: absence is a refusal.
      const liveAbsent = livePreconditions({ ...base, harnessExpected: '', requireRun: true });
      record('O27d-live-without-expected-hash-refused',
        liveAbsent.blocked.includes('harness_sha_absent_or_malformed'),
        { blocked: liveAbsent.blocked });

      // Malformed values are refused too (a near-miss is not a pass).
      const liveMalformed = livePreconditions({ ...base, harnessExpected: 'xyz', requireRun: true });
      record('O27e-live-malformed-hash-refused',
        liveMalformed.blocked.includes('harness_sha_absent_or_malformed'),
        { blocked: liveMalformed.blocked });

      // Offline absence stays neutral: no self-hash block, and it is never reported verified.
      record('O27f-absence-is-explicit', HARNESS_SHA256_PROVIDED === false
        ? !matching.blocked.includes('harness_sha_mismatch')
        : true,
        { provided: HARNESS_SHA256_PROVIDED, note: 'absence is neutral only when the gate is not live' });
      record('O27g-offline-needs-no-env',
        !livePreconditions({ ...base, harnessExpected: '' }).blocked.includes('harness_sha_absent_or_malformed')
          && !livePreconditions({ ...base, harnessExpected: '' }).blocked.includes('harness_sha_mismatch'),
        'offline controls never require BR08_EXPECTED_HARNESS_SHA256');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // O18 - EVIDENCE REDACTION. A bridge token or config secret must never be serialized. The
  // scrubber itself is falsified (a no-op scrubber must fail these), and its positive case
  // proves ordinary text survives.
  {
    // Synthetic redaction needle: test-only sentinel, split so no secret scanner can read it as
    // an assigned credential. Runtime value is byte-identical to the previous 32-hex literal.
    const token = ['a1b2c3d4e5f60718', '293a4b5c6d7e8f90'].join('');
    const other = 'ffeeddccbbaa99887766554433221100';
    const payload = {
      notes: [{ step: 'live.bridge', detail: { tokenRetained: false, raw: `ws://127.0.0.1:21000 ${token}` } }],
      error: `config rejected: token=${token}`,
      nested: { list: [other, 'harmless text'] },
      count: 3,
      keep: 'ordinary value',
    };
    const scrubbed = scrubSecrets(payload, [token, other]);
    const serialized = JSON.stringify(scrubbed);
    record('O18a-token-scrubbed', !serialized.includes(token) && !serialized.includes(other) && serialized.includes(REDACTED),
      { hasToken: serialized.includes(token), hasOther: serialized.includes(other) });
    record('O18b-shape-and-benign-values-preserved',
      scrubbed.count === 3 && scrubbed.keep === 'ordinary value' && scrubbed.nested.list.includes('harmless text')
        && Array.isArray(scrubbed.notes) && scrubbed.notes[0].detail.tokenRetained === false,
      'redaction does not destroy the report structure');
    // A no-op scrubber is the failure mode this control exists for.
    const noopScrub = (value) => value;
    record('O18c-noop-scrubber-would-fail', JSON.stringify(noopScrub(payload)).includes(token),
      'the unscrubbed payload does contain the token, so O18a is load-bearing');
    // Short strings are not treated as secrets (they would shred ordinary text).
    const short = scrubSecrets({ text: 'state=1 12 ab' }, ['12', 'ab']);
    record('O18d-short-values-not-redacted', short.text === 'state=1 12 ab', short.text);
    // Secrets are scrubbed in KEYS as well, so a config dump cannot smuggle one through a field name.
    const keyed = scrubSecrets({ [`prefix-${token}`]: 'v' }, [token]);
    record('O18e-keys-scrubbed', !JSON.stringify(keyed).includes(token) && JSON.stringify(keyed).includes(REDACTED),
      JSON.stringify(keyed).slice(0, 80));
  }
  return controls;
}

// ---------------------------------------------------------------------------------------
// LIVE PATH - frozen, unexecuted. Requires BR08_LIVE_BUDGET=1|2 and a clean artifact.
// Real packaged startBridge + exact browserId callToolExact("snapshot"). No mocked snapshot,
// no direct AX call counted as acceptance.
// ---------------------------------------------------------------------------------------
function livePreconditions({
  manifestPath = ARTIFACT_MANIFEST,
  artifactDir = ARTIFACT_DIR,
  expectedSha = EXPECTED_ARTIFACT_SHA256,
  harnessExpected = EXPECTED_HARNESS_SHA256,
  designSha = sha256File(DESIGN_DOC),
  probeSha = sha256File(PROBE_FILE),
  requireRun = true,
} = {}) {
  const blocked = [];
  if (requireRun) {
    if (!LIVE) blocked.push('live_not_requested');
    if (!(LIVE_BUDGET === 1 || LIVE_BUDGET === 2)) blocked.push('budget_not_authorized');
    if (LIVE_BUDGET > MAX_LIVE_STARTUPS) blocked.push('budget_exceeds_cap');
  }

  // A2 (root decision): the accepted design hash and the current cosmetic probe source hash
  // gate the RUN. The old executed platform binary is HISTORICAL EVIDENCE only and is never
  // a prerequisite: it is recorded, not demanded.
  if (designSha !== DESIGN_SHA_EXPECTED) blocked.push('design_hash_changed');
  if (probeSha !== PROBE_SHA_EXPECTED) blocked.push('probe_source_changed');

  // Root supplies the candidate hash out of band. An ABSENT expected hash is a refusal: the
  // manifest hash cannot authorize itself by being read from the same directory.
  if (!/^[0-9a-f]{64}$/.test(expectedSha)) blocked.push('expected_artifact_sha_absent_or_malformed');

  // Self-hash gate: non-circular (root supplies the value out of band), and MANDATORY on a live
  // run. Root checked the frozen hash by hand; the harness re-computes its own bytes and refuses
  // unless they equal the root-supplied value. Absence is a refusal for LIVE, never a bypass, and
  // it is not reported as "verified" anywhere.
  const selfSha = sha256File(HERE);
  const selfHashValid = /^[0-9a-f]{64}$/.test(String(harnessExpected || ''));
  if (requireRun) {
    if (!selfHashValid) blocked.push('harness_sha_absent_or_malformed');
    else if (selfSha !== harnessExpected) blocked.push('harness_sha_mismatch');
  } else if (selfHashValid && selfSha !== harnessExpected) {
    // Even with requireRun:false, a SUPPLIED wrong hash is a mismatch. Only absence is neutral.
    blocked.push('harness_sha_mismatch');
  }

  let artifact = null;
  if (!existsSync(manifestPath)) {
    blocked.push('artifact_manifest_absent');
    return { blocked, artifact, designSha, probeSha, selfSha };
  }

  let manifest = null;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    blocked.push(`artifact_manifest_unreadable:${String(error?.message ?? error)}`);
    return { blocked, artifact, designSha, probeSha, selfSha };
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    blocked.push('artifact_manifest_shape_invalid');
    return { blocked, artifact, designSha, probeSha, selfSha };
  }

  // Exact production manifest shape from the crawl lane. Anything else is a refusal rather
  // than a best-effort read of invented fields.
  const zip = manifest.zip;
  const manifestBytes = manifest.bytes;
  const manifestSha = manifest.sha256;
  const source = manifest.source;
  if (typeof zip !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*\.zip$/.test(zip) || basename(zip) !== zip) {
    blocked.push('artifact_zip_name_not_canonical');
  }
  if (!isInt(manifestBytes) || manifestBytes <= 0) blocked.push('artifact_manifest_bytes_invalid');
  if (typeof manifestSha !== 'string' || !/^[0-9a-f]{64}$/.test(manifestSha)) blocked.push('artifact_manifest_sha_invalid');
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    blocked.push('artifact_source_absent');
  } else {
    if (typeof source.commit !== 'string' || !/^[0-9a-f]{40}$/.test(source.commit)) blocked.push('artifact_source_commit_invalid');
    if (source.dirty !== false) blocked.push('artifact_source_dirty');
    if (typeof source.treeSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(source.treeSha256)) blocked.push('artifact_source_tree_invalid');
  }

  if (typeof zip !== 'string' || basename(zip) !== zip) return { blocked, artifact, designSha, probeSha, selfSha, manifest };

  const artifactRoot = resolve(artifactDir);
  const zipPath = resolve(artifactRoot, zip);
  if (!zipPath.startsWith(artifactRoot + sep)) {
    blocked.push('artifact_zip_escapes_artifact_dir');
    return { blocked, artifact, designSha, probeSha, selfSha, manifest };
  }
  if (!existsSync(zipPath)) {
    blocked.push('artifact_zip_absent');
    return { blocked, artifact, designSha, probeSha, selfSha, manifest };
  }

  const actualBytes = statSync(zipPath).size;
  const actualSha = sha256(readFileSync(zipPath));
  if (isInt(manifestBytes) && actualBytes !== manifestBytes) blocked.push(`artifact_bytes_mismatch:${actualBytes}!=${manifestBytes}`);
  if (typeof manifestSha === 'string' && actualSha !== manifestSha) blocked.push('artifact_sha_mismatch');
  if (/^[0-9a-f]{64}$/.test(expectedSha) && actualSha !== expectedSha) blocked.push('artifact_expected_sha_mismatch');

  artifact = {
    zip,
    path: zipPath,
    bytes: actualBytes,
    sha256: actualSha,
    manifestSha256: manifestSha ?? null,
    expectedSha256: /^[0-9a-f]{64}$/.test(expectedSha) ? expectedSha : null,
    version: typeof manifest.version === 'string' ? manifest.version : null,
    source: source ?? null,
  };
  return { blocked, artifact, designSha, probeSha, selfSha, manifest };
}

function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  return [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium',
  ].find((candidate) => existsSync(candidate)) ?? null;
}

/**
 * Resolve the npm CLI that belongs to the RUNNING Node executable. This is a real npm
 * implementation invoked as `node <npm-cli.js>`, not a shell/cmd wrapper and not a new
 * dependency. `require.resolve('npm/bin/npm-cli.js')` fails with MODULE_NOT_FOUND on a normal
 * Node install (npm's package `exports` do not expose that path), so the candidates here are
 * the ACTUAL executable-adjacent files, mirroring the accepted crawl harness pattern.
 * Fails closed (null) before any install child is spawned.
 */
function resolveNpmCli({ execPath = process.execPath, env = process.env, exists = existsSync } = {}) {
  const candidates = [];
  const fromEnv = env?.npm_execpath;
  if (typeof fromEnv === 'string' && fromEnv.endsWith('.js') && exists(fromEnv)) candidates.push(fromEnv);
  candidates.push(join(dirname(execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'));
  candidates.push(join(dirname(execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'));
  return candidates.find((candidate) => exists(candidate)) ?? null;
}

/**
 * Resolve the packaged MCP SDK through the REAL package manifest (`mcp/package.json`), then
 * require the resolved file to stay inside that package's own `node_modules`. Rooting at the
 * manifest is required because the SDK ships an `exports` map: `.../@modelcontextprotocol/
 * sdk/client/index.js` does not exist in a real npm install, so a layout-guess path fails.
 * Containment means an ancestor or global SDK can never be borrowed and passed off as packaged
 * proof. Mirrors the accepted crawl-harness pattern; imports nothing from it.
 */
function resolvePackagedSdk(unpacked, { exists = existsSync, requireFrom = createRequire } = {}) {
  const mcpDir = join(unpacked, 'mcp');
  const pkgJson = join(mcpDir, 'package.json');
  const modulesRoot = resolve(mcpDir, 'node_modules');
  if (!exists(pkgJson)) throw new Error(`packaged mcp/package.json missing: ${pkgJson}`);
  const req = requireFrom(pkgJson);
  const inside = (spec) => {
    const resolvedPath = req.resolve(spec);
    const check = containedSdkPath(modulesRoot, resolvedPath);
    if (!check.ok) throw new Error(`sdk_resolution_escaped_packaged_node_modules:${spec}:${resolvedPath}`);
    return resolvedPath;
  };
  return {
    clientPath: inside('@modelcontextprotocol/sdk/client/index.js'),
    stdioPath: inside('@modelcontextprotocol/sdk/client/stdio.js'),
  };
}

/**
 * Real packaged SDK loader. Split from the opener so offline controls can exercise the SAME
 * ownership/teardown logic with a transport that has the real shape (start/close/pid getter)
 * without spawning a process. Production always takes the packaged manifest path.
 */
async function loadPackagedSdkClasses(unpacked) {
  const sdk = resolvePackagedSdk(unpacked);
  const { Client } = await import(pathToFileURL(sdk.clientPath).href);
  const { StdioClientTransport } = await import(pathToFileURL(sdk.stdioPath).href);
  return { Client, StdioClientTransport, clientPath: sdk.clientPath, stdioPath: sdk.stdioPath };
}

/**
 * Read the installed SDK transport's DOCUMENTED `pid` getter (sdk 1.32.1:
 * `get pid() { return this._process?.pid ?? null; }`). No fallback field is invented: a missing
 * getter or a non-integer value is reported as unobserved, never guessed.
 */
function transportPid(transport) {
  if (!transport || typeof transport !== 'object') return null;
  try {
    const value = transport.pid;
    return Number.isInteger(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

/** Bounded observation of a child PID that may arrive just after `start()` resolves. */
async function awaitTransportPid(transport, ms = 2_000, pollMs = 25) {
  const started = Date.now();
  for (;;) {
    const pid = transportPid(transport);
    if (pid !== null) return { pid, waitedMs: Date.now() - started };
    if (Date.now() - started >= ms) return { pid: null, waitedMs: Date.now() - started };
    await new Promise((resolveWait) => setTimeout(resolveWait, pollMs));
  }
}

/** Bounded exact-own-PID settlement: the only accepted proof that a child left. */
async function awaitPidGone(pid, ms, pollMs = 50) {
  const started = Date.now();
  if (!Number.isInteger(pid) || pid <= 0) return { gone: null, waitedMs: 0 };
  for (;;) {
    if (pidIsGone(pid) === true) return { gone: true, waitedMs: Date.now() - started };
    if (Date.now() - started >= ms) return { gone: pidIsGone(pid) === true, waitedMs: Date.now() - started };
    await new Promise((resolveWait) => setTimeout(resolveWait, pollMs));
  }
}

/**
 * Open ONE real public MCP stdio session against the OWNED bridge/browserId.
 *
 * Composition: the packaged `mcp/src/index.js` entry point is spawned DIRECTLY. The packaged
 * `mcp/launcher.mjs` is deliberately NOT used: it spawns the server as a GRANDCHILD, so
 * `transport.pid` identifies only the intermediate launcher and killing it would not prove the
 * actual server left. A direct entry has exactly one child, which is the SDK transport's `pid`.
 *
 * Ownership (installed SDK contract, checked before writing this):
 *   - `new StdioClientTransport(...)` allocates nothing; the process is spawned synchronously
 *     inside `start()`, which `Client.connect()` awaits.
 *   - `transport.pid` is a getter over that single child.
 *   - `transport.close()` clears that reference, so the PID must be captured BEFORE close.
 * The transport is registered with its ownership record BEFORE `connect()`, and the pid is read
 * at the actual allocation point. A child that never yields a PID is a REFUSED session, never a
 * silent pass.
 */
async function openPublicStdio({
  unpacked, bridgeUrl, token, registry, ctx, label = 'public-stdio',
  loadSdk = loadPackagedSdkClasses, exists = existsSync, pidWaitMs = 2_000, connectMs = 30_000,
}) {
  const entry = join(unpacked, 'mcp', 'src', 'index.js');
  if (!exists(entry)) return { ok: false, reason: 'packaged_entry_missing', detail: entry };
  ctx?.notePath?.('public-stdio-entry', entry, resolve(entry).startsWith(resolve(unpacked) + sep));
  const sdk = await loadSdk(unpacked);
  const { Client } = sdk;
  const { StdioClientTransport } = sdk;
  if (typeof Client !== 'function' || typeof StdioClientTransport !== 'function') {
    return { ok: false, reason: 'sdk_exports_unusable', detail: { client: typeof Client, stdio: typeof StdioClientTransport } };
  }

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [entry],
    cwd: join(unpacked, 'mcp'),
    // The child is a NEW process: it must be told which bridge to attach to. It never inherits
    // a foreign port from this harness's own environment.
    env: {
      ...process.env,
      OPENCODE_CHROME_PORT: new URL(bridgeUrl).port,
      OPENCODE_CHROME_TOKEN: String(token ?? ''),
      OPENCODE_MCP_PROFILE: 'full',         // the projection tests need budgetTokens too
      // Ambient budget caps would truncate the public text before the join can read it, turning
      // a real positive into a confusing failure. Budget is set PER CALL by the cases instead.
      OPENCODE_MCP_BUDGET_TOKENS: '0',
    },
    stderr: 'pipe',
  });

  // Ownership record, created at allocation and stored on the registry entry itself. It is the
  // proof root can use later: exact paths are added to the live context at allocation, and the
  // child PID is authoritative here, not re-read after close() has already cleared it.
  const ownership = {
    kind: label,
    entry,
    cwd: join(unpacked, 'mcp'),
    spawnAttempted: false,
    spawnResolved: false,
    spawnRejected: false,
    pidAtStart: null,
    pidAfterConnect: null,
    connect: 'not_started',
    closeRequestedAt: null,
  };

  // `start()` spawns synchronously inside its promise executor, so the PID is read immediately
  // after the call (ACTUAL allocation point) and again after it resolves.
  const originalStart = typeof transport.start === 'function' ? transport.start.bind(transport) : null;
  if (originalStart) {
    transport.start = async function br08ObservedStart() {
      ownership.spawnAttempted = true;
      let started;
      try {
        started = originalStart();
      } catch (error) {
        ownership.spawnRejected = true;
        throw error;
      }
      ownership.pidAtStart = transportPid(transport);
      try {
        const out = await started;
        ownership.spawnResolved = true;
        if (ownership.pidAtStart === null) ownership.pidAtStart = transportPid(transport);
        return out;
      } catch (error) {
        ownership.spawnRejected = true;
        if (ownership.pidAtStart === null) ownership.pidAtStart = transportPid(transport);
        throw error;
      }
    };
  }

  // Registered BEFORE connect: a transport that exists but never opened must still be closable,
  // and the ownership record must survive a throw. `closeTransport` is IDEMPOTENT and shared with
  // teardown so the child is asked to leave exactly once, no matter which path runs first.
  let closePromise = null;
  const closeTransport = () => {
    if (closePromise === null) {
      ownership.closeRequestedAt = new Date().toISOString();
      closePromise = (async () => {
        try { await transport.close?.(); } catch { /* owned */ }
      })();
    }
    return closePromise;
  };
  ownership.closeTransport = closeTransport;
  registry.own(label, transport, closeTransport, ownership);
  ctx?.noteChild?.(label, transportPid(transport));

  const client = new Client({ name: 'br08-public-acceptance', version: '1.0.0' });
  try {
    await withDeadline(client.connect(transport), connectMs, `${label}-connect`, () => { closeTransport().catch(() => {}); });
  } catch (error) {
    ownership.connect = 'failed';
    // A child may have been allocated even though connect failed (or timed out). Observe the
    // documented PID getter for a bounded window; a timeout-cleared reference is not re-invented.
    const late = await awaitTransportPid(transport, pidWaitMs);
    const pid = ownership.pidAtStart ?? late.pid;
    ownership.pidAfterConnect = pid;
    ctx?.noteChild?.(`${label}-after-connect`, pid);
    return { ok: false, reason: 'public_stdio_connect_failed', detail: String(error?.message ?? error), pid, transport, ownership };
  }

  ownership.connect = 'ok';
  const observed = await awaitTransportPid(transport, pidWaitMs);
  const pid = ownership.pidAtStart ?? observed.pid;
  ownership.pidAfterConnect = pid;
  ctx?.noteChild?.(`${label}-after-connect`, pid);
  if (pid === null) {
    // A spawned child whose ownership cannot be proven must not be used for acceptance cases.
    // Ask it to leave before returning, so the refusal does not itself leak a process; teardown
    // still reports the unproven PID as a cleanup failure (never a clean pass).
    try { await closeTransport(); } catch { /* teardown re-checks */ }
    return {
      ok: false,
      reason: 'public_stdio_pid_unobserved',
      detail: { spawnAttempted: ownership.spawnAttempted, spawnResolved: ownership.spawnResolved, waitedMs: observed.waitedMs },
      pid: null,
      transport,
      ownership,
    };
  }
  return { ok: true, client, transport, pid, ownership };
}


/**
 * Launch, pair and prove identity. Every resource is registered at allocation; the deadline
 * cancels owned children; nothing enumerates or kills foreign processes.
 *
 * Startup accounting is bound to the ACTUAL spawn allocation, not to a successful return.
 * `ctx` is passed in by the caller (created before any work) so the count survives a throw,
 * a timeout, or a partial startup that never reaches the pairing stage.
 *
 * Covered seams (copied as PATTERNS from test/live/crawl-guard.mjs, never imported):
 *   DevToolsActivePort discovery, Extensions.loadUnpacked, exact worker-target URL identity,
 *   worker handshake (Runtime.enable + Runtime.runIfWaitingForDebugger) BEFORE evaluate,
 *   popup `oc:get-status`/`oc:set-config`, bridge listBrowsers, instanceId equality,
 *   callToolExact routing proof via data.browserId.
 */
async function liveSession({ artifact, registry, deadlineAt, record, ctx, spawnFn = spawn, chromePathFn = chromePath, prepareFn = null, npmCliFn = resolveNpmCli }) {
  const chrome = chromePathFn();
  if (!chrome) return { ok: false, reason: 'browser_missing' };

  const work = registry.own('work-dir', mkdtempSync(join(tmpdir(), 'br08-acc-')), null);
  const workContained = containedScratchPath(work, 'br08-acc-');
  // Ownership evidence, recorded at ALLOCATION: the exact paths this run created, so root can
  // verify removal afterwards without listing or deleting anything it does not own.
  ctx?.notePath?.('work-dir', work, workContained);
  if (!workContained) return { ok: false, reason: 'work_dir_uncontained' };
  const profile = join(work, 'profile');
  const unpacked = join(work, 'extension');
  ctx?.notePath?.('profile', profile, containedScratchPath(profile, 'profile', work));
  ctx?.notePath?.('unpacked-extension', unpacked, resolve(unpacked).startsWith(resolve(work) + sep));

  try {
    if (prepareFn) {
      // Test seam: the real unpack/npm stages are replaced by an injected preparation step.
      // Used only by the offline startup-accounting control; production passes null.
      const prepared = await prepareFn({ work, profile, unpacked });
      if (prepared?.ok === false) return { ok: false, reason: prepared.reason ?? 'prepare_failed', detail: prepared.detail ?? null };
    } else {
      const release = await import(new URL('../../scripts/release.mjs', import.meta.url).href);
      const zipBuf = readFileSync(artifact.path ?? join(ARTIFACT_DIR, artifact.zip));
      for (const entry of release.readZip(zipBuf)) {
        const target = resolve(unpacked, entry.name);
        if (!target.startsWith(resolve(unpacked) + sep)) throw new Error('zip entry escapes unpack dir');
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, entry.data);
      }
      // The shipped lock is the only install path; deps are never added or changed here.
      const npmCli = npmCliFn();
      if (!npmCli) return { ok: false, reason: 'npm_cli_missing' };
      // Register + count the install child the moment it exists.
      const install = spawnFn(process.execPath, [npmCli, 'ci', '--ignore-scripts', '--no-audit', '--no-fund'], {
        cwd: join(unpacked, 'mcp'), windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'],
      });
      registry.own('npm-ci', install, () => { if (install.exitCode === null) install.kill('SIGTERM'); });
      ctx?.noteChild?.('npm-ci', install.pid ?? null);
      const installExit = await withDeadline(
        new Promise((done) => install.once('exit', (code) => done(code))),
        Math.min(120_000, Math.max(1, deadlineAt - Date.now())),
        'npm-ci',
        () => { try { install.kill('SIGTERM'); } catch { /* owned */ } },
      ).catch(() => null);
      if (installExit !== 0) return { ok: false, reason: 'packaged_mcp_install_failed', detail: String(installExit) };
    }
  } catch (error) {
    return { ok: false, reason: 'artifact_unpack_failed', detail: String(error?.message ?? error) };
  }

  // Startup is counted at the moment the process is ALLOCATED, before any await can fail.
  // A later partial startup therefore reports startups>=1 instead of a false 0.
  const browser = spawnFn(chrome, [
    '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-sync',
    '--disable-component-update', '--disable-background-networking', '--enable-extensions',
    '--enable-unsafe-extension-debugging', '--site-per-process', '--remote-debugging-port=0',
    `--user-data-dir=${profile}`, 'about:blank',
  ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  registry.own('chrome', browser, () => { if (browser.exitCode === null) browser.kill('SIGTERM'); });
  const startup = ctx?.countStartup?.({ pid: browser.pid ?? null, exe: chrome, at: new Date().toISOString() }) ?? null;
  record('live.startup-allocation', startup);
  let exitEvent = null;
  browser.once('exit', (code, signal) => { exitEvent ??= { code: code ?? null, signal: signal ?? null, at: Date.now() }; });

  const sockets = [];
  const connect = async (url, label = 'ws') => {
    // Registered at CREATION, before any handler or await: a socket that exists but is not
    // registered cannot be released by the owned registry.
    const socket = new WebSocket(url);
    sockets.push(socket);
    registry.own('ws', socket, () => {
      try { if (socket.readyState === 0 || socket.readyState === 1) socket.close(); } catch { /* owned */ }
    });

    let seq = 0;
    const pending = new Map();
    let closedError = null;
    const failPending = (reason) => {
      closedError = closedError ?? reason;
      for (const [, waiter] of [...pending.entries()]) {
        clearTimeout(waiter.timer);
        waiter.reject(closedError);
      }
      pending.clear();
    };

    // onclose is installed BEFORE onopen/onmessage. A socket that closes during the open
    // handshake must settle the open waiter instead of leaving it armed until its timeout.
    const openResult = new Promise((res, rej) => {
      socket.onopen = () => res('open');
      socket.onerror = () => rej(new Error(`${label}: ws_error`));
      socket.onclose = (event) => {
        const reason = new Error(`${label}: ws_closed_before_open code=${event?.code ?? '?'}`);
        failPending(reason);
        rej(reason);
      };
    });
    await withDeadline(openResult, 10_000, `${label}-open`, () => {
      try { socket.close(); } catch { /* owned */ }
    }).catch((error) => { throw error instanceof DeadlineError ? new Error(`${label}: open deadline exceeded (socket closed)`) : error; });

    // Post-open terminal handlers: any close now fails every in-flight command AND clears
    // each command's own timer, so a late timeout cannot retain a pending entry.
    socket.onclose = (event) => failPending(new Error(`${label}: ws_closed code=${event?.code ?? '?'}`));
    socket.onerror = () => failPending(new Error(`${label}: ws_error_after_open`));
    socket.onmessage = (event) => {
      let msg; try { msg = JSON.parse(String(event.data)); } catch { return; }
      if (!msg.id) return;
      const waiter = pending.get(msg.id);
      if (!waiter) return;
      pending.delete(msg.id);
      clearTimeout(waiter.timer);
      if (msg.error) waiter.reject(new Error(msg.error.message));
      else waiter.resolve(msg.result);
    };

    const send = (method, params = {}, timeoutMs = 15_000) => new Promise((res, rej) => {
      if (closedError) return rej(closedError);
      const id = ++seq;
      const timer = setTimeout(() => {
        const waiter = pending.get(id);
        pending.delete(id);
        rej(new Error(`CDP_TIMEOUT ${method}`));
        // The entry is gone and its timer has fired; nothing is retained.
        return waiter;
      }, timeoutMs);
      timer.unref?.();
      pending.set(id, {
        timer,
        resolve: (v) => res(v),
        reject: (e) => rej(e),
      });
      try { socket.send(JSON.stringify({ id, method, params })); } catch (error) { failPending(new Error(`${label}: ws_send_failed ${error?.message ?? error}`)); rej(error); }
    });
    return { send, socket, label, close: () => { try { socket.close(); } catch { /* owned */ } }, pendingCount: () => pending.size };
  };

  const portFile = join(profile, 'DevToolsActivePort');
  let debugPort = null;
  for (let i = 0; i < 400 && debugPort === null; i += 1) {
    if (browser.exitCode !== null) return { ok: false, reason: 'browser_exited_early', exitEvent };
    if (existsSync(portFile)) {
      const value = Number(readFileSync(portFile, 'utf8').split('\n')[0]);
      if (Number.isInteger(value) && value > 0) debugPort = value;
    } else await new Promise((r) => setTimeout(r, 50));
  }
  if (debugPort === null) return { ok: false, reason: 'browser_no_debug_port', exitEvent };
  record('live.debug-port', debugPort);

  const versionInfo = await fetchJson(`http://127.0.0.1:${debugPort}/json/version`, 10_000, 'devtools-version');
  const browserConn = await connect(versionInfo.webSocketDebuggerUrl);
  const installed = await browserConn.send('Extensions.loadUnpacked', { path: unpacked });
  if (!installed?.id) return { ok: false, reason: 'extension_not_installed' };
  record('live.extension-id', installed.id);

  // Exact manifest/runtime identity: the packaged manifest must be what this run installs.
  const manifest = JSON.parse(readFileSync(join(unpacked, 'manifest.json'), 'utf8'));
  const workerUrl = `chrome-extension://${installed.id}/${manifest?.background?.service_worker || 'background.js'}`;
  record('live.manifest-identity', { name: manifest.name, version: manifest.version, manifestVersion: manifest.manifest_version, workerUrl });

  // Worker discovery by EXACT own URL, with handshake before the identity evaluate.
  let worker = null;
  let lastProblem = null;
  for (let i = 0; i < 240 && !worker; i += 1) {
    if (Date.now() > deadlineAt) return { ok: false, reason: 'deadline_exceeded', lastProblem };
    const targets = await fetchJson(`http://127.0.0.1:${debugPort}/json/list`, 10_000, `devtools-list-worker-${i}`);
    const own = targets.find((t) => t.type === 'service_worker' && t.url === workerUrl);
    if (own?.webSocketDebuggerUrl) {
      let conn = null;
      try {
        conn = await connect(own.webSocketDebuggerUrl);
        await conn.send('Runtime.enable', {}).catch(() => {});
        await conn.send('Runtime.runIfWaitingForDebugger', {}).catch(() => {});
        const identity = await conn.send('Runtime.evaluate', {
          expression: '({ready: typeof chrome!=="undefined" && !!chrome.runtime, name: (typeof chrome!=="undefined"&&chrome.runtime)?chrome.runtime.getManifest().name:null, version: (typeof chrome!=="undefined"&&chrome.runtime)?chrome.runtime.getManifest().version:null, href: location.href})',
          returnByValue: true,
        });
        const value = identity?.result?.value ?? null;
        if (value?.ready === true && value.name === manifest.name && value.version === manifest.version) {
          worker = conn;
          record('live.worker-identity', value);
          break;
        }
        lastProblem = { attempt: i, value, exception: identity?.exceptionDetails?.text ?? null };
      } catch (error) {
        lastProblem = { attempt: i, transport: String(error?.message ?? error) };
      }
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  if (!worker) return { ok: false, reason: 'extension_worker_not_found', lastProblem };

  // Real bridge owner. Exact private port; never 18760. The bridge MUST be the server that owns
  // this exact port: silently attaching to a foreign bridge (client mode) would run the whole
  // acceptance against someone else's extension and would prove nothing about this session.
  const bridgePort = 20000 + Math.floor(Math.random() * 20000);
  process.env.OPENCODE_CHROME_PORT = String(bridgePort);
  const { startBridge } = await import(new URL('../../mcp/src/bridge.js', import.meta.url).href);
  const bridge = await startBridge();
  registry.own('bridge', bridge, async () => { try { await bridge.stop?.(); } catch { /* owned */ } });
  const bridgeOwned = bridge?.mode === 'server' && Number(bridge?.port) === bridgePort;
  record('live.bridge', { mode: bridge.mode ?? null, port: bridge.port ?? null, expectedPort: bridgePort, owned: bridgeOwned, tokenRetained: false });
  if (!bridgeOwned) {
    return { ok: false, reason: 'bridge_not_owned_server', detail: { mode: bridge?.mode ?? null, port: bridge?.port ?? null, expectedPort: bridgePort } };
  }
  const bridgeUrl = `ws://127.0.0.1:${bridgePort}`;
  const token = randomBytes(16).toString('hex');

  // Configure the extension through its own popup surface, then verify through status.
  const popupCreated = await browserConn.send('Target.createTarget', { url: `chrome-extension://${installed.id}/popup.html`, background: true });
  let popupTarget = null;
  for (let i = 0; i < 200 && !popupTarget; i += 1) {
    const targets = await fetchJson(`http://127.0.0.1:${debugPort}/json/list`, 10_000, `devtools-list-popup-${i}`);
    popupTarget = targets.find((t) => t.id === popupCreated?.targetId && t.webSocketDebuggerUrl) ?? null;
    if (!popupTarget) await new Promise((r) => setTimeout(r, 50));
  }
  if (!popupTarget) return { ok: false, reason: 'extension_popup_unavailable' };
  const popup = await connect(popupTarget.webSocketDebuggerUrl);
  const evalPopup = async (expression) => {
    const out = await popup.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    return out?.result?.value ?? null;
  };
  const status = () => evalPopup('new Promise((res)=>{try{chrome.runtime.sendMessage({type:"oc:get-status"},(v)=>res(v??null))}catch(e){res({ok:false,error:String(e)})}})');
  const setConfig = (config) => evalPopup(`new Promise((res)=>{try{chrome.runtime.sendMessage({type:"oc:set-config",config:${JSON.stringify(config)}},(v)=>res(v??null))}catch(e){res({ok:false,error:String(e)})}})`);

  const desired = { bridgeUrl, token, allowRawCdp: false, preventFocusSteal: true };
  await setConfig(desired);
  let applied = false;
  for (let i = 0; i < 200 && !applied; i += 1) {
    if (Date.now() > deadlineAt) return { ok: false, reason: 'deadline_exceeded_config' };
    const s = await status();
    if (s?.ok && s.status?.config?.bridgeUrl === bridgeUrl) { applied = true; break; }
    await new Promise((r) => setTimeout(r, 50));
  }
  if (!applied) return { ok: false, reason: 'extension_config_failed' };
  record('live.config-applied', { bridgeUrl, tokenRetained: false });

  // Pairing: the bridge must list the extension AND its own instanceId must equal that id.
  let browserId = null;
  for (let i = 0; i < 300 && !browserId; i += 1) {
    if (Date.now() > deadlineAt) return { ok: false, reason: 'deadline_exceeded_pairing' };
    const seen = await bridge.listBrowsers();
    const s = await status();
    const instanceId = s?.status?.identity?.instanceId ?? null;
    if (Array.isArray(seen) && instanceId && seen.some((b) => b.id === instanceId)) browserId = instanceId;
    else await new Promise((r) => setTimeout(r, 50));
  }
  if (!browserId) return { ok: false, reason: 'extension_not_paired' };
  record('live.browserId', { id: browserId, equalsExtensionId: browserId === installed.id });

  const exact = (name, args, timeoutMs = 60_000) => bridge.callToolExact(name, args, browserId, timeoutMs);
  const routing = await exact('status', {});
  if (routing?.data?.browserId !== browserId) return { ok: false, reason: 'exact_routing_unproven' };
  record('live.exact-routing', { browserId: routing.data.browserId });

  return {
    ok: true, browserId, exact, bridge, browserConn, popup, worker, debugPort, bridgePort, token,
    // Public stdio projection needs the EXACT packaged dir, the OWN bridge URL and the SAME
    // owned registry/context, so the SDK child is tracked by the same teardown as every other
    // owned resource. Nothing here is a copy of a mutable value.
    unpacked, bridgeUrl, registry, ctx,
    // Read the closure variable live; a copied value would be frozen at null.
    get exitEvent() { return exitEvent; },
    startedAt: Date.now(),
  };
}

/**
 * Bounded child-settlement observation. A real child can be settled with `exitCode===null`
 * AND `signalCode==='SIGTERM'` (observed Windows lifecycle boundary), so code alone is not a
 * settlement test. An exit event that ALREADY fired must never be awaited again: that would
 * wait forever for a second `exit`. Returns a receipt with the source of the proof.
 */
async function awaitChildSettled(child, ms, label) {
  if (!child) return { settled: false, source: 'no_child', code: null, signal: null };
  const already = child.exitCode !== null || child.signalCode !== null;
  if (already) {
    return {
      settled: true,
      source: child.exitCode !== null ? 'exitCode_set' : 'signalCode_set',
      code: child.exitCode ?? null,
      signal: child.signalCode ?? null,
    };
  }
  const outcome = await withDeadline(
    new Promise((done) => child.once('exit', (code, signal) => done({ code: code ?? null, signal: signal ?? null }))),
    Math.max(1, ms),
    label,
    () => {},
  ).then((value) => ({ settled: true, source: 'exit_event', ...value })).catch(() => null);
  if (outcome) return outcome;
  // No exit event inside the bound: re-read the live fields, because an exit may have landed
  // between the last check and the deadline.
  if (child.exitCode !== null || child.signalCode !== null) {
    return {
      settled: true,
      source: 'fields_after_deadline',
      code: child.exitCode ?? null,
      signal: child.signalCode ?? null,
    };
  }
  return { settled: false, source: 'timeout', code: child.exitCode ?? null, signal: child.signalCode ?? null };
}

/** Exact-own-PID liveness probe. Never scans or kills foreign processes. */
function pidIsGone(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try { process.kill(pid, 0); return false; } catch (error) { return error?.code === 'ESRCH'; }
}

/**
 * A PID that is provably NOT alive on this host, for offline ownership controls. Probing is
 * bounded and read-only: nothing is killed, and the candidate is verified gone before use, so a
 * hard-coded number that happens to be live on another machine cannot flip a control.
 */
function findDeadPid(seed = 900_000_000, span = 1_000) {
  for (let pid = seed; pid < seed + span; pid += 1) {
    if (pidIsGone(pid) === true) return pid;
  }
  return null;
}

async function teardownLive(session, registry, { closeMs = 8_000, settleMs = 10_000, killMs = 5_000 } = {}) {
  const observed = {
    browserCloseAttempted: false,
    browserCloseSent: false,
    browserCloseAcked: false,
    browserCloseDispatchedAt: null,
    browserCloseSkippedReason: null,
    socketsWereOpenAtBrowserClose: null,
    pendingAtBrowserClose: null,
    exitEvent: null,
    naturalExit: false,
    pidGone: null,
    pidProof: null,
    profileContained: null,
    profileRemoved: null,
    profileRemovalWithheld: false,
    npmSettlement: null,
    chromeSettlement: null,
    publicStdio: null,
  };

  // 1. Browser.close FIRST, while every debug connection is still live. `browserCloseSent` is
  //    set at the ACTUAL socket dispatch: if the socket was already closed or the send never
  //    left, it stays false. A real Chrome may close the connection before its ACK arrives, so
  //    a missing acknowledgement is recorded separately and never invented.
  const conn = session.browserConn ?? null;
  if (conn) {
    observed.browserCloseAttempted = true;
    const ready = conn.socket?.readyState === 1;
    observed.socketsWereOpenAtBrowserClose = ready;
    observed.pendingAtBrowserClose = conn.pendingCount?.() ?? null;
    if (!ready) {
      observed.browserCloseSkippedReason = 'socket_not_open';
    } else if (typeof conn.send !== 'function') {
      observed.browserCloseSkippedReason = 'no_send_path';
    } else {
      // The dispatch is recorded synchronously as the send is issued, before any await can
      // swallow the outcome. `send()` throws only when the message cannot leave the socket.
      let dispatched = false;
      try {
        const pendingClose = conn.send('Browser.close', {});
        dispatched = true;
        observed.browserCloseDispatchedAt = Date.now();
        await withDeadline(pendingClose, closeMs, 'Browser.close', () => {})
          .then(() => { observed.browserCloseAcked = true; })
          .catch(() => {});
      } catch {
        dispatched = false;
      }
      observed.browserCloseSent = dispatched;
      if (!dispatched) observed.browserCloseSkippedReason = 'dispatch_failed';
    }
  } else {
    observed.browserCloseSkippedReason = 'no_browser_connection';
  }

  // 2. Wait for the owned children to settle naturally before touching sockets or profile.
  //    Both the npm install child and the Chrome child are tracked; a killed-but-unsettled
  //    child is NOT settlement, so an exit receipt OR a set exitCode/signalCode is required.
  const chromeEntry = registry.entries.find((e) => e.kind === 'chrome');
  const child = chromeEntry?.handle ?? null;
  const npmEntry = registry.entries.find((e) => e.kind === 'npm-ci');
  const npmChild = npmEntry?.handle ?? null;

  // The public stdio transport owns a REAL child process. Closing the transport requests its
  // exit, but only an observed settlement proves it; its PID must also be gone before the
  // packaged directory is removed. Recorded now, judged AFTER `failures` exists.
  //
  // The PID is taken from the OWNERSHIP RECORD written at allocation, not re-read from the
  // handle: the SDK getter is backed by the live child and returns null once close() clears it.
  // A transport that never produced a PID is reported as unproven, never as "clean".
  const publicEntry = registry.entries.find((e) => e.kind === 'public-stdio');
  const publicTransport = publicEntry?.handle ?? null;
  const publicOwnership = publicEntry?.meta ?? null;
  let publicPid = null;
  if (publicTransport) {
    const ownedPid = Number.isInteger(publicOwnership?.pidAfterConnect)
      ? publicOwnership.pidAfterConnect
      : (Number.isInteger(publicOwnership?.pidAtStart) ? publicOwnership.pidAtStart : null);
    publicPid = ownedPid ?? transportPid(publicTransport);
    if (publicPid === null) {
      // Last chance: the child may still be observable before close clears the reference.
      publicPid = (await awaitTransportPid(publicTransport, 500)).pid;
    }
    observed.publicStdio = {
      pid: publicPid,
      pidSource: ownedPid !== null ? 'ownership_record' : 'live_transport',
      closed: false,
      closeError: null,
      pidGone: null,
      pidGoneWaitedMs: null,
      ownership: publicOwnership
        ? {
          spawnAttempted: publicOwnership.spawnAttempted === true,
          spawnResolved: publicOwnership.spawnResolved === true,
          spawnRejected: publicOwnership.spawnRejected === true,
          connect: publicOwnership.connect ?? null,
        }
        : null,
    };
    try {
      // Reuse the allocation-time idempotent closer when present, so the child is asked to leave
      // exactly once (a second close on a cleared transport proves nothing).
      const closeOnce = typeof publicOwnership?.closeTransport === 'function'
        ? publicOwnership.closeTransport
        : () => publicTransport.close?.();
      await withDeadline(closeOnce(), 15_000, 'public-stdio-close', () => {});
      observed.publicStdio.closed = true;
    } catch (error) {
      observed.publicStdio.closeError = String(error?.message ?? error);
    }
    if (publicPid !== null) {
      const settlement = await awaitPidGone(publicPid, Math.max(settleMs, killMs));
      observed.publicStdio.pidGone = settlement.gone;
      observed.publicStdio.pidGoneWaitedMs = settlement.waitedMs;
    }
  }

  if (npmChild) {
    observed.npmSettlement = await awaitChildSettled(npmChild, settleMs, 'owned-npm-exit');
    // A release callback may kill the child, but only a settlement receipt proves it left.
    if (!observed.npmSettlement.settled) {
      try { if (npmChild.exitCode === null && npmChild.signalCode === null) npmChild.kill('SIGTERM'); } catch { /* owned */ }
      observed.npmSettlement = await awaitChildSettled(npmChild, killMs, 'owned-npm-exit-after-kill');
    }
  }

  if (child) {
    observed.chromeSettlement = await awaitChildSettled(child, settleMs, 'owned-chrome-exit');
    // An early-return path may already have emitted `exit` before teardown ran; that receipt is
    // also visible through the live fields and is not awaited twice.
    if (!observed.chromeSettlement.settled) {
      try { if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM'); } catch { /* owned */ }
      observed.chromeSettlement = await awaitChildSettled(child, killMs, 'owned-chrome-exit-after-kill');
    }
    observed.exitEvent = observed.chromeSettlement.settled
      ? { code: observed.chromeSettlement.code, signal: observed.chromeSettlement.signal, source: observed.chromeSettlement.source, at: null }
      : null;
    observed.naturalExit = observed.chromeSettlement.settled === true;
  }

  // 3. Now release remaining owned resources in reverse allocation order (sockets, bridge,
  //    fixture server). The work dir was registered first, so it is released last.
  const failures = await registry.releaseAll();

  // A public SDK child that outlived its transport must be reported and must block the packaged
  // dir removal below, exactly like a live Chrome PID. An UNOBSERVED PID is also a failure: a
  // spawned child whose settlement cannot be proven must never be reported as clean.
  if (publicTransport) {
    const pidGone = observed.publicStdio?.pidGone ?? null;
    if (publicPid === null) {
      failures.push({ kind: 'public-stdio', message: 'SDK child PID was never observed; settlement is unproven' });
    } else if (pidGone !== true) {
      failures.push({ kind: 'public-stdio', message: `SDK child PID not gone (pidGone=${pidGone})` });
    }
  }

  // 4. PID settlement is REQUIRED before any profile removal: an exit receipt with a positive
  //    own PID requires that PID to be gone; when the process object never produced a pid the
  //    receipt itself is the proof. Release-callback kill-only is never accepted as proof.
  if (child) {
    const proofPid = child.pid;
    const gone = pidIsGone(proofPid);
    const receiptSettled = observed.chromeSettlement?.settled === true;
    observed.pidGone = gone === null ? receiptSettled : gone === true && receiptSettled;
    observed.pidProof = {
      pid: Number.isInteger(proofPid) ? proofPid : null,
      pidProbe: gone,
      settlement: observed.chromeSettlement,
      accepted: observed.pidGone,
    };
    if (!observed.pidGone) {
      failures.push({ kind: 'chrome', message: `owned browser PID not settled (pidGone=${observed.pidGone})` });
    }
  }
  if (npmChild && observed.npmSettlement?.settled !== true) {
    failures.push({ kind: 'npm-ci', message: 'owned npm child did not settle before work-dir release' });
  }

  // 5. Profile removal. Withheld when an owned Chrome may still hold the profile. When no
  //    Chrome child ever existed (failure before spawn), removal proceeds ONLY if every owned
  //    npm child settled - a pre-spawn failure must not strand the work dir, and must not
  //    delete it out from under a live install child either.
  const work = registry.entries.find((e) => e.kind === 'work-dir')?.handle ?? null;
  if (work) {
    observed.profileContained = containedScratchPath(work, 'br08-acc-');
    observed.profileRemoved = false;
    const npmBlocks = npmChild !== null && observed.npmSettlement?.settled !== true;
    // The packaged dir contains the SDK child's entry point; removing it under a live child
    // would hide the leak, so an unsettled or UNOBSERVED public SDK child blocks removal too.
    const publicBlocks = publicTransport !== null && (publicPid === null || observed.publicStdio?.pidGone !== true);
    if (!observed.profileContained) {
      failures.push({ kind: 'work-dir', message: 'containment guard rejected path; not removed' });
    } else if (npmBlocks) {
      observed.profileRemovalWithheld = true;
      failures.push({ kind: 'work-dir', message: 'profile retained: owned npm child not settled' });
    } else if (publicBlocks) {
      observed.profileRemovalWithheld = true;
      failures.push({ kind: 'work-dir', message: `profile retained: public SDK child PID not gone (pidGone=${observed.publicStdio?.pidGone})` });
    } else if (child && observed.pidGone !== true) {
      observed.profileRemovalWithheld = true;
      failures.push({ kind: 'work-dir', message: `profile retained: owned PID not confirmed gone (pidGone=${observed.pidGone})` });
    } else {
      if (!child) observed.pidSettlementNotApplicable = true;
      for (let attempt = 0; attempt < 20; attempt += 1) {
        try { rmSync(work, { recursive: true, force: true }); observed.profileRemoved = true; break; }
        catch (error) { if (attempt === 19) failures.push({ kind: 'work-dir', message: String(error?.message ?? error) }); else await new Promise((r) => setTimeout(r, 50)); }
      }
    }
  }
  return { failures, observed };
}

/**
 * Startup accounting context. Created BEFORE any live work so the count and the child list
 * survive an exception; read in `finally` even when the session throws.
 */
function createLiveContext({ flush = null } = {}) {
  const startups = [];
  const children = [];
  const paths = [];
  const snapshot = () => ({
    startups,
    children,
    paths,
    startupCount: startups.length,
    maxAllowed: MAX_LIVE_STARTUPS,
  });
  const emit = () => { try { flush?.(snapshot()); } catch { /* evidence best-effort */ } };
  return {
    startups,
    children,
    paths,
    countStartup(entry) {
      startups.push(entry);
      emit();
      return { index: startups.length, pid: entry.pid ?? null, max: MAX_LIVE_STARTUPS };
    },
    noteChild(kind, pid) {
      children.push({ kind, pid: pid ?? null, at: new Date().toISOString() });
      emit();
    },
    /**
     * Exact path allocated by THIS run, recorded at allocation. Deliberately not a directory
     * listing: root needs the one path this harness owns to verify removal, never an inventory
     * of the temp directory.
     */
    notePath(kind, path, containment = null) {
      const entry = {
        kind,
        path: String(path ?? ''),
        contained: typeof containment === 'boolean' ? containment : null,
        at: new Date().toISOString(),
      };
      paths.push(entry);
      emit();
      return entry;
    },
    get startupCount() { return startups.length; },
    summary() {
      return { startupCount: startups.length, maxAllowed: MAX_LIVE_STARTUPS, startups, children, paths };
    },
  };
}

/**
 * Required live case IDs - the EXECUTED SUBSET. This is not the design's full case list: it is
 * the named set this harness actually asserts against a real product run. Anything not listed
 * here stays unit-level or unproven and is reported as such. A live verdict may only be PASS
 * when every listed case ran exactly once and passed; a missing, duplicate or unexpected id is
 * a failure, which is what stops "no assertions executed" from reading as success.
 *
 * Ids prefixed `X-` are apparatus sub-cases invented here (wiring/fixture checks), NOT design
 * case ids. They are named distinctly so no report can imply the design case of that name ran.
 */
const REQUIRED_LIVE_CASES = Object.freeze([
  'setup-readiness',
  'E1', 'E2', 'H1-schema', 'H1-gated', 'H1-wire-sum-token', 'H1-wire-scan-token',
  'A1', 'A2', 'A3', 'A4', 'A5', 'X-A5-second-listbox', 'E8', 'B5', 'G1',
  'X-native-single-selection', 'X-native-multiple-selection',
  'C1-arm', 'C1-filtered-baseline', 'C1-sum-changed', 'X-C1-wire-sum', 'C1-delta-nonempty', 'X-C2-label-diff',
  'C3', 'C5', 'D1', 'D1-no-stale-labels',
  // Public MCP projection path (§11), asserted over a REAL packaged stdio session.
  'P-on-header', 'P-on-sum-markers', 'P-on-exact-sum', 'P-off-no-header', 'P-off-no-summary',
  'P-tiny-budget-header', 'P-no-internal-leak',
]);

/**
 * Public projection case ids. Executed through the packaged DIRECT entry `mcp/src/index.js` over
 * real stdio against the OWNED bridge/browserId - never an in-process bridge client, never a
 * mocked transport, and never the launcher (which adds a grandchild and would make the child PID
 * non-authoritative). Namespaced `P-` so they can never be confused with design case ids.
 */
const PUBLIC_CASES = Object.freeze([
  'P-on-header', 'P-on-sum-markers', 'P-on-exact-sum', 'P-off-no-header', 'P-off-no-summary',
  'P-tiny-budget-header', 'P-no-internal-leak',
]);
/**
 * The POSITIVE public cases. Every public negative is vacuous on a product that lacks the
 * feature entirely (an unimplemented `controlSummary` trivially has no header and leaks nothing),
 * so a negative may only be claimed when these have passed and the exact positive proof
 * (header + the control's own ref joined to its exact canonical `sum=`) was observed in this run.
 */
const PUBLIC_POSITIVE_CASES = Object.freeze(['P-on-header', 'P-on-sum-markers', 'P-on-exact-sum']);

/**
 * Public coverage verdict from the last live acceptance pass. Set even when the public session
 * fails, so the report always states WHY a public claim was or was not made. The product verdict
 * requires `ok === true`.
 */
let lastPublicCoverage = null;
// Design cases NOT asserted by this harness. Named so the report cannot imply full coverage:
// the design's own C2 (single->multiple) is among them - `X-C2-label-diff` is a different check.
const UNEXECUTED_DESIGN_CASES = Object.freeze([
  'B1', 'B2', 'B3', 'B4', 'C2', 'C4', 'C6', 'C7', 'D2', 'D3', 'D4',
  'F1', 'F2', 'F3', 'F4', 'G2', 'G3', 'I1', 'I2', 'I3', 'I4', 'I5', 'I6', 'I7', 'I8', 'I9',
]);

/**
 * Evaluate executed cases against the required set. Returns { ok, missing, extra, failed,
 * duplicates }. Rejecting is the default: a list that is empty, short, duplicated, failed or
 * contains an id outside the declared subset cannot pass.
 */
function evaluateLiveCases(cases) {
  const list = Array.isArray(cases) ? cases : [];
  const seen = new Set(list.map((c) => c.id));
  const missing = REQUIRED_LIVE_CASES.filter((id) => !seen.has(id));
  const extra = [...seen].filter((id) => !REQUIRED_LIVE_CASES.includes(id));
  const failed = list.filter((c) => c.ok !== true).map((c) => c.id);
  const duplicates = list.length !== seen.size ? list.length - seen.size : 0;
  const ok = list.length === REQUIRED_LIVE_CASES.length
    && missing.length === 0
    && extra.length === 0
    && failed.length === 0
    && duplicates === 0;
  return {
    ok,
    total: list.length,
    required: REQUIRED_LIVE_CASES.length,
    missing,
    extra,
    failed,
    duplicates,
  };
}

// ---------------------------------------------------------------------------------------
// Live acceptance assertions. This is a NAMED SUBSET of the design cases: each executed id is
// listed in REQUIRED_LIVE_CASES, and everything else is reported as unexecuted. A case is only
// allowed to pass on a product channel (`data` schema join, or the rendered diff/text), never
// on a self-encoded string or a merely-present generic token.
// ---------------------------------------------------------------------------------------
const renderedLines = (text) => String(text ?? '').split('\n');

/**
 * Entry role of a rendered snapshot/diff line. Two real formats must both parse:
 *   full mode: `    - combobox "x" [ref=e1]`   (indentation, then a list bullet)
 *   diff mode: `~ combobox "x" [ref=e1]`       (one diff marker, no indentation)
 * and a text entry is `    - text: ...`, whose role is `text`. A prefix is stripped
 * repeatedly so a diff marker followed by a bullet (`+   - listbox`) still parses.
 */
function renderedEntryRole(line) {
  let stripped = String(line ?? '').replace(/^\s+/, '');
  for (let i = 0; i < 4; i += 1) {
    const next = stripped.replace(/^[-+~]\s*/, '').replace(/^\s+/, '');
    if (next === stripped) break;
    stripped = next;
  }
  if (/^text:\s/.test(stripped)) return 'text';
  const match = /^([A-Za-z][A-Za-z0-9]*)\b/.exec(stripped);
  return match ? match[1] : null;
}

/** The rendered line for an exact control ref, or null when the control line is not rendered. */
function lineForRef(text, ref) {
  if (typeof ref !== 'string' || !REF_RE.test(ref)) return null;
  const needle = `[ref=${ref}]`;
  return renderedLines(text).find((line) => line.includes(needle) && renderedEntryRole(line) !== null && renderedEntryRole(line) !== 'text') ?? null;
}

/** Depth inferred from the rendered indentation of the control line (2 spaces per level). */
function renderedDepth(line) {
  const indent = String(line ?? '').match(/^\s*/)?.[0].length ?? 0;
  return Math.round(indent / 2);
}

/**
 * Normalize an exact tool call result into the two channels this harness asserts.
 *
 * `bridge.callToolExact` resolves with the EXTENSION tool result, i.e. `{text, data}`. The
 * MCP `content[0].text` envelope only exists after the MCP layer wraps it (mcp/src/index.js),
 * so reading `out.content[0].text` here yields `null` for every row and the wire assertion
 * silently degrades. Both channels are read from their real locations and kept distinct.
 */
function channelsOf(out) {
  return {
    data: out?.data ?? null,
    text: typeof out?.text === 'string' ? out.text : null,
  };
}

/**
 * Readiness verdict for a `wait_for` result. Presence of `data` is not readiness: a timeout or
 * a swallowed branch can still resolve with an object. The real contract is
 * `data.value === true` plus a finite, non-negative `elapsedMs`.
 */
function readinessVerdict(out) {
  const value = out?.data?.value;
  const elapsed = out?.data?.elapsedMs;
  return {
    ok: value === true && typeof elapsed === 'number' && Number.isFinite(elapsed) && elapsed >= 0,
    value: value ?? null,
    elapsedMs: typeof elapsed === 'number' ? elapsed : null,
  };
}

/**
 * Full-depth control probe outcome: the rendered line for the control's ref plus the depth
 * implied by that line. A missing line yields `depth:null`, which the caller must treat as a
 * failed precondition rather than quietly falling back to a default depth.
 */
function controlProbe(out, ref) {
  const { data, text } = channelsOf(out);
  const rows = Array.isArray(data?.controls) ? data.controls : [];
  const row = rows.find((candidate) => candidate?.ref === ref) ?? null;
  const line = lineForRef(text, ref);
  return { row, line, depth: line === null ? null : renderedDepth(line), text };
}

/**
 * The C1 condition, as a pure function so offline controls can falsify the exact predicate the
 * live path uses. A summary-only change must produce a control `~` op carrying the NEW exact
 * token, at a depth where option entries are filtered, on a real (non-reused) diff.
 */
function c1Verdict({ tokenBefore, tokenAfter, line, optionsFiltered, realDiff }) {
  return Boolean(
    realDiff
    && optionsFiltered
    && typeof tokenBefore === 'string' && typeof tokenAfter === 'string' && tokenBefore !== tokenAfter
    && typeof line === 'string' && line.startsWith('~') && line.includes(`sum=${tokenAfter}`) && !line.includes(`sum=${tokenBefore}`),
  );
}

// ---------------------------------------------------------------------------------------
// Public MCP projection (§11.3). The public channel is `text` ONLY, so these helpers are the
// entire public contract: a fixed allowlist header line plus the ordinary control `sum=`/`scan=`
// markers. They mirror the SHIPPED mcp/src/index.js `controlSummaryHeader` and `call()` budget
// floor exactly; if the shipped shape changes, these must change with it.
// ---------------------------------------------------------------------------------------
const CONTROL_HEADER_KEYS = Object.freeze(['advisory', 'untrusted', 'visibilityMeasured', 'emitted', 'observed', 'truncated', 'capped']);
const CONTROL_HEADER_PREFIX = '[control-summary ';

/** Split the first physical line. The header is positional by contract. */
const firstLine = (text) => String(text ?? '').split('\n')[0];

/**
 * Parse and fully validate the public advisory header. Strict on purpose: unknown key,
 * reordered key, missing field, non-literal flag, out-of-domain value or trailing content all
 * fail. `unknown` is preserved as the literal `unknown` string and never coerced to 0/false.
 */
function parseControlHeader(text) {
  const raw = String(text ?? '');
  const line = firstLine(raw);
  const fail = (reason) => ({ ok: false, reason, raw: line, fields: null });
  if (!line.startsWith(CONTROL_HEADER_PREFIX) || !line.endsWith(']')) return fail('not_a_control_header');

  const body = line.slice(CONTROL_HEADER_PREFIX.length, -1);
  const tokens = body.split(' ');
  const fields = {};
  const order = [];
  for (const token of tokens) {
    const eq = token.indexOf('=');
    if (eq <= 0) return fail(`malformed_token:${token}`);
    const key = token.slice(0, eq);
    const value = token.slice(eq + 1);
    if (Object.prototype.hasOwnProperty.call(fields, key)) return fail(`duplicate_key:${key}`);
    fields[key] = value;
    order.push(key);
  }
  if (order.length !== CONTROL_HEADER_KEYS.length) return fail(`key_count:${order.length}`);
  for (let i = 0; i < CONTROL_HEADER_KEYS.length; i += 1) {
    if (order[i] !== CONTROL_HEADER_KEYS[i]) return fail(`key_order:${order[i]}!=${CONTROL_HEADER_KEYS[i]}`);
  }
  // The three literals are fixed by contract, not caller-controlled.
  if (fields.advisory !== 'true') return fail('advisory_not_true');
  if (fields.untrusted !== 'true') return fail('untrusted_not_true');
  if (fields.visibilityMeasured !== 'false') return fail('visibility_not_false');
  // Counts: a non-negative integer, or the literal `unknown`. Never -1, 1.5, '', '0x10'.
  for (const key of ['emitted', 'observed']) {
    if (fields[key] === 'unknown') continue;
    if (!/^\d+$/.test(fields[key])) return fail(`count_domain:${key}:${fields[key]}`);
  }
  for (const key of ['truncated', 'capped']) {
    if (fields[key] !== 'true' && fields[key] !== 'false' && fields[key] !== 'unknown') {
      return fail(`bool_domain:${key}:${fields[key]}`);
    }
  }
  // The header occupies the first line in full; trailing content on that same line is a leak
  // vector, so it is rejected even when every key parsed.
  if (raw !== '' && !raw.startsWith(line)) return fail('header_not_positional');
  return { ok: true, reason: null, raw: line, fields };
}

/**
 * Real path of `p`, or the lexical `resolve(p)` when the path does not exist (or is otherwise
 * unresolvable). Never throws: containment checks must still work for not-yet-existing roots,
 * and a missing path simply has no junction to expand.
 */
function lexicalOrRealPath(p) {
  const lexical = resolve(p);
  try {
    return realpathSync(lexical);
  } catch {
    return lexical;
  }
}

/**
 * Contained resolution of a packaged dependency file under the packaged `node_modules`.
 *
 * Containment must be decided on REAL paths for BOTH sides. `require.resolve()` returns a
 * realpath, but a packaged `node_modules` may itself be a junction/symlink (a worktree whose
 * `mcp/node_modules` is junctioned to another checkout). Comparing a realpath target against a
 * lexical root then produces a bogus `..` and rejects a legitimate SDK that really does live
 * under the shipped package. Expanding the root only when it exists keeps the check strict: an
 * escaped target still resolves outside the (real) root and is refused.
 */
function containedSdkPath(modulesRoot, resolvedPath) {
  const root = lexicalOrRealPath(modulesRoot);
  const target = lexicalOrRealPath(resolvedPath);
  const rel = relative(root, target);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
    return { ok: false, reason: 'outside_packaged_node_modules', root, target };
  }
  return { ok: true, reason: null, root, target };
}

/**
 * Mirror of the shipped `call()` budget slice, INCLUDING the header floor. The slice comes off
 * the END, so the header (first line) can only survive because the cap is at least the header
 * length. `budgetTokens<=0` means no cap at all.
 */
function applyBudget(header, rawText, budgetTokens) {
  const text = String(rawText ?? '');
  const budget = Number(budgetTokens ?? 0);
  if (!(budget > 0)) return text;
  const floor = header ? String(header).length : 0;
  const capChars = Math.max(120, floor, Math.round(budget * 3.2));
  if (text.length <= capChars) return text;
  return `${text.slice(0, capChars)}\n…[budgetTokens=${budget} (${capChars}/${text.length} chars)]`;
}

/**
 * Internal-producer leak check. The lock is on internal field VALUES and the producer OBJECT
 * SHAPE, never on ordinary words: a page may legitimately contain "identity", "epoch" or
 * "revision" as its own text and that must not be treated as a leak or stripped (§11.3).
 */
function publicLeakViolations(text, sentinels = {}) {
  const bad = [];
  const haystack = String(text ?? '');
  const values = [sentinels.instanceId, sentinels.loaderId]
    .filter((v) => typeof v === 'string' && v.length >= 6);
  for (const value of values) {
    if (haystack.includes(value)) bad.push(`sentinel-value:${value.slice(0, 8)}`);
  }
  // The producer object shape is a leak even when its values are redacted or null.
  if (/"observation"\s*:/.test(haystack) || /(?:^|["'\s])observation\s*[:=]\s*\{/.test(haystack)) {
    bad.push('producer-object:observation');
  }
  if (/(?:^|[\s"'[])(?:identity|revision)\s*:\s*/.test(haystack) && !/"text"\s*:/.test(haystack)) {
    bad.push('producer-object:field-shape');
  }
  return bad;
}

/**
 * Positive public proof: the ONE thing that makes a public negative meaningful.
 *
 * The public channel carries `text` only, so the only non-vacuous positive is:
 *   - the advisory header parsed with a MEASURED `emitted` count (never `unknown`), AND
 *   - at least one public control line carries its own `[ref=eN]` and a `[sum=...]` token that is
 *     EQUAL to the canonical token computed here from the host-side row with that same ref.
 * A public token that disagrees with the host row for its own ref is a failure even when another
 * row matches: one good row must not cover a mismatched neighbour. A caller-supplied "positive
 * ok" flag is never accepted, because a product without the feature can set any flag it likes.
 *
 * Token parse rule (matches `lib/snapshot.js` flag order): `[scan=...]` immediately precedes
 * `[sum=...]` and both precede `[ref=...]`, so the token starts at the first `[sum=` after the
 * last `[scan=` and ends at the single closing bracket before `[ref=`.
 */
function publicPositiveProof({ text, rows, headerParsed }) {
  const empty = { joined: 0, sumLines: 0, rows: Array.isArray(rows) ? rows.length : 0 };
  const fail = (reason, extra = {}) => ({ ok: false, reason, ...empty, ...extra });
  if (!headerParsed || headerParsed.ok !== true) return fail('header_unparsed');
  const list = Array.isArray(rows) ? rows : [];
  const emitted = headerParsed.fields?.emitted;
  if (typeof emitted !== 'string' || !/^\d+$/.test(emitted) || Number(emitted) <= 0) {
    return fail('emitted_not_measured', { emitted: emitted ?? null });
  }

  const byRef = new Map(list.filter((row) => typeof row?.ref === 'string').map((row) => [row.ref, row]));
  const sumLines = [];
  for (const line of renderedLines(text)) {
    const role = renderedEntryRole(line);
    if (!role || role === 'text') continue;
    if (!line.includes('[ref=') || !line.includes('[sum=')) continue;
    const ref = line.match(/\[ref=(e\d+)\]/)?.[1] ?? null;
    if (ref === null) continue;
    // `lineOf` renders `[sum=TOKEN] [ref=...]`, so the token starts at the last `[sum=` before
    // the ref and ends at the single closing bracket that precedes `[ref=`. Slicing to the LAST
    // `]` (not the first) keeps a `]` inside a clipped label from truncating the token.
    const beforeRef = line.slice(0, line.lastIndexOf(`[ref=${ref}]`));
    const sumIdx = beforeRef.lastIndexOf('[sum=');
    if (sumIdx < 0) continue;
    const token = beforeRef.slice(sumIdx + '[sum='.length).trimEnd().replace(/\]$/, '');
    sumLines.push({ ref, token, resolvable: byRef.has(ref) });
  }
  if (sumLines.length === 0) return fail('no_public_sum_line', { emitted });
  // `emitted` is the extension's `controlScan.controlsEmitted`, i.e. the number of rows it put
  // in `data.controls`. The host truth read in the same page state must agree exactly; a
  // disagreement means the public header describes a different summary than the host product.
  // (The RENDERED text may legitimately show fewer lines after `maxNodes` truncation, so only
  // "no more sum lines than emitted" is required below.)
  if (Number(emitted) !== list.length) return fail('emitted_host_row_mismatch', { emitted, hostRows: list.length });
  if (sumLines.length > Number(emitted)) return fail('more_sum_lines_than_emitted', { emitted, sumLines: sumLines.length });
  // Every token that IS present must be checkable against a host row. An unmatched ref means the
  // public plane emitted a control the host plane never observed, so the join proves nothing.
  const unmatched = sumLines.filter((line) => !line.resolvable).map((line) => line.ref);
  if (unmatched.length > 0) return fail('public_ref_not_observed_by_host', { emitted, unmatched: unmatched.slice(0, 3) });
  const mismatched = sumLines
    .filter((line) => line.token !== encodeSum(byRef.get(line.ref)))
    .map((line) => line.ref);
  if (mismatched.length > 0) return fail('wrong_token_for_own_ref', { emitted, mismatched: mismatched.slice(0, 3) });
  return {
    ok: true,
    reason: null,
    joined: sumLines.length,
    sumLines: sumLines.length,
    rows: list.length,
    emitted,
    refs: sumLines.map((line) => line.ref),
  };
}

/**
 * Public case coverage. A public run passes only when every declared public case ran once with
 * a non-vacuous control ref AND the header parsed, AND the POSITIVE on-cases are present and
 * passing. That last condition is load-bearing: every public NEGATIVE (no header when off, no
 * internal leak) is trivially satisfied by a product that does not implement the feature at all,
 * so a negative may only be claimed on top of a proven positive. Without it, a missing feature
 * would read as a public PASS.
 */
function publicCaseCoverage(cases, headerParsed, positiveProof = null) {
  const list = Array.isArray(cases) ? cases : [];
  const seen = new Set(list.map((c) => c?.id));
  const missing = PUBLIC_CASES.filter((id) => !seen.has(id));
  const extra = [...seen].filter((id) => !PUBLIC_CASES.includes(id));
  const failed = list.filter((c) => c?.ok !== true).map((c) => c.id);
  const refless = list.filter((c) => typeof c?.ref !== 'string' || !REF_RE.test(c.ref)).map((c) => c.id);
  const duplicates = list.length !== seen.size ? list.length - seen.size : 0;
  // Positive on-cases must have actually run and passed in THIS list.
  const missingPositives = PUBLIC_POSITIVE_CASES.filter((id) => !list.some((c) => c?.id === id && c.ok === true));
  // The proof object is the own-ref/exact-canonical-sum join computed from the same run. A bare
  // "positive case ok" flag is not enough: it could be asserted by a product returning any text.
  const positiveProven = positiveProof?.ok === true;
  const negatives = list.filter((c) => PUBLIC_CASES.includes(c?.id) && !PUBLIC_POSITIVE_CASES.includes(c.id));
  const unbackedNegatives = positiveProven ? [] : negatives.map((c) => c.id);
  return {
    ok: list.length === PUBLIC_CASES.length
      && missing.length === 0 && extra.length === 0 && failed.length === 0
      && refless.length === 0 && duplicates === 0
      && headerParsed?.ok === true
      && missingPositives.length === 0 && positiveProven,
    total: list.length,
    missing, extra, failed, refless, duplicates,
    headerOk: headerParsed?.ok === true,
    missingPositives,
    positiveProven,
    unbackedNegatives,
  };
}

/**
 * The scoped live PASS predicate, extracted as a pure function so an offline control can prove
 * the public-plane gate is load-bearing. A green public NEGATIVE set must never substitute for
 * the positive proof: `publicCoverageOk` is required, not optional.
 */
function scopedLivePass({ offlineOk, assertionsExecuted, casesPassed, publicCoverageOk, cleanupOk, withinBudget }) {
  return offlineOk === true
    && assertionsExecuted === true
    && casesPassed === true
    && publicCoverageOk === true
    && cleanupOk === true
    && withinBudget === true;
}

async function liveAcceptance(session, fixtureUrl, record) {
  const { exact } = session;
  const cases = [];
  const add = (id, ok, detail, ref = null) => {
    cases.push({
      id,
      ok,
      detail: typeof detail === 'string' ? detail : JSON.stringify(detail),
      // Public coverage requires a non-vacuous control ref per public case; host cases pass none.
      ref: typeof ref === 'string' ? ref : null,
    });
    record(`live.case.${id}`, detail);
  };


  // `bridge.callToolExact` returns the EXTENSION tool result `{text, data}`; the MCP
  // `content[0].text` envelope does not exist at this layer. `channelsOf` is the single reader
  // for both channels and is itself falsified by offline control O17.
  const snapshot = async (args) => {
    const out = await exact('snapshot', args, 60_000);
    return { ...channelsOf(out), raw: out };
  };
  const controlsOf = (snap) => (Array.isArray(snap?.data?.controls) ? snap.data.controls : []);
  const rowByName = (snap, name) => controlsOf(snap).find((row) => row.name === name) ?? null;
  const sumOf = (row) => (row ? encodeSum(row) : null);

  const base = new URL(fixtureUrl);
  const arm = async (state) => {
    const url = new URL(`/__ctl/arm?state=${state}`, base).href;
    const response = await fetchBounded(url, { ms: 10_000, label: `arm-${state}`, readBody: false });
    return response.ok === true;
  };
  // Text-only readiness condition: no selector+text branch ambiguity. `wait_for` throws on
  // timeout, so a resolve is a real positive; the data fields are checked, not just presence.
  const waitState = async (state) => {
    try {
      const out = await exact('wait_for', { tabId, text: `state=${state}`, timeoutMs: 15_000 }, 30_000);
      const verdict = readinessVerdict(out);
      return { ok: verdict.ok, detail: { elapsedMs: verdict.elapsedMs, value: verdict.value } };
    } catch (error) {
      return { ok: false, detail: { error: String(error?.message ?? error) } };
    }
  };
  const goto = async (page, state = 1) => {
    const url = new URL(`/page/${page}`, base).href;
    await exact('navigate', { tabId, url, waitUntil: 'domcontentloaded', timeoutMs: 20_000 }, 30_000);
    return waitState(state);
  };

  // Open exactly ONE owned scratch tab pointing at the native page.
  const opened = await exact('tabs_open', { url: new URL('/page/native', base).href, active: false }, 60_000);
  const tabId = opened?.data?.tabId ?? null;
  if (!Number.isInteger(tabId)) { add('setup', false, `tabs_open did not return an integer tabId (${JSON.stringify(opened?.data ?? null)})`); return cases; }
  record('live.tab', { tabId, openTimedOut: opened?.data?.timedOut ?? null });

  try {
    // setup-readiness: the tab actually loaded AND the marker text is observable AND the open
    // itself did not time out. `!!data` alone would accept a failed/timed-out navigation.
    {
      const ready = await waitState(1);
      add('setup-readiness', opened?.data?.timedOut === false && ready.ok,
        { openTimedOut: opened?.data?.timedOut ?? null, waitedMs: opened?.data?.waitedMs ?? null, ...ready.detail });
      if (!ready.ok) return cases;
    }

    const off = await snapshot({ tabId, observation: false });
    const on = await snapshot({ tabId, observation: true });

    // E1/E2 - observation absent must not emit any new key or token, on EITHER channel.
    {
      const bad = [...observationAbsentViolations(off.data, off.text)];
      add('E1', bad.length === 0, bad.length ? bad.slice(0, 4).join('; ') : 'no observation keys/tokens while absent');
      add('E2', !('controls' in (off.data ?? {})) && !('controlScan' in (off.data ?? {})) && !('controlsTruncated' in (off.data ?? {})),
        'no observation payload while absent');
    }

    const rows = controlsOf(on);
    const byName = (name, snap = on) => rowByName(snap, name);

    // H1/schema + wiring. Every row is joined to ITS OWN rendered line by exact ref, and that
    // line must carry the exact canonical token computed from the actual row. `text.includes`
    // ('sum=') accepted any row's token for any row (vacuous) and is not used.
    {
      const bad = validateObservationData(on.data ?? {});
      add('H1-schema', bad.length === 0, bad.length ? bad.slice(0, 4).join('; ') : 'data.controls conforms');
      add('H1-gated', 'controls' in (on.data ?? {}) && 'controlScan' in (on.data ?? {}), 'controls+controlScan present when observation=true');

      const joinProblems = [];
      for (const row of rows) {
        const line = lineForRef(on.text, row.ref);
        if (!line) { joinProblems.push(`${row.name}: no rendered line for ref=${row.ref}`); continue; }
        const expected = encodeSum(row);
        if (!line.includes(`sum=${expected}`)) joinProblems.push(`${row.name}: line lacks its own sum token`);
        if (!line.includes(`scan=${row.scan}`)) joinProblems.push(`${row.name}: line lacks scan=${row.scan}`);
        if (!line.includes(`options=${row.optionsCount === null ? '?' : row.optionsCount}`)&&row.scan==='complete') {
          joinProblems.push(`${row.name}: complete scan lacks options=${row.optionsCount}`);
        }
      }
      add('H1-wire-sum-token', rows.length > 0 && joinProblems.length === 0,
        rows.length ? (joinProblems.length ? joinProblems.slice(0, 4).join('; ') : `${rows.length} rows joined to their own ref line with exact sum=`)
          : 'no control rows to join');
      // scan= must be per-row too: the generic "some line has scan=" check was satisfiable by a
      // single row and said nothing about the others.
      const scanProblems = rows.filter((row) => {
        const line = lineForRef(on.text, row.ref);
        return !line || !line.includes(`scan=${row.scan}`);
      });
      add('H1-wire-scan-token', rows.length > 0 && scanProblems.length === 0,
        scanProblems.length ? `rows without their own scan token: ${scanProblems.map((r) => r.name).join(', ')}` : `${rows.length} rows carry their own scan=`);

      // FROZEN §2.5: any option that omits `selected` leaves the set with NO complete selection
      // verdict. Retained raw AX: `c1-opt-a1` and hidden `c1-opt-a3` carry `selected=false`; ONLY
      // disabled `c1-opt-a2` omits the property entirely. One absent property is enough, so the
      // ONLY honest verdict is unknown/null. Counts/labels/structure unchanged: 5 options, hidden
      // one visible in AX.
      const row = byName('br08:c1-native-single');
      add('A1', !!row && row.structure === 'menulistpopup' && row.scan === 'complete'
        && row.optionsCount === 5 && row.optionLabels.includes('c1-opt-a3-hidden')
        && row.selectedState === 'unknown' && row.selectedCount === null && row.setSizeInAx !== 'present',
        row ?? 'row absent');

      // A fully enabled native single select with an EXPLICIT DOM `selected` must still yield the
      // positive verdict. This is the proof the A1 correction is a missing-property rule, not a
      // blanket refusal to ever report `single`.
      const knownSingle = byName('br08:c1-known-single');
      add('X-native-single-selection', !!knownSingle && knownSingle.scan === 'complete'
        && knownSingle.optionsCount === 3 && knownSingle.structure === 'menulistpopup'
        && knownSingle.selectedState === 'single' && knownSingle.selectedCount === 1,
        knownSingle ?? 'known-single row absent');

      // B5/E11 - identities are backend-node refs only; no index fallback is ever presented.
      const badRefs = rows.flatMap((rowItem) => [rowItem.ref, rowItem.activeDescendantRef])
        .filter((ref) => typeof ref === 'string' && !REF_RE.test(ref));
      add('B5', rows.length > 0 && badRefs.length === 0,
        badRefs.length ? `non-conforming refs: ${badRefs.join(',')}` : `${rows.length} rows: every ref is null or ^e\\d+$`);
    }

    // A3 - native multiple is its own listbox with the multiselectable verdict. FROZEN §2.5:
    // retained raw AX shows plain `m4` with `selected=false`; ONLY disabled `m3` omits the
    // property, which alone makes the set incomplete -> unknown/null.
    {
      const went = await goto('multiple');
      const snap = went.ok ? await snapshot({ tabId, observation: true }) : null;
      const row = snap ? byName('br08:c2-native-multiple', snap) : null;
      add('A3', went.ok && !!row && row.structure === 'self-listbox' && row.multiple === true
        && row.optionsCount === 4 && row.selectedState === 'unknown' && row.selectedCount === null,
        { waited: went, row });
      // Positive companion: every option enabled with an explicit `selected` value.
      const known = snap ? byName('br08:c2-known-multiple', snap) : null;
      add('X-native-multiple-selection', went.ok && !!known && known.scan === 'complete'
        && known.multiple === true && known.optionsCount === 3
        && known.selectedState === 'multiple' && known.selectedCount === 2,
        { waited: went, row: known });
    }
    // A4 - collapsed ARIA combobox: no owned subtree, unknown count, never 0.
    {
      const went = await goto('collapsed');
      const snap = went.ok ? await snapshot({ tabId, observation: true }) : null;
      const row = snap ? byName('br08:c3-collapsed', snap) : null;
      add('A4', went.ok && !!row && row.structure === 'none' && row.optionsCount === null
        && row.scan === 'absent' && row.optionLabels.length === 0 && row.selectedState === 'unknown',
        { waited: went, row });
    }
    // E8 - a declared 1000-item set with exactly 2 observed options reports 2, never the total.
    {
      const went = await goto('virtualized');
      const snap = went.ok ? await snapshot({ tabId, observation: true }) : null;
      const row = snap ? byName('br08:c5-virtualized', snap) : null;
      const declaredLeak = snap ? controlsOf(snap).some((r) => r.optionsCount !== null && r.optionsCount >= 1000) : false;
      add('E8', went.ok && !!row && row.optionsCount === 2 && row.scan === 'complete' && !declaredLeak,
        { waited: went, row, declaredLeak });
    }
    // A5 - an unrelated listbox owns its own options; it is never borrowed by a neighbour.
    {
      const went = await goto('unrelated');
      const snap = went.ok ? await snapshot({ tabId, observation: true }) : null;
      const row = snap ? byName('br08:c6-unrelated', snap) : null;
      add('A5', went.ok && !!row && row.structure === 'self-listbox' && row.optionsCount === 2 && row.multiple === true,
        { waited: went, row });
    }
    // A5b - the second, visible one-option listbox is still its own row (never merged away).
    {
      const went = await goto('oor');
      const snap = went.ok ? await snapshot({ tabId, observation: true }) : null;
      const row = snap ? byName('br08:c8-visible-extra', snap) : null;
      const oor = snap ? byName('br08:c7-oor', snap) : null;
      add('X-A5-second-listbox', went.ok && !!row && row.optionsCount === 1 && row.structure === 'self-listbox'
        && !!oor && oor.optionsCount === 2,
        { waited: went, row, oor });
    }
    // C3 - one option selected, one with no `selected` property: unknown, never `single`.
    {
      const went = await goto('missing');
      const snap = went.ok ? await snapshot({ tabId, observation: true }) : null;
      const row = snap ? byName('br08:m1-missing-selected', snap) : null;
      add('C3', went.ok && !!row && row.selectedState === 'unknown' && row.selectedCount === null
        && row.optionsCount === 2 && row.scan === 'complete',
        { waited: went, row });
    }
    // C5 - active descendant resolves to an observed option in this control's interval, is a
    // valid ref, and does not become a selection verdict.
    {
      const went = await goto('focus');
      const snap = went.ok ? await snapshot({ tabId, observation: true }) : null;
      const row = snap ? byName('br08:f1-active', snap) : null;
      const adLine = row?.activeDescendantRef ? lineForRef(snap?.text, row.activeDescendantRef) : null;
      const adJoinsTarget = typeof adLine === 'string' && adLine.includes('f-opt-2');
      add('C5', went.ok && !!row && typeof row.activeDescendantRef === 'string' && REF_RE.test(row.activeDescendantRef)
        && adJoinsTarget && row.selectedState === 'single' && row.selectedCount === 1 && row.optionsCount === 3,
        { waited: went, row, adLine });
    }

    // ---------------------------------------------------------------------------------
    // C1 / C2 / D1 - the expanded-combobox page, with the REAL control depth.
    //
    // `depth:20` renders option entries, so the summary-only condition is never exercised.
    // The depth is therefore taken from the ACTUAL rendered indentation of this control on
    // this fixture, then the summary snapshots use exactly that depth: the control line is
    // rendered, every option entry is filtered, and the diff can only carry the control's own
    // `~` op. The accumulated state marker text is a separate entry and can never satisfy the
    // control-op assertion below.
    // ---------------------------------------------------------------------------------
    const expandedUrl = new URL('/fixture', base).href;
    await exact('navigate', { tabId, url: expandedUrl, waitUntil: 'domcontentloaded', timeoutMs: 20_000 }, 30_000);

    const probeWait = await waitState(1);
    const probeOut = probeWait.ok ? await exact('snapshot', { tabId, observation: true, depth: 20, force: true }, 60_000) : null;
    const probeRef = (Array.isArray(probeOut?.data?.controls) ? probeOut.data.controls : [])
      .find((row) => row.name === 'br08:c4-expanded')?.ref ?? null;
    const probe = controlProbe(probeOut, probeRef);
    // The probe is keyed by REF here; the name is added back so the shared row helpers keep
    // working, and a missing row/line leaves both null instead of guessing.
    const probeRow = probe.row ? { ...probe.row, name: 'br08:c4-expanded' } : null;
    const controlDepth = probe.depth;

    // A2 - the expanded combobox resolves its `controls` relation to the in-tree listbox and
    // counts exactly the 3 observed options.
    {
      add('A2', probeWait.ok && !!probeRow && probeRow.structure === 'controls-relation'
        && probeRow.optionsCount === 3 && probeRow.scan === 'complete'
        && probeRow.selectedState === 'unknown' && probeRow.selectedCount === null,
      { waited: probeWait, row: probeRow });
    }

    // FIX1 - capture a FILTERED baseline at the SAME depth BEFORE mutating the page. The probe
    // above is depth:20 (it renders option entries, so its removal from the later depth:3 diff
    // would inflate the ops ratio for reasons unrelated to the control summary). Without this,
    // no filtered state-1 predecessor ever exists and the diff is judged against the wrong tree.
    const baselineWait = controlDepth === null
      ? { ok: false, detail: { reason: 'control line not rendered at full depth' } }
      : await (async () => {
        const snap = await snapshot({ tabId, observation: true, diff: false, depth: controlDepth, force: true });
        return { ok: true, detail: { snap } };
      })();
    const baseline = baselineWait.ok ? baselineWait.detail.snap : null;
    const baselineRow = baseline ? byName('br08:c4-expanded', baseline) : null;
    const baselineLine = lineForRef(baseline?.text, baselineRow?.ref);
    const baselineRoles = renderedLines(baseline?.text).map(renderedEntryRole).filter(Boolean);
    const baselineFiltered = baselineRow?.optionsCount === 3 && baselineRoles.includes('option') === false;
    const baselineValid = baselineWait.ok === true && !!baselineRow && typeof baselineLine === 'string'
      && baselineFiltered === true;
    add('C1-filtered-baseline', baselineValid,
      {
        reason: baselineWait.ok ? null : baselineWait.detail?.reason ?? baselineWait.detail,
        controlDepth,
        optionsCount: baselineRow?.optionsCount ?? null,
        optionEntriesRendered: baselineRoles.includes('option'),
        token: sumOf(baselineRow),
      });

    const base2Wait = await (async () => {
      if (!baselineValid) return { ok: false, detail: { reason: 'filtered baseline not valid' } };
      const armed = await arm(2);
      const waited = await waitState(2);
      if (!armed || !waited.ok) return { ok: false, detail: { armed, waited } };
      const snap = await snapshot({ tabId, observation: true, diff: true, depth: controlDepth, force: true });
      return { ok: true, detail: { armed, waited, snap } };
    })();
    const after2 = base2Wait.ok ? base2Wait.detail.snap : null;
    const row2 = after2 ? byName('br08:c4-expanded', after2) : null;
    const line2 = lineForRef(after2?.text, row2?.ref);
    // tokenBefore comes from the FILTERED baseline, so a C1 diff compares like with like.
    const tokenBefore = sumOf(baselineRow);
    const tokenAfter = sumOf(row2);
    const expectedAfter = tokenAfter;

    // C1-arm - the armed transition actually happened, on a real positive condition.
    add('C1-arm', base2Wait.ok && probeWait.ok,
      base2Wait.ok ? { controlDepth, elapsedMs: base2Wait.detail.waited.detail.elapsedMs } : base2Wait.detail);

    // The diff must be a REAL diff against a fresh predecessor, not the exact-unchanged reuse.
    const realDiff = after2 !== null
      && after2.data?.reused?.used === false
      && after2.data?.delta !== null
      && typeof after2.data?.delta?.changed === 'number';
    // Depth-filter proof: no option entry is rendered at the chosen depth, while the raw-tree
    // summary still reports all three options.
    const renderedRoles = renderedLines(after2?.text).map(renderedEntryRole).filter(Boolean);
    const optionsFiltered = renderedRoles.includes('option') === false && row2?.optionsCount === 3;
    // The SAME predicate the offline O17j-O17o controls falsify.
    add('C1-sum-changed',
      typeof line2 === 'string' && line2.includes(`[ref=${row2?.ref}]`) && c1Verdict({ tokenBefore, tokenAfter, line: line2, optionsFiltered, realDiff }),
      {
        realDiff, optionsFiltered, controlDepth,
        // Truthful mode diagnostics: `mode` and `reused` explain WHY realDiff was false when the
        // product legitimately degrades to a full snapshot (change ratio > 0.6).
        mode: after2?.data?.mode ?? null,
        reused: after2?.data?.reused ?? null,
        delta: after2?.data?.delta ?? null,
        before: String(tokenBefore).slice(0, 48), after: String(tokenAfter).slice(0, 48),
        renderedLine: line2 === null ? null : String(line2).slice(0, 200),
      });

    // C2 - meaningful FILTERED label diff on the captured payload, not "a row exists".
    add('X-C2-label-diff',
      !!row2 && Array.isArray(row2.optionLabels)
        && row2.optionLabels.includes('c4-opt-1-renamed')
        && Array.isArray(probeRow?.optionLabels) && probeRow.optionLabels.includes('c4-opt-1-selected')
        && tokenBefore !== tokenAfter && typeof line2 === 'string' && line2.includes(`sum=${expectedAfter}`),
      { beforeLabels: probeRow?.optionLabels ?? null, afterLabels: row2?.optionLabels ?? null });

    // The diff channel itself must be non-empty, but C1 above is what proves the CONTROL op.
    add('X-C1-wire-sum', after2 !== null && typeof line2 === 'string' && line2.includes(`sum=${expectedAfter}`),
      line2 === null ? 'control line missing from diff' : 'diff line carries the exact canonical token');
    add('C1-delta-nonempty', realDiff && Number(after2.data.delta.changed) >= 1,
      after2?.data?.delta ?? null);

    // D1 - collapse. Precondition: state 2 really captured the renamed label (non-vacuous), then
    // the collapsed snapshot must clear the row AND every prior label.
    const base3Wait = await (async () => {
      if (controlDepth === null) return { ok: false, detail: { reason: 'control line not rendered at full depth' } };
      const armed = await arm(3);
      const waited = await waitState(3);
      if (!armed || !waited.ok) return { ok: false, detail: { armed, waited } };
      const snap = await snapshot({ tabId, observation: true, diff: true, depth: controlDepth, force: true });
      return { ok: true, detail: { armed, waited, snap } };
    })();
    const after3 = base3Wait.ok ? base3Wait.detail.snap : null;
    const row3 = after3 ? byName('br08:c4-expanded', after3) : null;
    add('D1', base3Wait.ok && !!row3 && row3.structure === 'none' && row3.optionsCount === null
      && row3.scan === 'absent' && Array.isArray(row3.optionLabels) && row3.optionLabels.length === 0
      && row3.expanded === false,
      row3 ?? base3Wait.detail);

    // A9 - the stale-label check used to run against a label that was renamed in the PREVIOUS
    // state, so it could pass without ever having seen the label. It must ALSO not read the whole
    // diff text: a `- listbox` removal line is legitimate history, not a stale CURRENT label.
    // Scope: (1) the CURRENT control rows JSON must carry neither old nor renamed label and no
    // c4-list; (2) the CURRENT control line for row3 must carry row3's exact canonical sum and
    // neither label. Removed-history lines are ignored on purpose.
    const capturedRenamed = Array.isArray(row2?.optionLabels) && row2.optionLabels.includes('c4-opt-1-renamed');
    const currentRowsBlob = JSON.stringify(controlsOf(after3));
    const currentLine3 = lineForRef(after3?.text, row3?.ref);
    const currentLineHasExactSum = typeof currentLine3 === 'string'
      && typeof sumOf(row3) === 'string' && currentLine3.includes(`sum=${sumOf(row3)}`);
    add('D1-no-stale-labels',
      capturedRenamed
        && !currentRowsBlob.includes('c4-opt-1-renamed')
        && !currentRowsBlob.includes('c4-opt-1-selected')
        && currentRowsBlob.includes('br08:c4-list') === false
        && currentLineHasExactSum
        && !String(currentLine3).includes('c4-opt-1-renamed')
        && !String(currentLine3).includes('c4-opt-1-selected'),
      {
        capturedRenamed,
        leakedRenamedInRows: currentRowsBlob.includes('c4-opt-1-renamed'),
        leakedOriginalInRows: currentRowsBlob.includes('c4-opt-1-selected'),
        currentLineHasExactSum,
        currentLine: currentLine3 === null ? null : String(currentLine3).slice(0, 200),
      });

    // G1 - the truncation marker is CONSISTENT with the emitted/observed counts. This is not the
    // "21 controls" boundary claim: it is the truthful invariant that the marker equals
    // observed>emitted, and emitted equals the actual row count.
    {
      const scan = on.data?.controlScan ?? null;
      const consistent = on.data?.controlsTruncated === (Number(scan?.controlsObserved) > rows.length)
        && Number(scan?.controlsEmitted) === rows.length
        && rows.length <= 20;
      add('G1', typeof on.data?.controlsTruncated === 'boolean' && consistent,
        { truncated: on.data?.controlsTruncated ?? null, observed: scan?.controlsObserved ?? null, emitted: scan?.controlsEmitted ?? null, rows: rows.length });
    }

    // ---------------------------------------------------------------------------------
    // PUBLIC MCP PROJECTION (§11). A REAL packaged stdio session against the OWN bridge and
    // browserId. The public channel is `text` only, so these assertions read exactly what an
    // MCP client receives. The fixture must already be capture-ready: the host cases above
    // proved the tab renders control rows before this block runs.
    //
    // ORDER MATTERS: the positive proof is established FIRST and every public negative is only
    // claimed ON TOP of it. A product without the feature trivially has no header and leaks
    // nothing, so an unbacked negative would be a false PASS.
    // ---------------------------------------------------------------------------------
    // Truth for the public join: a fresh host snapshot of the SAME page state. `force` avoids a
    // reused/diff snapshot so the rows are measured for this exact call, not an earlier state.
    const publicTruth = await snapshot({ tabId, observation: true, force: true });
    const publicTruthRows = controlsOf(publicTruth);
    record('live.public-truth', { rows: publicTruthRows.length, refs: publicTruthRows.map((r) => r.ref) });
    const publicSession = await openPublicStdio({
      unpacked: session.unpacked,
      bridgeUrl: session.bridgeUrl,
      token: session.token,
      registry: session.registry,
      ctx: session.ctx,
    });
    if (!publicSession.ok) {
      for (const id of PUBLIC_CASES) add(id, false, { reason: publicSession.reason ?? 'public_stdio_unavailable', detail: publicSession.detail ?? null });
      // No public session means no positive proof, so the public plane is explicitly not covered.
      lastPublicCoverage = {
        ok: false,
        reason: publicSession.reason ?? 'public_stdio_unavailable',
        positiveProven: false,
        missingPositives: [...PUBLIC_POSITIVE_CASES],
        unbackedNegatives: PUBLIC_CASES.filter((id) => !PUBLIC_POSITIVE_CASES.includes(id)),
      };
      record('live.public-coverage', lastPublicCoverage);
    } else {
      const { client, transport, pid, ownership } = publicSession;
      record('live.public-stdio', {
        pid,
        directEntry: true,
        transportEndsChild: true,
        tokenRetained: false,
        ownership: ownership
          ? {
            entry: ownership.entry,
            cwd: ownership.cwd,
            spawnAttempted: ownership.spawnAttempted,
            spawnResolved: ownership.spawnResolved,
            spawnRejected: ownership.spawnRejected,
            pidAtStart: ownership.pidAtStart,
            pidAfterConnect: ownership.pidAfterConnect,
            connect: ownership.connect,
          }
          : null,
      });

      try {
        // The public tool is `chrome_page`; the action is `snapshot`.
        // `force:true` makes every public read a FULL snapshot rather than a diff against the
        // host captures above. Without it the OFF call could legitimately be a diff that hides
        // control lines, so "no tokens when off" could pass for the wrong reason.
        const callPublic = async (args) => {
          const wire = await withDeadline(
            client.callTool({ name: 'chrome_page', arguments: { action: 'snapshot', tabId, force: true, ...args } }),
            60_000,
            'public-callTool',
            () => {},
          );
          const content = Array.isArray(wire?.content) ? wire.content : [];
          const text = typeof content[0]?.text === 'string' ? content[0].text : null;
          const types = content.map((c) => c?.type ?? null);
          return { text, types, isError: wire?.isError === true, raw: wire };
        };

        // J1 - the active profile must advertise the public flag on the real tool surface.
        const tools = await withDeadline(client.listTools(), 30_000, 'public-listTools', () => {});
        const pageTool = (tools?.tools ?? []).find((t) => t.name === 'chrome_page') ?? null;
        const advertised = pageTool?.inputSchema?.properties?.controlSummary ?? null;
        record('live.public-tool-surface', {
          controlSummaryAdvertised: advertised?.type ?? null,
          actionCount: Array.isArray(pageTool?.inputSchema?.properties?.action?.enum)
            ? pageTool.inputSchema.properties.action.enum.length : null,
        });

        const header = (text) => parseControlHeader(text);
        const controlLineToken = (text) => {
          // First control line's own `sum=` marker, keyed by its exact ref.
          const line = renderedLines(text).find((ln) => renderedEntryRole(ln) && renderedEntryRole(ln) !== 'text' && /\[sum=/.test(ln)) ?? null;
          const ref = line?.match(/\[ref=(e\d+)\]/)?.[1] ?? null;
          return { line, ref };
        };

        // The non-vacuous page anchor for EVERY public case: the page really has this control, so
        // an "absent summary" observation is about this page's control, not an empty document.
        const truthRef = publicTruthRows.find((row) => typeof row.ref === 'string' && REF_RE.test(row.ref))?.ref ?? null;
        record('live.public-truth-ref', { truthRef, rows: publicTruthRows.length });

        // ON - header + per-control markers, all on the public text channel.
        const onPublic = await callPublic({ controlSummary: true });
        const onHeader = header(onPublic.text);
        const onSum = onPublic.text ? /\[sum=/.test(onPublic.text) : false;
        const onRef = controlLineToken(onPublic.text ?? '').ref;
        record('live.public-on', { header: onHeader, sumMarkers: onSum, controlRef: onRef, types: onPublic.types });

        add('P-on-header', onPublic.isError === false && onHeader.ok === true
          && onHeader.fields.advisory === 'true' && onHeader.fields.untrusted === 'true'
          && onHeader.fields.visibilityMeasured === 'false',
        { isError: onPublic.isError, header: onHeader }, onRef ?? truthRef);
        add('P-on-sum-markers', onSum === true && typeof onRef === 'string' && REF_RE.test(onRef),
          { sumMarkers: onSum, controlRef: onRef }, onRef ?? truthRef);

        // THE positive proof. `emitted` must be a MEASURED count equal to the host rows captured
        // in the same state, and every host row present on the public channel must carry its OWN
        // exact canonical `sum=`. Without this, no public negative can be claimed.
        const positiveProof = publicPositiveProof({
          text: onPublic.text,
          rows: publicTruthRows,
          headerParsed: onHeader,
        });
        record('live.public-positive-proof', positiveProof);
        add('P-on-exact-sum', onPublic.isError === false && positiveProof.ok === true, positiveProof,
          positiveProof.refs?.[0] ?? truthRef);

        // Negatives are gated: an unproven positive makes each negative VACUOUS, so it is
        // reported FAILED with the explicit reason instead of passing on a missing feature.
        const negativeVerdict = (ok, detail) => {
          if (positiveProof.ok === true) return { ok, detail };
          return {
            ok: false,
            detail: {
              reason: 'missing_positive_proof',
              positive: positiveProof.reason,
              observed: detail,
              rule: 'a public negative is vacuous unless the positive ON proof exists',
            },
          };
        };

        // OFF - byte-level absence of header AND summary markers on the same public channel.
        const offPublic = await callPublic({ controlSummary: false });
        const offHeader = header(offPublic.text);
        const offNoHeader = negativeVerdict(
          offPublic.isError === false && offHeader.ok === false
            && String(offPublic.text ?? '').includes('[control-summary') === false,
          { isError: offPublic.isError, hasHeader: offHeader.ok },
        );
        add('P-off-no-header', offNoHeader.ok, offNoHeader.detail, truthRef);
        const offNoSummary = negativeVerdict(
          String(offPublic.text ?? '').includes('[sum=') === false
            && String(offPublic.text ?? '').includes('scan=') === false
            && String(offPublic.text ?? '').includes('sel=') === false,
          'no advisory summary tokens when the public flag is off',
        );
        add('P-off-no-summary', offNoSummary.ok, offNoSummary.detail, truthRef);

        // TINY BUDGET - budgetTokens=1 must not cut the header off the front.
        const tiny = await callPublic({ controlSummary: true, budgetTokens: 1 });
        const tinyHeader = header(tiny.text);
        const totCap = applyBudget(tinyHeader.ok ? tinyHeader.raw : '', tiny.text ?? '', 1);
        const tinyOk = tiny.isError === false && tinyHeader.ok === true
          && tinyHeader.raw === firstLine(tiny.text);
        add('P-tiny-budget-header', positiveProof.ok === true ? tinyOk : false,
          positiveProof.ok === true
            ? { isError: tiny.isError, header: tinyHeader, budgetModel: totCap === tiny.text }
            : { reason: 'missing_positive_proof', observed: { isError: tiny.isError, header: tinyHeader } },
          truthRef);

        // INTERNAL SENTINELS - values and object shape must never reach the public channel.
        const onText = String(onPublic.text ?? '');
        const leaks = publicLeakViolations(onText, {
          instanceId: session.browserId,
          revision: session.revision ?? null,
          loaderId: null,
        });
        const noLeak = negativeVerdict(
          leaks.length === 0 && /"observation"\s*:/.test(onText) === false,
          leaks.length ? leaks : 'no producer sentinel value or object shape in public text',
        );
        add('P-no-internal-leak', noLeak.ok, noLeak.detail, truthRef);

        // Record the final coverage verdict for the report. The public claim is never inferred
        // from "all add() calls happened": the coverage helper re-checks the ids, the ref shape,
        // the header, the positive cases and the positive proof together. Only public cases are
        // passed in - host cases are a different plane and would read as "extra" ids.
        lastPublicCoverage = publicCaseCoverage(
          cases.filter((c) => PUBLIC_CASES.includes(c.id)),
          onHeader,
          positiveProof,
        );
        record('live.public-coverage', lastPublicCoverage);
      } finally {
        // Transport close ends the owned SDK child; settlement is asserted by teardownLive. Use
        // the allocation-time idempotent closer so the child is asked to leave exactly once.
        const closeOnce = typeof ownership?.closeTransport === 'function'
          ? ownership.closeTransport
          : () => transport.close();
        try { await withDeadline(closeOnce(), 15_000, 'public-stdio-close', () => {}); } catch { /* teardown re-checks */ }
        record('live.public-stdio-closed', { pid });
      }
    }
  } finally {
    // Cleanup must remain possible after the work deadline; tabs_close is a cleanup-purpose call.
    await exact('tabs_close', { tabId }, 30_000).catch(() => null);
  }
  return cases;
}

// ---------------------------------------------------------------------------------------
// Main.
// ---------------------------------------------------------------------------------------
async function main() {
  const startedAt = Date.now();
  // Live secrets collected during the run; never serialized (see writeEvidence/scrubSecrets).
  let secretsForEvidence = [];
  const report = {
    runTag: RUN_TAG,
    generatedAt: new Date().toISOString(),
    mode: LIVE ? 'live' : 'offline',
    scope: 'BR08 HOST-side snapshot acceptance apparatus; offline controls by default; live path frozen. NOT an MCP-schema or release claim.',
    productPass: false,
    command: `node test/live/control-observation-acceptance.mjs${LIVE ? ' --live' : ''}`,
    hashes: {
      source: sha256File(HERE),
      design: sha256File(DESIGN_DOC),
      designMatchesFrozen: sha256File(DESIGN_DOC) === DESIGN_SHA_EXPECTED,
      probe: sha256File(PROBE_FILE),
      probeMatchesCosmetic: sha256File(PROBE_FILE) === PROBE_SHA_EXPECTED,
      probeExecutedHistorical: PROBE_SHA_HISTORICAL,
      fixture: sha256(JSON.stringify(FIXTURE_PAGES)),
      artifact: null,
      harnessSelf: sha256File(HERE),
      harnessExpected: HARNESS_SHA256_PROVIDED ? EXPECTED_HARNESS_SHA256 : null,
      harnessExpectedProvided: HARNESS_SHA256_PROVIDED,
    },
    caps: CAPS,
    notes,
  };

  const controls = [];
  const DBG = process.env.BR08_DEBUG === '1';
  const phase = (name) => { if (DBG) process.stderr.write(`[br08] ${name}\n`); };
  try {
    phase('offline-schema');
    const offline = offlineControls();
    controls.push(...offline.controls);
    phase('fixture');
    controls.push(...await fixtureControls());
    phase('deadline');
    controls.push(...await deadlineControls());
    phase('offline-done');
  } catch (error) {
    controls.push({ id: 'offline-suite', ok: false, detail: String(error?.message ?? error) });
  }
  report.controls = controls;

  // OFFLINE VERDICT - apparatus only. It is deliberately a separate field from the live
  // verdict so an offline run can never be read as a product result, and a live run can
  // never borrow offline success as its own.
  const offlineOk = controls.every((c) => c.ok === true);
  report.offlineVerdict = offlineOk ? 'OFFLINE_CONTROLS_PASS' : 'OFFLINE_CONTROLS_FAIL';
  report.offlineOnly = !LIVE;
  report.liveVerdict = 'NOT_RUN';
  report.liveAssertionsExecuted = false;
  report.productPass = false;

  if (!LIVE) {
    report.live = { requested: false, startups: 0, note: 'live path not requested; no browser, bridge, extension, port or npm action was taken' };
    report.hashes.artifact = null;
  } else {
    const pre = livePreconditions();
    report.live = { requested: true, budget: LIVE_BUDGET, blocked: pre.blocked, startups: 0 };
    report.hashes.artifact = pre.artifact?.sha256 ?? null;
    if (pre.blocked.length > 0) {
      report.liveVerdict = 'LIVE_REFUSED';
    } else {
      const registry = createOwnedRegistry();
      // Created BEFORE any session work; read in `finally` so a throw still reports the count.
      // The flush callback writes the private ownership ledger at EVERY allocation, so root can
      // verify cleanup even when this process dies before the end.
      const ctx = createLiveContext({ flush: (snapshot) => writeOwnershipLedger({ ...snapshot, phase: 'allocation' }) });
      const deadlineAt = Date.now() + LIVE_DEADLINE_MS;
      let session = null;
      try {
        session = await liveSession({ artifact: pre.artifact, registry, deadlineAt, ctx, record: (id, detail) => note(id, detail) });
        report.live.session = session.ok ? 'ready' : 'failed';
        report.live.reason = session.ok ? null : session.reason;
        if (session.ok) {
          const fixtureState = { value: 1, armedAt: null };
          // Fixture allocation is covered by the SAME hard deadline and the same registry.
          const server = await withDeadline(
            createFixtureServer(fixtureState, registry),
            Math.max(1, deadlineAt - Date.now()),
            'fixture-server',
            () => {},
          );
          const fixtureUrl = `http://127.0.0.1:${server.address().port}/fixture`;
          // Tool calls inside liveAcceptance are bounded per call (60 s) AND by the shared
          // deadline; cleanup after this point uses its own separate bound (teardownLive).
          report.live.cases = await withDeadline(
            liveAcceptance(session, fixtureUrl, (id, detail) => note(id, detail)),
            Math.max(1, deadlineAt - Date.now()),
            'live-acceptance',
            () => {},
          );
          const evaluated = evaluateLiveCases(report.live.cases);
          report.live.caseEvaluation = evaluated;
          report.liveAssertionsExecuted = evaluated.total > 0;
          report.live.casesPassed = evaluated.ok;
        }
      } catch (error) {
        report.live.error = String(error?.message ?? error);
      } finally {
        // Startup count is read HERE, so a partial startup that threw still reports its real
        // allocation count. Cleanup has its own fixed bound and is never deadline-cancelled.
        report.live.startup = ctx.summary();
        report.live.startups = ctx.startupCount;
        // OWNERSHIP EVIDENCE (root-reviewable): the exact paths this run allocated and every
        // child PID it observed, with the containment verdict computed at allocation. This is
        // how root verifies removal without owning a temp-directory inventory. The bridge token
        // never appears here (it is scrubbed below and is not part of ctx).
        report.ownership = {
          worktree: ROOT,
          paths: ctx.paths.map((p) => ({ kind: p.kind, path: p.path, contained: p.contained, at: p.at })),
          children: ctx.children.map((c) => ({ kind: c.kind, pid: c.pid, at: c.at })),
          harnessGate: {
            expectedSha256: HARNESS_SHA256_PROVIDED ? EXPECTED_HARNESS_SHA256 : null,
            actualSha256: sha256File(HERE),
            provided: HARNESS_SHA256_PROVIDED,
          },
        };
        const teardown = await teardownLive(session ?? {}, registry);
        report.live.teardown = teardown.observed;
        report.live.cleanupFailures = teardown.failures;
        // Final flush of the private ledger, now including the settlement/removal outcome. Root
        // can verify each OWN path: profileRemoved and every observed PID gone.
        report.ownership.ledger = writeOwnershipLedger({
          ...ctx.summary(),
          phase: 'settled',
          teardown: {
            profileContained: teardown.observed.profileContained,
            profileRemoved: teardown.observed.profileRemoved,
            pidGone: teardown.observed.pidGone,
            publicStdio: teardown.observed.publicStdio,
          },
          failures: teardown.failures,
        });
        // A real dispatch is required (the ACK is recorded separately and is NOT demanded:
        // Chrome may close the connection before acknowledging). PID settlement is proven by
        // the settlement receipt plus the exact own PID being gone. When a public SDK child was
        // allocated, ITS PID must be gone too: an unobserved (null) PID is never a clean pass.
        const publicStdio = teardown.observed.publicStdio;
        const publicSettled = publicStdio === null
          || (publicStdio?.pidGone === true && publicStdio?.closed === true);
        report.live.publicStdioSettled = publicSettled;
        report.live.cleanupOk = teardown.failures.length === 0
          && teardown.observed.profileRemoved === true
          && teardown.observed.pidGone === true
          && teardown.observed.browserCloseSent === true
          && publicSettled;
      }
      // A scoped product PASS requires: the OFFLINE apparatus gate green, the declared case
      // subset fully executed and passing, clean teardown, and a startup count within the
      // authorized budget. The PUBLIC plane additionally requires its own coverage verdict,
      // because the six public cases can all pass while their positive proof is absent.
      // Offline success alone never yields it, and it is never an unscoped release or
      // MCP-contract claim.
      const withinBudget = report.live.startups <= LIVE_BUDGET && report.live.startups <= MAX_LIVE_STARTUPS;
      const publicCoverageOk = lastPublicCoverage?.ok === true;
      report.live.publicCoverage = lastPublicCoverage;
      const liveScopedPass = scopedLivePass({
        offlineOk,
        assertionsExecuted: report.liveAssertionsExecuted === true,
        casesPassed: report.live.casesPassed === true,
        publicCoverageOk,
        cleanupOk: report.live.cleanupOk === true,
        withinBudget,
      });
      if (lastPublicCoverage !== null && publicCoverageOk !== true) {
        report.live.publicPlaneBlocked = {
          reason: 'public_positive_proof_missing_or_incomplete',
          coverage: lastPublicCoverage,
        };
      }
      if (!withinBudget) {
        report.live.budgetViolation = { startups: report.live.startups, authorized: LIVE_BUDGET, cap: MAX_LIVE_STARTUPS };
      }
      report.live.offlineGateUsed = offlineOk;
      report.live.executedCaseIds = REQUIRED_LIVE_CASES;
      report.live.unexecutedDesignCases = UNEXECUTED_DESIGN_CASES;
      report.liveVerdict = liveScopedPass ? 'LIVE_ACCEPTANCE_PASS_SCOPED' : 'LIVE_ACCEPTANCE_NOT_PASS';
      report.productPass = liveScopedPass;
      // The bridge token is a live secret. It is never written into evidence.
      secretsForEvidence = [session?.token].filter((t) => typeof t === 'string' && t.length > 0);
    }
  }

  report.passed = report.offlineOnly ? offlineOk : report.productPass === true;
  report.verdict = report.offlineOnly ? report.offlineVerdict : report.liveVerdict;

  report.elapsedMs = Date.now() - startedAt;
  report.limitations = [
    report.offlineOnly
      ? 'OFFLINE ONLY: apparatus falsifiability proven, product behaviour NOT measured. Not a product PASS.'
      : report.productPass
        ? 'Scoped product PASS for the named executed live cases only, on the recorded artifact/build. Not a release claim, not an MCP-contract claim, and not full-screen coverage.'
        : 'No product PASS: live assertions did not all pass, were not executed, or the offline apparatus gate was not green.',
    'No acceptance case is executed without an authorized live run and a clean artifact.',
    'EXPECTED SUBSET ONLY: the live path executes the case ids listed in REQUIRED_LIVE_CASES. The design cases in UNEXECUTED_DESIGN_CASES are NOT asserted here (unit-level or unproven).',
    'SUBSET scope: HOST acceptance drives the extension service worker through the bridge; the PUBLIC path adds a real packaged MCP stdio projection of the same `snapshot` call. Only the named public cases are asserted, and only on the `text` channel.',
    'PUBLIC NEGATIVES are gated: `P-off-*` and `P-no-internal-leak` are claimed only after the positive ON proof (parsed header + own-ref exact canonical `sum=` join). Without that proof they are reported failed with `missing_positive_proof`, never passed.',
    'Public stdio spawns the packaged `mcp/src/index.js` DIRECTLY (one child). The launcher is not used because it adds a grandchild and the SDK pid would name the intermediate process. The child PID is taken from the ownership record captured at allocation and must be proven gone before the packaged dir is removed.',
    'The offline page-script control executes the real fixture script under a stub DOM. It proves the script logic, not browser rendering or AX exposure; those remain live-only.',
    'Visibility is never measured: visibilityMeasured stays literal false.',
    'One Chrome build, one fixture, no AT, no popup paint, no OOPIF/shadow, no real virtualized library, no per-client isolation (unit-only).',
    'Design case C1 names `maxDepth:1`; that is a prose internal build name — the real `snapshot` argument is `depth`, and the assertion derives the real control depth from the rendered tree instead of hardcoding either value.',
    'Per-client isolation is NOT proven: exact routing forwards clientId "host" in server mode, so D2-style cross-client baseline isolation needs real relay owners or separate unit coverage. Treated as unproven here.',
    'Live PASS requires exactly the REQUIRED_LIVE_CASES subset; a partial, duplicated, extra-id or empty case list is a failure, not a pass.',
    'Startup count is bound to the actual Chrome spawn allocation and is reported even when setup throws.',
    'Chrome may close the debug connection before acknowledging Browser.close; the report records dispatch and ACK separately and never fabricates the ACK.',
  ];

  writeEvidence(report, secretsForEvidence);

  const failed = (report.controls ?? []).filter((c) => !c.ok);
  console.log(JSON.stringify({
    runTag: report.runTag,
    mode: report.mode,
    offlineOnly: report.offlineOnly,
    offlineVerdict: report.offlineVerdict,
    liveVerdict: report.liveVerdict,
    verdict: report.verdict,
    passed: report.passed,
    productPass: report.productPass,
    liveAssertionsExecuted: report.liveAssertionsExecuted,
    offlineControls: { total: (report.controls ?? []).length, failed: failed.map((c) => c.id) },
    live: report.live?.requested ? { blocked: report.live.blocked, startups: report.live.startups, reason: report.live.reason ?? null } : { requested: false },
    hashes: report.hashes,
    evidence: { json: OUT_JSON, log: OUT_LOG },
  }, null, 2));
  if (!report.passed) process.exitCode = 1;
}

await main();
