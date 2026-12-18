import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { BLOCKED_IDS, CAPTCHA_IDS, NATIVE_IDS, SITES, buildPlan, isRetryable, sanitize, summarize, toMarkdown, verdictFor } from "../../scripts/human-matrix.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/human-matrix.mjs", import.meta.url));
const site = (id) => SITES.find((s) => s.id === id);
const v = (id, obs) => verdictFor(site(id), obs);

test("plan has 14 rows: 1 blocked, 2 native, 3 captcha", () => {
  const plan = buildPlan();
  assert.equal(plan.ok, true, plan.problems.join(";"));
  assert.equal(plan.rows.length, 14);
  assert.deepEqual(BLOCKED_IDS, ["incolumitas-behavior"]);
  assert.deepEqual(NATIVE_IDS, ["browserleaks-tls", "tls-peet"]);
  assert.deepEqual(CAPTCHA_IDS, ["hcaptcha-demo", "turnstile-demo", "recaptcha-v3"]);
});

test("incolumitas reads #botScore and blocks on abs frames error", () => {
  assert.equal(v("incolumitas", { score: 0.8 }).verdict, "PASS");
  assert.equal(v("incolumitas", { score: 0.2 }).verdict, "FAIL");
  assert.equal(v("incolumitas", { score: 0 }).verdict, "FAIL");
  assert.equal(v("incolumitas", { score: null, bdClient: false, framesError: true, behavioralText: "..." }).verdict, "BLOCKED");
  assert.equal(v("incolumitas", { score: null, behavioralText: "..." }).verdict, "FAIL");
  assert.notEqual(v("incolumitas", { text: "score" }).verdict, "PASS");
});

test("sannysoft parses rows and needs no failed row", () => {
  const ok = v("sannysoft", { rows: [
    { name: "WebDriver\n(New)", result: "missing (passed)", cls: "result passed" },
    { name: "Plugins Length\n(Old)", result: "5", cls: "result passed" },
    { name: "WebGL Renderer", result: "ANGLE (NVIDIA)", cls: "passed" },
  ] });
  assert.equal(ok.verdict, "PASS");
  assert.equal(ok.evidence.webdriver, "missing (passed)");
  assert.equal(ok.evidence.plugins, "5");
  assert.match(ok.evidence.webgl, /ANGLE/);
  assert.equal(v("sannysoft", { rows: [{ name: "WebDriver", result: "present (failed)", cls: "result failed" }] }).verdict, "FAIL");
  assert.equal(v("sannysoft", { rows: [] }).verdict, "BLOCKED");
  assert.equal(v("sannysoft", { text: "WebDriver failed" }).verdict, "BLOCKED");
});

test("deviceinfo needs the checklist and no failed flag", () => {
  assert.equal(v("deviceinfo", { json: { isBot: false, details: { hasWebdriverTrue: false, isHeadlessChrome: false } } }).verdict, "PASS");
  const flagged = v("deviceinfo", { json: { isBot: false, details: { hasWebdriverTrue: true } } });
  assert.equal(flagged.verdict, "FAIL");
  assert.deepEqual(flagged.evidence.flags, ["hasWebdriverTrue"]);
  assert.equal(v("deviceinfo", { json: { isBot: true, details: {} } }).verdict, "FAIL");
  assert.equal(v("deviceinfo", {}).verdict, "BLOCKED");
});

test("pixelscan reads the scan rows", () => {
  const ok = v("pixelscan", { rendered: true, status: "consistent", proxy: "No proxy detected", masking: "No masking detected", bot: "No automated behavior detected" });
  assert.equal(ok.verdict, "PASS");
  assert.equal(ok.evidence.status, "consistent");
  assert.equal(v("pixelscan", { rendered: true, status: "inconsistent", proxy: "No proxy detected", masking: "No masking detected", bot: "No automated behavior detected" }).verdict, "FAIL");
  assert.equal(v("pixelscan", { rendered: true, status: "consistent", proxy: "Proxy detected", masking: "No masking detected", bot: "No automated behavior detected" }).verdict, "FAIL");
  assert.equal(v("pixelscan", { rendered: true, status: "masked", proxy: "No proxy detected", masking: "Masking detected", bot: "No automated behavior detected" }).verdict, "FAIL");
  assert.equal(v("pixelscan", { rendered: true, status: "consistent", proxy: "No proxy detected", masking: "No masking detected", bot: "Automated behavior detected" }).verdict, "FAIL");
  assert.equal(v("pixelscan", { rendered: false }).verdict, "BLOCKED");
});

test("iphey passes only a high trust score without unreliable flags", () => {
  assert.equal(v("iphey", { score: 100, label: "Trustworthy", sections: { bot: "hasCDP false hasWebdriver false" } }).verdict, "PASS");
  assert.equal(v("iphey", { score: 100, label: "Trustworthy", sections: { hardware: "unreliable" } }).verdict, "FAIL");
  assert.equal(v("iphey", { score: 40, label: "Risky", sections: {} }).verdict, "FAIL");
  assert.equal(v("iphey", {}).verdict, "BLOCKED");
});

test("creepjs passes only zero lies/headless/stealth", () => {
  assert.equal(v("creepjs", { trust: 100, lies: 0, headless: 0, stealth: 0 }).verdict, "PASS");
  assert.equal(v("creepjs", { trust: 100, lies: 2, headless: 0, stealth: 0 }).verdict, "FAIL");
  assert.equal(v("creepjs", { trust: 30, lies: 0, headless: 0, stealth: 0 }).verdict, "FAIL");
  assert.equal(v("creepjs", { trust: 100, lies: 0, headless: 19, stealth: 0 }).verdict, "FAIL");
  assert.equal(v("creepjs", { trust: 100, lies: 0, headless: 0, stealth: 5 }).verdict, "FAIL");
  assert.equal(v("creepjs", {}).verdict, "BLOCKED");
});

test("fingerprint needs confidence 1 and records the visitorId", () => {
  const ok = v("fingerprint", { visitorId: "yisiEH0I4yI5to7qALDO", confidence: 1, suspect: "label present" });
  assert.equal(ok.verdict, "PASS");
  assert.equal(ok.evidence.visitorId, "yisiEH0I4yI5to7qALDO");
  assert.equal(ok.evidence.suspect, "label present");
  assert.equal(v("fingerprint", { visitorId: "yisiEH0I4yI5to7qALDO", confidence: 0.98 }).verdict, "FAIL");
  assert.equal(v("fingerprint", { visitorId: null, confidence: 1 }).verdict, "BLOCKED");
});

test("amiunique and native TLS are N/A, JA3/JA4 recorded", () => {
  assert.equal(v("amiunique", { ratio: "0.01%" }).verdict, "N/A");
  assert.equal(v("amiunique", { ratio: null, botFlag: "bot detected" }).verdict, "FAIL");
  const tls = v("browserleaks-tls", { ja3: "be40ebe382818ee8a1819ced51865898", ja4: "t13d1517h2" });
  assert.equal(tls.verdict, "N/A");
  assert.equal(tls.evidence.ja3, "be40ebe382818ee8a1819ced51865898");
  assert.equal(tls.evidence.ja4, "t13d1517h2");
  assert.equal(v("tls-peet", { ja3: "539efb4f", ja4: "t13d1518h2" }).verdict, "N/A");
});

test("captcha is render-only and v3 never fails the human eval", () => {
  assert.equal(v("hcaptcha-demo", { widget: true, iframe: true }).verdict, "PASS");
  assert.equal(v("hcaptcha-demo", { widget: false }).verdict, "BLOCKED");
  assert.equal(v("turnstile-demo", { widget: true }).verdict, "PASS");
  assert.equal(v("turnstile-demo", { widget: false }).verdict, "BLOCKED");
  const v3 = v("recaptcha-v3", { score: 0.9, widget: true });
  assert.equal(v3.verdict, "N/A");
  assert.equal(v3.evidence.score, 0.9);
  assert.equal(v("recaptcha-v3", { score: null, widget: false }).verdict, "N/A");
  assert.equal(v("recaptcha-v3", { error: "E_TIMEOUT" }).verdict, "BLOCKED");
});

test("retry only covers closed/dragged tabs", () => {
  assert.equal(isRetryable("E_INTERNAL: Tabs cannot be edited"), true);
  assert.equal(isRetryable("E_TAB_CLOSED: No tab with given id"), true);
  assert.equal(isRetryable("tab was dragged"), true);
  assert.equal(isRetryable("E_BAD_ARGS: selector"), false);
  assert.equal(isRetryable(""), false);
});

test("summary prints non-pass lines and markdown carries counts", () => {
  const rows = [
    { id: "a", kind: "page", verdict: "PASS", reason: "ok" },
    { id: "b", kind: "page", verdict: "FAIL", reason: "no marker" },
    { id: "c", kind: "native", verdict: "N/A", reason: "native TLS" },
    { id: "d", kind: "blocked", verdict: "BLOCKED", reason: "502" },
  ];
  const s = summarize(rows);
  assert.equal(s.failures, 1);
  assert.equal(s.counts.PASS, 1);
  assert.equal(s.lines.length, 3);
  const md = toMarkdown(rows, { runId: "x" });
  assert.match(md, /\| b \| page \| FAIL \|/);
  assert.match(md, /Counts: PASS 1 · FAIL 1 · N\/A 1 · BLOCKED 1/);
});

test("sanitize drops email, JWT and IP", () => {
  const out = sanitize("a@b.co eyJabcdefghij.abcdefghij.abcdefgh token 42.118.52.242");
  assert.doesNotMatch(out, /a@b\.co/);
  assert.doesNotMatch(out, /42\.118\.52\.242/);
  assert.match(out, /<ip>/);
});

test("dry-run --only and self-test CLIs exit 0; unknown id exits 2", () => {
  const dry = spawnSync(process.execPath, [SCRIPT, "--dry-run", "--json"], { encoding: "utf8" });
  assert.equal(dry.status, 0, dry.stderr);
  const parsed = JSON.parse(dry.stdout);
  assert.equal(parsed.dryRun, true);
  assert.equal(parsed.rows.length, 14);
  assert.equal(parsed.summary.counts.BLOCKED, 1);
  assert.equal(parsed.summary.counts["N/A"], 3);

  const only = spawnSync(process.execPath, [SCRIPT, "--dry-run", "--only", "incolumitas,sannysoft", "--json"], { encoding: "utf8" });
  assert.equal(only.status, 0, only.stderr);
  assert.deepEqual(JSON.parse(only.stdout).rows.map((r) => r.id), ["incolumitas", "sannysoft"]);

  const bad = spawnSync(process.execPath, [SCRIPT, "--dry-run", "--only", "nope"], { encoding: "utf8" });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /E_USAGE/);

  const self = spawnSync(process.execPath, [SCRIPT, "--self-test"], { encoding: "utf8" });
  assert.equal(self.status, 0, self.stderr);
  assert.match(self.stdout, /^OK matrix self-test: \d+ checks/);
});
