#!/usr/bin/env node
// scripts/focus-guard.mjs — Static enforcement for preventFocusSteal policy.
//
// Scans lib/**/*.{js,mjs}, background.js, and popup.js (or staged files with --staged)
// for focus-stealing Chrome Extension / CDP calls:
//   1. windows.update(... { focused: true })
//   2. windows.create(... { focused: true })
//   3. Page.bringToFront
//   4. tabs.update(... { active: true })
//   5. tabs.highlight(...)
//
// A call site is allowed ONLY if its innermost enclosing function scope (plus
// immediately preceding comment lines) contains BOTH:
//   (a) a `// focus-optin: <reason>` or `/* focus-optin: <reason> */` annotation, AND
//   (b) a reference to `preventFocusSteal`, `focusAllowed`, or `tabOpenActiveAllowed`.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const PATTERNS = [
  {
    id: "windows.update(focused:true)",
    regex: /\bwindows\.update\s*\((?:[^();]|\([^();]*\)|\([^();]*)*?\bfocused\s*:\s*true\b/g,
  },
  {
    id: "windows.create(focused:true)",
    regex: /\bwindows\.create\s*\((?:[^();]|\([^();]*\)|\([^();]*)*?\bfocused\s*:\s*true\b/g,
  },
  {
    id: "Page.bringToFront",
    regex: /\bPage\.bringToFront\b/g,
  },
  {
    id: "Target.activateTarget",
    regex: /\bTarget\.activateTarget\b/g,
  },
  {
    id: "tabs.update(active:true)",
    regex: /\btabs\.update\s*\((?:[^();]|\([^();]*\)|\([^();]*)*?\bactive\s*:\s*true\b/g,
  },
  {
    id: "tabs.highlight",
    regex: /\btabs\.highlight\s*\(/g,
  },
];

const OPTIN_COMMENT_RE = /\/\/\s*focus-optin:\s*\S+|\/\*\s*focus-optin:\s*[^*]*\S+[\s\S]*?\*\//;
const POLICY_REF_RE = /\b(preventFocusSteal|focusAllowed|tabOpenActiveAllowed)\b/;
const CONTROL_FLOW_KEYWORDS = new Set([
  "if",
  "for",
  "while",
  "switch",
  "catch",
  "with",
]);

/**
 * Replaces comments with spaces (preserving newlines) so regexes do not match
 * inside comments while keeping exact character offsets and line numbers.
 * Also produces a brace-safe copy where strings and comments are blanked out.
 */
function maskSource(source) {
  const len = source.length;
  const codeChars = source.split("");
  const structureChars = source.split("");
  let i = 0;

  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];

    // Single-line comment
    if (ch === "/" && next === "/") {
      codeChars[i] = " ";
      codeChars[i + 1] = " ";
      structureChars[i] = " ";
      structureChars[i + 1] = " ";
      i += 2;
      while (i < len && source[i] !== "\n") {
        codeChars[i] = " ";
        structureChars[i] = " ";
        i++;
      }
      continue;
    }

    // Multi-line comment
    if (ch === "/" && next === "*") {
      codeChars[i] = " ";
      codeChars[i + 1] = " ";
      structureChars[i] = " ";
      structureChars[i + 1] = " ";
      i += 2;
      while (i < len && !(source[i] === "*" && source[i + 1] === "/")) {
        if (source[i] !== "\n") {
          codeChars[i] = " ";
          structureChars[i] = " ";
        }
        i++;
      }
      if (i < len) {
        codeChars[i] = " ";
        codeChars[i + 1] = " ";
        structureChars[i] = " ";
        structureChars[i + 1] = " ";
        i += 2;
      }
      continue;
    }

    // String or template literal (keep in codeChars so "Page.bringToFront" matches,
    // but blank out interior braces in structureChars so brace matching stays accurate)
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      structureChars[i] = " ";
      i++;
      while (i < len && source[i] !== quote) {
        if (source[i] === "\\") {
          if (source[i] !== "\n") structureChars[i] = " ";
          i++;
          if (i < len && source[i] !== "\n") structureChars[i] = " ";
          i++;
          continue;
        }
        if (source[i] !== "\n") structureChars[i] = " ";
        i++;
      }
      if (i < len) {
        structureChars[i] = " ";
        i++;
      }
      continue;
    }

    i++;
  }

  return {
    codeOnly: codeChars.join(""),
    structureOnly: structureChars.join(""),
  };
}

/**
 * Checks whether a `{` at `openBraceIdx` in `structureOnly` is the start of a
 * function or arrow-function body rather than a control-flow or object block.
 */
function isFunctionBrace(structureOnly, openBraceIdx) {
  let j = openBraceIdx - 1;
  while (j >= 0 && /\s/.test(structureOnly[j])) j--;
  if (j < 0) return false;

  // Arrow function: `... => {`
  if (structureOnly[j] === ">" && structureOnly[j - 1] === "=") {
    return true;
  }

  // `function ...(...) {` or method `name(...) {`
  if (structureOnly[j] === ")") {
    let depth = 1;
    j--;
    while (j >= 0 && depth > 0) {
      if (structureOnly[j] === ")") depth++;
      else if (structureOnly[j] === "(") depth--;
      j--;
    }
    while (j >= 0 && /\s/.test(structureOnly[j])) j--;
    if (j < 0) return false;
    let endWord = j + 1;
    while (j >= 0 && /[A-Za-z0-9_$]/.test(structureOnly[j])) j--;
    const word = structureOnly.slice(j + 1, endWord);
    if (!word || CONTROL_FLOW_KEYWORDS.has(word)) return false;
    if (word === "function") return true;
    // Check if preceded by `function` or `async`
    let k = j;
    while (k >= 0 && /\s/.test(structureOnly[k])) k--;
    let endPrev = k + 1;
    while (k >= 0 && /[A-Za-z0-9_$]/.test(structureOnly[k])) k--;
    const prevWord = structureOnly.slice(k + 1, endPrev);
    if (prevWord === "function" || prevWord === "async") return true;
  }

  return false;
}

/**
 * Finds all function body `{ ... }` spans in `structureOnly`.
 */
function findFunctionSpans(structureOnly) {
  const stack = [];
  const spans = [];
  for (let i = 0; i < structureOnly.length; i++) {
    const ch = structureOnly[i];
    if (ch === "{") {
      stack.push({ open: i, isFn: isFunctionBrace(structureOnly, i) });
    } else if (ch === "}") {
      const top = stack.pop();
      if (top && top.isFn) {
        spans.push({ open: top.open, close: i });
      }
    }
  }
  return spans;
}

/**
 * Extracts the relevant scope text for a match at `matchIdx` so we can verify
 * whether it has both a `focus-optin:` comment and a policy reference.
 */
function extractEnclosingScope(sourceText, structureOnly, fnSpans, matchIdx) {
  // Find innermost function span containing matchIdx
  let best = null;
  for (const span of fnSpans) {
    if (span.open < matchIdx && matchIdx < span.close) {
      if (!best || span.open > best.open) {
        best = span;
      }
    }
  }

  if (best) {
    // Include up to 240 chars before `best.open` on the same or immediately preceding lines
    // so leading `// focus-optin:` or `/* focus-optin: */` right before `function` is captured,
    // without bleeding across sibling functions on the same minified line.
    let prefixStart = Math.max(0, best.open - 240);
    for (const span of fnSpans) {
      if (span.close < best.open && span.close + 1 > prefixStart) {
        prefixStart = span.close + 1;
      }
    }
    return sourceText.slice(prefixStart, best.close + 1);
  }

  // Fallback for top-level statements: check a small local window around the match
  const start = Math.max(0, matchIdx - 240);
  const end = Math.min(sourceText.length, matchIdx + 240);
  return sourceText.slice(start, end);
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) {
    if (text[i] === "\n") line++;
  }
  return line;
}

function snippetAt(sourceText, lineNum, matchText, matchIdx) {
  const lines = sourceText.split(/\r?\n/);
  const rawLine = (lines[lineNum - 1] ?? "").trim();
  if (rawLine.length <= 140) return rawLine;
  // For single-line packed files (e.g. lib/tools.js), extract a compact window around the match
  const start = Math.max(0, matchIdx - 40);
  const end = Math.min(sourceText.length, matchIdx + matchText.length + 40);
  return sourceText.slice(start, end).replace(/\s+/g, " ").trim();
}

/**
 * Scans a single source string and returns an array of violation objects:
 * `{ file, line, patternId, snippet, formatted }`
 */
export function scanSource(sourceText, filePath = "<input>") {
  const normFile = String(filePath).replace(/\\/g, "/");
  const { codeOnly, structureOnly } = maskSource(sourceText);
  const fnSpans = findFunctionSpans(structureOnly);
  const violations = [];
  const seen = new Set();

  for (const pat of PATTERNS) {
    const re = new RegExp(pat.regex.source, pat.regex.flags);
    let m;
    while ((m = re.exec(codeOnly)) !== null) {
      const matchIdx = m.index;
      const matchText = m[0];
      const line = lineNumberAt(sourceText, matchIdx);
      const scope = extractEnclosingScope(sourceText, structureOnly, fnSpans, matchIdx);
      const hasOptIn = OPTIN_COMMENT_RE.test(scope);
      const hasPolicyRef = POLICY_REF_RE.test(scope);

      if (!hasOptIn || !hasPolicyRef) {
        const snippet = snippetAt(sourceText, line, matchText, matchIdx);
        const key = `${normFile}:${line}:${matchIdx}`;
        if (!seen.has(key)) {
          seen.add(key);
          violations.push({
            file: normFile,
            line,
            patternId: pat.id,
            snippet,
            formatted: `${normFile}:${line}: ${snippet}`,
          });
        }
      }
    }
  }

  violations.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  return violations;
}

function collectTargetFiles(root) {
  const out = [];
  const walk = (dir) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && /\.(js|mjs)$/.test(entry.name)) {
        out.push(relative(root, full).replace(/\\/g, "/"));
      }
    }
  };
  walk(join(root, "lib"));
  for (const top of ["background.js", "popup.js"]) {
    if (existsSync(join(root, top))) out.push(top);
  }
  return out.sort();
}

function getStagedTargetFiles(root) {
  let stdout = "";
  try {
    stdout = execFileSync("git", ["diff", "--cached", "--name-only", "--diff-filter=ACMR"], {
      cwd: root,
      encoding: "utf8",
    });
  } catch {
    return [];
  }
  return stdout
    .split(/\r?\n/)
    .map((s) => s.trim().replace(/\\/g, "/"))
    .filter((f) => /^(lib\/.*\.(js|mjs)|background\.js|popup\.js)$/.test(f))
    .filter((f) => existsSync(join(root, f)) && statSync(join(root, f)).isFile())
    .sort();
}

/**
 * Scans the repository (or staged files) and returns `{ filesScanned, violations }`.
 */
export function scanRepo({ root = process.cwd(), staged = false, files = null } = {}) {
  const absRoot = resolve(root);
  const targets = Array.isArray(files)
    ? files
    : staged
      ? getStagedTargetFiles(absRoot)
      : collectTargetFiles(absRoot);

  const violations = [];
  for (const relFile of targets) {
    const fullPath = join(absRoot, relFile);
    if (!existsSync(fullPath)) continue;
    const text = readFileSync(fullPath, "utf8");
    violations.push(...scanSource(text, relFile));
  }
  return { filesScanned: targets.length, violations };
}

export function runSelfTest() {
  const cases = [
    {
      name: "unguarded windows.update({focused:true})",
      code: `async function stealWin(id) {\n  await chrome.windows.update(id, { focused: true });\n}`,
      file: "lib/example.js",
      expectViolations: 1,
    },
    {
      name: "unguarded Page.bringToFront",
      code: `async function stealCdp(M, id) {\n  await M.send(id, "Page.bringToFront", {});\n}`,
      file: "lib/example.js",
      expectViolations: 1,
    },
    {
      name: "unguarded tabs.update({active:true}) with nested parens",
      code: `async function stealTab(cmd) {\n  await chrome.tabs.update(Number(cmd.tabId), { active: true });\n}`,
      file: "background.js",
      expectViolations: 1,
    },
    {
      name: "guarded with // focus-optin: but missing preventFocusSteal",
      code: `async function halfGuarded(id) {\n  // focus-optin: caller asked for it\n  await chrome.windows.update(id, { focused: true });\n}`,
      file: "lib/example.js",
      expectViolations: 1,
    },
    {
      name: "guarded with both // focus-optin: and preventFocusSteal",
      code: `async function fullyGuarded(id, cfg) {\n  // focus-optin: explicit window activation when policy permits\n  if (cfg.preventFocusSteal !== true) {\n    await chrome.windows.update(id, { focused: true });\n  }\n}`,
      file: "lib/example.js",
      expectViolations: 0,
    },
    {
      name: "single-line function in lib/tools.js with /* focus-optin: ... */ + focusAllowed",
      code: `export function registerTools(rpc,M,{getConfig:_b=()=>({})}={}){async function P(tabId,{focusWindow:_P=false}={}){/* focus-optin: P() gates Page.bringToFront via focusAllowed(preventFocusSteal) */if(!focusAllowed({focusWindow:_P},_b()))return{activated:false};await M.send(tabId,"Page.bringToFront",{});}async function K(id){return id;}}`,
      file: "lib/tools.js",
      expectViolations: 0,
    },
    {
      name: "single-line file where one function is guarded and a sibling function is unguarded",
      code: `export function registerTools(rpc,M,{getConfig:_b=()=>({})}={}){async function P(tabId,{focusWindow:_P=false}={}){/* focus-optin: P() gates Page.bringToFront via focusAllowed(preventFocusSteal) */if(!focusAllowed({focusWindow:_P},_b()))return{activated:false};await M.send(tabId,"Page.bringToFront",{});}async function S(args){await M.send(1,"Page.bringToFront",{});}}`,
      file: "lib/tools.js",
      expectViolations: 1,
    },
  ];

  for (const c of cases) {
    const res = scanSource(c.code, c.file);
    if (res.length !== c.expectViolations) {
      throw new Error(
        `Self-test failed [${c.name}]: expected ${c.expectViolations} violations, got ${res.length} (${JSON.stringify(res)})`,
      );
    }
  }
  return true;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const argv = process.argv.slice(2);
  if (argv.includes("--self-test")) {
    try {
      runSelfTest();
      console.log("OK focus-guard self-test");
      process.exit(0);
    } catch (e) {
      console.error(`FAIL focus-guard self-test: ${e.message}`);
      process.exit(1);
    }
  }

  const staged = argv.includes("--staged");
  const { filesScanned, violations } = scanRepo({ root: process.cwd(), staged });
  if (violations.length > 0) {
    for (const v of violations) {
      console.log(v.formatted);
    }
    process.exit(1);
  }
  console.log(`OK focus-guard: ${filesScanned} files scanned, 0 violations`);
  process.exit(0);
}
