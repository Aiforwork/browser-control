// test/live/phase-f.mjs — Live Chrome E2E verification for Phase F (v2.20.0, T87-T92)
//
// Chay: node test/live/phase-f.mjs
// Yeu cau: Chrome dang chay extension v2.20.0 + bridge ws://127.0.0.1:18760.

import { createServer } from "node:http";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { resolveMcpRuntime } from "../../scripts/mcp-dir.mjs";
import { isSupportedExtensionStatus, compareExtensionStatus } from "./version.mjs";

const PAGES = {
  "/mfa": `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Phase F — MFA Push & Split OTP</title>
  <style>
    body { font-family: system-ui, sans-serif; padding: 24px; }
    .otp-slots { display: flex; gap: 8px; margin: 12px 0; }
    .otp-slots input { width: 36px; height: 42px; text-align: center; font-size: 18px; }
  </style>
</head>
<body>
  <h1>Check your phone</h1>
  <p id="push-msg">Approve sign-in notification sent to your device.</p>
  <button id="try-another-way" type="button">Try another way</button>
  <form id="otp-form"></form>
  <script>
    window.__otpSubmitted = null;
    document.getElementById('try-another-way').addEventListener('click', () => {
      const form = document.getElementById('otp-form');
      if (form.children.length > 0) return;
      const wrap = document.createElement('div');
      wrap.className = 'otp-slots';
      for (let i = 0; i < 6; i++) {
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.maxLength = 1;
        inp.setAttribute('data-input-otp-slot', String(i));
        inp.setAttribute('aria-label', 'Digit ' + (i + 1));
        wrap.appendChild(inp);
      }
      const btn = document.createElement('button');
      btn.id = 'otp-submit';
      btn.type = 'submit';
      btn.setAttribute('data-otp-submit', 'true');
      btn.textContent = 'Verify Code';
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        window.__otpSubmitted = Array.from(document.querySelectorAll('[data-input-otp-slot]')).map(el => el.value).join('');
      });
      form.appendChild(wrap);
      form.appendChild(btn);
    });
  </script>
</body>
</html>`,

  "/inbox": `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Phase F — Email Inbox OTP & Magic Link</title>
</head>
<body>
  <footer>Copyright 2026 OpenCode Inc. Theme Color #123456 — Local Server :8080</footer>
  <article id="email-body">
    <h2>Security Alert: Sign-in Verification</h2>
    <p>Your verification code is 849204. Confirm at https://app.example.com/auth/verify?token=abc123xyz</p>
    <p><a href="https://app.example.com/auth/verify?token=abc123xyz">Confirm your sign-in</a></p>
  </article>
</body>
</html>`,

  "/rotate": `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Verify you are human — Rotate Challenge</title>
  <style>
    body { font-family: system-ui, sans-serif; padding: 24px; }
    button { padding: 8px 14px; margin-right: 8px; }
  </style>
</head>
<body>
  <h2>Verify you are human</h2>
  <div id="rot-widget" data-captcha-type="rotate" data-current-angle="45" data-target-angle="180" data-step-deg="45">
    <p>Rotate the animal until it is upright (180 deg)</p>
    <button id="rot-left" type="button" data-rotate-left>Rotate Left</button>
    <button id="rot-right" type="button" data-rotate-right>Rotate Right</button>
    <button id="rot-verify" type="button" data-captcha-verify>Verify</button>
  </div>
  <input id="challenge-token" type="hidden" data-challenge-token="" value="" />
  <script>
    const widget = document.getElementById('rot-widget');
    document.getElementById('rot-right').addEventListener('click', () => {
      const cur = Number(widget.getAttribute('data-current-angle') || 0);
      widget.setAttribute('data-current-angle', String(cur + 45));
    });
    document.getElementById('rot-left').addEventListener('click', () => {
      const cur = Number(widget.getAttribute('data-current-angle') || 0);
      widget.setAttribute('data-current-angle', String(cur - 45));
    });
    document.getElementById('rot-verify').addEventListener('click', () => {
      const cur = Number(widget.getAttribute('data-current-angle') || 0);
      if (cur === 180) {
        widget.setAttribute('data-solved', 'true');
        const tok = document.getElementById('challenge-token');
        tok.value = 'rotate-solved-token';
        tok.setAttribute('data-challenge-token', 'rotate-solved-token');
      }
    });
  </script>
</body>
</html>`,

  "/math": `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Verify you are human — Math CAPTCHA</title>
  <style>
    body { font-family: system-ui, sans-serif; padding: 24px; }
    input, button { padding: 8px 12px; margin-right: 8px; }
  </style>
</head>
<body>
  <h2>Verify you are human</h2>
  <div id="math-widget" data-captcha-type="math" data-captcha-prompt="Solve: 14 + 5 = ?">
    <p class="prompt">Solve: 14 + 5 = ?</p>
    <input id="math-input" type="text" data-captcha-input placeholder="Answer" />
    <button id="math-verify" type="button" data-captcha-verify>Verify</button>
  </div>
  <input id="challenge-token" type="hidden" data-challenge-token="" value="" />
  <script>
    const widget = document.getElementById('math-widget');
    document.getElementById('math-verify').addEventListener('click', () => {
      const ans = document.getElementById('math-input').value.trim();
      if (ans === '19') {
        widget.setAttribute('data-solved', 'true');
        const tok = document.getElementById('challenge-token');
        tok.value = 'math-solved-token';
        tok.setAttribute('data-challenge-token', 'math-solved-token');
      }
    });
  </script>
</body>
</html>`,
};

const server = createServer((req, res) => {
  const pathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
  const html = PAGES[pathname] || PAGES["/mfa"];
  res.writeHead(200, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    connection: "close",
  });
  res.end(html);
});

await new Promise((r) => server.listen(0, "127.0.0.1", r));
const PORT = server.address().port;
const BASE_URL = `http://127.0.0.1:${PORT}`;

const MCP_DIR = resolveMcpRuntime();
const { startBridge } = await import(pathToFileURL(join(MCP_DIR, "src", "bridge.js")).href);
const bridgeInstance = await startBridge();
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
        err.details = m.error.data?.details ?? null;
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
ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "phase-f-live" } }));

const call = (method, params = {}, ms = 90000) =>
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
const tool = async (name, args = {}, ms = 45000) => {
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await call("tool.call", { name, arguments: args, clientId: "phase-f-live" }, ms);
    } catch (e) {
      lastErr = e;
      if (!/timeout|chua ket noi|mat ket noi|khong phan hoi/i.test(String(e?.message || ""))) {
        throw e;
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  throw lastErr;
};

const rows = [];
const step = async (name, fn) => {
  const t = Date.now();
  try {
    const detail = await fn();
    rows.push({ name, ok: true, ms: Date.now() - t, detail });
    console.log(`PASS ${name} (${Date.now() - t}ms) ${JSON.stringify(detail)}`);
  } catch (e) {
    rows.push({ name, ok: false, ms: Date.now() - t, error: e.message });
    console.log(`FAIL ${name}: ${e.message}`);
  }
};

let browser = null;
let status = null;
for (let attempt = 0; attempt < 80 && !browser; attempt++) {
  const browsers = await call("browsers").catch(() => []);
  const candidates = [];
  for (const b of browsers) {
    if (process.env.OPENCODE_CHROME_BROWSER && b.id !== process.env.OPENCODE_CHROME_BROWSER) continue;
    const s = await tool("status", { browser: b.id }, 25000).catch(() => null);
    if (s && isSupportedExtensionStatus(String(s.text))) {
      const tabs = Number(/Tabs:\s*(\d+)/.exec(String(s.text))?.[1] ?? 0);
      candidates.push({ id: b.id, text: String(s.text), tabs, status: s });
    }
  }
  candidates.sort((a, b) => compareExtensionStatus(a.text, b.text) || b.tabs - a.tabs);
  if (candidates[0]) {
    browser = candidates[0].id;
    status = candidates[0].status;
    break;
  }
  await new Promise((r) => setTimeout(r, 1000));
}
if (!browser) {
  console.error("Khong thay browser chay extension v2.20+. Reload extension truoc.");
  server.close();
  process.exit(1);
}
console.log("browser", browser, "|", String(status.text).split("\n")[0]);

let tabId = null;
try {
  const opened = await tool("tabs_open", { url: `${BASE_URL}/mfa`, active: true, browser, waitUntil: "load" });
  tabId = opened.data.tabId;

  // Test 1: T88 — Multi-Algorithm otpauth:// TOTP/HOTP, "Try Another Way" Method Switcher & 6-Box Split-Digit OTP Auto-Fill
  await step("totp_uri_and_split_digit_autofill", async () => {
    const uriRes = await tool("emulate", {
      tabId,
      browser,
      action: "totp",
      otpAuthUri: "otpauth://totp/GitHub:qa@opencode.dev?secret=JBSWY3DPEHPK3PXP&algorithm=SHA256&digits=8&period=30",
    });
    const u = uriRes.data ?? {};
    if (
      u.digits !== 8 ||
      u.algorithm !== "SHA-256" ||
      u.issuer !== "GitHub" ||
      String(u.code || "").length !== 8 ||
      String(u.nextCode || "").length !== 8
    ) {
      throw new Error(`Unexpected otpauth TOTP output: ${JSON.stringify(u)}`);
    }

    const authBefore = await tool("audit", { tabId, browser, mode: "auth_state" });
    if (authBefore.data?.state !== "mfa_push" || authBefore.data?.fields?.switchMethodSelector !== "#try-another-way") {
      throw new Error(`Expected mfa_push state with #try-another-way, got: ${JSON.stringify(authBefore.data)}`);
    }

    const fillRes = await tool("emulate", {
      tabId,
      browser,
      action: "totp_fill",
      secret: "JBSWY3DPEHPK3PXP",
      switchToTotp: true,
      submit: true,
    });
    const f = fillRes.data ?? {};
    if (f.switchedMethod !== true || f.mode !== "split" || f.digitsFilled !== 6 || String(f.code || "").length !== 6) {
      throw new Error(`Unexpected totp_fill result: ${JSON.stringify(f)}`);
    }

    const pageCheck = await tool("evaluate", {
      tabId,
      browser,
      expression: "({ values: Array.from(document.querySelectorAll('[data-input-otp-slot]')).map(e => e.value).join(''), submitted: window.__otpSubmitted })",
    });
    const pv = pageCheck.data?.value ?? {};
    if (pv.values !== f.code || pv.submitted !== f.code) {
      throw new Error(`Split inputs mismatch: expected ${f.code}, got ${JSON.stringify(pv)}`);
    }

    return {
      sha256CodeLen: u.code.length,
      issuer: u.issuer,
      switchedMethod: f.switchedMethod,
      mode: f.mode,
      digitsFilled: f.digitsFilled,
      code: f.code,
    };
  });

  // Test 2: T88 — Context-Scored OTP & Magic-Link Extractor extract_otp
  await step("context_scored_extract_otp_and_magic_links", async () => {
    await tool("navigate", { tabId, browser, url: `${BASE_URL}/inbox`, waitUntil: "load" });
    const ext = await tool("emulate", { tabId, browser, action: "extract_otp" });
    const d = ext.data ?? {};
    if (d.bestCode !== "849204") {
      throw new Error(`Expected bestCode === '849204', got: ${JSON.stringify(d)}`);
    }
    if ((d.codes || []).includes("2026") || (d.codes || []).includes("123456")) {
      throw new Error(`Noise numbers leaked into codes: ${JSON.stringify(d.codes)}`);
    }
    if (!(d.magicLinks || []).includes("https://app.example.com/auth/verify?token=abc123xyz")) {
      throw new Error(`Magic link missing: ${JSON.stringify(d.magicLinks)}`);
    }
    return {
      bestCode: d.bestCode,
      codesCount: d.codes.length,
      magicLink: d.magicLinks[0],
    };
  });

  // Test 3: T89 — Archetype 6 rotate & Archetype 7 text_captcha / Auto-Math Solver
  await step("seven_archetype_rotate_and_math_captcha", async () => {
    await tool("navigate", { tabId, browser, url: `${BASE_URL}/rotate`, waitUntil: "load" });
    const rotRes = await tool("click", {
      tabId,
      browser,
      solveChallenge: true,
      challengeType: "rotate",
    });
    const r = rotRes.data ?? {};
    if (r.archetype !== "rotate" || r.stepsClicked !== 3 || r.solved !== true) {
      throw new Error(`Rotate challenge failed: ${JSON.stringify(r)}`);
    }

    await tool("navigate", { tabId, browser, url: `${BASE_URL}/math`, waitUntil: "load" });
    const mathRes = await tool("click", {
      tabId,
      browser,
      solveChallenge: true,
      challengeType: "text_captcha",
    });
    const m = mathRes.data ?? {};
    if (m.archetype !== "text_captcha" || m.answer !== "19" || m.autoComputed !== true || m.solved !== true) {
      throw new Error(`Math captcha failed: ${JSON.stringify(m)}`);
    }

    return {
      rotateArchetype: r.archetype,
      rotateStepsClicked: r.stepsClicked,
      rotateSolved: r.solved,
      mathArchetype: m.archetype,
      mathAnswer: m.answer,
      mathAutoComputed: m.autoComputed,
      mathSolved: m.solved,
    };
  });

  // Test 4: T90 — Multi-App Storage & PWA Audit audit { mode: "storage" }
  await step("storage_and_pwa_audit_with_redaction", async () => {
    await tool("evaluate", {
      tabId,
      browser,
      expression: `(async () => {
        localStorage.setItem('theme', 'dark');
        localStorage.setItem('access_token', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.secretpayload');
        sessionStorage.setItem('wizard_step', '2');
        await new Promise((resolve) => {
          const req = indexedDB.open('opencode_qa_db', 1);
          req.onupgradeneeded = () => req.result.createObjectStore('items');
          req.onsuccess = () => { req.result.close(); resolve(true); };
          req.onerror = () => resolve(false);
        });
        return true;
      })()`,
    });
    const stRes = await tool("audit", { tabId, browser, mode: "storage" });
    const s = stRes.data ?? {};
    if ((s.localStorage?.count ?? 0) < 2) {
      throw new Error(`Expected localStorage.count >= 2, got: ${JSON.stringify(s.localStorage)}`);
    }
    if (s.localStorage?.entries?.access_token !== "[REDACTED]") {
      throw new Error(`Expected access_token to be [REDACTED], got: ${JSON.stringify(s.localStorage?.entries)}`);
    }
    if (s.localStorage?.entries?.theme !== "dark") {
      throw new Error(`Expected theme === 'dark', got: ${JSON.stringify(s.localStorage?.entries)}`);
    }
    if (!Array.isArray(s.indexedDB) || s.indexedDB.length < 1) {
      throw new Error(`Expected indexedDB.length >= 1, got: ${JSON.stringify(s.indexedDB)}`);
    }
    if (!s.quota || typeof s.quota.quotaBytes !== "number") {
      throw new Error(`Expected quota object, got: ${JSON.stringify(s.quota)}`);
    }
    return {
      localStorageCount: s.localStorage.count,
      accessTokenRedacted: s.localStorage.entries.access_token === "[REDACTED]",
      indexedDbCount: s.indexedDB.length,
      quotaBytes: s.quota.quotaBytes,
    };
  });
} finally {
  if (tabId) {
    await tool("tabs_close", { tabId, browser }).catch(() => {});
  }
  await tool("trace", { action: "clear", browser }).catch(() => {});
  await tool("release", { browser }).catch(() => {});
  ws.close();
  await bridgeInstance.stop().catch(() => {});
  server.close();
}

const passed = rows.filter((r) => r.ok).length;
console.log(`\nSUMMARY: ${passed}/${rows.length} PASS`);
process.exit(passed < rows.length ? 1 : 0);

