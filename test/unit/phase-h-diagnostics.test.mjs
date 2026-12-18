import test from "node:test";
import assert from "node:assert/strict";
import { LastErrorStore } from "../../lib/last-error.js";
import { E, ToolError, explainErrorCode, mapChromeError } from "../../lib/errors.js";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";

test("T99.1: LastErrorStore stores why, hint, bounded details, and maintains list() ring buffer", () => {
  let clock = 1700000000000;
  const store = new LastErrorStore({ now: () => (clock += 1000), maxHistory: 3 });

  const err1 = store.set(
    {
      code: "E_BRIDGE_DOWN",
      message: "connect ECONNREFUSED 127.0.0.1:18760",
      why: "Tiến trình MCP Bridge Server chưa chạy tại ws://127.0.0.1:18760.",
      hint: "Khởi chạy npx opencode-chrome-mcp rồi bấm Kết nối lại.",
      details: { port: 18760, host: "127.0.0.1", token: "Bearer secret_abc123" },
    },
    { source: "bridge", tool: "connect" },
  );

  assert.equal(err1.code, "E_BRIDGE_DOWN");
  assert.ok(err1.why.includes("18760"));
  assert.ok(err1.hint.includes("opencode-chrome-mcp"));
  assert.equal(err1.details.port, 18760);
  assert.equal(err1.details.token, "Bearer [redacted]", "redacts bearer secrets inside details");

  store.set({ code: "E_STALE_REF", message: "e101 stale", why: "DOM re-render", hint: "Run snapshot" }, { tool: "click" });
  store.set({ code: "E_DIALOG_OPEN", message: "alert open", why: "JS alert blocking", hint: "Handle dialog" }, { tool: "type" });
  store.set({ code: "E_CDP_TIMEOUT", message: "timed out", why: "Main thread hung", hint: "Increase timeoutMs" }, { tool: "evaluate" });

  const history = store.list();
  assert.equal(history.length, 3, "ring buffer caps at maxHistory=3");
  assert.deepEqual(
    history.map((h) => h.code),
    ["E_CDP_TIMEOUT", "E_DIALOG_OPEN", "E_STALE_REF"],
  );

  assert.equal(store.clear(), true);
  assert.equal(store.get(), null);
  assert.equal(store.list().length, 3, "clear() preserves history unless includeHistory=true");
  store.clear({ includeHistory: true });
  assert.equal(store.list().length, 0);
});

test("T99.2: explainErrorCode, ToolError, and mapChromeError populate root-cause why and actionable hint", () => {
  const codes = [
    "E_BRIDGE_DOWN",
    "E_BRIDGE_STALE",
    "E_AUTH",
    "E_REF_NOT_FOUND",
    "E_STALE_REF",
    "E_CDP_TIMEOUT",
    "E_DIALOG_OPEN",
    "E_DEBUGGER_BUSY",
    "E_BLOCKED_PAGE",
    "E_POLICY_DENIED",
    "E_CONFIRM_REQUIRED",
    "E_TAB_LEASED",
    "E_ASSERTION_FAILED",
  ];
  for (const code of codes) {
    const exp = explainErrorCode(code, "test error");
    assert.ok(typeof exp.why === "string" && exp.why.length > 20, `${code} has detailed why`);
    assert.ok(typeof exp.hint === "string" && exp.hint.length > 15, `${code} has actionable hint`);
  }

  const te = new ToolError(E.REF_NOT_FOUND, "Khong tim thay #login");
  assert.ok(te.why.includes("DOM"));
  assert.ok(te.hint.includes("snapshot"));
  const json = te.toJSON();
  assert.equal(json.code, E.REF_NOT_FOUND);
  assert.equal(json.why, te.why);
  assert.equal(json.hint, te.hint);

  const mapped = mapChromeError("Another debugger is already attached to the tabId");
  assert.equal(mapped.code, E.DEBUGGER_BUSY);
  assert.ok(mapped.why.includes("DevTools"));
  assert.ok(mapped.hint.includes("DevTools"));
});

test("T100: read_text supports text, markdown, tables, links, forms, and structured extraction modes", async () => {
  createChromeMock({
    tabs: [{ id: 1, title: "Docs & Pricing", url: "https://app.example.com/pricing", active: true, windowId: 10 }],
  });

  const cdp = new FakeCdp((tabId, method, params) => {
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      if (expr.includes("getTables")) {
        if (expr.includes('"markdown"')) {
          return {
            result: {
              value: {
                url: "https://app.example.com/pricing",
                title: "Docs & Pricing",
                mode: "markdown",
                text: "# Pricing Plans\n\nChoose your tier.\n\n| Plan | Price |\n| --- | --- |\n| Pro | $29 |",
              },
            },
          };
        }
        if (expr.includes('"tables"')) {
          const tables = [{ index: 0, caption: "Plans", headers: ["Plan", "Price"], rows: [["Pro", "$29"]], rowCount: 1 }];
          return {
            result: {
              value: {
                url: "https://app.example.com/pricing",
                title: "Docs & Pricing",
                mode: "tables",
                count: 1,
                tables,
                text: JSON.stringify(tables, null, 2),
              },
            },
          };
        }
        if (expr.includes('"links"')) {
          const links = [{ text: "Sign Up", href: "https://app.example.com/signup", external: false, id: "cta-signup" }];
          return {
            result: {
              value: {
                url: "https://app.example.com/pricing",
                title: "Docs & Pricing",
                mode: "links",
                count: 1,
                links,
                text: "- [Sign Up](https://app.example.com/signup)",
              },
            },
          };
        }
        if (expr.includes('"forms"')) {
          const forms = [
            {
              id: "sub-form",
              name: "subscribe",
              action: "/api/sub",
              method: "post",
              fields: [{ tag: "input", type: "email", name: "email", id: "email", label: "Work Email", required: true, value: "", selector: "#email" }],
            },
          ];
          return {
            result: {
              value: {
                url: "https://app.example.com/pricing",
                title: "Docs & Pricing",
                mode: "forms",
                count: 1,
                forms,
                text: JSON.stringify(forms, null, 2),
              },
            },
          };
        }
        if (expr.includes('"structured"')) {
          return {
            result: {
              value: {
                url: "https://app.example.com/pricing",
                title: "Docs & Pricing",
                mode: "structured",
                meta: { description: "Enterprise pricing", ogTitle: "Pricing", ogDescription: "", canonical: "https://app.example.com/pricing", lang: "en", jsonLdCount: 1 },
                headings: [{ level: 1, text: "Pricing Plans" }],
                tables: [{ index: 0, caption: "Plans", headers: ["Plan", "Price"], rows: [["Pro", "$29"]], rowCount: 1 }],
                forms: [{ id: "sub-form", name: "subscribe", action: "/api/sub", method: "post", fields: [] }],
                links: [{ text: "Sign Up", href: "https://app.example.com/signup", external: false, id: "cta-signup" }],
                markdownPreview: "# Pricing Plans",
                text: "# Pricing Plans",
              },
            },
          };
        }
      }
      return { result: { value: { text: "Plain body text" } } };
    }
    return {};
  });

  const store = new SnapshotStore();
  registerTools({}, cdp, { store, getConfig: () => ({ allowRawCdp: true }) });
  const call = (name, args) => TOOLS.get(name)(args);

  const txtRes = await call("read_text", { tabId: 1 });
  assert.equal(txtRes.text, "Plain body text");
  assert.equal(txtRes.data.truncated, false);

  const mdRes = await call("read_text", { tabId: 1, mode: "markdown" });
  assert.equal(mdRes.data.mode, "markdown");
  assert.ok(mdRes.data.text.includes("# Pricing Plans"));

  const tbRes = await call("read_text", { tabId: 1, mode: "tables" });
  assert.equal(tbRes.data.mode, "tables");
  assert.equal(tbRes.data.count, 1);
  assert.deepEqual(tbRes.data.tables[0].headers, ["Plan", "Price"]);

  const lkRes = await call("read_text", { tabId: 1, mode: "links" });
  assert.equal(lkRes.data.mode, "links");
  assert.equal(lkRes.data.links[0].href, "https://app.example.com/signup");

  const fmRes = await call("read_text", { tabId: 1, mode: "forms" });
  assert.equal(fmRes.data.mode, "forms");
  assert.equal(fmRes.data.forms[0].fields[0].selector, "#email");

  const stRes = await call("read_text", { tabId: 1, mode: "structured" });
  assert.equal(stRes.data.mode, "structured");
  assert.equal(stRes.data.meta.jsonLdCount, 1);
  assert.equal(stRes.data.headings[0].text, "Pricing Plans");
});

test("T101: audit mode=diagnostics correlates console errors, failed network requests, and DOM broken images", async () => {
  createChromeMock({
    tabs: [{ id: 1, title: "Checkout", url: "https://shop.example.com/checkout", active: true, windowId: 10 }],
  });

  const cdp = new FakeCdp((tabId, method, params) => {
    if (method === "Runtime.evaluate") {
      return {
        result: {
          value: {
            url: "https://shop.example.com/checkout",
            title: "Checkout",
            readyState: "complete",
            brokenImages: [{ src: "https://shop.example.com/missing-logo.png", alt: "Logo" }],
            ariaInvalidCount: 1,
            disabledSubmitCount: 1,
            emptyLinksCount: 0,
            viewport: { width: 1280, height: 800 },
          },
        },
      };
    }
    return {};
  });
  cdp.getConsole = () => [
    { level: "error", text: "Uncaught TypeError: Cannot read properties of null (reading 'price')", ts: 1000 },
    { level: "warning", text: "Deprecated payment SDK v1", ts: 1010 },
  ];
  cdp.getRequests = () => [
    { requestId: "r1", method: "GET", url: "https://shop.example.com/api/cart", status: 200 },
    { requestId: "r2", method: "POST", url: "https://shop.example.com/api/pay", status: 502 },
  ];

  const store = new SnapshotStore();
  registerTools({}, cdp, { store, getConfig: () => ({ allowRawCdp: true }) });
  const call = (name, args) => TOOLS.get(name)(args);

  const diag = await call("audit", { tabId: 1, mode: "diagnostics" });
  assert.equal(diag.data.mode, "diagnostics");
  assert.equal(diag.data.summary.consoleErrors, 1);
  assert.equal(diag.data.summary.consoleWarnings, 1);
  assert.equal(diag.data.summary.failedRequests, 1);
  assert.equal(diag.data.summary.brokenImages, 1);
  assert.equal(diag.data.summary.ariaInvalidCount, 1);
  assert.equal(diag.data.summary.disabledSubmitCount, 1);
  assert.ok(diag.data.healthScore < 80, "penalizes healthScore for console/network/DOM anomalies");
  assert.equal(diag.data.status, "degraded");
  assert.ok(diag.data.findings.some((f) => f.category === "console" && f.severity === "high"));
  assert.ok(diag.data.findings.some((f) => f.category === "network" && f.severity === "high"));
  assert.ok(diag.data.findings.some((f) => f.category === "dom"));
});
