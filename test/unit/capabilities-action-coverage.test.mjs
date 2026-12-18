import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { capabilityFor } from "../../lib/capabilities.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

function jsFiles(dir, out = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    const s = statSync(p);
    if (s.isDirectory()) jsFiles(p, out);
    else if (e.endsWith(".js") || e.endsWith(".mjs")) out.push(p);
  }
  return out;
}

const SOURCES = [...jsFiles(join(ROOT, "lib")), join(ROOT, "background.js")];

function handlerBody(toolName) {
  for (const file of SOURCES) {
    const src = readFileSync(file, "utf8");
    const re = new RegExp(`TOOLS\\.set\\("${toolName}",`);
    const m = re.exec(src);
    if (!m) continue;
    const next = src.indexOf("TOOLS.set(", m.index + 12);
    const body = src.slice(m.index, next > m.index ? next : m.index + 20000);
    return { file: file.replace(ROOT, ""), body };
  }
  return null;
}

function actionVocabulary(body) {
  const compared = [...body.matchAll(/action\s*===\s*"([a-z_]+)"/g)].map((m) => m[1]);
  const sets = [...body.matchAll(/new Set\(\[([\s\S]{0,900}?)\]\)/g)].flatMap((m) =>
    [...m[1].matchAll(/"([a-z_]+)"/g)].map((x) => x[1]),
  );
  const includesArrays = [...body.matchAll(/\[([^\]]{1,400})\]\.includes\(action\)/g)].flatMap((m) =>
    [...m[1].matchAll(/["']([a-z_]+)["']/g)].map((x) => x[1]),
  );
  return [...new Set([...compared, ...sets, ...includesArrays])];
}

const TOOLS_WITH_INLINE_ACTION_DISPATCH = [
  "trace",
  "emulate",
  "network",
  "cookies",
  "downloads",
  "device",
  "permission",
];

for (const tool of TOOLS_WITH_INLINE_ACTION_DISPATCH) {
  test(`${tool}: every action in its handler has capability metadata`, () => {
    const found = handlerBody(tool);
    assert.notEqual(found, null, `${tool} must be registered with TOOLS.set`);

    const vocab = actionVocabulary(found.body);
    assert.ok(vocab.length > 0, `${tool} handler must expose at least one action name`);

    const meta = capabilityFor(tool).actions;
    assert.notEqual(meta, null, `${tool} must declare sub-action metadata in lib/capabilities.js`);

    const missing = vocab.filter((a) => !(a in meta));
    assert.deepEqual(
      missing,
      [],
      `${tool} (${found.file}) accepts these actions but lib/capabilities.js has no metadata for them, ` +
        `so dispatch.js timeoutEffectState() reports "unknown" after a timeout: ${missing.join(", ")}`,
    );
  });
}

// Covered elsewhere or not readable by this heuristic, each for a stated reason:
//   tabs_lease - the dispatcher is TabLeases.runTool in lib/leases.js, not the
//                TOOLS.set closure, so the body scan sees no action names.
//                Covered by mcp-tabs-lease-action-parity and the lease tests.
//   audit - does not dispatch on `action`; reads args.mode (a11y|responsive|ui_ux)
//           instead, so there is no per-action metadata to be missing here.
//
// media and permission DO dispatch on `action` (mediaAction and permissionAction
// are renamed to `action` before dispatch), and their sub-action metadata is now
// declared in lib/capabilities.js. The tests below assert coverage explicitly.

test("media: every sub-action in lib/human/media.mjs matches lib/capabilities.js (bidirectional)", () => {
  const mediaSrc = readFileSync(join(ROOT, "lib/human/media.mjs"), "utf8");
  const mediaBodyStart = mediaSrc.indexOf("function mediaBody");
  const mediaBodyEnd = mediaSrc.indexOf("export async function mediaControl");
  const mediaBody = mediaSrc.slice(mediaBodyStart, mediaBodyEnd);
  const vocab = [...new Set([...mediaBody.matchAll(/action\s*===\s*'([a-z_]+)'/g)].map((m) => m[1]))].sort();
  assert.ok(vocab.length > 0, "mediaBody must expose media actions");

  const meta = capabilityFor("media").actions;
  assert.notEqual(meta, null, "media must declare sub-action metadata in lib/capabilities.js");
  assert.deepEqual(Object.keys(meta).sort(), vocab, "capabilities.media keys must match mediaBody actions exactly");
  for (const sub of vocab) {
    assert.equal(meta[sub].readOnly, false, `media ${sub} must be write (non-read-only)`);
    assert.equal(meta[sub].idempotent, true, `media ${sub} matches top-level H.media idempotent=true`);
    assert.equal(meta[sub].openWorld, true, `media ${sub} matches top-level H.media openWorld=true`);
  }
});

test("permission: every sub-action in handler matches lib/capabilities.js (bidirectional)", () => {
  const found = handlerBody("permission");
  assert.notEqual(found, null);
  const vocab = actionVocabulary(found.body).sort();
  const meta = capabilityFor("permission").actions;
  assert.notEqual(meta, null, "permission must declare sub-action metadata in lib/capabilities.js");
  assert.deepEqual(Object.keys(meta).sort(), vocab, "capabilities.permission keys must match handler actions exactly");
  assert.equal(meta["status"].readOnly, true, "permission status is read-only");
  for (const sub of ["allow", "block", "reset"]) {
    assert.equal(meta[sub].readOnly, false, `permission ${sub} must be write`);
  }
});

