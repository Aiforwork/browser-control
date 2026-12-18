import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../../popup.html", import.meta.url), "utf8");
let instance = 0;
const flush = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
};

function element(id, attrs = "") {
  const listeners = new Map();
  const classes = new Set((attrs.match(/class="([^"]*)"/)?.[1] || "").split(/\s+/).filter(Boolean));
  const attributes = new Map();
  const el = {
    id, value: "", checked: false, disabled: false, hidden: /\bhidden\b/.test(attrs),
    open: false, dataset: {}, style: {}, children: [], focused: false, textContent: "",
    classList: {
      add: (...items) => items.forEach((c) => classes.add(c)),
      remove: (...items) => items.forEach((c) => classes.delete(c)),
      contains: (c) => classes.has(c),
      toggle(c, force) {
        const next = force === undefined ? !classes.has(c) : Boolean(force);
        if (next) classes.add(c); else classes.delete(c);
        return next;
      },
    },
    get className() { return [...classes].join(" "); },
    set className(value) { classes.clear(); String(value).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
    setAttribute(name, value) { attributes.set(name, String(value)); },
    getAttribute(name) { return attributes.get(name) ?? null; },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    async dispatch(type, extra = {}) {
      const event = { target: el, preventDefault() { this.defaultPrevented = true; }, ...extra };
      await Promise.all((listeners.get(type) || []).map((fn) => fn(event)));
      await flush();
      return event;
    },
    focus() { el.focused = true; },
    append(...nodes) { el.children.push(...nodes); },
    replaceChildren(...nodes) { el.children = [...nodes]; },
    closest() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    showModal() { if (el.open) throw new Error("already open"); el.open = true; },
    close() { el.open = false; },
  };
  return el;
}

async function mount(t, { search = "", respond = () => undefined } = {}) {
  const elements = new Map([...html.matchAll(/<[^>]*\bid="([A-Za-z0-9_-]+)"[^>]*>/g)].map(([attrs, id]) => [id, element(id, attrs)]));
  const globals = ["document", "window", "location", "chrome", "setInterval", "clearInterval"];
  const saved = Object.fromEntries(globals.map((k) => [k, globalThis[k]]));
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete globalThis[key]; else globalThis[key] = value;
    }
  });
  const sent = [];
  let refresh;
  globalThis.location = { search };
  globalThis.window = { matchMedia: () => ({ matches: false }), addEventListener() {}, close() {}, confirm: () => true };
  const root = { dataset: {} };
  globalThis.document = {
    documentElement: root, body: element("body"),
    getElementById: (id) => elements.get(id) || null,
    createElement: (tag) => element(tag), querySelector: () => null,
    querySelectorAll: () => [], addEventListener() {},
  };
  globalThis.setInterval = (fn) => { refresh = fn; return 1; };
  globalThis.clearInterval = () => {};
  globalThis.chrome = {
    storage: { local: { get: async () => ({}), set: async () => {} } },
    runtime: {
      getURL: (path) => `chrome-extension://fixture/${path}`,
      async sendMessage(msg) {
        sent.push(msg);
        const reply = respond(msg);
        if (reply !== undefined) return await reply;
        if (msg.type === "oc:chat-config") return { ok: true, config: { provider: "openai", model: "gpt-4.1-mini", hasApiKey: false } };
        if (msg.type === "oc:chat-history") return { ok: true, messages: [] };
        return { ok: false, error: "Fixture bridge unavailable" };
      },
    },
  };
  await import(`../../popup.js?popup-chat-runtime=${++instance}`);
  await flush();
  return { elements, sent, root, refresh: () => refresh(), get: (id) => elements.get(id) };
}

test("popup runtime keeps MCP primary, supports keyboard tabs, and opens one shared Settings dialog from either view", async (t) => {
  const ui = await mount(t);
  assert.equal(ui.root.dataset.uiMode, undefined);
  await ui.get("tab-policy").dispatch("click");
  assert.equal(ui.get("panel-policy").hidden, false);
  assert.equal(ui.get("panel-status").hidden, true);
  await ui.get("tab-policy").dispatch("keydown", { key: "Home" });
  assert.equal(ui.get("panel-status").hidden, false);
  assert.equal(ui.get("tab-status").getAttribute("aria-selected"), "true");
  await ui.get("open-settings").dispatch("click");
  assert.equal(ui.get("ai-settings-dialog").open, true);
  await ui.get("open-settings").dispatch("click");
  await ui.get("ai-settings-close").dispatch("click");
  assert.equal(ui.get("ai-settings-dialog").open, false);
  await ui.get("open-ai-chat").dispatch("click");
  assert.equal(ui.root.dataset.uiMode, "chat");
  await ui.get("sp-open-settings").dispatch("click");
  assert.equal(ui.get("ai-settings-dialog").open, true);
  assert.equal(ui.get("sp-drawer").hidden, true);
  await ui.get("ai-settings-close").dispatch("click");
  await ui.get("sp-close-btn").dispatch("click");
  assert.equal(ui.root.dataset.uiMode, undefined);
  assert.equal(ui.get("panel-status").hidden, false);
});

test("popup runtime sidepanel fallback opens Chat AI directly", async (t) => {
  const ui = await mount(t, { search: "?view=sidepanel" });
  assert.equal(ui.root.dataset.view, "sidepanel");
  assert.equal(ui.root.dataset.uiMode, "chat");
});

test("popup runtime ignores empty/Shift-Enter submissions and keeps Stop visible until a pending chat settles", async (t) => {
  const turn = deferred();
  const ui = await mount(t, { respond: (msg) => msg.type === "oc:chat-send" ? turn.promise : undefined });
  await ui.get("sp-send-btn").dispatch("click");
  assert.equal(ui.sent.filter((m) => m.type === "oc:chat-send").length, 0);
  assert.equal(ui.get("sp-chat-input").focused, true);
  ui.get("sp-chat-input").value = "Summarize this page";
  await ui.get("sp-chat-input").dispatch("keydown", { key: "Enter", shiftKey: true });
  assert.equal(ui.sent.filter((m) => m.type === "oc:chat-send").length, 0);
  await ui.get("sp-chat-input").dispatch("keydown", { key: "Enter", shiftKey: false });
  assert.equal(ui.sent.find((m) => m.type === "oc:chat-send").prompt, "Summarize this page");
  assert.equal(ui.get("sp-chat-input").value, "");
  assert.equal(ui.get("ai-chat-stop").hidden, false);
  turn.resolve({ ok: false, error: "Provider unavailable" });
  await flush();
  assert.equal(ui.get("ai-chat-stop").hidden, true);
  assert.equal(ui.get("ai-chat-msg").textContent, "Provider unavailable");
  assert.equal(ui.get("ai-chat-msg").className, "msg bad");
});

test("popup runtime does not acknowledge rejected Stop or Clear and preserves the transcript", async (t) => {
  let reply = { ok: false, error: "Worker disconnected" };
  const ui = await mount(t, { respond: (msg) => ["oc:chat-stop", "oc:chat-clear"].includes(msg.type) ? reply : undefined });
  const existing = element("message");
  existing.textContent = "History to preserve";
  ui.get("sp-live-messages").append(existing);
  await ui.get("ai-chat-stop").dispatch("click");
  assert.equal(ui.get("ai-chat-msg").className, "msg bad");
  assert.equal(ui.get("ai-chat-msg").textContent, "Worker disconnected");
  await ui.get("ai-chat-clear").dispatch("click");
  assert.equal(ui.get("sp-live-messages").children.includes(existing), true);
  assert.equal(ui.get("ai-chat-msg").textContent, "Worker disconnected");
  reply = { ok: true };
  await ui.get("ai-chat-stop").dispatch("click");
  assert.equal(ui.get("ai-chat-msg").className, "msg bad", "missing stopped acknowledgement is not success");
  await ui.get("ai-chat-clear").dispatch("click");
  assert.equal(ui.get("sp-live-messages").children.includes(existing), true, "missing cleared acknowledgement preserves history");
  reply = { ok: true, stopped: true, cleared: true };
  await ui.get("ai-chat-stop").dispatch("click");
  assert.equal(ui.get("ai-chat-msg").className, "msg warn");
  await ui.get("ai-chat-clear").dispatch("click");
  assert.equal(ui.get("sp-live-messages").children.includes(existing), false);
  assert.equal(ui.get("ai-chat-msg").className, "msg ok");
});

test("popup runtime preserves null-safe form reads while async baseline/policy messages resolve", async (t) => {
  const baseline = deferred();
  const ui = await mount(t, { respond: (msg) => {
    if (msg.type === "oc:baselines") return baseline.promise;
    if (msg.type === "oc:simulate-policy") return { ok: true, simulation: { allowed: true, action: msg.tool, origin: msg.url } };
  } });
  await ui.get("tab-baselines").dispatch("click");
  assert.equal(ui.sent.filter((m) => m.type === "oc:baselines" && m.action === "list").length, 1);
  ui.elements.delete("baseline-filter");
  baseline.resolve({ ok: true, baselines: [] });
  await flush();
  assert.equal(ui.get("baseline-table").hidden, true);
  for (const id of ["policy-origins", "policy-denied", "policy-confirm", "policy-confirm-remembered", "sim-tool", "sim-url", "sim-confirm"]) ui.elements.delete(id);
  await ui.get("sim-run").dispatch("click");
  const request = ui.sent.find((m) => m.type === "oc:simulate-policy");
  assert.equal(request.tool, "click");
  assert.equal(request.url, "");
  assert.deepEqual(request.draftPolicy.allowedOrigins, []);
});

test("popup runtime Settings reports provider errors and only clears the key after acknowledged save", async (t) => {
  let keySaved = false;
  let reject = true;
  const ui = await mount(t, { respond: (msg) => {
    if (msg.type !== "oc:chat-config" || !Object.hasOwn(msg, "apiKey")) return undefined;
    if (reject) return { ok: false, error: "Configuration rejected" };
    keySaved = true;
    return { ok: true, config: { provider: msg.provider, providerName: "OpenAI", model: msg.model, maskedKey: "f…e" } };
  } });
  ui.get("ai-api-key").value = "fixture";
  await ui.get("ai-save-key").dispatch("click");
  assert.equal(keySaved, false);
  assert.equal(ui.get("ai-api-key").value, "fixture");
  assert.equal(ui.get("ai-settings-msg").textContent, "Configuration rejected");
  reject = false;
  await ui.get("ai-save-key").dispatch("click");
  assert.equal(keySaved, true);
  assert.equal(ui.get("ai-api-key").value, "");
  assert.equal(ui.get("ai-settings-msg").className, "msg ok");
  assert.doesNotMatch(ui.get("ai-settings-msg").textContent, /fixture/);
  const request = ui.sent.find((m) => m.type === "oc:chat-config" && Object.hasOwn(m, "apiKey"));
  assert.equal(request.provider, "openai");
  assert.equal(request.model, "gpt-4.1-mini");
});

test("popup runtime does not replace a new chat with a late startup-history response", async (t) => {
  const history = deferred();
  const ui = await mount(t, { respond: (msg) => {
    if (msg.type === "oc:chat-history") return history.promise;
    if (msg.type === "oc:chat-send") return { ok: true, reply: "Fresh reply", provider: "openai", model: "gpt-4.1-mini" };
  } });
  assert.equal(ui.sent.filter((m) => m.type === "oc:chat-history").length, 1);
  ui.get("sp-chat-input").value = "Fresh request";
  await ui.get("sp-send-btn").dispatch("click");
  assert.equal(ui.get("sp-live-messages").children.at(-1).textContent, "Fresh reply");
  history.resolve({ ok: true, messages: [{ userPrompt: "Old request", assistantReply: "Old reply" }] });
  await flush();
  assert.equal(ui.get("sp-live-messages").children.at(-1).textContent, "Fresh reply");
});
