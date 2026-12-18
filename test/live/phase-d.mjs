// test/live/phase-d.mjs — Phase D (v2.18.0) Live Chrome Verification Suite
// Verifies T74 (Human-Like Pointer, Typing & Touch Physics), T75 (Challenge / CAPTCHA Solver & HITL Handoff),
// T76 (Multi-App Auth State, RFC 6238 TOTP & WebAuthn Virtual Passkey), and T77 (Performance & Web Vitals Audit)

import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createServer } from "node:http";
import { resolveMcpRuntime } from "../../scripts/mcp-dir.mjs";
import { isSupportedExtensionStatus, compareExtensionStatus } from "./version.mjs";

function buildFixtureHtml(mode = "qa") {
  if (mode === "challenge") {
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Just a moment... QA Challenge Fixture</title>
  <style>
    body { font-family: system-ui, sans-serif; padding: 32px; background: #0f172a; color: #f8fafc; }
    .cf-turnstile { border: 1px solid #334155; padding: 16px; border-radius: 8px; width: 320px; background: #1e293b; }
    label { display: flex; align-items: center; gap: 10px; cursor: pointer; font-weight: 600; }
  </style>
</head>
<body>
  <h1>Verify you are human</h1>
  <div id="challenge-running">Checking your browser before accessing the QA environment...</div>
  <div class="cf-turnstile" data-sitekey="1x00000000000000000000AA">
    <label>
      <input id="cf-turnstile-checkbox" type="checkbox" />
      <span>Verify you are human (Turnstile Test Mode)</span>
    </label>
    <input type="hidden" name="cf-turnstile-response" id="cf-token" value="" />
  </div>
  <script>
    const cb = document.getElementById("cf-turnstile-checkbox");
    const tok = document.getElementById("cf-token");
    cb.addEventListener("change", () => {
      tok.value = cb.checked ? "0.turnstile-qa-test-token-verified" : "";
    });
  </script>
</body>
</html>`;
  }

  if (mode === "auth") {
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Sign In — Multi-App Auth QA</title>
  <style>
    body { font-family: system-ui, sans-serif; padding: 32px; }
    form { display: flex; flex-direction: column; gap: 12px; max-width: 320px; }
    input, button { padding: 8px 12px; font-size: 14px; }
  </style>
</head>
<body>
  <h1>Sign In to Workspace</h1>
  <form id="login-form" onsubmit="event.preventDefault()">
    <input type="email" name="email" autocomplete="username" placeholder="Email address" />
    <input type="password" name="password" autocomplete="current-password" placeholder="Password" />
    <input type="text" name="totp" id="totp-input" autocomplete="one-time-code" inputmode="numeric" maxlength="6" placeholder="6-digit 2FA code" />
    <button type="button" id="sso-google">Continue with Google</button>
    <button type="submit" id="submit-btn">Sign in</button>
  </form>
</body>
</html>`;
  }

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Phase D v2.18.0 — Human Physics, Touch & Web Vitals QA</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 0; padding: 24px; min-height: 2200px; background: #0f172a; color: #f8fafc; }
    .row { display: flex; gap: 24px; align-items: center; margin-bottom: 24px; }
    #human-btn { padding: 14px 28px; font-size: 15px; font-weight: 600; border-radius: 8px; border: 1px solid #38bdf8; background: #0284c7; color: #fff; cursor: pointer; }
    #human-input { padding: 10px 14px; font-size: 15px; border-radius: 6px; border: 1px solid #475569; background: #1e293b; color: #fff; width: 280px; }
    #touch-box { width: 260px; height: 180px; border-radius: 12px; border: 2px dashed #a855f7; background: #1e1b4b; display: flex; align-items: center; justify-content: center; user-select: none; touch-action: none; }
  </style>
</head>
<body>
  <h1>Phase D v2.18.0 Live Verification</h1>
  <div class="row">
    <button id="human-btn" type="button">Human Action Target</button>
    <input id="human-input" type="text" placeholder="Type with human cadence..." />
  </div>
  <div id="touch-box">Touch Gesture Surface</div>
  <script>
    window.__mouseMoves = [];
    window.__downAt = 0;
    window.__clickHoldMs = 0;
    window.__humanClicks = 0;
    window.__keyTimestamps = [];
    window.__keyIntervals = [];
    window.__wheelEvents = [];
    window.__touchEvents = [];

    window.addEventListener("mousemove", (e) => {
      window.__mouseMoves.push({ x: e.clientX, y: e.clientY, t: performance.now() });
    });
    const btn = document.getElementById("human-btn");
    btn.addEventListener("mousedown", () => {
      window.__downAt = performance.now();
    });
    btn.addEventListener("mouseup", () => {
      if (window.__downAt > 0) {
        window.__clickHoldMs = Math.round(performance.now() - window.__downAt);
      }
    });
    btn.addEventListener("click", () => {
      window.__humanClicks++;
    });

    const inp = document.getElementById("human-input");
    inp.addEventListener("keydown", () => {
      const now = performance.now();
      if (window.__keyTimestamps.length > 0) {
        window.__keyIntervals.push(Math.round(now - window.__keyTimestamps[window.__keyTimestamps.length - 1]));
      }
      window.__keyTimestamps.push(now);
    });

    window.addEventListener("wheel", (e) => {
      window.__wheelEvents.push({ dy: e.deltaY, t: performance.now() });
    }, { passive: true });

    const recordTouch = (type, e) => {
      window.__touchEvents.push({
        type,
        touches: e.touches ? e.touches.length : 0,
        changed: e.changedTouches ? e.changedTouches.length : 0,
        t: Math.round(performance.now()),
      });
    };
    window.addEventListener("touchstart", (e) => recordTouch("touchstart", e), { passive: true });
    window.addEventListener("touchmove", (e) => recordTouch("touchmove", e), { passive: true });
    window.addEventListener("touchend", (e) => recordTouch("touchend", e), { passive: true });
  </script>
</body>
</html>`;
}

const server = createServer((req, res) => {
  const url = new URL(req.url || "/", "http://localhost");
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", connection: "close" });
  if (url.pathname === "/challenge") {
    res.end(buildFixtureHtml("challenge"));
  } else if (url.pathname === "/auth") {
    res.end(buildFixtureHtml("auth"));
  } else {
    res.end(buildFixtureHtml("qa"));
  }
});

await new Promise((r) => server.listen(0, "127.0.0.1", r));
const APP_PORT = server.address().port;
const BASE_URL = `http://localhost:${APP_PORT}`;

const MCP_DIR = resolveMcpRuntime();
const { default: WebSocket } = await import(pathToFileURL(join(MCP_DIR, "node_modules", "ws", "index.js")).href);

const ws = new WebSocket("ws://127.0.0.1:18760");
let seq = 1;
const pending = new Map();
ws.on("message", (raw) => {
  const m = JSON.parse(raw.toString());
  if (m.id !== undefined && !m.method) {
    const p = pending.get(m.id);
    if (p) {
      pending.delete(m.id);
      if (m.error) {
        const err = new Error(m.error.message || "RPC error");
        err.code = m.error.data?.code ?? null;
        err.hint = m.error.data?.hint ?? null;
        p.reject(err);
      } else {
        p.resolve(m.result);
      }
    }
  }
});
await new Promise((r) => {
  ws.on("open", r);
  ws.on("error", (e) => {
    console.error("bridge error", e.message);
    process.exit(1);
  });
});
ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "phase-d-live" } }));

const call = (method, params = {}, ms = 60000) =>
  new Promise((resolve, reject) => {
    const id = seq++;
    const t = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`timeout ${ms}ms`));
    }, ms);
    pending.set(id, {
      resolve: (v) => {
        clearTimeout(t);
        resolve(v);
      },
      reject: (e) => {
        clearTimeout(t);
        reject(e);
      },
    });
    ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
  });

const tool = (name, args = {}, ms = 60000) => call("tool.call", { name, arguments: args, clientId: "phase-d-live" }, ms);

const rows = [];
const step = async (name, fn) => {
  const t = Date.now();
  try {
    const detail = await fn();
    rows.push({ name, ok: true, ms: Date.now() - t, detail });
    console.log(`PASS ${name} (${Date.now() - t}ms) ${JSON.stringify(detail).slice(0, 240)}`);
  } catch (e) {
    rows.push({ name, ok: false, ms: Date.now() - t, error: e.message });
    console.log(`FAIL ${name}: ${e.message}`);
  }
};

const browsers = await call("browsers");
let browser = null;
const candidates = [];
for (const b of browsers) {
  if (process.env.OPENCODE_CHROME_BROWSER && b.id !== process.env.OPENCODE_CHROME_BROWSER) continue;
  const s = await tool("status", { browser: b.id }, 4000).catch(() => null);
  if (s && isSupportedExtensionStatus(String(s.text))) {
    const tabs = Number(/Tabs:\s*(\d+)/.exec(String(s.text))?.[1] ?? 0);
    candidates.push({ id: b.id, text: String(s.text), tabs });
  }
}
candidates.sort((a, b) => compareExtensionStatus(a.text, b.text) || b.tabs - a.tabs);
browser = candidates[0]?.id ?? null;
if (!browser) {
  console.error("Khong thay browser chay extension v2.18+. Reload extension truoc.");
  server.close();
  process.exit(1);
}
const status = await tool("status", { browser });
console.log("browser", browser, "|", String(status.text).split("\n")[0]);

let tabId = null;

try {
  // 1. T74 — Human-Like Pointer, Typing & Scroll Physics
  await step("human_pointer_typing_and_scroll", async () => {
    const opened = await tool("tabs_open", { url: `${BASE_URL}/`, active: true, browser, waitUntil: "load", timeoutMs: 20000 });
    tabId = opened.data.tabId;

    const hoverRes = await tool("hover", { tabId, selector: "#human-btn", human: true, browser });
    const clickRes = await tool("click", { tabId, selector: "#human-btn", human: true, browser });
    const typeRes = await tool("type", {
      tabId,
      selector: "#human-input",
      text: "Hello QA 2026!",
      clear: true,
      human: true,
      browser,
    });
    const scrollRes = await tool("scroll", { tabId, delta_y: 320, human: true, browser });

    const pageMetrics = await tool("evaluate", {
      tabId,
      browser,
      expression: `({
        moves: window.__mouseMoves.length,
        clicks: window.__humanClicks,
        holdMs: window.__clickHoldMs,
        inputVal: document.getElementById("human-input").value,
        keyCount: window.__keyTimestamps.length,
        keyIntervals: window.__keyIntervals,
        wheelCount: window.__wheelEvents.length,
        scrollY: Math.round(window.scrollY)
      })`,
    });
    const m = pageMetrics.data?.value ?? {};

    if (!hoverRes.data?.human || hoverRes.data.human.points < 5) {
      throw new Error(`hover human metadata invalid: ${JSON.stringify(hoverRes.data?.human)}`);
    }
    if (!clickRes.data?.human || clickRes.data.human.points < 5 || clickRes.data.heldMs < 30) {
      throw new Error(`click human metadata invalid: ${JSON.stringify(clickRes.data)}`);
    }
    if (!typeRes.data?.human?.keys || m.inputVal !== "Hello QA 2026!" || m.keyCount < 10) {
      throw new Error(`type human failed: input="${m.inputVal}" keyCount=${m.keyCount} human=${JSON.stringify(typeRes.data?.human)}`);
    }
    if (scrollRes.data?.how !== "humanWheel") {
      throw new Error(`scroll human expected humanWheel, got: ${scrollRes.data?.how}`);
    }
    if (m.moves < 10 || m.clicks !== 1 || m.holdMs < 25) {
      throw new Error(`page physics counters unexpected: moves=${m.moves} clicks=${m.clicks} holdMs=${m.holdMs}`);
    }

    return {
      hoverPoints: hoverRes.data.human.points,
      clickPoints: clickRes.data.human.points,
      heldMs: clickRes.data.heldMs,
      pageHoldMs: m.holdMs,
      moves: m.moves,
      keyCount: m.keyCount,
      scrollHow: scrollRes.data.how,
    };
  });

  // 2. T74 — Mobile Touch Gestures (tap, long_press, swipe, pinch)
  await step("mobile_touch_gestures", async () => {
    const touchOn = await tool("emulate", { tabId, action: "touch", maxTouchPoints: 5, browser });
    const tapRes = await tool("click", { tabId, selector: "#touch-box", gesture: "tap", browser });
    const longPressRes = await tool("click", { tabId, selector: "#touch-box", gesture: "long_press", holdMs: 380, browser });
    const swipeRes = await tool("scroll", { tabId, gesture: "swipe", x: 180, y: 260, delta_y: 120, steps: 6, browser });
    const pinchRes = await tool("scroll", { tabId, gesture: "pinch", x: 180, y: 260, scale: 1.6, steps: 6, browser });
    const touchOff = await tool("emulate", { tabId, action: "touch_reset", browser });

    const touchStats = await tool("evaluate", {
      tabId,
      browser,
      expression: `({
        total: window.__touchEvents.length,
        starts: window.__touchEvents.filter(e => e.type === "touchstart").length,
        moves: window.__touchEvents.filter(e => e.type === "touchmove").length,
        ends: window.__touchEvents.filter(e => e.type === "touchend").length,
        multiTouch: window.__touchEvents.some(e => e.touches >= 2)
      })`,
    });
    const ts = touchStats.data?.value ?? {};

    if (touchOn.data?.enabled !== true || touchOff.data?.enabled !== false) {
      throw new Error(`touch emulate toggle failed: on=${touchOn.data?.enabled} off=${touchOff.data?.enabled}`);
    }
    if (tapRes.data?.via !== "touch" || tapRes.data?.gesture !== "tap") {
      throw new Error(`tap gesture failed: ${JSON.stringify(tapRes.data)}`);
    }
    if (longPressRes.data?.gesture !== "long_press" || !(longPressRes.data?.durationMs >= 380)) {
      throw new Error(`long_press gesture failed: ${JSON.stringify(longPressRes.data)}`);
    }
    if (swipeRes.data?.how !== "touch" || swipeRes.data?.gesture !== "swipe") {
      throw new Error(`swipe gesture failed: ${JSON.stringify(swipeRes.data)}`);
    }
    if (pinchRes.data?.how !== "touch" || pinchRes.data?.gesture !== "pinch") {
      throw new Error(`pinch gesture failed: ${JSON.stringify(pinchRes.data)}`);
    }
    if (ts.starts < 4 || ts.moves < 6 || ts.ends < 4 || ts.multiTouch !== true) {
      throw new Error(`page touch events incomplete: ${JSON.stringify(ts)}`);
    }

    return ts;
  });

  // 3. T75 — Bot Challenge / CAPTCHA QA Widget Solver & HITL Handoff
  await step("challenge_solver_and_hitl_handoff", async () => {
    await tool("navigate", { tabId, url: `${BASE_URL}/challenge`, waitUntil: "load", browser });
    const detectRes = await tool("audit", { tabId, mode: "bot_detection", browser });
    const solveRes = await tool("click", { tabId, solveChallenge: true, browser });

    // Reset challenge and simulate human solving after 350ms to verify wait_for { challengeResolved: true }
    await tool("evaluate", {
      tabId,
      browser,
      expression: `(() => {
        const cb = document.getElementById("cf-turnstile-checkbox");
        const tok = document.getElementById("cf-token");
        cb.checked = false;
        tok.value = "";
        setTimeout(() => {
          cb.checked = true;
          tok.value = "0.turnstile-human-handoff-token";
        }, 350);
        return true;
      })()`,
    });
    const waitRes = await tool("wait_for", { tabId, challengeResolved: true, timeoutMs: 5000, browser });

    if (
      detectRes.data?.blocked !== true ||
      detectRes.data?.provider !== "cloudflare" ||
      detectRes.data?.isTestKey !== true ||
      detectRes.data?.recommendedAction !== "solve_challenge"
    ) {
      throw new Error(`bot_detection audit unexpected: ${JSON.stringify(detectRes.data)}`);
    }
    if (solveRes.data?.solved !== true || solveRes.data?.tokenPresent !== true) {
      throw new Error(`solveChallenge failed: ${JSON.stringify(solveRes.data)}`);
    }
    if (
      waitRes.data?.value?.challengeResolved !== true ||
      waitRes.data?.value?.handoff !== true ||
      waitRes.data?.value?.tokenPresent !== true
    ) {
      throw new Error(`wait_for challengeResolved failed: ${JSON.stringify(waitRes.data)}`);
    }

    return {
      provider: detectRes.data.provider,
      isTestKey: detectRes.data.isTestKey,
      solved: solveRes.data.solved,
      handoffElapsedMs: waitRes.data.elapsedMs,
    };
  });

  // 4. T76 — Multi-App Auth State, RFC 6238 TOTP & WebAuthn Virtual Passkey
  await step("auth_state_totp_and_webauthn_virtual_passkey", async () => {
    await tool("navigate", { tabId, url: `${BASE_URL}/auth`, waitUntil: "load", browser });
    const authAudit = await tool("audit", { tabId, mode: "auth_state", browser });
    const totpRes = await tool("emulate", {
      tabId,
      action: "totp",
      secret: "JBSWY3DPEHPK3PXP",
      timestamp: 1700000000000,
      browser,
    });
    const waEnable = await tool("emulate", {
      tabId,
      action: "webauthn_enable",
      protocol: "ctap2",
      transport: "internal",
      browser,
    });
    const passkeyReg = await tool("evaluate", {
      tabId,
      browser,
      expression: `(async () => {
        const cred = await navigator.credentials.create({
          publicKey: {
            challenge: new Uint8Array(32),
            rp: { id: "localhost", name: "OpenCode QA" },
            user: { id: new Uint8Array([1, 2, 3, 4]), name: "qa@localhost", displayName: "QA Engineer" },
            pubKeyCredParams: [{ type: "public-key", alg: -7 }],
            authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "preferred" }
          }
        });
        return { id: cred?.id ?? null, type: cred?.type ?? null };
      })()`,
    });
    const waCreds = await tool("emulate", { tabId, action: "webauthn_credentials", browser });
    const waDisable = await tool("emulate", { tabId, action: "webauthn_disable", browser });

    if (
      authAudit.data?.state !== "mfa_totp" ||
      authAudit.data?.provider !== "google" ||
      !authAudit.data?.fields?.usernameSelector ||
      !authAudit.data?.fields?.passwordSelector ||
      !authAudit.data?.fields?.otpSelector ||
      !(authAudit.data?.fields?.ssoButtons?.length >= 1)
    ) {
      throw new Error(`auth_state audit unexpected: ${JSON.stringify(authAudit.data)}`);
    }
    if (!/^\d{6}$/.test(totpRes.data?.code ?? "")) {
      throw new Error(`TOTP code invalid: ${JSON.stringify(totpRes.data)}`);
    }
    if (waEnable.data?.enabled !== true || !passkeyReg.data?.value?.id) {
      throw new Error(`WebAuthn registration failed: enable=${JSON.stringify(waEnable.data)} reg=${JSON.stringify(passkeyReg.data)}`);
    }
    if (waCreds.data?.count !== 1 || waCreds.data?.credentials?.[0]?.rpId !== "localhost") {
      throw new Error(`WebAuthn credentials mismatch: ${JSON.stringify(waCreds.data)}`);
    }
    if (waDisable.data?.enabled !== false) {
      throw new Error(`WebAuthn disable failed: ${JSON.stringify(waDisable.data)}`);
    }

    return {
      state: authAudit.data.state,
      provider: authAudit.data.provider,
      ssoButtons: authAudit.data.fields.ssoButtons.length,
      totpCode: totpRes.data.code,
      passkeyId: passkeyReg.data.value.id.slice(0, 16),
      credentialsCount: waCreds.data.count,
    };
  });

  // 5. T77 — Performance & Web Vitals Audit
  await step("performance_and_web_vitals_audit", async () => {
    const perfRes = await tool("audit", {
      tabId,
      mode: "performance",
      budgets: { maxDomNodes: 5000, maxJsHeapMb: 256, maxTtfbMs: 2000 },
      browser,
    });

    if (
      typeof perfRes.data?.score !== "number" ||
      perfRes.data.score < 80 ||
      !perfRes.data?.vitals ||
      !(perfRes.data?.metrics?.domNodes > 0) ||
      !Array.isArray(perfRes.data?.violations) ||
      perfRes.data.violations.length !== 0
    ) {
      throw new Error(`performance audit unexpected: ${JSON.stringify(perfRes.data)}`);
    }

    return {
      score: perfRes.data.score,
      ttfbMs: perfRes.data.vitals.ttfbMs,
      fcpMs: perfRes.data.vitals.fcpMs,
      cls: perfRes.data.vitals.cls,
      domNodes: perfRes.data.metrics.domNodes,
      jsHeapUsedMb: perfRes.data.metrics.jsHeapUsedMb,
      violations: perfRes.data.violations.length,
    };
  });
} finally {
  if (tabId) await tool("tabs_close", { tabId, browser }).catch(() => {});
  ws.close();
  server.close();
}

const pass = rows.filter((r) => r.ok).length;
console.log(`\nSUMMARY: ${pass}/${rows.length} PASS`);
process.exit(pass === rows.length ? 0 : 1);
