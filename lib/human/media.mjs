// Media control through the page's own HTMLMediaElement API.
//
// There is no CDP command for platform media playback, so every action here is
// an explicit `via:"dom"` call: it runs in the page, waits for the returned
// promise (play/fullscreen), then reads back paused/currentTime/volume/muted/
// fullscreen. A rejected play/fullscreen is E_UNSUPPORTED with the browser's
// reason, never a fake success.
import { E, ToolError } from "../errors.js";
import { runOnElement } from "../dom.js";

function mediaBody(action, opts) {
  const value = Number.isFinite(Number(opts.value)) ? Number(opts.value) : null;
  const percent = Number.isFinite(Number(opts.percent)) ? Number(opts.percent) : null;
  const muted = typeof opts.muted === "boolean" ? opts.muted : null;
  const exit = opts.fullscreen === false || opts.value === false;
  return `
    const doc=el.ownerDocument||document;
    const info=()=>({tag:String(el.tagName||'').toLowerCase(),paused:Boolean(el.paused),ended:Boolean(el.ended),currentTime:Number(el.currentTime)||0,duration:Number.isFinite(el.duration)?Number(el.duration):null,volume:Number(el.volume),muted:Boolean(el.muted),readyState:Number(el.readyState)||0,fullscreen:doc.fullscreenElement===el});
    const action=${JSON.stringify(action)};
    if(action==='play'){ if(el.paused){ try{ await el.play(); }catch(e){ return{ok:false,reason:'autoplay_blocked:'+String((e&&e.message)||e)}; } } return{ok:true,applied:{playing:!el.paused},observed:info()}; }
    if(action==='pause'){ if(!el.paused)el.pause(); return{ok:true,applied:{paused:Boolean(el.paused)},observed:info()}; }
    if(action==='seek'){ const duration=Number.isFinite(el.duration)?el.duration:null; let target=${percent !== null ? `(${percent}*(duration||0))` : value !== null ? String(value) : "null"}; if(target===null||!Number.isFinite(target))return{ok:false,reason:'seek_needs_value_or_percent'}; if(duration!==null)target=Math.min(duration,Math.max(0,target)); el.currentTime=target; await new Promise((r)=>setTimeout(r,0)); const read=Number(el.currentTime)||0; if(Math.abs(read-target)>0.75)return{ok:false,reason:'seek_mismatch:expected='+target+',read='+read}; return{ok:true,applied:{currentTime:read},observed:info()}; }
    if(action==='volume'){ if(${muted !== null ? "true" : "false"})el.muted=${muted === true}; else { if(${value !== null ? "true" : "false"})el.volume=Math.min(1,Math.max(0,${value ?? 0})); } return{ok:true,applied:{volume:Number(el.volume),muted:Boolean(el.muted)},observed:info()}; }
    if(action==='fullscreen'){ if(${exit ? "true" : "false"}){ if(doc.fullscreenElement&&typeof doc.exitFullscreen==='function')await doc.exitFullscreen(); return{ok:true,applied:{fullscreen:Boolean(doc.fullscreenElement)},observed:info()}; } if(doc.fullscreenElement!==el){ try{ if(typeof el.requestFullscreen!=='function')return{ok:false,reason:'fullscreen_unsupported'}; await el.requestFullscreen(); }catch(e){ return{ok:false,reason:'fullscreen_denied:'+String((e&&e.message)||e)}; } } return{ok:true,applied:{fullscreen:doc.fullscreenElement===el},observed:info()}; }
    return{ok:false,reason:'unknown_media_action:'+action};
  `;
}

export async function mediaControl(cdp, tabId, action, opts = {}) {
  const name = String(action ?? "play").toLowerCase();
  const sessionId = opts.sessionId ?? null;
  const backendNodeId = Number(opts.backendNodeId);
  const body = mediaBody(name, opts);
  let result;
  if (Number.isFinite(backendNodeId) && backendNodeId > 0) {
    result = await runOnElement(cdp, tabId, backendNodeId, body, { sessionId, awaitPromise: true });
  } else {
    const expression = `(async()=>{const all=[...document.querySelectorAll('video,audio')];const el=all.find((m)=>!m.paused)||all[0];if(!el)return{ok:false,reason:'no_media_element'};${body}})()`;
    const response = await cdp.send(tabId, "Runtime.evaluate", {
      expression, awaitPromise: true, returnByValue: true, userGesture: true,
    }, { sessionId });
    if (response?.exceptionDetails) {
      throw new ToolError(E.UNSUPPORTED, `Media ${name} loi trong page: ${response.exceptionDetails.exception?.description ?? response.exceptionDetails.text ?? "unknown"}`, { details: { action: name, via: "dom", stage: "evaluate" }, hint: "Kiem tra media element con song; khong fallback sang dieu khien he thong." });
    }
    result = response?.result?.value;
  }
  if (!result || typeof result !== "object") {
    throw new ToolError(E.UNSUPPORTED, `Media ${name}: page khong tra ve trang thai media.`, { details: { action: name, via: "dom", stage: "result" }, hint: "Dam bao tab co <video>/<audio> hoac truyen ref cua media element." });
  }
  if (result.ok === false) {
    throw new ToolError(E.UNSUPPORTED, `Media ${name} khong thuc hien duoc: ${result.reason}`, { details: { action: name, via: "dom", reason: result.reason }, hint: result.reason === "no_media_element" ? "Mo trang co <video>/<audio> hoac truyen ref/selector." : "Kiem tra autoplay policy/fullscreen permission; khong gia lap thanh cong." });
  }
  return { action: name, via: "dom", applied: result.applied ?? null, observed: result.observed ?? null, fallbackReason: null };
}
