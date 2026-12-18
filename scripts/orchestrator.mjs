// scripts/orchestrator.mjs — bo dieu phoi vong lap da agent cho repo nay
//
// Khong phu thuoc mot LLM cu the. No lam 4 viec:
//   1. Doc hang doi task (agents/tasks.json)
//   2. Sinh prompt tu van de cho agent tiep theo (tu prompt)
//   3. Chay gate va CHI cho phep danh dau done khi gate xanh (tu sua)
//   4. Ghi lich su + sinh docs/REPORT.md (truy vet)
//
// Vi du:
//   node scripts/orchestrator.mjs status
//   node scripts/orchestrator.mjs next
//   node scripts/orchestrator.mjs loop --max 3
//   node scripts/orchestrator.mjs done T11 --note "live pass"
//   node scripts/orchestrator.mjs report

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TASKS_PATH = join(ROOT, "agents", "tasks.json");
const STATE_PATH = join(ROOT, "agents", "state.json");
const QUEUE_DIR = join(ROOT, "agents", ".queue");
const GATE_PATH = join(ROOT, "test", ".gate.json");

const PRIORITY_LABEL = { 0: "P0", 1: "P1", 2: "P2", 3: "P3" };
const ROLE_RULES = {
  orchestrator: "Giu scope, khong tu y doi acceptance, chot tung buoc bang gate.",
  researcher: "Chi ket luan co nguon; moi de xuat phai kem URL va ham y cu the cho repo.",
  architect: "Thiet ke truoc khi code; ghi ADR ngan; neu khong do duoc thi khong phai loi ich.",
  implementer: "Test truoc, code sau, khong pha vo API cu; moi thay doi phai co test.",
  qa: "Chi tin so lieu do duoc; tai hien loi truoc khi sua; ghi lai truoc/sau.",
  security: "Gia dinh moi input la doc hai; chan o server-side, khong chi an UI.",
  reviewer: "Doc diff nhu nguoi review kho, chi ra cho sai cu the, khong khen chung chung.",
};

function loadTasks() {
  return JSON.parse(readFileSync(TASKS_PATH, "utf8"));
}
function saveTasks(doc) {
  doc.updated = new Date().toISOString().slice(0, 10);
  writeFileSync(TASKS_PATH, `${JSON.stringify(doc, null, 2)}\n`);
}
function loadState() {
  if (!existsSync(STATE_PATH)) return { history: [] };
  try {
    return JSON.parse(readFileSync(STATE_PATH, "utf8"));
  } catch {
    return { history: [] };
  }
}
function saveState(state) {
  writeFileSync(STATE_PATH, `${JSON.stringify(state, null, 2)}\n`);
}
function log(action, id, detail) {
  const state = loadState();
  state.history.push({ at: new Date().toISOString(), action, id, detail });
  if (state.history.length > 200) state.history = state.history.slice(-200);
  saveState(state);
}

function byId(doc, id) {
  const t = doc.tasks.find((x) => x.id.toLowerCase() === String(id).toLowerCase());
  if (!t) {
    console.error(`Khong co task ${id}. Dung: ${doc.tasks.map((x) => x.id).join(", ")}`);
    process.exit(2);
  }
  return t;
}

function nextTask(doc) {
  const rank = (t) => (t.status === "in_progress" ? -1 : t.priority);
  return [...doc.tasks]
    .filter((t) => t.status === "pending" || t.status === "in_progress" || t.status === "blocked")
    .sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id))[0];
}

function promptFor(task, doc) {
  const role = task.role ?? "implementer";
  const acceptance = (task.acceptance ?? []).map((a) => `- [ ] ${a}`).join("\n");
  const files = (task.files ?? []).join(", ") || "(tu xac dinh bang search_graph/grep)";
  const evidence = (task.evidence ?? []).join("\n- ") || "(chua co)";
  const blocked = doc.tasks.filter((t) => t.status === "blocked").map((t) => `${t.id} (${t.notes || "?"})`);
  return `# ${task.id} — ${task.title}

Ban la **${role}** trong doi agent cua repo \`${ROOT}\`.
${ROLE_RULES[role] ?? ROLE_RULES.implementer}

## Muc tieu
${task.title}

## File duoc cham
${files}

## Acceptance (phai dat TAT CA)
${acceptance}

## Evidence da co
- ${evidence}

${blocked.length ? `## Task dang blocked (khong lap lai loi cu)\n- ${blocked.join("\n- ")}\n` : ""}
## Vong lap bat buoc
1. **Doc truoc khi sua**: \`AGENTS.md\`, \`docs/PLAN.md\`, phan lien quan trong \`docs/AUDIT-CODE.md\` / \`docs/AUDIT-CONTRACT.md\` / \`docs/RESEARCH.md\`. Neu task cham vao protocol, doc ca \`../opencode-chrome-mcp/src/bridge.js\`.
2. **Viet test truoc** (hoac test tai hien loi) trong \`test/\`. Test phai fail vi ly do dung, khong phai loi syntax.
3. **Code thay doi nho nhat** dat acceptance. Khong refactor ngoai scope. Khong xoa test dang xanh.
4. **Tu prompt lai**: truoc khi ket thuc, tu tra loi 3 cau: (a) dieu gi co the sai? (b) test nao chung minh? (c) neu revert thi mat gi?
5. **Chay gate**:
   \`\`\`
   node scripts/gate.mjs
   \`\`\`
   Gate do -> doc loi, sua, chay lai. Khong duoc bo qua gate.
6. **Chi khi gate xanh**:
   \`\`\`
   node scripts/orchestrator.mjs done ${task.id} --note "<bang chung: test/so lieu>"
   \`\`\`
   Neu bi chan boi thu ngoai scope: \`node scripts/orchestrator.mjs block ${task.id} --reason "..."\`.

## Rang buoc
- Khong dung dynamic \`import()\`, \`eval\`, top-level await (MV3).
- Khong them quyen vao manifest neu khong co test/ly do.
- Khong dung \`sleep()\` thay cho cho trang thai that.
- Khong ghi token/secret vao code.
- Khong sua file cua repo \`opencode-chrome-mcp\` tru khi task cho phep.
- Neu thay doi output cua tool: cap nhat \`lib/protocol.js\`, MCP \`src/index.js\`, README, va test contract.
`;
}

function runGate() {
  const r = spawnSync(process.execPath, ["scripts/gate.mjs"], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 240000,
  });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  return { ok: r.status === 0, out };
}

function cmdStatus(doc) {
  const rows = doc.tasks.map((t) => ({
    id: t.id,
    P: PRIORITY_LABEL[t.priority] ?? `P${t.priority}`,
    role: t.role,
    status: t.status,
    title: t.title,
  }));
  const w = (k) => Math.max(k.length, ...rows.map((r) => String(r[k]).length));
  const widths = { id: w("id"), P: 2, role: w("role"), status: w("status") };
  console.log(`${"id".padEnd(widths.id)}  P   ${"role".padEnd(widths.role)}  ${"status".padEnd(widths.status)}  title`);
  for (const r of rows) {
    console.log(`${r.id.padEnd(widths.id)}  ${r.P.padEnd(3)} ${r.role.padEnd(widths.role)}  ${r.status.padEnd(widths.status)}  ${r.title}`);
  }
  const counts = rows.reduce((a, r) => ((a[r.status] = (a[r.status] ?? 0) + 1), a), {});
  console.log(`\n${rows.length} tasks: ${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(", ")}`);
  if (existsSync(GATE_PATH)) {
    const g = JSON.parse(readFileSync(GATE_PATH, "utf8"));
    console.log(`Gate: ${g.ok ? "PASS" : "FAIL"} (${g.passed}/${g.total}) at ${g.at}`);
  }
}

function cmdNext(doc) {
  const t = nextTask(doc);
  if (!t) {
    console.log("Khong con task nao. Chay `report` de chot.");
    return;
  }
  console.log(promptFor(t, doc));
}

function cmdLoop(doc, max) {
  mkdirSync(QUEUE_DIR, { recursive: true });
  const pending = doc.tasks
    .filter((t) => t.status === "pending" || t.status === "in_progress" || t.status === "blocked")
    .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id))
    .slice(0, max);
  if (!pending.length) {
    console.log("Khong con task nao.");
    return;
  }
  const written = [];
  for (const t of pending) {
    const file = join(QUEUE_DIR, `${t.id}.md`);
    writeFileSync(file, promptFor(t, doc));
    written.push(file);
  }
  console.log(`Da sinh ${written.length} prompt:`);
  for (const f of written) console.log(`  ${f}`);
  console.log("\nChay tung prompt bang agent cua ban, vi du:");
  console.log(`  Get-Content "${written[0]}" | opencode run`);
  console.log("Sau moi vong: node scripts/orchestrator.mjs done <id> --note \"...\"");
}

function cmdDone(doc, id, note, skipGate) {
  const task = byId(doc, id);
  if (task.status === "done" && !skipGate) {
    console.log(`${task.id} da done.`);
    return;
  }
  console.log(`Chay gate truoc khi danh dau ${task.id}...`);
  const gate = skipGate ? { ok: true, out: "skipped" } : runGate();
  const tail = gate.out.trim().split("\n").slice(-14).join("\n");
  console.log(tail);
  if (!gate.ok) {
    task.status = "blocked";
    task.notes = `Gate fail luc ${new Date().toISOString()}: ${tail.split("\n").filter((l) => l.startsWith("FAIL")).join(" | ")}`;
    saveTasks(doc);
    log("gate-fail", task.id, task.notes);
    console.error(`\n${task.id} -> blocked. Sua cho gate xanh roi chay lai.`);
    process.exit(1);
  }
  task.status = "done";
  if (note) task.notes = note;
  saveTasks(doc);
  log("done", task.id, note ?? "");
  console.log(`\n${task.id} -> done.`);
  const t = nextTask(doc);
  if (t) console.log(`Tiep theo: ${t.id} — ${t.title}\n  node scripts/orchestrator.mjs next`);
}

function cmdBlock(doc, id, reason) {
  const task = byId(doc, id);
  task.status = "blocked";
  task.notes = reason || task.notes || "blocked";
  saveTasks(doc);
  log("block", task.id, task.notes);
  console.log(`${task.id} -> blocked: ${task.notes}`);
}

function cmdReset(doc, id) {
  const task = byId(doc, id);
  task.status = "pending";
  saveTasks(doc);
  log("reset", task.id, "");
  console.log(`${task.id} -> pending`);
}

function cmdReport(doc) {
  const gate = existsSync(GATE_PATH) ? JSON.parse(readFileSync(GATE_PATH, "utf8")) : null;
  const state = loadState();
  const lines = [];
  lines.push("# Report — OpenCode Browser Control v2");
  lines.push("");
  lines.push(`> Sinh tu dong boi \`scripts/orchestrator.mjs report\` luc ${new Date().toISOString()}.`);
  lines.push("");
  lines.push("## Ket qua gate");
  lines.push("");
  if (gate) {
    lines.push(`${gate.ok ? "**PASS**" : "**FAIL**"} — ${gate.passed}/${gate.total} gate, ${gate.at}`);
    lines.push("");
    lines.push("| Gate | Ket qua | Chi tiet |");
    lines.push("|---|---|---|");
    for (const r of gate.results) {
      lines.push(`| ${r.id} | ${r.ok ? "PASS" : "FAIL"} | ${String(Array.isArray(r.detail) ? r.detail.join("; ") : r.detail).replace(/\|/g, "\\|").replace(/\n/g, " ")} |`);
    }
  } else {
    lines.push("_Chua chay gate._");
  }
  lines.push("");
  lines.push("## Task");
  lines.push("");
  lines.push("| ID | P | Role | Trang thai | Task |");
  lines.push("|---|---|---|---|---|");
  for (const t of doc.tasks) {
    lines.push(`| ${t.id} | ${PRIORITY_LABEL[t.priority] ?? t.priority} | ${t.role} | ${t.status} | ${t.title} |`);
  }
  lines.push("");
  lines.push("## Vong lap gan nhat");
  lines.push("");
  const recent = state.history.slice(-12).reverse();
  if (!recent.length) lines.push("_Chua co lich su._");
  for (const h of recent) lines.push(`- ${h.at} — **${h.action}** ${h.id}${h.detail ? `: ${h.detail}` : ""}`);
  lines.push("");
  if (existsSync(join(ROOT, "test", "live-results.md"))) {
    lines.push("## Live test");
    lines.push("");
    lines.push(readFileSync(join(ROOT, "test", "live-results.md"), "utf8"));
  }
  const out = join(ROOT, "docs", "REPORT.md");
  writeFileSync(out, `${lines.join("\n")}\n`);
  log("report", "-", out);
  console.log(`Da ghi ${out}`);
}

// ------------------------------------------------------------------- main
const [cmd = "status", ...rest] = process.argv.slice(2);
const doc = loadTasks();
const flag = (name) => {
  const i = rest.indexOf(name);
  return i === -1 ? null : rest[i + 1] ?? "";
};
const has = (name) => rest.includes(name);

switch (cmd) {
  case "status":
    cmdStatus(doc);
    break;
  case "next":
    cmdNext(doc);
    break;
  case "loop":
    cmdLoop(doc, Number(flag("--max") ?? 3) || 3);
    break;
  case "done":
    cmdDone(doc, rest.find((x) => !x.startsWith("--")), flag("--note"), has("--skip-gate"));
    break;
  case "block":
    cmdBlock(doc, rest.find((x) => !x.startsWith("--")), flag("--reason"));
    break;
  case "reset":
    cmdReset(doc, rest.find((x) => !x.startsWith("--")));
    break;
  case "report":
    cmdReport(doc);
    break;
  case "prompt": {
    const id = flag("--task");
    const t = id ? byId(doc, id) : nextTask(doc);
    console.log(t ? promptFor(t, doc) : "Khong con task.");
    break;
  }
  default:
    console.log(`Lenh: status | next | loop --max N | done <id> [--note] [--skip-gate] | block <id> --reason | reset <id> | prompt [--task id] | report`);
    process.exit(1);
}
