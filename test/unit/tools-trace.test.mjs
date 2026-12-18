import test from "node:test";
import assert from "node:assert/strict";
import { registerTraceTools } from "../../lib/tools-trace.js";
import { trace } from "../../lib/trace.js";

function setup() {
  const TOOLS = new Map();
  registerTraceTools(TOOLS);
  trace.clear({ all: true });
  return (args) => TOOLS.get("trace")(args);
}

test("trace tool dumps only the current client even if all=true is passed", async () => {
  const call = setup();
  trace.record({ tool: "snapshot", clientId: "a", tabId: 1, generation: 1, result: { data: { count: 1 } } });
  trace.record({ tool: "click", clientId: "b", tabId: 2, result: { data: { ok: true } } });
  const res = await call({ action: "dump", __clientId: "a", all: true });
  assert.equal(res.data.count, 1);
  assert.equal(res.data.trace.entries[0].clientId, "a");
  assert.equal(res.data.all, false);
});

test("trace tool plan is plan-only and reports destructive steps", async () => {
  const call = setup();
  trace.record({ tool: "click", clientId: "a", args: { ref: "e1", text: "secret" }, result: { data: { ok: true } } });
  const res = await call({ action: "plan", __clientId: "a" });
  assert.match(res.data.trace.warning, /PLAN ONLY/);
  assert.equal(res.data.trace.steps[0].destructive, true);
  assert.equal(JSON.stringify(res.data.trace).includes("secret"), false);
});

test("trace tool clear and status", async () => {
  const call = setup();
  trace.record({ tool: "snapshot", clientId: "a" });
  const st = await call({ action: "status", __clientId: "a" });
  assert.equal(st.data.count, 1);
  assert.equal("clients" in st.data, false);
  const cleared = await call({ action: "clear", __clientId: "a" });
  assert.equal(cleared.data.removed, 1);
  assert.equal((await call({ action: "status", __clientId: "a" })).data.count, 0);
});

test("trace clear reports its sequence and lifetime vs since-clear drops", async () => {
  const call = setup();
  for (let i = 0; i < 301; i++) trace.record({ tool: "snapshot", clientId: "a" });
  const before = await call({ action: "status", __clientId: "a" });
  const expectedLifetime = before.data.droppedLifetime;
  assert.equal(before.data.droppedSinceClear, 1);
  const cleared = await call({ action: "clear", __clientId: "a" });
  assert.equal(cleared.data.removed, 300);
  assert.equal(cleared.data.clearSeq > 0, true);
  assert.equal(cleared.data.droppedLifetime, expectedLifetime);
  assert.equal(cleared.data.droppedSinceClear, 0);
  assert.match(cleared.text, new RegExp(`${expectedLifetime} lifetime, 0 since clear #${cleared.data.clearSeq}`));
});

test("trace tool exports OTel GenAI JSON", async () => {
  const call = setup();
  trace.record({ tool: "snapshot", clientId: "a", tabId: 1, generation: 5, result: { data: { count: 1 } } });
  const res = await call({ action: "otel", __clientId: "a" });
  const spans = res.data.otel.resourceSpans[0].scopeSpans[0].spans;
  assert.equal(spans.length, 1);
  assert.equal(spans[0].name, "tool.snapshot");
  assert.match(res.text, /OTel GenAI export/);
});

test("trace tool rejects unknown action", async () => {
  const call = setup();
  await assert.rejects(() => call({ action: "execute", __clientId: "a" }), (e) => e.code === "E_BAD_ARGS");
});

function replaySetup() {
  const TOOLS = new Map();
  registerTraceTools(TOOLS);
  trace.clear({ all: true });
  const calls = [];
  TOOLS.set("click", async (args) => {
    calls.push({ tool: "click", args });
    return { text: "clicked", data: { ok: true } };
  });
  TOOLS.set("wait_for", async (args) => {
    calls.push({ tool: "wait_for", args });
    return { text: "waited", data: { ok: true } };
  });
  TOOLS.set("type", async (args) => {
    calls.push({ tool: "type", args });
    return { text: `typed ${args.text}`, data: { ok: true } };
  });
  TOOLS.set("cdp_raw", async (args) => {
    calls.push({ tool: "cdp_raw", args });
    return { text: "raw", data: {} };
  });
  return { call: (args) => TOOLS.get("trace")(args), calls };
}

test("trace replay dry-run does not execute and reports destructive steps", async () => {
  const { call, calls } = replaySetup();
  trace.record({ tool: "click", clientId: "a", args: { selector: "#go" }, result: { data: { ok: true } } });
  trace.record({ tool: "wait_for", clientId: "a", args: { selector: "#done" }, result: { data: { ok: true } } });
  const res = await call({ action: "replay", __clientId: "a" });
  assert.equal(res.data.dryRun, true);
  assert.equal(res.data.executable, 2);
  assert.equal(res.data.destructive, 1);
  assert.equal(calls.length, 0);
  assert.match(res.text, /DRY-RUN/);
});

test("trace replay requires confirm and confirmDestructive", async () => {
  const { call } = replaySetup();
  trace.record({ tool: "click", clientId: "a", args: { selector: "#go" }, result: { data: { ok: true } } });
  await assert.rejects(
    () => call({ action: "replay", dryRun: false, __clientId: "a" }),
    (e) => e.code === "E_CONFIRM_REQUIRED",
  );
  await assert.rejects(
    () => call({ action: "replay", dryRun: false, confirm: true, __clientId: "a" }),
    (e) => e.code === "E_CONFIRM_REQUIRED" && /confirmDestructive/.test(e.message),
  );
});

test("trace replay executes allowlisted steps with supplied redacted inputs", async () => {
  const { call, calls } = replaySetup();
  const click = trace.record({ tool: "click", clientId: "a", args: { selector: "#go" }, result: { data: { ok: true } } });
  const type = trace.record({ tool: "type", clientId: "a", args: { ref: "e1", text: "secret" }, result: { data: { ok: true } } });
  const res = await call({
    action: "replay",
    dryRun: false,
    confirm: true,
    confirmDestructive: true,
    inputs: { [click.seq]: undefined, [type.seq]: "agent@test.dev" },
    __clientId: "a",
  });
  assert.equal(res.data.passed, 2);
  assert.equal(calls.length, 2);
  assert.equal(calls.at(-1).args.text, "agent@test.dev");
  assert.equal(JSON.stringify(res.data).includes("secret"), false);
});

test("trace replay rejects missing inputs before executing anything", async () => {
  const { call, calls } = replaySetup();
  trace.record({ tool: "type", clientId: "a", args: { ref: "e1", text: "secret" }, result: { data: { ok: true } } });
  await assert.rejects(
    () =>
      call({
        action: "replay",
        dryRun: false,
        confirm: true,
        confirmDestructive: true,
        __clientId: "a",
      }),
    (e) => e.code === "E_BAD_ARGS" && e.details.missingInputs.length === 1,
  );
  assert.equal(calls.length, 0);
});

test("trace replay skips blocked tools such as cdp_raw", async () => {
  const { call, calls } = replaySetup();
  trace.record({ tool: "cdp_raw", clientId: "a", args: { method: "Page.navigate" }, result: { data: {} } });
  const res = await call({ action: "replay", dryRun: false, confirm: true, __clientId: "a" });
  assert.equal(res.data.blocked, 1);
  assert.equal(res.data.passed, 0);
  assert.equal(res.data.skipped, 1);
  assert.equal(calls.length, 0);
});

test("trace workflow_export returns scenario JSON without input secrets", async () => {
  const call = setup();
  trace.record({
    tool: "navigate",
    clientId: "a",
    args: { url: "https://app.test/login?token=leak" },
    result: { data: { tabId: 1, url: "https://app.test/login" } },
  });
  trace.record({
    tool: "set_value",
    clientId: "a",
    args: { selector: "#email", value: "agent@test.dev" },
    result: { data: { ok: true } },
  });
  trace.record({
    tool: "set_value",
    clientId: "a",
    args: { selector: "#password", value: "hunter2" },
    result: { data: { ok: true } },
  });
  trace.record({
    tool: "click",
    clientId: "a",
    args: { selector: "#login", waitActionable: true },
    result: { data: { ok: true } },
  });
  trace.record({
    tool: "assert",
    clientId: "a",
    args: { selector: "#status", assertState: "text", text: "welcome" },
    result: { data: { ok: true } },
  });

  const res = await call({ action: "workflow_export", name: "login-flow", __clientId: "a" });
  const scenario = res.data.scenario;
  assert.equal(scenario.name, "login-flow");
  assert.equal(scenario.url, "https://app.test/login");
  assert.deepEqual(
    scenario.steps.map((s) => s.tool),
    ["set_value", "set_value", "click"],
  );
  assert.equal(scenario.steps[1].args.selector, "#password");
  assert.equal(scenario.steps[1].args.value, undefined);
  assert.equal(scenario.steps[1].sensitive, true);
  assert.equal(res.data.stepCount, 3);
  assert.equal(res.data.needsInput, 2);
  assert.equal(res.data.fileWritten, false);
  assert.equal(res.data.autoRun, false);
  assert.equal(res.data.recommendations[0].tool, "assert");

  const fenced = /```json\n([\s\S]*?)\n```/.exec(res.text);
  assert.ok(fenced, "text must contain a fenced json block");
  assert.deepEqual(JSON.parse(fenced[1]), scenario);
  assert.match(res.text, /scenario-runner\.mjs/);
  const raw = `${res.text}${JSON.stringify(res.data)}`;
  for (const leaked of ["hunter2", "agent@test.dev", "leak"]) {
    assert.equal(raw.includes(leaked), false, leaked);
  }
});

test("trace workflow_export fails on an empty trace and respects maxSteps", async () => {
  const call = setup();
  await assert.rejects(
    () => call({ action: "workflow_export", __clientId: "a" }),
    (e) => e.code === "E_BAD_ARGS" && /rong/.test(e.message),
  );

  for (let i = 0; i < 5; i++) {
    trace.record({ tool: "click", clientId: "a", args: { selector: `#go-${i}` }, result: { data: { ok: true } } });
  }
  const res = await call({ action: "workflow_export", maxSteps: 2, __clientId: "a" });
  assert.equal(res.data.stepCount, 2);
  assert.equal(res.data.scenario.steps.length, 2);
  assert.equal(res.data.trimmed, 3);
  assert.equal(res.data.scenario.steps.at(-1).args.selector, "#go-4");
});

test("trace workflow_export ignores other clients and unrelated actions", async () => {
  const call = setup();
  trace.record({ tool: "click", clientId: "b", args: { selector: "#other" }, result: { data: { ok: true } } });
  await assert.rejects(() => call({ action: "workflow_export", __clientId: "a" }), (e) => e.code === "E_BAD_ARGS");
  trace.record({ tool: "snapshot", clientId: "a", args: {}, result: { data: { count: 1 } } });
  await assert.rejects(
    () => call({ action: "workflow_export", __clientId: "a" }),
    (e) => e.code === "E_BAD_ARGS" && e.details.skipped.length === 1,
  );
});
