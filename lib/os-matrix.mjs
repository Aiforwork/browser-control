// os-matrix facade: device/emulation, audits and captcha challenge modules.
export * from "./os-matrix/browser.mjs";
export * from "./os-matrix/audits.mjs";
export * from "./captcha/challenge.mjs";

export { geeTestSliderProbeExpression } from "./captcha/probe/index.mjs";
export { xCaptchaProbeExpression } from "./captcha/probe/index.mjs";
export * from "./captcha/solve/index.mjs";
export * from "./captcha/answer/index.mjs";
