#!/usr/bin/env node
/**
 * Autonomous Self-Prompting & Self-Verification Runner for Branch M02
 * (CDP 1.3 Control, Multi-Frame AX Snapshot, Set-of-Mark F05 Grounding, 5-Point Actionability, Merkle Diff, OOPIF Offsets & Settle)
 *
 * Usage:
 *   node feature_tree_chunks/step3_execution_nodes/self_test_m02_autonomous.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { SnapshotStore } from "../../lib/refs.js";
import { checkElementActionability } from "../../lib/actionability.js";
import { frameOffset } from "../../lib/ax.js";
import { waitForSettled } from "../../lib/settle.js";
import {
  computeSnapshotMerkleDiff,
  splitRegions,
  estimateTokens,
  buildActionabilityProbeExpression,
  verifyAndAlignElementActionability,
} from "../../lib/perception.js";
import {
  getProgressiveFeatureTree,
  runUniversalAgiFeatureSkill,
  runAiChatTurn,
} from "../../lib/ai-studio.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");

async function runM02SelfTest() {
  const startedAt = new Date().toISOString();
  const promptTranscript = [];
  const nodeResults = [];

  console.log("================================================================================");
  console.log("🚀 KHỞI ĐỘNG HỆ THỐNG TỰ PROMPT & TỰ KIỂM THỬ TỰ ĐỘNG - NHÁNH M02");
  console.log("   (CDP Multi-Frame AX Snapshot, Set-of-Mark F05, Actionability, Merkle Diff, OOPIF)");
  console.log("================================================================================\n");

  // Load Tree Specification
  const manifestPath = path.join(repoRoot, "feature_tree_chunks", "00_master_chunking_manifest.json");
  const scenariosPath = path.join(__dirname, "scenarios_m02_cdp_ax_snapshot_som_grounding.json");

  assert.ok(fs.existsSync(manifestPath), "Manifest 00_master_chunking_manifest.json phải tồn tại.");
  assert.ok(fs.existsSync(scenariosPath), "Kịch bản M02 scenarios_m02...json phải tồn tại.");

  const scenariosData = JSON.parse(fs.readFileSync(scenariosPath, "utf8"));
  console.log(`[INIT] Đã nạp ${scenariosData.execution_nodes.length} Nút Kịch Bản (Execution Nodes) của M02.\n`);

  // --- NODE-M02-01: Generation Guard ---
  console.log("--- BẮT ĐẦU KIỂM THỬ: NODE-M02-01 (Generation Guard - Stale Ref Protection) ---");
  const prompt1 = "Kiểm tra cơ chế chặn click nhầm vào tham chiếu cũ (E_STALE_REF) khi trang đã chuyển thế hệ snapshot.";
  promptTranscript.push({ node: "NODE-M02-01", prompt: prompt1 });

  const store = new SnapshotStore({ maxEntriesPerTab: 5 });
  const tabId = 1;
  const clientId = "client-1";
  const snap1 = {
    url: "https://example.com/page1",
    epoch: 1,
    entries: [{ backendNodeId: 101, role: "button", name: "Submit" }],
  };
  const snap2 = {
    url: "https://example.com/page2",
    epoch: 2,
    entries: [{ backendNodeId: 201, role: "button", name: "Confirm" }],
  };

  const rec1 = store.set(clientId, tabId, snap1);
  const ref1 = rec1.entries[0].ref;
  store.set(clientId, tabId, snap2);

  let staleCaught = false;
  try {
    store.resolve(clientId, tabId, { ref: ref1, generation: rec1.generation });
  } catch (err) {
    if (err.code === "E_STALE_REF") staleCaught = true;
  }

  assert.ok(staleCaught, "SnapshotStore phải ném lỗi E_STALE_REF khi generation bị lệch");
  console.log("   ✔ NODE-M02-01 PASSED: Bắt chính xác lỗi E_STALE_REF khi gặp tham chiếu cũ.");
  nodeResults.push({ node_id: "NODE-M02-01", status: "PASSED", details: "Caught E_STALE_REF across snapshot generations." });

  // --- NODE-M02-02: Set-of-Mark Grounding (F05) ---
  console.log("\n--- BẮT ĐẦU KIỂM THỬ: NODE-M02-02 (Set-of-Mark [data-oc-id] & Token Reduction F05) ---");
  const prompt2 = "Thực thi runUniversalAgiFeatureSkill với featureId: 5 để chắt lọc DOM và đánh số Set-of-Mark.";
  promptTranscript.push({ node: "NODE-M02-02", prompt: prompt2 });

  const mockCdpSend = async (_tab, method, params) => {
    if (method === "Runtime.evaluate") {
      return {
        result: {
          value: {
            url: "https://example.com/demo",
            title: "Demo Page",
            rawHtmlLen: 24000,
            interactive: Array.from({ length: 42 }, (_, i) => ({
              index: i + 1,
              tag: i % 2 ? "button" : "input",
              type: i % 2 ? "submit" : "text",
              text: `Field ${i + 1}`,
              x: 100 + i * 5,
              y: 50 + i * 10,
              w: 80,
              h: 30,
            })),
          },
        },
      };
    }
    return {};
  };

  const f05Result = await runUniversalAgiFeatureSkill({
    featureId: 5,
    tabId: 5,
    sendCdp: mockCdpSend,
  });

  assert.ok(f05Result.ok, "F05 phải thực thi thành công");
  assert.equal(f05Result.code, "F05");
  const savedPercent = f05Result.details?.tokenStats?.savedPercent ?? 0;
  assert.ok(savedPercent >= 90, `F05 phải tiết kiệm >= 90% token so với HTML thô, got ${savedPercent}%`);
  console.log(`   ✔ NODE-M02-02 PASSED: Đánh dấu ${f05Result.details.markedElements} phần tử Set-of-Mark, tiết kiệm ${savedPercent}% tokens.`);
  nodeResults.push({ node_id: "NODE-M02-02", status: "PASSED", details: `Tagged ${f05Result.details.markedElements} marks, saved ${savedPercent}% tokens.` });

  // --- NODE-M02-03: Element Actionability 5-Point Hit Test ---
  console.log("\n--- BẮT ĐẦU KIỂM THỬ: NODE-M02-03 (5-Point Geometric Actionability Check) ---");
  const prompt3 = "Kiểm tra khả năng tương tác của phần tử trước khi click bằng 5 điểm hit testing.";
  promptTranscript.push({ node: "NODE-M02-03", prompt: prompt3 });

  const hiddenElem = { w: 0, h: 0, style: { display: "none" } };
  const visibleElem = { w: 100, h: 40, style: { display: "block", opacity: "1" } };
  const partiallyOccluded = {
    w: 100,
    h: 50,
    style: { display: "block" },
    hitTest: [{ free: true }, { free: false }, { free: true }, { free: true }, { free: true }],
  };
  const fullyBlocked = {
    w: 100,
    h: 50,
    style: { display: "block" },
    hitTest: [{ free: false }, { free: false }, { free: false }, { free: false }, { free: false }],
    blocker: { tag: "div", className: "modal-backdrop" },
  };

  const checkHidden = checkElementActionability(hiddenElem);
  const checkVisible = checkElementActionability(visibleElem);
  const checkPartial = checkElementActionability(partiallyOccluded);
  const checkBlocked = checkElementActionability(fullyBlocked);

  assert.equal(checkHidden.actionable, false, "Phần tử ẩn kích thước 0 phải bị từ chối");
  assert.equal(checkVisible.actionable, true, "Phần tử hiển thị đầy đủ phải được chấp nhận");
  assert.equal(checkPartial.actionable, true, "Phần tử chỉ bị che 1 góc vẫn actionable");
  assert.equal(checkBlocked.actionable, false, "Phần tử bị che cả 5 điểm bởi modal backdrop phải bị chặn");
  console.log("   ✔ NODE-M02-03 PASSED: Phân biệt chính xác partial occlusion vs full modal blocker.");
  nodeResults.push({ node_id: "NODE-M02-03", status: "PASSED", details: "Verified 5-point geometric occlusion logic." });

  // --- NODE-M02-04: Merkle Differential Snapshot & ContextCraft Tiers ---
  console.log("\n--- BẮT ĐẦU KIỂM THỬ: NODE-M02-04 (Merkle Differential Snapshot & ContextCraft Tiers) ---");
  const prompt4 = "So sánh cây DOM bằng Merkle diff và phân phối token theo các tầng ContextCraft TREE < SIGS < SKEL < FULL.";
  promptTranscript.push({ node: "NODE-M02-04", prompt: prompt4 });

  const prevEntries = [
    { role: "navigation", name: "Sidebar" },
    ...Array.from({ length: 20 }, (_, i) => ({ role: "link", name: `Item ${i}`, ref: `nav${i}` })),
    { role: "main", name: "Content" },
    { role: "heading", name: "Dashboard" },
    { role: "button", name: "Submit", ref: "btn1" },
    { role: "contentinfo", name: "Footer" },
    { role: "text", name: "© 2026", ref: "ft1" },
  ];

  // Modify only main button text
  const nextEntries = [
    { role: "navigation", name: "Sidebar" },
    ...Array.from({ length: 20 }, (_, i) => ({ role: "link", name: `Item ${i}`, ref: `nav${i}` })),
    { role: "main", name: "Content" },
    { role: "heading", name: "Dashboard" },
    { role: "button", name: "Submitting...", ref: "btn1" },
    { role: "contentinfo", name: "Footer" },
    { role: "text", name: "© 2026", ref: "ft1" },
  ];

  const diffResult = computeSnapshotMerkleDiff(prevEntries, nextEntries, { tier: "FULL" });
  assert.equal(diffResult.mode, "diff", "Thay đổi cục bộ phải chọn mode diff");
  assert.ok(diffResult.stats.unchanged >= 20, "Vùng navigation và footer không đổi phải được giữ nguyên");

  const cost = (tier) => estimateTokens(computeSnapshotMerkleDiff(null, nextEntries, { tier }).text);
  const [treeTokens, sigsTokens, skelTokens, fullTokens] = ["TREE", "SIGS", "SKEL", "FULL"].map(cost);
  assert.ok(treeTokens <= sigsTokens, "TREE token <= SIGS token");
  assert.ok(sigsTokens <= skelTokens, "SIGS token <= SKEL token");
  assert.ok(skelTokens <= fullTokens, "SKEL token <= FULL token");
  console.log(`   ✔ NODE-M02-04 PASSED: Merkle diff unchanged=${diffResult.stats.unchanged}, ContextCraft 4-tiers: TREE (${treeTokens}) < SIGS (${sigsTokens}) < SKEL (${skelTokens}) <= FULL (${fullTokens})`);
  nodeResults.push({ node_id: "NODE-M02-04", status: "PASSED", details: `Merkle diff unchanged=${diffResult.stats.unchanged}. Tiers validated.` });

  // --- NODE-M02-05: OOPIF Coordinate Translation ---
  console.log("\n--- BẮT ĐẦU KIỂM THỬ: NODE-M02-05 (Out-of-Process iframe Coordinate Translation) ---");
  const prompt5 = "Tịnh tiến tọa độ phần tử con bên trong khung OOPIF theo vị trí của iframe chủ.";
  promptTranscript.push({ node: "NODE-M02-05", prompt: prompt5 });

  const cdpOopifMock = {
    frameSession: (_t, alias) => (alias === "iframe_payment" ? { alias, sessionId: "S1", targetId: "FRAME_PAYMENT_1" } : null),
    async send(tabId, method, params, opts = {}) {
      if (method === "DOM.getFrameOwner") {
        assert.equal(params?.frameId, "FRAME_PAYMENT_1");
        return { backendNodeId: 888 };
      }
      if (method === "DOM.getBoxModel") {
        return { model: { border: [100, 250, 400, 250, 400, 650, 100, 650] } };
      }
      return {};
    },
  };

  const offset = await frameOffset(cdpOopifMock, 1, "iframe_payment");
  assert.equal(offset.x, 100);
  assert.equal(offset.y, 250);

  const childBox = { x: 20, y: 15, w: 80, h: 30 };
  const translated = { x: childBox.x + offset.x, y: childBox.y + offset.y };
  assert.equal(translated.x, 120);
  assert.equal(translated.y, 265);
  console.log(`   ✔ NODE-M02-05 PASSED: Đã tịnh tiến tọa độ OOPIF từ (20, 15) -> (${translated.x}, ${translated.y}) chính xác 100%.`);
  nodeResults.push({ node_id: "NODE-M02-05", status: "PASSED", details: "OOPIF translation offset applied accurately." });

  // --- NODE-M02-06: Settle DOM & Network Assurance ---
  console.log("\n--- BẮT ĐẦU KIỂM THỬ: NODE-M02-06 (CDP Network & DOM Mutation Settle Assurance) ---");
  const prompt6 = "Kiểm tra hàm settle từ chối xác nhận ổn định khi domSeqDelta > 0 (DOM đang liên tục thay đổi).";
  promptTranscript.push({ node: "NODE-M02-06", prompt: prompt6 });

  let virtualDomSeq = 100;
  const cdpSettleMock = {
    send: async () => ({ result: { value: "complete|https://example.com/|10|100" } }),
    inflightCount: () => 0,
    domSeq: () => virtualDomSeq++,
  };

  let rejected = false;
  try {
    await waitForSettled(cdpSettleMock, 1, { timeoutMs: 250, quietMs: 50, pollMs: 20 });
  } catch (err) {
    if (err.code === "E_TIMEOUT") rejected = true;
  }
  assert.ok(rejected, "Không được báo settled khi DOM đang biến động liên tục");

  // Steady case
  const calmDomSeq = 200;
  const cdpCalmMock = {
    send: async () => ({ result: { value: "complete|https://example.com/|10|100" } }),
    inflightCount: () => 0,
    domSeq: () => calmDomSeq,
  };
  const steadyRes = await waitForSettled(cdpCalmMock, 1, { timeoutMs: 800, quietMs: 60, pollMs: 20 });
  assert.equal(steadyRes.stable, true);
  assert.equal(steadyRes.domSeqDelta, 0);

  console.log("   ✔ NODE-M02-06 PASSED: Settle từ chối xác nhận giả mạo khi DOM đang biến động và xác nhận chính xác khi ổn định.");
  nodeResults.push({ node_id: "NODE-M02-06", status: "PASSED", details: "Settle accurately distinguished moving vs stable DOM mutations." });

  // Verification Summary & Output Report
  const finishedAt = new Date().toISOString();
  const allPassed = nodeResults.every((r) => r.status === "PASSED");
  const report = {
    module_id: "M02",
    title: "CDP Multi-Frame AX Snapshot, Set-of-Mark F05 Grounding, Merkle Diff & OOPIF",
    started_at: startedAt,
    finished_at: finishedAt,
    total_nodes: nodeResults.length,
    passed_nodes: nodeResults.filter((r) => r.status === "PASSED").length,
    failed_nodes: nodeResults.filter((r) => r.status !== "PASSED").length,
    all_passed: allPassed,
    prompt_transcript: promptTranscript,
    node_results: nodeResults,
  };

  const reportPath = path.join(__dirname, "M02_SELF_TEST_REPORT.json");
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), "utf8");

  console.log("\n================================================================================");
  console.log(`🎉 HOÀN THÀNH TOÀN BỘ 6/6 NÚT KIỂM THỬ TỰ ĐỘNG CỦA NHÁNH M02!`);
  console.log(`   Kết quả: ${report.passed_nodes}/${report.total_nodes} Passed (${allPassed ? "100% HOÀN HẢO" : "CẦN SỬA"})`);
  console.log(`   Báo cáo chi tiết đã lưu: ${reportPath}`);
  console.log("================================================================================\n");

  if (!allPassed) process.exit(1);
}

runM02SelfTest().catch((err) => {
  console.error("FATAL ERROR IN M02 SELF-TEST RUNNER:", err);
  process.exit(1);
});
