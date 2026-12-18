// lib/stealth-v2.mjs - M03 v2 helpers (kept as .mjs: outside the lib/*.js gzip budget).
//
//   buildStealthScriptV2()      - page script with native-looking getters (toString masking),
//                                 no detectable window global, optional seeded Canvas/Audio noise.
//   evalIsolatedCdp()           - evaluate in a CDP isolated world (Page.createIsolatedWorld) so
//                                 helper probes do not touch the page's main-world globals.
//   scoreBehavioralEntropy()    - quantitative 0-100 "does this input look human" self-check for
//                                 generated mouse paths / typing schedules.
//
// Honest scope: this raises the cost of *passive* fingerprint checks and lets us measure our own
// input telemetry. It is not a guarantee against any specific anti-bot vendor.

const DEFAULTS = {
  languages: ["en-US", "en"],
  hardwareConcurrency: 8,
  deviceMemory: 8,
  webglVendor: "Google Inc. (Intel)",
  webglRenderer: "ANGLE (Intel, Intel(R) Iris(R) Xe Graphics, OpenGL 4.5)",
};

export function buildStealthScriptV2(z = {}) {
  // HUMAN-V2: tampering is opt-in. A bare call returns an empty script so a
  // normal attach cannot create a detectable lie in navigator.webdriver,
  // Function.prototype.toString, canvas, WebGL or audio. Explicit
  // `allowTamper:true` (or a profile option) is required to build patches.
  if (z.allowTamper === false) return "";
  const optIn = z.allowTamper === true || ["languages", "hardwareConcurrency", "deviceMemory", "webglVendor", "webglRenderer"].some((k) => z[k] !== undefined);
  if (!optIn) return "";
  const langs = Array.isArray(z.languages) && z.languages.length ? z.languages.map(String) : DEFAULTS.languages;
  const hc = Number(z.hardwareConcurrency) || DEFAULTS.hardwareConcurrency;
  const dm = Number(z.deviceMemory) || DEFAULTS.deviceMemory;
  const wv = String(z.webglVendor || DEFAULTS.webglVendor);
  const wr = String(z.webglRenderer || DEFAULTS.webglRenderer);
  const seeded = z.seed !== undefined && z.seed !== null && Number.isFinite(Number(z.seed));
  const seed = seeded ? Number(z.seed) >>> 0 : 0;

  const noise = seeded
    ? `
    const seed = ${seed};
    const rnd = (i) => { let h = (seed ^ Math.imul(i + 1, 0x9e3779b1)) >>> 0; h = Math.imul(h ^ (h >>> 15), 0x85ebca6b) >>> 0; h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0; return (h ^ (h >>> 16)) >>> 0; };
    try {
      const Ctx = globalThis.CanvasRenderingContext2D && CanvasRenderingContext2D.prototype;
      const Cv = globalThis.HTMLCanvasElement && HTMLCanvasElement.prototype;
      const origGID = Ctx && Ctx.getImageData;
      const perturb = (img) => { const d = img.data, n = d.length >> 2; if (!n) return img; for (let k = 0; k < 4; k++) { d[(rnd(k) % n) * 4 + (rnd(k + 9) % 3)] ^= 1; } return img; };
      if (origGID) {
        Ctx.getImageData = mask(function getImageData() { return perturb(origGID.apply(this, arguments)); }, 'getImageData');
        const clone = (c) => {
          if (!c.width || !c.height || c.width * c.height > 4000000) return c;
          const t = document.createElement('canvas'); t.width = c.width; t.height = c.height;
          const x = t.getContext('2d'); x.drawImage(c, 0, 0);
          const im = origGID.call(x, 0, 0, t.width, t.height); perturb(im); x.putImageData(im, 0, 0); return t;
        };
        const origTDU = Cv.toDataURL, origTB = Cv.toBlob;
        Cv.toDataURL = mask(function toDataURL() { let c = this; try { c = clone(this); } catch (_) {} return origTDU.apply(c, arguments); }, 'toDataURL');
        Cv.toBlob = mask(function toBlob() { let c = this; try { c = clone(this); } catch (_) {} return origTB.apply(c, arguments); }, 'toBlob');
      }
    } catch (_) {}
    try {
      const AB = globalThis.AudioBuffer && AudioBuffer.prototype;
      if (AB && AB.getChannelData) {
        const origCD = AB.getChannelData, done = new WeakSet();
        AB.getChannelData = mask(function getChannelData() {
          const a = origCD.apply(this, arguments);
          if (!done.has(a) && a.length) { done.add(a); for (let k = 0; k < 4; k++) a[rnd(k + 20) % a.length] += 1e-7; }
          return a;
        }, 'getChannelData');
      }
      const AN = globalThis.AnalyserNode && AnalyserNode.prototype;
      if (AN && AN.getFloatFrequencyData) {
        const origFF = AN.getFloatFrequencyData;
        AN.getFloatFrequencyData = mask(function getFloatFrequencyData(arr) { origFF.apply(this, arguments); if (arr && arr.length) arr[rnd(31) % arr.length] += 1e-4; }, 'getFloatFrequencyData');
      }
    } catch (_) {}`
    : "";

  return `(() => {
    const nat = new WeakMap();
    const origTS = Function.prototype.toString;
    const tsProxy = new Proxy(origTS, { apply(t, th, a) { return nat.has(th) ? nat.get(th) : Reflect.apply(t, th, a); } });
    try { Object.defineProperty(Function.prototype, 'toString', { value: tsProxy, writable: true, configurable: true, enumerable: false }); } catch (_) {}
    nat.set(tsProxy, 'function toString() { [native code] }');
    const mask = (fn, name) => { try { nat.set(fn, 'function ' + name + '() { [native code] }'); } catch (_) {} return fn; };
    const getter = (obj, prop, val) => {
      try {
        const g = Object.getOwnPropertyDescriptor({ get [prop]() { return val(); } }, prop).get;
        mask(g, 'get ' + prop);
        Object.defineProperty(obj, prop, { get: g, configurable: true, enumerable: true });
      } catch (_) {}
    };
    const NP = globalThis.Navigator && Navigator.prototype;
    if (NP) {
      getter(NP, 'webdriver', () => false);
      getter(NP, 'languages', () => ${JSON.stringify(langs)});
      getter(NP, 'hardwareConcurrency', () => ${hc});
      getter(NP, 'deviceMemory', () => ${dm});
      try { if (!navigator.plugins || !navigator.plugins.length) getter(NP, 'plugins', () => [{ name: 'PDF Viewer' }, { name: 'Chrome PDF Viewer' }, { name: 'Chromium PDF Viewer' }]); } catch (_) {}
    }
    try { window.chrome = window.chrome || {}; window.chrome.runtime = window.chrome.runtime || {}; window.chrome.app = window.chrome.app || { isInstalled: false }; } catch (_) {}
    const patchGL = (P) => {
      if (!P || !P.prototype) return;
      const o = P.prototype.getParameter;
      if (!o || nat.has(o)) return;
      P.prototype.getParameter = mask(function getParameter(p) { return p === 37445 ? ${JSON.stringify(wv)} : p === 37446 ? ${JSON.stringify(wr)} : o.apply(this, arguments); }, 'getParameter');
    };
    try { patchGL(globalThis.WebGLRenderingContext); patchGL(globalThis.WebGL2RenderingContext); } catch (_) {}${noise}
  })()`;
}

// ---------------------------------------------------------------- isolated world
const worlds = new Map();

/**
 * Evaluate `expression` in an isolated world of the tab's main frame.
 * The page's own scripts cannot see variables created here.
 * Falls back to ok:false (never silently to the main world) when isolation is unavailable.
 */
export async function evalIsolatedCdp(cdp, tabId, expression, { sessionId = null, worldName = "oc_isolated", returnByValue = true } = {}) {
  let frameId = null;
  try {
    const tree = await cdp.send(tabId, "Page.getFrameTree", {}, { sessionId });
    frameId = tree?.frameTree?.frame?.id ?? null;
  } catch {}
  if (!frameId) return { ok: false, isolated: false, reason: "no_frame" };
  const key = `${tabId}:${sessionId ?? ""}:${frameId}:${worldName}`;
  const make = async () => {
    const r = await cdp.send(tabId, "Page.createIsolatedWorld", { frameId, worldName, grantUniveralAccess: false }, { sessionId });
    const id = r?.executionContextId;
    if (id) worlds.set(key, id);
    return id;
  };
  let contextId = worlds.get(key) ?? (await make().catch(() => null));
  if (!contextId) return { ok: false, isolated: false, reason: "no_world" };
  const run = (id) => cdp.send(tabId, "Runtime.evaluate", { expression: String(expression), contextId: id, returnByValue, awaitPromise: true }, { sessionId });
  let res;
  try {
    res = await run(contextId);
  } catch (e) {
    if (!/context|find/i.test(String(e?.message))) return { ok: false, isolated: true, reason: "eval_failed", error: String(e?.message || e) };
    worlds.delete(key);
    contextId = await make().catch(() => null);
    if (!contextId) return { ok: false, isolated: false, reason: "no_world" };
    res = await run(contextId);
  }
  return { ok: !res?.exceptionDetails, isolated: true, contextId, value: res?.result?.value, exception: res?.exceptionDetails ?? null };
}

export function resetIsolatedWorlds(tabId) {
  for (const k of [...worlds.keys()]) if (tabId == null || k.startsWith(`${tabId}:`)) worlds.delete(k);
}

// ---------------------------------------------------------------- entropy scorer
function mean(a) { return a.reduce((s, v) => s + v, 0) / Math.max(1, a.length); }
function cv(a) {
  if (a.length < 3) return 0;
  const m = mean(a);
  if (!m) return 0;
  return Math.sqrt(mean(a.map((v) => (v - m) ** 2))) / Math.abs(m);
}

/**
 * Score how "human" generated input telemetry looks (0-100). Four mouse parts and two keyboard
 * parts, each worth equal weight among those supplied.
 *   mouse: path straightness, velocity-peak position, step-length CV, timing jitter CV
 *   keys : dwell CV, flight CV
 */
export function scoreBehavioralEntropy({ mousePath, keySchedule } = {}) {
  const parts = {};
  let got = 0;
  let max = 0;
  const add = (name, pts, full) => {
    parts[name] = pts;
    got += pts;
    max += full;
  };

  if (Array.isArray(mousePath) && mousePath.length >= 6) {
    const seg = [];
    const dts = [];
    for (let i = 1; i < mousePath.length; i++) {
      seg.push(Math.hypot(mousePath[i].x - mousePath[i - 1].x, mousePath[i].y - mousePath[i - 1].y));
      dts.push(Number(mousePath[i].dtMs) || 0);
    }
    const chord = Math.hypot(mousePath.at(-1).x - mousePath[0].x, mousePath.at(-1).y - mousePath[0].y);
    const len = seg.reduce((s, v) => s + v, 0);
    const straight = len / Math.max(1, chord);
    add("straightness", straight >= 1.03 && straight <= 1.6 ? 25 : straight >= 1.005 && straight <= 2.2 ? 12 : 0, 25);

    const speeds = seg.map((d, i) => d / Math.max(1, dts[i]));
    const peak = speeds.indexOf(Math.max(...speeds)) / Math.max(1, speeds.length - 1);
    parts.peakFraction = Number(peak.toFixed(3));
    add("velocityPeak", peak >= 0.2 && peak <= 0.65 ? 25 : 8, 25);

    const cvSeg = cv(seg.filter((d) => d > 0));
    add("stepVariation", cvSeg > 0.25 ? 25 : cvSeg > 0.12 ? 12 : 0, 25);

    const cvDt = cv(dts.filter((d) => d > 0));
    parts.timingCv = Number(cvDt.toFixed(3));
    add("timingJitter", cvDt > 0.08 ? 25 : cvDt > 0.03 ? 12 : 0, 25);
  }

  if (Array.isArray(keySchedule) && keySchedule.length >= 4) {
    const dwell = keySchedule.map((k) => Number(k.dwellMs) || 0).filter((v) => v > 0);
    const flight = keySchedule.map((k) => Number(k.flightMs) || 0);
    const cvD = cv(dwell);
    const cvF = cv(flight.map((v) => v + 200)); // shift so negative rollover flights do not flip the mean
    add("dwellVariation", cvD > 0.12 ? 25 : cvD > 0.05 ? 12 : 0, 25);
    add("flightVariation", cvF > 0.08 ? 25 : cvF > 0.03 ? 12 : 0, 25);
  }

  const score = max ? Math.round((100 * got) / max) : 0;
  return { score, parts, verdict: score >= 85 ? "human-like" : score >= 60 ? "borderline" : "bot-like", evaluated: max / 25 };
}

// ---------------------------------------------------------------- patch policy
// Stealth patches are an explicit opt-in. Nothing here runs on attach, and the
// apply helper refuses to touch the main world unless the caller says so twice.
export const STEALTH_POLICY = Object.freeze({
  autoApply: false,
  requireOptIn: true,
  mainWorldDefault: false,
  patches: Object.freeze([
    "navigator.webdriver",
    "Function.prototype.toString",
    "canvas",
    "audio",
    "webgl",
    "languages",
    "plugins",
    "chrome.runtime",
  ]),
});

export function describeStealthPolicy() {
  return {
    autoApply: STEALTH_POLICY.autoApply,
    requireOptIn: STEALTH_POLICY.requireOptIn,
    mainWorldDefault: STEALTH_POLICY.mainWorldDefault,
    patches: [...STEALTH_POLICY.patches],
  };
}

/**
 * Install the stealth script only after two explicit opt-ins:
 *   { optIn: true, mainWorld: true }
 * Without `mainWorld: true` this returns a refusal and performs no CDP call, so
 * an isolated probe or a normal attach can never silently patch page globals.
 * `buildStealthScriptV2` itself stays a pure string builder; calling it does not
 * touch a tab.
 */
export async function applyStealthPatch(cdp, tabId, opts = {}) {
  const policy = describeStealthPolicy();
  if (opts.optIn !== true) return { applied: false, reason: "opt_in_required", policy };
  if (opts.mainWorld !== true) return { applied: false, reason: "main_world_opt_in_required", policy };
  const id = Number(tabId);
  if (!Number.isFinite(id)) return { applied: false, reason: "bad_tab", policy };
  const { sessionId = null } = opts;
  const source = buildStealthScriptV2({ ...opts, allowTamper: true });
  await cdp.send(id, "Page.enable", {}, { sessionId }).catch(() => {});
  const reg = await cdp.send(id, "Page.addScriptToEvaluateOnNewDocument", { source }, { sessionId });
  await cdp.send(id, "Runtime.evaluate", { expression: source }, { sessionId }).catch(() => {});
  const rec = {
    mode: "opt-in",
    mainWorld: true,
    identifier: reg?.identifier ?? null,
    patches: [...STEALTH_POLICY.patches],
  };
  cdp.markStealth?.(id, rec);
  return { applied: true, ...rec, policy };
}

export function stealthStatus(cdp, tabId) {
  return cdp?.diagnostics?.(tabId)?.stealth ?? { enabled: false, mode: "off", mainWorld: false, autoApply: false };
}
