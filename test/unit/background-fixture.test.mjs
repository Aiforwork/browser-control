import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const scriptPath = new URL("../fixtures/background-control.mjs", import.meta.url);
const htmlPath = new URL("../fixtures/background-control.html", import.meta.url);

// Tests verify fixture bookkeeping only. Real browser delivery/trust/focus is
// measured separately; this minimal DOM is deliberately not a browser oracle.
function fixture({ href = "http://127.0.0.1/background-control.html", historyReplaceThrows = false, frameDocumentAvailable = true, frameInputAvailable = true, sessionStorage = new Map() } = {}) {
  const timers = new Map();
  let timer = 0;
  const navigation = { count: 0 };
  class Node {
    constructor(id = "") { this.id = id; this.value = ""; this.textContent = ""; this.scrollTop = 0; this.listeners = new Map(); this.type = "text"; }
    addEventListener(type, fn) { const list = this.listeners.get(type) ?? []; list.push(fn); this.listeners.set(type, list); }
    emit(type, more = {}) { const event = { type, target: this, isTrusted: false, preventDefault() {}, ...more }; for (const fn of this.listeners.get(type) ?? []) fn(event); }
    replaceChildren(...nodes) { this.children = nodes; }
    remove() { this.removed = true; }
    setAttribute(k, v) { this[k] = v; }
  }
  const ids = new Map();
  const doc = new Node();
  doc.getElementById = id => { if (!ids.has(id)) ids.set(id, new Node(id)); return ids.get(id); };
  doc.createElement = () => new Node();
  const frameDoc = new Node();
  const frameIds = new Map();
  frameDoc.getElementById = id => { if (id !== "frame-input" || !frameInputAvailable) return null; if (!frameIds.has(id)) frameIds.set(id, new Node(id)); return frameIds.get(id); };
  const frame = doc.getElementById("test-frame");
  if (frameDocumentAvailable) frame.contentDocument = frameDoc;
  doc.visibilityState = "visible";
  doc.hasFocus = () => true;
  const location = { href, assign(next) { this.href = next; navigation.count++; }, replace(next) { this.href = next; navigation.count++; } };
  const context = vm.createContext({ document: doc, location, URL, sessionStorage: { getItem(key) { return sessionStorage.get(key) ?? null; }, setItem(key, value) { sessionStorage.set(key, String(value)); }, removeItem(key) { sessionStorage.delete(key); } }, history: { replaceState(_state, _title, next) { if (historyReplaceThrows) throw new Error("opaque origin"); location.href = next; } }, performance: { now: () => 7 },
    setTimeout(fn) { timers.set(++timer, fn); return timer; }, clearTimeout(id) { timers.delete(id); },
    addEventListener() {}, scrollX: 0, scrollY: 0 });
  vm.runInContext(fs.readFileSync(scriptPath, "utf8"), context, { filename: "background-control.mjs" });
  return { api: context.__backgroundFixture, doc, ids, timers, frame, frameDoc, sessionStorage, setFrameInputAvailable(value) { frameInputAvailable = value; }, location, navigation, flush() { const tasks = [...timers.values()]; timers.clear(); for (const fn of tasks) fn(); } };
}

test("fixture is offline classic-script HTML with genuine native controls", () => {
  const html = fs.readFileSync(htmlPath, "utf8");
  for (const id of ["plain-input", "foreground-input", "textarea", "editor", "scroll-box", "replace-spa", "submit-form", "auth-state", "auth-start", "auth-complete-mfa", "test-frame"])
    assert.ok(html.includes(`id="${id}"`), id);
  assert.match(html, /<script src="background-control\.mjs"><\/script>/);
  assert.doesNotMatch(html, /https?:\/\/|type="module"|action="https|\son[a-z]+\s*=/i);
  const { api, doc } = fixture();
  assert.equal(api.snapshot().capabilities.sameDocumentFrameReadable, true, "already-loaded srcdoc is attached immediately");
  assert.equal(doc.getElementById("dummy-mfa-otp").removed, true, "inactive hidden OTP controls do not masquerade as an MFA challenge");
});

test("navigation evidence strips query parameters while preserving the dummy acknowledgement id", () => {
  const { api } = fixture({ href: "http://127.0.0.1/background-control.html?token=private&ack=1%3A1" });
  const snap = api.snapshot();
  assert.equal(snap.navigation.url, "http://127.0.0.1/background-control.html");
  assert.equal(snap.navigation.acknowledgementId, "1:1");
  assert.ok(!JSON.stringify(snap).includes("private"));
});

test("iframe support stays unavailable until a later document load", () => {
  const f = fixture({ frameDocumentAvailable: false });
  assert.equal(f.api.snapshot().capabilities.sameDocumentFrameReadable, false);
  f.frame.contentDocument = f.frameDoc;
  f.frame.emit("load");
  assert.equal(f.api.snapshot().capabilities.sameDocumentFrameReadable, true);
  f.frameDoc.emit("click", { target: { id: "frame-click" } });
  assert.equal(f.api.snapshot().events.at(-1).scope, "frame");
});

test("iframe support stays unavailable while the accessible frame is still blank", () => {
  const f = fixture({ frameInputAvailable: false });
  assert.equal(f.api.snapshot().capabilities.sameDocumentFrameReadable, false);
  f.frame.emit("load");
  assert.equal(f.api.snapshot().capabilities.sameDocumentFrameReadable, false);
  f.setFrameInputAvailable(true);
  f.frame.emit("load");
  assert.equal(f.api.snapshot().capabilities.sameDocumentFrameReadable, true);
});

test("event ledger is bounded and does not retain text, keys, clipboard or paths", () => {
  const { api, doc } = fixture();
  const target = { id: "plain-input", value: "SECRET", textContent: "SECRET" };
  for (let i = 0; i < 205; i++) doc.emit("input", { target, isTrusted: i % 2 === 0, data: "SECRET", key: "SECRET" });
  const snap = api.snapshot();
  assert.equal(snap.events.length, 200);
  assert.equal(snap.droppedEvents, 5);
  assert.equal(snap.eventCount, 205);
  assert.equal(snap.events[0].sequence, 6);
  assert.equal(snap.events.at(-1).isTrusted, true);
  assert.ok(!JSON.stringify(snap).includes("SECRET"));
  snap.events[0].type = "tampered";
  assert.equal(api.snapshot().events[0].type, "input");
});

test("submit acknowledgement counts each application submit exactly once", () => {
  const f = fixture();
  f.doc.getElementById("submit-form").emit("submit");
  f.doc.getElementById("submit-form").emit("submit");
  let snap = f.api.snapshot();
  assert.equal(snap.submitCount, 2);
  assert.equal(snap.ackCount, 0);
  assert.equal(snap.pendingSubmits, 2);
  f.flush(); snap = f.api.snapshot();
  assert.equal(snap.ackCount, 2);
  assert.equal(snap.pendingSubmits, 0);
  assert.equal(snap.lastAckId, `${snap.runId}:2`);
});

test("delayed submit performs a same-origin document redirect with a durable non-sensitive acknowledgement marker", () => {
  const f = fixture({ href: "http://127.0.0.1/background-control.html?private=do-not-forward#old" });
  f.doc.getElementById("plain-input").value = "private-value-must-not-enter-the-ack-url";
  f.doc.getElementById("submit-form").emit("submit");
  assert.equal(f.api.snapshot().ackCount, 0, "acknowledgement must wait for the configured timer");
  assert.equal(f.navigation.count, 0, "the page must not redirect before acknowledgement");
  f.flush();
  const afterSubmit = f.api.snapshot();
  const acknowledgementId = "1:1";
  assert.equal(afterSubmit.ackCount, 1);
  assert.equal(afterSubmit.lastAckId, acknowledgementId);
  assert.equal(afterSubmit.navigation.acknowledgementId, acknowledgementId);
  assert.equal(afterSubmit.navigation.verified, true);
  assert.equal(new URL(f.location.href).searchParams.get("ack"), acknowledgementId);
  assert.equal(new URL(f.location.href).searchParams.has("private"), false);
  assert.equal(new URL(f.location.href).hash, "");
  assert.ok(!f.location.href.includes("private-value"), "redirect carries no field value");
  assert.equal(f.navigation.count, 1, "one application acknowledgement causes one document navigation");

  const reloaded = fixture({ href: f.location.href }).api.snapshot();
  assert.equal(reloaded.navigation.acknowledgementId, acknowledgementId, "the result remains observable after document reload");
  assert.equal(reloaded.navigation.verified, true);
  assert.equal(reloaded.runId, 2, "a redirected fixture starts a new run identity");
  assert.ok(!JSON.stringify(reloaded).includes("file:///D:"), "the fixture snapshot must not expose a local path");
});

test("reset cancels pending submit acknowledgements and gives a new run identity", () => {
  const f = fixture();
  f.doc.getElementById("submit-form").emit("submit");
  const old = f.api.snapshot().runId;
  f.api.reset(); f.flush();
  const snap = f.api.snapshot();
  assert.notEqual(snap.runId, old);
  assert.equal(snap.submitCount, 0);
  assert.equal(snap.ackCount, 0);
  assert.equal(snap.pendingSubmits, 0);
  assert.equal(snap.navigation.acknowledgementId, null);
  assert.equal(new URL(f.location.href).searchParams.has("ack"), false);
  assert.equal(f.navigation.count, 0, "reset cancels pending submit and redirect work");
});

test("reset after redirect removes the durable acknowledgement marker", () => {
  const f = fixture();
  f.doc.getElementById("submit-form").emit("submit");
  f.flush();
  assert.equal(f.api.snapshot().navigation.verified, true);
  f.api.reset();
  assert.equal(f.api.snapshot().navigation.verified, false);
  const afterResetReload = fixture({ href: f.location.href }).api.snapshot();
  assert.equal(afterResetReload.navigation.acknowledgementId, null);
  assert.equal(afterResetReload.navigation.verified, false);
});

test("reset on an opaque local-file origin falls back to same-fixture navigation without the marker", () => {
  const f = fixture({ href: "file:///D:/fixture/background-control.html?ack=1%3A1", historyReplaceThrows: true });
  assert.equal(f.api.snapshot().navigation.verified, true);
  f.api.reset();
  assert.equal(f.location.href, "file:///D:/fixture/background-control.html");
  assert.equal(f.navigation.count, 1);
  const afterResetReload = fixture({ href: f.location.href }).api.snapshot();
  assert.equal(afterResetReload.navigation.acknowledgementId, null);
});

test("SPA replacement, clicks and auth transitions have independent observable state", () => {
  const f = fixture();
  const before = f.api.snapshot().revision;
  f.doc.getElementById("replace-spa").emit("click");
  f.doc.getElementById("click-target").emit("click");
  f.doc.getElementById("auth-state").value = "mfa_required";
  f.doc.getElementById("auth-state").emit("change");
  const snap = f.api.snapshot();
  assert.equal(snap.revision, before + 1);
  assert.equal(snap.clickCount, 1);
  assert.equal(snap.authState, "mfa_required");
  assert.equal(snap.capabilities.reactControlledField, false);
  assert.equal(snap.capabilities.oopif, false);
});

test("dummy auth redirect pauses at MFA and resumes only with the same fixture identity checkpoint", () => {
  const start = fixture();
  start.doc.getElementById("auth-start").emit("click");
  assert.equal(new URL(start.location.href).searchParams.get("auth"), "mfa");

  const mfa = fixture({ href: start.location.href, sessionStorage: start.sessionStorage });
  assert.equal(mfa.api.snapshot().authState, "mfa_required");
  assert.equal(mfa.api.snapshot().authFlow.stage, "mfa_required");
  assert.equal(mfa.doc.getElementById("dummy-mfa-otp").removed, undefined, "the active MFA challenge retains its one-time-code field");
  assert.equal(mfa.doc.getElementById("auth-result")["data-authenticated"], "false");
  mfa.doc.getElementById("auth-complete-mfa").emit("click");
  assert.equal(mfa.doc.getElementById("dummy-mfa-otp").removed, true, "a completed MFA step removes its OTP control before resume");
  const resumeUrl = new URL(mfa.location.href);
  assert.equal(resumeUrl.searchParams.get("auth"), "resume");
  assert.equal(resumeUrl.searchParams.get("checkpoint"), "dummy-auth-checkpoint-v1");

  const resumedFixture = fixture({ href: mfa.location.href, sessionStorage: mfa.sessionStorage });
  const resumed = resumedFixture.api.snapshot();
  assert.equal(resumed.authState, "authenticated");
  assert.equal(resumedFixture.doc.getElementById("dummy-mfa-otp").removed, true, "resumed authentication has no stale hidden OTP field");
  assert.deepEqual({ ...resumed.authFlow }, { stage: "resumed", checkpointVerified: true });
  assert.ok(!JSON.stringify(resumed).includes("password"));

  const tampered = new URL(mfa.location.href);
  tampered.searchParams.set("checkpoint", "wrong-checkpoint");
  const rejected = fixture({ href: tampered.href, sessionStorage: mfa.sessionStorage }).api.snapshot();
  assert.equal(rejected.authState, "logged_out");
  assert.deepEqual({ ...rejected.authFlow }, { stage: "resume_rejected", checkpointVerified: false });
});

test("field state excludes values unless explicitly requested and refuses secret fields", () => {
  const f = fixture();
  const field = f.doc.getElementById("plain-input");
  field.value = "dummy token";
  assert.equal(f.api.readField("plain-input").length, 11);
  assert.equal(f.api.readField("plain-input").value, undefined);
  assert.equal(f.api.readField("plain-input", { includeValue: true }).value, "dummy token");
  assert.throws(() => f.api.readField("not-a-measured-field"), /Unknown/);
  field.type = "password";
  assert.throws(() => f.api.readField("plain-input", { includeValue: true }), /sensitive/);
});
