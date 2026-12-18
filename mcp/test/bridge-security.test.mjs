// test/bridge-security.test.mjs — chung minh bridge chan duoc trang web
//
// Chay rieng (khong nam trong gate cua extension):
//   node --test test/bridge-security.test.mjs
//
// Test nay khoi dong mot Bridge THAT tren port rieng, voi token bat buoc.

import test from "node:test";
import assert from "node:assert/strict";
import { WebSocket } from "ws";

process.env.OPENCODE_CHROME_PORT = "18791";
process.env.OPENCODE_CHROME_HOST = "127.0.0.1";
process.env.OPENCODE_CHROME_TOKEN = "s3cret-token";

const { Bridge } = await import("../src/bridge.js");

const URL_ = "ws://127.0.0.1:18791";

function connect(origin) {
  const ws = new WebSocket(URL_, origin ? { origin } : undefined);
  const frames = [];
  ws.on("message", (raw) => {
    try {
      frames.push(JSON.parse(raw.toString()));
    } catch {
      /* ignore */
    }
  });
  const closed = new Promise((resolve) => ws.on("close", (code) => resolve(code)));
  const open = new Promise((resolve, reject) => {
    ws.on("open", resolve);
    ws.on("error", reject);
  });
  return { ws, frames, closed, open };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test("bridge security", async (t) => {
  const bridge = new Bridge();
  await bridge.startServer();
  t.after(() => bridge.stop());

  await t.test("rejects a WebSocket opened by a web page (http origin)", async () => {
    const c = connect("https://evil.example");
    const code = await Promise.race([c.closed, sleep(1500).then(() => "timeout")]);
    assert.notEqual(code, "timeout", "connection must be closed");
    assert.equal(c.frames.length, 0, "no frame may be processed");
  });

  await t.test("accepts the extension origin (chrome-extension://)", async () => {
    const c = connect("chrome-extension://abcdefghijklmnop");
    await c.open;
    c.ws.send(
      JSON.stringify({
        jsonrpc: "2.0",
        method: "hello",
        params: { client: "opencode-chrome-extension", instanceId: "octest1234", label: "Test", token: "s3cret-token" },
      }),
    );
    await sleep(80);
    assert.equal(bridge.browsers().length, 1);
    assert.equal(bridge.browsers()[0].label, "Test");
    c.ws.close();
  });

  await t.test("rejects the extension when the pairing token is wrong", async () => {
    const c = connect("chrome-extension://abcdefghijklmnop");
    await c.open;
    c.ws.send(
      JSON.stringify({
        jsonrpc: "2.0",
        method: "hello",
        params: { client: "opencode-chrome-extension", instanceId: "ocbad000000", token: "wrong" },
      }),
    );
    await sleep(120);
    const rejected = c.frames.find((f) => f.method === "bridge.rejected");
    assert.ok(rejected, "must send bridge.rejected");
    assert.equal(rejected.params.code, "E_AUTH");
    assert.equal(bridge.browsers().some((b) => b.id === "ocbad000000"), false);
  });

  await t.test("accepts an MCP client without Origin and assigns a clientId", async () => {
    const c = connect(null);
    await c.open;
    c.ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "opencode-chrome-mcp" } }));
    await sleep(80);
    const welcome = c.frames.find((f) => f.method === "bridge.welcome");
    assert.ok(welcome, "MCP client must get bridge.welcome");
    assert.match(welcome.params.clientId, /^c\d+$/);
    c.ws.close();
  });
});
