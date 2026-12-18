// test/unit/m03-biometrics-stealth.test.mjs - Unit tests for Module M03 upgrades
import test from "node:test";
import assert from "node:assert/strict";

import {
  buildWindMousePath,
  buildBezierPath,
  buildTypingSchedule,
  buildTypingScheduleV2,
  pickTargetPoint,
  fittsDurationMs,
} from "../../lib/human.js";
import { parseKey, keyEventPayloads } from "../../lib/keyboard.js";
import {
  buildStealthScriptV2,
  scoreBehavioralEntropy,
  evalIsolatedCdp,
  resetIsolatedWorlds,
} from "../../lib/stealth-v2.mjs";

test("WindMouse path: adheres to Meyer's Law velocity profile and sub-movement homing", () => {
  const from = { x: 100, y: 100 };
  const to = { x: 800, y: 600 };
  const path = buildWindMousePath(from, to, { targetWidth: 24 });

  assert.ok(path.length >= 10, `path should have sufficient steps, got ${path.length}`);
  const last = path[path.length - 1];
  assert.equal(last.x, 800);
  assert.equal(last.y, 600);

  // Check annotations
  for (const pt of path) {
    assert.ok(Number.isFinite(pt.movementX), "movementX should be finite");
    assert.ok(Number.isFinite(pt.movementY), "movementY should be finite");
    assert.ok(pt.phase === "ballistic" || pt.phase === "homing", `valid phase: ${pt.phase}`);
  }

  // Check homing phase presence for long-range / narrow target
  const homingPoints = path.filter((p) => p.phase === "homing");
  assert.ok(homingPoints.length >= 1, "long movement to narrow target should generate homing steps");

  // Velocity profile inspection: peak speed should occur before midpoint (Meyer's law: t ~ 0.35-0.45)
  const speeds = [];
  for (let i = 1; i < path.length; i++) {
    const dist = Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y);
    speeds.push(dist / Math.max(1, path[i].dtMs));
  }
  const maxSpeedIdx = speeds.indexOf(Math.max(...speeds));
  const peakFraction = maxSpeedIdx / Math.max(1, speeds.length - 1);
  assert.ok(
    peakFraction >= 0.15 && peakFraction <= 0.65,
    `peak velocity fraction should be front-loaded (Meyer's law), got ${peakFraction.toFixed(2)}`
  );
});

test("Typing Schedule V2: realistic Gaussian dwell/flight and fast-digram rollover", () => {
  const text = "the quick brown fox";
  const schedule = buildTypingScheduleV2(text, { wpm: 75, rollover: true });

  assert.equal(schedule.length, text.length);

  // Check Gaussian variance in dwells
  const dwells = schedule.map((k) => k.dwellMs);
  const minDwell = Math.min(...dwells);
  const maxDwell = Math.max(...dwells);
  assert.ok(maxDwell > minDwell, "dwells must have natural variance");
  assert.ok(minDwell >= 20, "min dwell should be realistic");

  // Check rollover on high-frequency English digram "th"
  const thFirst = schedule[0]; // 't'
  const thSecond = schedule[1]; // 'h'
  assert.equal(thFirst.char, "t");
  assert.equal(thSecond.char, "h");
  assert.ok(thFirst.rolloverNext === true, "'t' followed by 'h' in fast typing should mark rolloverNext");
  assert.ok(thSecond.rollover === true, "'h' following 't' should be marked rollover");
  assert.ok(thSecond.flightMs < 0, "rollover key down happens before previous key up (negative flightMs)");
});

test("Typing Schedule V2: neighbor-key typo injection and backspace correction", () => {
  const text = "helloworld";
  // Force 100% typo rate to verify deterministic correction structure
  const schedule = buildTypingScheduleV2(text, { typoRate: 1.0 });

  // With 100% typo rate on letters, every letter spawns [wrong, Backspace, correct]
  assert.ok(schedule.length > text.length, "typo schedule should contain typo + correction keys");

  const typos = schedule.filter((k) => k.typo);
  const corrections = schedule.filter((k) => k.correction);
  assert.ok(typos.length > 0, "should have generated typos");
  assert.ok(corrections.length > 0, "should have generated backspace corrections");
  assert.equal(corrections[0].char, "Backspace");
});

test("Behavioral Entropy Scorer: cleanly separates bot linear movement from human paths", () => {
  // Synthetic linear bot path
  const linearBot = [];
  for (let i = 0; i <= 20; i++) {
    linearBot.push({ x: 100 + i * 20, y: 100 + i * 15, dtMs: 16 });
  }
  const botScore = scoreBehavioralEntropy({ mousePath: linearBot });
  assert.ok(botScore.score < 50, `linear path score should be low, got ${botScore.score}`);
  assert.equal(botScore.verdict, "bot-like");

  // WindMouse human path
  const windPath = buildWindMousePath({ x: 50, y: 50 }, { x: 720, y: 480 }, { targetWidth: 20 });
  const humanScore = scoreBehavioralEntropy({ mousePath: windPath });
  assert.ok(humanScore.score >= 70, `WindMouse path score should be human-like, got ${humanScore.score}`);
  assert.ok(humanScore.verdict === "human-like" || humanScore.verdict === "borderline");
});

test("Stealth Script V2: generates native-masked getters and zero leak of custom globals", () => {
  const script = buildStealthScriptV2({
    languages: ["en-US", "vi-VN"],
    hardwareConcurrency: 16,
    deviceMemory: 16,
    seed: 42,
  });

  assert.ok(typeof script === "string" && script.length > 100);
  assert.ok(script.includes("Function.prototype.toString"), "must wrap toString");
  assert.ok(script.includes("[native code]"), "must mock native code string");
  assert.ok(script.includes('"en-US","vi-VN"'), "must inject configured languages");
  assert.ok(script.includes("CanvasRenderingContext2D"), "seeded build includes canvas noise hook");

  // Check no accidental leaks of obvious bot keywords
  assert.ok(!script.includes("__opencode_stealth__"), "must not set detectably named global flag");
});

test("evalIsolatedCdp: executes in isolated world and handles context recreation", async () => {
  const mockCalls = [];
  const cdpMock = {
    async send(tabId, method, params, opts) {
      mockCalls.push({ method, params, opts });
      if (method === "Page.getFrameTree") {
        return { frameTree: { frame: { id: "F123" } } };
      }
      if (method === "Page.createIsolatedWorld") {
        return { executionContextId: 999 };
      }
      if (method === "Runtime.evaluate") {
        return { result: { value: 42 } };
      }
      throw new Error(`Unexpected method: ${method}`);
    },
  };

  resetIsolatedWorlds(1);
  const res = await evalIsolatedCdp(cdpMock, 1, "21 * 2", { worldName: "test_isolated" });
  assert.equal(res.ok, true);
  assert.equal(res.isolated, true);
  assert.equal(res.value, 42);

  const worldCreate = mockCalls.find((c) => c.method === "Page.createIsolatedWorld");
  assert.ok(worldCreate, "should have called Page.createIsolatedWorld");
  assert.equal(worldCreate.params.frameId, "F123");
  assert.equal(worldCreate.params.worldName, "test_isolated");

  resetIsolatedWorlds(1);
});

test("Keyboard location: numpad and left/right modifiers report correct DOM location", () => {
  // Numpad key
  const numpadParsed = parseKey("Numpad5");
  assert.equal(numpadParsed.location, 3, "parseKey on Numpad must report location 3");
  const numpadPayload = keyEventPayloads(numpadParsed);
  assert.equal(numpadPayload.down.location, 3, "Numpad keys must report DOM location 3");
  assert.equal(numpadPayload.up.location, 3);

  // Left modifier
  const ctrlLeft = keyEventPayloads(parseKey("Control_L"));
  assert.equal(ctrlLeft.down.location, 1, "Left modifier must report DOM location 1");

  // Right modifier
  const shiftRight = keyEventPayloads(parseKey("Shift_R"));
  assert.equal(shiftRight.down.location, 2, "Right modifier must report DOM location 2");

  // Standard key (location defaults to undefined / omitted in payload)
  const standardKey = keyEventPayloads(parseKey("a"));
  assert.equal(standardKey.down.location, undefined, "Standard key omits location or has standard location");
});
