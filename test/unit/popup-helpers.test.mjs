// test/unit/popup-helpers.test.mjs — unit tests for Phase H root-cause formatLastError and formatDiagnosticsSummary.

import test from "node:test";
import assert from "node:assert/strict";
import { formatDiagnosticsSummary, formatLastError, formatUiUxSummary } from "../../lib/popup-helpers.js";

test("formatLastError includes explicit why, hint, and detailsText and falls back to code defaults", () => {
  assert.deepEqual(formatLastError(null), { visible: false, title: "", detail: "", hint: "", at: "" });

  const bridgeDownDefault = formatLastError({
    code: "E_BRIDGE_DOWN",
    source: "socket",
    message: "Mat ket noi bridge (ws://127.0.0.1:18760).",
    at: "2026-10-26T01:00:00.000Z",
  });
  assert.equal(bridgeDownDefault.visible, true);
  assert.equal(bridgeDownDefault.title, "E_BRIDGE_DOWN · socket");
  assert.match(bridgeDownDefault.why, /Nguyên nhân gốc: Tiến trình MCP Bridge Server chưa chạy/);
  assert.match(bridgeDownDefault.hint, /Gợi ý khắc phục: Khởi chạy MCP Bridge Server/);
  assert.equal(bridgeDownDefault.detailsText, "");

  const explicit = formatLastError({
    code: "E_BRIDGE_DOWN",
    source: "socket",
    message: "Mat ket noi bridge (ws://127.0.0.1:18760).",
    why: "Tiến trình MCP Bridge Server chưa chạy tại ws://127.0.0.1:18760 (net::ERR_CONNECTION_REFUSED).",
    hint: "1. Mở IDE hoặc chạy 'node mcp/src/index.js'. 2. Bấm 'Kết nối lại'.",
    details: { bridgeUrl: "ws://127.0.0.1:18760", everConnected: false, attempt: 2 },
    at: "2026-10-26T01:05:00.000Z",
  });
  assert.equal(
    explicit.why,
    "Tiến trình MCP Bridge Server chưa chạy tại ws://127.0.0.1:18760 (net::ERR_CONNECTION_REFUSED).",
  );
  assert.match(explicit.hint, /node mcp\/src\/index\.js/);
  assert.match(explicit.detailsText, /"bridgeUrl": "ws:\/\/127\.0\.0\.1:18760"/);
  assert.match(explicit.detailsText, /"attempt": 2/);
  assert.deepEqual(explicit.fixAction, { id: "reconnect", label: "Kết nối lại ngay" });
});

test("formatLastError maps error codes to actionable quick-fix CTA buttons (fixAction)", () => {
  for (const code of ["E_BRIDGE_DOWN", "E_BRIDGE_STALE", "E_AUTH"]) {
    assert.deepEqual(formatLastError({ code }).fixAction, { id: "reconnect", label: "Kết nối lại ngay" });
  }
  for (const code of ["E_STALE_REF", "E_REF_NOT_FOUND", "E_NEED_SNAPSHOT"]) {
    assert.deepEqual(formatLastError({ code }).fixAction, { id: "snapshot", label: "Quét lại DOM" });
  }
  assert.deepEqual(formatLastError({ code: "E_DIALOG_OPEN" }).fixAction, {
    id: "dismiss_dialog",
    label: "Đóng hộp thoại",
  });
  assert.deepEqual(formatLastError({ code: "E_TAB_LEASED" }).fixAction, {
    id: "release_leases",
    label: "Nhả khóa Tab",
  });
  assert.deepEqual(formatLastError({ code: "E_INTERNAL" }).fixAction, {
    id: "diagnose",
    label: "Chẩn đoán QA",
  });
});

test("formatDiagnosticsSummary renders QA health score, counts, and top root-cause findings", () => {
  const out = formatDiagnosticsSummary({
    result: {
      score: 72,
      status: "degraded",
      consoleErrors: [{ text: "Uncaught TypeError" }, { text: "Failed to fetch" }],
      networkFailures: [{ url: "https://a.test/api/orders", status: 502 }],
      brokenImages: [{ src: "https://a.test/logo.png" }],
      findings: [
        { code: "NET_5XX", why: "API /api/orders trả mã 502 Bad Gateway gây lỗiUncaught TypeError trên UI." },
        "Ảnh logo.png bị hỏng (naturalWidth=0).",
      ],
    },
  });
  assert.match(out, /Điểm sức khỏe QA: 72\/100 \(degraded\)/);
  assert.match(out, /Lỗi Console: 2 · Lỗi Mạng \(4xx\/5xx\): 1 · Ảnh hỏng: 1/);
  assert.match(out, /• NET_5XX: API \/api\/orders trả mã 502 Bad Gateway/);
  assert.match(out, /• Ảnh logo\.png bị hỏng/);
});

test("formatUiUxSummary renders UI/UX visual score, overflow/clipping/overlap/row-button counts, and findings", () => {
  const clean = formatUiUxSummary({
    result: {
      score: 100,
      status: "excellent",
      summary: {
        horizontalOverflow: false,
        clippedCount: 0,
        overlapCount: 0,
        inconsistentRowCount: 0,
      },
      findings: [],
    },
  });
  assert.match(clean, /Điểm thẩm định UI\/UX: 100\/100 \(excellent\)/);
  assert.match(clean, /Tràn ngang: Không · Bị cắt chữ: 0 · Đè nhau: 0 · Nút lệch cỡ: 0/);

  const issues = formatUiUxSummary({
    result: {
      score: 68,
      status: "needs_work",
      horizontalOverflow: true,
      clipped: [{ selector: "#tab-leases" }],
      overlaps: [{ a: "#a", b: "#b" }],
      inconsistentRows: [{ row: ".actions" }],
      findings: [{ code: "OVERFLOW_X", message: "Tràn ngang 15px tại khung 390px." }],
    },
  });
  assert.match(issues, /Điểm thẩm định UI\/UX: 68\/100 \(needs_work\)/);
  assert.match(issues, /Tràn ngang: CÓ · Bị cắt chữ: 1 · Đè nhau: 1 · Nút lệch cỡ: 1/);
  assert.match(issues, /• OVERFLOW_X: Tràn ngang 15px tại khung 390px\./);
});
