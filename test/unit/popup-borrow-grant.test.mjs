// test/unit/popup-borrow-grant.test.mjs — BR15 Wave 3 Popup Borrow Consent UI unit tests.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { formatLease, leaseRows } from "../../lib/popup-helpers.js";
import { scanSource } from "../../scripts/focus-guard.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const html = readFileSync(join(ROOT, "popup.html"), "utf8");
const popupJsSource = readFileSync(join(ROOT, "popup.js"), "utf8");

// ------------------------------------------------------------------ 1. popup.html
test("popup.html renders #lease-borrow-tab, #lease-borrow-requester, #lease-borrow-mint, and #lease-borrow-grant inside #panel-leases", () => {
  const panelStart = html.indexOf('id="panel-leases"');
  assert.ok(panelStart !== -1, "#panel-leases must exist in popup.html");
  const panelEnd = html.indexOf("</section>", panelStart);
  assert.ok(panelEnd > panelStart, "</section> closing #panel-leases must exist");
  const panelHtml = html.slice(panelStart, panelEnd);

  // Check required IDs exist inside #panel-leases
  assert.match(panelHtml, /<input[^>]*id="lease-borrow-tab"[^>]*type="number"/);
  assert.match(panelHtml, /<input[^>]*id="lease-borrow-requester"[^>]*type="text"/);
  assert.match(panelHtml, /<button[^>]*id="lease-borrow-mint"[^>]*type="button"/);
  assert.match(panelHtml, /<div[^>]*id="lease-borrow-grant"/);

  // Check grant div has mono and muted styling
  assert.match(panelHtml, /id="lease-borrow-grant"[^>]*class="[^"]*\bmono\b[^"]*\bmuted\b/);
  // Check button text
  assert.match(panelHtml, /id="lease-borrow-mint"[^>]*>[^<]*60s/i);
});

// ------------------------------------------------------------------ 2. popup-helpers
test("formatLease and leaseRows expose borrow summary cleanly without exposing token or gen", () => {
  const now = 1_000_000;

  // Active borrow case
  const activeLease = {
    tabId: 42,
    clientId: "owner-client",
    expiresAt: now + 60_000,
    gen: "fake-gen-1",
    borrow: {
      token: "fake-tok-1",
      clientId: "borrower-client",
      grantId: "grant-xyz-999",
      startedAt: now,
      expiresAt: now + 30_000,
      movedObserved: false,
    },
  };

  const activeRow = formatLease(activeLease, now);
  // Backwards compatibility
  assert.equal(activeRow.tabId, 42);
  assert.equal(activeRow.owner, "owner-client");
  assert.equal(activeRow.remainingMs, 60_000);
  assert.equal(activeRow.remaining, "1m 00s");
  assert.equal(activeRow.label, "Tab 42 · owner-client");

  // Borrow summary fields
  assert.equal(activeRow.borrowActive, true);
  assert.equal(activeRow.borrower, "borrower-client");
  assert.equal(activeRow.borrowRemainingMs, 30_000);
  assert.equal(activeRow.borrowStatus, "active");
  assert.equal(activeRow.borrowForfeitedReason, null);

  // CRITICAL SECURITY: Never leak token or gen
  assert.equal("token" in activeRow, false, "token must not be exposed on formatLease output");
  assert.equal("gen" in activeRow, false, "gen must not be exposed on formatLease output");
  assert.equal("ownerGen" in activeRow, false, "ownerGen must not be exposed");
  const serializedActive = JSON.stringify(activeRow);
  assert.equal(serializedActive.includes("fake-tok-1"), false);
  assert.equal(serializedActive.includes("fake-gen-1"), false);

  // Forfeited borrow case (user moved)
  const forfeitedLease = {
    tabId: 7,
    clientId: "owner-client",
    expiresAt: now + 40_000,
    gen: "gen-f",
    borrow: {
      token: "tok-f",
      clientId: "borrower-client",
      grantId: "grant-xyz-888",
      expiresAt: now + 20_000,
      movedObserved: true,
      forfeited: { reason: "user_moved", at: now },
    },
  };

  const forfeitedRow = formatLease(forfeitedLease, now);
  assert.equal(forfeitedRow.tabId, 7);
  assert.equal(forfeitedRow.borrowActive, false);
  assert.equal(forfeitedRow.borrower, "borrower-client");
  assert.equal(forfeitedRow.borrowRemainingMs, 0);
  assert.equal(forfeitedRow.borrowStatus, "user_moved");
  assert.equal(forfeitedRow.borrowForfeitedReason, "user_moved");
  assert.equal("token" in forfeitedRow, false);
  assert.equal("gen" in forfeitedRow, false);

  // Expired borrow case
  const expiredBorrowLease = {
    tabId: 15,
    clientId: "owner-client",
    expiresAt: now + 50_000,
    gen: "gen-e",
    borrow: {
      token: "tok-e",
      clientId: "borrower-client",
      expiresAt: now - 5_000,
    },
  };
  const expiredBorrowRow = formatLease(expiredBorrowLease, now);
  assert.equal(expiredBorrowRow.borrowActive, false);
  assert.equal(expiredBorrowRow.borrowStatus, "borrow_expired");
  assert.equal(expiredBorrowRow.borrowForfeitedReason, "borrow_expired");
  assert.equal(expiredBorrowRow.borrowRemainingMs, 0);

  // Plain lease without borrow
  const plainLease = {
    tabId: 2,
    clientId: "owner-client",
    expiresAt: now + 10_000,
  };
  const plainRow = formatLease(plainLease, now);
  assert.equal(plainRow.borrowActive, false);
  assert.equal(plainRow.borrower, null);
  assert.equal(plainRow.borrowRemainingMs, 0);
  assert.equal(plainRow.borrowStatus, null);
  assert.equal(plainRow.borrowForfeitedReason, null);

  // leaseRows sorts and formats without leak
  const rows = leaseRows([activeLease, forfeitedLease, plainLease], now);
  assert.deepEqual(rows.map((r) => r.tabId), [2, 7, 42]);
  for (const r of rows) {
    assert.equal("token" in r, false);
    assert.equal("gen" in r, false);
  }
});

// ------------------------------------------------------------------ 3. popup.js static contract
test("popup.js static contract wires #lease-borrow-mint, data-borrow-tab-id, and passes focus-guard without leaking gen/token", () => {
  // Elements referenced in popup.js
  assert.match(popupJsSource, /\$\("lease-borrow-tab"\)/);
  assert.match(popupJsSource, /\$\("lease-borrow-requester"\)/);
  assert.match(popupJsSource, /\$\("lease-borrow-mint"\)/);
  assert.match(popupJsSource, /\$\("lease-borrow-grant"\)/);

  // Calls send("oc:leases", { action: "borrow_mint", ... })
  assert.match(popupJsSource, /action:\s*"borrow_mint"/);
  assert.match(popupJsSource, /"oc:leases"/);
  assert.match(popupJsSource, /borrowTabId/);

  // Row button with data-borrow-tab-id
  assert.match(popupJsSource, /data-borrow-tab-id/);

  // Focus-guard check: popup.js must NOT have any focus-guard violations
  const violations = scanSource(popupJsSource, "popup.js");
  assert.equal(violations.length, 0, `popup.js must not violate focus-guard: ${JSON.stringify(violations)}`);

  // Security: popup.js must not send gen, ownerGen, or token in borrow_mint payload
  const mintCall = popupJsSource.slice(popupJsSource.indexOf('"borrow_mint"') - 30, popupJsSource.indexOf('"borrow_mint"') + 150);
  assert.doesNotMatch(mintCall, /\bownerGen\b/);
  assert.doesNotMatch(mintCall, /\bgen\b/);
  assert.doesNotMatch(mintCall, /\btoken\b/);
});

// ------------------------------------------------------------------ 4. popup.js DOM & execution behavior
function createMockElement(id, tagName = "div") {
  const listeners = new Map();
  const classes = new Set();
  const attributes = new Map();
  const dataset = {};
  let textVal = "";
  const el = {
    id,
    tagName: tagName.toUpperCase(),
    value: "",
    checked: false,
    hidden: false,
    get textContent() {
      return textVal;
    },
    set textContent(v) {
      textVal = String(v ?? "");
      this.children.length = 0;
    },
    title: "",
    type: tagName === "button" ? "button" : tagName === "input" ? "text" : "",
    dataset,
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
    setAttribute(name, val) {
      attributes.set(name, String(val));
      if (name.startsWith("data-")) {
        const camel = name
          .slice(5)
          .replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        dataset[camel] = String(val);
      }
    },
    getAttribute(name) {
      return attributes.get(name) ?? null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatch(type, ev = {}) {
      for (const fn of listeners.get(type) ?? []) {
        fn({
          target: el,
          preventDefault() {},
          ...ev,
        });
      }
    },
    click() {
      this.dispatch("click");
    },
    focused: false,
    focus() {
      this.focused = true;
    },
    append(...nodes) {
      for (const n of nodes) {
        if (typeof n === "string") {
          this.children.push({ textContent: n });
        } else {
          this.children.push(n);
        }
      }
    },
    closest(selector) {
      if (selector === "button[data-borrow-tab-id]" && dataset.borrowTabId !== undefined) {
        return el;
      }
      if (selector === "button[data-tab-id]" && dataset.tabId !== undefined) {
        return el;
      }
      return null;
    },
  };
  return el;
}

test("popup.js interactive execution: validates inputs, calls borrow_mint, displays grant, and handles row borrow button", async (t) => {
  const idsFromHtml = [...html.matchAll(/\bid="([A-Za-z0-9_-]+)"/g)].map((m) => m[1]);
  const elements = new Map(idsFromHtml.map((id) => [id, createMockElement(id)]));
  const sentMessages = [];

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

  globalThis.location = { search: "?view=dashboard" };
  globalThis.window = {
    matchMedia: () => ({ matches: false }),
    addEventListener: () => {},
    confirm: () => true,
    close: () => {},
  };
  globalThis.document = {
    documentElement: { dataset: {} },
    body: createMockElement("body", "body"),
    getElementById: (id) => elements.get(id) ?? null,
    createElement: (tag) => createMockElement("", tag),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
  };
  globalThis.setInterval = () => 123;
  globalThis.clearInterval = () => {};

  const now = Date.now();
  let activeLeases = [
    {
      tabId: 55,
      clientId: "agent-1",
      expiresAt: now + 60_000,
    },
    {
      tabId: 56,
      clientId: "agent-2",
      expiresAt: now + 60_000,
      borrow: {
        clientId: "borrower-x",
        expiresAt: now + 30_000,
        movedObserved: false,
      },
    },
    {
      tabId: 57,
      clientId: "agent-3",
      expiresAt: now + 60_000,
      borrow: {
        clientId: "borrower-y",
        expiresAt: now + 30_000,
        forfeited: { reason: "user_moved", at: now - 1000 },
      },
    },
  ];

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
              policy: {},
              trace: { enabled: true, count: 0, dropped: 0, clientCount: 0 },
              lastError: null,
            },
          };
        }
        if (msg.type === "oc:leases") {
          if (msg.action === "list") {
            return { ok: true, leases: activeLeases, count: activeLeases.length };
          }
          if (msg.action === "borrow_mint") {
            const tabId = Number(msg.tabId);
            if (tabId === 999) {
              return { ok: false, error: "Tab 999 chua co lease active." };
            }
            return {
              ok: true,
              tabId,
              grant: {
                grantId: "grant-uuid-8888",
                tabId,
                requesterClientId: msg.requesterClientId,
                ownerClientId: "agent-1",
                expiresAt: Date.now() + 60_000,
                usedAt: null,
              },
            };
          }
        }
        return { ok: true };
      },
    },
  };

  // Import popup.js and let dashboard initial loadLeases() settle
  await import(`../../popup.js?test=${Date.now()}`);
  await new Promise((r) => setTimeout(r, 20));

  const leaseRowsTbody = elements.get("lease-rows");
  assert.equal(leaseRowsTbody.children.length, 3, "renderLeases() must render all 3 rows");
  const row0TtlPills = leaseRowsTbody.children[0].children[2].children.map((n) => n.textContent).join(" ");
  const row1TtlPills = leaseRowsTbody.children[1].children[2].children.map((n) => n.textContent).join(" ");
  const row2TtlPills = leaseRowsTbody.children[2].children[2].children.map((n) => n.textContent).join(" ");
  assert.equal(row0TtlPills.includes("mượn"), false);
  assert.match(row1TtlPills, /mượn: borrower-x/);
  assert.match(row2TtlPills, /forfeit: user_moved/);

  const tabInput = elements.get("lease-borrow-tab");
  const reqInput = elements.get("lease-borrow-requester");
  const mintBtn = elements.get("lease-borrow-mint");
  const grantDiv = elements.get("lease-borrow-grant");
  const leaseMsg = elements.get("lease-msg");

  assert.ok(tabInput && reqInput && mintBtn && grantDiv && leaseMsg, "all lease elements must exist");

  // Case A: Missing tabId -> validation fails, no message sent
  tabInput.value = "";
  reqInput.value = "agent-borrower";
  const msgCountBefore = sentMessages.length;
  mintBtn.click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(sentMessages.length, msgCountBefore, "no message should be sent on empty tabId");
  assert.match(leaseMsg.textContent, /Tab ID/i);

  // Case B: Non-integer / invalid tabId
  tabInput.value = "abc";
  mintBtn.click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(sentMessages.length, msgCountBefore, "no message should be sent on non-integer tabId");
  assert.match(leaseMsg.textContent, /Tab ID/i);

  // Case C: Missing requesterClientId
  tabInput.value = "55";
  reqInput.value = "   ";
  mintBtn.click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(sentMessages.length, msgCountBefore, "no message should be sent on empty requesterClientId");
  assert.match(leaseMsg.textContent, /requester/i);

  // Case D: Valid input -> mints grant successfully and never sends or displays secrets
  tabInput.value = "55";
  reqInput.value = "agent-borrower";
  mintBtn.click();
  await new Promise((r) => setTimeout(r, 20));

  const mintMsg = sentMessages.find((m) => m.type === "oc:leases" && m.action === "borrow_mint");
  assert.ok(mintMsg, "must send borrow_mint action to oc:leases");
  assert.equal(mintMsg.tabId, 55);
  assert.equal(mintMsg.requesterClientId, "agent-borrower");
  assert.equal(Object.hasOwn(mintMsg, "ownerGen"), false, "UI must never send ownerGen");
  assert.equal(Object.hasOwn(mintMsg, "gen"), false, "UI must never send gen");
  assert.equal(Object.hasOwn(mintMsg, "token"), false, "UI must never send token");

  // Displays grantId and expiry
  assert.match(grantDiv.textContent, /grant-uuid-8888/);
  assert.equal(grantDiv.textContent.includes("gen"), false, "grant display must never expose gen");
  assert.equal(grantDiv.textContent.includes("token"), false, "grant display must never expose token");

  // Status message in #lease-msg
  assert.match(leaseMsg.textContent, /Đã cấp quyền mượn tab 55 cho agent-borrower/);

  // Case E: Mint error handling (e.g. tab not found)
  tabInput.value = "999";
  reqInput.value = "agent-borrower";
  mintBtn.click();
  await new Promise((r) => setTimeout(r, 20));
  assert.match(leaseMsg.textContent, /Tab 999 chua co lease active/);
  assert.equal(grantDiv.textContent, "", "grant div must be cleared on error");

  // Case F: Click actual borrowBtn rendered by renderLeases() inside row 1 (tab 56) -> populates #lease-borrow-tab and focuses requester
  const renderedBorrowBtn = leaseRowsTbody.children[1].children[3].children[0];
  assert.equal(renderedBorrowBtn.dataset.borrowTabId, "56");
  reqInput.focused = false;
  tabInput.value = "";

  leaseRowsTbody.dispatch("click", { target: renderedBorrowBtn });
  assert.equal(tabInput.value, "56", "rendered row button click must populate #lease-borrow-tab");
  assert.equal(reqInput.focused, true, "rendered row button click must focus #lease-borrow-requester");
});
