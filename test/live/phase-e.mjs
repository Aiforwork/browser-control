// test/live/phase-e.mjs — Phase E (v2.19.0) Live Chrome E2E Verification Suite
// Verifies T81 (B-17 Fuzzy Selector Suggestions & screenshotOnError),
// T82 & T83 (5-Archetype solveChallenge: Overlay, Slider, Press-and-Hold, Visual Grid),
// and T84 (Set-of-Mark screenshot { annotate: true } & autoScreenshot: true).

import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createServer } from "node:http";
import { resolveMcpRuntime } from "../../scripts/mcp-dir.mjs";
import { isSupportedExtensionStatus, compareExtensionStatus } from "./version.mjs";

function buildFixtureHtml(mode = "main") {
  if (mode === "slider") {
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Verify you are human — Slider Challenge QA</title>
  <style>
    body { font-family: system-ui, sans-serif; padding: 32px; background: #0f172a; color: #f8fafc; }
    .nc_scale { width: 280px; height: 42px; background: #1e293b; border: 1px solid #475569; border-radius: 8px; position: relative; user-select: none; }
    .slider-btn { width: 44px; height: 40px; background: #0284c7; color: #fff; border-radius: 6px; display: flex; align-items: center; justify-content: center; font-weight: 700; position: absolute; left: 0; top: 0; cursor: grab; }
  </style>
</head>
<body>
  <h1>Verify you are human</h1>
  <div class="nc_scale" id="slider-track">
    <div class="slider-btn" id="slider-handle">&gt;&gt;</div>
  </div>
  <input type="hidden" id="ch-token" data-challenge-token="" value="" />
  <script>
    window.__sliderMoves = 0;
    let dragging = false;
    let startX = 0;
    const handle = document.getElementById("slider-handle");
    const tok = document.getElementById("ch-token");
    window.addEventListener("mousedown", (e) => {
      dragging = true;
      startX = e.clientX;
    });
    window.addEventListener("mousemove", (e) => {
      if (!dragging) return;
      window.__sliderMoves++;
      const dx = Math.max(0, Math.min(236, e.clientX - startX));
      handle.style.left = dx + "px";
      if (dx >= 150) {
        tok.value = "slider-qa-token-verified";
        tok.setAttribute("data-challenge-token", "slider-qa-token-verified");
        document.body.setAttribute("data-solved", "true");
      }
    });
    window.addEventListener("mouseup", () => {
      dragging = false;
    });
  </script>
</body>
</html>`;
  }

  if (mode === "hold") {
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Verify you are human — Press & Hold QA</title>
  <style>
    body { font-family: system-ui, sans-serif; padding: 32px; background: #0f172a; color: #f8fafc; }
    #px-captcha { width: 220px; height: 52px; border-radius: 8px; border: 2px solid #38bdf8; background: #1e293b; color: #f8fafc; display: flex; align-items: center; justify-content: center; font-weight: 700; user-select: none; cursor: pointer; }
  </style>
</head>
<body>
  <h1>Press &amp; Hold to Confirm Human</h1>
  <div id="px-captcha" data-captcha-type="press_and_hold">Press &amp; Hold</div>
  <input type="hidden" id="hold-token" data-challenge-token="" value="" />
  <script>
    window.__holdDown = false;
    window.__holdTremors = 0;
    window.__holdUp = false;
    let timer = null;
    const el = document.getElementById("px-captcha");
    const tok = document.getElementById("hold-token");
    el.addEventListener("mousedown", () => {
      window.__holdDown = true;
      timer = setTimeout(() => {
        tok.value = "px-hold-token-verified";
        tok.setAttribute("data-challenge-token", "px-hold-token-verified");
        document.body.setAttribute("data-solved", "true");
        el.textContent = "Verified";
      }, 380);
    });
    window.addEventListener("mousemove", () => {
      if (window.__holdDown) window.__holdTremors++;
    });
    window.addEventListener("mouseup", () => {
      if (window.__holdDown) window.__holdUp = true;
      if (timer) clearTimeout(timer);
    });
  </script>
</body>
</html>`;
  }

  if (mode === "grid") {
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Verify you are human — Visual Grid QA</title>
  <style>
    body { font-family: system-ui, sans-serif; padding: 32px; background: #0f172a; color: #f8fafc; }
    .challenge-grid { width: 270px; background: #1e293b; border: 1px solid #475569; border-radius: 8px; padding: 12px; }
    .prompt-text { font-weight: 700; margin-bottom: 10px; }
    .tiles { display: grid; grid-template-columns: repeat(3, 80px); gap: 8px; margin-bottom: 12px; }
    .challenge-tile { width: 80px; height: 80px; background: #334155; border: 2px solid transparent; border-radius: 6px; display: flex; align-items: center; justify-content: center; cursor: pointer; font-weight: 600; }
    .challenge-tile.selected { border-color: #38bdf8; background: #0284c7; }
    #recaptcha-verify-button { padding: 8px 18px; border-radius: 6px; border: 0; background: #22c55e; color: #fff; font-weight: 700; cursor: pointer; }
  </style>
</head>
<body>
  <div class="challenge-grid" data-captcha-type="grid" data-captcha-prompt="Select all squares with traffic lights">
    <div class="prompt-text">Select all squares with traffic lights</div>
    <div class="tiles">
      <div class="challenge-tile" data-tile-index="0">0</div>
      <div class="challenge-tile" data-tile-index="1">1</div>
      <div class="challenge-tile" data-tile-index="2">2</div>
      <div class="challenge-tile" data-tile-index="3">3</div>
      <div class="challenge-tile" data-tile-index="4">4</div>
      <div class="challenge-tile" data-tile-index="5">5</div>
      <div class="challenge-tile" data-tile-index="6">6</div>
      <div class="challenge-tile" data-tile-index="7">7</div>
      <div class="challenge-tile" data-tile-index="8">8</div>
    </div>
    <button id="recaptcha-verify-button" type="button">Verify</button>
  </div>
  <input type="hidden" id="grid-token" data-challenge-token="" value="" />
  <script>
    window.__selectedTiles = [];
    document.querySelectorAll(".challenge-tile").forEach((t) => {
      t.addEventListener("click", () => {
        const idx = Number(t.getAttribute("data-tile-index"));
        if (!window.__selectedTiles.includes(idx)) window.__selectedTiles.push(idx);
        t.classList.add("selected");
      });
    });
    document.getElementById("recaptcha-verify-button").addEventListener("click", () => {
      const s = window.__selectedTiles.slice().sort().join(",");
      if (s === "0,4,8") {
        const tok = document.getElementById("grid-token");
        tok.value = "grid-qa-token-verified";
        tok.setAttribute("data-challenge-token", "grid-qa-token-verified");
        document.body.setAttribute("data-solved", "true");
      }
    });
  </script>
</body>
</html>`;
  }

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Phase E v2.19.0 — Fuzzy Suggestions, Overlay & Set-of-Mark QA</title>
  <style>
    body { font-family: system-ui, sans-serif; padding: 28px; background: #0f172a; color: #f8fafc; }
    .cookie-banner { position: fixed; bottom: 20px; left: 20px; right: 20px; padding: 16px; background: #1e293b; border: 1px solid #38bdf8; border-radius: 8px; display: flex; justify-content: space-between; align-items: center; z-index: 100; }
    button { padding: 10px 18px; border-radius: 6px; border: 0; background: #0284c7; color: #fff; font-weight: 600; cursor: pointer; }
    input { padding: 10px 14px; border-radius: 6px; border: 1px solid #475569; background: #1e293b; color: #fff; }
  </style>
</head>
<body>
  <h1>Checkout — Phase E QA</h1>
  <div style="display:flex; gap:16px; align-items:center;">
    <input id="customer-email" type="email" placeholder="customer@example.com" />
    <button id="submit-order" data-testid="btn-submit-order" type="button" onclick="window.__orderSubmitted = true">Submit Order</button>
  </div>
  <div class="cookie-banner" id="cookie-banner">
    <span>We use cookies to improve QA reliability.</span>
    <button id="onetrust-accept-btn-handler" type="button" onclick="document.getElementById('cookie-banner').remove()">Accept All Cookies</button>
  </div>
</body>
</html>`;
}

const server = createServer((req, res) => {
  const url = new URL(req.url || "/", "http://localhost");
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", connection: "close" });
  if (url.pathname === "/slider") {
    res.end(buildFixtureHtml("slider"));
  } else if (url.pathname === "/hold") {
    res.end(buildFixtureHtml("hold"));
  } else if (url.pathname === "/grid") {
    res.end(buildFixtureHtml("grid"));
  } else {
    res.end(buildFixtureHtml("main"));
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
        err.details = m.error.data?.details ?? null;
        err.data = m.error.data ?? null;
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
ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "phase-e-live" } }));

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

const tool = (name, args = {}, ms = 60000) => call("tool.call", { name, arguments: args, clientId: "phase-e-live" }, ms);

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
  console.error("Khong thay browser chay extension v2.19+. Reload extension truoc.");
  server.close();
  process.exit(1);
}
const status = await tool("status", { browser });
console.log("browser", browser, "|", String(status.text).split("\n")[0]);

let tabId = null;

try {
  // 1. T81 / B-17 — Fuzzy Selector Suggestions & screenshotOnError: true
  await step("fuzzy_selector_suggestions_and_screenshot_on_error", async () => {
    const opened = await tool("tabs_open", { url: `${BASE_URL}/`, active: true, browser, waitUntil: "load", timeoutMs: 20000 });
    tabId = opened.data.tabId;

    let caught = null;
    try {
      await tool("click", { tabId, selector: "#submit-ordr", screenshotOnError: true, browser });
    } catch (e) {
      caught = e;
    }
    const code = caught?.code || (/E_[A-Z_]+/.exec(caught?.message ?? "")?.[0] ?? null);
    if (!caught || code !== "E_REF_NOT_FOUND") {
      throw new Error(`expected E_REF_NOT_FOUND, got: ${caught ? code || caught.message : "no error"}`);
    }
    const suggestions =
      caught.details?.suggestions ??
      (/\(goi y:\s*([^)]+)\)/.exec(caught.message)?.[1]?.split(/\s*,\s*/) ?? []);
    const shotBytes =
      caught.details?.screenshot?.bytes ??
      Number(/\[screenshotOnError=(\d+)B\]/.exec(caught.message)?.[1] ?? 0);
    if (!suggestions.includes("#submit-order")) {
      throw new Error(`expected suggestions to include #submit-order, got: ${JSON.stringify(suggestions)} (msg=${caught.message})`);
    }
    if (!(shotBytes > 100)) {
      throw new Error(`expected screenshotOnError bytes > 100, got: ${shotBytes} (msg=${caught.message})`);
    }
    return {
      code,
      suggestions,
      screenshotBytes: shotBytes,
    };
  });

  // 2. T82 & T83 — 5-Archetype Complex solveChallenge (Overlay, Slider, Press-and-Hold, Visual Grid)
  await step("five_archetype_solve_challenge", async () => {
    // 2a. Overlay dismissal
    const overlayRes = await tool("click", { tabId, dismissOverlays: true, browser });
    const bannerGone = (
      await tool("evaluate", { tabId, browser, expression: "document.getElementById('cookie-banner') === null" })
    )?.data?.value;
    if (overlayRes.data?.archetype !== "overlay" || !(overlayRes.data?.dismissedCount >= 1) || !bannerGone) {
      throw new Error(`overlay dismissal failed: ${JSON.stringify(overlayRes.data)} bannerGone=${bannerGone}`);
    }

    // 2b. Slider challenge
    await tool("navigate", { tabId, url: `${BASE_URL}/slider`, waitUntil: "load", browser });
    const sliderRes = await tool("click", { tabId, solveChallenge: true, challengeType: "slider", browser });
    if (sliderRes.data?.archetype !== "slider" || !(sliderRes.data?.steps >= 18) || sliderRes.data?.solved !== true) {
      throw new Error(`slider solveChallenge failed: ${JSON.stringify(sliderRes.data)}`);
    }

    // 2c. Press-and-Hold challenge
    await tool("navigate", { tabId, url: `${BASE_URL}/hold`, waitUntil: "load", browser });
    const holdRes = await tool("click", { tabId, solveChallenge: true, challengeType: "press_and_hold", holdMs: 600, browser });
    const holdPage = (
      await tool("evaluate", {
        tabId,
        browser,
        expression: "({ down: window.__holdDown, tremors: window.__holdTremors, up: window.__holdUp })",
      })
    )?.data?.value ?? {};
    if (
      holdRes.data?.archetype !== "press_and_hold" ||
      !(holdRes.data?.heldMs >= 400) ||
      holdRes.data?.solved !== true ||
      !holdPage.down ||
      !(holdPage.tremors >= 2) ||
      !holdPage.up
    ) {
      throw new Error(`press_and_hold solveChallenge failed: res=${JSON.stringify(holdRes.data)} page=${JSON.stringify(holdPage)}`);
    }

    // 2d. Visual Grid challenge (Stage 1 inspect + Stage 2 click tiles + Verify)
    await tool("navigate", { tabId, url: `${BASE_URL}/grid`, waitUntil: "load", browser });
    const gridInspect = await tool("click", { tabId, solveChallenge: true, challengeType: "visual_grid", browser });
    if (
      gridInspect.data?.archetype !== "visual_grid" ||
      gridInspect.data?.requiresVisualSelection !== true ||
      !String(gridInspect.data?.promptText || "").includes("traffic lights") ||
      gridInspect.data?.tiles?.length !== 9
    ) {
      throw new Error(`visual_grid stage 1 failed: ${JSON.stringify(gridInspect.data)}`);
    }

    const gridSolve = await tool("click", {
      tabId,
      solveChallenge: true,
      challengeType: "visual_grid",
      challengeTiles: [0, 4, 8],
      browser,
    });
    if (
      gridSolve.data?.archetype !== "visual_grid" ||
      gridSolve.data?.solved !== true ||
      JSON.stringify(gridSolve.data?.clickedTiles) !== "[0,4,8]"
    ) {
      throw new Error(`visual_grid stage 2 failed: ${JSON.stringify(gridSolve.data)}`);
    }

    return {
      overlayDismissed: overlayRes.data.dismissedCount,
      sliderSteps: sliderRes.data.steps,
      holdMs: holdRes.data.heldMs,
      holdTremors: holdPage.tremors,
      gridTiles: gridInspect.data.tiles.length,
      gridClicked: gridSolve.data.clickedTiles,
    };
  });

  // 3. T84 — Set-of-Mark screenshot { annotate: true } & autoScreenshot: true
  await step("set_of_mark_annotated_screenshot_and_auto_screenshot", async () => {
    await tool("navigate", { tabId, url: `${BASE_URL}/`, waitUntil: "load", browser });
    const somRes = await tool("screenshot", { tabId, annotate: true, browser });
    const overlayAfter = (
      await tool("evaluate", { tabId, browser, expression: "document.getElementById('__oc_som_overlay__')" })
    )?.data?.value;
    if (
      !(somRes.data?.annotatedCount > 0) ||
      !Array.isArray(somRes.data?.annotations) ||
      somRes.data.annotations.length !== somRes.data.annotatedCount ||
      !(somRes.data?.base64?.length > 100) ||
      overlayAfter !== null
    ) {
      throw new Error(
        `Set-of-Mark screenshot failed: annotatedCount=${somRes.data?.annotatedCount} overlayAfter=${overlayAfter}`,
      );
    }

    const autoClick = await tool("click", { tabId, selector: "#submit-order", autoScreenshot: true, browser });
    if (!(autoClick.data?.screenshot?.base64?.length > 100)) {
      throw new Error(`autoScreenshot on click failed: ${JSON.stringify(autoClick.data?.screenshot)}`);
    }

    return {
      annotatedCount: somRes.data.annotatedCount,
      firstMark: somRes.data.annotations[0]?.selector ?? null,
      overlayCleanedUp: overlayAfter === null,
      autoScreenshotBytes: autoClick.data.screenshot.bytes,
    };
  });
} finally {
  if (tabId) await tool("tabs_close", { tabId, browser }).catch(() => {});
  await tool("trace", { action: "clear", browser }).catch(() => {});
  await tool("release", { browser }).catch(() => {});
  ws.close();
  server.close();
}

const pass = rows.filter((r) => r.ok).length;
console.log(`\nSUMMARY: ${pass}/${rows.length} PASS`);
process.exit(pass === rows.length ? 0 : 1);
