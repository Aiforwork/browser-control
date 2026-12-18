// Render the banner exactly like the popup does, from the real error object the
// background service worker stores. Proves the user-visible text and the fix
// button, not just the wire payload.
import test from "node:test";
import assert from "node:assert/strict";
import { LastErrorStore } from "../../lib/last-error.js";
import { formatLastError } from "../../lib/popup-helpers.js";
import { pageToolError } from "../../lib/page-error.js";

const CORS_FAILURE = {
  lineNumber: 3,
  columnNumber: 22,
  exception: {
    className: "TypeError",
    description:
      "TypeError: Failed to fetch\n    at e (https://static.topcv.vn/v4/js/modules/tracking/tracking-ga4.4cdcd5ba31debc63Z.js:1:2504)\n    at <anonymous>:4:23",
  },
};

test("popup banner: the CORS failure reads as a network problem with a usable action", () => {
  const err = pageToolError(CORS_FAILURE, {
    expression: "fetch('https://job-application-tracker-ai-pro24.vercel.app/api/applications')",
    tabId: 1298719008,
    pageUrl: "https://www.topcv.vn/viec-lam/ky-su-phan-mem-software-engineer/2362436.html",
    console: [
      {
        level: "error",
        text:
          "Access to fetch at 'https://job-application-tracker-ai-pro24.vercel.app/api/applications' from origin 'https://www.topcv.vn' has been blocked by CORS policy: No 'Access-Control-Allow-Origin' header is present on the requested resource.",
      },
    ],
  });

  const store = new LastErrorStore();
  store.set(err, { source: "rpc", tool: "evaluate", code: err.code, why: err.why, hint: err.hint, details: err.details });
  const view = formatLastError(store.get());

  assert.equal(view.title, "E_NETWORK_BLOCKED · rpc");
  assert.match(view.detail, /^evaluate: Trang nem loi: TypeError: Failed to fetch/);
  assert.match(view.why, /CORS/);
  assert.match(view.hint, /network_list/);
  assert.doesNotMatch(view.hint, /audit diagnostics/i, "the hint must not send the agent into a dead loop");
  assert.deepEqual(view.fixAction, { id: "copy_error", label: "Copy lỗi để sửa" });

  const details = JSON.parse(view.detailsText);
  assert.equal(details.name, "TypeError");
  assert.match(details.source, /tracking-ga4/);
  assert.match(details.pageUrl, /^https:\/\/www\.topcv\.vn\//);
  assert.equal(details.relatedConsole.length, 1);
  // lib/last-error.js clips each console line to 80 chars for the banner, so
  // assert the preserved head rather than a fragment from the middle.
  assert.match(details.relatedConsole[0], /Access to fetch at 'https:\/\/job-application-tracker/);
});

test("popup banner: the chrome:// page says which tab to pick, not 'quét lại DOM'", () => {
  const err = pageToolError({ exception: { className: "Error", description: "Cannot access a chrome:// URL" } }, { tabId: 1298719057 });
  const view = formatLastError({ code: err.code, message: err.message, why: err.why, hint: err.hint, details: err.details, source: "rpc", tool: "evaluate" });
  assert.equal(view.title, "E_BLOCKED_PAGE · rpc");
  assert.deepEqual(view.fixAction, { id: "tabs", label: "Chọn tab http(s)" });
});
