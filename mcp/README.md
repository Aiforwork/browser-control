# opencode-chrome-mcp

Snapshot observations: [observe → historical read/cite → cache and forget](../docs/OBSERVATION.md).
They run in `chrome_page`; cache verification still captures the page and historical output never authorizes actions.

MCP bridge để agent (OpenCode, Claude Code, Codex, …) điều khiển **trình duyệt
thật** của người dùng qua extension [OpenCode Browser Control](../README.md).

Package này nằm trong `mcp/` của repo để clone/worktree là đủ. Extension và MCP
giao tiếp qua WebSocket nội bộ `ws://127.0.0.1:18760`; MCP expose stdio cho IDE.

## Chạy

```bash
cd mcp
npm ci
node src/index.js       # MCP server (stdio) + bridge WebSocket
```

Đăng ký trong `~/.config/opencode/opencode.json`:

```jsonc
"chrome": {
  "type": "local",
  "command": ["node", "D:/Tools/opencode-chrome-extension/mcp/src/index.js"],
  "environment": { "OPENCODE_CHROME_PORT": "18760", "OPENCODE_CHROME_HOST": "127.0.0.1" },
  "timeout": 120000
}
```

## Tool surface

- `chrome_tab` — tab, navigate, lease/unlease/leases/claim/mark, cleanup/cleanup_duplicates/clean_tabs/cleanup_resolve, **borrow_mint/borrow/borrow_return/borrow_state** (borrow mở bằng `unlock_capabilities`), status/release
- `chrome_page` — snapshot, find, assert, trace/visual, network, downloads, emulation, WebMCP
- `chrome_act` — click/type/form/scroll/upload/dialog
- `chrome_cdp` — escape hatch CDP
- `chrome_capabilities` — manifest risk từng action

Chi tiết đầy đủ: [`../README.md`](../README.md).

## Test

```bash
node --test test/bridge-security.test.mjs
```

Gate của extension tự chạy test này nếu `OPENCODE_CHROME_MCP_DIR` trỏ vào `mcp/`.
