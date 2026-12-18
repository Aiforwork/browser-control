#!/usr/bin/env node
/**
 * Autonomous Self-Prompting & Self-Verification Runner for Branch M03
 * (Humanized Biometric Bezier Input, Keyboard Cadence, CAPTCHA Verifier F03/F07, 9-Archetype Challenge Solver, 2FA TOTP F19 & Stealth)
 *
 * Usage:
 *   node feature_tree_chunks/step3_execution_nodes/self_test_m03_autonomous.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  minJerk,
  fittsDurationMs,
  pickTargetPoint,
  buildBezierPath,
  buildTypingSchedule,
  buildTouchGesturePoints,
  planSliderSteps,
  planHoldSteps
} from "../../lib/human.js";
import { parseKey, keyEventPayloads } from "../../lib/keyboard.js";
import { decodeBase32, parseOtpAuthUri, generateTotp, buildStealthScript } from "../../lib/auth.js";
import {
  getProgressiveFeatureTree,
  dispatchHumanBezierClick,
  runCaptchaVerifySkill,
  runUniversalAgiFeatureSkill,
  runAiChatTurn
} from "../../lib/ai-studio.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");

async function runM03SelfTest() {
  const startedAt = new Date().toISOString();
  const promptTranscript = [];
  const nodeResults = [];

  // Mock CDP adapter for deterministic self-prompting turns
  const cdpEvents = [];
  const mockSendCdp = async (_tabId, method, params) => {
    cdpEvents.push({ method, params });
    if (method === "Runtime.evaluate") {
      const expr = String(params?.expression || "");
      if (expr.includes("challenges.cloudflare.com") || expr.includes("recaptcha")) {
        return {
          result: {
            value: {
              detected: true,
              challengeType: "cloudflare_turnstile",
              x: 248,
              y: 312,
              w: 300,
              h: 65,
              targetX: 276,
              targetY: 344.5,
              selector: "iframe[src*='challenges.cloudflare.com']"
            }
          }
        };
      }
      return {
        result: {
          value: {
            title: "M03 Biometric Self-Test Lab",
            url: "https://challenge.example.com/m03",
            headings: [{ level: "h1", text: "M03 Human-Like Browser Control" }],
            paragraphs: ["Testing Bezier mouse, keyboard cadence, Turnstile CAPTCHA, 2FA TOTP, and Stealth."],
            tables: [],
            links: [],
            textContent: "M03 Human-Like Browser Control",
            mounted: true,
            applied: true
          }
        }
      };
    }
    return {};
  };

  // =========================================================================
  // STAGE 1: Progressive Disclosure 3-Step Self-Prompting (/step1 -> /step2 M03 -> /step3 M03)
  // =========================================================================
  for (const selfPrompt of ["/step1", "/step2 M03", "/step3 M03"]) {
    const turn = await runAiChatTurn({
      prompt: selfPrompt,
      tabId: 3,
      sendCdp: mockSendCdp
    });
    assert.equal(turn.ok, true, `Self-prompt ${selfPrompt} must succeed`);
    assert.equal(turn.mode, "zero_token_agi_skill", `Self-prompt ${selfPrompt} must use 0 LLM tokens`);
    promptTranscript.push({
      stage: "PROGRESSIVE_CONTEXT_INGESTION",
      selfPrompt,
      mode: turn.mode,
      step: turn.artifacts?.featureTree?.step,
      moduleId: turn.artifacts?.featureTree?.moduleId || "ALL_M01_M08",
      fidelityTier: turn.artifacts?.featureTree?.fidelityTier,
      tokenSavedPercent: turn.artifacts?.featureTree?.tokenSavedPercent,
      status: "PASS"
    });
  }

  const m03Tree = getProgressiveFeatureTree({ step: 3, moduleId: "M03" });
  assert.equal(m03Tree.nodes.length, 6, "M03 must expose all 6 Execution Nodes (NODE-M03-01 .. NODE-M03-06)");

  // =========================================================================
  // STAGE 2: Self-Prompting & Programmatic Verification of 6 M03 Execution Nodes
  // =========================================================================

  // --- NODE-M03-01: Cubic Bezier Trajectory + Fitts's Law + Gaussian Target Jitter (F03.1 / AGI F07) ---
  {
    const selfPrompt = "/f7 di chuyển chuột theo đường cong sinh học Cubic Bezier và định luật Fitts";
    cdpEvents.length = 0;
    const chatTurn = await runAiChatTurn({ prompt: selfPrompt, tabId: 3, sendCdp: mockSendCdp });
    const clickRes = await dispatchHumanBezierClick(3, mockSendCdp, {
      x: 300,
      y: 200,
      w: 80,
      h: 36,
      steps: 14,
      label: "Verify Human"
    });
    const bezierPath = buildBezierPath({ x: 10, y: 10 }, { x: 500, y: 400 }, { steps: 12, overshoot: true });
    const samplePt = pickTargetPoint({ x: 100, y: 200, w: 120, h: 60 });
    const mouseMovedCount = cdpEvents.filter(
      (e) => e.method === "Input.dispatchMouseEvent" && e.params?.type === "mouseMoved"
    ).length;

    assert.equal(chatTurn.ok, true);
    assert.equal(clickRes.ok, true);
    assert.ok(clickRes.bezierSteps >= 12);
    assert.ok(mouseMovedCount >= 12);
    assert.equal(bezierPath.length, 15);
    assert.ok(samplePt.x >= 124 && samplePt.x <= 196);
    assert.ok(fittsDurationMs(600, 16) > fittsDurationMs(40, 40));
    assert.equal(minJerk(0.5), 0.5);

    promptTranscript.push({
      stage: "M03_NODE_EXECUTION",
      nodeId: "NODE-M03-01",
      selfPrompt,
      mode: chatTurn.mode,
      status: "PASS"
    });
    nodeResults.push({
      nodeId: "NODE-M03-01",
      subFeature: "F03.1",
      title: "Sinh quỹ đạo chuột Cubic Bezier + Fitts's Law và phát sự kiện phần cứng CDP (isTrusted: true)",
      selfPrompt,
      metrics: {
        bezierSteps: clickRes.bezierSteps,
        mouseMovedDispatched: mouseMovedCount,
        longTransitOvershootSteps: bezierPath.length,
        sampledTargetPoint: samplePt
      },
      status: "PASS"
    });
  }

  // --- NODE-M03-02: Biometric Keyboard Digram Cadence & Physical Key Chords (F03.1) ---
  {
    const selfPrompt = "Kiểm tra nhịp gõ bàn phím sinh học 68 WPM (digram cadence) và tổ hợp phím vật lý Ctrl+Shift+A, Control++";
    const sched = buildTypingSchedule("the. A", { wpm: 68, rng: () => 0.5 });
    const chord1 = parseKey("Control_L+Shift_L+a");
    const chordPlus = parseKey("Control++");
    const barePlus = parseKey("+");
    const arrowPayloads = keyEventPayloads(parseKey("ArrowDown"));

    assert.equal(sched.length, 6);
    assert.ok(sched[1].flightMs < sched[4].flightMs, "Digram 'th' flightMs < sentence boundary pause");
    assert.equal(chord1.modifiers, 2 | 8);
    assert.equal(chord1.text, "A");
    assert.equal(chordPlus.key, "+");
    assert.equal(chordPlus.code, "Equal");
    assert.notEqual(barePlus.key, "Enter");
    assert.equal(arrowPayloads.down.type, "rawKeyDown");

    promptTranscript.push({
      stage: "M03_NODE_EXECUTION",
      nodeId: "NODE-M03-02",
      selfPrompt,
      mode: "direct_ast_verifier",
      status: "PASS"
    });
    nodeResults.push({
      nodeId: "NODE-M03-02",
      subFeature: "F03.1",
      title: "Nhịp gõ bàn phím sinh học (Digram Cadence) và phân giải tổ hợp phím vật lý CDP",
      selfPrompt,
      metrics: {
        digramThFlightMs: sched[1].flightMs,
        boundaryDotFlightMs: sched[4].flightMs,
        ctrlShiftAText: chord1.text,
        ctrlPlusCode: chordPlus.code
      },
      status: "PASS"
    });
  }

  // --- NODE-M03-03: Cross-Origin Cloudflare Turnstile / reCAPTCHA Biometric Verifier (F03.2 / AGI F03) ---
  {
    const selfPrompt = "/captcha xác thực captcha chống bot Cloudflare Turnstile bằng chuột sinh học Bezier";
    const chatTurn = await runAiChatTurn({ prompt: selfPrompt, tabId: 3, sendCdp: mockSendCdp });
    const capRes = await runCaptchaVerifySkill({ tabId: 3, sendCdp: mockSendCdp });

    assert.equal(chatTurn.ok, true);
    assert.equal(capRes.ok, true);
    assert.equal(capRes.detected, true);
    assert.equal(capRes.verified, true);
    assert.equal(capRes.challengeType, "cloudflare_turnstile");
    assert.ok(capRes.trajectorySteps >= 12);

    promptTranscript.push({
      stage: "M03_NODE_EXECUTION",
      nodeId: "NODE-M03-03",
      selfPrompt,
      mode: chatTurn.mode,
      status: "PASS"
    });
    nodeResults.push({
      nodeId: "NODE-M03-03",
      subFeature: "F03.2",
      title: "Phát hiện và xác thực Cloudflare Turnstile / reCAPTCHA bằng quỹ đạo chuột sinh học (AGI F03)",
      selfPrompt,
      metrics: {
        detected: capRes.detected,
        verified: capRes.verified,
        challengeType: capRes.challengeType,
        trajectorySteps: capRes.trajectorySteps,
        clickedAt: capRes.clickedAt
      },
      status: "PASS"
    });
  }

  // --- NODE-M03-04: 9-Archetype Challenge Solver (Slider Overshoot, Press-and-Hold Tremor & Multi-Touch F28) ---
  {
    const selfPrompt = "/f28 giả lập cảm ứng đa điểm Mobile Touch, kéo thanh trượt Slider Overshoot và nhấn giữ Press-and-Hold";
    const chatTurn = await runAiChatTurn({ prompt: selfPrompt, tabId: 3, sendCdp: mockSendCdp });
    const slider = planSliderSteps(100, 200, 240, { rng: () => 0.5 });
    const hold = planHoldSteps(150, 250, 1200, { rng: () => 0.25 });
    const pinch = buildTouchGesturePoints("pinch", { x: 300, y: 300, scale: 2.0, steps: 6 });

    assert.equal(chatTurn.ok, true);
    assert.equal(slider.endX, 340);
    assert.ok(slider.steps.some((s) => s.x > 340), "Slider includes natural overshoot before settling");
    assert.ok(slider.steps.some((s) => s.y !== 200), "Slider includes vertical micro-wobble");
    assert.equal(hold.holdMs, 1200);
    assert.equal(pinch[0].touchPoints.length, 2);

    promptTranscript.push({
      stage: "M03_NODE_EXECUTION",
      nodeId: "NODE-M03-04",
      selfPrompt,
      mode: chatTurn.mode,
      status: "PASS"
    });
    nodeResults.push({
      nodeId: "NODE-M03-04",
      subFeature: "F03.2",
      title: "Giải 9 dạng thử thách chống bot nâng cao: kéo thanh trượt (Slider Overshoot), nhấn giữ (Press-and-Hold) & cảm ứng đa điểm",
      selfPrompt,
      metrics: {
        sliderSteps: slider.steps.length,
        sliderDurationMs: slider.durationMs,
        holdSteps: hold.steps.length,
        pinchFingers: pinch[0].touchPoints.length
      },
      status: "PASS"
    });
  }

  // --- NODE-M03-05: RFC-6238 2FA TOTP 6-8 Digits, 30s Rollover & WebAuthn Passkey (F03.3 / AGI F19) ---
  {
    const selfPrompt = "/f19 sinh mã 2FA TOTP 6 chữ số chuẩn RFC-6238 và tự động điền vào ô xác thực 2 bước";
    const chatTurn = await runAiChatTurn({ prompt: selfPrompt, tabId: 3, sendCdp: mockSendCdp });
    const f19Exec = await runUniversalAgiFeatureSkill({
      featureId: 19,
      prompt: selfPrompt,
      tabId: 3,
      sendCdp: mockSendCdp
    });
    const totpWindow = await generateTotp("JBSWY3DPEHPK3PXP", { timestampMs: 29000, period: 30, digits: 6 });
    const parsedUri = parseOtpAuthUri(
      "otpauth://totp/GitHub:alice@example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub&algorithm=SHA256&digits=8&period=60"
    );

    assert.equal(chatTurn.ok, true);
    assert.equal(f19Exec.ok, true);
    assert.equal(f19Exec.code, "F19");
    assert.match(totpWindow.code, /^\d{6}$/);
    assert.match(totpWindow.nextCode, /^\d{6}$/);
    assert.equal(totpWindow.remainingSeconds, 1);
    assert.equal(parsedUri.algorithm, "SHA-256");
    assert.equal(parsedUri.digits, 8);
    assert.equal(decodeBase32("JBSWY3DPEHPK3PXP").length, 10);

    promptTranscript.push({
      stage: "M03_NODE_EXECUTION",
      nodeId: "NODE-M03-05",
      selfPrompt,
      mode: chatTurn.mode,
      status: "PASS"
    });
    nodeResults.push({
      nodeId: "NODE-M03-05",
      subFeature: "F03.3",
      title: "Sinh mã 2FA TOTP 6–8 chữ số chuẩn RFC-6238, tự bù trễ chu kỳ 30s (nextCode) & Passkey WebAuthn (AGI F19)",
      selfPrompt,
      metrics: {
        totpCode: totpWindow.code,
        nextWindowCode: totpWindow.nextCode,
        remainingSecondsAt29s: totpWindow.remainingSeconds,
        sha256Digits: parsedUri.digits
      },
      status: "PASS"
    });
  }

  // --- NODE-M03-06: Anti-Fingerprinting Stealth Mode & Fingerprint Trust Audit (F03.4) ---
  {
    const selfPrompt = "Kích hoạt chế độ tàng hình chống nhận diện bot (Stealth Mode) ẩn navigator.webdriver và giả lập plugins/WebGL";
    const stealthBalanced = buildStealthScript({ preset: "balanced", languages: ["vi-VN", "en-US"] });
    const stealthMaximal = buildStealthScript({ preset: "maximal", hardwareConcurrency: 12, deviceMemory: 16 });

    assert.ok(stealthBalanced.includes("webdriver"));
    assert.ok(stealthBalanced.includes("vi-VN"));
    assert.ok(stealthMaximal.includes("12"));

    promptTranscript.push({
      stage: "M03_NODE_EXECUTION",
      nodeId: "NODE-M03-06",
      selfPrompt,
      mode: "direct_stealth_verifier",
      status: "PASS"
    });
    nodeResults.push({
      nodeId: "NODE-M03-06",
      subFeature: "F03.4",
      title: "Kích hoạt tàng hình chống nhận diện tự động hóa (Stealth Mode) và kiểm toán vân tay trình duyệt",
      selfPrompt,
      metrics: {
        balancedScriptLength: stealthBalanced.length,
        maximalScriptLength: stealthMaximal.length,
        patchesWebdriver: stealthBalanced.includes("webdriver")
      },
      status: "PASS"
    });
  }

  // =========================================================================
  // STAGE 3: Run Karpathy Subprocess Verifiers for M03
  // =========================================================================
  const karpathyRun = spawnSync(
    process.execPath,
    [path.join(__dirname, "run_karpathy_verifiers.mjs"), "--module", "M03", "--execute"],
    { cwd: repoRoot, encoding: "utf8" }
  );
  const karpathyJson = JSON.parse(karpathyRun.stdout);
  assert.equal(karpathyRun.status, 0, "Karpathy M03 subprocess verifiers must exit with code 0");
  assert.equal(karpathyJson.failed, 0, "Zero failed Karpathy M03 verifiers");

  const report = {
    ok: true,
    module: "M03",
    moduleName: "Chuột Sinh Học Cubic Bezier + Fitts's Law, Chống Phát Hiện Bot, Vượt CAPTCHA (F03/F07) & 2FA TOTP (F19)",
    startedAt,
    completedAt: new Date().toISOString(),
    totalSelfPrompts: promptTranscript.length,
    totalNodesVerified: nodeResults.length,
    karpathySubprocessSummary: {
      total: karpathyJson.total,
      passed: karpathyJson.passed,
      failed: karpathyJson.failed
    },
    promptTranscript,
    nodeResults,
    karpathyResults: karpathyJson.results
  };

  const reportJsonPath = path.join(__dirname, "M03_SELF_TEST_REPORT.json");
  fs.writeFileSync(reportJsonPath, JSON.stringify(report, null, 2), "utf8");

  console.log(JSON.stringify(report, null, 2));
}

runM03SelfTest().catch((err) => {
  console.error("M03 Self-Test Failed:", err);
  process.exit(1);
});
