import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const ROOT = new URL("../../", import.meta.url);
const src = readFileSync(new URL("mcp/src/index.js", ROOT), "utf8");

function coreTabActions() {
  const m = src.match(/core: \{([\s\S]*?)\n    chrome_page:/);
  assert.notEqual(m, null, "MCP_PROFILES.core must exist");
  const tab = m[1].match(/chrome_tab: \{([\s\S]*?)\n    \},/);
  assert.notEqual(tab, null, "core.chrome_tab must exist");
  const arr = tab[1].match(/actions: \[([\s\S]*?)\]/);
  assert.notEqual(arr, null, "core.chrome_tab.actions must exist");
  return [...arr[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
}

const TAB_LEASE_ACTIONS = [
  "lease",
  "unlease",
  "leases",
  "claim",
  "mark",
  "cleanup",
  "cleanup_duplicates",
  "clean_tabs",
  "cleanup_resolve",
  "borrow_mint",
  "borrow",
  "borrow_return",
  "borrow_state",
];

test("core advertises the ordinary lease and cleanup actions", () => {
  const advertised = coreTabActions();
  const ordinary = [
    "lease",
    "unlease",
    "leases",
    "claim",
    "mark",
    "cleanup",
    "cleanup_duplicates",
    "clean_tabs",
    "cleanup_resolve",
  ];
  const missing = ordinary.filter((a) => !advertised.includes(a));
  assert.deepEqual(missing, [], `core must advertise: ${missing.join(", ")}`);
});

test("core does NOT advertise the borrow actions, which mint authority between agents", () => {
  const advertised = coreTabActions();
  const borrow = ["borrow_mint", "borrow", "borrow_return", "borrow_state"];
  const leaked = borrow.filter((a) => advertised.includes(a));
  assert.deepEqual(
    leaked,
    [],
    `borrow actions grant one client the use of another client's tab; ` +
      `they must stay gated behind unlock_capabilities even with popup borrow_mint consent UI. Found in core: ${leaked.join(", ")}`,
  );
});

test("every core-advertised lease action has its arguments declared in the chrome_tab schema", () => {
  const advertised = coreTabActions().filter((a) => TAB_LEASE_ACTIONS.includes(a));
  assert.ok(advertised.length > 0, "expected at least one lease action in core");

  const start = src.indexOf('"chrome_tab"');
  const schema = src.slice(start, start + 8000);

  const needed = {
    lease: ["ttlMs", "mark"],
    claim: ["expectedUrl", "expectedTitle", "mark"],
    mark: ["mark", "ttlMs"],
    cleanup_resolve: ["expectedGen"],
  };

  const problems = [];
  for (const action of advertised) {
    for (const key of needed[action] ?? []) {
      if (!new RegExp(`^\\s+${key}:\\s*z\\.`, "m").test(schema)) {
        problems.push(`${action} needs "${key}" but chrome_tab's schema omits it`);
      }
    }
  }
  assert.deepEqual(problems, [], problems.join("; "));
});
