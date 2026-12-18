# Connect an IDE/agent to the browser-control MCP

The extension runs in Chrome. The local MCP server uses stdio for the IDE and
`ws://127.0.0.1:18760` for its authenticated browser bridge. Do not open a second
port to work around a connection problem.

## Install and check from this checkout

```bash
npm ci --prefix mcp --ignore-scripts
node mcp/doctor.mjs
```

The archive includes the MCP runtime sources and package lock, but excludes
`node_modules`. Install dependencies in `mcp/`, not globally. The portable
`mcp/launcher.mjs` can locate the package without a machine-specific path;
`node mcp/launcher.mjs --check` is a diagnostic. Starting the launcher normally
may install missing MCP dependencies, so use the explicit install above first.

## OpenCode configuration

Use one flat `mcp.<name>` entry, as documented by the
[official OpenCode MCP guide](https://opencode.ai/docs/en/mcp-servers/).
The example below assumes the project working directory is this checkout:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "opencode-chrome": {
      "type": "local",
      "command": ["node", "mcp/launcher.mjs"],
      "enabled": true,
      "timeout": 120000,
      "environment": {
        "OPENCODE_CHROME_HOST": "127.0.0.1",
        "OPENCODE_CHROME_PORT": "18760"
      }
    }
  }
}
```

If your client starts processes elsewhere, set its working directory or supply
the absolute path to this archive's launcher in your own configuration. Do not
commit a machine-specific user configuration. Historical notes that both nested
`mcp.servers` and flat forms loaded on one OpenCode 2.2.4 installation are not a
current schema guarantee; do not mix the forms. This document does not claim a
new local OpenCode configuration test.

```bash
opencode mcp list
opencode debug config
```

Check the resolved server entry locally; do not paste configuration secrets into
issues or logs. Configuration discovery can take a moment. A running MCP server
and a paired browser are separate states.

## Tool surface and verification

There are **97 internal browser handlers**, exposed through five grouped MCP
tools: `chrome_tab`, `chrome_page`, `chrome_act`, `chrome_cdp` and
`chrome_capabilities`. The handlers are distributed across those groups; they
are not all actions of `chrome_act`.

```text
chrome_tab { "action":"browsers" }
chrome_tab { "action":"status", "browser":"<selected-browser>" }
chrome_capabilities { "browser":"<selected-browser>" }
```

Choose the intended browser before using a tab id. Confirm the observed extension
version is 2.42.0 after loading the release. If the MCP process is alive but the
extension is disconnected, inspect the popup's bridge URL and pairing token;
a successful WebSocket connection alone is not an authenticated tool test.

Performance capture and Insights are actions of `chrome_page`, not extra
top-level MCP tools. See [PERF-TRACE.md](PERF-TRACE.md) for
`perf_trace_start/stop/status`, direct `perf_trace` with `perfAction`, and the
bounded `perf_insights` controller. The optional memory companion has its own
three read-only tools and configuration; see [WEB-MEMORY.md](WEB-MEMORY.md).
It does not increase the browser handler count. The memory companion and its
guide are source-checkout components, not files included in this extension archive.

## Other clients

Register the same `node <path-to-mcp/launcher.mjs>` stdio command in the client's
own MCP configuration format. Client schemas differ; do not copy OpenCode's
`mcp` object into a client that expects `mcpServers` or another shape.
No client configuration is edited automatically by installing this extension.
