import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  planScenarioTabs,
  resolveStepTab,
  scenarioTabNames,
  tabCleanupList,
  tabStepLabel,
  validateScenario,
  validateScenarioTabs,
} from "../../lib/workflow.js";

function multiTab(overrides = {}) {
  return {
    name: "multi-tab",
    tabs: {
      login: { url: "{{base}}/login" },
      app: { url: "{{base}}/spa" },
    },
    steps: [
      { tab: "login", tool: "set_value", args: { selector: "#email", value: "agent@test.dev" } },
      { tab: "app", tool: "click", args: { selector: "#load" } },
      { tool: "assert", args: { selector: "#status", assertState: "visible" } },
    ],
    ...overrides,
  };
}

test("valid tabs map keeps declaration order and maps every step", () => {
  const scenario = multiTab();
  assert.deepEqual(validateScenarioTabs(scenario), []);
  assert.deepEqual(validateScenario(scenario), []);
  assert.deepEqual(scenarioTabNames(scenario), ["login", "app"]);

  const plan = planScenarioTabs(scenario);
  assert.equal(plan.legacy, false);
  assert.equal(plan.primary, "login");
  assert.deepEqual(
    plan.tabs.map((t) => [t.name, t.url, t.primary]),
    [
      ["login", "{{base}}/login", true],
      ["app", "{{base}}/spa", false],
    ],
  );

  assert.deepEqual(
    scenario.steps.map((step) => resolveStepTab(step, scenario)),
    [
      { name: "login", legacy: false, defaulted: false },
      { name: "app", legacy: false, defaulted: false },
      { name: "login", legacy: false, defaulted: true },
    ],
  );
});

test("scenario without tabs keeps the legacy single-tab contract", () => {
  const legacy = { name: "legacy", url: "{{base}}/login", steps: [{ tool: "click", args: { selector: "#login" } }] };
  assert.deepEqual(validateScenarioTabs(legacy), []);
  assert.deepEqual(validateScenario(legacy), []);
  assert.deepEqual(planScenarioTabs(legacy), { legacy: true, primary: null, tabs: [] });
  assert.deepEqual(resolveStepTab(legacy.steps[0], legacy), { name: null, legacy: true, defaulted: false });
});

test("invalid tabs maps are rejected with actionable messages", () => {
  const cases = [
    [
      multiTab({ tabs: ["login", "app"] }),
      /tabs must be an object/,
    ],
    [
      multiTab({ tabs: {} }),
      /at least one logical tab/,
    ],
    [
      multiTab({ tabs: { login: { url: "login.html" } } }),
      /tabs\["login"\]\.url/,
    ],
    [
      multiTab({ tabs: { login: "{{base}}/login" } }),
      /must be an object with url/,
    ],
    [
      multiTab({ tabs: { "login page": { url: "{{base}}/login" } } }),
      /name must be/,
    ],
    [
      multiTab({ tabs: { login: { url: "{{base}}/login" }, app: null } }),
      /tabs\["app"\] must be an object with url/,
    ],
    [
      multiTab({ tabs: { login: { url: "{{base}}/login" }, app: {} } }),
      /tabs\["app"\]\.url/,
    ],
    [
      multiTab({ tabs: { login: { url: "{{base}}/login" }, Login: { url: "{{base}}/spa" } } }),
      /duplicates tabs\["login"\]/,
    ],
    [
      multiTab({ url: "{{base}}/start" }),
      /url cannot be combined with tabs/,
    ],
    [
      multiTab({ steps: [{ tab: "admin", tool: "click", args: { selector: "#go" } }] }),
      /steps\[0\]\.tab "admin" is not defined/,
    ],
    [
      multiTab({ steps: [{ tab: "", tool: "click", args: { selector: "#go" } }] }),
      /steps\[0\]\.tab must be a non-empty string/,
    ],
  ];
  for (const [scenario, pattern] of cases) {
    const problems = validateScenarioTabs(scenario);
    assert.ok(problems.length > 0, `expected problems for ${JSON.stringify(scenario.tabs ?? scenario.url)}`);
    assert.match(problems.join("\n"), pattern);
  }
});

test("a step cannot reference a logical tab without a tabs map", () => {
  const scenario = {
    name: "legacy-with-tab",
    url: "{{base}}/login",
    steps: [{ tab: "app", tool: "click", args: { selector: "#go" } }],
  };
  assert.match(validateScenarioTabs(scenario).join("\n"), /requires a tabs map/);
  assert.match(validateScenario(scenario).join("\n"), /requires a tabs map/);
  const resolved = resolveStepTab(scenario.steps[0], scenario);
  assert.equal(resolved.name, null);
  assert.match(resolved.error, /requires a tabs map/);
});

test("unknown tab in a step names the logical tab instead of guessing", () => {
  const scenario = multiTab();
  const resolved = resolveStepTab({ tab: "checkout", tool: "click", args: {} }, scenario);
  assert.equal(resolved.name, null);
  assert.match(resolved.error, /tab "checkout" is not defined/);
  assert.match(resolved.error, /login, app/);
});

test("cleanup lists only tab ids the runner created, once each", () => {
  assert.deepEqual(tabCleanupList([]), []);
  assert.deepEqual(
    tabCleanupList([
      { name: "login", tabId: 41 },
      { name: "app", tabId: 42 },
      { name: "login-again", tabId: 41 },
    ]),
    [41, 42],
  );
  assert.deepEqual(tabCleanupList([41, 0, -1, 41, 4.5, "43", null, 42]), [41, 42]);
  assert.deepEqual(tabCleanupList(new Map([["login", 41], ["app", 42]])), [41, 42]);
  assert.deepEqual(tabCleanupList(null), []);
});

test("failure labels include the logical tab and the step number", () => {
  assert.equal(tabStepLabel({ tool: "click" }, 0, "app"), 'tab "app" step 1 (click)');
  assert.equal(tabStepLabel({ tool: "assert" }, 4, null), "step 5 (assert)");
  assert.equal(tabStepLabel({}, 1, "login"), 'tab "login" step 2 (?)');
});

test("every checked-in scenario file validates; tabs files declare logical tabs", () => {
  const dir = join(process.cwd(), "bench", "scenarios");
  const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
  assert.ok(files.length >= 5);
  let legacy = 0;
  let multi = 0;
  for (const file of files) {
    const scenario = JSON.parse(readFileSync(join(dir, file), "utf8"));
    assert.deepEqual(validateScenario(scenario), [], file);
    assert.equal(validateScenarioTabs(scenario).length, 0, file);
    const plan = planScenarioTabs(scenario);
    if (scenario.tabs === undefined) {
      legacy++;
      assert.equal(plan.legacy, true, file);
    } else {
      multi++;
      assert.equal(plan.legacy, false, file);
      assert.ok(plan.tabs.length > 0, file);
    }
  }
  assert.ok(legacy >= 4);
  assert.ok(multi >= 1);
});
