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

const LEASE_ACTIONS = ["borrow_mint", "borrow", "borrow_return", "borrow_state", "cleanup_resolve"];

async function withTabStdio(fn) {
  const port = await freePort();
  const token = randomBytes(24).toString("hex");
  const client = new Client({ name: "borrow-forwarding", version: "1" });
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
        params: { client: "opencode-chrome-extension", instanceId: "borrow-fwd", label: "fwd", token },
      }),
    );

    for (let i = 0; i < 60; i += 1) {
      const seen = JSON.stringify(await client.callTool({ name: "chrome_tab", arguments: { action: "browsers" } }));
      if (seen.includes("borrow-fwd")) break;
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

test("chrome_tab forwards the lease action name instead of letting the extension default to list", async () => {
  await withTabStdio(async ({ client, forwarded }) => {
    const calls = {
      borrow_mint: { action: "borrow_mint", tabId: 1, requesterClientId: "ide-b", ownerGen: "g1" },
      borrow: { action: "borrow", tabId: 1, grantId: "grant-1" },
      borrow_return: { action: "borrow_return", tabId: 1, token: "tok-1" },
      borrow_state: { action: "borrow_state", tabId: 1 },
      cleanup_resolve: { action: "cleanup_resolve", tabId: 1, expectedGen: "g1" },
    };

    for (const [action, args] of Object.entries(calls)) {
      forwarded.length = 0;
      await client.callTool({ name: "chrome_tab", arguments: args });
      await new Promise((r) => setTimeout(r, 120));

      const leaseCall = forwarded.find((f) => f.name === "tabs_lease");
      assert.notEqual(leaseCall, undefined, `${action} must reach tabs_lease over the bridge`);
      assert.equal(
        leaseCall.args?.action,
        action,
        `${action} must arrive with its own action name; without it the extension runs "list" silently`,
      );
    }
  });
});

test("chrome_tab does not strip the arguments each lease action requires", async () => {
  await withTabStdio(async ({ client, forwarded }) => {
    const required = {
      borrow_mint: ["tabId", "requesterClientId", "ownerGen", "ownerClientId"],
      borrow: ["tabId", "grantId", "original", "windowId", "index", "move"],
      borrow_return: ["tabId", "token"],
      borrow_state: ["tabId"],
      cleanup_resolve: ["tabId", "expectedGen"],
    };

    const payload = {
      borrow_mint: { tabId: 1, requesterClientId: "ide-b", ownerGen: "g1", ownerClientId: "ide-a" },
      borrow: { tabId: 1, grantId: "grant-1", original: { windowId: 10, index: 2 }, windowId: 20, index: -1, move: true },
      borrow_return: { tabId: 1, token: "tok-1" },
      borrow_state: { tabId: 1 },
      cleanup_resolve: { tabId: 1, expectedGen: "g1" },
    };

    for (const action of LEASE_ACTIONS) {
      forwarded.length = 0;
      await client.callTool({ name: "chrome_tab", arguments: { action, ...payload[action] } });
      await new Promise((r) => setTimeout(r, 120));

      const leaseCall = forwarded.find((f) => f.name === "tabs_lease");
      assert.notEqual(leaseCall, undefined, `${action} must reach tabs_lease`);
      for (const key of required[action]) {
        assert.equal(
          Object.hasOwn(leaseCall.args ?? {}, key),
          true,
          `${action} lost required argument "${key}" before dispatch`,
        );
      }
    }
  });
});

test("confirm survives chrome_tab so a rememberable lease action can be approved", async () => {
  await withTabStdio(async ({ client, forwarded }) => {
    forwarded.length = 0;
    await client.callTool({ name: "chrome_tab", arguments: { action: "borrow", tabId: 1, grantId: "g", confirm: true } });
    await new Promise((r) => setTimeout(r, 120));

    const leaseCall = forwarded.find((f) => f.name === "tabs_lease");
    assert.notEqual(leaseCall, undefined);
    assert.equal(leaseCall.args?.confirm, true, "confirm must not be stripped by the chrome_tab schema");
  });
});
