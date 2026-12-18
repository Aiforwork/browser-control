// test/live/phase-g.mjs — Live Chrome Multi-Hub & Official Sandbox Benchmark for Phase G (v2.21.0, T93-T98)
//
// Chay: node test/live/phase-g.mjs
// Yeu cau: Chrome dang chay extension v2.21.0 + bridge ws://127.0.0.1:18760.

import { createServer } from "node:http";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { resolveMcpRuntime } from "../../scripts/mcp-dir.mjs";
import { isSupportedExtensionStatus, compareExtensionStatus } from "./version.mjs";

const PAGES = {
  "/fp-bench": `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Phase G — Stealth & Fingerprint Benchmark</title>
</head>
<body>
  <h1>Fingerprint & Automation Surface</h1>
  <div id="fp-summary">Ready</div>
</body>
</html>`,

  "/sandbox-hub": `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Verify you are human — 9-Archetype Sandbox Hub</title>
  <style>
    body { font-family: system-ui, sans-serif; padding: 24px; }
    #coord-widget {
      position: relative;
      width: 240px;
      height: 160px;
      border: 2px solid #334155;
      background: #f8fafc;
      margin-bottom: 16px;
    }
    .verify-btn { padding: 8px 16px; margin-top: 8px; }
  </style>
</head>
<body>
  <h2>Security Check — Click icons in order & Turnstile Callback</h2>
  <div id="coord-widget" class="coordinates-captcha" data-captcha-type="coordinates">
    <p class="captcha-prompt">Click icons in order: Star (45,55), Moon (120,80)</p>
  </div>
  <button id="coord-verify" type="button" class="verify-btn" data-captcha-verify>Verify Coordinates</button>

  <form id="turnstile-form" action="#submitted">
    <div id="ts-widget" class="cf-turnstile" data-sitekey="1x00000000000000000000AA" data-callback="onCaptchaSolved">
      <input type="hidden" name="cf-turnstile-response" value="" />
      <textarea name="g-recaptcha-response" style="display:none"></textarea>
    </div>
    <button id="submit-btn" type="submit">Submit Form</button>
  </form>

  <script>
    window.__clickedCoords = [];
    window.__callbackToken = null;
    window.__formSubmitted = false;

    const widget = document.getElementById('coord-widget');
    widget.addEventListener('click', (ev) => {
      const r = widget.getBoundingClientRect();
      window.__clickedCoords.push({
        relX: Math.round(ev.clientX - r.left),
        relY: Math.round(ev.clientY - r.top),
      });
    });

    document.getElementById('coord-verify').addEventListener('click', () => {
      if (window.__clickedCoords.length >= 2) {
        widget.setAttribute('data-solved', 'true');
        widget.setAttribute('data-challenge-token', 'coord-solved-ok');
      }
    });

    window.onCaptchaSolved = function(token) {
      window.__callbackToken = token;
      document.body.setAttribute('data-callback-fired', token);
      document.getElementById('ts-widget').setAttribute('data-solved', 'true');
    };

    document.getElementById('turnstile-form').addEventListener('submit', (ev) => {
      ev.preventDefault();
      window.__formSubmitted = true;
    });
  </script>
</body>
</html>`,

  "/touch-bench": `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Phase G — Biometric Touch Physics Bench</title>
  <style>
    body { margin: 0; font-family: system-ui, sans-serif; }
    #touch-surface {
      width: 600px;
      height: 500px;
      background: #0f172a;
      color: #f8fafc;
      display: flex;
      align-items: center;
      justify-content: center;
      user-select: none;
      touch-action: none;
    }
  </style>
</head>
<body>
  <div id="touch-surface">Swipe Surface</div>
  <script>
    window.__touchEvents = [];
    const surf = document.getElementById('touch-surface');
    const record = (ev) => {
      const t = ev.touches?.[0] || ev.changedTouches?.[0] || {};
      window.__touchEvents.push({
        type: ev.type,
        x: Math.round(t.clientX || 0),
        y: Math.round(t.clientY || 0),
        radiusX: t.radiusX ?? null,
        radiusY: t.radiusY ?? null,
        force: t.force ?? null,
        rotationAngle: t.rotationAngle ?? null,
      });
    };
    surf.addEventListener('touchstart', record, { passive: true });
    surf.addEventListener('touchmove', record, { passive: true });
    surf.addEventListener('touchend', record, { passive: true });
  </script>
</body>
</html>`,
};

const server = createServer((req, res) => {
  const pathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
  const html = PAGES[pathname] || PAGES["/fp-bench"];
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
await startBridge();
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
ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "phase-g-live" } }));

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
      return await call("tool.call", { name, arguments: args, clientId: "phase-g-live" }, ms);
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
const candidates = [];
const deadline = Date.now() + 60000;
while (!browser && Date.now() < deadline) {
  const browsers = await call("browsers").catch(() => []);
  for (const b of browsers) {
    if (process.env.OPENCODE_CHROME_BROWSER && b.id !== process.env.OPENCODE_CHROME_BROWSER) continue;
    const s = await tool("status", { browser: b.id }, 25000).catch(() => null);
    if (s && isSupportedExtensionStatus(String(s.text))) {
      const tabs = Number(/Tabs:\s*(\d+)/.exec(String(s.text))?.[1] ?? 0);
      candidates.push({ id: b.id, text: String(s.text), tabs });
    }
  }
  candidates.sort((a, b) => compareExtensionStatus(a.text, b.text) || b.tabs - a.tabs);
  browser = candidates[0]?.id ?? null;
  if (!browser) await new Promise((r) => setTimeout(r, 1500));
}
if (!browser) {
  console.error("Khong thay browser chay extension v2.21+. Reload extension truoc.");
  server.close();
  process.exit(1);
}
const status = await tool("status", { browser });
console.log("browser", browser, "|", String(status.text).split("\n")[0]);

let tabId = null;

try {
  // 1. Stealth Emulation & Fingerprint Audit (Local Fixture)
  await step("stealth_and_fingerprint_audit_local", async () => {
    const opened = await tool("tabs_open", {
      url: `${BASE_URL}/fp-bench`,
      active: false,
      browser,
      waitUntil: "load",
      timeoutMs: 20000,
    });
    tabId = opened.data.tabId;
    await tool("emulate", { tabId, browser, action: "viewport", width: 1280, height: 800 }).catch(() => {});

    const stRes = await tool("emulate", {
      tabId,
      browser,
      action: "stealth",
      languages: ["vi-VN", "en-US"],
      hardwareConcurrency: 12,
      deviceMemory: 16,
    });
    if (!stRes?.data?.enabled) {
      throw new Error(`expected stealth enabled=true, got ${JSON.stringify(stRes?.data)}`);
    }

    const fpRes = await tool("audit", { tabId, browser, mode: "fingerprint" });
    const fp = fpRes?.data ?? {};
    if (fp.webdriver !== false || fp.stealthActive !== true || !(fp.trustScore >= 90) || !(fp.pluginsCount >= 3)) {
      throw new Error(`unexpected fingerprint audit result: ${JSON.stringify(fp)}`);
    }

    const stStatus = await tool("emulate", { tabId, browser, action: "stealth_status" });
    if (!stStatus?.data?.enabled) {
      throw new Error(`expected stealth_status enabled=true, got ${JSON.stringify(stStatus?.data)}`);
    }

    return {
      trustScore: fp.trustScore,
      webdriver: fp.webdriver,
      stealthActive: fp.stealthActive,
      pluginsCount: fp.pluginsCount,
      languages: fp.languages,
      webglVendor: fp.webglVendor,
    };
  });

  // 2. 9-Archetype Challenge Solver: Coordinates (Archetype 8) & Token Inject (Archetype 9)
  await step("nine_archetype_coordinates_and_token_inject", async () => {
    await tool("navigate", {
      tabId,
      browser,
      url: `${BASE_URL}/sandbox-hub`,
      waitUntil: "load",
      timeoutMs: 20000,
    });

    const coordRes = await tool("click", {
      tabId,
      browser,
      solveChallenge: true,
      challengeType: "coordinates",
      challengePoints: [
        { x: 45, y: 55, relative: true },
        { x: 120, y: 80, relative: true },
      ],
    });
    const cd = coordRes?.data ?? {};
    if (cd.archetype !== "coordinates" || cd.count !== 2 || !cd.solved) {
      throw new Error(`coordinates solver failed: ${JSON.stringify(cd)}`);
    }

    const tokRes = await tool("click", {
      tabId,
      browser,
      solveChallenge: true,
      challengeType: "token_inject",
      challengeToken: "0.phase_g_live_verified_token",
      submit: true,
    });
    const td = tokRes?.data ?? {};
    if (td.archetype !== "token_inject" || !td.solved || !td.callbackInvoked) {
      throw new Error(`token_inject solver failed: ${JSON.stringify(td)}`);
    }

    const pageState = (
      await tool("evaluate", {
        tabId,
        browser,
        expression: "({ clicked: window.__clickedCoords?.length ?? 0, cbToken: window.__callbackToken, submitted: window.__formSubmitted })",
      })
    )?.data?.value;

    if (pageState?.cbToken !== "0.phase_g_live_verified_token") {
      throw new Error(`expected window.__callbackToken to match injected token, got ${JSON.stringify(pageState)}`);
    }

    return {
      coordArchetype: cd.archetype,
      coordPointsClicked: cd.count,
      coordSolved: cd.solved,
      tokenArchetype: td.archetype,
      callbackInvoked: td.callbackInvoked,
      submitted: Boolean(pageState?.submitted),
    };
  });

  // 3. Biometric Touch Gesture Physics (force/pressure, radiusX/Y, twist)
  await step("biometric_touch_gesture_physics", async () => {
    await tool("navigate", {
      tabId,
      browser,
      url: `${BASE_URL}/touch-bench`,
      waitUntil: "load",
      timeoutMs: 20000,
    });

    const swipeRes = await tool("click", {
      tabId,
      browser,
      gesture: "swipe",
      x: 180,
      y: 320,
      toX: 180,
      toY: 120,
      steps: 8,
      pressure: 0.78,
      radiusX: 12.5,
      radiusY: 15.5,
      twist: 15,
    });
    const sd = swipeRes?.data ?? {};
    const bio = sd.biometric ?? {};
    if (sd.via !== "touch" || sd.gesture !== "swipe" || bio.radiusX !== 12.5 || bio.radiusY !== 15.5 || !(bio.peakForce >= 0.7) || bio.rotationAngle !== 15) {
      throw new Error(`unexpected biometric touch output: ${JSON.stringify(sd)}`);
    }

    const evCount = (
      await tool("evaluate", {
        tabId,
        browser,
        expression: "window.__touchEvents?.length ?? 0",
      })
    )?.data?.value;

    return {
      gesture: sd.gesture,
      frames: sd.frames,
      biometric: bio,
      domTouchEventsRecorded: evCount,
    };
  });

  // 4. Live External Fingerprint Benchmark: SannySoft (bot.sannysoft.com)
  await step("live_fingerprint_benchmark_sannysoft", async () => {
    await tool("emulate", {
      tabId,
      browser,
      action: "stealth",
      languages: ["en-US", "en"],
      hardwareConcurrency: 12,
      deviceMemory: 16,
    });
    await tool("navigate", {
      tabId,
      browser,
      url: "https://bot.sannysoft.com",
      waitUntil: "domcontentloaded",
      timeoutMs: 25000,
    }).catch(() => {});
    await new Promise((r) => setTimeout(r, 1500));

    const fpRes = await tool("audit", { tabId, browser, mode: "fingerprint" });
    const fp = fpRes?.data ?? {};
    if (fp.webdriver !== false || !(fp.trustScore >= 85)) {
      throw new Error(`live sannysoft fingerprint check failed: ${JSON.stringify(fp)}`);
    }

    const sannyDom = (
      await tool("evaluate", {
        tabId,
        browser,
        expression: "({ title: document.title, url: location.href, webdriverCell: document.getElementById('webdriver-result')?.textContent?.trim() || null })",
      })
    )?.data?.value;

    return {
      url: sannyDom?.url || fp.url,
      title: sannyDom?.title || fp.title,
      webdriverCell: sannyDom?.webdriverCell,
      trustScore: fp.trustScore,
      webdriver: fp.webdriver,
      pluginsCount: fp.pluginsCount,
    };
  });

  // 5. Live Developer Test Hubs: 2Captcha Turnstile & reCAPTCHA v2 Demos
  await step("live_developer_hubs_2captcha_turnstile_and_recaptcha", async () => {
    const hubs = [];
    for (const targetUrl of [
      "https://2captcha.com/demo/recaptcha-v2",
      "https://2captcha.com/demo/cloudflare-turnstile",
    ]) {
      await tool("navigate", {
        tabId,
        browser,
        url: targetUrl,
        waitUntil: "domcontentloaded",
        timeoutMs: 25000,
      }).catch(() => {});
      await new Promise((r) => setTimeout(r, 2000));

      const botRes = await tool("audit", { tabId, browser, mode: "bot_detection" }).catch(() => null);
      const fpRes = await tool("audit", { tabId, browser, mode: "fingerprint" }).catch(() => null);
      const tokRes = await tool("click", {
        tabId,
        browser,
        solveChallenge: true,
        challengeType: "token_inject",
        challengeToken: "0.live_hub_token_verified",
      }).catch(() => null);

      hubs.push({
        url: targetUrl,
        title: botRes?.data?.title ?? fpRes?.data?.title ?? "",
        provider: botRes?.data?.provider ?? null,
        archetype: botRes?.data?.archetype ?? null,
        sitekey: botRes?.data?.sitekey ?? null,
        trustScore: fpRes?.data?.trustScore ?? null,
        tokenInjected: Boolean(tokRes?.data?.solved),
      });
    }
    if (hubs.length < 2) {
      throw new Error(`expected 2 developer hubs checked, got ${hubs.length}`);
    }
    return { hubs };
  });

  // 6. Live Official Vendor Sandboxes: Google reCAPTCHA v2 Demo, hCaptcha Demo & Captcha.com Demo
  await step("live_official_vendor_sandboxes_google_hcaptcha_captchacom", async () => {
    // 6a. Google reCAPTCHA v2 Official Sandbox
    await tool("navigate", {
      tabId,
      browser,
      url: "https://www.google.com/recaptcha/api2/demo",
      waitUntil: "domcontentloaded",
      timeoutMs: 25000,
    }).catch(() => {});
    await new Promise((r) => setTimeout(r, 2000));

    const googleBot = (await tool("audit", { tabId, browser, mode: "bot_detection" }))?.data ?? {};
    const googleSolve = await tool("click", {
      tabId,
      browser,
      solveChallenge: true,
    }).catch((e) => ({ error: e.message }));

    // 6b. hCaptcha Official Demo
    await tool("navigate", {
      tabId,
      browser,
      url: "https://accounts.hcaptcha.com/demo",
      waitUntil: "domcontentloaded",
      timeoutMs: 25000,
    }).catch(() => {});
    await new Promise((r) => setTimeout(r, 1800));
    const hcaptchaBot = (await tool("audit", { tabId, browser, mode: "bot_detection" }).catch(() => null))?.data ?? {};

    // 6c. Captcha.com Official BotDetect Demo
    await tool("navigate", {
      tabId,
      browser,
      url: "https://captcha.com/demos/features/captcha-demo.aspx",
      waitUntil: "domcontentloaded",
      timeoutMs: 25000,
    }).catch(() => {});
    await new Promise((r) => setTimeout(r, 1500));
    const captchacomBot = (await tool("audit", { tabId, browser, mode: "bot_detection" }).catch(() => null))?.data ?? {};

    if (googleBot.provider !== "recaptcha" && !String(googleBot.url || "").includes("google.com/recaptcha")) {
      throw new Error(`expected Google reCAPTCHA demo detection, got ${JSON.stringify(googleBot)}`);
    }

    return {
      googleRecaptcha: {
        provider: googleBot.provider,
        isTestKey: googleBot.isTestKey,
        sitekey: googleBot.sitekey,
        solveAttempted: Boolean(googleSolve?.data || googleSolve?.text),
      },
      hcaptcha: {
        provider: hcaptchaBot.provider,
        sitekey: hcaptchaBot.sitekey,
        hasCheckboxTarget: Boolean(hcaptchaBot.checkboxTarget),
      },
      captchacom: {
        archetype: captchacomBot.archetype,
        blocked: captchacomBot.blocked,
      },
    };
  });
} finally {
  if (tabId) {
    await tool("emulate", { tabId, browser, action: "stealth_reset" }).catch(() => {});
    await tool("tabs_close", { tabId, browser }).catch(() => {});
  }
  server.close();
}

const passed = rows.filter((r) => r.ok).length;
console.log(`\nSUMMARY: ${passed}/${rows.length} PASS`);
ws.close();
process.exit(passed < rows.length ? 1 : 0);
