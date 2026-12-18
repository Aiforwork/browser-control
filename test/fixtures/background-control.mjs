// Classic browser script despite the .mjs filename: no imports or exports.
// Test support only. No extension/agent ownership or human-attribution claims.
(function () {
  "use strict";
  const doc = globalThis.document;
  const byId = id => doc.getElementById(id);
  const startingUrl = new URL(globalThis.location.href);
  const startingAckId = startingUrl.searchParams.get("ack");
  let redirectAckId = /^[1-9]\d{0,8}:[1-9]\d{0,8}$/.test(startingAckId ?? "") ? startingAckId : null;
  const measured = new Set(["plain-input", "foreground-input", "textarea", "editor", "spa-input", "frame-input"]);
  const eventTypes = ["pointerdown", "pointerup", "click", "beforeinput", "input", "change", "keydown", "keyup", "compositionstart", "compositionend", "paste", "drop", "focusin", "focusout", "scroll", "submit", "visibilitychange"];
  const timers = new Set();
  const events = [];
  let runId = redirectAckId ? Number(redirectAckId.split(":")[0]) + 1 : 1;
  let revision = 1, eventCount = 0, droppedEvents = 0;
  let clickCount = 0, submitCount = 0, ackCount = 0, lastAckId = null;
  let authState = "logged_out", authStage = "idle", authResumeVerified = false, frameReadable = false;
  const authCheckpointKey = "background-control-dummy-auth-checkpoint";
  const authStep = startingUrl.searchParams.get("auth");
  const authCheckpoint = startingUrl.searchParams.get("checkpoint");
  if (authStep === "mfa") { authState = "mfa_required"; authStage = "mfa_required"; }
  if (authStep === "resume") {
    try {
      const saved = JSON.parse(globalThis.sessionStorage?.getItem(authCheckpointKey) ?? "null");
      authResumeVerified = saved?.checkpoint === authCheckpoint && saved?.identity === "fixture-user" && authCheckpoint === "dummy-auth-checkpoint-v1";
    } catch { authResumeVerified = false; }
    authState = authResumeVerified ? "authenticated" : "logged_out";
    authStage = authResumeVerified ? "resumed" : "resume_rejected";
  }
  // Keep the synthetic OTP control present only while the fixture is actually
  // paused at MFA. Hidden controls otherwise make auth_state report a false MFA.
  if (authStage !== "mfa_required") byId("dummy-mfa-otp")?.remove();
  const clock = () => Math.round(performance.now() * 1000) / 1000;

  function record(event, scope = "main") {
    eventCount++;
    // IDs come exclusively from this fixture; arbitrary names/paths/contents
    // are not copied from an event, even if a test changes its target node.
    const rawId = event.target?.id ?? "";
    const target = measured.has(rawId) || ["click-target", "submit-target", "submit-form", "replace-spa", "scroll-box", "frame-click"].includes(rawId) ? rawId : null;
    events.push({ sequence: eventCount, atMs: clock(), type: event.type,
      target, scope, isTrusted: event.isTrusted === true, revision,
      visibility: doc.visibilityState, pageFocused: doc.hasFocus() });
    if (events.length > 200) { events.shift(); droppedEvents++; }
  }
  const attachedDocuments = new WeakSet();
  function attachDocument(document, scope) {
    if (!document || attachedDocuments.has(document)) return;
    attachedDocuments.add(document);
    for (const type of eventTypes) document.addEventListener(type, event => record(event, scope), true);
  }
  attachDocument(doc, "main");
  for (const type of ["focus", "blur", "pageshow", "pagehide", "hashchange", "popstate"])
    globalThis.addEventListener(type, event => record(event));

  function render() {
    byId("result").textContent = `run=${runId} revision=${revision} clicks=${clickCount} submits=${submitCount} acknowledged=${ackCount} pending=${timers.size} redirectAck=${redirectAckId ?? "none"}`;
    byId("auth-result").textContent = authState;
    byId("auth-result").setAttribute("data-authenticated", authState === "authenticated" ? "true" : "false");
    byId("auth-flow-result").textContent = authStage;
    byId("dummy-mfa-field").hidden = authStage !== "mfa_required";
    byId("auth-complete-mfa").hidden = authStage !== "mfa_required";
  }
  byId("click-target").addEventListener("click", () => { clickCount++; render(); });
  byId("submit-form").addEventListener("submit", event => {
    event.preventDefault();
    const id = `${runId}:${++submitCount}`, submittedRun = runId;
    const delay = Math.max(0, Math.min(5000, Number(byId("ack-delay").value) || 0));
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (runId !== submittedRun) return;
      ackCount++; lastAckId = id; redirectAckId = id;
      const target = new URL(globalThis.location.href);
      target.search = "";
      target.hash = "";
      target.searchParams.set("ack", id);
      globalThis.location.assign(target.href);
      render();
    }, delay);
    timers.add(timer); render();
  });
  byId("replace-spa").addEventListener("click", () => {
    revision++;
    const next = doc.createElement("input");
    next.id = "spa-input";
    next.setAttribute("aria-label", "SPA input");
    next.setAttribute("autocomplete", "off");
    byId("spa-container").replaceChildren(next); render();
  });
  byId("auth-state").addEventListener("change", () => {
    const allowed = ["logged_out", "authenticated", "expired", "wrong_password", "mfa_required"];
    const next = byId("auth-state").value;
    authState = allowed.includes(next) ? next : "logged_out"; render();
  });
  byId("auth-start").addEventListener("click", () => {
    const target = new URL(globalThis.location.href);
    target.search = ""; target.hash = ""; target.searchParams.set("auth", "mfa");
    globalThis.location.assign(target.href);
  });
  byId("auth-complete-mfa").addEventListener("click", () => {
    const checkpoint = "dummy-auth-checkpoint-v1";
    try { globalThis.sessionStorage?.setItem(authCheckpointKey, JSON.stringify({ checkpoint, identity: "fixture-user" })); }
    catch { authStage = "handoff_unavailable"; render(); return; }
    // A completed auth transition removes the MFA input from the next document.
    // Keeping a hidden one-time-code field in the resumed document would make
    // auth_state correctly identify the remaining OTP control as an MFA form.
    byId("dummy-mfa-otp")?.remove();
    const target = new URL(globalThis.location.href);
    target.search = ""; target.hash = ""; target.searchParams.set("auth", "resume"); target.searchParams.set("checkpoint", checkpoint);
    globalThis.location.assign(target.href);
  });
  const frame = byId("test-frame");
  const attachFrame = () => {
    try {
      const frameDocument = frame.contentDocument;
      if (!frameDocument) { frameReadable = false; return; }
      if (!frameDocument.getElementById("frame-input")) { frameReadable = false; return; }
      attachDocument(frameDocument, "frame");
      frameReadable = true;
    }
    catch { frameReadable = false; }
  };
  frame.addEventListener("load", attachFrame);
  // srcdoc may already have loaded before this script runs; inspect its current
  // document immediately, then keep observing future reloads.
  attachFrame();

  function readField(id, { includeValue = false } = {}) {
    if (!measured.has(id)) throw new Error("Unknown measured field");
    let element;
    try { element = id === "frame-input" ? frame.contentDocument?.getElementById(id) : byId(id); }
    catch { element = null; }
    if (!element) return { available: false, id };
    if (element.type === "password" || element.type === "file") throw new Error("Refusing sensitive field");
    const value = String(id === "editor" ? element.textContent : element.value ?? "");
    return { available: true, id, length: value.length, ...(includeValue === true ? { value } : {}) };
  }
  function snapshot() {
    return { version: 1, runId, revision, clickCount, submitCount, ackCount, lastAckId,
      pendingSubmits: timers.size, authState, authFlow: { stage: authStage, checkpointVerified: authResumeVerified }, eventCount, droppedEvents,
      navigation: { url: new URL(globalThis.location.href).protocol === "file:" ? "file:///[redacted]" : `${new URL(globalThis.location.href).origin}${new URL(globalThis.location.href).pathname}`, acknowledgementId: redirectAckId, verified: redirectAckId !== null },
      visibility: doc.visibilityState, pageFocused: doc.hasFocus(),
      activeElementId: measured.has(doc.activeElement?.id) ? doc.activeElement.id : null,
      scroll: { x: globalThis.scrollX, y: globalThis.scrollY, nested: byId("scroll-box").scrollTop },
      fields: [...measured].map(id => readField(id)), events: events.map(event => ({ ...event })),
      capabilities: { reactControlledField: false, oopif: false, sameDocumentFrameReadable: frameReadable } };
  }
  function reset() {
    for (const timer of timers) clearTimeout(timer);
    timers.clear(); events.length = 0; runId++; revision++;
    eventCount = droppedEvents = clickCount = submitCount = ackCount = 0;
    lastAckId = null; authState = "logged_out"; authStage = "idle"; authResumeVerified = false; redirectAckId = null;
    try { globalThis.sessionStorage?.removeItem(authCheckpointKey); } catch { /* opaque origin may not expose storage */ }
    try {
      const target = new URL(globalThis.location.href);
      target.searchParams.delete("ack");
      target.searchParams.delete("auth");
      target.searchParams.delete("checkpoint");
      globalThis.history.replaceState(null, "", target.href);
    } catch {
      // Opaque local-file history may reject replaceState; replace the same
      // fixture URL without the dummy acknowledgement marker instead.
      try {
        const target = new URL(globalThis.location.href);
        target.searchParams.delete("ack");
        target.searchParams.delete("auth");
        target.searchParams.delete("checkpoint");
        globalThis.location.replace(target.href);
      } catch { /* the in-memory marker is still cleared for this document */ }
    }
    byId("auth-state").value = authState;
    for (const id of measured) {
      if (id === "frame-input") {
        try { const input = frame.contentDocument?.getElementById(id); if (input) input.value = ""; } catch { /* opaque local frame remains unavailable */ }
      } else if (id === "editor") byId(id).textContent = "";
      else byId(id).value = "";
    }
    byId("scroll-box").scrollTop = 0; render();
    return { runId, revision };
  }
  byId("reset-fixture").addEventListener("click", reset);
  globalThis.__backgroundFixture = Object.freeze({ snapshot, readField, reset });
  render();
})();
