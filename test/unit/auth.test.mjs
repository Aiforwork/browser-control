import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";
import { TabLeases } from "../../lib/leases.js";

test("T75 & T77: emulate (touch), audit (bot_detection, auth_state, performance), click solveChallenge, and wait_for challengeResolved", async () => {
  createChromeMock({
    tabs: [
      { id: 1, title: "Turnstile QA", url: "https://staging.example.com/login", active: true, windowId: 10 },
      { id: 2, title: "Google OAuth", url: "https://accounts.google.com/o/oauth2/v2/auth", active: false, windowId: 10 },
    ],
  });

  let challengeSolved = false;
  const cdpCalls = [];
  const cdp = new FakeCdp((tabId, method, params) => {
    cdpCalls.push({ method, params });
    if (method === "Performance.getMetrics") {
      return {
        metrics: [
          { name: "Nodes", value: 420 },
          { name: "JSHeapUsedSize", value: 18 * 1024 * 1024 },
          { name: "JSHeapTotalSize", value: 32 * 1024 * 1024 },
          { name: "LayoutCount", value: 12 },
          { name: "RecalcStyleCount", value: 18 },
          { name: "TaskDuration", value: 0.14 },
        ],
      };
    }
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      if (expr.includes("el.click()")) {
        challengeSolved = true;
        return { result: { value: true } };
      }
      if (expr.includes("TEST_KEYS")) {
        return {
          result: {
            value: {
              mode: "bot_detection",
              blocked: !challengeSolved,
              reason: challengeSolved ? null : "challenge_loop",
              provider: "cloudflare",
              sitekey: "1x00000000000000000000AA",
              isTestKey: true,
              widgetBox: { x: 100, y: 200, width: 300, height: 65 },
              checkboxTarget: { x: 128, y: 232, w: 24, h: 24, selector: "#cf-turnstile-checkbox" },
              tokenPresent: challengeSolved,
              recommendedAction: challengeSolved ? "none" : "solve_challenge",
              evidence: ["cloudflare_challenge"],
              url: "https://staging.example.com/login",
              title: "Turnstile QA",
            },
          },
        };
      }
      if (expr.includes("mode: 'auth_state'")) {
        return {
          result: {
            value: {
              mode: "auth_state",
              state: "mfa_totp",
              provider: "google",
              fields: {
                usernameSelector: "#email",
                passwordSelector: null,
                otpSelector: "input[name=\"totp\"]",
                submitSelector: "button[type=\"submit\"]",
                ssoButtons: [{ text: "Continue with Google", selector: "#sso-google" }],
              },
              url: "https://staging.example.com/login",
              title: "Turnstile QA",
            },
          },
        };
      }
      if (expr.includes("largest-contentful-paint")) {
        return {
          result: {
            value: {
              url: "https://staging.example.com/login",
              title: "Turnstile QA",
              domNodes: 420,
              ttfbMs: 210,
              fcpMs: 640,
              lcpMs: 1120,
              cls: 0.02,
              domContentLoadedMs: 780,
              loadMs: 1250,
              resourceCount: 14,
              slowResources: [{ url: "https://staging.example.com/bundle.js", durationMs: 620, initiatorType: "script" }],
            },
          },
        };
      }
    }
    return {};
  });

  const store = new SnapshotStore();
  const leases = new TabLeases();
  registerTools({}, cdp, { store, leases, getConfig: () => ({ allowRawCdp: true }) });
  const call = (name, args) => TOOLS.get(name)(args);

  // 1. Bot detection before solving
  const botBefore = await call("audit", { tabId: 1, mode: "bot_detection" });
  assert.equal(botBefore.data.blocked, true);
  assert.equal(botBefore.data.isTestKey, true);
  assert.equal(botBefore.data.recommendedAction, "solve_challenge");

  // 2. Click solveChallenge
  const solveRes = await call("click", { tabId: 1, solveChallenge: true });
  assert.equal(solveRes.data.via, "challenge");
  assert.equal(solveRes.data.solved, true);
  assert.equal(solveRes.data.isTestKey, true);

  // 3. wait_for challengeResolved (HITL handoff marks tab as handoff)
  const waitRes = await call("wait_for", { tabId: 1, challengeResolved: true });
  assert.equal(waitRes.data.value.challengeResolved, true);
  assert.equal(waitRes.data.value.handoff, true);
  const activeLeases = leases.list();
  assert.equal(activeLeases.find((l) => l.tabId === 1)?.mark, "handoff");

  // 4. Auth state + OAuth popup discovery
  const authRes = await call("audit", { tabId: 1, mode: "auth_state" });
  assert.equal(authRes.data.state, "mfa_totp");
  assert.equal(authRes.data.provider, "google");
  assert.equal(authRes.data.oauthPopups.length, 1);
  assert.equal(authRes.data.oauthPopups[0].tabId, 2);

  // 5. Removed 2FA / virtual WebAuthn actions are rejected cleanly
  for (const removedAction of ["totp", "totp_fill", "extract_otp", "webauthn_enable", "webauthn_status"]) {
    await assert.rejects(() => call("emulate", { tabId: 1, action: removedAction }), /action:/);
  }

  // 6. Performance & Web Vitals Audit with budget check
  const perfRes = await call("audit", {
    tabId: 1,
    mode: "performance",
    budgets: { maxFcpMs: 500, maxCls: 0.1 },
  });
  assert.equal(perfRes.data.mode, "performance");
  assert.equal(perfRes.data.score, 100);
  assert.equal(perfRes.data.vitals.fcpMs, 640);
  assert.equal(perfRes.data.violations.length, 1);
  assert.equal(perfRes.data.violations[0].metric, "fcpMs");
});

test("T81 & T83 & T84: 5-archetype solveChallenge (slider, press_and_hold, visual_grid, overlay), Set-of-Mark annotate, autoScreenshot, screenshotOnError, and fuzzy selector suggestions", async () => {
  createChromeMock({
    tabs: [{ id: 1, title: "Challenge Suite", url: "https://staging.example.com/challenge", active: true, windowId: 10 }],
  });

  let currentMode = "slider";
  let tokenReady = false;
  let somInjected = false;
  let somRemoved = false;

  const cdp = new FakeCdp((tabId, method, params) => {
    if (method === "Page.captureScreenshot") {
      return { data: Buffer.from("fake-image-bytes").toString("base64") };
    }
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      if (expr.includes("__oc_som_overlay__") && expr.includes("createElement")) {
        somInjected = true;
        return {
          result: {
            value: [
              { mark: 1, ref: "e1002", tag: "button", role: "button", name: "Submit", selector: "#login-submit", x: 120, y: 80, w: 90, h: 36 },
              { mark: 2, ref: null, tag: "input", role: "input", name: "Email", selector: "#user-email", x: 120, y: 40, w: 180, h: 32 },
            ],
          },
        };
      }
      if (expr.includes("__oc_som_overlay__") && expr.includes("remove()")) {
        somRemoved = true;
        return { result: { value: true } };
      }
      if (expr.includes("document.querySelector(\"#login-submt\")")) {
        return { result: { subtype: "null", value: null } };
      }
      if (expr.includes("cand.slice(0, 5)")) {
        return { result: { value: ["#login-submit", "button.btn-login"] } };
      }
      if (expr.includes("TEST_KEYS")) {
        if (currentMode === "slider") {
          return {
            result: {
              value: {
                mode: "bot_detection",
                blocked: !tokenReady,
                provider: "slider",
                archetype: "slider",
                sliderTarget: { x: 100, y: 220, w: 40, h: 40, dragDistance: 210, selector: ".slider-btn" },
                tokenPresent: tokenReady,
              },
            },
          };
        }
        if (currentMode === "press_and_hold") {
          return {
            result: {
              value: {
                mode: "bot_detection",
                blocked: !tokenReady,
                provider: "perimeterx",
                archetype: "press_and_hold",
                holdTarget: { x: 180, y: 260, w: 160, h: 48, selector: "#px-captcha" },
                tokenPresent: tokenReady,
              },
            },
          };
        }
        if (currentMode === "visual_grid") {
          return {
            result: {
              value: {
                mode: "bot_detection",
                blocked: !tokenReady,
                provider: "visual_grid",
                archetype: "visual_grid",
                gridTarget: {
                  promptText: "Select all traffic lights",
                  tiles: [
                    { index: 0, x: 110, y: 310, w: 80, h: 80, selector: '[data-tile-index="0"]' },
                    { index: 1, x: 200, y: 310, w: 80, h: 80, selector: '[data-tile-index="1"]' },
                    { index: 2, x: 290, y: 310, w: 80, h: 80, selector: '[data-tile-index="2"]' },
                  ],
                  verifyButton: { x: 250, y: 420, w: 90, h: 36, selector: "#recaptcha-verify-button" },
                },
                tokenPresent: tokenReady,
              },
            },
          };
        }
        if (currentMode === "overlay") {
          return {
            result: {
              value: {
                mode: "bot_detection",
                blocked: false,
                provider: null,
                archetype: "overlay",
                overlayTargets: [
                  { x: 400, y: 520, w: 120, h: 40, selector: "#onetrust-accept-btn-handler" },
                ],
                tokenPresent: false,
              },
            },
          };
        }
      }
      return { result: { value: true } };
    }
    if (method === "Input.dispatchMouseEvent" && params.type === "mouseReleased") {
      if (currentMode === "slider" || currentMode === "press_and_hold") tokenReady = true;
    }
    if (method === "Input.dispatchMouseEvent" && params.type === "mouseMoved" && currentMode === "press_and_hold") {
      tokenReady = true;
    }
    return {};
  });

  const store = new SnapshotStore();
  registerTools({}, cdp, { store, getConfig: () => ({ allowRawCdp: true }) });
  const call = (name, args) => TOOLS.get(name)(args);

  // 1. Slider archetype
  tokenReady = false;
  currentMode = "slider";
  const sliderRes = await call("click", { tabId: 1, solveChallenge: true, challengeType: "slider" });
  assert.equal(sliderRes.data.via, "challenge");
  assert.equal(sliderRes.data.archetype, "slider");
  assert.equal(sliderRes.data.solved, true);
  assert.equal(sliderRes.data.dragDistance, 210);
  assert.ok(sliderRes.data.steps >= 18);

  // 2. Press-and-hold archetype
  tokenReady = false;
  currentMode = "press_and_hold";
  const holdRes = await call("click", { tabId: 1, solveChallenge: true, challengeType: "press_and_hold", holdMs: 400 });
  assert.equal(holdRes.data.via, "challenge");
  assert.equal(holdRes.data.archetype, "press_and_hold");
  assert.equal(holdRes.data.solved, true);
  assert.ok(holdRes.data.heldMs >= 90);

  // 3. Visual grid archetype (inspect first, then click selected tiles)
  tokenReady = false;
  currentMode = "visual_grid";
  const gridInspect = await call("click", { tabId: 1, solveChallenge: true, challengeType: "visual_grid" });
  assert.equal(gridInspect.data.archetype, "visual_grid");
  assert.equal(gridInspect.data.requiresVisualSelection, true);
  assert.equal(gridInspect.data.promptText, "Select all traffic lights");
  assert.equal(gridInspect.data.tiles.length, 3);

  tokenReady = true;
  const gridSolve = await call("click", {
    tabId: 1,
    solveChallenge: true,
    challengeType: "visual_grid",
    challengeTiles: [0, 2],
    autoScreenshot: true,
  });
  assert.equal(gridSolve.data.archetype, "visual_grid");
  assert.deepEqual(gridSolve.data.clickedTiles, [0, 2]);
  assert.equal(gridSolve.data.solved, true);
  assert.ok(gridSolve.data.screenshot?.base64, "autoScreenshot attaches JPEG base64");

  // 4. Overlay / cookie banner dismissal
  currentMode = "overlay";
  const overlayRes = await call("click", { tabId: 1, dismissOverlays: true });
  assert.equal(overlayRes.data.archetype, "overlay");
  assert.equal(overlayRes.data.dismissedCount, 1);
  assert.deepEqual(overlayRes.data.dismissedSelectors, ["#onetrust-accept-btn-handler"]);

  // 5. Set-of-Mark screenshot { annotate: true }
  const somShot = await call("screenshot", { tabId: 1, annotate: true, redactSensitive: false });
  assert.equal(somInjected, true);
  assert.equal(somRemoved, true, "overlay removed in finally");
  assert.equal(somShot.data.annotatedCount, 2);
  assert.equal(somShot.data.annotations[0].selector, "#login-submit");

  // 6. Fuzzy selector suggestions + screenshotOnError on E_REF_NOT_FOUND
  await assert.rejects(
    () => call("click", { tabId: 1, selector: "#login-submt", screenshotOnError: true }),
    (err) => {
      assert.equal(err.code, "E_REF_NOT_FOUND");
      assert.deepEqual(err.details.suggestions, ["#login-submit", "button.btn-login"]);
      assert.match(err.hint, /Goi y selector gan dung: #login-submit, button\.btn-login/);
      assert.ok(err.details.screenshot?.base64, "screenshotOnError attaches diagnostic screenshot");
      return true;
    },
  );
});

test("T89 & T90 & T91: rotate & text_captcha archetypes and storage audit", async () => {
  // Full CDP integration for rotate & text_captcha, and audit storage
  createChromeMock({
    tabs: [
      { id: 1, title: "MFA Portal", url: "https://auth.example.com/mfa", active: true, windowId: 10 },
    ],
  });

  let currentChallenge = "rotate";
  let challengeSolved = false;

  const cdp = new FakeCdp((tabId, method, params) => {
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      if (expr.includes("readBag")) {
        return {
          result: {
            value: {
              url: "https://auth.example.com/mfa",
              localStorage: {
                count: 2,
                bytes: 180,
                keys: ["theme", "access_token"],
                entries: { theme: "dark", access_token: "[REDACTED]" },
              },
              sessionStorage: {
                count: 1,
                bytes: 95,
                keys: ["session_jwt"],
                entries: { session_jwt: "[REDACTED]" },
              },
              indexedDB: [{ name: "auth-cache-db", version: 3 }],
              serviceWorkers: [{ scope: "https://auth.example.com/", scriptURL: "https://auth.example.com/sw.js", state: "activated" }],
              caches: ["pwa-static-v2"],
              quota: { usageBytes: 204800, quotaBytes: 104857600, usagePercent: 0.2 },
            },
          },
        };
      }
      if (expr.includes("TEST_KEYS")) {
        if (currentChallenge === "rotate") {
          return {
            result: {
              value: {
                mode: "bot_detection",
                blocked: !challengeSolved,
                provider: "arkose_rotate",
                archetype: "rotate",
                rotateTarget: {
                  currentAngle: 45,
                  targetAngle: 180,
                  stepDeg: 45,
                  rightButton: { x: 240, y: 300, w: 36, h: 36, selector: ".rotate-right" },
                  leftButton: { x: 160, y: 300, w: 36, h: 36, selector: ".rotate-left" },
                  sliderSelector: null,
                  verifyButton: { x: 200, y: 360, w: 90, h: 36, selector: ".rotate-verify" },
                },
                tokenPresent: challengeSolved,
              },
            },
          };
        }
        if (currentChallenge === "text_captcha") {
          return {
            result: {
              value: {
                mode: "bot_detection",
                blocked: !challengeSolved,
                provider: "text_captcha",
                archetype: "text_captcha",
                textTarget: {
                  promptText: "Solve to continue: 14 + 5 = ?",
                  inputSelector: "#captcha-input",
                  verifyButton: { x: 210, y: 340, w: 88, h: 34, selector: "#captcha-verify" },
                },
                tokenPresent: challengeSolved,
              },
            },
          };
        }
      }
      if (expr.includes(".rotate-verify") || expr.includes("#captcha-verify")) {
        challengeSolved = true;
      }
      return { result: { value: true } };
    }
    return {};
  });

  const store = new SnapshotStore();
  registerTools({}, cdp, { store, getConfig: () => ({ allowRawCdp: true }) });
  const call = (name, args) => TOOLS.get(name)(args);

  // Archetype 6: rotate challenge
  challengeSolved = false;
  currentChallenge = "rotate";
  const rotRes = await call("click", { tabId: 1, solveChallenge: true, challengeType: "rotate" });
  assert.equal(rotRes.data.archetype, "rotate");
  assert.equal(rotRes.data.targetAngle, 180);
  assert.equal(rotRes.data.stepsClicked, 3);
  assert.equal(rotRes.data.solved, true);

  // 3e. Archetype 7: text_captcha auto-math solver
  challengeSolved = false;
  currentChallenge = "text_captcha";
  const mathRes = await call("click", { tabId: 1, solveChallenge: true, challengeType: "text_captcha" });
  assert.equal(mathRes.data.archetype, "text_captcha");
  assert.equal(mathRes.data.answer, "19");
  assert.equal(mathRes.data.autoComputed, true);
  assert.equal(mathRes.data.solved, true);

  // 3f. audit { mode: "storage" }
  const stRes = await call("audit", { tabId: 1, mode: "storage" });
  assert.equal(stRes.data.mode, "storage");
  assert.equal(stRes.data.localStorage.entries.access_token, "[REDACTED]");
  assert.equal(stRes.data.sessionStorage.entries.session_jwt, "[REDACTED]");
  assert.equal(stRes.data.indexedDB.length, 1);
  assert.equal(stRes.data.serviceWorkers.length, 1);
  assert.equal(stRes.data.caches[0], "pwa-static-v2");
});

test("T93 & T94: stealth emulation, fingerprint audit, and 9-archetype solver (coordinates & token_inject)", async () => {
  createChromeMock({
    tabs: [{ id: 1, title: "Stealth & Captcha Hub", url: "https://2captcha.com/demo", active: true, windowId: 10 }],
  });
  let stealthInjected = false;
  let challengeSolved = false;
  const mouseEvents = [];
  const cdp = new FakeCdp((tabId, method, params) => {
    if (method === "Page.addScriptToEvaluateOnNewDocument") {
      stealthInjected = true;
      return { identifier: "stealth-doc-1" };
    }
    if (method === "Page.removeScriptToEvaluateOnNewDocument") {
      stealthInjected = false;
      return {};
    }
    if (method === "Input.dispatchMouseEvent") {
      mouseEvents.push(params);
      return {};
    }
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      if (expr.includes("UNMASKED_VENDOR_WEBGL")) {
        return {
          result: {
            value: {
              url: "https://2captcha.com/demo",
              title: "Stealth & Captcha Hub",
              webdriver: !stealthInjected,
              stealthActive: stealthInjected,
              hasChromeRuntime: true,
              pluginsCount: stealthInjected ? 3 : 0,
              languages: ["en-US", "en"],
              hardwareConcurrency: 8,
              deviceMemory: 8,
              userAgent: "Mozilla/5.0 Chrome/125.0.0.0",
              headlessUa: false,
              automationGlobals: [],
              webglVendor: "Google Inc. (Intel)",
              webglRenderer: "ANGLE (Intel, Intel(R) Iris(R) Xe Graphics, OpenGL 4.5)",
            },
          },
        };
      }
      if (expr.includes("TEST_KEYS")) {
        return {
          result: {
            value: {
              mode: "bot_detection",
              blocked: !challengeSolved,
              reason: challengeSolved ? null : "captcha_failed",
              provider: "geetest",
              archetype: "coordinates",
              coordTarget: {
                promptText: "Click icons in order",
                box: { x: 200, y: 200, w: 200, h: 160, selector: ".coordinates-captcha" },
                points: [{ x: 140, y: 160, w: 20, h: 20 }, { x: 220, y: 210, w: 20, h: 20 }],
                verifyButton: { x: 200, y: 300, w: 80, h: 32, selector: ".verify-btn" },
              },
              tokenPresent: challengeSolved,
              recommendedAction: challengeSolved ? "none" : "solve_challenge",
              evidence: ["coordinates_challenge"],
            },
          },
        };
      }
      if (expr.includes("cf-turnstile-response") && expr.includes("injectedCount")) {
        challengeSolved = true;
        return { result: { value: { injectedCount: 1, callbackInvoked: true, submitted: true } } };
      }
      if (expr.includes("el.click()")) {
        challengeSolved = true;
        return { result: { value: true } };
      }
      return { result: { value: true } };
    }
    return {};
  });

  const store = new SnapshotStore();
  registerTools({}, cdp, { store, getConfig: () => ({ allowRawCdp: true }) });
  const call = (name, args) => TOOLS.get(name)(args);

  // 1. Fingerprint audit before stealth -> penalized for webdriver + zero_plugins
  const fpBefore = await call("audit", { tabId: 1, mode: "fingerprint" });
  assert.equal(fpBefore.data.mode, "fingerprint");
  assert.equal(fpBefore.data.webdriver, true);
  assert.equal(fpBefore.data.trustScore, 40);
  assert.ok(fpBefore.data.signals.includes("navigator_webdriver"));

  // 2. Enable stealth emulation -> fingerprint trustScore reaches 100
  const stEnable = await call("emulate", { tabId: 1, action: "stealth" });
  assert.equal(stEnable.data.enabled, true);
  assert.equal(stEnable.data.scriptId, "stealth-doc-1");

  const fpAfter = await call("audit", { tabId: 1, mode: "fingerprint" });
  assert.equal(fpAfter.data.webdriver, false);
  assert.equal(fpAfter.data.stealthActive, true);
  assert.equal(fpAfter.data.trustScore, 100);

  // 3. Archetype 8: coordinates solver
  challengeSolved = false;
  const coordRes = await call("click", {
    tabId: 1,
    solveChallenge: true,
    challengeType: "coordinates",
    challengePoints: [{ x: 30, y: 40, relative: true }, { x: 110, y: 90, relative: true }],
  });
  assert.equal(coordRes.data.archetype, "coordinates");
  assert.equal(coordRes.data.count, 2);
  assert.equal(coordRes.data.solved, true);

  // 4. Archetype 9: token_inject solver
  challengeSolved = false;
  const tokRes = await call("click", {
    tabId: 1,
    challengeToken: "0.turnstile_solved_token_xyz",
    submit: true,
  });
  assert.equal(tokRes.data.archetype, "token_inject");
  assert.equal(tokRes.data.solved, true);
  assert.equal(tokRes.data.callbackInvoked, true);
  assert.equal(tokRes.data.submitted, true);

  // 5. Reset stealth
  const stReset = await call("emulate", { tabId: 1, action: "stealth_reset" });
  assert.equal(stReset.data.enabled, false);
  assert.equal(stReset.data.removed, true);
});

test("HITL wait_for mfaResolved handoff works without stealing window focus", async () => {
  const windowFocusCalls = [];
  createChromeMock({
    tabs: [
      { id: 1, title: "Google Sign-In", url: "https://accounts.google.com/signin/v2/challenge", active: true, windowId: 10 },
    ],
  });
  const origWinUpdate = globalThis.chrome.windows.update;
  globalThis.chrome.windows.update = async (winId, info) => {
    windowFocusCalls.push({ winId, info });
    return origWinUpdate ? origWinUpdate(winId, info) : { id: winId, ...info };
  };

  let mfaPolls = 0;
  const cdp = new FakeCdp((tabId, method, params) => {
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      if (expr.includes("mode: 'auth_state'")) {
        mfaPolls++;
        if (mfaPolls === 1) {
          return { result: { value: { mode: "auth_state", state: "mfa_push", provider: "google", pushNumber: "42", fields: {} } } };
        }
        return { result: { value: { mode: "auth_state", state: "authenticated", provider: "google", pushNumber: null, fields: {} } } };
      }
    }
    return {};
  });

  const store = new SnapshotStore();
  const leases = new TabLeases();
  registerTools({}, cdp, { store, leases, getConfig: () => ({ allowRawCdp: true, preventFocusSteal: true }) });
  const call = (name, args) => TOOLS.get(name)(args);

  const waitMfa = await call("wait_for", { tabId: 1, mfaResolved: true, pollMs: 50 });
  assert.equal(waitMfa.data.value.mfaResolved, true);
  assert.equal(waitMfa.data.value.handoff, true);
  assert.equal(waitMfa.data.value.state, "authenticated");
  assert.equal(leases.list().find((l) => l.tabId === 1)?.mark, "handoff");
  assert.equal(windowFocusCalls.length, 0, "zero chrome.windows.update focus steal calls");
});





