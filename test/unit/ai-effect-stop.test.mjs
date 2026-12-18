import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { executeBrowserActionsOnTab, replaceAllContentOnTab } from "../../lib/ai/browser-actions.mjs";
import { runWordEditSkill, runPptCreateSkill, sendCdpToTargetId } from "../../lib/ai/office.mjs";
import { runFileUploadSkill, runEmailComposeSkill, runCaptchaVerifySkill } from "../../lib/ai/automation-skills.mjs";
import { EffectFence } from "../../lib/effect-fence.js";
import { E, ToolError } from "../../lib/errors.js";
import { dispatchHumanBezierClick } from "../../lib/ai/dom-actions.mjs";
import { aiState } from "../../lib/ai/state.mjs";
import { runAiChatTurn } from "../../lib/ai/chat-turn.mjs";

const timeout = () => new ToolError(E.CDP_TIMEOUT, "CDP command outcome unknown", { details: { effectState: "unknown" } });
function area() {
  const data = {};
  return { async get(key) { return { [key]: data[key] }; }, async set(value) { Object.assign(data, value); } };
}

test("chat attachment stores selected file context without mutating host-page file inputs", async () => {
  const previousFiles = aiState.uploadedFiles;
  aiState.uploadedFiles = [];
  let cdpCalls = 0;
  try {
    const result = await runFileUploadSkill({
      tabId: 7,
      sendCdp: async () => { cdpCalls++; return {}; },
      fileName: "selected.txt",
      textExcerpt: "user-selected context",
      injectToPage: false
    });
    assert.equal(cdpCalls, 0);
    assert.equal(result.injectedToPage, false);
    assert.equal(result.fileInputCount, 0);
    assert.equal(aiState.uploadedFiles[0].textExcerpt, "user-selected context");
  } finally {
    aiState.uploadedFiles = previousFiles;
  }
});

test("page upload skill refuses missing confirmation before touching Chrome", async () => {
  let cdpCalls = 0;
  await assert.rejects(() => runFileUploadSkill({
    tabId: 7,
    selector: "#resume",
    sendCdp: async () => { cdpCalls++; return {}; },
    fileName: "selected.txt",
    textExcerpt: "selected content",
    injectToPage: true,
    requirePageUploadConfirmation: true
  }), (error) => error.code === E.CONFIRM_REQUIRED && error.details.effectState === "not_sent");
  assert.equal(cdpCalls, 0);
});

test("page upload only mutates one uniquely selected file input", async () => {
  const inputs = [
    { id: "resume", tagName: "INPUT", type: "file", files: null, events: [], closest: () => null, dispatchEvent(event) { this.events.push(event.type); } },
    { id: "avatar", tagName: "INPUT", type: "file", files: null, events: [], closest: () => null, dispatchEvent(event) { this.events.push(event.type); } }
  ];
  const sendCdp = async (_tabId, _method, params) => {
    const value = vm.runInNewContext(params.expression, {
      document: { querySelectorAll: (selector) => selector === "#resume" ? [inputs[0]] : inputs },
      Blob: class { constructor(parts, options) { this.parts = parts; this.options = options; } },
      File: class { constructor(parts, name, options) { this.parts = parts; this.name = name; this.options = options; } },
      DataTransfer: class {
        constructor() {
          this.files = [];
          const transfer = this;
          this.items = { add(file) { transfer.files.push(file); } };
        }
      },
      Event: class { constructor(type) { this.type = type; } }
    });
    return { result: { value } };
  };
  const result = await runFileUploadSkill({ tabId: 7, selector: "#resume", sendCdp, fileName: "resume.txt", textExcerpt: "resume", injectToPage: true, requirePageUploadConfirmation: true, pageUploadConfirmed: true });
  assert.equal(result.injectedToPage, true);
  assert.equal(result.fileInputCount, 1);
  assert.notEqual(inputs[0].files, null);
  assert.deepEqual(inputs[0].events, ["input", "change"]);
  assert.equal(inputs[1].files, null);
  assert.deepEqual(inputs[1].events, []);
});

test("page upload refuses an ambiguous selector without mutating any file input", async () => {
  const inputs = [
    { tagName: "INPUT", type: "file", files: null, closest: () => null, dispatchEvent() { throw new Error("must not dispatch"); } },
    { tagName: "INPUT", type: "file", files: null, closest: () => null, dispatchEvent() { throw new Error("must not dispatch"); } }
  ];
  const sendCdp = async (_tabId, _method, params) => {
    const value = vm.runInNewContext(params.expression, {
      document: { querySelectorAll: () => inputs },
      Blob: class { constructor(parts, options) { this.parts = parts; this.options = options; } },
      File: class { constructor(parts, name, options) { this.parts = parts; this.name = name; this.options = options; } },
      DataTransfer: class { constructor() { this.files = []; this.items = { add: () => {} }; } },
      Event: class { constructor(type) { this.type = type; } }
    });
    return { result: { value } };
  };
  await assert.rejects(() => runFileUploadSkill({ tabId: 7, selector: "input[type=file]", sendCdp, injectToPage: true, requirePageUploadConfirmation: true, pageUploadConfirmed: true }),
    (error) => error.code === E.REF_NOT_FOUND && error.details.effectState === "not_sent" && error.details.reason === "target_not_unique");
  assert.deepEqual(inputs.map((input) => input.files), [null, null]);
});

test("page upload event failure after assignment reports unknown and keeps the fence closed", async () => {
  const input = {
    tagName: "INPUT",
    type: "file",
    files: null,
    closest: () => null,
    dispatchEvent(event) {
      if (event.type === "change") throw new Error("page handler failed");
    }
  };
  const sendCdp = async (_tabId, _method, params) => {
    const value = vm.runInNewContext(params.expression, {
      document: { querySelectorAll: () => [input] },
      Blob: class { constructor(parts, options) { this.parts = parts; this.options = options; } },
      File: class { constructor(parts, name, options) { this.parts = parts; this.name = name; this.options = options; } },
      DataTransfer: class {
        constructor() {
          this.files = [];
          const transfer = this;
          this.items = { add(file) { transfer.files.push(file); } };
        }
      },
      Event: class { constructor(type) { this.type = type; } }
    });
    return { result: { value } };
  };
  const fence = new EffectFence({ area: area() });
  await assert.rejects(() => fence.runMutation(7, () => runFileUploadSkill({
    tabId: 7,
    selector: "#resume",
    sendCdp,
    injectToPage: true,
    requirePageUploadConfirmation: true,
    pageUploadConfirmed: true
  }), { tabId: 7, clientId: "chat", tool: "upload_file" }), (error) => {
    assert.equal(error.code, E.ACTION_UNCERTAIN);
    assert.equal(error.details.effectState, "unknown");
    assert.equal(error.details.stage, "partial_action");
    return true;
  });
  assert.notEqual(input.files, null);
  await assert.rejects(() => fence.assertAllowed(7), (error) => error.code === "E_ACTION_UNCERTAIN");
});

test("page upload refuses a missing selector before touching Chrome", async () => {
  let cdpCalls = 0;
  await assert.rejects(() => runFileUploadSkill({
    tabId: 7,
    sendCdp: async () => { cdpCalls++; return {}; },
    injectToPage: true,
    requirePageUploadConfirmation: true,
    pageUploadConfirmed: true
  }), (error) => error.code === E.BAD_ARGS && error.details.effectState === "not_sent" && error.details.reason === "target_selector_required");
  assert.equal(cdpCalls, 0);
});

test("page upload without a tab transport cannot report a successful context-only attach", async () => {
  await assert.rejects(() => runFileUploadSkill({
    tabId: 7,
    selector: "#resume",
    injectToPage: true,
    requirePageUploadConfirmation: true,
    pageUploadConfirmed: true
  }), (error) => error.code === E.NO_TAB && error.details.effectState === "not_sent" && error.details.reason === "target_transport_unavailable");
});

test("chat page-upload request without a selector fails before opening a mutation fence", async () => {
  const fence = new EffectFence({ area: area() });
  await assert.rejects(() => runAiChatTurn({
    prompt: "upload file",
    skillHint: "file_upload",
    tabId: 7,
    sendCdp: null,
    effectFence: fence,
    authorizeMutation: async () => true
  }), (error) => error.code === E.BAD_ARGS && error.details.effectState === "not_sent" && error.details.reason === "target_selector_required");
  await assert.doesNotReject(() => fence.assertAllowed(7));
});

test("side-panel file selection does not enumerate or populate host-page file inputs", () => {
  const source = readFileSync(new URL("../../lib/ai/ui-sidepanel.mjs", import.meta.url), "utf8");
  assert.match(source, /type:\s*"upload_file"/);
  assert.doesNotMatch(source, /document\.querySelectorAll\(['"]input\[type=['"]file/);
  assert.doesNotMatch(source, /new DataTransfer\s*\(/);
});
function domTransport() {
  const counts = { click: 0, submit: 0, nativeClick: 0, keyDown: 0, evaluate: 0 };
  const target = { innerText: "Submit", tagName: "BUTTON", style: {}, value: "", closest: () => null,
    getAttribute: () => null, scrollIntoView() {}, focus() {},
    getBoundingClientRect: () => ({ left: 100, top: 100, width: 80, height: 30 }),
    click() { counts.click++; }, dispatchEvent() {}, form: { requestSubmit() { counts.submit++; } } };
  const hud = { style: {}, textContent: "" };
  const document = { activeElement: target, getElementById: () => hud, querySelector: () => target,
    querySelectorAll: () => [target], createElement: () => hud, body: { appendChild() {} } };
  const send = async (_tabId, method, params) => {
    if (method === "Runtime.evaluate") {
      counts.evaluate++;
      const value = vm.runInNewContext(params.expression, { document, window: { scrollBy() {} }, Event: class {}, KeyboardEvent: class {} });
      return { result: { value } };
    }
    if (method === "Input.dispatchMouseEvent" && params.type === "mouseReleased") { counts.nativeClick++; counts.click++; }
    if (method === "Input.dispatchKeyEvent" && params.type === "rawKeyDown") { counts.keyDown++; if (params.key === "Enter") counts.submit++; }
    return {};
  };
  return { send, counts };
}

test("AI explicit click dispatches once and does not infer a second Enter from the prompt", async () => {
  const { send, counts } = domTransport();
  const result = await executeBrowserActionsOnTab({ tabId: 7, sendCdp: send, userPrompt: "Click submit button",
    plannedActions: [{ type: "click", selector: "#submit" }], aiReply: '```json\n{"actions":[{"type":"click","selector":"#submit"}]}\n```' });
  assert.equal(counts.click, 1);
  assert.equal(counts.nativeClick, 0);
  assert.equal(counts.keyDown, 0);
  assert.equal(result.executed.length, 1);
  assert.equal(result.executed[0].humanHardwareCdp, false);
  assert.equal(result.executed[0].postconditionVerified, false);
});

test("AI Enter uses one native press without a preceding synthetic submit", async () => {
  const { send, counts } = domTransport();
  const result = await executeBrowserActionsOnTab({ tabId: 7, sendCdp: send, plannedActions: [{ type: "press_key", key: "Enter" }] });
  assert.equal(counts.submit, 1);
  assert.equal(counts.keyDown, 1);
  assert.equal(counts.evaluate, 0);
  assert.equal(result.executed[0].postconditionVerified, false);
});

test("an uncertain AI batch stops before later actions and preserves redacted indexed outcomes", async () => {
  let calls = 0;
  const fence = new EffectFence({ area: area() });
  await assert.rejects(() => fence.runMutation(7, () => executeBrowserActionsOnTab({ tabId: 7,
    sendCdp: async () => { calls++; if (calls === 2) throw timeout(); return { result: { value: { ok: true, type: "fill", verificationKey: "marker" } } }; },
    plannedActions: [{ type: "fill", value: "private-first" }, { type: "click", selector: "#submit" }, { type: "fill", value: "private-last" }]
  }), { clientId: "chat", tool: "chat_browser_actions" }), (error) => {
    assert.equal(error.code, "E_CDP_TIMEOUT");
    assert.equal(error.details.effectState, "unknown");
    assert.deepEqual(error.details.actionResults.map((r) => [r.index, r.status]), [[0, "unknown"], [1, "skipped"], [2, "skipped"]]);
    assert.doesNotMatch(JSON.stringify(error.details), /private-first|private-last/);
    return true;
  });
  assert.equal(calls, 2);
  await assert.rejects(() => fence.assertAllowed(7), (error) => error.code === "E_ACTION_UNCERTAIN");
});

test("a partial native press is unknown even when keyup is refused before send", async () => {
  let calls = 0;
  await assert.rejects(() => executeBrowserActionsOnTab({ tabId: 7, plannedActions: [{ type: "press_key", key: "Enter" }],
    sendCdp: async () => { if (++calls === 2) throw new ToolError(E.TAB_BACKGROUND, "focus lost", { details: { effectState: "not_sent" } }); return {}; }
  }), (error) => error.code === E.TAB_BACKGROUND && error.details.effectState === "unknown" && error.details.stage === "partial_action");
  assert.equal(calls, 2);
});

for (const [name, run] of [["Word", runWordEditSkill], ["PowerPoint", runPptCreateSkill], ["file upload", runFileUploadSkill], ["email", runEmailComposeSkill], ["replace content", replaceAllContentOnTab]]) {
  test(`${name} transport timeout reaches the durable fence instead of returning success`, async () => {
    const fence = new EffectFence({ area: area() });
    let calls = 0;
    const args = { tabId: 7, sendCdp: async () => { calls++; throw timeout(); } };
    if (name === "file upload") Object.assign(args, { selector: "#resume", injectToPage: true, requirePageUploadConfirmation: true, pageUploadConfirmed: true });
    await assert.rejects(() => fence.runMutation(7, () => run(args),
      { clientId: "chat", tool: name }), (error) => error.code === E.CDP_TIMEOUT);
    assert.equal(calls, 1);
    await assert.rejects(() => fence.assertAllowed(7), (error) => error.code === "E_ACTION_UNCERTAIN");
  });
}

test("AI browser batch rejects page exceptions instead of reporting dispatched success", async () => {
  let calls = 0;
  await assert.rejects(() => executeBrowserActionsOnTab({ tabId: 7, plannedActions: [{ type: "click" }, { type: "fill" }],
    sendCdp: async () => { calls++; return { exceptionDetails: { text: "private page payload" } }; }
  }), (error) => error.code === E.PAGE_ERROR && error.details.effectState === "unknown" && !JSON.stringify(error.details).includes("private page payload"));
  assert.equal(calls, 1);
});

test("child-target access without a tracked parent transport never dispatches raw Chrome work", async () => {
  const previous = globalThis.chrome;
  let rawCalls = 0;
  try {
    globalThis.chrome = { debugger: { async attach() { rawCalls++; }, async sendCommand() { rawCalls++; } } };
    await assert.rejects(() => sendCdpToTargetId("child", "Runtime.evaluate", {}),
      (error) => error.code === E.UNSUPPORTED && error.details.effectState === "not_sent");
    assert.equal(rawCalls, 0);
  } finally { globalThis.chrome = previous; }
});

test("tracked child-target access forwards identity and result; a timeout propagates", async () => {
  const calls = [];
  const sendCdp = async () => { throw new Error("main transport must not substitute for the child"); };
  sendCdp.toTarget = async (...args) => { calls.push(args); return { result: { value: { count: 3 } } }; };
  const params = { expression: "dummy" };
  const result = await sendCdpToTargetId("child", "Runtime.evaluate", params, { tabId: 7, sendCdp });
  assert.equal(result.result.value.count, 3);
  assert.deepEqual(calls, [[7, "child", "Runtime.evaluate", params]]);
  sendCdp.toTarget = async () => { throw timeout(); };
  await assert.rejects(() => sendCdpToTargetId("child", "Runtime.evaluate", params, { tabId: 7, sendCdp }), (error) => error.code === E.CDP_TIMEOUT);
});

test("pointer helper stops at the first uncertain move, with no press or release afterwards", async () => {
  const events = [];
  await assert.rejects(() => dispatchHumanBezierClick({ tabId: 7, x: 100, y: 120, showCursor: false,
    sendCdp: async (_tabId, method, params) => { events.push([method, params.type]); throw timeout(); }
  }), (error) => error.code === E.CDP_TIMEOUT && error.details.effectState === "unknown");
  assert.deepEqual(events, [["Input.dispatchMouseEvent", "mouseMoved"]]);
});

test("pointer helper retains partial uncertainty if focus disappears after mouse down", async () => {
  const events = [];
  await assert.rejects(() => dispatchHumanBezierClick({ tabId: 7, x: 100, y: 120, showCursor: false,
    sendCdp: async (_tabId, _method, params) => {
      events.push(params.type);
      if (params.type === "mouseReleased") throw new ToolError(E.TAB_BACKGROUND, "focus lost", { details: { effectState: "not_sent" } });
      return {};
    }
  }), (error) => error.code === E.TAB_BACKGROUND && error.details.effectState === "unknown" && error.details.stage === "partial_action");
  assert.equal(events.at(-2), "mousePressed");
  assert.equal(events.filter((type) => type === "mousePressed").length, 1);
});

test("Word page exception keeps the fence and never reports applied", async () => {
  const fence = new EffectFence({ area: area() });
  await assert.rejects(() => fence.runMutation(7, () => runWordEditSkill({ tabId: 7,
    sendCdp: async () => ({ exceptionDetails: { text: "private page payload" } })
  }), { clientId: "chat", tool: "word" }), (error) => error.code === E.PAGE_ERROR && error.details.effectState === "unknown");
  await assert.rejects(() => fence.assertAllowed(7), (error) => error.code === E.ACTION_UNCERTAIN);
});

test("CAPTCHA detection pauses for the user and never clicks or claims verification", async () => {
  const methods = [];
  const result = await runCaptchaVerifySkill({ tabId: 7, sendCdp: async (_tabId, method) => {
    methods.push(method);
    return { result: { value: { detected: true, detectedType: "turnstile", box: { x: 10, y: 20, w: 24, h: 24 } } } };
  } });
  assert.equal(result.detected, true);
  assert.equal(result.requiresUserAction, true);
  assert.equal(result.verified, false);
  assert.equal(result.effectState, "none");
  assert.equal(methods.includes("Input.dispatchMouseEvent"), false);
});

test("CAPTCHA inspection distinguishes no challenge from unavailable inspection", async () => {
  const absent = await runCaptchaVerifySkill({ tabId: 7, sendCdp: async () => ({ result: { value: { detected: false, detectedType: "none" } } }) });
  assert.equal(absent.detected, false);
  assert.equal(absent.requiresUserAction, false);
  assert.equal(absent.verified, false);
  const unavailable = await runCaptchaVerifySkill({ tabId: 7 });
  assert.equal(unavailable.detected, null);
  assert.equal(unavailable.requiresUserAction, false);
  assert.match(unavailable.summaryMarkdown, /could not be inspected/i);
});

for (const autoSend of [true, false]) {
  test(`email DOM fill plus native sender dispatches ${autoSend ? "one" : "zero"} send click, no duplicate subject`, async () => {
    let domSends = 0;
    let nativeSends = 0;
    let inserts = 0;
    const node = (tagName = "INPUT") => ({ tagName, value: "", style: {}, closest: () => null, dispatchEvent() {},
      getBoundingClientRect: () => ({ left: 100, top: 100, width: 80, height: 30 }), click() { domSends++; } });
    const to = node(), subject = node(), body = node("TEXTAREA"), send = node("BUTTON");
    const hud = { style: {}, textContent: "" };
    const document = { querySelector: () => null, getElementById: () => hud,
      querySelectorAll: (selector) => selector.includes('name="to"') ? [to] : selector.includes("subjectbox") ? [subject] : selector.includes("Message Body") ? [body] : [send],
      createElement: () => hud, body: { appendChild() {} } };
    const sendCdp = async (_tabId, method, params) => {
      if (method === "Runtime.evaluate") return { result: { value: vm.runInNewContext(params.expression, {
        document, location: { href: "https://mail.google.com/mail/u/0" }, window: { innerWidth: 1400 }, Event: class {}
      }) } };
      if (method === "Input.insertText") inserts++;
      if (method === "Input.dispatchMouseEvent" && params.type === "mouseReleased") nativeSends++;
      return {};
    };
    const result = await runEmailComposeSkill({ tabId: 7, sendCdp, autoSend, to: "dummy@example.test", subject: "dummy subject", body: "dummy body" });
    assert.equal(subject.value, "dummy subject");
    assert.equal(domSends, 0);
    assert.equal(nativeSends, autoSend ? 1 : 0);
    assert.equal(inserts, 0);
    assert.equal(result.sentTriggered, autoSend);
    assert.equal(result.postconditionVerified, false);
  });
}
