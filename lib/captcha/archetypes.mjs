// Archetype executors for host-LLM vision loops, 2Captcha API, and interactive challenges (T153-T166).
import { E, ToolError } from "../errors.js";
import { num, sleep as defaultSleep } from "../util.js";
import { moveHumanPointer, planSliderSteps, planHoldSteps, setLastCursor } from "../human.js";
import { geeTestSliderProbeExpression } from "./probe/geetest.mjs";
import {
  resolveTwoCaptchaConfig,
  planTwoCaptchaRequest,
  buildTwoCaptchaInjectExpression,
  solveWithTwoCaptcha,
} from "./solve/twocaptcha.mjs";
import { geometricGridFromRect } from "./answer/grid.mjs";
import { rememberChallenge, takeChallenge } from "./answer/cache.mjs";
import { evalCdp } from "../os-matrix/eval.mjs";
import { evVal } from "./som.mjs";
import { answerXCaptchaChallenge } from "./xcaptcha-flow.mjs";

const te = (c, m, o) => new ToolError(c, m, o);

export async function inspectChallengeParams(cdp, id, args = {}, $n = {}, { sessionId = null } = {}) {
  const ip = await evVal(
    cdp,
    id,
    `(()=>{const q=s=>document.querySelector(s),ga=(e,k)=>e?.getAttribute?.(k)||null,w=q('.cf-turnstile,.g-recaptcha,.h-captcha,[data-sitekey],[data-pkey],.geetest_holder,#funcaptcha'),ifr=Array.from(document.querySelectorAll('iframe[src]')).map(i=>i.src).filter(s=>/cloudflare|turnstile|recaptcha|hcaptcha|arkoselabs|funcaptcha|datadome/i.test(s)).slice(0,10),cbs=[ga(w,'data-callback')||ga(q('[data-callback]'),'data-callback')].filter(Boolean);try{for(const[i,c]of Object.entries(window.___grecaptcha_cfg?.clients||{}))for(const[k,v]of Object.entries(c||{}))for(const[k2,v2]of Object.entries(v||{}))if(v2?.callback)cbs.push('___grecaptcha_cfg.clients['+i+'].'+k+'.'+k2+'.callback');}catch{}return{dataAction:ga(w,'data-action'),cdata:ga(w,'data-cdata'),callbackPaths:[...new Set(cbs)],iframes:ifr,hasResponseField:Boolean(q('input[name="cf-turnstile-response"],textarea[name="g-recaptcha-response"],textarea[name="h-captcha-response"],[data-challenge-token]'))};})()`,
    sessionId,
    false,
    {},
  );
  const _2cfg = await resolveTwoCaptchaConfig(args);
  return {
    text: `Challenge params: ${ip.provider || $n.provider || "none"}`,
    data: {
      action: "inspect_params",
      tabId: id,
      provider: ip.provider || $n.provider || null,
      sitekey: ip.sitekey || $n.sitekey || null,
      pageUrl: ip.pageUrl || $n.url || "",
      dataAction: ip.dataAction ?? null,
      cdata: ip.cdata ?? null,
      callbackPaths: ip.callbackPaths?.length ? ip.callbackPaths : $n.callbackName ? [$n.callbackName] : [],
      iframes: ip.iframes ?? [],
      hasResponseField: Boolean(ip.hasResponseField),
      tokenPresent: Boolean(ip.tokenPresent || $n.tokenPresent),
      twoCaptchaConfigured: Boolean(_2cfg.apiKey),
      twoCaptchaKeySource: _2cfg.source,
    },
  };
}

export async function handleChallengeShot(
  cdp,
  id,
  args = {},
  { sessionId = null, probeGrid, captureShot, failRef } = {},
) {
  let grid = null;
  if (String(args.challengeSelector || "").trim()) {
    const sel = String(args.challengeSelector).trim();
    const r = await evVal(
      cdp,
      id,
      `(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;const b=e.getBoundingClientRect();return b.width>0&&b.height>0?{x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height)}:null;})()`,
      sessionId,
    );
    if (r) {
      grid = {
        frameAlias: "manual",
        gridSource: "manual",
        promptText: null,
        cols: 0,
        rows: 0,
        tiles: [],
        verifyButton: null,
        errorText: null,
        challengeRect: [r.x, r.y, r.x + r.w, r.y + r.h],
      };
    }
  }
  if (
    !grid &&
    Array.isArray(args.challengeRect) &&
    args.challengeRect.length === 4 &&
    args.challengeRect.every((v) => Number.isFinite(Number(v)))
  ) {
    const r = args.challengeRect.map(Number);
    grid = {
      frameAlias: "manual",
      gridSource: "manual",
      promptText: null,
      cols: 0,
      rows: 0,
      tiles: [],
      verifyButton: null,
      errorText: null,
      challengeRect: [Math.max(0, r[0]), Math.max(0, r[1]), r[2], r[3]],
    };
  }
  if (!grid) grid = await probeGrid(cdp, id, { sessionId }).catch(() => null);
  if (!grid) throw failRef("challenge_shot", "No image challenge open");
  if (args.challengeGridCols || args.challengeGridRows) {
    grid = {
      ...grid,
      ...geometricGridFromRect(
        grid.challengeRect,
        args.challengeGridCols || grid.cols || 3,
        args.challengeGridRows || grid.rows || 3,
      ),
    };
  }
  const pad = Math.max(0, Number(args.challengeShotPadding) || 0);
  if (pad) {
    grid = {
      ...grid,
      challengeRect: [
        Math.max(0, grid.challengeRect[0] - pad),
        Math.max(0, grid.challengeRect[1] - pad),
        grid.challengeRect[2] + pad,
        grid.challengeRect[3] + pad,
      ],
    };
  }
  const challengeId = rememberChallenge(id, grid);
  let shot = null;
  let shotError = null;
  let imagePath = null;
  let downloadId = null;
  try {
    shot = await captureShot(cdp, id, grid, { sessionId });
  } catch (e) {
    shotError = String(e?.message || e);
  }
  if (shot?.base64 && args.challengeShotBase64 !== true && globalThis.chrome?.downloads?.download) {
    try {
      downloadId = await globalThis.chrome.downloads.download({
        url: `data:image/png;base64,${shot.base64}`,
        filename: `opencode-captcha/${challengeId}.png`,
        saveAs: false,
        conflictAction: "uniquify",
      });
      for (let i = 0; i < 8 && !imagePath; i++) {
        const [item] = await globalThis.chrome.downloads.search({ id: downloadId });
        imagePath = item?.filename ?? null;
        if (!imagePath) await new Promise((r) => setTimeout(r, 120));
      }
    } catch (e) {
      shotError = shotError || String(e?.message || e);
    }
  }
  const includeB64 = args.challengeShotBase64 === true || (!imagePath && shot?.base64);
  const sliderOffset = args.challengeSliderOffset
    ? await evVal(cdp, id, geeTestSliderProbeExpression(), sessionId, true)
    : null;
  return {
    text: `Challenge shot ${challengeId}: ${grid.promptText || "(no prompt)"}`,
    data: {
      tabId: id,
      action: "challenge_shot",
      challengeId,
      promptText: grid.promptText ?? null,
      challengeTiles: grid.tiles,
      challengeRect: grid.challengeRect,
      gridSource: grid.gridSource ?? null,
      requiresVisualSelection: true,
      screenshot: shot
        ? {
            format: shot.format,
            bytes: shot.bytes,
            path: imagePath,
            downloadId,
            ...(includeB64 ? { base64: shot.base64 } : {}),
          }
        : null,
      shotError,
      sliderOffset,
    },
  };
}

export async function handleChallengeAnswer(
  cdp,
  id,
  args = {},
  { sessionId = null, sleep = defaultSleep, clickTarget, pollSolved, probeGrid, R } = {},
) {
  const entry = takeChallenge(id, args.challengeId);
  if (!entry) {
    throw te(E.BAD_ARGS, "challengeId khong hop le hoac het han; goi challenge_shot lai.", {
      details: { challengeId: args.challengeId ?? null, tabId: id },
    });
  }
  const g0 = entry.grid;
  const M = Array.isArray(args.challengeTiles) ? args.challengeTiles.map(Number).filter(Number.isFinite) : [];
  if (!M.length) throw te(E.BAD_ARGS, "challenge_answer can challengeTiles.");
  if (g0.gridSource === "xcaptcha-frame") {
    return answerXCaptchaChallenge(cdp, id, args, M, { sessionId, sleep, R });
  }
  const clicked = [];
  for (const idx of M) {
    const t = g0.tiles.find((x) => x.index === idx) ?? g0.tiles[idx];
    if (t) {
      await clickTarget(t, 42);
      clicked.push(idx);
      await sleep(65);
    }
  }
  if (g0.verifyButton) await clickTarget(g0.verifyButton, 45);
  let a = null;
  let solved = false;
  for (let i = 0; i < 6; i++) {
    await sleep(500);
    const r = await pollSolved();
    a = r.after;
    solved = r.solved;
    if (solved) break;
  }
  if (solved) {
    return R("challenge_answer", true, {
      challengeId: args.challengeId,
      clickedTiles: clicked,
      tokenPresent: Boolean(a?.tokenPresent),
    });
  }
  const again = await probeGrid(cdp, id, { sessionId }).catch(() => null);
  if (!again) {
    return R("challenge_answer", false, {
      challengeId: args.challengeId,
      clickedTiles: clicked,
      errorText: g0.errorText ?? null,
    });
  }
  return R("challenge_answer", false, {
    challengeId: rememberChallenge(id, again),
    previousChallengeId: args.challengeId,
    clickedTiles: clicked,
    requiresVisualSelection: true,
    promptText: again.promptText ?? null,
    challengeTiles: again.tiles,
    challengeRect: again.challengeRect,
    errorText: again.errorText ?? null,
    gridSource: again.gridSource ?? null,
    hint: "Goi challenge_shot de chup luoi moi.",
  });
}

export async function trySolveWithTwoCaptcha(
  cdp,
  id,
  args = {},
  $n = {},
  { sessionId = null, sleep = defaultSleep, pollProbe, R } = {},
) {
  const _2capExplicit =
    !args.challengeToken &&
    (String(args.captchaProvider || "").toLowerCase() === "2captcha" ||
      Boolean(String(args.captchaApiKey || "").trim()) ||
      String(args.challengeType || "").toLowerCase() === "api_2captcha");
  const _2capAuto =
    !_2capExplicit &&
    !args.challengeToken &&
    !args.challengeType &&
    !$n.tokenPresent &&
    !$n.isTestKey &&
    ["recaptcha", "cloudflare", "hcaptcha", "funcaptcha"].includes(String($n.provider || "").toLowerCase());
  if (!_2capExplicit && !_2capAuto) return null;
  const cfg = await resolveTwoCaptchaConfig(args);
  if (!cfg.apiKey) {
    if (_2capExplicit) {
      throw te(
        E.BAD_ARGS,
        "2captcha: chua co API key. Cau hinh mot lan trong service worker console: chrome.storage.local.set({'oc:captcha_config:v1':{provider:'2captcha',apiKey:'KEY'}}), hoac truyen captchaApiKey (dung 1 lan, khong khuyen khich).",
        { details: { provider: "2captcha", configured: false } },
      );
    }
    return null;
  }
  const cbs = await evVal(
    cdp,
    id,
    `(()=>{const ga=(el,k)=>el?.getAttribute?.(k)||null,w=document.querySelector('.g-recaptcha,.cf-turnstile,.h-captcha,[data-sitekey],[data-pkey]'),out=[ga(w,'data-callback')||ga(document.querySelector('[data-callback]'),'data-callback')].filter(Boolean);try{for(const[i,c]of Object.entries(window.___grecaptcha_cfg?.clients||{}))for(const[k,v]of Object.entries(c||{}))for(const[k2,v2]of Object.entries(v||{}))if(v2?.callback)out.push('___grecaptcha_cfg.clients['+i+'].'+k+'.'+k2+'.callback');}catch{}return[...new Set(out)].slice(0,5);})()`,
    sessionId,
    false,
    [],
  );
  const callbackName =
    String(args.captchaCallback || "").trim() ||
    String(Array.isArray(cbs) && cbs.length ? cbs[0] : "") ||
    String($n.callbackName || "");
  const plan = planTwoCaptchaRequest({ provider: $n.provider, sitekey: $n.sitekey, url: $n.url, dataAction: null }, args);
  if (!plan.ok) {
    throw te(E.BAD_ARGS, `2captcha: ${plan.reason}`, {
      details: { provider: $n.provider ?? null, sitekey: $n.sitekey ?? null, reason: plan.reason },
    });
  }
  const fetchText = async (u) => {
    let swErr = null;
    try {
      const r = await fetch(u);
      const t = await r.text();
      if (t.trim().startsWith("<")) throw new Error(`html_response_${r.status}`);
      return t;
    } catch (e1) {
      swErr = e1;
    }
    try {
      const v = String(
        await evVal(
          cdp,
          id,
          `(async()=>{try{const r=await fetch(${JSON.stringify(u)});return await r.text();}catch(err){return '__ERR__'+String(err?.message||err);}})()`,
          sessionId,
          true,
          "",
        ),
      );
      if (v.startsWith("__ERR__")) throw new Error(v.slice(7, 167));
      return v;
    } catch (e2) {
      throw te(
        E.INTERNAL,
        `2captcha fetch loi: sw(${String(swErr?.message || swErr).slice(0, 80)}) page(${String(e2?.message || e2).slice(0, 80)})`,
        { details: { endpoint: String(u).split("?")[0] } },
      );
    }
  };
  const inject = async (token) =>
    await evVal(cdp, id, buildTwoCaptchaInjectExpression(token, callbackName, Boolean(args.submit)), sessionId, false, {});
  const verify = async () => Boolean((await pollProbe()).tokenPresent);
  const res = await solveWithTwoCaptcha({
    apiKey: cfg.apiKey,
    plan,
    fetchText,
    inject,
    verify,
    sleep,
    timeoutMs: num(args.captchaTimeoutMs, 120000),
    pollMs: num(args.captchaPollMs, 5000),
  });
  return R("api_2captcha", Boolean(res.solved), {
    method: res.method ?? plan.method,
    taskId: res.taskId ?? null,
    tokenMask: res.tokenMask ?? null,
    waitedMs: res.waitedMs ?? null,
    callbackInvoked: Boolean(res.callbackInvoked),
    injectedCount: Number(res.injectedCount) || 0,
    submitted: Boolean(res.submitted),
    callbackName: callbackName || null,
    lastError: res.error ?? null,
    keySource: cfg.source,
    provider: $n.provider ?? null,
    sitekey: $n.sitekey ?? null,
  });
}

export async function solveInteractiveArchetype(
  e,
  cdp,
  id,
  args = {},
  $n = {},
  { sessionId = null, sleep = defaultSleep, clickTarget, pollSolved, probeGrid, failRef, boxOf, R } = {},
) {
  if (e === "token_inject") {
    const tok = String(args.challengeToken || "").trim();
    if (!tok) throw failRef("token_inject", "No token");
    const val = await evVal(
      cdp,
      id,
      `(()=>{const tok=${JSON.stringify(tok)},wantSub=${Boolean(args.submit)};let els=Array.from(document.querySelectorAll('input[name="cf-turnstile-response"],textarea[name="g-recaptcha-response"],textarea[name="h-captcha-response"],input[name="arkose-token"],[data-challenge-token]'));if(!els.length){const host=document.querySelector('.cf-turnstile,.g-recaptcha,.h-captcha,[data-sitekey],form')||document.body;if(host){const inp=document.createElement('input');inp.type='hidden';inp.name='cf-turnstile-response';inp.setAttribute('data-challenge-token',tok);host.appendChild(inp);els=[inp];}}for(const el of els){el.value=tok;el.setAttribute('data-challenge-token',tok);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));}document.body?.setAttribute('data-solved','true');let cbOk=false;const cbN=document.querySelector('[data-callback]')?.getAttribute('data-callback');if(cbN&&typeof window[cbN]==='function'){try{window[cbN](tok);cbOk=true;}catch{}}else if(typeof window.onTurnstileSuccess==='function'){try{window.onTurnstileSuccess(tok);cbOk=true;}catch{}}let sub=false;if(wantSub){const sb=document.querySelector('button[type="submit"],input[type="submit"],[data-captcha-verify],.verify-btn');if(sb?.click){sb.click();sub=true;}}return{injectedCount:els.length,callbackInvoked:cbOk,submitted:sub};})()`,
      sessionId,
      false,
      {},
    );
    return R("token_inject", true, {
      tokenPresent: true,
      injectedCount: Number(val.injectedCount) || 1,
      callbackInvoked: Boolean(val.callbackInvoked),
      submitted: Boolean(val.submitted),
    });
  }
  if (e === "coordinates") {
    const ct = $n.coordTarget;
    const _A = Array.isArray(args.challengePoints) && args.challengePoints.length ? args.challengePoints : (ct?.points ?? []);
    if (!_A.length) {
      if (!ct) throw failRef("coordinates", "No coord");
      return R("coordinates", false, { requiresCoordinates: true, promptText: ct.promptText, box: ct.box });
    }
    const $f = [];
    for (const pt of _A) {
      const ox = pt.relative && ct?.box ? ct.box.x - ct.box.w / 2 : 0;
      const oy = pt.relative && ct?.box ? ct.box.y - ct.box.h / 2 : 0;
      const px = Math.round((Number(pt.x) || 0) + ox);
      const py = Math.round((Number(pt.y) || 0) + oy);
      await clickTarget({ x: px, y: py, w: pt.w || 16, h: pt.h || 16, selector: pt.selector }, 42);
      $f.push({ x: px, y: py });
      await sleep(55);
    }
    if (ct?.verifyButton) await clickTarget(ct.verifyButton, 45);
    await sleep(60);
    const { after: _a, solved } = await pollSolved();
    return R("coordinates", solved, {
      tokenPresent: Boolean(_a.tokenPresent),
      clickedPoints: $f,
      count: $f.length,
      promptText: ct?.promptText ?? null,
    });
  }
  if (e === "overlay") {
    const $d = [];
    for (const t of $n.overlayTargets ?? []) {
      await clickTarget(t, 45);
      if (t.selector) $d.push(t.selector);
    }
    return R("overlay", $d.length > 0, { dismissedCount: $d.length, dismissedSelectors: $d });
  }
  if (e === "slider") {
    const sl = $n.sliderTarget;
    if (!sl) throw failRef("slider", "No slider");
    const $v = Math.max(20, Number(args.sliderDistance) || sl.dragDistance || 200);
    const hm = await moveHumanPointer(cdp, id, { x: sl.x, y: sl.y }, { sessionId, box: boxOf(sl), sleep });
    const $j = planSliderSteps(hm.to.x, hm.to.y, $v);
    await cdp.send(id, "Input.dispatchMouseEvent", { type: "mousePressed", x: hm.to.x, y: hm.to.y, button: "left", clickCount: 1, buttons: 1 }, { sessionId });
    await sleep(40);
    for (const st of $j.steps) {
      await cdp.send(id, "Input.dispatchMouseEvent", { type: "mouseMoved", x: st.x, y: st.y, button: "left", buttons: 1, pointerType: "mouse" }, { sessionId });
      if (st.dtMs > 0) await sleep(Math.min(st.dtMs, 20));
    }
    await cdp.send(id, "Input.dispatchMouseEvent", { type: "mouseReleased", x: $j.endX, y: $j.endY, button: "left", clickCount: 1, buttons: 0 }, { sessionId });
    setLastCursor(id, { x: $j.endX, y: $j.endY });
    await sleep(80);
    const { after: _a, solved } = await pollSolved();
    return R("slider", solved, {
      tokenPresent: Boolean(_a.tokenPresent),
      dragDistance: $v,
      steps: $j.steps.length,
      x: $j.endX,
      y: $j.endY,
      provider: $n.provider ?? "slider",
    });
  }
  if (e === "press_and_hold") {
    const ht = $n.holdTarget;
    if (!ht) throw failRef("press_and_hold", "No hold");
    const hm = await moveHumanPointer(cdp, id, { x: ht.x, y: ht.y }, { sessionId, box: boxOf(ht), sleep });
    const $j = planHoldSteps(hm.to.x, hm.to.y, Math.min(10000, Math.max(200, Number(args.holdMs) || 1800)));
    const G = (ev, b) =>
      ht.selector
        ? evalCdp(cdp, id, `document.querySelector(${JSON.stringify(ht.selector)})?.dispatchEvent(new MouseEvent('${ev}',{bubbles:true,cancelable:true,buttons:${b}}))`, sessionId).catch(() => {})
        : null;
    await cdp.send(id, "Input.dispatchMouseEvent", { type: "mousePressed", x: hm.to.x, y: hm.to.y, button: "left", clickCount: 1, buttons: 1 }, { sessionId });
    await G("mousedown", 1);
    let $t = 0;
    let _c = { x: hm.to.x, y: hm.to.y };
    for (const st of $j.steps) {
      await cdp.send(id, "Input.dispatchMouseEvent", { type: "mouseMoved", x: st.x, y: st.y, button: "left", buttons: 1, pointerType: "mouse" }, { sessionId });
      await G("mousemove", 1);
      _c = { x: st.x, y: st.y };
      $t += st.dtMs;
      if (st.dtMs > 0) await sleep(Math.min(st.dtMs, 110));
      if ((await pollSolved()).after.tokenPresent) break;
    }
    await cdp.send(id, "Input.dispatchMouseEvent", { type: "mouseReleased", x: _c.x, y: _c.y, button: "left", clickCount: 1, buttons: 0 }, { sessionId });
    await G("mouseup", 0);
    setLastCursor(id, _c);
    await sleep(60);
    const { after: _a, solved } = await pollSolved();
    return R("press_and_hold", solved, {
      tokenPresent: Boolean(_a.tokenPresent),
      heldMs: $t,
      x: _c.x,
      y: _c.y,
      provider: $n.provider ?? "perimeterx",
    });
  }
  if (e === "visual_grid") {
    let gt = $n.gridTarget;
    let oopiGrid = null;
    if (!gt || !Array.isArray(gt.tiles) || !gt.tiles.length) {
      oopiGrid = await probeGrid(cdp, id, { sessionId }).catch(() => null);
      if (oopiGrid) gt = { tiles: oopiGrid.tiles, promptText: oopiGrid.promptText, verifyButton: oopiGrid.verifyButton };
    }
    if (!gt || !Array.isArray(gt.tiles) || !gt.tiles.length) throw failRef("visual_grid", "No grid");
    const _gridMeta = (g2) => ({
      promptText: g2?.promptText ?? null,
      challengeTiles: g2?.tiles ?? null,
      challengeRect: g2?.challengeRect ?? null,
      gridSource: g2?.gridSource ?? null,
      challengeGrid: g2
        ? { cols: g2.cols, rows: g2.rows, frame: g2.frameAlias, verifyButton: g2.verifyButton, errorText: g2.errorText }
        : null,
    });
    const M = Array.isArray(args.challengeTiles) ? args.challengeTiles.map(Number).filter(Number.isFinite) : [];
    if (!M.length) {
      return R("visual_grid", false, {
        requiresVisualSelection: true,
        tiles: gt.tiles,
        promptText: gt.promptText ?? null,
        ...(oopiGrid ? _gridMeta(oopiGrid) : {}),
        hint: oopiGrid ? "Goi challenge_shot de chup luoi." : undefined,
      });
    }
    const $g = [];
    for (const _J of M) {
      const d = gt.tiles.find((t) => t.index === _J) ?? gt.tiles[_J];
      if (d) {
        await clickTarget(d, 42);
        $g.push(_J);
        await sleep(65);
      }
    }
    if (gt.verifyButton) await clickTarget(gt.verifyButton, 45);
    let _a = null;
    let solved = false;
    for (let _i = 0; _i < 6; _i++) {
      await sleep(500);
      const _r = await pollSolved();
      _a = _r.after;
      solved = _r.solved;
      if (solved) break;
    }
    if (!solved) {
      const again = await probeGrid(cdp, id, { sessionId }).catch(() => null);
      if (again) {
        return R("visual_grid", false, {
          requiresVisualSelection: true,
          clickedTiles: $g,
          tokenPresent: Boolean(_a?.tokenPresent),
          ..._gridMeta(again),
          hint: "Challenge moi: goi challenge_shot.",
        });
      }
    }
    return R("visual_grid", solved, {
      tokenPresent: Boolean(_a?.tokenPresent),
      clickedTiles: $g,
      tiles: gt.tiles,
      promptText: gt.promptText ?? null,
    });
  }
  if (e === "rotate") {
    const rt = $n.rotateTarget;
    if (!rt) throw failRef("rotate", "No rotate");
    const targetAngle = args.rotateAngle !== undefined ? Number(args.rotateAngle) : Number(rt.targetAngle ?? 180);
    const V = targetAngle - (Number(rt.currentAngle) || 0);
    const _D = Math.max(5, Number(rt.stepDeg) || 45);
    const $w =
      args.rotateSteps !== undefined
        ? Math.max(0, Math.round(Number(args.rotateSteps)))
        : Math.max(1, Math.round(Math.abs(V) / _D));
    const btn = V < 0 && rt.leftButton ? rt.leftButton : rt.rightButton || rt.leftButton;
    let $h = 0;
    if (btn) {
      for (let i = 0; i < $w; i++) {
        await clickTarget(btn, 40);
        $h++;
        await sleep(45);
      }
    } else if (rt.sliderSelector) {
      await evalCdp(
        cdp,
        id,
        `(()=>{const el=document.querySelector(${JSON.stringify(rt.sliderSelector)});if(el){el.value=String(${targetAngle});el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));}})()`,
        sessionId,
      ).catch(() => {});
    }
    if (rt.verifyButton) await clickTarget(rt.verifyButton, 45);
    await sleep(60);
    const { after: _a, solved } = await pollSolved();
    return R("rotate", solved, { tokenPresent: Boolean(_a.tokenPresent), targetAngle, stepsClicked: $h });
  }
  if (e === "text_captcha") {
    const tt = $n.textTarget;
    if (!tt) throw failRef("text_captcha", "No text_captcha");
    let answer = args.challengeAnswer !== undefined ? String(args.challengeAnswer).trim() : null;
    let _h = false;
    if (!answer) {
      const mm = String(tt.promptText || "").match(/(-?\d{1,4})\s*([+\-×*x÷/])\s*(-?\d{1,4})/);
      if (mm) {
        const a = Number(mm[1]);
        const op = mm[2];
        const b = Number(mm[3]);
        answer = String(op === "+" ? a + b : op === "-" ? a - b : /[×*x]/i.test(op) ? a * b : b !== 0 ? Math.round(a / b) : 0);
        _h = true;
      }
    }
    if (!answer) return R("text_captcha", false, { requiresVisualInput: true, promptText: tt.promptText });
    await evalCdp(
      cdp,
      id,
      `(()=>{const el=document.querySelector(${JSON.stringify(tt.inputSelector)});if(el){const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')?.set;if(s)s.call(el,${JSON.stringify(answer)});else el.value=${JSON.stringify(answer)};el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));}})()`,
      sessionId,
    ).catch(() => {});
    if (tt.verifyButton) await clickTarget(tt.verifyButton, 45);
    await sleep(60);
    const { after: _a, solved } = await pollSolved();
    return R("text_captcha", solved, { tokenPresent: Boolean(_a.tokenPresent), answer, autoComputed: _h });
  }
  return null;
}
