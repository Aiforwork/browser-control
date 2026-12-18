import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describePlan, parseTileAnswer, solveTiles } from "../../scripts/captcha-vlm.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCRIPT = join(ROOT, "scripts", "captcha-vlm.mjs");
// A real 1x1 PNG; the fake servers never decode it, but real base64 makes the
// leak assertions meaningful because the value is long and distinctive.
const IMAGE =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

async function startFake(handler) {
  const hits = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      let body = null;
      try {
        body = JSON.parse(raw);
      } catch {
        body = null;
      }
      const hit = { method: req.method, url: req.url, headers: req.headers, body };
      hits.push(hit);
      res.on("error", () => {});
      handler(hit, res);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    hits,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

function send(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(text) });
  res.end(text);
}

const ollamaReply = (content) => ({ message: { content } });
const openAiReply = (content) => ({ choices: [{ message: { content } }] });

function runCli(args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

// A child env with every solver variable pinned, so a developer's real keys or
// endpoints never reach the spawned CLI.
function cleanEnv(overrides = {}) {
  return {
    ...process.env,
    CAPTCHA_VLM_MODEL: "",
    CAPTCHA_VLM_URL: "",
    CAPTCHA_VLM_KEY: "",
    CAPTCHA_VLM_PROTOCOL: "",
    CAPTCHA_VLM_FALLBACK_URL: "",
    CAPTCHA_VLM_FALLBACK_MODEL: "",
    CAPTCHA_VLM_FALLBACK_KEY: "",
    GEMINI_API_KEY: "",
    GEMINI_MODEL: "",
    ...overrides,
  };
}

test("V1: parseTileAnswer accepts fenced JSON and JSON inside prose", () => {
  const fenced = parseTileAnswer('```json\n{"tiles":[7,3],"confidence":0.92}\n```');
  assert.equal(fenced.ok, true);
  assert.deepEqual(fenced.tiles, [7, 3]);
  assert.equal(fenced.confidence, 0.92);

  const prose = parseTileAnswer('The answer is {"tiles":[1,5],"confidence":0.8}.');
  assert.equal(prose.ok, true);
  assert.deepEqual(prose.tiles, [1, 5]);

  const object = parseTileAnswer({ tiles: [4, 6], confidence: 0.7 });
  assert.equal(object.ok, true);
  assert.deepEqual(object.tiles, [4, 6]);
});

test("V2: duplicate, out-of-range, wrong-count and non-integer tiles fail with E_VLM_TILES", () => {
  const cases = [
    ['{"tiles":[3,3],"confidence":0.9}', "duplicate"],
    ['{"tiles":[8,1],"confidence":0.9}', "out of range high"],
    ['{"tiles":[-1,2],"confidence":0.9}', "negative"],
    ['{"tiles":[1],"confidence":0.9}', "one tile"],
    ['{"tiles":[1,2,3],"confidence":0.9}', "three tiles"],
    ['{"tiles":[1.5,2],"confidence":0.9}', "non-integer"],
    ['{"tiles":["1",2],"confidence":0.9}', "string index"],
    ['{"tiles":"1,2","confidence":0.9}', "not an array"],
  ];
  for (const [raw, label] of cases) {
    const result = parseTileAnswer(raw);
    assert.equal(result.ok, false, label);
    assert.equal(result.reason, "E_VLM_TILES", label);
  }
  assert.equal(parseTileAnswer('{"tiles":[5,1],"confidence":0.9}', { cellCount: 4 }).reason, "E_VLM_TILES");
});

test("V3: confidence is finite and at least minConfidence, otherwise E_VLM_CONFIDENCE", () => {
  assert.equal(parseTileAnswer('{"tiles":[1,2],"confidence":0.49}').reason, "E_VLM_CONFIDENCE");
  assert.equal(parseTileAnswer('{"tiles":[1,2]}').reason, "E_VLM_CONFIDENCE");
  assert.equal(parseTileAnswer('{"tiles":[1,2],"confidence":null}').reason, "E_VLM_CONFIDENCE");
  assert.equal(parseTileAnswer('{"tiles":[1,2],"confidence":"confident"}').reason, "E_VLM_CONFIDENCE");
  assert.equal(parseTileAnswer('{"tiles":[1,2],"confidence":0.5}').ok, true);
  assert.equal(parseTileAnswer('{"tiles":[1,2],"confidence":"0.9"}').ok, true);
  assert.equal(parseTileAnswer('{"tiles":[1,2],"confidence":0.1}', { minConfidence: 0.05 }).ok, true);
});

test("V4: no JSON or invalid JSON fails with E_VLM_PARSE", () => {
  assert.equal(parseTileAnswer("not json at all").reason, "E_VLM_PARSE");
  assert.equal(parseTileAnswer('{"tiles":[1,2],"confidence":}').reason, "E_VLM_PARSE");
  assert.equal(parseTileAnswer("").reason, "E_VLM_PARSE");
  assert.equal(parseTileAnswer(null).reason, "E_VLM_PARSE");
});

test("V5: local Ollama success sends images[] with no key and reports via local", async (t) => {
  const fake = await startFake((hit, res) => send(res, 200, ollamaReply('```json\n{"tiles":[4,0],"confidence":0.77}\n```')));
  t.after(() => fake.close());
  const result = await solveTiles({
    imageBase64: IMAGE,
    env: { CAPTCHA_VLM_MODEL: "fake-vlm", CAPTCHA_VLM_URL: `${fake.url}/api/chat` },
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.via, "local");
  assert.equal(result.model, "fake-vlm");
  assert.deepEqual(result.tiles, [4, 0]);
  assert.equal(result.confidence, 0.77);
  assert.equal(result.attempts.length, 1);
  assert.equal(fake.hits.length, 1);
  const { body, headers } = fake.hits[0];
  assert.equal(body.model, "fake-vlm");
  assert.equal(body.stream, false);
  assert.equal(body.options.temperature, 0);
  assert.deepEqual(body.messages[0].images, [IMAGE]);
  assert.equal(headers.authorization, undefined);
  assert.equal(JSON.stringify(result).includes(IMAGE), false);
});

test("V6: an OpenAI-compatible local endpoint gets an image_url data URI and its key header", async (t) => {
  const fake = await startFake((hit, res) => send(res, 200, openAiReply('{"tiles":[3,2],"confidence":0.9}')));
  t.after(() => fake.close());
  const result = await solveTiles({
    imageBase64: IMAGE,
    env: {
      CAPTCHA_VLM_MODEL: "fake-vlm",
      CAPTCHA_VLM_URL: `${fake.url}/v1/chat/completions`,
      CAPTCHA_VLM_KEY: "k-local-7c1",
    },
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.via, "local");
  const { body, headers } = fake.hits[0];
  assert.equal(body.messages[0].content[1].type, "image_url");
  assert.equal(body.messages[0].content[1].image_url.url, `data:image/png;base64,${IMAGE}`);
  assert.equal(body.model, "fake-vlm");
  assert.equal(headers.authorization, "Bearer k-local-7c1");
});

test("V7: local 503 retries once, then the hosted fallback answers with its own key", async (t) => {
  const localFake = await startFake((hit, res) => send(res, 503, { error: "down" }));
  const hostedFake = await startFake((hit, res) => send(res, 200, openAiReply('{"tiles":[6,1],"confidence":0.8}')));
  t.after(() => localFake.close());
  t.after(() => hostedFake.close());
  const result = await solveTiles({
    imageBase64: IMAGE,
    env: {
      CAPTCHA_VLM_MODEL: "fake-vlm",
      CAPTCHA_VLM_URL: `${localFake.url}/api/chat`,
      CAPTCHA_VLM_FALLBACK_URL: `${hostedFake.url}/v1/chat/completions`,
      CAPTCHA_VLM_FALLBACK_MODEL: "fake-hosted",
      CAPTCHA_VLM_FALLBACK_KEY: "k-hosted-9f2",
    },
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.via, "hosted");
  assert.equal(result.model, "fake-hosted");
  assert.deepEqual(result.tiles, [6, 1]);
  assert.equal(localFake.hits.length, 2, "one retry for the local backend");
  assert.equal(hostedFake.hits.length, 1);
  assert.equal(hostedFake.hits[0].headers.authorization, "Bearer k-hosted-9f2");
  assert.equal(result.attempts.length, 3);
  assert.deepEqual(
    result.attempts.slice(0, 2).map((a) => a.error),
    ["E_VLM_HTTP", "E_VLM_HTTP"],
  );
  assert.equal(JSON.stringify(result).includes("k-hosted-9f2"), false);
});

test("V8: a local timeout is recorded per attempt and falls back to hosted", async (t) => {
  const localFake = await startFake((hit, res) => {
    setTimeout(() => {
      if (!res.destroyed && !res.writableEnded) send(res, 200, ollamaReply('{"tiles":[1,2],"confidence":0.9}'));
    }, 400);
  });
  const hostedFake = await startFake((hit, res) => send(res, 200, openAiReply('{"tiles":[0,7],"confidence":0.9}')));
  t.after(() => localFake.close());
  t.after(() => hostedFake.close());
  const result = await solveTiles({
    imageBase64: IMAGE,
    timeoutMs: 60,
    env: {
      CAPTCHA_VLM_MODEL: "fake-vlm",
      CAPTCHA_VLM_URL: `${localFake.url}/api/chat`,
      CAPTCHA_VLM_FALLBACK_URL: `${hostedFake.url}/v1/chat/completions`,
      CAPTCHA_VLM_FALLBACK_MODEL: "fake-hosted",
    },
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.via, "hosted");
  const localAttempts = result.attempts.filter((a) => a.via === "local");
  assert.equal(localAttempts.length, 2);
  assert.ok(localAttempts.every((a) => a.error === "E_VLM_TIMEOUT"), JSON.stringify(localAttempts));
  assert.equal(hostedFake.hits.length, 1);
});

test("V9: low confidence falls back in auto mode and fails closed in local mode", async (t) => {
  const make = async () => ({
    local: await startFake((hit, res) => send(res, 200, ollamaReply('{"tiles":[1,2],"confidence":0.2}'))),
    hosted: await startFake((hit, res) => send(res, 200, openAiReply('{"tiles":[5,4],"confidence":0.8}'))),
  });
  const envFor = (fakes) => ({
    CAPTCHA_VLM_MODEL: "fake-vlm",
    CAPTCHA_VLM_URL: `${fakes.local.url}/api/chat`,
    CAPTCHA_VLM_FALLBACK_URL: `${fakes.hosted.url}/v1/chat/completions`,
    CAPTCHA_VLM_FALLBACK_MODEL: "fake-hosted",
  });

  const auto = await make();
  t.after(() => auto.local.close());
  t.after(() => auto.hosted.close());
  const fallback = await solveTiles({ imageBase64: IMAGE, mode: "auto", env: envFor(auto) });
  assert.equal(fallback.ok, true, JSON.stringify(fallback));
  assert.equal(fallback.via, "hosted");
  assert.deepEqual(fallback.tiles, [5, 4]);
  assert.equal(auto.local.hits.length, 2);
  assert.equal(auto.hosted.hits.length, 1);
  assert.deepEqual(
    fallback.attempts.filter((a) => a.via === "local").map((a) => a.error),
    ["E_VLM_CONFIDENCE", "E_VLM_CONFIDENCE"],
  );

  const frozen = await make();
  t.after(() => frozen.local.close());
  t.after(() => frozen.hosted.close());
  const closed = await solveTiles({ imageBase64: IMAGE, mode: "local", env: envFor(frozen) });
  assert.equal(closed.ok, false);
  assert.equal(closed.reason, "E_VLM_UNAVAILABLE");
  assert.equal(frozen.local.hits.length, 2);
  assert.equal(frozen.hosted.hits.length, 0, "mode local must never call hosted");
  assert.ok(closed.attempts.every((a) => a.via === "local"));
});

test("V10: mode hosted skips the local backend entirely", async (t) => {
  const localFake = await startFake((hit, res) => send(res, 200, ollamaReply('{"tiles":[0,1],"confidence":0.9}')));
  const hostedFake = await startFake((hit, res) => send(res, 200, openAiReply('{"tiles":[2,3],"confidence":0.9}')));
  t.after(() => localFake.close());
  t.after(() => hostedFake.close());
  const result = await solveTiles({
    imageBase64: IMAGE,
    mode: "hosted",
    env: {
      CAPTCHA_VLM_MODEL: "fake-vlm",
      CAPTCHA_VLM_URL: `${localFake.url}/api/chat`,
      CAPTCHA_VLM_FALLBACK_URL: `${hostedFake.url}/v1/chat/completions`,
      CAPTCHA_VLM_FALLBACK_MODEL: "fake-hosted",
    },
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.via, "hosted");
  assert.equal(localFake.hits.length, 0);
  assert.equal(hostedFake.hits.length, 1);
  assert.ok(result.attempts.every((a) => a.via === "hosted"));
});

test("V11: both backends failing resolves with E_VLM_UNAVAILABLE and structured attempts", async (t) => {
  const localFake = await startFake((hit, res) => send(res, 500, {}));
  const hostedFake = await startFake((hit, res) => send(res, 500, {}));
  t.after(() => localFake.close());
  t.after(() => hostedFake.close());
  const result = await solveTiles({
    imageBase64: IMAGE,
    env: {
      CAPTCHA_VLM_MODEL: "fake-vlm",
      CAPTCHA_VLM_URL: `${localFake.url}/api/chat`,
      CAPTCHA_VLM_FALLBACK_URL: `${hostedFake.url}/v1/chat/completions`,
      CAPTCHA_VLM_FALLBACK_MODEL: "fake-hosted",
    },
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "E_VLM_UNAVAILABLE");
  assert.equal(result.attempts.length, 4);
  for (const attempt of result.attempts) {
    assert.ok(["local", "hosted"].includes(attempt.via));
    assert.equal(typeof attempt.ms, "number");
    assert.equal(attempt.error, "E_VLM_HTTP");
  }
  assert.ok(result.elapsedMs >= 0);
});

test("V12: keys, authorization values and the image never appear in result or attempt details", async (t) => {
  const env = {
    CAPTCHA_VLM_MODEL: "fake-vlm",
    CAPTCHA_VLM_URL: "http://127.0.0.1:9/api/chat?key=k-local-7c1",
    CAPTCHA_VLM_KEY: "k-local-7c1",
    CAPTCHA_VLM_FALLBACK_URL: "http://127.0.0.1:9/v1/chat/completions?token=k-hosted-9f2",
    CAPTCHA_VLM_FALLBACK_MODEL: "fake-hosted",
    CAPTCHA_VLM_FALLBACK_KEY: "k-hosted-9f2",
  };
  const leaky = await solveTiles({
    imageBase64: IMAGE,
    env,
    fetchImpl: async (url) => {
      throw new Error(`connect failed ${url} Authorization: Bearer k-local-7c1 ${IMAGE}`);
    },
  });
  const failedText = JSON.stringify(leaky);
  assert.equal(leaky.ok, false);
  assert.equal(failedText.includes("k-local-7c1"), false, failedText);
  assert.equal(failedText.includes("k-hosted-9f2"), false, failedText);
  assert.equal(failedText.includes(IMAGE), false);

  const echoFake = await startFake((hit, res) =>
    send(
      res,
      200,
      ollamaReply(
        JSON.stringify({ tiles: [0, 1], confidence: 0.9, echo: `data:image/png;base64,${IMAGE} key=k-local-7c1` }),
      ),
    ),
  );
  t.after(() => echoFake.close());
  const echoed = await solveTiles({
    imageBase64: IMAGE,
    env: { CAPTCHA_VLM_MODEL: "fake-vlm", CAPTCHA_VLM_URL: `${echoFake.url}/api/chat`, CAPTCHA_VLM_KEY: "k-local-7c1" },
  });
  assert.equal(echoed.ok, true, JSON.stringify(echoed));
  const echoedText = JSON.stringify(echoed);
  assert.equal(echoedText.includes(IMAGE), false, echoedText);
  assert.equal(echoedText.includes("k-local-7c1"), false, echoedText);
});

test("V13: describePlan reports booleans and never prints the key", () => {
  const plan = describePlan({
    CAPTCHA_VLM_MODEL: "fake-vlm",
    CAPTCHA_VLM_URL: "http://127.0.0.1:11434/api/chat?key=k-plan-1",
    CAPTCHA_VLM_KEY: "k-plan-1",
  });
  assert.equal(plan.localConfigured, true);
  assert.equal(plan.hostedConfigured, false);
  assert.equal(plan.localProtocol, "ollama");
  assert.match(plan.localUrl, /key=\[redacted\]/);
  assert.equal(JSON.stringify(plan).includes("k-plan-1"), false);
});

test("V14: CLI --self-test exits 0", () => {
  const r = spawnSync(process.execPath, [SCRIPT, "--self-test"], { cwd: ROOT, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /OK captcha-vlm self-test: 13 checks/);
});

test("V15: CLI --plan prints configured booleans without secrets", () => {
  const r = spawnSync(process.execPath, [SCRIPT, "--plan", "--json"], {
    cwd: ROOT,
    encoding: "utf8",
    env: cleanEnv({
      CAPTCHA_VLM_MODEL: "fake-vlm",
      CAPTCHA_VLM_URL: "http://127.0.0.1:11434/api/chat?key=k-plan-1",
      CAPTCHA_VLM_KEY: "k-plan-1",
    }),
  });
  assert.equal(r.status, 0, r.stderr);
  const plan = JSON.parse(r.stdout);
  assert.equal(plan.localConfigured, true);
  assert.equal(plan.hostedConfigured, false);
  assert.equal(plan.localModel, "fake-vlm");
  assert.equal(r.stdout.includes("k-plan-1"), false);
});

test("V16: CLI --image prints masked JSON and exits 0 on a solved challenge", async (t) => {
  const fake = await startFake((hit, res) => send(res, 200, ollamaReply('{"tiles":[2,6],"confidence":0.85}')));
  t.after(() => fake.close());
  const dir = mkdtempSync(join(tmpdir(), "captcha-vlm-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const png = join(dir, "shot.png");
  const bytes = Buffer.from("not-a-real-png-but-the-solver-does-not-decode-it");
  writeFileSync(png, bytes);
  const r = await runCli(["--image", png, "--cells", "8", "--mode", "auto", "--json"], cleanEnv({
    CAPTCHA_VLM_MODEL: "fake-vlm",
    CAPTCHA_VLM_URL: `${fake.url}/api/chat`,
  }));
  assert.equal(r.status, 0, r.stderr);
  const result = JSON.parse(r.stdout);
  assert.equal(result.ok, true);
  assert.equal(result.via, "local");
  assert.deepEqual(result.tiles, [2, 6]);
  assert.equal(r.stdout.includes(bytes.toString("base64")), false);
});

test("V17: usage errors exit 2", () => {
  const unknown = spawnSync(process.execPath, [SCRIPT, "--bogus"], { cwd: ROOT, encoding: "utf8" });
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /unknown argument: --bogus/);

  const missing = spawnSync(process.execPath, [SCRIPT, "--image"], { cwd: ROOT, encoding: "utf8" });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /--image needs a value/);

  const noArgs = spawnSync(process.execPath, [SCRIPT], { cwd: ROOT, encoding: "utf8" });
  assert.equal(noArgs.status, 2);
  assert.match(noArgs.stderr, /--image <png> is required/);
});
