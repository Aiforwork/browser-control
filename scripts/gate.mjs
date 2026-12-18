// scripts/gate.mjs — "definition of done" tu dong cho moi thay doi
//
// Chay: node scripts/gate.mjs [--json] [--no-tests]
//
// Moi gate la mot kiem tra doc lap. Khong co "pass mot phan": chi khi tat ca
// gate xanh thi mot task moi duoc coi la xong. Day la co che de agent tu sua
// thay vi tu danh gia cam tinh.

import { readFileSync, readdirSync, statSync, existsSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { spawnSync } from "node:child_process";
import { join, dirname, relative, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveMcpSource, resolveMcpRuntime } from "./mcp-dir.mjs";
import { readmeToolClaims, readmeCurrentText } from "./release.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MCP_DIR = resolveMcpSource(ROOT);
const MCP_RUNTIME_DIR = resolveMcpRuntime(ROOT);
const args = new Set(process.argv.slice(2));
const RUN_TESTS = !args.has("--no-tests");

const results = [];
const add = (id, ok, detail) => results.push({ id, ok: Boolean(ok), detail });

function read(rel) {
  return readFileSync(join(ROOT, rel), "utf8");
}
function exists(rel) {
  return existsSync(join(ROOT, rel));
}
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (name === "node_modules" || name.startsWith(".")) continue;
      walk(p, out);
    } else out.push(p);
  }
  return out;
}
function between(text, start, end) {
  const i = text.indexOf(start);
  if (i === -1) return "";
  const j = text.indexOf(end, i + start.length);
  return j === -1 ? "" : text.slice(i + start.length, j);
}
function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) line += 1;
  return line;
}
// "### 5.4 Category 4 ... (12 Tools)" counts one category, not the whole
// surface. A count inside parentheses is a group heading; every other count in
// these documents is a claim about the registry.
function insideParens(text, index) {
  let depth = 0;
  for (let i = 0; i < index && i < text.length; i++) {
    const c = text[i];
    if (c === "(") depth += 1;
    else if (c === ")") depth = Math.max(0, depth - 1);
  }
  return depth > 0;
}

// ---------------------------------------------------------------- 1. manifest
let manifest = null;
try {
  manifest = JSON.parse(read("manifest.json"));
  const allow = new Set(["debugger", "tabs", "storage", "alarms", "downloads", "contentSettings"]);
  const extraPerms = (manifest.permissions ?? []).filter((p) => !allow.has(p));
  const problems = [];
  if (manifest.manifest_version !== 3) problems.push("manifest_version != 3");
  if (!/^\d+\.\d+\.\d+$/.test(manifest.version ?? "")) problems.push("version not semver");
  if (!manifest.background?.service_worker) problems.push("missing background.service_worker");
  if (manifest.background?.type !== "module") problems.push("service worker must be type=module");
  if (!manifest.action?.default_popup) problems.push("missing action.default_popup");
  if (!manifest.icons?.["128"]) problems.push("missing 128 icon");
  if (!manifest.minimum_chrome_version || Number(manifest.minimum_chrome_version) < 116) {
    problems.push("minimum_chrome_version < 116 (WebSocket keepalive)");
  }
  if (manifest.host_permissions?.length) problems.push("host_permissions not needed: chrome.debugger does not require it");
  if (extraPerms.length) problems.push(`unexpected permissions: ${extraPerms.join(", ")}`);
  if (manifest.content_scripts) problems.push("unexpected content_scripts");
  if (/unsafe-eval|unsafe-inline/.test(manifest.content_security_policy?.extension_pages ?? "")) {
    problems.push("CSP allows unsafe eval/inline");
  }
  if (!/ws:\/\/127\.0\.0\.1/.test(manifest.content_security_policy?.extension_pages ?? "")) {
    problems.push("CSP connect-src does not allow the local bridge");
  }
  for (const size of ["16", "32", "48", "128"]) {
    if (!exists(`icons/icon-${size}.png`)) problems.push(`missing icons/icon-${size}.png`);
  }
  add("manifest", problems.length === 0, problems.length ? problems : "MV3, least privilege, popup + icons");
} catch (e) {
  add("manifest", false, `parse error: ${e.message}`);
}

// ------------------------------------------------------------------- 2. files
const required = [
  "background.js",
  "popup.html",
  "popup.js",
  "popup.css",
  "lib/rpc.js",
  "lib/ws-client.js",
  "lib/cdp.js",
  "lib/tools.js",
  "lib/tools-actions.js",
  "lib/actionability.js",
  "lib/settle.js",
  "lib/tools-assert.js",
  "lib/capabilities.js",
  "lib/tools-extras.js",
  "lib/tools-trace.js",
  "lib/tools-visual.js",
  "lib/mask.js",
  "lib/png.js",
  "lib/trace.js",
  "lib/retry.js",
  "lib/snapshot.js",
  "lib/refs.js",
  "lib/leases.js",
  "lib/errors.js",
  "lib/keyboard.js",
  "lib/dom.js",
  "lib/forms.js",
  "lib/human.js",
  "lib/auth.js",
  "lib/network-events.js",
  "lib/wait.js",
  "lib/ax.js",
  "lib/config.js",
  "lib/dispatch.js",
  "lib/policy.js",
  "lib/webmcp.js",
  "lib/session.js",
  "lib/downloads.js",
  "lib/protocol.js",
  "lib/browser-id.js",
  "lib/util.js",
];
const missing = required.filter((f) => !exists(f));
add("files", missing.length === 0, missing.length ? `missing: ${missing.join(", ")}` : `${required.length} modules present`);

// ------------------------------------------------------------------- 3. parse
const jsFiles = walk(join(ROOT, "lib"))
  .concat([join(ROOT, "background.js"), join(ROOT, "popup.js")], walk(join(ROOT, "scripts")))
  .filter((f) => extname(f) === ".js" || extname(f) === ".mjs");
const parseErrors = [];
for (const f of jsFiles) {
  const r = spawnSync(process.execPath, ["--check", f], { encoding: "utf8" });
  if (r.status !== 0) parseErrors.push(`${relative(ROOT, f)}: ${(r.stderr || "").split("\n")[0]}`);
}
add("parse", parseErrors.length === 0, parseErrors.length ? parseErrors : `${jsFiles.length} JS files parse`);

// -------------------------------------------------- 4. MV3 static constraints
const extCodeRaw = ["background.js", ...walk(join(ROOT, "lib")).map((f) => relative(ROOT, f))]
  .filter((f) => f.endsWith(".js"))
  .map((f) => read(f))
  .join("\n");
// Bo comment truoc khi quet: JSDoc co the chua chuoi "import(...)" hop le.
const extCode = extCodeRaw
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/^\s*\/\/.*$/gm, "");
const dynamicImport = /(^|[^.\w])import\s*\(/.exec(extCode);
const topLevelAwait = /^(?:const|let|var)\s+[^=]+=\s*await\s/m.exec(extCode) || /^await\s/m.exec(extCode);
const evalUse = /\beval\s*\(|new\s+Function\s*\(/.exec(extCode);
const constraints = [];
if (dynamicImport) constraints.push("dynamic import() is forbidden in MV3 service workers");
if (topLevelAwait) constraints.push("top-level await is rejected by some Chromium forks");
if (evalUse) constraints.push("eval/new Function breaks MV3 CSP");
add("mv3-constraints", constraints.length === 0, constraints.length ? constraints : "no dynamic import / top-level await / eval");

// ---------------------------------------------------------------- 5. contract
let contractDetail = "";
let contractOk = false;
try {
  const runtime = spawnSync(process.execPath, [join(ROOT, "scripts/check-tool-registry.mjs"), "--json"], { cwd: ROOT, encoding: "utf8", timeout: 15000 });
  const runtimeRegistry = JSON.parse(runtime.stdout || "{}");
  if (!Array.isArray(runtimeRegistry.names)) throw new Error("Runtime tool registry could not be checked.");
  const tools = runtimeRegistry.names;
  const protoBlock = between(read("lib/protocol.js"), "TOOL_NAMES = [", "];");
  const declared = [...protoBlock.matchAll(/"([A-Za-z0-9_]+)"/g)].map((m) => m[1]);

  const mcpSrc = readFileSync(join(MCP_DIR, "src/index.js"), "utf8");
  const mapped = [];
  for (const map of ["TAB_ACTIONS", "PAGE_ACTIONS", "ACT_ACTIONS"]) {
    const block = between(mcpSrc, `${map} = {`, "};");
    mapped.push(...[...block.matchAll(/^\s*[A-Za-z0-9_]+:\s*"([A-Za-z0-9_]+)"/gm)].map((m) => m[1]));
  }
  const mappedSet = new Set(mapped);
  const toolsSet = new Set(tools);
  // chrome_cdp goi thang call("cdp_raw") thay vi qua bang action.
  const directCalls = [...mcpSrc.matchAll(/call\(\s*"([A-Za-z0-9_]+)"/g)].map((m) => m[1]);
  for (const d of directCalls) mappedSet.add(d);
  const deadMappings = [...mappedSet].filter((m) => !toolsSet.has(m));
  const unreachable = [...toolsSet].filter((t) => !mappedSet.has(t));
  const declaredMismatch = [...toolsSet].filter((t) => !declared.includes(t)).concat(declared.filter((d) => !toolsSet.has(d)));

  const problems = [];
  if (runtime.status !== 0 || !runtimeRegistry.ok) problems.push("Runtime registry mismatch: " + JSON.stringify({ missing: runtimeRegistry.missing, extra: runtimeRegistry.extra, invalid: runtimeRegistry.invalid }));
  if (deadMappings.length) problems.push(`MCP maps to missing methods: ${deadMappings.join(", ")}`);
  if (unreachable.length) problems.push(`TOOLS unreachable from MCP: ${unreachable.join(", ")}`);
  if (declaredMismatch.length) problems.push(`protocol.js drift: ${[...new Set(declaredMismatch)].join(", ")}`);
  contractOk = problems.length === 0;
  contractDetail = problems.length
    ? problems
    : `${tools.length} tools, ${mappedSet.size} mapped actions, 3 views in sync`;
} catch (e) {
  contractDetail = `cannot verify: ${e.message}`;
}
add("contract", contractOk, contractDetail);

// ------------------------------------------------------------------- 6. docs
// Doc drift is the failure mode this gate exists for: the tool count was
// silently wrong in docs/GUIDE-VI.md and docs/GUIDE-EN.md for many releases
// while the gate only read README.md. Scan every document that states the
// number, and reject a count that no longer matches the registry.
const DOC_COUNT_TARGETS = ["README.md", "docs/GUIDE-EN.md", "docs/GUIDE-VI.md", "AGENTS.md"];
// "97 tools", "97 công cụ", and the real-world drift forms "47 browser tools" /
// "47 MCP Tools". Up to three qualifier words are allowed between the number and
// the noun. The trailing guard must be a lookahead, not \b: Vietnamese tails such
// as "Cụ" are outside [A-Za-z0-9_], so \b would never match after them.
const TOOL_COUNT_RE = /\b(\d{2,3})\s+(?:[A-Za-z][A-Za-z-]*\s+){0,3}(?:công cụ|Công Cụ|tools?)(?![A-Za-z0-9_])/gi;
try {
  const readme = read("README.md");
  const toolFiles = walk(join(ROOT, "lib")).filter((f) => f.endsWith(".js"));
  const toolsCount = toolFiles.reduce(
    (n, f) => n + [...readFileSync(f, "utf8").matchAll(/(?:TOOLS|registry)\.set\(\s*["']([A-Za-z0-9_]+)["']/g)].length,
    0,
  );
  const claims = readmeToolClaims(readme);
  const wrong = claims.filter((n) => n !== toolsCount);
  const docProblems = wrong.length ? [`README claims ${wrong.join(", ")} tools; actual ${toolsCount}`] : [];
  const scanned = ["README.md"];
  // README history is history: only the current blurb and the newest changelog
  // entry describe today's registry. Guides and AGENTS.md are current docs, so
  // every count in them must match.
  const current = { "README.md": readmeCurrentText(readme) };
  for (const name of DOC_COUNT_TARGETS) {
    if (!exists(name)) {
      docProblems.push(`${name}: missing`);
      continue;
    }
    if (name !== "README.md") scanned.push(name);
    const src = current[name] ?? read(name);
    for (const m of src.matchAll(TOOL_COUNT_RE)) {
      if (insideParens(src, m.index)) continue;
      if (Number(m[1]) !== toolsCount) docProblems.push(`${name}:${lineOf(src, m.index)} claims ${m[1]} tools; actual ${toolsCount}`);
    }
  }
  add(
    "docs",
    docProblems.length === 0,
    docProblems.length ? docProblems.slice(0, 8) : `${scanned.length} docs, tool count = ${toolsCount}`,
  );
} catch (e) {
  add("docs", false, e.message);
}

// ------------------------------------------------------- 6b. agents + skill
try {
  const dir = join(ROOT, ".opencode", "agents");
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".md")) : [];
  const problems = [];
  for (const f of files) {
    const src = readFileSync(join(dir, f), "utf8");
    if (!/^---\r?\n[\s\S]*?\r?\n---/.test(src)) problems.push(`${f}: missing frontmatter`);
    if (!/\ndescription:\s*\S/.test(src)) problems.push(`${f}: missing description`);
    if (!/\nmode:\s*(subagent|primary)/.test(src)) problems.push(`${f}: invalid mode`);
    if (!/AGENTS\.md/.test(src)) problems.push(`${f}: does not reference AGENTS.md`);
  }
  let regCount = -1;
  try {
    regCount = JSON.parse(read("agents/registry.json")).agents.length;
  } catch (e) {
    problems.push(`registry.json: ${e.message}`);
  }
  if (regCount !== files.length) problems.push(`registry ${regCount} != files ${files.length}`);
  add("agents", problems.length === 0, problems.length ? problems : `${files.length} OpenCode subagents + registry`);

  const skillPath = "skills/opencode-browser-control/SKILL.md";
  const skill = existsSync(join(ROOT, skillPath)) ? read(skillPath) : "";
  const skillProblems = [];
  if (!/^---\r?\n[\s\S]*?\r?\n---/.test(skill)) skillProblems.push("missing frontmatter");
  if (!/name:\s*opencode-browser-control/.test(skill)) skillProblems.push("missing skill name");
  if (!/E_NEED_SNAPSHOT/.test(skill) || !/f1e/.test(skill)) skillProblems.push("skill does not teach refs/errors");
  add("skill", skillProblems.length === 0, skillProblems.length ? skillProblems : "agent skill pack present");
} catch (e) {
  add("agents", false, e.message);
  add("skill", false, e.message);
}

// ------------------------------------------------- 6c. architecture guardrails
try {
  const api = spawnSync(process.execPath, ["scripts/check-public-api.mjs"], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 60000,
  });
  const graph = spawnSync(process.execPath, ["scripts/audit-modules.mjs", "--check"], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 60000,
  });
  const ok = api.status === 0 && graph.status === 0;
  const detail = ok
    ? "public API snapshot stable; import graph acyclic"
    : `${api.status === 0 ? "" : (api.stderr || api.stdout).trim()}\n${graph.status === 0 ? "" : (graph.stderr || graph.stdout).trim()}`.trim();
  add("architecture", ok, detail);
} catch (e) {
  add("architecture", false, e.message);
}

// -------------------------------------------------------------- 7. size budget
// T60/T151: two scopes. The original 128KB cap covers legacy lib/*.js only;
// Phase O and M02/M03 added runtime .mjs modules that were previously absent
// from the measurement. Keep that legacy cap and add an explicit total-lib cap
// so the gate can no longer report a misleading green. The total cap is debt,
// not a silent raise: see docs/PERF-BUDGET.md for the measured rationale.
//
// 2026-11-24: user approved raising both scopes to fund the remaining seven
// Browser Next slices (BR12-BR18). Legacy 200 -> 240 KiB and total 400 -> 480
// KiB. This is a measured decision, not an unbounded relaxation: see
// docs/ADR-DELIVERY-TOTAL-BUDGET.md and docs/PERF-BUDGET.md.
const GZIP_BUDGET_KB = 240;
const TOTAL_GZIP_BUDGET_KB = 480;
const MJS_RAW_FILE_BUDGET_KB = 245;
try {
  const libFiles = walk(join(ROOT, "lib"))
    .filter((f) => f.endsWith(".js") || f.endsWith(".mjs"))
    .sort((a, b) => relative(ROOT, a).localeCompare(relative(ROOT, b)));
  const jsFiles = libFiles.filter((f) => f.endsWith(".js"));
  const sizes = libFiles.map((f) => ({ f: relative(ROOT, f), kb: statSync(f).size / 1024 }));
  const big = sizes.filter((s) => s.kb > (s.f.endsWith(".mjs") ? MJS_RAW_FILE_BUDGET_KB : 64));
  const total = sizes.reduce((a, b) => a + b.kb, 0);
  const jsGzipKb = gzipSync(Buffer.concat(jsFiles.map((f) => readFileSync(f))), { level: 9 }).length / 1024;
  const totalGzipKb = gzipSync(Buffer.concat(libFiles.map((f) => readFileSync(f))), { level: 9 }).length / 1024;
  add(
    "size-budget",
    big.length === 0 && jsGzipKb < GZIP_BUDGET_KB && totalGzipKb < TOTAL_GZIP_BUDGET_KB,
    big.length
      ? big.map((b) => `${b.f}=${b.kb.toFixed(1)}KB`)
      : `lib/*.js gzip ${jsGzipKb.toFixed(1)}KB / ${GZIP_BUDGET_KB}KB; total lib gzip ${totalGzipKb.toFixed(1)}KB / ${TOTAL_GZIP_BUDGET_KB}KB; raw ${total.toFixed(1)}KB; largest ${Math.max(...sizes.map((s) => s.kb)).toFixed(1)}KB`,
  );
} catch (e) {
  add("size-budget", false, e.message);
}

// ---------------------------------------------------------------- 8. secrets
const secretRe = /(AKIA[0-9A-Z]{16}|-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----|sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,})/;
const scanned = [join(ROOT, "background.js"), ...walk(join(ROOT, "lib")), join(ROOT, "popup.js")];
const leaks = scanned.filter((f) => secretRe.test(readFileSync(f, "utf8"))).map((f) => relative(ROOT, f));
add("secrets", leaks.length === 0, leaks.length ? `possible secret in ${leaks.join(", ")}` : "no credentials in shipped code");

// ------------------------------------------------------------------- 9. tests
if (RUN_TESTS) {
  const r = spawnSync(process.execPath, ["--test", "test/**/*.test.mjs"], {
    cwd: ROOT,
    encoding: "utf8",
    shell: false,
    timeout: 120000,
  });
  const out = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
  const pass = /# pass (\d+)/.exec(out)?.[1] ?? /pass (\d+)/.exec(out)?.[1];
  const fail = /# fail (\d+)/.exec(out)?.[1] ?? /fail (\d+)/.exec(out)?.[1];
  add(
    "tests",
    r.status === 0,
    r.status === 0 ? `${pass ?? "?"} passed` : `${fail ?? "?"} failed\n${out.split("\n").slice(-25).join("\n")}`,
  );
} else {
  add("tests", true, "skipped (--no-tests)");
}

// -------------------------------------------------- 10. bridge security tests
if (existsSync(join(MCP_RUNTIME_DIR, "test/bridge-security.test.mjs"))) {
  const r = spawnSync(process.execPath, ["--test", "--test-timeout=20000", "test/bridge-security.test.mjs"], {
    cwd: MCP_RUNTIME_DIR,
    encoding: "utf8",
    timeout: 60000,
  });
  add(
    "bridge-security",
    r.status === 0,
    r.status === 0 ? "origin + token rejection verified against a real bridge" : `${r.stdout}\n${r.stderr}`.slice(-1500),
  );
} else {
  add("bridge-security", true, "skipped: MCP repo not found");
}

// ------------------------------------------------------------------- report
const failed = results.filter((r) => !r.ok);
const report = {
  at: new Date().toISOString(),
  ok: failed.length === 0,
  passed: results.length - failed.length,
  total: results.length,
  results,
};
writeFileSync(join(ROOT, "test", ".gate.json"), JSON.stringify(report, null, 2));

if (args.has("--json")) {
  console.log(JSON.stringify(report, null, 2));
} else {
  const w = Math.max(...results.map((r) => r.id.length));
  for (const r of results) {
    console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.id.padEnd(w)}  ${Array.isArray(r.detail) ? r.detail.join("; ") : r.detail}`);
  }
  console.log(`\n${report.passed}/${report.total} gates passed`);
}
process.exit(report.ok ? 0 : 1);
