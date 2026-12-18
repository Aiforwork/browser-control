// Integration test: MCP server forwards chrome_act media and permission sub-actions
// correctly, and rejects "zoom" (which lib/human/media.mjs does not implement).
//
// Spawns the real MCP server over stdio (same pattern as mcp-tab-borrow-forwarding).
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

import { freePort } from "../helpers/free-port.mjs";

const mcpRequire = createRequire(new URL("../../mcp/package.json", import.meta.url));
const { Client } = await import(pathToFileURL(mcpRequire.resolve("@modelcontextprotocol/sdk/client/index.js")).href);
const { StdioClientTransport } = await import(
  pathToFileURL(mcpRequire.resolve("@modelcontextprotocol/sdk/client/stdio.js")).href
);
const WebSocket = (await import(pathToFileURL(mcpRequire.resolve("ws")).href)).default;

const MCP_INDEX = fileURLToPath(new URL("../../mcp/src/index.js", import.meta.url));

async function withActStdio(fn) {
  const port = await freePort();
  const token = randomBytes(24).toString("hex");
  const client = new Client({ name: "media-perm-forwarding", version: "1" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [MCP_INDEX],
    env: {
      ...process.env,
      OPENCODE_CHROME_PORT: String(port),
      OPENCODE_CHROME_TOKEN: token,
      OPENCODE_MCP_PROFILE: "core",
    },
    stderr: "pipe",
  });

  let stderr = "";
  transport.stderr?.on?.("data", (c) => {
    stderr += c.toString();
  });

  const forwarded = [];
  let extension = null;

  try {
    await client.connect(transport);

    extension = new WebSocket(`ws://127.0.0.1:${port}`);
    await once(extension, "open");
    extension.on("message", (data) => {
      let msg;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (msg.method === "tool.call") {
        forwarded.push({ name: msg.params?.name ?? null, args: msg.params?.arguments ?? null });
        if (msg.id !== undefined) {
          extension.send(
            JSON.stringify({
              jsonrpc: "2.0",
              id: msg.id,
              result: { text: "ok", data: { tabId: 1 } },
            }),
          );
        }
      }
    });

    extension.send(
      JSON.stringify({
        jsonrpc: "2.0",
        method: "hello",
        params: { client: "opencode-chrome-extension", instanceId: "media-perm-fwd", label: "fwd", token },
      }),
    );

    // Wait for extension to register in the MCP server
    for (let i = 0; i < 60; i += 1) {
      const seen = JSON.stringify(await client.callTool({ name: "chrome_tab", arguments: { action: "browsers" } }));
      if (seen.includes("media-perm-fwd")) break;
      await new Promise((r) => setTimeout(r, 25));
    }

    return await fn({ client, forwarded, diagnostics: () => stderr });
  } finally {
    try {
      await client.close();
    } catch {}
    try {
      await transport.close();
    } catch {}
    try {
      extension?.terminate?.();
    } catch {}
  }
}

test("chrome_act forwards mediaAction='play' as action='play' to the runtime media tool", async () => {
  await withActStdio(async ({ client, forwarded }) => {
    forwarded.length = 0;
    const res = await client.callTool({
      name: "chrome_act",
      arguments: { action: "media", mediaAction: "play", tabId: 1 },
    });
    await new Promise((r) => setTimeout(r, 120));

    assert.notEqual(res?.isError, true, "media play forwarding must succeed");
    const mediaCall = forwarded.find((f) => f.name === "media");
    assert.notEqual(mediaCall, undefined, "media tool must be called on the extension");
    assert.equal(mediaCall.args?.action, "play", "mediaAction='play' must arrive as action='play'");
    assert.equal(mediaCall.args?.mediaAction, undefined, "mediaAction field must not be forwarded to runtime");
  });
});

test("chrome_act forwards permissionAction='status' as action='status' to the runtime permission tool", async () => {
  await withActStdio(async ({ client, forwarded }) => {
    forwarded.length = 0;
    const res = await client.callTool({
      name: "chrome_act",
      arguments: { action: "permission", permissionAction: "status", name: "camera", tabId: 1 },
    });
    await new Promise((r) => setTimeout(r, 120));

    assert.notEqual(res?.isError, true, "permission status forwarding must succeed");
    const permCall = forwarded.find((f) => f.name === "permission");
    assert.notEqual(permCall, undefined, "permission tool must be called on the extension");
    assert.equal(permCall.args?.action, "status", "permissionAction='status' must arrive as action='status'");
    assert.equal(permCall.args?.permissionAction, undefined, "permissionAction field must not be forwarded to runtime");
  });
});

test("chrome_act rejects mediaAction='zoom' at the MCP layer (not forwarded)", async () => {
  await withActStdio(async ({ client, forwarded }) => {
    forwarded.length = 0;
    let result = null;
    let threw = false;
    try {
      result = await client.callTool({
        name: "chrome_act",
        arguments: { action: "media", mediaAction: "zoom", tabId: 1 },
      });
    } catch {
      threw = true;
    }
    await new Promise((r) => setTimeout(r, 120));

    assert.ok(threw || result?.isError === true, "mediaAction='zoom' must be rejected by the MCP schema");
    const zoomCall = forwarded.find((f) => f.name === "media");
    assert.equal(zoomCall, undefined, "zoom must NOT be forwarded to the runtime media tool");
  });
});

test("chrome_act rejects missing mediaAction (throws at MCP layer)", async () => {
  await withActStdio(async ({ client, forwarded }) => {
    forwarded.length = 0;
    const result = await client.callTool({
      name: "chrome_act",
      arguments: { action: "media", tabId: 1 },
    });
    await new Promise((r) => setTimeout(r, 120));

    // The handler must throw when mediaAction is absent; the result must be an error.
    const isErr =
      result?.isError === true ||
      (result?.content ?? []).some((c) => /play|pause|seek|volume|fullscreen/i.test(String(c?.text ?? "")));
    assert.ok(isErr, "missing mediaAction must produce an error response");

    const mediaCall = forwarded.find((f) => f.name === "media");
    assert.equal(mediaCall, undefined, "without mediaAction, media tool must not be forwarded");
  });
});
