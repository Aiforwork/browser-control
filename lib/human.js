// Compatibility facade. The human layer lives in lib/human/*; this file only
// re-exports so existing importers (lib/tools.js, tests) keep working.
export * from "./human/index.mjs";
