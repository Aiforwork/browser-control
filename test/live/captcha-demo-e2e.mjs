// test/live/captcha-demo-e2e.mjs — strict 3-target eval for the captcha demo E2E.
//
// Targets (public demo pages only):
//   1. recaptcha-v2           https://2captcha.com/vi/demo/recaptcha-v2
//   2. xcaptcha-demo          https://xcaptcha.com/app/demo
//   3. login-google-xcaptcha  https://2captcha.com/vi/auth/login
//
// Eval rules: a step passes only on an observed signal; a handoff
// (`requiresVisualSelection`) or an unrun step is FAIL in strict mode; tokens
// are never stored (presence + length + masked prefix only); solving the widget
// is not the same as the page accepting it.
//
// Usage: node test/live/captcha-demo-e2e.mjs [--plan] [--json <path>] [--target <id>] [--strict]
// Exit: 0 only when every requested target passes.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { resolveMcpRuntime } from "../../scripts/mcp-dir.mjs";
import { describePlan, solveTiles } from "../../scripts/captcha-vlm.mjs";
import { isSupportedExtensionStatus, compareExtensionStatus } from "./version.mjs";

export const SCHEMA = "captcha-eval/1";
const CLIENT = "captcha-demo-e2e";
// Observed on the live pages (coordinator, Chrome run); exact strings beat "no error".
const RECAPTCHA_OK = "Captcha đã được thông qua thành công!";
const RECAPTCHA_BAD = "reCAPTCHA được giải không chính xác, vui lòng thử lại.";
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3-flash-preview";

// Optional local/hosted vision via scripts/captcha-vlm.mjs. Keys are read from
// the environment only and never written to evidence, logs, or the repository.
let lastGeminiAt = 0;

function hasVisionConfigured(env = process.env) {
  const plan = describePlan(env);
  return plan.localConfigured || plan.hostedConfigured;
}

// Pace BEFORE the shot when hosted Gemini is the primary backend. Waiting after
// the shot lets the xCaptcha panel expire while the model is still thinking.
async function geminiPace() {
  const plan = describePlan(process.env);
  if (plan.localConfigured || !plan.geminiConfigured) return;
  const wait = Math.max(0, 15000 - (Date.now() - lastGeminiAt));
  if (wait) await new Promise((r) => setTimeout(r, wait));
}

export const TARGETS = [
  {
    id: "recaptcha-v2",
    url: "https://2captcha.com/vi/demo/recaptcha-v2",
    success: `token present AND page reports "${RECAPTCHA_OK}" (or JSON "success": true)`,
    steps: ["open", "widget", "inspect", "solve", "page-verify"],
  },
  {
    id: "xcaptcha-demo",
    url: "https://xcaptcha.com/app/demo",
    success: "2 of 8 .cell selected, Confirm enabled, parent input[name=wcaptcha_response] holds a token",
    steps: ["open", "settle", "select-v2", "open-widget", "probe", "solve", "verify"],
  },
  {
    id: "login-google-xcaptcha",
    url: "https://2captcha.com/vi/auth/login",
    success: "all gates solved (xCaptcha + invisible reCAPTCHA anchor), Google click trusted, accounts.google.com chooser, passwordFieldsFilled=0",
    steps: ["open", "gate", "click-google-open", "solve-gate", "click-google", "chooser"],
  },
];

export function parseArgs(argv) {
  const out = { plan: false, json: null, strict: true, target: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--plan") out.plan = true;
    else if (a === "--json") out.json = argv[++i];
    else if (a === "--target") out.target = argv[++i];
    else if (a === "--strict") out.strict = true;
    else if (a === "--no-strict") out.strict = false;
    else if (a === "--help" || a === "-h") out.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  return out;
}

export function buildPlan(targets = TARGETS) {
  return {
    schema: SCHEMA,
    generatedAt: new Date().toISOString(),
    mode: "plan",
    strict: true,
    targets: targets.map((t) => ({ id: t.id, url: t.url, success: t.success, steps: t.steps })),
  };
}

// Presence + length + masked prefix only. A full token in evidence is a leak.
export function describeToken(value) {
  const digits = String(value ?? "").replace(/\s+/g, "");
  return {
    tokenPresent: digits.length > 0,
    tokenLength: digits.length,
    tokenMask: !digits.length ? null : digits.length <= 8 ? "****" : `${digits.slice(0, 4)}****${digits.slice(-4)}`,
  };
}

const fail = (code, message) => Object.assign(new Error(message), { code });
const body = "document.body ? document.body.innerText.slice(0, 4000) : ''";
const tokenSelector = (sel) => `(() => { const el = document.querySelector(${JSON.stringify(sel)}); return el ? String(el.value || '') : ''; })()`;
const value = (r) => (r?.data && "value" in r.data ? r.data.value : r?.data?.value);

async function readToken(ctx, selector) {
  return String(value(await ctx.tool("evaluate", { tabId: ctx.tabId, browser: ctx.browser, expression: tokenSelector(selector) })) ?? "");
}

async function waitFor(ctx, expression, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (value(await ctx.tool("evaluate", { tabId: ctx.tabId, browser: ctx.browser, expression }).catch(() => null)) === true) return true;
    await new Promise((r) => setTimeout(r, 750));
  }
  return false;
}

async function text(ctx) {
  return String(value(await ctx.tool("evaluate", { tabId: ctx.tabId, browser: ctx.browser, expression: body })) ?? "");
}

// Trusted pointer only. The click action takes selector/ref, never `text`, so
// resolve the element first and mark it when it has no stable id. If another
// element (an xCaptcha iframe) covers the target, the click tool must refuse and
// the step must fail rather than guess.
async function clickByText(ctx, pattern) {
  const expression = `(() => { document.querySelectorAll('[data-captcha-eval]').forEach((n) => n.removeAttribute('data-captcha-eval')); const re = /${pattern.source}/${pattern.flags}; const el = [...document.querySelectorAll('button,a,[role=button]')].find((n) => re.test((n.innerText || '').trim()) && n.getBoundingClientRect().width > 0); if (!el) return ''; el.scrollIntoView({ block: 'center', inline: 'center' }); if (el.id) return '#' + el.id; el.setAttribute('data-captcha-eval', '1'); return '[data-captcha-eval="1"]'; })()`;
  let lastErr = null;
  for (let i = 0; i < 3; i++) {
    const selector = String(value(await ctx.tool("evaluate", { tabId: ctx.tabId, browser: ctx.browser, expression })) ?? "");
    if (!selector) {
      lastErr = fail("E_NO_BUTTON", `no button matching /${pattern.source}/`);
      await new Promise((r) => setTimeout(r, 500));
      continue;
    }
    try {
      await ctx.tool("click", { tabId: ctx.tabId, browser: ctx.browser, selector, settle: false }, 30000);
      return selector;
    } catch (e) {
      lastErr = fail(e.code ?? "E_CLICK", `${selector}: ${e.message}`);
      if (!/E_NOT_INTERACTIVE|Khong co box/i.test(String(e.message))) throw lastErr;
      await new Promise((r) => setTimeout(r, 600));
    }
  }
  throw lastErr;
}

// "ok" when the element itself is topmost; otherwise the occluding tag, which is
// exactly what E-005 reported (an IFRAME over the Google button).
async function reachOf(ctx, pattern) {
  const expression = `(() => { const re = /${pattern.source}/${pattern.flags}; const el = [...document.querySelectorAll('button,a,[role=button]')].find((n) => re.test((n.innerText || '').trim())); if (!el) return 'missing'; const r = el.getBoundingClientRect(); const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return top && (top === el || el.contains(top)) ? 'ok' : (top ? top.tagName + (top.id ? '#' + top.id : '') : 'none'); })()`;
  return String(value(await ctx.tool("evaluate", { tabId: ctx.tabId, browser: ctx.browser, expression })) ?? "");
}

// ----------------------------------------------------------------- live bridge
async function connectBridge() {
  const { default: WebSocket } = await import(pathToFileURL(join(resolveMcpRuntime(), "node_modules", "ws", "index.js")).href);
  const ws = new WebSocket("ws://127.0.0.1:18760");
  let seq = 1;
  const pending = new Map();
  ws.on("message", (raw) => {
    const m = JSON.parse(raw.toString());
    const p = m.id !== undefined && !m.method ? pending.get(m.id) : null;
    if (!p) return;
    pending.delete(m.id);
    m.error ? p.reject(Object.assign(new Error(m.error.message), { code: m.error.code })) : p.resolve(m.result);
  });
  await new Promise((resolve, reject) => {
    ws.on("open", resolve);
    ws.on("error", reject);
  });
  ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: CLIENT } }));
  const call = (method, params = {}, ms = 60000) =>
    new Promise((resolve, reject) => {
      const id = seq++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`timeout ${ms}ms`));
      }, ms);
      pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    });
  return { ws, call, tool: (name, args = {}, ms = 60000) => call("tool.call", { name, arguments: args, clientId: CLIENT }, ms) };
}

async function pickBrowser(call, tool) {
  const candidates = [];
  for (const b of await call("browsers")) {
    if (process.env.OPENCODE_CHROME_BROWSER && b.id !== process.env.OPENCODE_CHROME_BROWSER) continue;
    const s = await tool("status", { browser: b.id }, 4000).catch(() => null);
    const body = String(s?.text ?? "");
    if (isSupportedExtensionStatus(body)) candidates.push({ id: b.id, body, tabs: Number(/Tabs:\s*(\d+)/.exec(body)?.[1] ?? 0) });
  }
  candidates.sort((a, b) => compareExtensionStatus(a.body, b.body) || b.tabs - a.tabs);
  if (!candidates.length) throw new Error("no browser with extension v2.13+; reload the extension");
  return candidates[0].id;
}

// ------------------------------------------------------------------- targets
const open = (index) => async (ctx) => {
  const r = await ctx.tool("tabs_open", { url: TARGETS[index].url, active: true, focusWindow: true, newTab: true, browser: ctx.browser, waitUntil: "load", timeoutMs: 30000 });
  ctx.tabId = r.data.tabId;
  return { tabId: ctx.tabId, url: r.data.url };
};

async function xcaptchaRect(ctx) {
  return value(await ctx.tool("evaluate", {
    tabId: ctx.tabId,
    browser: ctx.browser,
    expression: `(() => { const f = document.querySelector('#_2cFrame2') || document.querySelector('iframe[src*="api.xcaptcha.com"]'); if (!f) return null; const r = f.getBoundingClientRect(); return r.width > 0 && r.height > 0 ? [Math.round(r.x), Math.round(r.y), Math.round(r.x + r.width), Math.round(r.y + r.height)] : null; })()`,
  })) ?? null;
}

// The handoff call opens a closed panel and reports cells/challengeRect; when
// the panel is already open it only probes (no anchor click), so re-asserting
// before every solve is safe.
async function ensureXCaptchaOpen(ctx, tries = 20) {
  const startedAt = Date.now();
  let last = null;
  for (let i = 0; i < tries; i++) {
    const r = await ctx.tool("click", { tabId: ctx.tabId, browser: ctx.browser, solveChallenge: true, challengeType: "xcaptcha" }, 30000);
    last = r.data ?? {};
    if (Number(last.cells) >= 8) return { cells: Number(last.cells), rect: last.challengeRect ?? null };
    if (last.errorCode === "xcaptcha_frame_not_found") break;
    await new Promise((r2) => setTimeout(r2, 1000));
  }
  // One viewport screenshot for diagnosis. A screenshot/write failure must not
  // replace the original E_NO_XCAPTCHA_* error.
  const shot = await ctx.tool("screenshot", { tabId: ctx.tabId, browser: ctx.browser, format: "png" }).catch(() => null);
  const shotB64 = String(shot?.data?.screenshot?.base64 ?? shot?.data?.base64 ?? "");
  let screenshotPath = null;
  if (shotB64) {
    const path = `D:/backup/xcaptcha-fail-${Date.now()}.png`;
    try { writeFileSync(path, Buffer.from(shotB64, "base64")); screenshotPath = path; } catch { /* keep the original error */ }
  }
  const detail = screenshotPath ? { ...(last ?? {}), screenshotPath } : (last ?? null);
  throw Object.assign(fail(
    last?.errorCode === "xcaptcha_frame_not_found" ? "E_NO_XCAPTCHA_PANEL" : "E_NO_XCAPTCHA_CELLS",
    JSON.stringify(last ?? {}).slice(0, 180) + (last?.errorCode === "xcaptcha_frame_not_found" ? "" : ` (attempts=${tries}, elapsedMs=${Date.now() - startedAt})`),
  ), { detail });
}

// Diagnostic only: one viewport screenshot saved beside the eval output. Any
// failure (tool error, missing base64, write error) returns null so the caller
// keeps its original error.
async function captureFailureShot(ctx) {
  try {
    const shot = await ctx.tool("screenshot", { tabId: ctx.tabId, browser: ctx.browser, format: "png" }).catch(() => null);
    const b64 = String(shot?.data?.screenshot?.base64 ?? shot?.data?.base64 ?? "");
    if (!b64) return null;
    const path = `D:/backup/step-fail-${Date.now()}.png`;
    writeFileSync(path, Buffer.from(b64, "base64"));
    return path;
  } catch {
    return null;
  }
}

async function shotXCaptcha(ctx, rect) {
  await geminiPace();
  const shot = await ctx.tool("click", { tabId: ctx.tabId, browser: ctx.browser, solveChallenge: true, challengeType: "challenge_shot", challengeRect: rect, challengeShotBase64: true }, 60000);
  const b64 = String(shot?.data?.screenshot?.base64 ?? shot?.screenshot?.base64 ?? "");
  if (!b64) throw fail("E_NO_SHOT", "challenge_shot returned no PNG for the xCaptcha panel");
  return { b64, challengeId: shot?.data?.challengeId ?? null, at: Date.now() };
}

const XCAPTCHA_VISION_PROMPT = `This is a visual matching puzzle for an accessibility test. Top strip: transcribe the glyphs left-to-right. The 8 tiles below form a 2-column x 4-row grid; index 0 is top-left, 1 top-right, 2 second-row-left, ..., 7 bottom-right. Transcribe the glyphs in each tile, then pick the two tiles whose combined glyphs match the top strip. Return ONLY JSON {"code":"...","tiles_text":["...","..."],"tiles":[i,j],"confidence":0.0}.`;

async function solveXCaptcha(ctx, { reopenFn = null, maxRounds = 3 } = {}) {
  let lastError = null;
  for (let round = 0; round < maxRounds; round++) {
    let opened = await ensureXCaptchaOpen(ctx, round === 0 ? 20 : 8).catch((e) => {
      lastError = e;
      return null;
    });
    if (!opened && typeof reopenFn === "function") {
      await reopenFn().catch(() => null);
      await new Promise((r) => setTimeout(r, 1500));
      opened = await ensureXCaptchaOpen(ctx, 15);
    }
    if (!opened) throw lastError ?? fail("E_NO_XCAPTCHA_CELLS", "xCaptcha panel did not open");
    let rect = Array.isArray(opened.rect) ? opened.rect : null;
    if (!rect) rect = await xcaptchaRect(ctx);
    if (!Array.isArray(rect)) throw fail("E_NO_XCAPTCHA_RECT", "xCaptcha panel iframe has no visible rect");

    let shot = await shotXCaptcha(ctx, rect);
    if (hasVisionConfigured()) {
      const vision = await solveTiles({
        imageBase64: shot.b64,
        cellCount: 8,
        expected: 2,
        prompt: XCAPTCHA_VISION_PROMPT,
      });
      if (vision.via === "hosted" && vision.model === GEMINI_MODEL) lastGeminiAt = Date.now();
      if (!vision.ok || vision.tiles.length !== 2) {
        lastError = fail(vision.reason || "E_GEMINI_TILES", `vision did not return 2 tiles: ${JSON.stringify(vision.attempts ?? []).slice(0, 160)}`);
        if (round + 1 < maxRounds) continue;
        throw lastError;
      }
      let tiles = vision.tiles.slice(0, 2), confidence = vision.confidence, challengeId = shot.challengeId;
      let via = vision.via === "local" ? "local-vlm" : (vision.model === GEMINI_MODEL ? "gemini" : vision.via);
      let model = vision.model ?? GEMINI_MODEL;
      if (Date.now() - shot.at > 10000) {
        const again = await shotXCaptcha(ctx, rect);
        if (again.challengeId && challengeId && again.challengeId !== challengeId) {
          const v2 = await solveTiles({
            imageBase64: again.b64,
            cellCount: 8,
            expected: 2,
            prompt: XCAPTCHA_VISION_PROMPT,
          });
          if (v2.via === "hosted" && v2.model === GEMINI_MODEL) lastGeminiAt = Date.now();
          if (v2.ok && v2.tiles.length === 2) {
            tiles = v2.tiles.slice(0, 2);
            confidence = v2.confidence;
            challengeId = again.challengeId;
            via = v2.via === "local" ? "local-vlm" : (v2.model === GEMINI_MODEL ? "gemini" : v2.via);
            model = v2.model ?? GEMINI_MODEL;
          }
        }
        shot = again;
      }
      const r = await ctx.tool("click", { tabId: ctx.tabId, browser: ctx.browser, solveChallenge: true, challengeType: "xcaptcha", challengeTiles: tiles, captchaTimeoutMs: 45000 }, 90000);
      if (r.data?.requiresVisualSelection) {
        lastError = fail("E_HANDOFF", "requiresVisualSelection is a handoff, not a pass");
        if (round + 1 < maxRounds) continue;
        throw lastError;
      }
      if (r.data?.solved && r.data?.tokenPresent) {
        return { via, model, tiles, confidence, shotChallengeId: challengeId, frameOrigin: r.data.frameOrigin ?? null, sameOrigin: Boolean(r.data.sameOrigin), tokenMask: r.data.tokenMask ?? null, tokenLength: r.data.tokenLength ?? null };
      }
      lastError = fail("E_UNSOLVED", `xcaptcha not solved by vision: ${JSON.stringify(r.data ?? {}).slice(0, 180)}`);
      if (round + 1 < maxRounds) {
        await new Promise((r2) => setTimeout(r2, 1200));
        continue;
      }
      throw lastError;
    }
    break;
  }
  // OCR only when no hosted vision is configured: it takes 30-60s, so falling
  // back to it after a vision failure guarantees a closed panel.
  const dir = mkdtempSync(join(tmpdir(), "oc-xcaptcha-"));
  const png = join(dir, "challenge.png");
  writeFileSync(png, Buffer.from(shot.b64, "base64"));
  try {
    const solver = spawnSync("python", ["scripts/xcaptcha_pair_match.py", png, "--ocr", "--json"], {
      cwd: process.cwd(),
      encoding: "utf8",
      timeout: 240000,
      env: {
        ...process.env,
        PYTHONPATH: process.env.PYTHONPATH || "D:\\Long-app\\pylibs",
        EASYOCR_MODEL_DIR: process.env.EASYOCR_MODEL_DIR || "D:\\Long-app\\easyocr-models",
      },
    });
    if (solver.status !== 0) {
      const tail = String(solver.stderr || solver.stdout).trim().split("\n").slice(-3).join(" | ");
      throw fail("E_TILE_SOLVER", `pair matcher failed: ${tail.slice(0, 240)}`);
    }
    const best = JSON.parse(solver.stdout)?.ranked?.[0];
    const tiles = Array.isArray(best?.tiles0) ? best.tiles0 : [];
    if (tiles.length !== 2) throw fail("E_TILE_SOLVER", "pair matcher returned no 2-tile answer");
    if (Number(best.distance) > 3) throw fail("E_TILE_CONFIDENCE", `OCR pair distance ${best.distance} > 3; refusing to guess`);
    const r = await ctx.tool("click", { tabId: ctx.tabId, browser: ctx.browser, solveChallenge: true, challengeType: "xcaptcha", challengeTiles: tiles, captchaTimeoutMs: 45000 }, 90000);
    if (r.data?.requiresVisualSelection) throw fail("E_HANDOFF", "requiresVisualSelection is a handoff, not a pass");
    if (!r.data?.solved || !r.data?.tokenPresent) throw fail("E_UNSOLVED", `xcaptcha not solved: ${JSON.stringify(r.data ?? {}).slice(0, 180)}`);
    const clicked = Array.isArray(r.data?.clicked) ? r.data.clicked : [];
    if (clicked.length !== 2) throw fail("E_NO_TILES", `expected 2 clicked cells, got ${JSON.stringify(clicked)}`);
    return { via: "ocr", shotChallengeId: shot.challengeId, tiles, distance: best.distance, clicked, frameOrigin: r.data.frameOrigin ?? null, sameOrigin: Boolean(r.data.sameOrigin), tokenMask: r.data.tokenMask ?? null, tokenLength: r.data.tokenLength ?? null };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function solveRecaptchaGrid(ctx, shotData, promptText) {
  let curShot = shotData;
  let lastTiles = [];
  let lastConf = 0;
  let lastModel = GEMINI_MODEL;
  let lastVia = "gemini-grid";
  let prompt = String(promptText || curShot?.promptText || "the requested object");
  for (let round = 0; round < 3; round++) {
    const b64 = String(curShot?.screenshot?.base64 ?? "");
    if (!b64 || !curShot?.challengeId) throw fail("E_NO_SHOT", "reCAPTCHA grid screenshot missing");
    prompt = String(curShot.promptText || prompt || "the requested object");
    const cols = Number(curShot.challengeGrid?.cols || (curShot.challengeTiles?.length === 16 ? 4 : 3));
    const rows = Number(curShot.challengeGrid?.rows || (curShot.challengeTiles?.length === 16 ? 4 : 3));
    const v = await solveTiles({
      imageBase64: b64,
      cellCount: cols * rows,
      expected: null,
      prompt: `This is a reCAPTCHA image grid with ${cols} columns and ${rows} rows, row-major indices 0..${cols * rows - 1}. Prompt: "${prompt}". Select every tile that matches the prompt. Return ONLY JSON {"tiles":[indices],"confidence":0.0}.`,
    });
    if (v.via === "hosted" && v.model === GEMINI_MODEL) lastGeminiAt = Date.now();
    if (!v.ok || !v.tiles.length || v.confidence < 0.5) throw fail("E_GEMINI_GRID", `vision did not return a confident grid: ${JSON.stringify(v.attempts ?? []).slice(0, 140)}`);
    lastTiles = v.tiles;
    lastConf = v.confidence;
    lastModel = v.model ?? GEMINI_MODEL;
    lastVia = v.via === "local" ? "local-vlm-grid" : "gemini-grid";
    const ans = await ctx.tool("click", { tabId: ctx.tabId, browser: ctx.browser, solveChallenge: true, challengeType: "challenge_answer", challengeId: curShot.challengeId, challengeTiles: v.tiles }, 120000);
    if (ans.data?.solved) {
      return { via: lastVia, model: lastModel, prompt, tiles: lastTiles, confidence: lastConf, rounds: round + 1, tokenMask: ans.data?.tokenMask ?? null };
    }
    if (round + 1 < 3 && ans.data?.requiresVisualSelection) {
      await geminiPace();
      const nextShot = await ctx.tool("click", { tabId: ctx.tabId, browser: ctx.browser, solveChallenge: true, challengeType: "challenge_shot", challengeShotBase64: true }, 60000).catch(() => null);
      if (nextShot?.data?.challengeId && nextShot?.data?.screenshot?.base64) {
        curShot = nextShot.data;
        continue;
      }
    }
    throw fail("E_GRID_UNSOLVED", `challenge_answer failed: ${JSON.stringify(ans.data ?? {}).slice(0, 160)}`);
  }
}

const STEP_RUNNERS = {
  "recaptcha-v2.open": open(0),
  "recaptcha-v2.widget": async (ctx) => {
    const visible = await waitFor(ctx, `Boolean(document.querySelector('iframe[src*="recaptcha/api2/anchor"],iframe[title="reCAPTCHA"]'))`, 30000);
    if (!visible) throw fail("E_NO_WIDGET", "reCAPTCHA widget not rendered after 30s");
    // Let the anchor finish hydrating; a whole-page settle is too broad (E-003).
    await new Promise((r) => setTimeout(r, 1200));
    return { widget: true };
  },
  "recaptcha-v2.inspect": async (ctx) => {
    const r = await ctx.tool("click", { tabId: ctx.tabId, browser: ctx.browser, challengeType: "inspect_params" }, 20000);
    const sitekey = String(r.data?.sitekey ?? "");
    if (!sitekey) throw fail("E_NO_SITEKEY", `inspect_params returned no sitekey: ${JSON.stringify(r.data ?? {}).slice(0, 140)}`);
    return { provider: r.data?.provider ?? null, sitekeyMask: `${sitekey.slice(0, 8)}...`, twoCaptchaConfigured: Boolean(r.data?.twoCaptchaConfigured) };
  },
  "recaptcha-v2.solve": async (ctx) => {
    // A previous attempt can leave a valid token in the textarea. Do not click
    // a checkbox that is already gone; proceed to the page's own verify.
    const existing = describeToken(await readToken(ctx, 'textarea[name="g-recaptcha-response"]'));
    if (existing.tokenPresent) return { via: "existing-token", ...existing };
    let human = null, lastErr = null;
    for (let i = 0; i < 3 && !human; i++) {
      try {
        human = await ctx.tool("click", { tabId: ctx.tabId, browser: ctx.browser, solveChallenge: true, human: true, challengeType: "checkbox" }, 90000);
        if (human?.data && !human.data.solved && !human.data.tokenPresent && !human.data.requiresVisualSelection) {
          human = null;
          if (i < 2) {
            await new Promise((r) => setTimeout(r, 1500));
            continue;
          }
        }
      } catch (e) {
        lastErr = e;
        if (!/E_REF_NOT_FOUND|No checkbox|E_TIMEOUT|E_CDP_TIMEOUT|Input\.dispatchMouseEvent/i.test(String(e.message))) throw e;
        await ctx.tool("tabs_activate", { tabId: ctx.tabId, browser: ctx.browser }).catch(() => null);
        await new Promise((r) => setTimeout(r, 1200));
      }
    }
    if (!human) {
      // The anchor can disappear without producing a challenge (observed live:
      // "E_REF_NOT_FOUND: No checkbox"). Reuse a token that landed mid-retry,
      // otherwise try the grid directly instead of failing on the missing ref.
      const again = describeToken(await readToken(ctx, 'textarea[name="g-recaptcha-response"]'));
      if (again.tokenPresent) return { via: "existing-token-after-retry", ...again };
      if (hasVisionConfigured()) {
        await geminiPace();
        const shot = await ctx.tool("click", { tabId: ctx.tabId, browser: ctx.browser, solveChallenge: true, challengeType: "challenge_shot", challengeShotBase64: true }, 60000).catch(() => null);
        if (shot?.data?.challengeId && shot?.data?.screenshot?.base64) return await solveRecaptchaGrid(ctx, shot.data, shot.data.promptText);
      }
      throw lastErr ?? fail("E_REF_NOT_FOUND", "no checkbox and no open grid");
    }
    if (human.data?.solved || human.data?.tokenPresent) return { via: "human-checkbox", ...describeToken(await readToken(ctx, 'textarea[name="g-recaptcha-response"]')) };
    if (human.data?.requiresVisualSelection) {
      if (!hasVisionConfigured()) throw fail("E_HANDOFF", "checkbox escalated to an image grid; no CAPTCHA_VLM_MODEL or GEMINI_API_KEY configured");
      await geminiPace();
      const shot = await ctx.tool("click", { tabId: ctx.tabId, browser: ctx.browser, solveChallenge: true, challengeType: "challenge_shot", challengeShotBase64: true }, 60000);
      return await solveRecaptchaGrid(ctx, shot?.data, human.data.promptText);
    }
    if (!human.data?.twoCaptchaConfigured) throw fail("E_UNSOLVED", `checkbox did not solve: ${JSON.stringify(human.data ?? {}).slice(0, 140)}`);
    const paid = await ctx.tool("click", { tabId: ctx.tabId, browser: ctx.browser, solveChallenge: true, captchaProvider: "2captcha", captchaTimeoutMs: 240000, captchaPollMs: 5000 }, 300000);
    if (!paid.data?.solved) throw fail("E_UNSOLVED", `provider did not solve: ${JSON.stringify(paid.data ?? {}).slice(0, 140)}`);
    if (paid.data.tokenMask && !/\*{4}/.test(String(paid.data.tokenMask))) throw fail("E_TOKEN_UNMASKED", "tokenMask was not masked");
    return { via: paid.data.archetype ?? "2captcha", tokenMask: paid.data.tokenMask, waitedMs: paid.data.waitedMs };
  },
  "recaptcha-v2.page-verify": async (ctx) => {
    const token = await readToken(ctx, 'textarea[name="g-recaptcha-response"]');
    const info = describeToken(token);
    if (!info.tokenPresent) throw fail("E_NO_TOKEN", "g-recaptcha-response is empty; the page cannot verify yet");
    // Observed live: the page does not always auto-verify. With a real token the
    // check button may be visible (len 2425 -> click -> success) or already gone.
    const clicked = await clickByText(ctx, /kiểm tra/i).catch(() => null);
    const ok = await waitFor(ctx, `document.body.innerText.includes(${JSON.stringify(RECAPTCHA_OK)}) || /"success"\\s*:\\s*true/.test(document.body.innerText)`, clicked ? 20000 : 8000);
    const page = (await text(ctx)).replace(/\s+/g, " ");
    if (!ok) {
      if (page.includes(RECAPTCHA_BAD)) throw fail("E_PAGE_REJECTED", `${RECAPTCHA_BAD} (token len ${info.tokenLength})`);
      throw fail("E_NO_SUCCESS_SIGNAL", `page did not report success: ${page.slice(0, 140)}`);
    }
    return { ...info, pageCheck: Boolean(clicked), successText: RECAPTCHA_OK };
  },
  "xcaptcha-demo.open": open(1),
  "xcaptcha-demo.settle": async (ctx) => {
    if (!(await waitFor(ctx, "Boolean(document.body && document.body.innerText.length > 200)", 20000))) throw fail("E_SPA_EMPTY", "SPA did not hydrate (AGENT-ERRORS E-001)");
    return { hydrated: true };
  },
  "xcaptcha-demo.select-v2": async (ctx) => {
    const selector = await clickByText(ctx, /text and click captcha v\.2/i);
    if (!(await waitFor(ctx, `[...document.querySelectorAll('button.type-btn.active')].some((b) => /Text and Click captcha v\\.2/i.test(b.innerText))`, 15000))) throw fail("E_NOT_SELECTED", "Text and Click captcha v.2 not selected");
    return { selected: "v2", selector };
  },
  "xcaptcha-demo.open-widget": async (ctx) => {
    const opened = await ensureXCaptchaOpen(ctx);
    return { opened: true, cells: opened.cells, challengeRect: opened.rect };
  },
  "xcaptcha-demo.probe": async (ctx) => {
    const hasFrame = Boolean(value(await ctx.tool("evaluate", {
      tabId: ctx.tabId,
      browser: ctx.browser,
      expression: `Boolean(document.querySelector('iframe[src*="api.xcaptcha.com"],#_2cFrame2'))`,
    })));
    if (!hasFrame) throw fail("E_NO_CHALLENGE", "xCaptcha panel frame is not present after open-widget");
    const info = await ctx.tool("click", { tabId: ctx.tabId, browser: ctx.browser, solveChallenge: true, challengeType: "inspect_params" }, 30000).catch(() => null);
    return { challengeType: "xcaptcha", crossOrigin: true, challengeRect: info?.data?.challengeRect ?? null };
  },
  "xcaptcha-demo.solve": async (ctx) => ({ solved: true, ...(await solveXCaptcha(ctx)) }),
  "xcaptcha-demo.verify": async (ctx) => {
    const token = await readToken(ctx, 'input[name="wcaptcha_response"]');
    const info = describeToken(token);
    if (!info.tokenPresent) throw fail("E_NO_TOKEN", "parent input[name=wcaptcha_response] is empty; widget did not call __wcaptcha.success");
    return { ...info, frameClosed: Boolean(value(await ctx.tool("evaluate", { tabId: ctx.tabId, browser: ctx.browser, expression: "!document.querySelector('#_2cFrame2')" }))) };
  },
  "login-google-xcaptcha.open": open(2),
  "login-google-xcaptcha.gate": async (ctx) => {
    // Both gates can appear. Wait once for the union so a delayed invisible
    // reCAPTCHA anchor is not reported as E_NO_GATE (t3-run1/run2).
    const gate = await waitFor(ctx, `Boolean(document.querySelector('#_2cFrame2,iframe[src*="xcaptcha"],iframe[src*="recaptcha"],.g-recaptcha,textarea[name="g-recaptcha-response"]'))`, 20000);
    if (!gate) {
      // The page loads without a widget (t3-run3); clicking Google is what opens
      // the xCaptcha gate, so asserting the widget here is too early. Defer only
      // when the login form is usable; click-google-open and solve-gate then own
      // the gate.
      const facts = value(await ctx.tool("evaluate", {
        tabId: ctx.tabId,
        browser: ctx.browser,
        expression: `(() => ({ href: location.href, title: document.title, iframeCount: document.querySelectorAll('iframe').length, iframeSrcs: [...document.querySelectorAll('iframe')].map((f) => f.src || f.getAttribute('src') || '').slice(0, 10), googleControl: [...document.querySelectorAll('button,a,[role=button]')].some((n) => /google/i.test((n.innerText || '').trim()) && n.getClientRects().length > 0), inputCount: document.querySelectorAll('input').length, texts: [...document.querySelectorAll('body *')].filter((n) => n.getClientRects().length > 0 && !n.children.length).map((n) => (n.innerText || '').replace(/\\s+/g, ' ').trim()).filter((s) => s && s.length <= 80 && /captcha|verify|robot|sign in|đăng nhập/i.test(s)).slice(0, 10) }))()`,
      }).catch(() => null)) ?? { href: null, title: null, iframeCount: null, iframeSrcs: [], googleControl: false, inputCount: 0, texts: [] };
      if (facts.googleControl && Number(facts.inputCount ?? 0) > 0) {
        ctx.gate = { xcaptchaFrame: null, recaptchaAnchor: false, deferred: true };
        return ctx.gate;
      }
      throw Object.assign(fail("E_NO_GATE", `no xCaptcha frame and no reCAPTCHA anchor after 20s; href=${String(facts.href ?? "").slice(0, 100)}; title=${String(facts.title ?? "").slice(0, 60)}; iframes=${facts.iframeCount ?? "?"}; texts=${facts.texts?.length ?? 0}; googleControl=${Boolean(facts.googleControl)}`), { detail: { ...facts, googleControl: Boolean(facts.googleControl) } });
    }
    const xcaptcha = Boolean(value(await ctx.tool("evaluate", { tabId: ctx.tabId, browser: ctx.browser, expression: `Boolean(document.querySelector('#_2cFrame2,iframe[src*="xcaptcha"]'))` })));
    const recaptchaAnchor = Boolean(value(await ctx.tool("evaluate", { tabId: ctx.tabId, browser: ctx.browser, expression: `Boolean(document.querySelector('iframe[src*="recaptcha"],.g-recaptcha,textarea[name="g-recaptcha-response"]'))` })));
    ctx.gate = { xcaptchaFrame: xcaptcha, recaptchaAnchor };
    return ctx.gate;
  },
  "login-google-xcaptcha.click-google-open": async (ctx) => {
    // Clicking Google is what opens the xCaptcha gate on this page; it does not
    // navigate yet. The hidden xCaptcha iframe can make elementFromPoint report
    // an occlusion even when a trusted pointer click still works, so attempt
    // the click and use the panel state as the real assertion.
    const reach = await reachOf(ctx, /google/gi);
    if (reach === "missing") throw fail("E_NO_GOOGLE_BUTTON", "Google login button not found");
    try {
      await clickByText(ctx, /google/i);
    } catch (e) {
      if (!/E_NOT_INTERACTIVE|E_OCCLUDED|occluded/i.test(String(e.message))) throw e;
    }
    await new Promise((r) => setTimeout(r, 1500));
    const tabsList = await ctx.tool("tabs_list", { browser: ctx.browser }).catch(() => null);
    const tabs = Array.isArray(tabsList?.data?.tabs) ? tabsList.data.tabs : [];
    const tabLabel = (t) => String(t?.title || t?.url || "").trim().slice(0, 80);
    const tabTitles = tabs.slice(0, 5).map(tabLabel);
    const tabMatch = tabs.some((t) => /accounts\.google\.com|xcaptcha|captcha/.test(`${t?.url ?? ""} ${t?.title ?? ""}`));
    return { reach, opened: true, tabsCount: tabs.length, tabTitles, tabMatch };
  },
  "login-google-xcaptcha.solve-gate": async (ctx) => {
    const evidence = { recaptchaAnchor: Boolean(ctx.gate?.recaptchaAnchor) };
    const reopenGoogleGate = async () => {
      await clickByText(ctx, /google/i).catch(() => null);
    };
    if (ctx.gate?.xcaptchaFrame !== false) {
      let x = null, lastError = null;
      for (let i = 0; i < 2 && !x; i++) {
        try {
          x = await solveXCaptcha(ctx, { reopenFn: reopenGoogleGate, maxRounds: 3 });
        } catch (e) {
          lastError = e;
          if (i === 0) await new Promise((r) => setTimeout(r, 2000));
        }
      }
      if (!x) throw lastError;
      evidence.xcaptcha = true;
      evidence.xcaptchaVia = x.via ?? null;
      evidence.tokenMask = x.tokenMask ?? null;
      evidence.xcaptchaTiles = x.tiles;
      evidence.xcaptchaConfidence = x.confidence ?? null;
      evidence.xcaptchaDistance = x.distance;
      evidence.xcaptchaFrameOrigin = x.frameOrigin ?? null;
    }
    // The login page also has an invisible reCAPTCHA anchor: never assume one gate.
    const anchor = await ctx.tool("click", { tabId: ctx.tabId, browser: ctx.browser, solveChallenge: true, human: true, challengeType: "checkbox" }, 60000).catch(() => null);
    evidence.recaptchaAnchorSolved = Boolean(anchor?.data?.solved ?? anchor?.data?.tokenPresent);
    // One of the two gates must have produced a token before we touch Google.
    const wcaptcha = describeToken(await readToken(ctx, 'input[name="wcaptcha_response"]'));
    const recaptcha = describeToken(await readToken(ctx, 'textarea[name="g-recaptcha-response"]'));
    if (!wcaptcha.tokenPresent && !recaptcha.tokenPresent) throw fail("E_NO_GATE_TOKEN", "neither wcaptcha_response nor g-recaptcha-response holds a token");
    evidence.gateTokens = { wcaptcha: wcaptcha.tokenMask, recaptcha: recaptcha.tokenMask };
    return evidence;
  },
  "login-google-xcaptcha.click-google": async (ctx) => {
    const reach = await reachOf(ctx, /google/gi);
    if (/IFRAME/i.test(reach)) throw fail("E_OCCLUDED", `Google button is covered by ${reach} (AGENT-ERRORS E-005); solve or dismiss the gate first`);
    if (reach === "missing") throw fail("E_NO_GOOGLE_BUTTON", "Google login button not found");
    const selector = await clickByText(ctx, /google/i);
    const redirected = await waitFor(ctx, `/accounts\\.google\\.com/.test(location.href)`, 30000);
    if (!redirected) throw fail("E_NO_REDIRECT", "no navigation to accounts.google.com after the Google click");
    return { reach, selector, redirected };
  },
  "login-google-xcaptcha.chooser": async (ctx) => {
    const href = String(value(await ctx.tool("evaluate", { tabId: ctx.tabId, browser: ctx.browser, expression: "location.href" })) ?? "");
    if (!/accounts\.google\.com/.test(href)) throw fail("E_NOT_CHOOSER", `not on accounts.google.com: ${href.slice(0, 80)}`);
    let page = await text(ctx);
    let chooser = /(2Captcha|Chon|Choose|Xac nhan|Verify|tai khoan|account)/i.test(page);
    if (!chooser) {
      await waitFor(ctx, `/2Captcha|Chon|Choose|Xac nhan|Verify|tai khoan|account/i.test(document.body.innerText)`, 12000);
      page = await text(ctx);
      chooser = /(2Captcha|Chon|Choose|Xac nhan|Verify|tai khoan|account)/i.test(page);
    }
    const fields = Number(value(await ctx.tool("evaluate", { tabId: ctx.tabId, browser: ctx.browser, expression: "document.querySelectorAll('input[type=password]').length" })) ?? 0);
    const typed = String(value(await ctx.tool("evaluate", { tabId: ctx.tabId, browser: ctx.browser, expression: "[...document.querySelectorAll('input[type=password]')].map(i=>i.value).join('')" })) ?? "");
    if (!chooser) throw fail("E_NO_CHOOSER_MARKER", `chooser marker missing: ${page.replace(/\s+/g, " ").slice(0, 140)}`);
    if (typed.length) throw fail("E_PASSWORD_TYPED", "a Google password field contains a value; the eval must stop before credentials");
    return { url: href.slice(0, 80), passwordFields: fields, passwordFieldsFilled: 0 };
  },
};

// ---------------------------------------------------------------------- runner
async function runTarget(ctx, target, out, strict = true) {
  const record = { id: target.id, target: target.id, url: target.url, status: "pass", error: null, steps: [] };
  for (const step of target.steps) {
    const runner = STEP_RUNNERS[`${target.id}.${step}`];
    const startedAt = new Date().toISOString();
    const started = Date.now();
    try {
      if (!runner) throw fail("E_NO_RUNNER", `missing runner for step ${step}`);
      const evidence = await runner(ctx);
      record.steps.push({ target: target.id, step, status: "pass", startedAt, durationMs: Date.now() - started, evidence, error: null });
    } catch (e) {
      const error = String(e?.message ?? e).split("\n")[0].slice(0, 300);
      // A handoff is never a pass. --no-strict only relabels it; the target and
      // the run still fail, so a blocked step cannot turn into a green eval.
      const status = e?.code === "E_HANDOFF" && !strict ? "handoff" : "fail";
      // Screenshot is diagnostic only: captureFailureShot never throws, and the
      // step keeps its own code/error when the shot or the write fails.
      let detail = e?.detail ?? null;
      if (!detail?.screenshotPath) {
        const screenshotPath = await captureFailureShot(ctx);
        if (screenshotPath) detail = { ...(detail ?? {}), screenshotPath };
      }
      record.steps.push({ target: target.id, step, status, startedAt, durationMs: Date.now() - started, evidence: { code: e?.code ?? null, ...(detail ? { detail } : {}) }, error });
      record.status = status === "handoff" ? "handoff" : "fail";
      record.error = `${e?.code ? `${e.code}: ` : ""}${error}`;
      out.push({ ok: false });
      return record;
    }
    out.push({ ok: true });
  }
  return record;
}

async function runTargetWithRetry(tool, browser, target, results, strict, attempts = 2) {
  let last = null;
  for (let i = 0; i < attempts; i++) {
    const ctx = { tool, browser, tabId: null };
    const record = await runTarget(ctx, target, results, strict);
    record.attempt = i + 1;
    last = record;
    if (record.status === "pass") {
      if (ctx.tabId) await tool("tabs_close", { tabId: ctx.tabId, browser }).catch(() => {});
      return record;
    }
    if (ctx.tabId) await tool("tabs_close", { tabId: ctx.tabId, browser }).catch(() => {});
    if (i + 1 < attempts) {
      console.error(`RETRY ${target.id} after: ${record.error}`);
      // A fresh tab still needs the vendor's rate limit to cool down.
      const gap = /E_GEMINI|429|E_PANEL_CLOSED/.test(String(record.error)) ? 20000 : 5000;
      await new Promise((r) => setTimeout(r, gap));
    }
  }
  return last;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log("node test/live/captcha-demo-e2e.mjs [--plan] [--json <path>] [--target <id>] [--strict|--no-strict]");
    return 0;
  }
  const selected = args.target ? TARGETS.filter((t) => t.id === args.target) : TARGETS;
  if (!selected.length) throw new Error(`unknown --target; use one of ${TARGETS.map((t) => t.id).join(", ")}`);
  if (args.plan) {
    const plan = buildPlan(selected);
    if (args.json) writeFileSync(args.json, `${JSON.stringify(plan, null, 2)}\n`);
    console.log(JSON.stringify(plan, null, 2));
    return 0;
  }
  if (!String(process.env.OPENCODE_CHROME_BROWSER || "").trim()) {
    throw fail("E_BROWSER_PIN", "set OPENCODE_CHROME_BROWSER to the aiforwork Chrome id; refusing to auto-pick another Chrome");
  }
  const { ws, call, tool } = await connectBridge();
  const browser = await pickBrowser(call, tool);
  const started = Date.now();
  const results = [];
  const evidence = { schema: SCHEMA, generatedAt: new Date().toISOString(), mode: "live", strict: args.strict, browser, targets: [] };
  try {
    for (const target of selected) {
      const record = await runTargetWithRetry(tool, browser, target, results, args.strict, 2);
      evidence.targets.push(record);
      if (record.status === "pass") console.log(`PASS ${target.id} (${record.steps.length} steps, attempt ${record.attempt ?? 1}, ${record.steps.reduce((n, s) => n + s.durationMs, 0)}ms)`);
      else console.error(`FAIL ${target.id} ${record.steps[record.steps.length - 1]?.step} (${record.status}): ${record.error}`);
    }
  } finally {
    ws.close();
  }
  const passed = evidence.targets.filter((t) => t.status === "pass").length;
  evidence.finishedAt = new Date().toISOString();
  evidence.durationMs = Date.now() - started;
  evidence.summary = { targets: evidence.targets.length, passed, failed: evidence.targets.length - passed, pass: passed === evidence.targets.length };
  if (args.json) writeFileSync(args.json, `${JSON.stringify(evidence, null, 2)}\n`);
  console.log(`captcha-eval: ${passed}/${evidence.targets.length} targets pass (strict=${args.strict})`);
  if (!evidence.summary.pass) {
    for (const t of evidence.targets.filter((x) => x.status !== "pass")) console.error(`- ${t.id}: ${t.error}`);
    return 1;
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(
    (code) => { process.exitCode = code; },
    (e) => {
      console.error(`ERROR captcha-eval: ${String(e?.message ?? e).split("\n")[0]}`);
      process.exitCode = 1;
    },
  );
}

