# Captcha Diagnostics & Eval CLI

> 15 nodes · cohesion 0.27

## Key Concepts

- **captcha-eval.mjs** (14 connections) — `scripts/captcha-eval.mjs`
- **captcha-diag.mjs** (10 connections) — `scripts/captcha-diag.mjs`
- **scanLines()** (6 connections) — `scripts/captcha-diag.mjs`
- **main()** (6 connections) — `scripts/captcha-eval.mjs`
- **formatReport()** (5 connections) — `scripts/captcha-diag.mjs`
- **main()** (5 connections) — `scripts/captcha-diag.mjs`
- **selfTest()** (4 connections) — `scripts/captcha-diag.mjs`
- **buildPattern()** (2 connections) — `scripts/captcha-diag.mjs`
- **parseArgv()** (2 connections) — `scripts/captcha-diag.mjs`
- **runLive()** (2 connections) — `scripts/captcha-eval.mjs`
- **validateEvidence()** (2 connections) — `scripts/captcha-eval.mjs`
- **validatePlan()** (2 connections) — `scripts/captcha-eval.mjs`
- **DEFAULT_FAILURE** (1 connections) — `scripts/captcha-diag.mjs`
- **ROOT** (1 connections) — `scripts/captcha-eval.mjs`
- **TARGET_IDS** (1 connections) — `scripts/captcha-eval.mjs`

## Relationships

- [Karpathy Verifiers & Public API Check](Karpathy_Verifiers_&_Public_API_Check.md) (6 shared connections)
- [Diagnostics & Failure Line Extractor](Diagnostics_&_Failure_Line_Extractor.md) (1 shared connections)

## Source Files

- `scripts/captcha-diag.mjs`
- `scripts/captcha-eval.mjs`

## Audit Trail

- EXTRACTED: 35 (100%)
- INFERRED: 0 (0%)
- AMBIGUOUS: 0 (0%)

---

*Part of the graphify knowledge wiki. See [index](index.md) to navigate.*