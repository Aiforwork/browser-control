// test/unit/a11y.test.mjs — T56 deterministic accessibility rules.
//
// The rule engine is pure: fixtures below are the same inventory shape the
// page-side collector returns. Integration cases drive the real `audit` tool
// through FakeCdp, so the wire shape and the bounds are covered too.

import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import {
  DEFAULT_LIMITS,
  MAX_NODES,
  RULE_IDS,
  collectExpression,
  contrastRatio,
  evaluateAudit,
  parseCssColor,
  runRules,
  auditScore,
} from "../../lib/a11y.js";

/* ------------------------------------------------------------------ fixtures */

const inventory = (over = {}) => ({
  ok: true,
  url: "https://fixture.test/a11y",
  title: "A11y fixture",
  lang: "en",
  hasHead: true,
  elements: [],
  ids: [],
  ariaRefs: [],
  scanned: 0,
  truncated: false,
  skippedHidden: 0,
  skippedDisabled: 0,
  idsTruncated: false,
  ...over,
});

const node = (over = {}) => ({
  sel: "body > div:nth-of-type(1)",
  tag: "div",
  type: "",
  role: "",
  href: false,
  tabIndex: -1,
  hasTabIndex: false,
  disabled: false,
  handler: false,
  contentEditable: false,
  heading: 0,
  ariaLevel: 0,
  textLen: 0,
  directTextLen: 0,
  descNameLen: 0,
  ariaLabelLen: 0,
  titleLen: 0,
  altPresent: true,
  altLen: 0,
  labelTextLen: 0,
  valueLabelLen: 0,
  ariaLabelledByLen: 0,
  inlineOutlineNone: false,
  inlineBoxShadow: false,
  outlineStyle: "auto",
  boxShadow: "none",
  hidden: false,
  ...over,
});

/** A page with nothing to report. */
function cleanFixture() {
  return inventory({
    scanned: 6,
    elements: [
      node({ sel: "h1", tag: "h1", heading: 1, textLen: 14 }),
      node({ sel: "#email", tag: "input", type: "email", tabIndex: 0, labelTextLen: 5 }),
      node({ sel: "button.primary", tag: "button", tabIndex: 0, textLen: 6 }),
      node({
        sel: "p.lead",
        tag: "p",
        directTextLen: 42,
        textLen: 42,
        color: "rgb(17, 17, 17)",
        bg: "rgb(255, 255, 255)",
        bgKnown: true,
        fontSize: 16,
        fontWeight: 400,
      }),
      node({ sel: "iframe#video", tag: "iframe", titleLen: 12 }),
      node({ sel: "img.hero", tag: "img", altPresent: true, altLen: 6 }),
    ],
  });
}

/** One instance of every defect the rules claim to catch. */
function defectFixture() {
  return inventory({
    scanned: 18,
    skippedHidden: 1,
    elements: [
      node({ sel: "h1", tag: "h1", heading: 1, textLen: 8 }),
      node({ sel: "#unlabeled", tag: "input", type: "email", tabIndex: 0 }),
      node({ sel: "button.icon", tag: "button", tabIndex: 0, textLen: 0 }),
      node({ sel: "div.card", tag: "div", handler: true }),
      node({ sel: "div.role-button", tag: "div", role: "button", tabIndex: -1, textLen: 3 }),
      node({ sel: "h3#empty", tag: "h3", heading: 3, textLen: 0 }),
      node({ sel: "iframe#ad", tag: "iframe", titleLen: 0 }),
      node({ sel: "img.logo", tag: "img", altPresent: false, altLen: 0 }),
      node({ sel: "p.muted", tag: "p", directTextLen: 20, textLen: 20, color: "rgb(153, 153, 153)", bg: "rgb(255, 255, 255)", bgKnown: true, fontSize: 16, fontWeight: 400 }),
      node({ sel: "p.gradient", tag: "p", directTextLen: 12, textLen: 12, color: "rgb(34, 34, 34)", bg: "rgb(250, 250, 250)", bgKnown: false, fontSize: 16, fontWeight: 400 }),
      node({ sel: "div.focus", tag: "div", role: "button", tabIndex: 0, hasTabIndex: true, textLen: 4, inlineOutlineNone: true, outlineStyle: "none" }),
      node({ sel: "div.positive", tag: "div", tabIndex: 3, hasTabIndex: true, handler: true, role: "button", textLen: 3 }),
      node({ sel: "#hidden-input", tag: "input", type: "text", hidden: true }),
    ],
    ids: [{ id: "dup", count: 2, sel: "#dup" }],
    ariaRefs: [{ sel: "#unlabeled", attr: "aria-labelledby", ids: "missing-label", missing: ["missing-label"], empty: [] }],
  });
}

/* --------------------------------------------------------------- color math */

test("contrast math: black/white is 21:1 and mid grey is below 4.5", () => {
  assert.equal(contrastRatio("#000000", "#ffffff").toFixed(2), "21.00");
  const grey = contrastRatio("rgb(119, 119, 119)", "rgb(255, 255, 255)");
  assert.ok(grey > 4.4 && grey < 4.5, `expected ~4.48, got ${grey}`);
  assert.equal(contrastRatio("not-a-color", "#fff"), null);
});

test("parseCssColor handles rgb/rgba/short hex and rejects junk", () => {
  assert.deepEqual(parseCssColor("rgb(1, 2, 3)"), { r: 1, g: 2, b: 3, a: 1 });
  assert.deepEqual(parseCssColor("rgba(1, 2, 3, 0.5)"), { r: 1, g: 2, b: 3, a: 0.5 });
  assert.deepEqual(parseCssColor("#fff"), { r: 255, g: 255, b: 255, a: 1 });
  assert.equal(parseCssColor("hsl(0, 0%, 0%)"), null);
});

/* ------------------------------------------------------------- clean fixture */

test("clean fixture produces no findings", () => {
  const out = runRules(cleanFixture());
  assert.deepEqual(out.findings, []);
  assert.equal(out.counts.errors, 0);
  assert.equal(out.counts.warnings, 0);
  assert.equal(out.counts.unknown, 0);
  assert.equal(auditScore(out.counts), 100);
});

/* ------------------------------------------------------------ defect fixture */

test("known-defect fixture fails every claimed rule, with selector/evidence/why", () => {
  const out = runRules(defectFixture());
  const rules = new Set(out.findings.map((f) => f.rule));
  for (const expected of [
    "label",
    "name",
    "role",
    "focusable",
    "focus-visible",
    "heading-order",
    "heading-empty",
    "iframe-title",
    "contrast",
    "duplicate-id",
    "aria-ref",
    "img-alt",
    "tabindex",
  ]) {
    assert.ok(rules.has(expected), `missing rule ${expected}; got ${[...rules].join(",")}`);
  }
  for (const finding of out.findings) {
    assert.ok(RULE_IDS.includes(finding.rule), `unexpected rule id ${finding.rule}`);
    assert.ok(finding.selector, `rule ${finding.rule} emitted a finding without a selector`);
    assert.ok(finding.evidence, `rule ${finding.rule} has no evidence`);
    assert.ok(finding.why, `rule ${finding.rule} has no why`);
    assert.ok(finding.message, `rule ${finding.rule} has no message`);
    assert.ok(["error", "warning", "info"].includes(finding.severity));
    assert.ok(["fail", "unknown"].includes(finding.status));
  }
  assert.ok(out.counts.errors > 0);
  assert.ok(out.counts.warnings > 0);
  assert.ok(out.counts.unknown > 0, "contrast with an unknown background must be reported as unknown");
  assert.ok(out.counts.total > 5);
});

test("a missing form label cannot be rescued by placeholder or hidden text", () => {
  const out = runRules(
    inventory({
      elements: [node({ sel: "#search", tag: "input", type: "search", tabIndex: 0, placeholderLen: 12 })],
    }),
  );
  const label = out.findings.find((f) => f.rule === "label");
  assert.ok(label);
  assert.match(label.evidence, /label=0/);
});

test("labelled controls pass through aria-label, wrapping label or title", () => {
  const out = runRules(
    inventory({
      elements: [
        node({ sel: "#a", tag: "input", type: "text", tabIndex: 0, ariaLabelLen: 4 }),
        node({ sel: "#b", tag: "input", type: "text", tabIndex: 0, labelTextLen: 6 }),
        node({ sel: "#c", tag: "select", tabIndex: 0, titleLen: 5 }),
      ],
    }),
  );
  assert.equal(out.findings.filter((f) => f.rule === "label").length, 0);
});

test("hidden and disabled elements are skipped visibly, not passed silently", () => {
  const out = runRules(
    inventory({
      skippedHidden: 2,
      skippedDisabled: 1,
      elements: [
        node({ sel: "#hidden", tag: "input", type: "text", hidden: true }),
        node({ sel: "#disabled", tag: "button", disabled: true, tabIndex: 0 }),
      ],
    }),
  );
  assert.equal(out.findings.filter((f) => f.rule === "label").length, 0);
  assert.equal(out.findings.filter((f) => f.rule === "focusable").length, 0);
  assert.equal(out.coverage.skippedHidden, 2);
  assert.equal(out.coverage.skippedDisabled, 1);
});

test("missing aria target is a finding, not a silent pass", () => {
  const out = runRules(
    inventory({
      ariaRefs: [{ sel: "#field", attr: "aria-describedby", ids: "gone", missing: ["gone"], empty: [] }],
    }),
  );
  const finding = out.findings.find((f) => f.rule === "aria-ref");
  assert.ok(finding);
  assert.match(finding.evidence, /missing=\[gone\]/);
});

test("inventory failure is an error finding, never a clean audit", () => {
  const out = evaluateAudit({ ok: false, error: "Expression threw" });
  assert.equal(out.mode, "inventory");
  assert.equal(out.counts.errors, 1);
  assert.equal(out.findings[0].rule, "inventory");
  assert.equal(out.findings[0].selector, "html");
  assert.match(out.findings[0].evidence, /Expression threw/);

  const empty = evaluateAudit(undefined);
  assert.equal(empty.mode, "error");
  assert.equal(empty.counts.errors, 1);
  assert.equal(empty.findings[0].rule, "inventory");
});

test("bounds: maxFindings caps output and records what was dropped", () => {
  const elements = [];
  for (let i = 0; i < 300; i++) {
    elements.push(node({ sel: `#field-${i}`, tag: "input", type: "text", tabIndex: 0 }));
  }
  const out = runRules(inventory({ elements, scanned: elements.length }), { maxFindings: 7 });
  assert.equal(out.findings.length, 7);
  assert.equal(out.findings.length + out.dropped, elements.length + 1, "300 label findings + 1 h1 heuristic");
  assert.equal(out.counts.total, 7);
  for (const f of out.findings) assert.ok(f.selector);
});

test("errors survive maxFindings even when unknown findings come first", () => {
  const elements = [];
  for (let i = 0; i < 50; i++) {
    elements.push(node({ sel: `p.u${i}`, tag: "p", directTextLen: 5, textLen: 5, bgKnown: false, fontSize: 16, fontWeight: 400 }));
  }
  elements.push(node({ sel: "#need-name", tag: "input", type: "text", tabIndex: 0 }));
  const out = runRules(inventory({ elements }), { maxFindings: 5 });
  assert.ok(out.findings.some((f) => f.rule === "label"), "label error must survive truncation");
  assert.equal(out.findings[0].severity, "error");
  assert.ok(out.dropped > 0);
});

test("rule filter only keeps requested rules and does not hide errors behind bounds", () => {
  const fixture = defectFixture();
  const onlyLabels = runRules(fixture, { rules: ["label", "aria-ref"] });
  assert.ok(onlyLabels.findings.length > 0);
  assert.deepEqual([...new Set(onlyLabels.findings.map((f) => f.rule))].sort(), ["aria-ref", "label"]);
});

test("findings carry shapes, not page content (no HTML/values/text dump)", () => {
  const serialised = JSON.stringify(runRules(defectFixture()).findings);
  assert.doesNotMatch(serialised, /outerHTML|innerHTML|<input|<button|<div/i);
  assert.doesNotMatch(serialised, /password|secret|token=/i);
  for (const finding of runRules(defectFixture()).findings) {
    assert.deepEqual(
      Object.keys(finding).sort(),
      ["evidence", "message", "rule", "selector", "severity", "status", "type", "why"],
    );
  }
});

/* ---------------------------------------------------------- collector bounds */

test("collector expression is bounded and never reads text/values/HTML", () => {
  const expr = collectExpression(120);
  assert.match(expr, /const CAP=120;/);
  assert.doesNotMatch(expr, /outerHTML|innerHTML/);
  assert.doesNotMatch(expr, /\.value\b/);
  assert.ok(collectExpression(999999).includes(`const CAP=${MAX_NODES};`));
  assert.match(collectExpression(-5), /const CAP=1;/);
  assert.ok(expr.length < 16000, `collector should stay small, got ${expr.length}`);
});

/* ------------------------------------------------------------------ tool API */

function makeCdp(value) {
  return new FakeCdp((tabId, method, params) => {
    if (method === "Runtime.evaluate") {
      return { result: { value: typeof value === "function" ? value(params) : value } };
    }
    return {};
  });
}

function setup(value) {
  createChromeMock({
    tabs: [{ id: 1, title: "Fixture", url: "https://fixture.test/a11y", active: true, windowId: 10 }],
  });
  const cdp = makeCdp(value);
  registerTools({}, cdp, { store: { get: () => null, put: () => {}, clear: () => {} }, getConfig: () => ({ allowRawCdp: true }) });
  return cdp;
}

const call = (name, args) => TOOLS.get(name)(args);

test("audit tool returns inventory findings, bounds and compatibility fields", async () => {
  const cdp = setup(defectFixture());
  const res = await call("audit", { tabId: 1, maxIssues: 3, maxNodes: 77 });
  assert.equal(res.data.mode, "inventory");
  assert.equal(res.data.url, "https://fixture.test/a11y");
  assert.equal(res.data.title, "A11y fixture");
  assert.equal(res.data.shown, 3);
  assert.ok(res.data.totalFindings > 3);
  assert.equal(res.data.truncated, true);
  assert.equal(res.data.issues.length, 3);
  assert.deepEqual(res.data.issues, res.data.findings);
  assert.ok(res.data.score < 100);
  assert.equal(res.data.coverage.skippedHidden, 1);
  assert.match(res.text, /Accessibility audit/);
  assert.match(res.text, /da cat/);
  assert.match(res.text, /label|name|contrast/);

  const evaluated = cdp.callsOf("Runtime.evaluate");
  assert.equal(evaluated.length, 1, "audit must only evaluate one page expression");
  assert.match(evaluated[0].params.expression, /const CAP=77;/);
  for (const c of cdp.calls) assert.equal(c.method, "Runtime.evaluate", `audit is read-only, saw ${c.method}`);
});

test("audit tool accepts a rule filter and rejects unknown rule ids", async () => {
  setup(defectFixture());
  const res = await call("audit", { tabId: 1, rules: ["contrast"] });
  assert.ok(res.data.findings.length > 0);
  assert.deepEqual([...new Set(res.data.findings.map((f) => f.rule))], ["contrast"]);

  await assert.rejects(() => call("audit", { tabId: 1, rules: ["not-a-rule"] }), (err) => {
    assert.equal(err.code, "E_BAD_ARGS");
    assert.match(err.message, /not-a-rule/);
    return true;
  });
});

test("audit response keeps the pre-T56 fields (counts/score/issues/text)", async () => {
  setup(
    inventory({
      elements: [
        node({ sel: "img.hero", tag: "img", altPresent: false }),
        node({ sel: "h1", tag: "h1", heading: 1, textLen: 5 }),
      ],
    }),
  );
  const res = await call("audit", { tabId: 1, maxIssues: 5 });
  assert.equal(res.data.mode, "inventory");
  assert.deepEqual(res.data.counts, { errors: 1, warnings: 0, unknown: 0, total: 1 });
  assert.equal(res.data.score, 95);
  assert.equal(res.data.shown, 1);
  assert.ok(Array.isArray(res.data.issues));
  assert.ok(res.data.findings.every((f) => f.selector && f.evidence && f.why));
  assert.match(res.text, /img-alt/);
});

test("legacy audit payload still normalises (backward compatible)", async () => {
  setup({
    url: "https://legacy.test/",
    title: "Legacy",
    counts: { errors: 1, warnings: 1, total: 2 },
    issues: [
      { type: "img-alt", selector: "img.hero", message: "img missing alt", severity: "error" },
      { type: "h1", selector: "body", message: "no h1 on page", severity: "warning" },
    ],
  });
  const res = await call("audit", { tabId: 1, maxIssues: 5 });
  assert.equal(res.data.mode, "legacy");
  assert.deepEqual(res.data.counts, { errors: 1, warnings: 1, unknown: 0, total: 2 });
  assert.equal(res.data.score, 94);
  assert.match(res.text, /img-alt/);
  assert.ok(res.data.findings.every((f) => f.selector && f.evidence && f.why && f.type === f.rule));
});

test("audit tool never reports a clean page when the evaluator returns nothing", async () => {
  setup({});
  const res = await call("audit", { tabId: 1 });
  assert.equal(res.data.mode, "error");
  assert.equal(res.data.counts.errors, 1);
  assert.doesNotMatch(res.text, /khong phat hien loi/);
});

test("default bounds stay small and documented", () => {
  assert.equal(DEFAULT_LIMITS.maxNodes, 400);
  assert.equal(DEFAULT_LIMITS.maxFindings, 200);
  assert.equal(DEFAULT_LIMITS.maxIssues, 40);
});
