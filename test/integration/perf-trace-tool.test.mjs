// test/integration/perf-trace-tool.test.mjs — MUC 2
//
// perf_trace phai doc duoc du lieu Tracing qua CdpManager (buffer theo tab),
// va phai tu choi ro rang khi chua start. Chay qua registerTools that de
// chung minh tool duoc dang ky + policy/error shape dung, khong chi module le.

import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";

function downloadsMock(mock) {
  const items = [];
  let nextId = 1;
  mock.chrome.downloads = {
    download: async (opts) => {
      const id = nextId++;
      items.push({ id, url: opts.url, filename: `C:/Downloads/${opts.filename}`, state: "complete" });
      return id;
    },
    search: async (q) => (q?.id !== undefined ? items.filter((i) => i.id === q.id) : items),
  };
  return items;
}

function makeWorld({ tracing = true } = {}) {
  const mock = createChromeMock({
    tabs: [{ id: 1, title: "Perf", url: "https://perf.test/", active: true, windowId: 10 }],
  });
  const files = downloadsMock(mock);
  const cdp = new FakeCdp((tabId, method, params) => {
    if (method === "Tracing.end") {
      if (!tracing) return {};
      cdp.completeTrace(tabId, "stream-1");
      return {};
    }
    if (method === "IO.read") return {data:JSON.stringify({traceEvents:[{name:"FunctionCall",args:{data:{functionName:"a"}}}]}),eof:true};
    return {};
  });
  registerTools({}, cdp, { store: new SnapshotStore(), getConfig: () => ({}) });
  return { mock, cdp, files };
}

test("perf_trace: start then stop writes a JSON file and reports events", async () => {
  const { mock, cdp, files } = makeWorld();
  const tool = TOOLS.get("perf_trace");
  assert.ok(tool, "perf_trace is registered");

  const started = await tool({ tabId: 1, action: "start" });
  assert.equal(started.data.action, "start");
  assert.match(started.data.categories, /devtools\.timeline/);
  assert.equal(cdp.callsOf("Tracing.start").length, 1);
  assert.equal(cdp.callsOf("Tracing.start")[0].params.transferMode, "ReturnAsStream");

  const stopped = await tool({ tabId: 1, action: "stop", timeoutMs: 500 });
  assert.equal(stopped.data.action, "stop");
  assert.equal(stopped.data.events, 1);
  assert.equal(stopped.data.complete, true);
  assert.equal(stopped.data.truncated, false);
  assert.ok(stopped.data.path, "the trace file path is reported");
  assert.match(stopped.data.path, /opencode-traces\//);
  assert.equal(stopped.data.path.includes("data:"), false, "never returns a data URL");
  assert.equal(stopped.data.bytes > 0, true);
  assert.equal(files.length, 1);
  assert.deepEqual(stopped.data.warnings, []);
  assert.equal(cdp.callsOf("Tracing.end").length, 1);
});

test("perf_trace: stop without start fails with E_TRACE_MISSING", async () => {
  const { cdp } = makeWorld();
  const tool = TOOLS.get("perf_trace");
  await assert.rejects(
    () => tool({ tabId: 1, action: "stop" }),
    (e) => e.code === "E_TRACE_MISSING" && /start/.test(e.hint ?? ""),
  );
  assert.equal(cdp.callsOf("Tracing.end").length, 0, "no CDP call when there is no session");
});

test("perf_trace: status without start fails with E_TRACE_MISSING", async () => {
  makeWorld();
  const tool = TOOLS.get("perf_trace");
  await assert.rejects(() => tool({ tabId: 1, action: "status" }), (e) => e.code === "E_TRACE_MISSING");
});

test("perf_trace: missing completion is a timeout, not a silent success", async () => {
  const { cdp } = makeWorld({ tracing: false });
  const tool = TOOLS.get("perf_trace");
  await tool({ tabId: 1, action: "start" });
  await assert.rejects(
    () => tool({ tabId: 1, action: "stop", timeoutMs: 300 }),
    (e) => e.code === "E_TRACE_TIMEOUT",
  );
  assert.equal(cdp.callsOf("Tracing.end").length, 1);
});

test("perf_trace: an unknown action is E_BAD_ARGS", async () => {
  makeWorld();
  const tool = TOOLS.get("perf_trace");
  await assert.rejects(() => tool({ tabId: 1, action: "pause" }), (e) => e.code === "E_BAD_ARGS");
});

test("perf_trace: truncation is reported in warnings and data", async () => {
  const {cdp}=makeWorld();
  const tool=TOOLS.get("perf_trace");
  await tool({tabId:1,action:"start"});
  const buffer=cdp.traceBuffer(1);
  buffer.truncated=true;
  buffer.dropped=7;
  const stopped=await tool({tabId:1,action:"stop",timeoutMs:300});
  assert.equal(stopped.data.truncated,true);
  assert.equal(stopped.data.complete,false);
  assert.equal(stopped.data.dropped,7);
  assert.ok(stopped.data.warnings.length>0);
});
