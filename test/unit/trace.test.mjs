import test from "node:test";
import assert from "node:assert/strict";
import { ToolTrace, redactArgs, redactValue, sanitizeUrl } from "../../lib/trace.js";

test("redactArgs removes token/cookie/password and URL query", () => {
  const out = redactArgs({
    token: "super-secret",
    cookie: "sid=abc",
    password: "p@ss",
    nested: { apiKey: "k", keep: "yes" },
    url: "https://a.test/path?token=leak&x=1#frag",
    __clientId: "ide-a",
    text: "Bearer abc.def.ghi",
  });
  const s = JSON.stringify(out);
  assert.equal(out.token, "[redacted]");
  assert.equal(out.cookie, "[redacted]");
  assert.equal(out.nested.apiKey, "[redacted]");
  assert.equal(out.url, "https://a.test/path");
  assert.equal(out.__clientId, undefined);
  assert.ok(!s.includes("super-secret"));
  assert.ok(!s.includes("leak"));
  assert.ok(!s.includes("abc.def.ghi"));
});

test("redactArgs drops payload keys that can contain user secrets", () => {
  const out = redactArgs({
    ref: "e1",
    text: "Hunter2-my-password",
    value: "s3cr3t-pass",
    fields: [{ ref: "e2", value: "pw-in-form" }],
    promptText: "dialog-secret",
    expression: "localStorage.getItem('authToken')",
    base64: "AAA",
    body: "response-body",
    keep: "visible",
  });
  const s = JSON.stringify(out);
  assert.equal(out.text, "[dropped]");
  assert.equal(out.value, "[dropped]");
  assert.equal(out.fields, "[dropped]");
  assert.equal(out.promptText, "[dropped]");
  assert.equal(out.expression, "[dropped]");
  assert.equal(out.base64, "[dropped]");
  assert.equal(out.body, "[dropped]");
  assert.equal(out.keep, "visible");
  for (const secret of ["Hunter2", "s3cr3t", "pw-in-form", "dialog-secret", "authToken", "response-body"]) {
    assert.equal(s.includes(secret), false, secret);
  }
});

test("trace keeps generation null (not 0) and reports truncation", () => {
  const t = new ToolTrace();
  t.record({ tool: "click", clientId: "a", tabId: 1, generation: null, result: { data: { ok: true } }, ms: 1 });
  t.record({ tool: "snapshot", clientId: "a", tabId: 1, generation: 9, result: { data: { count: 1 } }, ms: 1 });
  assert.equal(t.entries[0].generation, null);
  assert.equal(t.entries[1].generation, 9);
  const d = t.dump({ clientId: "a", limit: 1 });
  assert.equal(d.count, 1);
  assert.equal(d.total, 2);
  assert.equal(d.truncated, true);
  assert.equal(d.omitted, 1);
  const plan = t.plan({ clientId: "a", limit: 1 });
  assert.equal(plan.truncated, true);
  assert.match(plan.warning, /bi cat 1 buoc dau/);
  assert.equal(t.status().clientCount, 1);
  assert.equal("clients" in t.status(), false);
});

test("unknown tools are destructive in a replay plan", () => {
  const t = new ToolTrace();
  t.record({ tool: "future_tool", clientId: "a" });
  t.record({ tool: "snapshot", clientId: "a" });
  const plan = t.plan({ clientId: "a" });
  assert.equal(plan.steps[0].destructive, true);
  assert.equal(plan.steps[1].destructive, false);
});

test("redactValue caps strings/arrays/depth", () => {
  const cyclic = { name: "x" };
  cyclic.self = cyclic;
  const v = redactValue({ s: "a".repeat(600), arr: Array.from({ length: 30 }, (_, i) => i), cyclic }, "", 0);
  assert.ok(v.s.length <= 401);
  assert.equal(v.arr.length, 20);
  assert.equal(v.cyclic.self, "[cycle]");
  assert.equal(sanitizeUrl("not a url?token=leakvalue").includes("leakvalue"), false);
  assert.equal(sanitizeUrl("file:///D:/Users/Admin/Private%20Work/client-data.html"), "file:///[redacted]");
  assert.equal(sanitizeUrl("D:\\Users\\Admin\\Private\\client.html"), "file:///[redacted]");
  assert.equal(sanitizeUrl("D:Users\\Admin\\Private\\client.html"), "file:///[redacted]");
  assert.equal(sanitizeUrl("\\\\server\\share\\Private\\client.html"), "file:///[redacted]");
  assert.equal(sanitizeUrl("/Users/Admin/Private/client.html"), "file:///[redacted]");
  assert.equal(sanitizeUrl("file%3A///D:/Users/Admin/x.html"), "[url omitted]");
  assert.equal(sanitizeUrl("file :///D:/Users/Admin/x.html"), "file:///[redacted]");
  assert.equal(sanitizeUrl("./D:/Users/Admin/x.html"), "[url omitted]");
  assert.equal(sanitizeUrl("../\\\\server\\share\\x.html"), "[url omitted]");
  assert.equal(sanitizeUrl("file%2525253A///D:/Users/Admin/x.html"), "[url omitted]");
  assert.equal(sanitizeUrl("file://[broken]/D:/Users/Admin/private.html"), "file:///[redacted]");
});

test("trace redacts local paths from URL filters and URL arrays", () => {
  const out = redactArgs({
    kind: "url",
    urlPattern: "file:///D:/Private/clients/alice/secret.html",
    urls: ["file:///D:/Private/clients/bob/report.html", "https://example.test/private?q=secret"],
  });
  const raw = JSON.stringify(out);
  assert.equal(raw.includes("alice"), false);
  assert.equal(raw.includes("bob"), false);
  assert.equal(raw.includes("secret.html"), false);
  assert.equal(out.urlPattern, "file:///[redacted]");
  assert.deepEqual(out.urls, ["file:///[redacted]", "https://example.test/private"]);
});

test("trace redacts file origins and origin arrays while preserving non-file origins", () => {
  const publicOrigins = ["https://app.test", "http://localhost:8080", "https://*.example.test", "*", "null", "about:blank"];
  const privateOrigins = [
    "file:///D:/trace-private/customer/page.html",
    " FILE:///D:/trace-private/customer/page.html ",
    "file://[broken]/trace-private/page.html",
    "file :///D:/trace-private/page.html",
    "file%3A///D:/trace-private/page.html",
    "file%2525253A///D:/trace-private/page.html",
    "D:\\trace-private\\customer\\page.html",
    "D:trace-private\\page.html",
    "\\\\server\\trace-private\\page.html",
    "/trace-private/customer/page.html",
    "./trace-private/page.html",
    "../trace-private/page.html",
  ];
  for (const key of ["origin", "origins", "allowedOrigins", "ORIGINS"]) {
    const out = redactArgs({ [key]: [...publicOrigins, ...privateOrigins], policy: { [key]: privateOrigins[0] } });
    assert.deepEqual(out[key].slice(0, publicOrigins.length), publicOrigins, key);
    for (const value of out[key].slice(publicOrigins.length)) {
      assert.ok(["file:///[redacted]", "[url omitted]"].includes(value), `${key}: ${value}`);
    }
    assert.equal(out.policy[key], "file:///[redacted]");
    assert.equal(JSON.stringify(out).includes("trace-private"), false, key);
  }
});

test("trace sanitizes scalar and array URL-pattern fields, including regex filters", () => {
  for (const key of ["url", "urls", "urlPattern", "urlPatterns", "urlRegex", "targetUrl", "expectedUrl", "URLPATTERN"]) {
    const out = redactArgs({
      [key]: ["file:///D:/trace-private/page.html", "^file:///D:/trace-private/.*$", "https://app.test/path?token=hidden#private"],
      nested: { [key]: "file:///D:/trace-private/page.html" },
    });
    assert.deepEqual(out[key], ["file:///[redacted]", "[url omitted]", "https://app.test/path"], key);
    assert.equal(out.nested[key], "file:///[redacted]", key);
    assert.equal(JSON.stringify(out).includes("trace-private"), false, key);
  }
});

test("ToolTrace keeps denied-call metadata without retaining private origins in dumps or plans", () => {
  const t = new ToolTrace();
  const origins = ["file:///D:/trace-private/page.html", "https://app.test"];
  const entry = t.record({
    tool: "session_export",
    clientId: "denied-client",
    args: { origins, token: "hidden-token", text: "hidden-text" },
    error: { code: "E_POLICY_DENIED", hint: "Add the origin to the allowlist." },
    ms: 2,
  });
  assert.equal(entry.ok, false);
  assert.equal(entry.code, "E_POLICY_DENIED");
  assert.deepEqual(entry.args.origins, ["file:///[redacted]", "https://app.test"]);
  assert.equal(entry.args.token, "[redacted]");
  assert.equal(entry.args.text, "[dropped]");
  assert.deepEqual(origins, ["file:///D:/trace-private/page.html", "https://app.test"], "caller input stays intact");
  for (const output of [t.dump({ clientId: "denied-client" }), t.plan({ clientId: "denied-client" }), t.otel({ clientId: "denied-client" })]) {
    assert.doesNotMatch(JSON.stringify(output), /trace-private|hidden-token|hidden-text/);
  }
});

test("origin trace fields strip URL credentials from all exports", () => {
  const trace = new ToolTrace();
  trace.record({ tool: "session_export", clientId: "origin-test", args: {
    origins: ["https://review-user:trace-private-password@allowed.test", "wss://user:socket-secret@socket.test", "https://user:secret@*.allowed.test"],
  }, error: { code: "E_POLICY_DENIED" } });
  assert.deepEqual(trace.entries[0].args.origins, ["https://allowed.test", "wss://socket.test", "https://*.allowed.test"]);
  for (const output of [trace.dump({ clientId: "origin-test" }), trace.plan({ clientId: "origin-test" }), trace.otel({ clientId: "origin-test" })]) {
    assert.doesNotMatch(JSON.stringify(output), /review-user|trace-private-password|socket-secret|user:secret/);
  }
});

test("trace records success/error, generation, filters per client", () => {
  const t = new ToolTrace({ limit: 2 });
  t.record({
    tool: "click",
    args: { ref: "e1", token: "secret" },
    clientId: "a",
    tabId: 1,
    generation: 7,
    identity: { instanceId: "oc1" },
    result: { data: { ref: "e1", count: 1, base64: "huge", text: "page secret" } },
    ms: 12,
  });
  t.record({
    tool: "type",
    args: { ref: "e2", text: "hello" },
    clientId: "b",
    tabId: 2,
    generation: 8,
    error: { code: "E_STALE_REF", hint: "snapshot" },
    ms: 3,
  });
  t.record({ tool: "snapshot", clientId: "a", tabId: 1, generation: 9, result: { data: { count: 2 } }, ms: 1 });

  assert.equal(t.entries.length, 2);
  assert.equal(t.dropped, 1);
  const a = t.dump({ clientId: "a" });
  assert.equal(a.count, 1);
  assert.equal(a.entries[0].tool, "snapshot");
  const all = t.dump({ all: true });
  assert.equal(all.count, 2);
  assert.equal(all.entries[0].code, "E_STALE_REF");
  assert.equal(JSON.stringify(all).includes("secret"), false);
  assert.equal(JSON.stringify(all).includes("base64"), false);
  assert.equal(JSON.stringify(all).includes("huge"), false);
  assert.equal(all.entries[0].generation, 8);
});

test("trace plan is plan-only and marks destructive steps", () => {
  const t = new ToolTrace();
  t.record({ tool: "click", args: { ref: "e1" }, clientId: "a", tabId: 1, result: { data: { ok: true } }, ms: 1 });
  t.record({ tool: "snapshot", args: {}, clientId: "a", tabId: 1, generation: 3, result: { data: { count: 1 } }, ms: 1 });
  const plan = t.plan({ clientId: "a" });
  assert.equal(plan.count, 2);
  assert.equal(plan.steps[0].destructive, true);
  assert.equal(plan.steps[1].destructive, false);
  assert.match(plan.warning, /khong tu dong chay/);
});

test("trace exports OTel GenAI JSON without payload secrets", () => {
  const t = new ToolTrace();
  t.record({ tool: "click", clientId: "a", tabId: 7, generation: 3, result: { data: { ref: "e1", retryAttempts: 2 } }, ms: 5 });
  t.record({
    tool: "type",
    clientId: "a",
    tabId: 7,
    error: { code: "E_CDP_TIMEOUT", hint: "timeout" },
    args: { text: "secret-text", value: "secret-value" },
    ms: 4,
  });
  const otel = t.otel({ clientId: "a" });
  const spans = otel.resourceSpans[0].scopeSpans[0].spans;
  assert.equal(spans.length, 2);
  assert.equal(spans[0].name, "tool.click");
  assert.equal(spans[0].traceId.length, 32);
  assert.equal(spans[0].spanId.length, 16);
  assert.equal(spans[0].status.code, 1);
  assert.equal(spans[1].status.code, 2);
  assert.equal(spans[1].status.message, "E_CDP_TIMEOUT");
  const attrs = Object.fromEntries(spans[0].attributes.map((a) => [a.key, a.value.stringValue ?? a.value.intValue]));
  assert.equal(attrs["gen_ai.tool.name"], "click");
  assert.equal(attrs["browser.snapshot_generation"], "3");
  assert.equal(attrs["tool.retry_attempts"], "2");
  const raw = JSON.stringify(otel);
  assert.equal(raw.includes("secret-text"), false);
  assert.equal(raw.includes("secret-value"), false);
});

test("screenshot trace keeps redaction counts but never base64", () => {
  const t = new ToolTrace();
  const entry = t.record({
    tool: "screenshot",
    clientId: "a",
    tabId: 1,
    args: { redactSensitive: true, sensitiveSelectors: ["#totp"] },
    result: {
      data: {
        base64: "A".repeat(2000),
        format: "png",
        bytes: 1500,
        url: "https://a.test/checkout?token=leak",
        redacted: true,
        redactedCount: 2,
      },
    },
    ms: 5,
  });
  const raw = JSON.stringify(t.dump({ clientId: "a" }));
  assert.equal(raw.includes("base64"), false);
  assert.equal(raw.includes("AAAAAAAA"), false);
  assert.equal(raw.includes("leak"), false);
  assert.equal(entry.result.redacted, true);
  assert.equal(entry.result.redactedCount, 2);
  assert.equal(entry.result.bytes, 1500);
});

test("enabled=false stops recording; clear only removes one client", () => {
  const t = new ToolTrace();
  t.record({ tool: "click", clientId: "a" });
  t.record({ tool: "click", clientId: "b" });
  t.setEnabled(false);
  t.record({ tool: "click", clientId: "a" });
  assert.equal(t.entries.length, 2);
  assert.equal(t.clear({ clientId: "a" }), 1);
  assert.equal(t.entries.length, 1);
  assert.equal(t.entries[0].clientId, "b");
  assert.equal(t.clear({ all: true }), 1);
  assert.equal(t.status().count, 0);
});

test("trace drop counts distinguish lifetime totals from the current clear interval", () => {
  const t = new ToolTrace({ limit: 2 });
  for (let i = 0; i < 3; i++) t.record({ tool: "snapshot", clientId: "a" });
  assert.equal(t.status().dropped, 1, "legacy dropped remains the lifetime total");
  assert.equal(t.status().droppedLifetime, 1);
  assert.equal(t.status().droppedSinceClear, 1);
  const cleared = t.clear({ all: true });
  assert.equal(cleared, 2);
  assert.equal(t.status().clearSeq, 1);
  assert.equal(t.status().dropped, 1, "clear does not reset cumulative history");
  assert.equal(t.status().droppedSinceClear, 0);
  for (let i = 0; i < 3; i++) t.record({ tool: "snapshot", clientId: "a" });
  assert.equal(t.status().droppedLifetime, 2);
  assert.equal(t.status().droppedSinceClear, 1);
  assert.equal(t.status().clearSeq, 1);
});
