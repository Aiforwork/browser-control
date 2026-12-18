import { createHmac, timingSafeEqual } from "node:crypto";
import { OBS_ERRORS } from "./obs-contract.mjs";

const DOMAIN = "v1";
const MAX_TOKEN_BYTES = 4096;
const MAX_OFFSET = Number.MAX_SAFE_INTEGER;
const B64U = /^[A-Za-z0-9_-]+$/;
const OBS_ID = /^o1\.[A-Za-z0-9_-]{22}$/;
const CANONICAL_KEYS = ["f", "o", "v"];

function badArgs() {
  const error = new Error(OBS_ERRORS.E_OBS_BAD_ARGS);
  error.code = "E_OBS_BAD_ARGS";
  return error;
}

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function validatePayload(payload) {
  if (!isPlainObject(payload)) throw badArgs();
  const keys = Object.keys(payload);
  if (keys.length !== 3) throw badArgs();
  for (const key of keys) if (!CANONICAL_KEYS.includes(key)) throw badArgs();
  if (payload.v !== 1) throw badArgs();
  if (typeof payload.o !== "string" || !OBS_ID.test(payload.o)) throw badArgs();
  const f = payload.f;
  if (typeof f !== "number" || !Number.isSafeInteger(f) || f < 0 || f > MAX_OFFSET) throw badArgs();
  return { v: 1, o: payload.o, f };
}

function canonicalJson(payload) {
  return `{"f":${payload.f},"o":"${payload.o}","v":1}`;
}

function decodeStrict(segment) {
  if (typeof segment !== "string" || segment.length === 0) throw badArgs();
  if (B64U.test(segment) === false) throw badArgs();
  const buf = Buffer.from(segment, "base64url");
  if (buf.length === 0) throw badArgs();
  if (buf.toString("base64url") !== segment) throw badArgs();
  return buf;
}

export function createCursorCodec({ key, version = 1 } = {}) {
  if (!(key instanceof Uint8Array) || key.length < 32) throw badArgs();
  if (version !== 1) throw badArgs();

  const secret = Buffer.from(key);

  function mac(bodySegment) {
    return createHmac("sha256", secret).update(`${DOMAIN}.${bodySegment}`, "utf8").digest();
  }

  function encode(payload) {
    const safe = validatePayload(payload);
    const body = Buffer.from(canonicalJson(safe), "utf8").toString("base64url");
    const signature = mac(body).toString("base64url");
    return `${body}.${signature}`;
  }

  function decode(token) {
    if (typeof token !== "string") throw badArgs();
    if (token.length === 0 || Buffer.byteLength(token, "utf8") > MAX_TOKEN_BYTES) throw badArgs();
    const parts = token.split(".");
    if (parts.length !== 2) throw badArgs();
    const [body, provided] = parts;
    decodeStrict(body);
    const givenMac = decodeStrict(provided);
    const expectedMac = mac(body);
    if (givenMac.length !== expectedMac.length) throw badArgs();
    if (timingSafeEqual(givenMac, expectedMac) === false) throw badArgs();
    let text;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(body, "base64url"));
    } catch {
      throw badArgs();
    }
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw badArgs();
    }
    const safe = validatePayload(parsed);
    if (canonicalJson(safe) !== text) throw badArgs();
    return safe;
  }

  return Object.freeze({ encode, decode });
}
