// Public surface of the human interaction layer.
// Wildcard re-exports let a feature lane add a function without editing this
// shared file. `lib/human.js` mirrors the same wildcard for compatibility.
export * from "./pointer.mjs";
export * from "./typing.mjs";
export * from "./touch.mjs";
export * from "./scroll.mjs";
export * from "./timer.mjs";
export * from "./stroke.mjs";
export * from "./canvas-probe.mjs";
