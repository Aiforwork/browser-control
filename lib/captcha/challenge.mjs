// Bot-detection probe and host-LLM challenge solve loop (T5c).
import { E, ToolError } from "../errors.js";
import { sleep as defaultSleep } from "../util.js";
import { moveHumanPointer } from "../human.js";
import { buildChallengeGridProbeExpression, mapChallengeTiles, geometricGridFromRect, CHALLENGE_CHECKBOX_SELECTORS } from "./answer/grid.mjs";
import { evalCdp } from "../os-matrix/eval.mjs";
import { resolveFrameContext } from "./probe/frame.mjs";
import { evVal, injectSomOverlay, removeSomOverlay } from "./som.mjs";
import { openXCaptchaPanel, probeXCaptchaFrameGrid, solveXCaptchaChallenge } from "./xcaptcha-flow.mjs";
import {
  inspectChallengeParams,
  handleChallengeShot,
  handleChallengeAnswer,
  trySolveWithTwoCaptcha,
  solveInteractiveArchetype,
} from "./archetypes.mjs";

export { openXCaptchaPanel, injectSomOverlay, removeSomOverlay };

const te = (c, m, o) => new ToolError(c, m, o);

export function collectBotDetectionExpression() {
  return `(()=>{const title=String(document.title||''),url=String(location.href||''),text=String(document.body?.innerText||'').slice(0,4000),low=(title+' '+text).toLowerCase(),evidence=[],ga=(el,k)=>el?.getAttribute?.(k),VB='[data-captcha-verify],.verify-btn';let provider=null,reason=null;const qa=s=>{try{const o=[...document.querySelectorAll(s)],hs=document.querySelectorAll('*');for(let i=0;i<Math.min(250,hs.length);i++)if(hs[i].shadowRoot)o.push(...hs[i].shadowRoot.querySelectorAll(s));return o;}catch{return[];}},q=s=>qa(s)[0]||null,qIn=(r,s)=>r?.querySelector(s)||q(s),selOf=el=>!el?null:el.id?'#'+el.id:ga(el,'data-testid')?'[data-testid='+JSON.stringify(ga(el,'data-testid'))+']':ga(el,'data-captcha-type')?'[data-captcha-type='+JSON.stringify(ga(el,'data-captcha-type'))+']':(typeof el.className==='string'&&el.className.trim())?(el.tagName||'div').toLowerCase()+'.'+el.className.trim().split(/\\s+/)[0]:(el.tagName||'div').toLowerCase(),boxOf=(el,ex={})=>{const r=el?.getBoundingClientRect?.();return r&&r.width>0&&r.height>0?{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),w:Math.round(r.width),h:Math.round(r.height),selector:selOf(el),...ex}:null;},SL_S='.nc_scale .btn_slide,.slider-btn,.geetest_slider_button,.geetest_slider .geetest_btn,[role="slider"],[data-captcha-type="slider"]',GR_S='.rc-imageselect,.hcaptcha-challenge,[data-captcha-type="grid"],.challenge-grid',RT_S='[data-captcha-type="rotate"],.rotate-challenge,.fc-rotate',TX_S='[data-captcha-type="text"],[data-captcha-type="math"],.math-captcha,.text-captcha',CD_S='[data-captcha-type="coordinates"],.coordinates-captcha,.geetest_item_img,[data-coord-target]',hit=(c,p,e,r='captcha_failed')=>{if(c){provider=provider||p;reason=reason||r;evidence.push(e);}};hit(q('#challenge-running,#cf-challenge-running,.cf-turnstile,iframe[src*="challenges.cloudflare.com"]')||/just a moment|attention required.*cloudflare|checking your browser/i.test(low),'cloudflare','cloudflare_challenge','challenge_loop');hit(q('#turnstile-widget,.captcha .checkbox,[name="cf-turnstile-response"]')||/một bước cuối cùng|one last step/i.test(low),'cloudflare','cloudflare_managed_challenge','challenge_loop');hit(q('.g-recaptcha,iframe[src*="google.com/recaptcha"],iframe[src*="recaptcha.net"]'),'recaptcha','recaptcha_widget');hit(q('.h-captcha,iframe[src*="hcaptcha.com"]'),'hcaptcha','hcaptcha_widget');hit(q('.geetest_holder,.geetest_captcha,.geetest_btn,.geetest_radar_tip,[data-captcha-type="geetest"]'),'geetest','geetest_widget');hit(q('#__xCaptchaDiv,iframe[src*="xcaptcha.com"],iframe[src*="2captcha.com/captcha"]'),'xcaptcha','xcaptcha_widget');hit(q('iframe[src*="arkoselabs"],iframe[src*="funcaptcha"],#funcaptcha,[data-pkey]'),'funcaptcha','funcaptcha_widget');hit(q('iframe[src*="captcha-delivery.com"],iframe[src*="datadome"]')||/datadome/i.test(text),'datadome','datadome_challenge');hit(q('#px-captcha,[data-captcha-type="press_and_hold"],iframe[src*="perimeterx"]')||/press\\s*(&|and)\\s*hold/i.test(text),'perimeterx','perimeterx_challenge');hit(q(SL_S),'slider','slider_challenge');hit(q(GR_S),'visual_grid','visual_grid_challenge');hit(q(RT_S),'arkose_rotate','rotate_challenge');hit(q(TX_S),'text_captcha','text_captcha_challenge');hit(q(CD_S),'coordinates','coordinates_challenge');if(!reason)hit(/access denied|403 forbidden|request blocked|you have been blocked|pardon our interruption/.test(low),'generic','access_denied_text','access_denied');if(!reason)hit(/verify you are human|unusual traffic from your computer|are you a robot/.test(low),'generic','bot_verification_text');if(!reason)hit(/sign in to continue|login required|couldn't sign you in|browser or app may not be secure/.test(low)&&/automated|bot|unusual|secure/.test(low),'generic','sign_in_blocked_text','sign_in_blocked');const wEl=q('#turnstile-widget,.captcha .checkbox,.cf-turnstile,.g-recaptcha,.h-captcha,[data-sitekey],[data-pkey],.geetest_holder,.geetest_captcha,#funcaptcha,#captcha-box,iframe[src*="challenges.cloudflare.com"],iframe[src*="recaptcha"],iframe[src*="hcaptcha.com"],iframe[src*="arkoselabs"],iframe[src*="funcaptcha"]');let sitekey=ga(wEl,'data-sitekey')||ga(wEl,'data-pkey')||ga(q('[data-sitekey]'),'data-sitekey')||null;if(!sitekey&&wEl?.tagName==='IFRAME'){const m=String(ga(wEl,'src')||'').match(/[?&](?:k|sitekey|pkey)=([^&#]+)/i);if(m)sitekey=decodeURIComponent(m[1]);}const cbN=ga(wEl,'data-callback')||ga(q('[data-callback]'),'data-callback')||null,TEST_KEYS=/^(1x00000000000000000000(AA|BB)|2x00000000000000000000(AB|BB)|3x00000000000000000000FF|6LeIxAcTAAAAAJcZVRqyHh71UMIEGNQ_MXjiZKhI|[12]0000000-ffff-ffff-ffff-00000000000[12])$/,isTK=Boolean(sitekey&&TEST_KEYS.test(sitekey)),wr=wEl?.getBoundingClientRect?.(),wBx=wr&&wr.width>0&&wr.height>0?{x:Math.round(wr.x),y:Math.round(wr.y),width:Math.round(wr.width),height:Math.round(wr.height)}:null,cbEl=q('#cf-turnstile-checkbox,.cf-turnstile input[type="checkbox"],[data-sitekey] input[type="checkbox"],.recaptcha-checkbox,#checkbox,.geetest_btn,.geetest_radar_tip'),cbT=boxOf(cbEl,{selector:cbEl?.id?'#'+cbEl.id:selOf(cbEl)||'input[type="checkbox"]'})||(wBx?{x:Math.round(wBx.x+Math.min(28,wBx.width/4)),y:Math.round(wBx.y+wBx.height/2),w:24,h:24,selector:selOf(wEl)||'[data-sitekey]'}:null),slEl=q(SL_S),tr=(slEl?.closest?.('.nc_scale,.slider-track,.geetest_slider,[data-slider-track]')||slEl?.parentElement)?.getBoundingClientRect?.(),slT=boxOf(slEl,{dragDistance:Math.max(40,Math.round((tr&&slEl&&tr.width>slEl.getBoundingClientRect().width?tr.width:260)-(slEl?.getBoundingClientRect?.().width||40)))});let hdEl=q('#px-captcha,[data-captcha-type="press_and_hold"]');if(!hdEl)for(const b of qa('button,[role="button"],div'))if(/^press\\s*(&|and)\\s*hold/i.test(String(b.innerText||ga(b,'aria-label')||'').trim())){hdEl=b;break;}const hdT=boxOf(hdEl),grEl=q(GR_S);let grT=null;if(grEl){const pEl=q('.rc-imageselect-desc-no-canonical,.rc-imageselect-desc,.prompt-text,[data-captcha-prompt]')||grEl.querySelector('h2,h3,p,.prompt'),tiles=[];Array.from(grEl.querySelectorAll('.rc-imageselect-tile,.challenge-tile,[data-tile-index],td[role="button"]')).forEach((tEl,idx)=>{const b=boxOf(tEl,{index:idx,selector:tEl.id?'#'+tEl.id:ga(tEl,'data-tile-index')!==null?'[data-tile-index="'+ga(tEl,'data-tile-index')+'"]':'.challenge-tile'});if(b)tiles.push(b);});grT={promptText:String(pEl?.innerText||ga(grEl,'data-captcha-prompt')||'').trim().slice(0,200),tiles,verifyButton:boxOf(q('#recaptcha-verify-button,'+VB))};}const rtEl=q(RT_S),rtT=rtEl?{currentAngle:Number(ga(rtEl,'data-current-angle')||0),targetAngle:Number(ga(rtEl,'data-target-angle')??180),stepDeg:Math.max(5,Number(ga(rtEl,'data-step-deg')||45)),rightButton:boxOf(qIn(rtEl,'[data-rotate-right],.rotate-right,.arrow-right,.rotate-btn')),leftButton:boxOf(qIn(rtEl,'[data-rotate-left],.rotate-left,.arrow-left')),sliderSelector:selOf(qIn(rtEl,'[data-rotate-slider],input.rotate-slider,input[type="range"]')),verifyButton:boxOf(qIn(rtEl,'[data-captcha-verify],.rotate-verify,.verify-btn'))}:null,txEl=q(TX_S),txT=txEl?{promptText:String(ga(txEl,'data-captcha-prompt')||ga(txEl,'data-math-expression')||txEl.innerText||'').trim().slice(0,200),inputSelector:selOf(qIn(txEl,'[data-captcha-input],input[name*="captcha" i],input[type="text"],input[type="number"]'))||'[data-captcha-input]',verifyButton:boxOf(qIn(txEl,VB+',button[type="submit"]'))}:null,cdEl=q(CD_S),cdT=cdEl?{promptText:String(ga(cdEl,'data-captcha-prompt')||cdEl.querySelector('.prompt-text,h3,p')?.innerText||'').trim().slice(0,200),box:boxOf(cdEl),points:Array.from(cdEl.querySelectorAll('[data-point-x],[data-coord-point],.coord-point')).map(el=>boxOf(el)).filter(Boolean),verifyButton:boxOf(qIn(cdEl,VB))}:null,ovT=qa('#onetrust-accept-btn-handler,#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll,[data-cookie-accept],[data-dismiss="modal"],.cookie-accept').map(el=>boxOf(el)).filter(Boolean),tkEl=q('input[name="cf-turnstile-response"],textarea[name="g-recaptcha-response"],textarea[name="h-captcha-response"],input[name="arkose-token"],[data-challenge-token]'),tkP=Boolean((tkEl&&String(tkEl.value||ga(tkEl,'data-challenge-token')||'').trim())||(cbEl&&cbEl.checked)||q('[data-solved="true"],.challenge-solved')),blocked=Boolean(reason)&&!tkP,archetype=cdT?'coordinates':rtT?'rotate':txT?'text_captcha':grT?'visual_grid':slT?'slider':hdT?'press_and_hold':cbT?'checkbox':ovT.length?'overlay':null;return{mode:'bot_detection',blocked,reason:blocked?reason:null,provider:provider||null,archetype,sitekey,callbackName:cbN,isTestKey:isTK,widgetBox:wBx,checkboxTarget:cbT,sliderTarget:slT,holdTarget:hdT,gridTarget:grT,rotateTarget:rtT,textTarget:txT,coordTarget:cdT,overlayTargets:ovT,tokenPresent:tkP,recommendedAction:!blocked?(ovT.length?'dismiss_overlays':'none'):(archetype||isTK)?'solve_challenge':'wait_handoff',evidence,viewport:{w:innerWidth,h:innerHeight},url:url.slice(0,300),title:title.slice(0,200)};})()`;
}

const withTimeout = (p, ms, fb = null) =>
  Promise.race([Promise.resolve(p).catch(() => fb), new Promise((r) => setTimeout(() => r(fb), ms))]);

async function challengeFrameContextId(cdp, id, urlRe, sessionId = null) {
  return (await resolveFrameContext(cdp, id, urlRe, { sessionId }))?.contextId ?? null;
}

export async function probeChallengeGrid(cdp, tabId, { sessionId = null } = {}) {
  const id = Number(tabId);
  try {
    await cdp.settleFrames?.(id, 80);
  } catch {}
  let inner = null;
  const ctx = await challengeFrameContextId(cdp, id, /recaptcha\/(api2|enterprise)\/bframe/, sessionId);
  if (ctx) {
    inner =
      (
        await withTimeout(
          cdp.send(id, "Runtime.evaluate", { expression: buildChallengeGridProbeExpression(), contextId: ctx, returnByValue: true }, { sessionId }),
          6000,
        )
      )?.result?.value ?? null;
  }
  if (!inner || !Array.isArray(inner.cells) || !inner.cells.length) {
    const xg = await probeXCaptchaFrameGrid(cdp, id, { sessionId }).catch(() => null);
    if (xg) return xg;
    const br =
      (
        await withTimeout(
          evalCdp(
            cdp,
            id,
            `(()=>{const b=document.querySelector('iframe[src*="recaptcha/api2/bframe"],iframe[src*="recaptcha/enterprise/bframe"]');if(!b)return null;const p=b.parentElement||b;const s=getComputedStyle(p);if(s.visibility==='hidden'||s.display==='none')return null;const r=p.getBoundingClientRect();return r.width>100?{x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)}:null;})()`,
            sessionId,
          ),
          4000,
        )
      )?.result?.value ?? null;
    return br ? geometricGridFromRect([br.x, br.y, br.x + br.w, br.y + br.h], 3, 3) : null;
  }
  const off = await evVal(
    cdp,
    id,
    `(()=>{const b=document.querySelector('iframe[src*="recaptcha/api2/bframe"],iframe[src*="recaptcha/enterprise/bframe"]');if(!b)return{x:0,y:0};const r=b.getBoundingClientRect();return{x:Math.round(r.x),y:Math.round(r.y)};})()`,
    sessionId,
    false,
    { x: 0, y: 0 },
  );
  const tiles = mapChallengeTiles(inner.cells, off);
  const verifyButton = inner.verifyButton
    ? {
        ...inner.verifyButton,
        x: Math.round(inner.verifyButton.x + (Number(off.x) || 0)),
        y: Math.round(inner.verifyButton.y + (Number(off.y) || 0)),
      }
    : null;
  const xs = tiles.map((t) => t.x - t.w / 2);
  const ys = tiles.map((t) => t.y - t.h / 2);
  const x2 = tiles.map((t) => t.x + t.w / 2);
  const y2 = tiles.map((t) => t.y + t.h / 2);
  return {
    frameAlias: "isolated-world",
    gridSource: "isolated-world",
    promptText: inner.prompt || null,
    cols: inner.cols,
    rows: inner.rows,
    tiles,
    verifyButton,
    errorText: inner.errorText || null,
    challengeRect: [
      Math.max(0, Math.round(Math.min(...xs)) - 8),
      Math.max(0, Math.round(Math.min(...ys)) - 8),
      Math.round(Math.max(...x2) + 8),
      Math.round(Math.max(...y2) + 8),
    ],
  };
}

export async function ensureTabAwake(cdp, tabId, { sleep = defaultSleep, preventFocusSteal = false } = {}) {
  // focus-optin: wake tab in its own window without OS focus (preventFocusSteal)
  const id = Number(tabId);
  try {
    const t = await globalThis.chrome?.tabs?.get(id);
    if (t && t.active === false && !preventFocusSteal) {
      const w = await globalThis.chrome?.windows?.get?.(t.windowId).catch(() => null);
      if (w?.focused !== true) await globalThis.chrome.tabs.update(id, { active: true }).catch(() => {});
    }
  } catch {}
  await cdp.send(id, "Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});
  await cdp.send(id, "Page.setWebLifecycleState", { state: "active" }).catch(() => {});
  await sleep(120);
  return true;
}

export async function domClickChallengeTarget(cdp, tabId, target = {}, sessionId = null) {
  const id = Number(tabId);
  const expr = `(()=>{const sels=${JSON.stringify(CHALLENGE_CHECKBOX_SELECTORS)};for(const s of sels){const el=document.querySelector(s);if(!el)continue;const r=el.getBoundingClientRect?.();if(!r||r.width<2||r.height<2)continue;if(el.type==='checkbox'){if(el.checked)return{clicked:true,selector:s,alreadyChecked:true};el.click();return{clicked:true,selector:s,checked:el.checked};}el.click();return{clicked:true,selector:s};}}return{clicked:false};})()`;
  const main = await evVal(cdp, id, expr, sessionId);
  if (main?.clicked) return { frame: null, ...main };
  const frames = typeof cdp.listFrames === "function" ? cdp.listFrames(id) : [];
  for (const f of frames.filter((f) => /recaptcha|challenges\.cloudflare|hcaptcha|arkoselabs|funcaptcha/i.test(String(f?.url || "")))) {
    const fr = await evVal(cdp, id, expr, f.sessionId);
    if (fr?.clicked) return { frame: f.alias ?? null, ...fr };
  }
  const ctx = await challengeFrameContextId(cdp, id, /recaptcha\/api2\/anchor|challenges\.cloudflare|hcaptcha|funcaptcha/, sessionId);
  if (ctx) {
    const iw = (await cdp.send(id, "Runtime.evaluate", { expression: expr, contextId: ctx, returnByValue: true }, { sessionId }))?.result?.value ?? null;
    if (iw?.clicked) return { frame: "isolated-world", ...iw };
  }
  return null;
}

export async function captureChallengeShot(cdp, tabId, grid, { sessionId = null, sleep = defaultSleep } = {}) {
  const id = Number(tabId);
  if (!grid?.challengeRect) return null;
  await ensureTabAwake(cdp, id, { sleep }).catch(() => {});
  const [x1, y1, x2, y2] = grid.challengeRect;
  const scroll = await evVal(cdp, id, "({x:Math.round(scrollX),y:Math.round(scrollY)})", sessionId, false, { x: 0, y: 0 });
  await Promise.resolve();
  try {
    const params = {
      format: "png",
      clip: { x: x1 + (scroll.x || 0), y: y1 + (scroll.y || 0), width: Math.max(40, x2 - x1), height: Math.max(40, y2 - y1), scale: 1 },
      captureBeyondViewport: false,
    };
    const shot =
      typeof cdp.rawSend === "function"
        ? await cdp.rawSend(id, "Page.captureScreenshot", params, 15000, sessionId)
        : await cdp.send(id, "Page.captureScreenshot", params, { sessionId, timeoutMs: 15000 });
    return shot?.data ? { format: "png", base64: shot.data, bytes: Math.round((shot.data.length * 3) / 4) } : null;
  } finally {
    await evalCdp(cdp, id, "document.getElementById('__oc_chal_marks')?.remove()", sessionId).catch(() => {});
  }
}

export async function executeSolveChallenge(cdp, $c, args = {}, { sessionId = null, sleep = defaultSleep } = {}) {
  const id = Number($c);
  await ensureTabAwake(cdp, id, { sleep }).catch(() => {});
  const P = async () => await evVal(cdp, id, collectBotDetectionExpression(), sessionId, false, {});
  const $n = await P();
  if (args.action === "inspect_params" || String(args.challengeType || "").toLowerCase() === "inspect_params") {
    return inspectChallengeParams(cdp, id, args, $n, { sessionId });
  }
  const reqType = String(args.challengeType || "auto").toLowerCase();
  const e =
    Boolean(args.dismissOverlays) || reqType === "overlay"
      ? "overlay"
      : Boolean(args.challengeToken) || reqType === "token_inject"
        ? "token_inject"
        : reqType !== "auto"
          ? reqType
          : Array.isArray(args.challengePoints) && args.challengePoints.length > 0
            ? "coordinates"
            : Array.isArray(args.challengeTiles) && args.challengeTiles.length > 0
              ? "visual_grid"
              : $n.archetype || ($n.checkboxTarget ? "checkbox" : "vision");
  const o = async () => {
    const _a = await P();
    return { after: _a, solved: Boolean(_a.tokenPresent || !_a.blocked) };
  };
  const C = (_X, msg) => te(E.REF_NOT_FOUND, msg, { details: { provider: $n.provider ?? null, archetype: _X, blocked: Boolean($n.blocked) } });
  const _z = (t) => ({
    x: (Number(t.x) || 0) - (Number(t.w) || 0) / 2,
    y: (Number(t.y) || 0) - (Number(t.h) || 0) / 2,
    w: Number(t.w) || 24,
    h: Number(t.h) || 24,
    cx: Number(t.x) || 0,
    cy: Number(t.y) || 0,
  });
  const R = (arch, solved, ex = {}) => ({ text: `Challenge ${arch}: ${solved}`, data: { tabId: id, via: "challenge", archetype: arch, solved, ...ex } });
  if (e === "vision") {
    const vw = Number($n.viewport?.w) || 1920;
    const vh = Number($n.viewport?.h) || 1080;
    const rect = [Math.round(vw / 2 - 150), Math.round(vh / 2 - 227), Math.round(vw / 2 + 150), Math.round(vh / 2 + 228)];
    return R("vision", false, {
      requiresVisualSelection: true,
      provider: $n.provider ?? "xcaptcha",
      sitekey: $n.sitekey ?? null,
      challengeRect: rect,
      hint: "No DOM archetype (xCaptcha/closed widget): call challenge_shot with challengeRect, read the image, then challenge_answer/coordinates.",
    });
  }
  if (e === "xcaptcha") {
    return solveXCaptchaChallenge(cdp, id, args, { sessionId, sleep, R, confirmSelector: "button.primary" });
  }
  if (e === "recaptcha_v3") {
    const sitekey = String(args.recaptchaSitekey || "").trim() || $n.recaptchaSitekey || $n.sitekey;
    const action = String(args.dataAction || args.recaptchaAction || "login");
    if (!sitekey) return R("recaptcha_v3", false, { error: "missing sitekey" });
    const res = await evVal(
      cdp,
      id,
      `(async()=>{try{const t=await grecaptcha.execute(${JSON.stringify(sitekey)},{action:${JSON.stringify(action)}});const ta=document.querySelector('textarea[name="g-recaptcha-response"]');if(ta){ta.value=t;ta.dispatchEvent(new Event('input',{bubbles:true}));ta.dispatchEvent(new Event('change',{bubbles:true}))}return{ok:true,len:String(t||'').length,head:String(t||'').slice(0,18)}}catch(e){return{ok:false,err:String(e)}}})()`,
      sessionId,
      true,
      {},
    );
    await sleep(250);
    const _a = await P();
    return R("recaptcha_v3", Boolean(res.ok && (_a.tokenPresent || !_a.blocked)), {
      provider: "recaptcha",
      sitekey,
      action,
      ...res,
      tokenPresent: Boolean(_a.tokenPresent),
    });
  }
  const B = async (t, _Y = 45, checkCb = false) => {
    const hm = await moveHumanPointer(cdp, id, { x: t.x, y: t.y }, { sessionId, box: _z(t), sleep });
    const _S = { x: hm.to.x, y: hm.to.y, button: "left", clickCount: 1, buttons: 1 };
    const pr = async () => {
      await cdp.send(id, "Input.dispatchMouseEvent", { type: "mousePressed", ..._S }, { sessionId });
      await sleep(_Y);
      await cdp.send(id, "Input.dispatchMouseEvent", { type: "mouseReleased", ..._S }, { sessionId });
    };
    let via = "cdp-input";
    try {
      await pr();
    } catch (e1) {
      await ensureTabAwake(cdp, id, { sleep }).catch(() => {});
      try {
        await pr();
      } catch (e2) {
        const dom = await domClickChallengeTarget(cdp, id, t, sessionId).catch(() => null);
        if (!dom?.clicked) throw e2;
        via = `dom-click${dom.frame ? `:${dom.frame}` : ""}`;
      }
    }
    if (t.selector) {
      await evalCdp(
        cdp,
        id,
        `(()=>{const el=document.querySelector(${JSON.stringify(t.selector)});if(el&&(${!checkCb}||el.type!=='checkbox'||!el.checked)&&typeof el.click==='function')el.click();})()`,
        sessionId,
      ).catch(() => {});
    }
    return { ...hm, clickVia: via };
  };
  const _ct = String(args.challengeType || "").toLowerCase();
  if (_ct === "challenge_shot") {
    return handleChallengeShot(cdp, id, args, { sessionId, probeGrid: probeChallengeGrid, captureShot: captureChallengeShot, failRef: C });
  }
  if (_ct === "challenge_answer") {
    return handleChallengeAnswer(cdp, id, args, { sessionId, sleep, clickTarget: B, pollSolved: o, probeGrid: probeChallengeGrid, R });
  }
  const twoCap = await trySolveWithTwoCaptcha(cdp, id, args, $n, { sessionId, sleep, pollProbe: P, R });
  if (twoCap) return twoCap;
  const interactive = await solveInteractiveArchetype(e, cdp, id, args, $n, {
    sessionId,
    sleep,
    clickTarget: B,
    pollSolved: o,
    probeGrid: probeChallengeGrid,
    failRef: C,
    boxOf: _z,
    R,
  });
  if (interactive) return interactive;
  const cb = $n.checkboxTarget || (await evVal(cdp, id, `(()=>{const f=[...document.querySelectorAll('iframe[src*="recaptcha/api2/anchor"],iframe[src*="recaptcha/enterprise/anchor"],iframe[src*="challenges.cloudflare.com"],iframe[src*="hcaptcha.com"]')].find(e=>{const r=e.getBoundingClientRect();return r.width>20&&r.height>20;});if(!f)return null;const r=f.getBoundingClientRect();return{x:Math.round(r.x+Math.min(28,r.width/4)),y:Math.round(r.y+r.height/2),w:24,h:24,selector:'iframe[src*="recaptcha"]'};})()`, sessionId));
  if (!cb) {
    const dom = await domClickChallengeTarget(cdp, id, {}, sessionId).catch(() => null);
    if (!dom?.clicked) throw C("checkbox", "No checkbox");
  }
  const $u = cb ? await B(cb, 62, true) : { to: { x: 0, y: 0 }, clickVia: "dom-click:isolated-world" };
  await sleep(120);
  let _a = null;
  let solved = false;
  for (let _i = 0; _i < 8; _i++) {
    const _r = await o();
    _a = _r.after;
    solved = _r.solved;
    if (solved) break;
    await sleep(500);
  }
  let challengeOpen = false;
  let grid = null;
  if (!solved) {
    const esc = await evVal(
      cdp,
      id,
      `(()=>{const vis=(el)=>{if(!el)return false;const r=el.getBoundingClientRect?.(),s=getComputedStyle(el);return s.visibility!=='hidden'&&s.display!=='none'&&r.width>50&&r.height>50;};const b=document.querySelector('iframe[src*="recaptcha/api2/bframe"],iframe[src*="recaptcha/enterprise/bframe"]');const bw=b?(b.closest('div')?.parentElement||b.parentElement):null;const cf=document.querySelector('iframe[src*="challenges.cloudflare.com/cdn-cgi"]');const hc=document.querySelector('iframe[src*="hcaptcha.com/captcha"]');return{challengeOpen:Boolean(vis(b)||vis(bw)||vis(cf)||vis(hc))};})()`,
      sessionId,
      false,
      {},
    );
    challengeOpen = Boolean(esc.challengeOpen);
    if (challengeOpen) grid = await probeChallengeGrid(cdp, id, { sessionId }).catch(() => null);
  }
  return R("checkbox", solved, {
    tokenPresent: Boolean(_a?.tokenPresent),
    provider: $n.provider ?? null,
    sitekey: $n.sitekey ?? null,
    isTestKey: Boolean($n.isTestKey),
    x: $u.to.x,
    y: $u.to.y,
    human: $u,
    clickVia: $u.clickVia ?? "cdp-input",
    challengeOpen,
    ...(challengeOpen
      ? {
          requiresVisualSelection: true,
          promptText: grid?.promptText ?? null,
          challengeTiles: grid?.tiles ?? null,
          challengeRect: grid?.challengeRect ?? null,
          challengeGrid: grid
            ? {
                cols: grid.cols,
                rows: grid.rows,
                frame: grid.frameAlias,
                verifyButton: grid.verifyButton,
                errorText: grid.errorText,
                gridSource: grid.gridSource ?? null,
              }
            : null,
          hint: "Challenge anh: challenge_shot -> challenge_answer (hoac 2captcha).",
        }
      : {}),
  });
}
