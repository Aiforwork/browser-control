import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock } from "../harness.mjs";
import { E } from "../../lib/errors.js";
import {
  APPROVAL_KEY,
  DEFAULT_NEVER_REMEMBER,
  DEFAULT_REQUIRE_CONFIRM,
  POLICY_DEFAULTS,
  POLICY_KEY,
  actionsFor,
  checkPolicy,
  clearApprovals,
  getPolicy,
  normalizePolicy,
  revokeFailedApproval,
  setPolicy,
} from "../../lib/policy.js";

test("DEFAULT_NEVER_REMEMBER and DEFAULT_REQUIRE_CONFIRM cover irreversible Layer 1 actions without breaking downloads:start or cookies:set", () => {
  for (const action of [
    "click",
    "click:submit",
    "fill_form:submit",
    "type:submit",
    "submit",
    "upload_file",
    "navigate",
    "cookies:delete",
    "session_import",
  ]) {
    assert.ok(DEFAULT_NEVER_REMEMBER.includes(action), `DEFAULT_NEVER_REMEMBER missing ${action}`);
  }
  assert.equal(DEFAULT_NEVER_REMEMBER.includes("downloads:start"), false);
  assert.equal(DEFAULT_NEVER_REMEMBER.includes("cookies:set"), false);

  for (const action of [
    "cookies:set",
    "cookies:delete",
    "session_export",
    "click:submit",
    "fill_form:submit",
    "type:submit",
    "submit",
    "upload_file",
  ]) {
    assert.ok(DEFAULT_REQUIRE_CONFIRM.includes(action), `DEFAULT_REQUIRE_CONFIRM missing ${action}`);
  }
});

test("actionsFor emits fill_form:submit for fill_form with submit:true and upload_file when fields include files", () => {
  assert.deepEqual(actionsFor("fill_form", {}), ["fill_form"]);
  assert.deepEqual(actionsFor("fill_form", { submit: false }), ["fill_form"]);
  assert.deepEqual(actionsFor("fill_form", { submit: true }), ["fill_form", "fill_form:submit"]);
  assert.ok(
    actionsFor("fill_form", { fields: [{ selector: "#cv", files: ["C:/cv.pdf"] }] }).includes("upload_file"),
  );
  assert.deepEqual(actionsFor("type", { submit: true }), ["type", "type:submit"]);
  assert.deepEqual(actionsFor("click", { submit: true }), ["click", "click:submit"]);
});

test("§5b dangerous configuration: requireConfirm + requireConfirmRemembered on click never remembers and leaves session storage empty", async () => {
  const mock = createChromeMock();
  await clearApprovals();
  const dangerousPolicy = {
    allowedOrigins: [],
    denied: [],
    requireConfirm: ["click"],
    requireConfirmRemembered: ["click"],
  };

  const first = checkPolicy(dangerousPolicy, {
    tool: "click",
    args: { selector: "#pay-50k" },
    clientId: "ide-pay",
  });
  assert.equal(first.ok, false);
  assert.equal(first.code, E.CONFIRM_REQUIRED);
  assert.equal(first.neverRemembered, true);
  assert.equal(first.details.neverRemembered, true);
  assert.equal(mock.callsOf("storage.session.set").length, 0);

  const confirmed = checkPolicy(dangerousPolicy, {
    tool: "click",
    args: { selector: "#pay-50k", confirm: true },
    clientId: "ide-pay",
  });
  assert.equal(confirmed.ok, true);
  assert.equal(confirmed.neverRemembered, true);
  assert.equal(mock.callsOf("storage.session.set").length, 0);
  assert.equal(mock.state.session[APPROVAL_KEY], undefined);

  const second = checkPolicy(dangerousPolicy, {
    tool: "click",
    args: { selector: "#pay-50m" },
    clientId: "ide-pay",
  });
  assert.equal(second.ok, false);
  assert.equal(second.code, E.CONFIRM_REQUIRED);
  assert.equal(second.neverRemembered, true);
  assert.equal(mock.callsOf("storage.session.set").length, 0);
  assert.equal(mock.state.session[APPROVAL_KEY], undefined);
});

test("wildcard requireConfirmRemembered: ['*'] still cannot remember any DEFAULT_NEVER_REMEMBER action", async () => {
  const mock = createChromeMock();
  await clearApprovals();
  const wildcardPolicy = {
    allowedOrigins: [],
    denied: [],
    requireConfirm: ["click", "navigate", "session_import"],
    requireConfirmRemembered: ["*"],
  };

  const neverCases = [
    { tool: "click", args: { selector: "#buy" } },
    { tool: "click", args: { selector: "#submit-order" } },
    { tool: "fill_form", args: { fields: [{ selector: "#amt", value: "50000" }], submit: true } },
    { tool: "type", args: { selector: "#otp", text: "123456", submit: true } },
    { tool: "submit", args: { ref: "e1" } },
    { tool: "upload_file", args: { ref: "e2", files: ["C:/secret.pdf"] } },
    { tool: "navigate", args: { url: "https://merchant.test/checkout" } },
    { tool: "cookies", args: { action: "delete", domain: "bank.test", name: "sid" } },
    { tool: "session_import", args: { data: { origins: ["https://bank.test"] } } },
  ];

  for (const c of neverCases) {
    const pre = checkPolicy(wildcardPolicy, { ...c, clientId: "ide-wild" });
    assert.equal(pre.ok, false, `${c.tool} should require confirm`);
    assert.equal(pre.code, E.CONFIRM_REQUIRED);
    assert.equal(pre.neverRemembered, true);

    const ok = checkPolicy(wildcardPolicy, { ...c, args: { ...c.args, confirm: true }, clientId: "ide-wild" });
    assert.equal(ok.ok, true, `${c.tool} with confirm:true should succeed`);
    assert.equal(ok.neverRemembered, true);

    const post = checkPolicy(wildcardPolicy, { ...c, clientId: "ide-wild" });
    assert.equal(post.ok, false, `${c.tool} must still require confirm after confirmed call`);
    assert.equal(post.code, E.CONFIRM_REQUIRED);
    assert.equal(post.neverRemembered, true);
  }

  assert.equal(mock.callsOf("storage.session.set").length, 0);
  assert.equal(mock.state.session[APPROVAL_KEY], undefined);
});

test("POLICY_DEFAULTS gates click:submit, fill_form:submit, type:submit, submit, upload_file by default and blocks remembering them", async () => {
  const mock = createChromeMock();
  await clearApprovals();

  const defaultGated = [
    { tool: "click", args: { submit: true }, expectedAction: "click:submit" },
    { tool: "click", args: { type: "submit" }, expectedAction: "click:submit" },
    { tool: "click", args: { selector: "#checkout-submit" }, expectedAction: "click:submit" },
    { tool: "fill_form", args: { fields: [{ selector: "#a", value: "1" }], submit: true }, expectedAction: "fill_form:submit" },
    { tool: "type", args: { selector: "#q", text: "pay", submit: true }, expectedAction: "type:submit" },
    { tool: "submit", args: { ref: "e5" }, expectedAction: "submit" },
    { tool: "upload_file", args: { ref: "e6", files: ["C:/id.png"] }, expectedAction: "upload_file" },
    { tool: "cdp_raw", args: { method: "DOM.setFileInputFiles", params: {} }, expectedAction: "upload_file" },
  ];

  for (const c of defaultGated) {
    const deniedDefault = checkPolicy({ ...POLICY_DEFAULTS }, { tool: c.tool, args: c.args, clientId: "ide-def" });
    assert.equal(deniedDefault.ok, false);
    assert.equal(deniedDefault.code, E.CONFIRM_REQUIRED);
    assert.equal(deniedDefault.details.action, c.expectedAction);
    assert.equal(deniedDefault.neverRemembered, true);

    const policyWithRemember = {
      ...POLICY_DEFAULTS,
      requireConfirmRemembered: [c.expectedAction],
    };
    const confirmed = checkPolicy(policyWithRemember, {
      tool: c.tool,
      args: { ...c.args, confirm: true },
      clientId: "ide-def",
    });
    assert.equal(confirmed.ok, true);
    assert.equal(confirmed.neverRemembered, true);

    const retry = checkPolicy(policyWithRemember, { tool: c.tool, args: c.args, clientId: "ide-def" });
    assert.equal(retry.ok, false);
    assert.equal(retry.code, E.CONFIRM_REQUIRED);
    assert.equal(retry.details.action, c.expectedAction);
  }

  assert.equal(mock.callsOf("storage.session.set").length, 0);
  assert.equal(mock.state.session[APPROVAL_KEY], undefined);

  // Non-submit click, fill_form, and type remain ungated by POLICY_DEFAULTS.
  assert.equal(checkPolicy({ ...POLICY_DEFAULTS }, { tool: "click", args: { ref: "e1" } }).ok, true);
  assert.equal(
    checkPolicy({ ...POLICY_DEFAULTS }, { tool: "fill_form", args: { fields: [{ ref: "e2", value: "abc" }] } }).ok,
    true,
  );
  assert.equal(checkPolicy({ ...POLICY_DEFAULTS }, { tool: "type", args: { ref: "e2", text: "abc" } }).ok, true);
});

test("custom neverRemember overrides requireConfirmRemembered for downloads:start while preserving cookies:set & sibling actions", async () => {
  const mock = createChromeMock();
  await clearApprovals();

  const policy = {
    allowedOrigins: [],
    denied: [],
    requireConfirm: ["downloads", "cookies:set"],
    requireConfirmRemembered: ["downloads", "cookies:set"],
    neverRemember: ["downloads:start"],
  };

  assert.equal(
    checkPolicy(policy, { tool: "downloads", args: { action: "start", confirm: true }, clientId: "ide-c" }).ok,
    true,
  );
  const startAgain = checkPolicy(policy, { tool: "downloads", args: { action: "start" }, clientId: "ide-c" });
  assert.equal(startAgain.ok, false);
  assert.equal(startAgain.code, E.CONFIRM_REQUIRED);
  assert.equal(startAgain.neverRemembered, true);
  assert.equal(mock.state.session[APPROVAL_KEY]?.["ide-c"]?.["downloads:start"], undefined);

  // Sibling action downloads:cancel and cookies:set remain rememberable.
  assert.equal(
    checkPolicy(policy, { tool: "downloads", args: { action: "cancel", confirm: true }, clientId: "ide-c" }).ok,
    true,
  );
  const cancelAgain = checkPolicy(policy, { tool: "downloads", args: { action: "cancel" }, clientId: "ide-c" });
  assert.equal(cancelAgain.ok, true);
  assert.equal(cancelAgain.neverRemembered, false);

  assert.equal(
    checkPolicy(policy, { tool: "cookies", args: { action: "set", confirm: true }, clientId: "ide-c" }).ok,
    true,
  );
  const cookieAgain = checkPolicy(policy, { tool: "cookies", args: { action: "set" }, clientId: "ide-c" });
  assert.equal(cookieAgain.ok, true);
  assert.equal(cookieAgain.neverRemembered, false);
  assert.ok(mock.state.session[APPROVAL_KEY]["ide-c"]["cookies:set"] > 0);
});

test("normalizePolicy, sanitize, and setPolicy validate and preserve neverRemember", async () => {
  createChromeMock();
  assert.throws(() => normalizePolicy({ neverRemember: ["click;drop"] }), /action glob/);

  const saved = await setPolicy({
    requireConfirm: ["downloads:start"],
    requireConfirmRemembered: ["downloads:start"],
    neverRemember: ["downloads:start"],
  });
  assert.deepEqual(saved.neverRemember, ["downloads:start"]);

  const patched = await setPolicy({ denied: ["evaluate"] });
  assert.deepEqual(patched.neverRemember, ["downloads:start"]);
  assert.deepEqual((await getPolicy()).neverRemember, ["downloads:start"]);

  await chrome.storage.local.set({
    [POLICY_KEY]: {
      allowedOrigins: ["://broken"],
      denied: [],
      requireConfirm: ["downloads:start"],
      neverRemember: ["downloads:start", "bad;glob"],
    },
  });
  const sanitized = await getPolicy();
  assert.equal(sanitized.broken, true);
  assert.deepEqual(sanitized.neverRemember, ["downloads:start"]);

  const fixed = await setPolicy({ allowedOrigins: ["https://ok.test"] });
  assert.equal(fixed.broken, undefined);
  assert.deepEqual(fixed.neverRemember, ["downloads:start"]);
});

test("downloads:start and cookies:set remain rememberable without neverRemember, and pre-seeded neverRemember entries cannot bypass checkPolicy", async () => {
  createChromeMock({
    sessionStorage: {
      [APPROVAL_KEY]: {
        "ide-seed": {
          click: Date.now(),
          "click:submit": Date.now(),
          "cookies:set": Date.now(),
        },
      },
    },
  });
  const policy = await setPolicy({
    requireConfirm: ["click", "cookies:set", "downloads:start"],
    requireConfirmRemembered: ["click", "click:submit", "cookies:set", "downloads:start"],
  });

  // Pre-seeded click and click:submit approvals in storage still refuse unconfirmed calls.
  const clickBlocked = checkPolicy(policy, { tool: "click", args: { selector: "#pay" }, clientId: "ide-seed" });
  assert.equal(clickBlocked.ok, false);
  assert.equal(clickBlocked.code, E.CONFIRM_REQUIRED);
  assert.equal(clickBlocked.neverRemembered, true);

  const submitBlocked = checkPolicy(policy, { tool: "click", args: { submit: true }, clientId: "ide-seed" });
  assert.equal(submitBlocked.ok, false);
  assert.equal(submitBlocked.code, E.CONFIRM_REQUIRED);
  assert.equal(submitBlocked.neverRemembered, true);

  // Pre-seeded cookies:set approval works, and new downloads:start approval remembers.
  assert.equal(checkPolicy(policy, { tool: "cookies", args: { action: "set" }, clientId: "ide-seed" }).ok, true);
  assert.equal(
    checkPolicy(policy, { tool: "downloads", args: { action: "start", confirm: true }, clientId: "ide-seed" }).ok,
    true,
  );
  assert.equal(checkPolicy(policy, { tool: "downloads", args: { action: "start" }, clientId: "ide-seed" }).ok, true);

  assert.equal(revokeFailedApproval(policy, { tool: "click", args: { confirm: true }, clientId: "ide-seed" }), false);
  assert.equal(revokeFailedApproval(policy, { tool: "downloads", args: { action: "start", confirm: true }, clientId: "ide-seed" }), true);
  assert.equal(checkPolicy(policy, { tool: "downloads", args: { action: "start" }, clientId: "ide-seed" }).code, E.CONFIRM_REQUIRED);
});

test("adversarial bypasses closed: non-boolean submit, selector variants, emulate upload_image/computer, cdp_raw Target.createTarget & Storage cookies, newline glob", () => {
  for (const truthy of ["true", "1", "yes", 1]) {
    assert.ok(actionsFor("type", { submit: truthy }).includes("type:submit"), `type submit=${JSON.stringify(truthy)}`);
    assert.ok(actionsFor("click", { submit: truthy }).includes("click:submit"), `click submit=${JSON.stringify(truthy)}`);
    assert.ok(actionsFor("fill_form", { submit: truthy }).includes("fill_form:submit"), `fill_form submit=${JSON.stringify(truthy)}`);
    assert.equal(checkPolicy({ ...POLICY_DEFAULTS }, { tool: "type", args: { ref: "e1", text: "1", submit: truthy } }).code, E.CONFIRM_REQUIRED);
  }
  assert.equal(actionsFor("type", { submit: "false" }).includes("type:submit"), false);
  assert.equal(actionsFor("type", { submit: "0" }).includes("type:submit"), false);

  for (const clickArgs of [
    { type: "SUBMIT" },
    { selector: "#btn_submit" },
    { selector: "#submitOrder" },
    { selector: "#btnSUBMIT" },
    { healName: "btnSubmit" },
    { healName: "btnSUBMIT" },
  ]) {
    assert.ok(actionsFor("click", clickArgs).includes("click:submit"), JSON.stringify(clickArgs));
  }

  assert.ok(actionsFor("emulate", { action: "upload_image" }).includes("upload_file"));
  assert.ok(actionsFor("emulate", { action: "file_upload" }).includes("upload_file"));
  assert.equal(checkPolicy({ ...POLICY_DEFAULTS }, { tool: "emulate", args: { action: "upload_image" } }).code, E.CONFIRM_REQUIRED);
  assert.equal(checkPolicy({ ...POLICY_DEFAULTS }, { tool: "emulate", args: { action: "file_upload" } }).code, E.CONFIRM_REQUIRED);
  assert.ok(actionsFor("emulate", { action: "computer", subAction: "left_click" }).includes("click"));
  assert.ok(actionsFor("emulate", { action: "computer", subAction: "screenshot" }).includes("screenshot:unredacted"));
  assert.ok(actionsFor("emulate", { action: "computer", subAction: "zoom" }).includes("screenshot:unredacted"));

  const targetCreate = checkPolicy(
    { allowedOrigins: ["https://ok.test"], denied: ["navigate"], requireConfirm: ["navigate"] },
    { tool: "cdp_raw", args: { method: "Target.createTarget", params: { url: "https://evil.test/" } } },
  );
  assert.equal(targetCreate.code, E.POLICY_DENIED);
  assert.equal(targetCreate.reason, "origin_not_allowed");
  assert.ok(actionsFor("cdp_raw", { method: "Target.createTarget" }).includes("navigate"));
  assert.ok(actionsFor("cdp_raw", { method: "Target.createTarget" }).includes("tabs_open"));
  assert.ok(actionsFor("cdp_raw", { method: "Browser.setDownloadBehavior" }).includes("downloads"));

  const storageDel = checkPolicy(
    { allowedOrigins: ["https://ok.test"], denied: [], requireConfirm: [] },
    { tool: "cdp_raw", args: { method: "Storage.deleteCookies", params: { url: "https://evil.test/x" } } },
  );
  assert.equal(storageDel.code, E.POLICY_DENIED);
  assert.equal(storageDel.reason, "origin_not_allowed");

  const storageClear = checkPolicy(
    { allowedOrigins: ["https://ok.test"], denied: [], requireConfirm: [] },
    { tool: "cdp_raw", args: { method: "Storage.clearCookies", params: {} }, tabUrl: "https://evil.test/" },
  );
  assert.equal(storageClear.code, E.POLICY_DENIED);
  assert.equal(storageClear.reason, "origin_not_allowed");

  assert.equal(
    checkPolicy(
      { allowedOrigins: [], denied: ["webmcp_call:*"], requireConfirm: [] },
      { tool: "webmcp_call", args: { name: "foo\nbar" } },
    ).code,
    E.POLICY_DENIED,
  );
});
