#!/usr/bin/env node
// scripts/captcha-vlm.mjs — host-side, local-first VLM chooser for tile challenges.
//
// The extension already knows how to submit `challengeTiles:[i,j]`; this file is
// the missing host-side chooser. Order: local VLM (Ollama /api/chat or an
// OpenAI-compatible /v1/chat/completions), then a hosted fallback (Gemini or a
// configured OpenAI-compatible endpoint). One retry per backend, a deadline per
// attempt, and a fail-closed parser: two distinct in-range indices and a finite
// confidence >= threshold, or no answer at all.
//
// Keys come from the environment only. They are never returned, logged, or put
// into evidence; model text is sanitized before it leaves this module.
//
// Usage:
//   node scripts/captcha-vlm.mjs --plan [--json]           # no network, no keys
//   node scripts/captcha-vlm.mjs --self-test               # in-memory, exit 0/1
//   node scripts/captcha-vlm.mjs --image shot.png --cells 8 --mode auto --json
//
// Exit: 0 = solved/plan/self-test ok, 1 = no answer, 2 = usage/IO.

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const DEFAULT_LOCAL_URL = "http://127.0.0.1:11434/api/chat";
export const DEFAULT_GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
export const DEFAULT_GEMINI_MODEL = "gemini-3-flash-preview";
export const DEFAULT_TIMEOUT_MS = 120000;
export const MAX_RAW_CHARS = 200;

const QUERY_SECRET = /([?&](?:key|token|api[_-]?key|apikey|access[_-]?token|auth)=)[^&\s"'<>]+/gi;

// Replace known secret values first (a key echoed without a query parameter is
// still a leak), then strip URL/header/data-URI shapes a model or fetch error
// may carry. `secrets` should include every configured key and the image.
export function redact(text, secrets = []) {
  let out = String(text ?? "");
  for (const value of secrets) {
    const secret = String(value ?? "");
    if (secret.length >= 4) out = out.split(secret).join("[redacted]");
  }
  return out
    .replace(QUERY_SECRET, "$1[redacted]")
    .replace(/\bAuthorization\s*[:=]\s*["']?(?:Bearer\s+)?[^\s"',;]+/gi, "Authorization: [redacted]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi, "Bearer [redacted]")
    .replace(/\bAIza[0-9A-Za-z_-]{10,}\b/g, "[redacted]")
    .replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, "[redacted]")
    .replace(/data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi, "[image]");
}

function sanitizeText(text, secrets, limit = MAX_RAW_CHARS) {
  const clean = redact(text, secrets).trim();
  return clean.length > limit ? `${clean.slice(0, limit)}...` : clean;
}

// First balanced {...} in the text, string- and escape-aware, so prose before or
// after the object does not defeat the parser. A fenced block is tried first.
export function extractJsonObject(text) {
  const src = String(text ?? "");
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(src);
  const candidates = fence ? [fence[1], src] : [src];
  for (const candidate of candidates) {
    for (let start = candidate.indexOf("{"); start !== -1; start = candidate.indexOf("{", start + 1)) {
      let depth = 0;
      let inString = false;
      let escaped = false;
      for (let i = start; i < candidate.length; i++) {
        const ch = candidate[i];
        if (inString) {
          if (escaped) escaped = false;
          else if (ch === "\\") escaped = true;
          else if (ch === '"') inString = false;
          continue;
        }
        if (ch === '"') inString = true;
        else if (ch === "{") depth += 1;
        else if (ch === "}") {
          depth -= 1;
          if (depth === 0) return candidate.slice(start, i + 1);
        }
      }
    }
  }
  return null;
}

const fail = (reason, message) => ({ ok: false, tiles: [], confidence: 0, reason, message });

// Fail-closed parser for {"tiles":[...],"confidence":n}. Stable reasons:
// E_VLM_PARSE (no/invalid JSON), E_VLM_TILES (count/type/range/duplicate),
// E_VLM_CONFIDENCE (missing, non-finite, or below threshold).
export function parseTileAnswer(raw, { cellCount = 8, expected = 2, minConfidence = 0.5 } = {}) {
  const found =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? { value: raw }
      : (() => {
          const json = extractJsonObject(raw);
          if (!json) return { error: "E_VLM_PARSE", message: "model answer contains no JSON object" };
          try {
            return { value: JSON.parse(json) };
          } catch {
            return { error: "E_VLM_PARSE", message: "model answer is not valid JSON" };
          }
        })();
  if (found.error) return fail(found.error, found.message);

  const obj = found.value;
  const tiles = obj?.tiles;
  if (!Array.isArray(tiles)) return fail("E_VLM_TILES", "answer has no tiles array");
  if (expected !== null && tiles.length !== expected) return fail("E_VLM_TILES", `expected ${expected} tiles, got ${tiles.length}`);
  if (expected === null && (tiles.length < 1 || tiles.length > cellCount)) {
    return fail("E_VLM_TILES", `expected 1..${cellCount} tiles, got ${tiles.length}`);
  }
  if (!tiles.every((n) => Number.isInteger(n) && n >= 0 && n < cellCount)) {
    return fail("E_VLM_TILES", `tiles must be integers in 0..${cellCount - 1}`);
  }
  if (new Set(tiles).size !== tiles.length) return fail("E_VLM_TILES", "tiles must be distinct");

  if (obj.confidence === undefined || obj.confidence === null || obj.confidence === "") {
    return fail("E_VLM_CONFIDENCE", "answer has no confidence");
  }
  const confidence = Number(obj.confidence);
  if (!Number.isFinite(confidence)) return fail("E_VLM_CONFIDENCE", "confidence is not a finite number");
  if (confidence < minConfidence) return fail("E_VLM_CONFIDENCE", `confidence ${confidence} < ${minConfidence}`);
  return { ok: true, tiles, confidence };
}

const trim = (value) => (value === undefined || value === null ? "" : String(value).trim());
const isOpenAiUrl = (url) => /\/v1\/chat\/completions\/?$/i.test(url);

function localConfig(env) {
  const model = trim(env.CAPTCHA_VLM_MODEL);
  if (!model) return null;
  const url = trim(env.CAPTCHA_VLM_URL) || DEFAULT_LOCAL_URL;
  const protocol =
    trim(env.CAPTCHA_VLM_PROTOCOL).toLowerCase() === "openai" || isOpenAiUrl(url) ? "openai" : "ollama";
  return { url, model, key: trim(env.CAPTCHA_VLM_KEY) || null, protocol };
}

function hostedConfig(env) {
  const geminiKey = trim(env.GEMINI_API_KEY);
  const gemini = geminiKey
    ? { key: geminiKey, model: trim(env.GEMINI_MODEL) || DEFAULT_GEMINI_MODEL }
    : null;
  const url = trim(env.CAPTCHA_VLM_FALLBACK_URL);
  const model = trim(env.CAPTCHA_VLM_FALLBACK_MODEL);
  const fallback = url && model ? { url, model, key: trim(env.CAPTCHA_VLM_FALLBACK_KEY) || null } : null;
  return { gemini, fallback };
}

// Configured booleans only; URLs are sanitized and keys are never printed.
export function describePlan(env = process.env) {
  const local = localConfig(env);
  const hosted = hostedConfig(env);
  const secrets = [local?.key, hosted.gemini?.key, hosted.fallback?.key].filter(Boolean);
  const localUrl = redact(local?.url || trim(env.CAPTCHA_VLM_URL) || DEFAULT_LOCAL_URL, secrets);
  return {
    localConfigured: Boolean(local),
    localUrl,
    localProtocol: local?.protocol ?? (isOpenAiUrl(trim(env.CAPTCHA_VLM_URL)) ? "openai" : "ollama"),
    localModel: local?.model ?? null,
    hostedConfigured: Boolean(hosted.gemini || hosted.fallback),
    geminiConfigured: Boolean(hosted.gemini),
    geminiModel: hosted.gemini?.model ?? null,
    fallbackConfigured: Boolean(hosted.fallback),
    fallbackModel: hosted.fallback?.model ?? null,
  };
}

function defaultPrompt({ cellCount, expected }) {
  const rows = Math.ceil(cellCount / 2);
  return (
    `This is a visual matching puzzle for an accessibility test. The image has a code strip and ` +
    `${cellCount} candidate cells in 2 columns x ${rows} rows; index 0 is the top-left cell and ` +
    `indices increase row-major. Pick exactly ${expected} distinct cells whose glyphs match the ` +
    `code strip. Return ONLY JSON, no prose and no markdown fence: ` +
    `{"tiles":[i,j],"confidence":0.0} with 0-based indices and confidence between 0 and 1.`
  );
}

const dataUri = (mime, image) => `data:${mime};base64,${image}`;

function openAiMessages(prompt, mime, image) {
  return [
    {
      role: "user",
      content: [
        { type: "text", text: prompt },
        { type: "image_url", image_url: { url: dataUri(mime, image) } },
      ],
    },
  ];
}

function geminiExtract(json) {
  const parts = json?.candidates?.[0]?.content?.parts;
  return Array.isArray(parts) ? parts.map((p) => (typeof p?.text === "string" ? p.text : "")).join("") : "";
}

function openAiExtract(json) {
  const content = json?.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((p) => (typeof p?.text === "string" ? p.text : "")).join("");
  return "";
}

function localBackend(cfg) {
  if (cfg.protocol === "openai") {
    return {
      via: "local",
      name: "openai",
      model: cfg.model,
      spec: ({ prompt, mime, image }) => ({
        url: cfg.url,
        headers: cfg.key ? { authorization: `Bearer ${cfg.key}` } : {},
        body: { model: cfg.model, temperature: 0, stream: false, messages: openAiMessages(prompt, mime, image) },
      }),
      extract: openAiExtract,
    };
  }
  return {
    via: "local",
    name: "ollama",
    model: cfg.model,
    spec: ({ prompt, image }) => ({
      url: cfg.url,
      headers: cfg.key ? { authorization: `Bearer ${cfg.key}` } : {},
      body: {
        model: cfg.model,
        stream: false,
        messages: [{ role: "user", content: prompt, images: [image] }],
        options: { temperature: 0 },
      },
    }),
    extract: (json) => (typeof json?.message?.content === "string" ? json.message.content : ""),
  };
}

function geminiBackend(cfg) {
  return {
    via: "hosted",
    name: "gemini",
    model: cfg.model,
    spec: ({ prompt, mime, image }) => ({
      url: `${DEFAULT_GEMINI_BASE}/${encodeURIComponent(cfg.model)}:generateContent?key=${encodeURIComponent(cfg.key)}`,
      headers: {},
      body: {
        contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: mime, data: image } }] }],
        generationConfig: { temperature: 0, responseMimeType: "application/json" },
      },
    }),
    extract: geminiExtract,
  };
}

function fallbackBackend(cfg) {
  return {
    via: "hosted",
    name: "fallback",
    model: cfg.model,
    spec: ({ prompt, mime, image }) => ({
      url: cfg.url,
      headers: cfg.key ? { authorization: `Bearer ${cfg.key}` } : {},
      body: { model: cfg.model, temperature: 0, stream: false, messages: openAiMessages(prompt, mime, image) },
    }),
    extract: openAiExtract,
  };
}

function errorCode(error) {
  const name = String(error?.name ?? "");
  if (name === "TimeoutError" || name === "AbortError" || error?.code === "E_VLM_TIMEOUT") return "E_VLM_TIMEOUT";
  if (/^E_VLM_/.test(String(error?.code ?? ""))) return error.code;
  return "E_VLM_NETWORK";
}

async function callBackend(backend, ctx) {
  const { prompt, mime, image, doFetch, timeoutMs } = ctx;
  const spec = backend.spec({ prompt, mime, image });
  const headers = { "content-type": "application/json", ...spec.headers };
  const limit = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS;
  const signal = typeof globalThis.AbortSignal?.timeout === "function" ? AbortSignal.timeout(limit) : undefined;
  const res = await doFetch(spec.url, {
    method: "POST",
    headers,
    body: JSON.stringify(spec.body),
    ...(signal ? { signal } : {}),
  });
  if (!res || typeof res.ok !== "boolean") {
    const error = new Error("backend returned no response");
    error.code = "E_VLM_NETWORK";
    throw error;
  }
  if (!res.ok) {
    const error = new Error(`HTTP ${res.status}`);
    error.code = "E_VLM_HTTP";
    throw error;
  }
  let json;
  try {
    json = await res.json();
  } catch {
    const error = new Error("response is not JSON");
    error.code = "E_VLM_JSON";
    throw error;
  }
  const text = backend.extract(json);
  if (typeof text !== "string" || !text.trim()) {
    const error = new Error("backend returned no content");
    error.code = "E_VLM_EMPTY";
    throw error;
  }
  return text;
}

export async function solveTiles({
  imageBase64,
  mime = "image/png",
  cellCount = 8,
  expected = 2,
  prompt,
  mode = "auto",
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl,
  env = process.env,
  minConfidence = 0.5,
} = {}) {
  const started = Date.now();
  const attempts = [];
  const image = typeof imageBase64 === "string" ? imageBase64.trim() : "";
  if (!image) {
    return { ok: false, reason: "E_VLM_INPUT", model: null, tiles: [], confidence: 0, elapsedMs: 0, attempts, message: "imageBase64 is required" };
  }
  const doFetch = typeof fetchImpl === "function" ? fetchImpl : globalThis.fetch;
  const local = localConfig(env);
  const hosted = hostedConfig(env);
  const secrets = [image, local?.key, hosted.gemini?.key, hosted.fallback?.key].filter(Boolean);
  const textPrompt = trim(prompt) || defaultPrompt({ cellCount, expected });

  // Order: local first, then hosted. mode "local" stops after local; mode
  // "hosted" never builds the local backend.
  const plan = [];
  if (mode !== "hosted") {
    plan.push(local ? localBackend(local) : { via: "local", name: local ? "local" : "ollama", model: null, skip: "local_not_configured" });
  }
  if (mode !== "local") {
    if (hosted.gemini) plan.push(geminiBackend(hosted.gemini));
    if (hosted.fallback) plan.push(fallbackBackend(hosted.fallback));
  }

  for (const backend of plan) {
    if (!backend.spec) {
      attempts.push({ via: backend.via, backend: backend.name, ms: 0, error: backend.skip });
      continue;
    }
    // One retry per backend: two attempts, each with its own deadline.
    for (let attempt = 0; attempt < 2; attempt++) {
      const attemptStart = Date.now();
      try {
        const raw = await callBackend(backend, { prompt: textPrompt, mime, image, doFetch, timeoutMs });
        const parsed = parseTileAnswer(raw, { cellCount, expected, minConfidence });
        if (!parsed.ok) {
          attempts.push({ via: backend.via, backend: backend.name, ms: Date.now() - attemptStart, error: parsed.reason });
          continue;
        }
        attempts.push({ via: backend.via, backend: backend.name, ms: Date.now() - attemptStart });
        return {
          ok: true,
          via: backend.via,
          model: backend.model,
          tiles: parsed.tiles,
          confidence: parsed.confidence,
          elapsedMs: Date.now() - started,
          attempts,
          raw: sanitizeText(raw, secrets),
        };
      } catch (e) {
        attempts.push({
          via: backend.via,
          backend: backend.name,
          ms: Date.now() - attemptStart,
          error: errorCode(e),
          detail: sanitizeText(e?.message ?? "no detail", secrets, 160),
        });
      }
    }
  }
  return { ok: false, reason: "E_VLM_UNAVAILABLE", model: null, tiles: [], confidence: 0, elapsedMs: Date.now() - started, attempts };
}

// ------------------------------------------------------------------ self-test
async function selfTest() {
  const checks = [];
  const check = (name, condition) => checks.push([name, Boolean(condition)]);
  const IMG = "self-test-image-base64-AAAAAAAAAAAAAAAA";
  const LOCAL = "http://local.invalid/api/chat";
  const HOSTED = "http://hosted.invalid/v1/chat/completions";
  const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
  const serve = (routes) => async (url) => {
    const key = Object.keys(routes).find((prefix) => String(url).startsWith(prefix));
    if (!key) throw new Error("unexpected url");
    const route = routes[key];
    return typeof route === "function" ? route(url) : reply(200, route);
  };
  const ollama = (content) => ({ message: { content } });
  const openai = (content) => ({ choices: [{ message: { content } }] });

  const fenced = parseTileAnswer('```json\n{"tiles":[7,3],"confidence":1}\n```');
  check("fenced JSON parses", fenced.ok && fenced.tiles.join() === "7,3");
  const prose = parseTileAnswer('answer: {"tiles":[1,5],"confidence":0.8} done');
  check("first JSON object in prose parses", prose.ok && prose.tiles.join() === "1,5");
  check("duplicate tiles fail", parseTileAnswer('{"tiles":[3,3],"confidence":0.9}').reason === "E_VLM_TILES");
  check("out-of-range tiles fail", parseTileAnswer('{"tiles":[8,1],"confidence":0.9}').reason === "E_VLM_TILES");
  check("wrong tile count fails", parseTileAnswer('{"tiles":[1],"confidence":0.9}').reason === "E_VLM_TILES");
  check("low confidence fails", parseTileAnswer('{"tiles":[1,2],"confidence":0.2}').reason === "E_VLM_CONFIDENCE");
  check("invalid JSON fails", parseTileAnswer("no json here").reason === "E_VLM_PARSE");

  const localOnly = await solveTiles({ imageBase64: IMG, env: { CAPTCHA_VLM_MODEL: "m", CAPTCHA_VLM_URL: LOCAL }, fetchImpl: serve({ [LOCAL]: ollama('{"tiles":[2,5],"confidence":0.9}') }) });
  check("local success", localOnly.ok && localOnly.via === "local" && localOnly.tiles.join() === "2,5");

  const fallback = await solveTiles({
    imageBase64: IMG,
    env: { CAPTCHA_VLM_MODEL: "m", CAPTCHA_VLM_URL: LOCAL, CAPTCHA_VLM_FALLBACK_URL: HOSTED, CAPTCHA_VLM_FALLBACK_MODEL: "f", CAPTCHA_VLM_FALLBACK_KEY: "self-test-hosted-key" },
    fetchImpl: serve({ [LOCAL]: () => reply(503, {}), [HOSTED]: openai('{"tiles":[6,1],"confidence":0.8}') }),
  });
  check("local failure falls back to hosted", fallback.ok && fallback.via === "hosted" && fallback.tiles.join() === "6,1");
  check("fallback never leaks its key", !JSON.stringify(fallback).includes("self-test-hosted-key"));

  const dead = await solveTiles({
    imageBase64: IMG,
    env: { CAPTCHA_VLM_MODEL: "m", CAPTCHA_VLM_URL: LOCAL, CAPTCHA_VLM_FALLBACK_URL: HOSTED, CAPTCHA_VLM_FALLBACK_MODEL: "f" },
    fetchImpl: serve({ [LOCAL]: () => reply(500, {}), [HOSTED]: () => reply(500, {}) }),
  });
  check("both backends fail closed", dead.ok === false && dead.reason === "E_VLM_UNAVAILABLE" && dead.attempts.length >= 2);

  const leaky = await solveTiles({
    imageBase64: IMG,
    env: { CAPTCHA_VLM_MODEL: "m", CAPTCHA_VLM_URL: `${LOCAL}?key=self-test-local-key`, CAPTCHA_VLM_KEY: "self-test-local-key" },
    fetchImpl: async (url) => {
      throw new Error(`boom ${url} Authorization: Bearer self-test-local-key ${IMG}`);
    },
  });
  const leakText = JSON.stringify(leaky);
  check("errors are redacted", !leakText.includes("self-test-local-key") && !leakText.includes(IMG));

  const plan = describePlan({ CAPTCHA_VLM_MODEL: "m", CAPTCHA_VLM_URL: `${LOCAL}?key=self-test-local-key`, CAPTCHA_VLM_KEY: "self-test-local-key" });
  check("plan reports configured booleans without the key", plan.localConfigured === true && plan.hostedConfigured === false && !JSON.stringify(plan).includes("self-test-local-key"));

  const failed = checks.filter(([, ok]) => !ok);
  if (failed.length) {
    for (const [name] of failed) console.error(`FAIL captcha-vlm self-test: ${name}`);
    return 1;
  }
  console.log(`OK captcha-vlm self-test: ${checks.length} checks (parse codes, local, fallback, fail-closed, redaction, plan)`);
  return 0;
}

// ----------------------------------------------------------------------- CLI
function parseArgv(argv) {
  const out = {
    image: null,
    cells: 8,
    expected: 2,
    mode: "auto",
    timeoutMs: DEFAULT_TIMEOUT_MS,
    mime: "image/png",
    prompt: null,
    json: false,
    plan: false,
    selfTest: false,
    help: false,
  };
  const value = (i, flag) => {
    const next = argv[i];
    if (next === undefined) throw new Error(`${flag} needs a value`);
    return next;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--image") out.image = value(++i, a);
    else if (a === "--cells") out.cells = positiveInt(value(++i, a), a);
    else if (a === "--expected") out.expected = positiveInt(value(++i, a), a);
    else if (a === "--mode") {
      out.mode = value(++i, a);
      if (!["auto", "local", "hosted"].includes(out.mode)) throw new Error(`--mode must be auto, local or hosted`);
    } else if (a === "--timeout") out.timeoutMs = positiveInt(value(++i, a), a);
    else if (a === "--mime") out.mime = value(++i, a);
    else if (a === "--prompt") out.prompt = value(++i, a);
    else if (a === "--json") out.json = true;
    else if (a === "--plan") out.plan = true;
    else if (a === "--self-test") out.selfTest = true;
    else if (a === "--help" || a === "-h") out.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  return out;
}

function positiveInt(raw, flag) {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${flag} needs a positive integer`);
  return n;
}

async function main() {
  const args = parseArgv(process.argv.slice(2));
  if (args.help) {
    console.log("node scripts/captcha-vlm.mjs [--plan [--json]] [--self-test] [--image <png> --cells 8 --expected 2 --mode auto|local|hosted --timeout <ms> --json]");
    return 0;
  }
  if (args.selfTest) return selfTest();
  if (args.plan) {
    const plan = describePlan(process.env);
    if (args.json) {
      console.log(JSON.stringify(plan, null, 2));
    } else {
      console.log(`captcha-vlm plan (no network): local=${plan.localConfigured} hosted=${plan.hostedConfigured}`);
      console.log(`local: url=${plan.localUrl} protocol=${plan.localProtocol} model=${plan.localModel ?? "unset"}`);
      console.log(`hosted: gemini=${plan.geminiConfigured} (${plan.geminiModel ?? "unset"}) fallback=${plan.fallbackConfigured} (${plan.fallbackModel ?? "unset"})`);
    }
    return 0;
  }
  if (!args.image) {
    console.error("ERROR captcha-vlm: --image <png> is required (or use --plan / --self-test)");
    return 2;
  }
  let bytes;
  try {
    bytes = readFileSync(args.image);
  } catch (e) {
    console.error(`ERROR captcha-vlm: cannot read image: ${e.message}`);
    return 2;
  }
  const result = await solveTiles({
    imageBase64: bytes.toString("base64"),
    mime: args.mime,
    cellCount: args.cells,
    expected: args.expected,
    prompt: args.prompt,
    mode: args.mode,
    timeoutMs: args.timeoutMs,
  });
  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
  } else if (result.ok) {
    console.log(`OK captcha-vlm: via=${result.via} model=${result.model} tiles=[${result.tiles.join(",")}] confidence=${result.confidence} ${result.elapsedMs}ms`);
  } else {
    console.error(`FAIL captcha-vlm [${result.reason}] ${result.attempts.map((a) => `${a.via}:${a.error ?? "ok"}`).join(", ") || "no backend configured"}`);
  }
  return result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((e) => {
      console.error(`ERROR captcha-vlm: ${e.message}`);
      process.exitCode = 2;
    });
}
