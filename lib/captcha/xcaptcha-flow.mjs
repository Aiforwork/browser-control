// xCaptcha cross-origin OOPIF panel opener, grid probe, and strict token verifier (T165-T167).
import { sleep as defaultSleep } from "../util.js";
import { evVal } from "./som.mjs";
import {
  xCaptchaProbeExpression,
  xCaptchaFrameProbeExpression,
  xCaptchaFrameClickExpression,
  xCaptchaTokenExpression,
  xCaptchaFrameMatch,
  XCAPTCHA_FRAME_NAME,
} from "./probe/xcaptcha.mjs";
import { mapChallengeTiles } from "./answer/grid.mjs";
import { resolveFrameContext, evalInFrameContext, frameTreeSummary } from "./probe/frame.mjs";

const XCAPTCHA_CONFIRM = "button.primary";
const XCAPTCHA_ANCHOR_NAME = "_2cFrame1";
const XCAPTCHA_ANCHOR_RE = /static\.xcaptcha\.com/;
const XCAPTCHA_ANCHOR_CLICK = `(()=>{const cb=document.querySelector('#checkbox');if(!cb)return{ok:false,err:'no_checkbox'};const r=cb.getBoundingClientRect();if(r.width<2||r.height<2)return{ok:false,err:'checkbox_not_visible'};cb.click();return{ok:true,id:String(cb.id||'')};})()`;

const originOf = (u) => {
  try {
    return u ? new URL(String(u)).origin : null;
  } catch {
    return null;
  }
};

export async function waitXCaptchaToken(cdp, id, sessionId, sleep = defaultSleep, tries = 16, intervalMs = 250) {
  let tok = null;
  for (let i = 0; i < tries; i++) {
    tok = await evVal(cdp, id, xCaptchaTokenExpression(), sessionId);
    if (tok?.present || tok?.solved === true) return { ok: true, tok };
    await sleep(intervalMs);
  }
  return { ok: false, tok };
}

// xCaptcha grid over an OOPIF: cells are read in the isolated world, the widget
// rect comes from the parent iframe (OOPIF DOM is unreachable from the page).
// Coordinate clicks are never used for this widget (AGENT-ERRORS E-004).
export async function probeXCaptchaFrameGrid(cdp, id, { sessionId = null } = {}) {
  const ctx = await resolveFrameContext(cdp, id, (f) => xCaptchaFrameMatch(f), { sessionId });
  if (!ctx) return null;
  const inner = await evalInFrameContext(cdp, id, ctx, xCaptchaFrameProbeExpression(), { sessionId });
  if (!inner?.ok || !Array.isArray(inner.boxes) || inner.boxes.length < 8) return null;
  const off = await evVal(
    cdp,
    id,
    `(()=>{const f=document.querySelector('iframe#${XCAPTCHA_FRAME_NAME},iframe[name="${XCAPTCHA_FRAME_NAME}"]');const el=f||Array.from(document.querySelectorAll('iframe')).find(i=>/api\\.xcaptcha\\.com\\/captcha|2captcha\\.com\\/captcha\\/api\\.xcaptcha\\.com\\/captcha/i.test(String(i.src||'')));if(!el)return null;const r=el.getBoundingClientRect();return r.width>0&&r.height>0?{x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)}:null;})()`,
    sessionId,
  );
  if (!off) return null;
  const shift = (b) => (b ? { ...b, x: Math.round(b.x + off.x), y: Math.round(b.y + off.y) } : null);
  return {
    frameAlias: "xcaptcha-frame",
    gridSource: "xcaptcha-frame",
    promptText: inner.instruction || null,
    cols: Number(inner.cols) || 2,
    rows: Number(inner.rows) || 4,
    tiles: mapChallengeTiles(inner.boxes, { x: off.x, y: off.y }),
    verifyButton: shift(inner.confirm?.box ?? null),
    errorText: inner.error || null,
    challengeRect: [Math.max(0, off.x), Math.max(0, off.y), off.x + off.w, off.y + off.h],
    frameId: ctx.frameId,
    frameOrigin: originOf(ctx.url),
    sameOrigin: false,
  };
}

export async function openXCaptchaPanel(cdp, id, { sessionId = null, sleep = defaultSleep, settleMs = 600 } = {}) {
  const anchor = await resolveFrameContext(
    cdp,
    id,
    (f) => String(f?.name || "") === XCAPTCHA_ANCHOR_NAME || XCAPTCHA_ANCHOR_RE.test(String(f?.url || "")),
    { sessionId },
  );
  if (!anchor) {
    return {
      opened: false,
      clicked: false,
      cells: 0,
      errorCode: "xcaptcha_anchor_not_found",
      anchorOrigin: null,
      frameId: null,
      frameOrigin: null,
      challengeRect: null,
    };
  }
  const clicked = await evalInFrameContext(cdp, id, anchor, XCAPTCHA_ANCHOR_CLICK, { sessionId });
  await sleep(Math.max(0, Math.min(5000, Number(settleMs) || 600)));
  const grid = await probeXCaptchaFrameGrid(cdp, id, { sessionId }).catch(() => null);
  if (grid) {
    return {
      opened: true,
      clicked: Boolean(clicked?.ok),
      cells: grid.tiles.length,
      challengeRect: grid.challengeRect,
      frameId: grid.frameId,
      frameOrigin: grid.frameOrigin,
      anchorOrigin: originOf(anchor.url),
      error: clicked?.ok ? null : (clicked?.err ?? null),
    };
  }
  const f2 = await resolveFrameContext(cdp, id, (f) => xCaptchaFrameMatch(f), { sessionId });
  const probe = f2 ? await evalInFrameContext(cdp, id, f2, xCaptchaFrameProbeExpression(), { sessionId }) : null;
  return {
    opened: false,
    clicked: Boolean(clicked?.ok),
    cells: Number(probe?.cells) || 0,
    challengeRect: null,
    frameId: f2?.frameId ?? null,
    frameOrigin: originOf(f2?.url),
    anchorOrigin: originOf(anchor.url),
    error: clicked?.ok ? null : (clicked?.err ?? "no_cells_after_open"),
  };
}

export async function solveXCaptchaChallenge(
  cdp,
  id,
  args = {},
  { sessionId = null, sleep = defaultSleep, R, confirmSelector = XCAPTCHA_CONFIRM } = {},
) {
  const tiles = (Array.isArray(args.challengeTiles) ? args.challengeTiles : [])
    .map(Number)
    .filter((i) => Number.isInteger(i) && i >= 0 && i < 8);
  if (tiles.length !== 2) {
    let grid = await probeXCaptchaFrameGrid(cdp, id, { sessionId }).catch(() => null);
    let opened = null;
    if (!grid) {
      opened = await openXCaptchaPanel(cdp, id, { sessionId, sleep }).catch(() => null);
      if (opened?.cells >= 8) grid = await probeXCaptchaFrameGrid(cdp, id, { sessionId }).catch(() => null);
    }
    return R("xcaptcha", false, {
      requiresVisualSelection: true,
      provider: "xcaptcha",
      cells: (grid?.tiles?.length ?? Number(opened?.cells)) || 0,
      challengeRect: grid?.challengeRect ?? opened?.challengeRect ?? null,
      frameId: grid?.frameId ?? opened?.frameId ?? null,
      frameOrigin: grid?.frameOrigin ?? opened?.frameOrigin ?? null,
      challengeGrid: { cols: grid?.cols ?? 2, rows: grid?.rows ?? 4 },
      anchor: opened ? { clicked: Boolean(opened.clicked), origin: opened.anchorOrigin ?? null, error: opened.error ?? null } : null,
      hint: "Pass exactly two tile indices in challengeTiles (0..7, row-major).",
    });
  }
  const tok0 = await evVal(cdp, id, xCaptchaTokenExpression(), sessionId);
  if (tok0?.present) {
    return R("xcaptcha", true, {
      provider: "xcaptcha",
      alreadySolved: true,
      tokenPresent: true,
      tokenMask: tok0.mask ?? null,
      tokenLength: Number(tok0.length) || 0,
      wcaptchaSolved: tok0.solved ?? null,
    });
  }
  let via = "same-origin";
  let ctx = null;
  let probe = null;
  let click = null;
  probe = await evVal(cdp, id, xCaptchaProbeExpression(), sessionId);
  if (probe?.ok && Number(probe.cells) >= 8) {
    click = await evVal(cdp, id, xCaptchaFrameClickExpression(tiles), sessionId, true);
  }
  if (!click?.ok) {
    const firstError = click?.err ?? null;
    via = "isolated-world";
    ctx = await resolveFrameContext(cdp, id, (f) => xCaptchaFrameMatch(f), { sessionId });
    probe = ctx ? await evalInFrameContext(cdp, id, ctx, xCaptchaFrameProbeExpression(), { sessionId }) : null;
    let opened = null;
    if (!probe?.ok || Number(probe.cells) < 8) {
      opened = await openXCaptchaPanel(cdp, id, { sessionId, sleep }).catch(() => null);
      if (opened?.cells >= 8) {
        ctx = (await resolveFrameContext(cdp, id, (f) => xCaptchaFrameMatch(f), { sessionId })) ?? ctx;
        probe = ctx ? await evalInFrameContext(cdp, id, ctx, xCaptchaFrameProbeExpression(), { sessionId }) : null;
      }
    }
    if (!ctx) {
      return R("xcaptcha", false, {
        provider: "xcaptcha",
        errorCode: "xcaptcha_frame_not_found",
        frames: await frameTreeSummary(cdp, id, { sessionId }),
        hint: "Panel chua mo hoac frame tree khong co _2cFrame2/api.xcaptcha.com.",
      });
    }
    if (!probe?.ok || Number(probe.cells) < 8) {
      return R("xcaptcha", false, {
        provider: "xcaptcha",
        errorCode: opened ? "xcaptcha_panel_closed" : "xcaptcha_cells_not_ready",
        requiresVisualSelection: true,
        tiles: [],
        cells: Number(opened?.cells ?? probe?.cells) || 0,
        challengeRect: opened?.challengeRect ?? null,
        frameId: ctx.frameId,
        frameOrigin: originOf(ctx.url),
        frameAlias: "xcaptcha-frame",
        anchor: opened ? { clicked: Boolean(opened.clicked), origin: opened.anchorOrigin ?? null, error: opened.error ?? null } : null,
        hint: "Panel chua mo: mo checkbox trong _2cFrame1, hoac chup challengeRect roi goi challenge_shot.",
      });
    }
    click = await evalInFrameContext(cdp, id, ctx, xCaptchaFrameClickExpression(tiles), { sessionId, awaitPromise: true });
    if (!click?.ok) {
      return R("xcaptcha", false, {
        provider: "xcaptcha",
        errorCode: "xcaptcha_click_failed",
        error: click?.err ?? firstError,
        clicked: click?.clicked ?? null,
        frameId: ctx.frameId,
        frameOrigin: originOf(ctx.url),
      });
    }
  }
  if (click?.confirm?.disabled) {
    return R("xcaptcha", false, {
      provider: "xcaptcha",
      errorCode: "xcaptcha_confirm_disabled",
      tiles,
      clicked: click.clicked ?? null,
      selected: click.selected ?? null,
      frameId: ctx?.frameId ?? null,
      frameOrigin: originOf(ctx?.url),
      hint: "Confirm chi bat khi dung 2 o duoc chon; khong click mu.",
    });
  }
  const { ok: solved, tok } = await waitXCaptchaToken(cdp, id, sessionId, sleep);
  return R("xcaptcha", solved, {
    provider: "xcaptcha",
    via,
    tiles,
    clicked: click?.clicked ?? null,
    cells: Number(probe?.cells) || null,
    cols: Number(probe?.cols) || 2,
    rows: Number(probe?.rows) || 4,
    frameId: ctx?.frameId ?? null,
    frameOrigin: originOf(ctx?.url),
    sameOrigin: via === "same-origin",
    confirmSelector,
    tokenPresent: solved,
    tokenMask: tok?.mask ?? null,
    tokenLength: Number(tok?.length) || 0,
    wcaptchaSolved: tok?.solved ?? null,
    ...(solved ? {} : { hint: "wcaptcha_response chua duoc set (can dai >8 va khac 'none')." }),
  });
}

export async function answerXCaptchaChallenge(cdp, id, args, tiles, { sessionId = null, sleep = defaultSleep, R } = {}) {
  const xctx = await resolveFrameContext(cdp, id, (f) => xCaptchaFrameMatch(f), { sessionId });
  if (!xctx) return R("challenge_answer", false, { challengeId: args.challengeId, errorCode: "xcaptcha_frame_not_found" });
  const xr = await evalInFrameContext(cdp, id, xctx, xCaptchaFrameClickExpression(tiles), { sessionId, awaitPromise: true });
  if (!xr?.ok) {
    return R("challenge_answer", false, {
      challengeId: args.challengeId,
      errorCode: "xcaptcha_click_failed",
      error: xr?.err ?? null,
      clickedTiles: xr?.clicked ?? [],
    });
  }
  if (xr.confirm?.disabled) {
    return R("challenge_answer", false, {
      challengeId: args.challengeId,
      errorCode: "xcaptcha_confirm_disabled",
      clickedTiles: xr.clicked ?? [],
      selected: xr.selected ?? null,
    });
  }
  const { ok: xok, tok: xtok } = await waitXCaptchaToken(cdp, id, sessionId, sleep);
  return R("challenge_answer", xok, {
    challengeId: args.challengeId,
    clickedTiles: xr.clicked ?? [],
    confirmClicked: Boolean(xr.confirm?.clicked),
    frameId: xctx.frameId,
    frameOrigin: originOf(xctx.url),
    tokenPresent: xok,
    tokenMask: xtok?.mask ?? null,
    tokenLength: Number(xtok?.length) || 0,
    wcaptchaSolved: xtok?.solved ?? null,
    ...(xok ? {} : { hint: "wcaptcha_response chua duoc set sau Confirm." }),
  });
}
