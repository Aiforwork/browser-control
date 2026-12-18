import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

// Token-shaped fixtures are generated at runtime so no secret-shaped literal
// lives in the repository. The suffix keeps every redaction assertion meaningful.
const TOKEN_SUFFIX = randomBytes(8).toString("hex");
const FIXTURE_TOKEN = `sk-live-${TOKEN_SUFFIX}`;

const {
  isRecord,
  utf8Bytes,
  sha256Hex,
  boundedString,
  positiveInteger,
  truncateCodePoints,
  redactText,
  redactUrl,
  canonicalOrigin,
} = await import("../src/obs-primitives.mjs");

test("utf8Bytes counts bytes not UTF-16 code units", () => {
  assert.equal(utf8Bytes("abc"), 3);
  assert.equal(utf8Bytes("ế"), 3);
  assert.equal(utf8Bytes("😀"), 4);
  assert.equal(utf8Bytes(""), 0);
  assert.equal(utf8Bytes("a😀ế"), 8);
});

test("sha256Hex matches known digests", () => {
  assert.equal(sha256Hex(""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  assert.equal(sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

test("boundedString accepts within limit and rejects over limit", () => {
  assert.equal(boundedString("ok", "field", 4), "ok");
  assert.equal(boundedString("abcd", "field", 4), "abcd");
  assert.throws(() => boundedString("abcde", "field", 4), (e) => e.code === "E_OBS_BAD_ARGS");
  assert.throws(() => boundedString(null, "field", 4), (e) => e.code === "E_OBS_BAD_ARGS");
  assert.throws(() => boundedString(7, "field", 4), (e) => e.code === "E_OBS_BAD_ARGS");
});

test("positiveInteger bounds and fallback", () => {
  assert.equal(positiveInteger(undefined, "n", 5), 5);
  assert.equal(positiveInteger("7", "n", 5), 7);
  assert.equal(positiveInteger(9, "n", 5, { max: 9 }), 9);
  assert.throws(() => positiveInteger(10, "n", 5, { max: 9 }), (e) => e.code === "E_OBS_BAD_ARGS");
  assert.throws(() => positiveInteger(0, "n", 5, { min: 1 }), (e) => e.code === "E_OBS_BAD_ARGS");
  assert.throws(() => positiveInteger(1.5, "n", 5), (e) => e.code === "E_OBS_BAD_ARGS");
});

test("truncateCodePoints never splits a surrogate pair", () => {
  assert.equal(truncateCodePoints("a😀b", 2), "a😀");
  assert.equal(truncateCodePoints("a😀b", 99), "a😀b");
  assert.equal(truncateCodePoints("😀😀", 1), "😀");
  const cut = truncateCodePoints("😀😀😀", 2);
  assert.equal(cut, "😀😀");
  assert.equal(JSON.stringify(cut).includes("\\ud83d\\u"), false);
});

test("redactText removes token shapes and control characters", () => {
  const secret = FIXTURE_TOKEN;
  const out = redactText(`key ${secret} done`, 200);
  assert.equal(out.includes(secret), false);
  assert.equal(out.includes("[REDACTED]"), true);
  const truthy = redactText("password=hunter2", 200);
  assert.equal(truthy.includes("hunter2"), false);
  const ctl = redactText("a\u0000b\u202Ec", 200);
  assert.equal(/[\u0000\u202E]/.test(ctl), false);
  assert.equal(redactText("abcdef", 3).length <= 3, true);
});

test("redactUrl keeps http(s) and refuses other schemes", () => {
  assert.equal(redactUrl("https://a.example/x"), "https://a.example/x");
  assert.equal(redactUrl("file:///C:/secret.txt"), "[url omitted]");
  assert.equal(redactUrl("javascript:alert(1)"), "[url omitted]");
  assert.equal(redactUrl("not a url"), "[url omitted]");
  const q = redactUrl("https://a.example/p?token=abc123&ok=1");
  assert.equal(q.includes("abc123"), false);
  const seg = redactUrl("https://a.example/token/abc123/next");
  assert.equal(seg.includes("abc123"), false);
  assert.equal(redactUrl("https://u:p@a.example/").includes("p@"), false);
});

test("canonicalOrigin returns exact origin only", () => {
  assert.equal(canonicalOrigin("https://a.example/x?y=1#z"), "https://a.example");
  assert.equal(canonicalOrigin("https://a.example:8443/x"), "https://a.example:8443");
  assert.equal(canonicalOrigin("http://a.example"), "http://a.example");
  assert.equal(canonicalOrigin("https://sub.a.example/x"), "https://sub.a.example");
  assert.equal(canonicalOrigin("file:///C:/x"), null);
  assert.equal(canonicalOrigin("ftp://a.example/"), null);
  assert.equal(canonicalOrigin("https://u:p@a.example/"), null);
  assert.equal(canonicalOrigin("https://*.example/"), null);
  assert.equal(canonicalOrigin(42), null);
});

test("isRecord rejects arrays and null", () => {
  assert.equal(isRecord({}), true);
  assert.equal(isRecord(Object.create(null)), true);
  assert.equal(isRecord([]), false);
  assert.equal(isRecord(null), false);
  assert.equal(isRecord("x"), false);
});

const STATIC_MESSAGE = "Observation argument is invalid.";
const { E_BAD_ARGS } = await import("../src/obs-primitives.mjs");

test("B1: sensitive first query keeps the question mark", () => {
  assert.equal(redactUrl("https://a.example/p?token=abc123"), "https://a.example/p?token=[REDACTED]");
  assert.equal(redactUrl("https://a.example/p?api_key=abc123"), "https://a.example/p?api_key=[REDACTED]");
  assert.equal(redactUrl("https://a.example/p?secret=abc123"), "https://a.example/p?secret=[REDACTED]");
});

test("B1: later sensitive param unaffected and keeps separator", () => {
  assert.equal(redactUrl("https://a.example/p?ok=1&token=abc123"), "https://a.example/p?ok=1&token=[REDACTED]");
  assert.equal(redactUrl("https://a.example/p?a=b&api_key=zzz&c=d"), "https://a.example/p?a=b&api_key=[REDACTED]&c=d");
});

test("B1: trailing ampersand and empty pairs survive", () => {
  assert.equal(redactUrl("https://a.example/p?token=abc123&"), "https://a.example/p?token=[REDACTED]&");
  assert.equal(redactUrl("https://a.example/p?a=1&&b=2"), "https://a.example/p?a=1&&b=2");
});

test("B1: encoded names and token-shaped values are redacted", () => {
  assert.equal(redactUrl("https://a.example/p?%74oken=abc123"), "https://a.example/p?%74oken=[REDACTED]");
  const shaped = redactUrl(`https://a.example/p?q=${FIXTURE_TOKEN}`);
  assert.equal(shaped.includes("sk-live"), false);
  assert.equal(shaped.includes(TOKEN_SUFFIX), false);
  assert.equal(shaped.startsWith("https://a.example/p?"), true);
});

test("B1: no query leaves no stray question mark", () => {
  assert.equal(redactUrl("https://a.example/p"), "https://a.example/p");
  assert.equal(redactUrl("https://a.example/p#frag"), "https://a.example/p");
});

test("B2: primitive errors are the exact static message, never the label", () => {
  const longLabel = "field-" + "x".repeat(300);
  const tokenLabel = `sk-live-${randomBytes(10).toString("hex")}`;
  for (const label of [longLabel, tokenLabel, "field", ""]) {
    assert.throws(
      () => boundedString("12345", label, 4),
      (e) => e.code === E_BAD_ARGS && e.message === STATIC_MESSAGE,
      "boundedString must not reflect label",
    );
  }
  assert.throws(() => positiveInteger(1.5, longLabel, 1), (e) => e.message === STATIC_MESSAGE);
  assert.throws(() => positiveInteger(999, tokenLabel, 1, { max: 5 }), (e) => e.message === STATIC_MESSAGE);
  assert.throws(() => positiveInteger(0, "n", 1, { min: 1 }), (e) => e.message === STATIC_MESSAGE);
  assert.throws(() => boundedString(7, "token", 4), (e) => e.message === STATIC_MESSAGE);
});

test("B2: serialized error carries no label substring", () => {
  const label = "unique-label-marker-9f3a";
  try {
    boundedString("toolong", label, 2);
    assert.fail("expected throw");
  } catch (error) {
    const serialized = JSON.stringify({ code: error.code, message: error.message });
    assert.equal(serialized.includes(label), false);
    assert.equal(serialized.includes("unique-label-marker"), false);
    assert.equal(error.message, STATIC_MESSAGE);
  }
});

const BASE = "https://example.test/path";
const SK = FIXTURE_TOKEN;
// Percent-encoded variants are derived from the same generated token so the
// 1/2/3-layer decode coverage stays identical without storing a literal secret.
const encodeOnce = (value) => value.replace(/s/g, "%73").replace(/-/g, "%2D");
const encodeAgain = (value) => value.replace(/%/g, "%25");
const SK_1 = encodeOnce(SK);
const SK_2 = encodeAgain(SK_1);
const SK_3 = encodeAgain(SK_2);

test("B1b: encoded token as bare query pair is fully redacted", () => {
  assert.equal(redactUrl(`${BASE}?${SK_1}`), `${BASE}?[REDACTED]`);
  assert.equal(redactUrl(`${BASE}?${SK}`), `${BASE}?[REDACTED]`);
  assert.equal(redactUrl(`${BASE}?${SK_1}`).includes(TOKEN_SUFFIX), false);
});

test("B1b: encoded token-shaped name redacts name too, not only value", () => {
  assert.equal(redactUrl(`${BASE}?${SK_1}=x`), `${BASE}?[REDACTED]=[REDACTED]`);
  const out = redactUrl(`${BASE}?${SK_1}=x`);
  assert.equal(out.includes(TOKEN_SUFFIX), false);
  assert.equal(out.includes("%73"), false);
});

test("B1b: token-shaped value under a normal name is still value-only redacted", () => {
  assert.equal(redactUrl(`${BASE}?q=${SK_1}`), `${BASE}?q=[REDACTED]`);
});

test("B1b: later pair and empty pair separators are preserved", () => {
  assert.equal(redactUrl(`${BASE}?ok=1&${SK_1}`), `${BASE}?ok=1&[REDACTED]`);
  assert.equal(redactUrl(`${BASE}?ok=1&&${SK_1}`), `${BASE}?ok=1&&[REDACTED]`);
  assert.equal(redactUrl(`${BASE}?${SK_1}&`), `${BASE}?[REDACTED]&`);
});

test("B1b: double and triple encoding stay within the decode bound", () => {
  assert.equal(redactUrl(`${BASE}?${SK_2}`), `${BASE}?[REDACTED]`);
  assert.equal(redactUrl(`${BASE}?${SK_2}=x`), `${BASE}?[REDACTED]=[REDACTED]`);
  assert.equal(redactUrl(`${BASE}?${SK_3}`), `${BASE}?[REDACTED]`);
  assert.equal(redactUrl(`${BASE}?${SK_3}=x`), `${BASE}?[REDACTED]=[REDACTED]`);
});

test("B1b: pinned static sensitive key keeps its original spelling", () => {
  assert.equal(redactUrl(`${BASE}?%74oken=abc123`), `${BASE}?%74oken=[REDACTED]`);
  assert.equal(redactUrl(`${BASE}?token=abc123`), `${BASE}?token=[REDACTED]`);
  assert.equal(redactUrl(`${BASE}?%74oken=abc123`).includes("%74oken"), true);
});

test("B1b: plain control cases unchanged", () => {
  assert.equal(redactUrl(`${BASE}?x=y`), `${BASE}?x=y`);
  assert.equal(redactUrl(`${BASE}?a=1&&b=2`), `${BASE}?a=1&&b=2`);
  assert.equal(redactUrl(BASE), BASE);
  assert.equal(redactUrl(`${BASE}?ok=1&token=abc123`), `${BASE}?ok=1&token=[REDACTED]`);
});

test("B1b: bounded output never leaks the token and stays within code points", () => {
  const noisy = `${BASE}?` + Array.from({ length: 40 }, (_, i) => `k${i}=${"x".repeat(40)}`).join("&") + `&${SK_1}`;
  const out = redactUrl(noisy);
  assert.equal(out.includes(TOKEN_SUFFIX), false);
  assert.equal(out.includes(SK), false);
  assert.equal(Array.from(out).length <= 512, true);
});
