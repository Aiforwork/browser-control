// bench/bench-snapshot.mjs — do snapshot cold / warm / delta tren fixture tat dinh
//
// Chay: node bench/bench-snapshot.mjs            (200 / 1000 / 5000 node)
//       node bench/bench-snapshot.mjs --json     (in JSON, khong bang)
// Ghi: bench/last-snapshot.json (gitignored, nhu bench/last*.json)
//
// Khong can Chrome, khong can bridge: dung FakeCdp + fixture cay AX sinh tu
// code. Nho vay ket qua lap lai duoc giua cac may va trong CI.
//
// Budget cua T57 la p50 < 120ms voi 200 node. Fixture do duoc chi phi THAT
// cua engine (build entries, store, render) va giu nguyen cau truc async cua
// mot vong CDP (setImmediate). KHONG mo phong do tre/bang thong Chrome — bao
// cao ghi ro scope nay.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { axTree, FakeCdp } from "../test/harness.mjs";
import { captureSnapshot } from "../lib/ax.js";
import { SnapshotStore } from "../lib/refs.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TAB = 1;
const URL_ = "https://bench.test/fixture";
const TITLE = "Snapshot Bench";
const PAGE = 200; // maxNodes mac dinh cua tool snapshot

const SIZES = String(process.env.BENCH_SIZES ?? "200,1000,5000")
  .split(",")
  .map((v) => Number(v.trim()))
  .filter((n) => Number.isFinite(n) && n > 0);
const REPS = Math.max(3, Number(process.env.BENCH_REPS ?? 12));
const JSON_OUT = process.argv.includes("--json");

/**
 * Cay AX tat dinh, ~`target` node. Moi section 6 node deu duoc buildEntries
 * giu lai (region co ten, heading, text, button, link, textbox) nen so node
 * snapshot xap xi target.
 */
function fixture(target) {
  const spec = [
    { role: "RootWebArea", name: "Bench" },
    { role: "main", parent: 0 },
  ];
  let section = 0;
  while (spec.length < target) {
    const parent = spec.length;
    spec.push({ role: "region", name: `Section ${section}`, parent: 1 });
    spec.push({ role: "heading", name: `Heading ${section}`, props: { level: 2 }, parent });
    spec.push({ role: "StaticText", name: `Body copy for section ${section}`, parent });
    spec.push({ role: "button", name: `Action ${section}`, parent });
    spec.push({ role: "link", name: `Link ${section}`, props: { url: `https://bench.test/${section}` }, parent });
    spec.push({ role: "textbox", name: `Field ${section}`, parent });
    section++;
  }
  return axTree(spec.slice(0, target));
}

/** FakeCdp co do tre transport gia lap cho moi lan doc AX. */
function makeCdp(state) {
  const cdp = new FakeCdp(async (tabId, method) => {
    if (method === "Accessibility.getFullAXTree") {
      // Mot vong CDP gia lap: giu async, khong them do tre gia tao.
      await new Promise((r) => setImmediate(r));
      state.axReads++;
      return state.tree;
    }
    return {};
  });
  // Cac tin hieu ma cache dung de xac thuc (CdpManager that cung cap tuong tu).
  cdp.pageEpoch = () => state.epoch;
  cdp.attachEpoch = () => state.attachSeq;
  cdp.domSeq = () => state.domSeq;
  return cdp;
}

function pct(sorted, p) {
  if (!sorted.length) return null;
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))];
}

function stat(xs) {
  const a = [...xs].sort((x, y) => x - y);
  return {
    n: a.length,
    p50: pct(a, 50),
    p95: pct(a, 95),
    min: a[0] ?? null,
    max: a[a.length - 1] ?? null,
  };
}

const round = (v, d = 2) => (v === null || v === undefined ? null : Number(Number(v).toFixed(d)));

async function measure(size) {
  const state = { tree: fixture(size), axReads: 0, epoch: 1, attachSeq: 1, domSeq: 1 };
  const cdp = makeCdp(state);
  const store = new SnapshotStore();
  const clientId = `bench-${size}`;
  const runs = { cold: [], warm: [], delta: [], warmFull: [] };
  let nodes = 0;
  let chars = 0;
  let deltaChars = 0;

  const snap = (extra = {}) =>
    captureSnapshot({
      cdp,
      store,
      clientId,
      tabId: TAB,
      url: URL_,
      title: TITLE,
      maxNodes: PAGE,
      frames: false,
      ...extra,
    });

  const timed = async (fn) => {
    const t = process.hrtime.bigint();
    const out = await fn();
    return { ms: Number(process.hrtime.bigint() - t) / 1e6, out };
  };

  // JIT warm-up (khong tinh vao so lieu).
  store.invalidateTab(TAB);
  await snap();
  await snap();

  for (let i = 0; i < REPS; i++) {
    // Cold: bo cache + store cua tab -> doc AX that.
    store.invalidateTab(TAB);
    const cold = await timed(() => snap());
    const warm = await timed(() => snap());
    const warmFull = await timed(() => snap({ maxNodes: 40 }));
    const delta = await timed(() => snap({ diff: true }));
    runs.cold.push(cold.ms);
    runs.warm.push(warm.ms);
    runs.warmFull.push(warmFull.ms);
    runs.delta.push(delta.ms);
    if (!nodes) {
      nodes = cold.out.record.entries.length;
      chars = cold.out.rendered.text.length;
      deltaChars = delta.out.rendered.text.length;
    }
  }

  const cold = stat(runs.cold);
  const warm = stat(runs.warm);
  const delta = stat(runs.delta);
  return {
    size,
    fixtureAxNodes: state.tree.nodes.length,
    snapshotNodes: nodes,
    chars,
    charsPerNode: nodes ? round(chars / nodes, 1) : null,
    deltaChars,
    axReads: state.axReads,
    cold,
    warm,
    warmFull: stat(runs.warmFull),
    delta,
    speedup: {
      coldOverWarm: warm.p50 ? round(cold.p50 / warm.p50) : null,
      coldOverDelta: delta.p50 ? round(cold.p50 / delta.p50) : null,
    },
  };
}

const results = [];
for (const size of SIZES) results.push(await measure(size));

const budgetRow = results.find((r) => r.size >= PAGE) ?? results[0];
const measured = budgetRow?.cold?.p50 ?? null;
const budget = {
  nodes: PAGE,
  p50Ms: 120,
  measuredP50Ms: measured,
  metric: "cold snapshot p50 (cache miss; async cua mot vong CDP, khong co do tre mang)",
  proven: measured !== null && measured < 120,
  scope: "fixture engine + one async tick per AX read; live Chrome transport NOT measured",
};

const report = {
  at: new Date().toISOString(),
  node: process.version,
  platform: `${process.platform}-${process.arch}`,
  chrome: false,
  transport: { perAxRead: "setImmediate (async shape only, no network delay)" },
  reps: REPS,
  pageSize: PAGE,
  budget,
  claim: budget.proven ? "pass-on-fixture" : "fail",
  liveChrome: "partial: not measured in this environment",
  sizes: results,
};

const outPath = join(ROOT, "bench", "last-snapshot.json");
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);

if (JSON_OUT) {
  console.log(JSON.stringify(report, null, 2));
} else {
  const pad = (v, w) => String(v ?? "-").padStart(w);
  console.log(`snapshot bench — fixture, transport=setImmediate, reps=${REPS}`);
  console.log("nodes  ax    p50     p95     chars  c/node  p50warm  p50delta  speedup(cold/warm)");
  for (const r of results) {
    console.log(
      `${pad(r.snapshotNodes, 5)}  ${pad(r.fixtureAxNodes, 5)} ${pad(round(r.cold.p50), 7)} ${pad(round(r.cold.p95), 7)} ` +
        `${pad(r.chars, 6)} ${pad(r.charsPerNode, 7)} ${pad(round(r.warm.p50), 8)} ${pad(round(r.delta.p50), 9)} ${pad(r.speedup.coldOverWarm, 18)}x`,
    );
  }
  console.log(
    `\nbudget: p50 < ${budget.p50Ms}ms @ ${budget.nodes} nodes -> ${round(measured)}ms ` +
      `${budget.proven ? "PROVEN on fixture" : "NOT PROVEN"}`,
  );
  console.log(`live Chrome: ${report.liveChrome}`);
  console.log(`wrote ${outPath}`);
}

// Regression floor: budget vuot hoac cache khong con tac dung -> CI fail.
if (!budget.proven) process.exitCode = 1;
