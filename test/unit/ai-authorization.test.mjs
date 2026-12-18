import test from "node:test";
import assert from "node:assert/strict";
import { createAiMutationAuthorizer, createAiPageReadAuthorizer } from "../../lib/ai/authorization.mjs";
import { E } from "../../lib/errors.js";

const allowAll = { allowedOrigins: [], denied: [], requireConfirm: [] };

function makeAuthorizer(overrides = {}) {
  const events = [];
  const authorize = createAiMutationAuthorizer({
    leases: {
      async ensureLoaded() { events.push("lease-loaded"); },
      assertOwnerMayDispatch(tabId, clientId, options) { events.push(["lease", tabId, clientId, options.mutating]); }
    },
    getPolicy: async () => allowAll,
    getTab: async (tabId) => ({ id: tabId, url: "https://allowed.test/page" }),
    hasFileAccess: async () => false,
    ...overrides
  });
  return { authorize, events };
}

test("AI page mutation checks the lease before policy-authorized dispatch", async () => {
  const { authorize, events } = makeAuthorizer();
  const result = await authorize({ tabId: 7, clientId: "chat-a", tool: "chat_word_edit", confirm: true });
  assert.equal(result.tabId, 7);
  assert.equal(result.url, "https://allowed.test/page");
  assert.deepEqual(events, ["lease-loaded", ["lease", 7, "chat-a", true]]);
});

test("AI page mutation obeys the configured current-origin allowlist", async () => {
  const { authorize } = makeAuthorizer({ getPolicy: async () => ({ ...allowAll, allowedOrigins: ["https://other.test"] }) });
  await assert.rejects(() => authorize({ tabId: 7, tool: "chat_word_edit" }), (error) => error.code === E.POLICY_DENIED);
});

test("AI page mutation cannot bypass a lease owned by another client", async () => {
  let tabReads = 0;
  const { authorize } = makeAuthorizer({ leases: {
    async ensureLoaded() {},
    assertOwnerMayDispatch() { throw Object.assign(new Error("leased"), { code: E.TAB_LEASED }); }
  }, getTab: async (id) => { tabReads++; return { id, url: "https://allowed.test" }; } });
  await assert.rejects(() => authorize({ tabId: 7, clientId: "chat-b", tool: "chat_word_edit" }), (error) => error.code === E.TAB_LEASED);
  assert.equal(tabReads, 0);
});

test("AI email submission requires an explicit one-shot confirmation", async () => {
  const { authorize } = makeAuthorizer();
  await assert.rejects(() => authorize({ tabId: 7, tool: "chat_email_compose" }), (error) => error.code === E.CONFIRM_REQUIRED);
  const result = await authorize({ tabId: 7, tool: "chat_email_compose", confirm: true });
  assert.equal(result.tabId, 7);
});

test("AI selector clicks require confirmation even when submit is not declared", async () => {
  const { authorize } = makeAuthorizer();
  await assert.rejects(() => authorize({
    tabId: 7,
    tool: "chat_browser_action",
    args: { action: { type: "click", selector: "#place-order" } }
  }), (error) => error.code === E.CONFIRM_REQUIRED && error.details.effectState === "not_sent");
  const allowed = await authorize({
    tabId: 7,
    tool: "chat_browser_action",
    args: { action: { type: "click", selector: "#place-order" } },
    confirm: true
  });
  assert.equal(allowed.tabId, 7);
});

test("AI context file attachment does not use the host-page upload approval", async () => {
  const { authorize } = makeAuthorizer();
  const allowed = await authorize({ tabId: 7, tool: "chat_file_upload" });
  assert.equal(allowed.tabId, 7);
});

test("AI page file upload is distinct from chat attachment and requires confirmation", async () => {
  const { authorize } = makeAuthorizer();
  await assert.rejects(() => authorize({ tabId: 7, tool: "chat_page_file_upload", args: { selector: "" }, confirm: true }),
    (error) => error.code === E.BAD_ARGS && error.details.effectState === "not_sent" && error.details.reason === "target_selector_required");
  await assert.rejects(() => authorize({ tabId: 7, tool: "chat_page_file_upload", args: { selector: "#resume" } }),
    (error) => error.code === E.CONFIRM_REQUIRED && error.details.effectState === "not_sent");
  const allowed = await authorize({ tabId: 7, tool: "chat_page_file_upload", args: { selector: "#resume" }, confirm: true });
  assert.equal(allowed.tabId, 7);
});

test("AI custom policy rules still apply when a chat action is mapped to a built-in risky action", async () => {
  const { authorize } = makeAuthorizer({ getPolicy: async () => ({ ...allowAll, denied: ["chat_email_compose"] }) });
  await assert.rejects(() => authorize({ tabId: 7, tool: "chat_email_compose", confirm: true }), (error) => error.code === E.POLICY_DENIED);
});

test("AGI feature identifiers retain upload and submit confirmations", async () => {
  const { authorize } = makeAuthorizer();
  await assert.rejects(() => authorize({ tabId: 7, tool: "chat_agi_feature", args: { featureId: 1, selector: "#resume" } }), (error) => error.code === E.CONFIRM_REQUIRED);
  await assert.rejects(() => authorize({ tabId: 7, tool: "chat_agi_feature", args: { featureId: 2 } }), (error) => error.code === E.CONFIRM_REQUIRED);
});

test("Word and PowerPoint edits require one-shot user confirmation", async () => {
  const { authorize } = makeAuthorizer();
  for (const tool of ["chat_word_edit", "chat_ppt_create"]) {
    await assert.rejects(() => authorize({ tabId: 7, tool }), (error) => error.code === E.CONFIRM_REQUIRED);
    assert.equal((await authorize({ tabId: 7, tool, confirm: true })).tabId, 7);
  }
});

test("unreviewed AGI feature identifiers fail closed before a page effect", async () => {
  const { authorize } = makeAuthorizer();
  await assert.rejects(() => authorize({ tabId: 7, tool: "chat_agi_feature", args: { featureId: 19 }, confirm: true }),
    (error) => error.code === E.UNSUPPORTED && error.details.effectState === "not_sent");
});

test("AI page read authorization checks the lease and current document origin", async () => {
  const events = [];
  const authorize = createAiPageReadAuthorizer({
    leases: {
      async ensureLoaded() { events.push("lease-loaded"); },
      assertOwnerMayDispatch(tabId, clientId, options) { events.push(["lease", tabId, clientId, options.readOnly, options.mutating]); }
    },
    getPolicy: async () => ({ ...allowAll, allowedOrigins: ["https://other.test"] }),
    getTab: async (id) => ({ id, url: "https://allowed.test/private" })
  });
  await assert.rejects(() => authorize({ tabId: 7, clientId: "reader" }), (error) => error.code === E.POLICY_DENIED);
  assert.deepEqual(events, ["lease-loaded", ["lease", 7, "reader", true, false]]);
});

test("AI page read authorization fails closed when Chrome file access is off", async () => {
  const authorize = createAiPageReadAuthorizer({
    getPolicy: async () => allowAll,
    getTab: async (id) => ({ id, url: "file:///D:/fixture.html" }),
    hasFileAccess: async () => false
  });
  await assert.rejects(() => authorize({ tabId: 7 }), (error) => error.code === E.UNSUPPORTED && error.details.effectState === "not_sent");
});

test("AI mutation on a local file fails closed when Chrome permission is false or unknown", async () => {
  for (const permission of [false, null]) {
    const { authorize } = makeAuthorizer({
      getTab: async (id) => ({ id, url: "file:///D:/private/document.html" }),
      hasFileAccess: async () => permission
    });
    await assert.rejects(() => authorize({ tabId: 7, tool: "chat_word_edit" }), (error) =>
      error.code === E.UNSUPPORTED && error.details.effectState === "not_sent"
    );
  }
});

test("AI browser navigation checks the resolved file destination permission", async () => {
  const { authorize } = makeAuthorizer();
  await assert.rejects(() => authorize({
    tabId: 7,
    tool: "chat_browser_action",
    args: { action: { type: "navigate", url: "file:///D:/private/next.html" } }
  }), (error) => error.code === E.UNSUPPORTED && error.details.effectState === "not_sent");
});
