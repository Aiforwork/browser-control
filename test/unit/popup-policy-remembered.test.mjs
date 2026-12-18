import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createChromeMock, FakeWebSocket, sleep } from "../harness.mjs";
import { APPROVAL_KEY, POLICY_KEY } from "../../lib/policy.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const html = readFileSync(join(ROOT, "popup.html"), "utf8");
const popupJsSource = readFileSync(join(ROOT, "popup.js"), "utf8");

test("popup.html renders policy-confirm-remembered, policy-remembered-status, and clear-approvals inside #panel-policy", () => {
  const panelStart = html.indexOf('id="panel-policy"');
  const panelEnd = html.indexOf('id="panel-trace"');
  assert.ok(panelStart !== -1 && panelEnd > panelStart, "#panel-policy section must exist");
  const panelHtml = html.slice(panelStart, panelEnd);

  assert.match(panelHtml, /<textarea[^>]*id="policy-confirm-remembered"/);
  assert.match(panelHtml, /id="policy-remembered-status"/);
  assert.match(panelHtml, /<button[^>]*id="clear-approvals"[^>]*type="button"[^>]*>/);
  assert.match(panelHtml, /KHÔNG dùng cho click \/ thanh toán \/ submit/);

  const confirmIdx = panelHtml.indexOf('id="policy-confirm"');
  const rememberedIdx = panelHtml.indexOf('id="policy-confirm-remembered"');
  assert.ok(rememberedIdx > confirmIdx, "#policy-confirm-remembered should appear after #policy-confirm");
});

test("popup.js static contract wires requireConfirmRemembered, click warning, and oc:clear-approvals", () => {
  assert.match(popupJsSource, /\$\("policy-confirm-remembered"\)/);
  assert.match(popupJsSource, /\$\("policy-remembered-status"\)/);
  assert.match(popupJsSource, /\$\("clear-approvals"\)/);
  assert.match(popupJsSource, /requireConfirmRemembered/);
  assert.match(popupJsSource, /oc:clear-approvals/);
});

function createElement(id, tagName = "div") {
  const listeners = new Map();
  const classes = new Set();
  const el = {
    id,
    tagName: tagName.toUpperCase(),
    value: "",
    checked: false,
    hidden: false,
    textContent: "",
    title: "",
    tabIndex: 0,
    type: "text",
    dataset: {},
    style: {},
    children: [],
    classList: {
      add: (...c) => c.forEach((x) => classes.add(x)),
      remove: (...c) => c.forEach((x) => classes.delete(x)),
      contains: (c) => classes.has(c),
      toggle: (c, force) => {
        const next = force !== undefined ? Boolean(force) : !classes.has(c);
        if (next) classes.add(c);
        else classes.delete(c);
        return next;
      },
    },
    set className(val) {
      classes.clear();
      for (const c of String(val ?? "").split(/\s+/).filter(Boolean)) classes.add(c);
    },
    get className() {
      return [...classes].join(" ");
    },
    setAttribute() {},
    getAttribute() {
      return null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatch(type, ev = {}) {
      for (const fn of listeners.get(type) ?? []) fn({ target: el, preventDefault() {}, ...ev });
    },
    click() {
      this.dispatch("click");
    },
    focus() {},
    append(...nodes) {
      this.children.push(...nodes);
    },
    replaceChildren(...nodes) {
      this.children = [...nodes];
    },
    closest() {
      return null;
    },
    insertAdjacentElement() {},
    querySelectorAll() {
      return [];
    },
  };
  return el;
}

test("popup.js loads/saves requireConfirmRemembered, includes it in oc:simulate-policy, warns on click, and handles #clear-approvals", async (t) => {
  const idsFromHtml = [...html.matchAll(/\bid="([A-Za-z0-9_-]+)"/g)].map((m) => m[1]);
  const elements = new Map(idsFromHtml.map((id) => [id, createElement(id)]));
  const sentMessages = [];
  let currentApprovalsSummary = {
    clientCount: 1,
    actionCount: 2,
    clients: [{ clientId: "c1", count: 2, actions: ["cookies:set", "downloads:start"] }],
  };

  const prev = {
    document: globalThis.document,
    window: globalThis.window,
    location: globalThis.location,
    chrome: globalThis.chrome,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
  };
  t.after(() => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  });

  globalThis.location = { search: "" };
  globalThis.window = {
    matchMedia: () => ({ matches: false }),
    addEventListener: () => {},
    confirm: () => true,
    close: () => {},
  };
  globalThis.document = {
    documentElement: { dataset: {} },
    body: createElement("body", "body"),
    getElementById: (id) => elements.get(id) ?? null,
    createElement: (tag) => createElement("", tag),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
  };
  globalThis.setInterval = () => 123;
  globalThis.clearInterval = () => {};
  globalThis.chrome = {
    storage: { local: { get: async () => ({}), set: async () => {} } },
    runtime: {
      getURL: (p) => `chrome-extension://test/${p}`,
      sendMessage: async (msg) => {
        sentMessages.push(msg);
        if (msg.type === "oc:get-status") {
          return {
            ok: true,
            status: {
              connected: true,
              version: "2.30.0",
              url: "ws://127.0.0.1:18760",
              identity: { instanceId: "inst-1", label: "Browser" },
              config: {},
              policy: {
                allowedOrigins: ["https://a.test"],
                denied: ["upload_file"],
                requireConfirm: ["cookies:set"],
                requireConfirmRemembered: ["cookies:set", "downloads:start"],
              },
              approvalsSummary: currentApprovalsSummary,
              trace: { enabled: true, count: 0, dropped: 0, clientCount: 0 },
              lastError: null,
            },
          };
        }
        if (msg.type === "oc:set-policy") {
          return { ok: true, policy: msg.policy };
        }
        if (msg.type === "oc:simulate-policy") {
          return { ok: true, simulation: { allowed: true, action: msg.tool, origin: msg.url, message: "OK" } };
        }
        if (msg.type === "oc:clear-approvals") {
          currentApprovalsSummary = { clientCount: 0, actionCount: 0, clients: [] };
          return { ok: true, cleared: true };
        }
        return { ok: true };
      },
    },
  };

  await import(`../../popup.js?test=${Date.now()}`);
  await sleep(20);

  assert.equal(elements.get("policy-confirm-remembered").value, "cookies:set\ndownloads:start");
  assert.equal(elements.get("policy-remembered-status").textContent, "Đã nhớ trong phiên: 2 (1 client)");

  for (const riskyPattern of ["cookies:set\nclick", "*", "upload_file", "submit"]) {
    elements.get("policy-confirm-remembered").value = riskyPattern;
    elements.get("policy-confirm-remembered").dispatch("input");
    assert.match(elements.get("policy-msg").className, /\bwarn\b/, `expected warn for ${riskyPattern}`);
  }

  elements.get("policy-confirm-remembered").value = "cookies:set\nsession_export";
  elements.get("policy-confirm-remembered").dispatch("input");
  assert.equal(elements.get("policy-msg").textContent, "");

  elements.get("sim-tool").value = "cookies:set";
  elements.get("sim-url").value = "https://a.test/home";
  elements.get("sim-run").click();
  await sleep(20);

  const simMsg = sentMessages.find((m) => m.type === "oc:simulate-policy");
  assert.ok(simMsg);
  assert.deepEqual(simMsg.draftPolicy.requireConfirmRemembered, ["cookies:set", "session_export"]);

  elements.get("save-policy").click();
  await sleep(20);

  const saveMsg = sentMessages.find((m) => m.type === "oc:set-policy");
  assert.ok(saveMsg);
  assert.deepEqual(saveMsg.policy.requireConfirmRemembered, ["cookies:set", "session_export"]);

  elements.get("clear-approvals").click();
  await sleep(20);

  const clearMsg = sentMessages.find((m) => m.type === "oc:clear-approvals");
  assert.ok(clearMsg);
  assert.equal(elements.get("policy-remembered-status").textContent, "Đã nhớ trong phiên: 0");
});

test("popup.js preserves fail-closed policy.broken warning when #clear-approvals is clicked", async (t) => {
  const idsFromHtml = [...html.matchAll(/\bid="([A-Za-z0-9_-]+)"/g)].map((m) => m[1]);
  const elements = new Map(idsFromHtml.map((id) => [id, createElement(id)]));
  const prev = {
    document: globalThis.document,
    window: globalThis.window,
    location: globalThis.location,
    chrome: globalThis.chrome,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
  };
  t.after(() => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  });

  globalThis.location = { search: "" };
  globalThis.window = { matchMedia: () => ({ matches: false }), addEventListener: () => {}, confirm: () => true, close: () => {} };
  globalThis.document = {
    documentElement: { dataset: {} },
    body: createElement("body", "body"),
    getElementById: (id) => elements.get(id) ?? null,
    createElement: (tag) => createElement("", tag),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
  };
  globalThis.setInterval = () => 124;
  globalThis.clearInterval = () => {};
  globalThis.chrome = {
    storage: { local: { get: async () => ({}), set: async () => {} } },
    runtime: {
      getURL: (p) => `chrome-extension://test/${p}`,
      sendMessage: async (msg) => {
        if (msg.type === "oc:get-status") {
          return {
            ok: true,
            status: {
              connected: true,
              version: "2.43.0",
              url: "ws://127.0.0.1:18760",
              identity: { instanceId: "inst-broken", label: "Browser" },
              config: {},
              policy: { allowedOrigins: [], denied: [], requireConfirm: [], broken: true },
              approvalsSummary: { clientCount: 1, actionCount: 1, clients: [{ clientId: "c1", count: 1, actions: ["cookies:set"] }] },
              trace: { enabled: true, count: 0, dropped: 0, clientCount: 0 },
              lastError: null,
            },
          };
        }
        if (msg.type === "oc:clear-approvals") return { ok: true, cleared: true };
        return { ok: true };
      },
    },
  };

  await import(`../../popup.js?broken=${Date.now()}`);
  await sleep(20);
  assert.match(elements.get("policy-msg").className, /\bbad\b/);
  assert.match(elements.get("policy-msg").textContent, /fail closed/i);

  elements.get("clear-approvals").click();
  await sleep(20);
  assert.match(elements.get("policy-msg").className, /\bbad\b/);
  assert.match(elements.get("policy-msg").textContent, /fail closed/i);
});

test("background.js exposes filtered approvalsSummary, handles oc:clear-approvals (including empty clientId), and fixes simulatePolicy cdp_raw/neverRemember/broken", async () => {
  const mock = createChromeMock({
    tabs: [{ id: 1, title: "A", url: "https://a.test/", active: true, windowId: 10 }],
    storage: {
      [POLICY_KEY]: {
        allowedOrigins: [],
        denied: [],
        requireConfirm: ["downloads:start"],
        neverRemember: ["downloads:start"],
      },
    },
    sessionStorage: {
      [APPROVAL_KEY]: {
        "c-alpha": { click: 1699999999000, "cookies:set": 1700000000000, "downloads:start": 1700000001000 },
        "c-beta": { session_export: 1700000002000 },
      },
    },
  });
  globalThis.WebSocket = FakeWebSocket;
  await import(`../../background.js?test=${Date.now()}`);
  await sleep(30);

  // click and downloads:start (in neverRemember) are filtered out of approvalsSummary.
  const initial = await mock.sendRuntimeMessage({ type: "oc:get-status" });
  assert.equal(initial.ok, true);
  assert.deepEqual(initial.status.approvalsSummary, {
    clientCount: 2,
    actionCount: 2,
    clients: [
      { clientId: "c-alpha", count: 1, actions: ["cookies:set"] },
      { clientId: "c-beta", count: 1, actions: ["session_export"] },
    ],
  });

  // simulatePolicy preserves dotted cdp_raw methods and saved neverRemember.
  const simCdp = await mock.sendRuntimeMessage({
    type: "oc:simulate-policy",
    tool: "cdp_raw:DOM.setFileInputFiles",
    url: "https://shop.test/",
    draftPolicy: { allowedOrigins: [], denied: [], requireConfirm: [] },
  });
  assert.equal(simCdp.simulation.allowed, false);
  assert.equal(simCdp.simulation.code, "E_CONFIRM_REQUIRED");
  assert.equal(simCdp.simulation.action, "upload_file");
  assert.equal(simCdp.simulation.neverRemembered, true);

  const simNever = await mock.sendRuntimeMessage({
    type: "oc:simulate-policy",
    tool: "downloads:start",
    url: "https://shop.test/a.pdf",
    draftPolicy: { allowedOrigins: [], denied: [], requireConfirm: ["downloads:start"], requireConfirmRemembered: ["downloads:start"] },
  });
  assert.equal(simNever.simulation.allowed, false);
  assert.equal(simNever.simulation.code, "E_CONFIRM_REQUIRED");
  assert.equal(simNever.simulation.neverRemembered, true);

  // Origin-bearing cdp_raw calls use msg.url in params so allowed origins pass when confirmed and evil origins deny.
  const simTargetAllowed = await mock.sendRuntimeMessage({
    type: "oc:simulate-policy",
    tool: "cdp_raw:Target.createTarget",
    url: "https://shop.example/checkout",
    confirm: true,
    draftPolicy: { allowedOrigins: ["https://shop.example"], denied: [], requireConfirm: [] },
  });
  assert.equal(simTargetAllowed.simulation.allowed, true);
  assert.equal(simTargetAllowed.simulation.origin, "https://shop.example");

  const simTargetDenied = await mock.sendRuntimeMessage({
    type: "oc:simulate-policy",
    tool: "cdp_raw.Storage.deleteCookies",
    url: "https://evil.example/x",
    confirm: true,
    draftPolicy: { allowedOrigins: ["https://shop.example"], denied: [], requireConfirm: [] },
  });
  assert.equal(simTargetDenied.simulation.allowed, false);
  assert.equal(simTargetDenied.simulation.reason, "origin_not_allowed");

  for (const method of ["Network.setCookies", "Storage.setCookies"]) {
    const simSetCookies = await mock.sendRuntimeMessage({
      type: "oc:simulate-policy",
      tool: `cdp_raw:${method}`,
      url: "https://shop.example/checkout",
      confirm: true,
      draftPolicy: { allowedOrigins: ["https://shop.example"], denied: [], requireConfirm: [] },
    });
    assert.equal(simSetCookies.simulation.allowed, true, `${method} on allowed origin must pass`);
    assert.equal(simSetCookies.simulation.origin, "https://shop.example");
  }

  // Broken stored allowlist fails closed even for click in simulatePolicy.
  await chrome.storage.local.set({ [POLICY_KEY]: { allowedOrigins: ["://broken"], denied: [], requireConfirm: [] } });
  const simBroken = await mock.sendRuntimeMessage({ type: "oc:simulate-policy", tool: "click", url: "https://evil.test/" });
  assert.equal(simBroken.simulation.allowed, false);
  assert.equal(simBroken.simulation.reason, "allowlist_broken");

  const partialClear = await mock.sendRuntimeMessage({ type: "oc:clear-approvals", clientId: "c-alpha" });
  assert.deepEqual(partialClear, { ok: true, cleared: true });

  const afterPartial = await mock.sendRuntimeMessage({ type: "oc:get-status" });
  assert.deepEqual(afterPartial.status.approvalsSummary, {
    clientCount: 1,
    actionCount: 1,
    clients: [{ clientId: "c-beta", count: 1, actions: ["session_export"] }],
  });

  // Empty string clientId clears all approvals instead of matching client "".
  const fullClear = await mock.sendRuntimeMessage({ type: "oc:clear-approvals", clientId: "" });
  assert.deepEqual(fullClear, { ok: true, cleared: true });

  const afterFull = await mock.sendRuntimeMessage({ type: "oc:get-status" });
  assert.deepEqual(afterFull.status.approvalsSummary, {
    clientCount: 0,
    actionCount: 0,
    clients: [],
  });
});
