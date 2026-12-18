import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyPageError,
  pageErrorDetails,
  pageToolError,
  relatedNetworkConsole,
  __test,
} from "../../lib/page-error.js";
import { E, ToolError, explainErrorCode } from "../../lib/errors.js";
import { formatLastError } from "../../lib/popup-helpers.js";

// Real CDP shape captured from Runtime.evaluate on https://www.topcv.vn
// (TOPCV patches window.fetch, so the stack points at its tracking bundle).
const CORS_EXCEPTION = {
  exceptionId: 1,
  text: "Uncaught (in promise)",
  lineNumber: 3,
  columnNumber: 22,
  exception: {
    type: "object",
    subtype: "error",
    className: "TypeError",
    description:
      "TypeError: Failed to fetch\n    at e (https://static.topcv.vn/v4/js/modules/tracking/tracking-ga4.4cdcd5ba31debc63Z.js:1:2504)\n    at <anonymous>:4:23\n    at <anonymous>:16:5",
  },
};

test("page-error: details keep name/message/source/line for a CORS failure", () => {
  const d = pageErrorDetails(CORS_EXCEPTION, { expression: "fetch('https://x/api')", tabId: 1298719008 });
  assert.equal(d.name, "TypeError");
  assert.equal(d.message, "Failed to fetch");
  assert.equal(d.summary, "TypeError: Failed to fetch");
  assert.equal(d.line, 4, "CDP lineNumber is 0-based, the report must be 1-based");
  assert.equal(d.column, 23);
  assert.match(d.source, /tracking-ga4/);
  assert.match(d.stack, /<anonymous>:4:23/);
  assert.equal(d.expression, "fetch('https://x/api')");
  assert.equal(d.tabId, 1298719008);
});

test("page-error: 'Failed to fetch' is E_NETWORK_BLOCKED, never E_INTERNAL", () => {
  const te = pageToolError(CORS_EXCEPTION, { expression: "fetch(...)", tabId: 1 });
  assert.ok(te instanceof ToolError);
  assert.equal(te.code, E.NETWORK_BLOCKED);
  assert.notEqual(te.code, E.INTERNAL);
  assert.match(te.message, /Failed to fetch/);
  assert.match(te.why, /CORS/);
  assert.match(te.hint, /network_list/);
  assert.doesNotMatch(te.hint, /snapshot hoac audit diagnostics/i, "the generic loop hint must be gone");
  assert.equal(te.details.name, "TypeError");
});

test("page-error: console CORS line is attached as the underlying reason", () => {
  const console = [
    { level: "log", text: "hello" },
    {
      level: "error",
      text:
        "Access to fetch at 'https://job-application-tracker-ai-pro24.vercel.app/api/applications' from origin 'https://www.topcv.vn' has been blocked by CORS policy: Response to preflight request doesn't pass access control check.",
      url: "https://www.topcv.vn/viec-lam/x.html",
    },
    { level: "warning", text: "deprecated api" },
  ];
  const te = pageToolError(CORS_EXCEPTION, { tabId: 1, pageUrl: "https://www.topcv.vn/job", console });
  assert.equal(te.code, E.NETWORK_BLOCKED);
  assert.equal(te.details.pageUrl, "https://www.topcv.vn/job");
  assert.equal(te.details.relatedConsole.length, 1);
  assert.match(te.details.relatedConsole[0], /Access-Control-Allow-Origin|CORS policy/);
});

test("page-error: unrelated console noise never becomes a related reason", () => {
  const rows = relatedNetworkConsole([
    { level: "error", text: "WebSocket connection to 'wss://noti.topcv.vn/socket.io/' failed:" },
    { level: "error", text: "Failed to load resource: net::ERR_FAILED" },
    { level: "error", text: "Something else entirely" },
  ]);
  assert.equal(rows.length, 1, "only the net::ERR line mentions a network reason");
  assert.match(rows[0].text, /net::ERR_FAILED/);
});

test("page-error: other page exceptions keep a specific code, not E_INTERNAL", () => {
  const generic = pageToolError(
    { exception: { className: "ReferenceError", description: "ReferenceError: appData is not defined\n    at <anonymous>:1:1" } },
    { tabId: 2 },
  );
  assert.equal(generic.code, E.PAGE_ERROR);
  assert.match(generic.hint, /wait_for|snapshot/);

  const syntax = pageToolError({ exception: { className: "SyntaxError", description: "SyntaxError: Unexpected token '}'" } });
  assert.equal(syntax.code, E.BAD_ARGS);

  const blocked = pageToolError({ exception: { className: "Error", description: "Cannot access a chrome:// URL" } });
  assert.equal(blocked.code, E.BLOCKED_PAGE);
});

test("page-error: regexes stay anchored to real messages", () => {
  assert.ok(__test.NETWORK_RE.test("TypeError: Failed to fetch"));
  assert.ok(__test.NETWORK_RE.test("NetworkError when attempting to fetch resource."));
  assert.ok(__test.NETWORK_RE.test("Failed to load resource: net::ERR_FAILED"));
  assert.ok(!__test.NETWORK_RE.test("ReferenceError: fetchData is not defined"));
});

test("errors: E_NETWORK_BLOCKED and E_PAGE_ERROR have why + hint, and no generic fallback", () => {
  for (const code of [E.NETWORK_BLOCKED, E.PAGE_ERROR]) {
    const exp = explainErrorCode(code, "test");
    assert.ok(exp.why.length > 40, `${code} has a detailed why`);
    assert.ok(exp.hint.length > 40, `${code} has an actionable hint`);
    assert.ok(!/Goi snapshot hoac audit diagnostics/.test(exp.hint), `${code} must not use the generic hint`);
  }
});

test("popup: the fix button matches the failure class", () => {
  assert.deepEqual(formatLastError({ code: E.NETWORK_BLOCKED }).fixAction, { id: "copy_error", label: "Copy lỗi để sửa" });
  assert.deepEqual(formatLastError({ code: E.PAGE_ERROR }).fixAction, { id: "copy_error", label: "Copy lỗi để sửa" });
  assert.deepEqual(formatLastError({ code: E.BLOCKED_PAGE }).fixAction, { id: "tabs", label: "Chọn tab http(s)" });
  // Regression: ref/lease failures keep their existing recovery action.
  assert.deepEqual(formatLastError({ code: E.STALE_REF }).fixAction, { id: "snapshot", label: "Quét lại DOM" });
  assert.deepEqual(formatLastError({ code: E.TAB_LEASED }).fixAction, { id: "release_leases", label: "Nhả khóa Tab" });
});
