import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

function readMap(name) {
  const src = readFileSync(`${ROOT}mcp/src/index.js`, "utf8");
  const m = src.match(new RegExp(`const ${name} = \\{([\\s\\S]*?)\\n\\};`));
  assert.notEqual(m, null, `${name} must exist in mcp/src/index.js`);
  return [...m[1].matchAll(/^\s*([a-z_0-9]+):\s*"([^"]+)"/gm)].map((x) => ({ key: x[1], tool: x[2] }));
}

test("every tabs_lease action the extension accepts is reachable through chrome_tab", () => {
  const leases = readFileSync(`${ROOT}lib/leases.js`, "utf8");
  const tabActions = readMap("TAB_ACTIONS");

  const accepted = [...leases.matchAll(/action==="([a-z_]+)"/g)].map((m) => m[1]);
  const extensionActions = new Set(accepted);

  const mcpKeys = new Set(tabActions.filter((a) => a.tool === "tabs_lease").map((a) => a.key));

  const notRequired = new Set([
    "list",
    "acquire",
    "claim",
  ]);

  const missing = [];
  for (const action of extensionActions) {
    if (notRequired.has(action)) continue;
    if (!mcpKeys.has(action)) missing.push(action);
  }

  assert.deepEqual(
    missing,
    [],
    `these tabs_lease actions exist in lib/leases.js but cannot be passed through chrome_tab: ${missing.join(", ")}`,
  );
});

test("the four borrow actions are reachable and map to tabs_lease", () => {
  const tabActions = readMap("TAB_ACTIONS");
  for (const action of ["borrow_mint", "borrow", "borrow_return", "borrow_state"]) {
    const found = tabActions.find((a) => a.key === action);
    assert.notEqual(found, undefined, `${action} must be a chrome_tab action`);
    assert.equal(found.tool, "tabs_lease", `${action} must dispatch to tabs_lease`);
  }
});

test("chrome_tab's input schema declares every argument the lease actions require", () => {
  const src = readFileSync(`${ROOT}mcp/src/index.js`, "utf8");
  const start = src.indexOf('"chrome_tab"');
  assert.notEqual(start, -1, "chrome_tab must exist");
  const block = src.slice(start, start + 8000);

  const required = {
    grantId: "borrow",
    token: "borrow_return",
    requesterClientId: "borrow_mint",
    ownerGen: "borrow_mint",
    ownerClientId: "borrow_mint",
    original: "borrow",
    windowId: "borrow",
    index: "borrow",
    move: "borrow",
    expectedGen: "cleanup_resolve",
    confirm: "any action listed in requireConfirm",
  };

  const missing = [];
  for (const [field, why] of Object.entries(required)) {
    const declared = new RegExp(`^\\s+${field}:\\s*z\\.`, "m").test(block);
    if (!declared) missing.push(`${field} (needed by ${why})`);
  }

  assert.deepEqual(
    missing,
    [],
    `chrome_tab destructures {action, ...args}, so an argument absent from its zod schema is dropped ` +
      `before dispatch. Missing: ${missing.join(", ")}`,
  );
});
