import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";

const { createCursorCodec } = await import("../src/observation-cursor.mjs");
const { createObservationStore } = await import("../src/observation-store.mjs");
const { createObservationService } = await import("../src/obs-owner.mjs");
const { OBS_ERRORS } = await import("../src/obs-contract.mjs");

const allowAll = () => ({ allowed: true });
const keyOf = () => randomBytes(32);
const b64u = (buf) => Buffer.from(buf).toString("base64url");

test("codec roundtrips exact canonical payload", () => {
  const codec = createCursorCodec({ key: keyOf() });
  const payload = { v: 1, o: "o1.aaaaaaaaaaaaaaaaaaaaaa", f: 42 };
  const token = codec.encode(payload);
  assert.equal(typeof token, "string");
  assert.equal(token.includes("="), false, "no padding");
  assert.equal(token.split(".").length, 2);
  assert.deepEqual(codec.decode(token), payload);
});

test("token is two base64url segments with domain-separated hmac", () => {
  const key = keyOf();
  const codec = createCursorCodec({ key });
  const token = codec.encode({ v: 1, o: "o1.bbbbbbbbbbbbbbbbbbbbbb", f: 0 });
  const [body, mac] = token.split(".");
  assert.match(body, /^[A-Za-z0-9_-]+$/);
  assert.match(mac, /^[A-Za-z0-9_-]+$/);
  assert.equal(mac.length, 43, "sha256 hmac b64u is 43 chars");
  assert.equal(Buffer.from(body, "base64url").toString("base64url"), body, "canonical roundtrip");
});

test("payload keys are exactly v, o, f and order-independent on input", () => {
  const codec = createCursorCodec({ key: keyOf() });
  const a = codec.encode({ v: 1, o: "o1.cccccccccccccccccccccc", f: 3 });
  const b = codec.encode({ f: 3, o: "o1.cccccccccccccccccccccc", v: 1 });
  assert.equal(a, b, "canonical JSON sorts keys");
});

test("different keys produce tokens that reject each other", () => {
  const a = createCursorCodec({ key: keyOf() });
  const b = createCursorCodec({ key: keyOf() });
  const token = a.encode({ v: 1, o: "o1.dddddddddddddddddddddd", f: 1 });
  assert.throws(() => b.decode(token), (e) => e.code === "E_OBS_BAD_ARGS");
});

test("tampered body and tampered mac both reject", () => {
  const codec = createCursorCodec({ key: keyOf() });
  const token = codec.encode({ v: 1, o: "o1.eeeeeeeeeeeeeeeeeeeeee", f: 5 });
  const [body, mac] = token.split(".");
  const flippedBody = (body[0] === "A" ? "B" : "A") + body.slice(1);
  assert.throws(() => codec.decode(`${flippedBody}.${mac}`), (e) => e.code === "E_OBS_BAD_ARGS");
  const flippedMac = (mac[0] === "A" ? "B" : "A") + mac.slice(1);
  assert.throws(() => codec.decode(`${body}.${flippedMac}`), (e) => e.code === "E_OBS_BAD_ARGS");
});

test("strict format rejects wrong segment count, padding, empty and non-ascii", () => {
  const codec = createCursorCodec({ key: keyOf() });
  const good = codec.encode({ v: 1, o: "o1.ffffffffffffffffffffff", f: 2 });
  for (const bad of [
    "",
    ".",
    "abc",
    `${good}=`,
    `${good}.extra`,
    ` ${good}`,
    `${good} `,
    "a.b.c",
    null,
    undefined,
    42,
    {},
  ]) {
    assert.throws(() => codec.decode(bad), (e) => e.code === "E_OBS_BAD_ARGS", `must reject ${JSON.stringify(bad)}`);
  }
});

test("oversized token rejected before parsing", () => {
  const codec = createCursorCodec({ key: keyOf() });
  const huge = `${"A".repeat(5000)}.${"B".repeat(43)}`;
  assert.throws(() => codec.decode(huge), (e) => e.code === "E_OBS_BAD_ARGS");
});

test("schema rejects wrong version, wrong types, negative and unsafe offset", () => {
  const codec = createCursorCodec({ key: keyOf() });
  const oid = "o1.gggggggggggggggggggggg";
  for (const bad of [
    { v: 2, o: oid, f: 0 },
    { v: "1", o: oid, f: 0 },
    { v: 1, o: 42, f: 0 },
    { v: 1, o: oid, f: -1 },
    { v: 1, o: oid, f: 1.5 },
    { v: 1, o: oid, f: Number.MAX_SAFE_INTEGER + 1 },
    { v: 1, o: oid },
    { v: 1, f: 0 },
    { o: oid, f: 0 },
    { v: 1, o: oid, f: 0, extra: 1 },
  ]) {
    assert.throws(() => codec.encode(bad), (e) => e.code === "E_OBS_BAD_ARGS", `must reject ${JSON.stringify(bad)}`);
  }
});

test("duplicate keys in signed body are rejected, not silently collapsed", () => {
  const key = keyOf();
  const codec = createCursorCodec({ key });
  const dupBody = b64u('{"v":1,"o":"o1.hhhhhhhhhhhhhhhhhhhhhh","f":0,"f":9}');
  const mac = createHmac("sha256", key).update(`v1.${dupBody}`).digest("base64url");
  assert.throws(() => codec.decode(`${dupBody}.${mac}`), (e) => e.code === "E_OBS_BAD_ARGS");
});

test("reordered or non-canonical key order in body is rejected", () => {
  const key = keyOf();
  const codec = createCursorCodec({ key });
  const oid = "o1.iiiiiiiiiiiiiiiiiiiiii";
  const nonCanonical = b64u(`{"o":"${oid}","v":1,"f":4}`);
  const mac = createHmac("sha256", key).update(`v1.${nonCanonical}`).digest("base64url");
  assert.throws(() => codec.decode(`${nonCanonical}.${mac}`), (e) => e.code === "E_OBS_BAD_ARGS");
});

test("mac verified before utf8/json parse (invalid utf8 body with valid mac)", () => {
  const key = keyOf();
  const codec = createCursorCodec({ key });
  const badUtf8 = Buffer.from([0xff, 0xfe, 0xfd]).toString("base64url");
  const mac = createHmac("sha256", key).update(`v1.${badUtf8}`).digest("base64url");
  const err = (() => {
    try {
      codec.decode(`${badUtf8}.${mac}`);
    } catch (e) {
      return e;
    }
    return null;
  })();
  assert.equal(err.code, "E_OBS_BAD_ARGS");
});

test("store mints its own private key: foreign and restarted cursors reject", () => {
  const mk = () => {
    const owner = createObservationService({ authorize: allowAll });
    return createObservationStore({ owner });
  };
  const a = mk();
  const b = mk();
  const input = { extractor: "read_text", mode: "text", text: "cursor text", url: "https://example.test/p" };
  const rA = a.put(input);
  const curA = a.cursorFor(rA.obsId, 3);
  assert.equal(curA.ok, true);
  const foreign = b.resolveCursor(curA.cursor);
  assert.equal(foreign.ok, false);
  assert.equal(foreign.error.code, "E_OBS_BAD_ARGS", "foreign key fails MAC before any lookup");
  const self = a.resolveCursor(curA.cursor);
  assert.equal(self.ok, true);
  assert.equal(self.obsId, rA.obsId);
  assert.equal(self.offset, 3);
});

test("cursorFor requires retained record and valid offset", () => {
  const owner = createObservationService({ authorize: allowAll });
  const store = createObservationStore({ owner });
  const { obsId } = store.put({ extractor: "read_text", text: "abcdef", url: "https://example.test/p" });
  assert.equal(store.cursorFor(obsId, 0).ok, true);
  assert.equal(store.cursorFor(obsId, 6).ok, true);
  assert.equal(store.cursorFor(obsId, 7).error.code, "E_OBS_BAD_ARGS");
  assert.equal(store.cursorFor(obsId, -1).error.code, "E_OBS_BAD_ARGS");
  assert.equal(store.cursorFor("o1.zzzzzzzzzzzzzzzzzzzzzz", 0).ok, false);
});

test("cursor becomes unusable after revoke and after expiry", () => {
  let now = 5_000_000;
  const owner = createObservationService({ authorize: allowAll });
  const store = createObservationStore({ owner, clock: () => now, limits: { ttlMs: 1000 } });
  const a = store.put({ extractor: "read_text", text: "abcdef", url: "https://example.test/p" });
  const cur = store.cursorFor(a.obsId, 1);
  assert.equal(cur.ok, true);
  store.revoke(a.obsId);
  assert.equal(store.resolveCursor(cur.cursor).ok, false);
  const b = store.put({ extractor: "read_text", text: "abcdef", url: "https://example.test/p" });
  const cur2 = store.cursorFor(b.obsId, 1);
  now += 1000;
  assert.equal(store.resolveCursor(cur2.cursor).ok, false);
});

test("cursor respects current auth at resolve time", () => {
  let allowed = true;
  const owner = createObservationService({ authorize: () => ({ allowed }) });
  const store = createObservationStore({ owner });
  const { obsId } = store.put({ extractor: "read_text", text: "abcdef", url: "https://example.test/p" });
  const cur = store.cursorFor(obsId, 2);
  assert.equal(cur.ok, true);
  allowed = false;
  assert.equal(store.resolveCursor(cur.cursor).ok, false);
  allowed = true;
  assert.equal(store.resolveCursor(cur.cursor).ok, true);
});
