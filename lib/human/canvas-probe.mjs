// Universal Canvas Probe & Pointer Mode Discovery (Wave B).
//
// Discovers active drawing <canvas> elements across main document, open Shadow DOM,
// and child frames/OOPIFs; checks 5-point occlusion and DPR/backing resolution;
// provides safe pixel-verified pointerMode probing ("pen" vs "mouse" with Ctrl+Z
// undo); and caches resolved canvas geometry per (tabId, frame) for normalized
// [0..1] stroke mapping and out-of-bounds clamping.

import { sleep as defaultSleep } from "../util.js";
import { E, ToolError } from "../errors.js";

const CANVAS_CACHE = new Map();
const MAX_CACHE_ENTRIES = 64;

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function num(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function cacheKey(tabId, frame = null) {
  return `${Number(tabId)}:${frame ? String(frame) : "main"}`;
}

export function getCanvasHint(tabId, frame = null) {
  const direct = CANVAS_CACHE.get(cacheKey(tabId, frame));
  if (direct) return direct;
  if (!frame) return CANVAS_CACHE.get(cacheKey(tabId, "main")) ?? null;
  return null;
}

export function setCanvasHint(tabId, frame, hint) {
  const key = cacheKey(tabId, frame);
  if (CANVAS_CACHE.size >= MAX_CACHE_ENTRIES && !CANVAS_CACHE.has(key)) {
    const oldest = CANVAS_CACHE.keys().next().value;
    if (oldest !== undefined) CANVAS_CACHE.delete(oldest);
  }
  CANVAS_CACHE.set(key, { ...hint, updatedAt: Date.now() });
}

export function buildCanvasProbeExpr({ selector = null, minSize = 32, includeShadow = true } = {}) {
  const selJson = JSON.stringify(selector ? String(selector) : null);
  const minPx = Math.max(8, Math.round(num(minSize, 32)));
  const shadow = includeShadow !== false;
  return `(()=>{
    const sel=${selJson},minPx=${minPx},walkShadow=${shadow};
    const vw=Math.max(1,Number(window.innerWidth)||1280),vh=Math.max(1,Number(window.innerHeight)||800),dpr=Number(window.devicePixelRatio)||1;
    const seen=new Set(),els=[];
    const push=(el)=>{if(el&&el.tagName==='CANVAS'&&!seen.has(el)){seen.add(el);els.push(el);}};
    if(sel){
      if(sel.includes('>>>')){
        const parts=sel.split(/\\s*>>>\\s*/);let cur=document;
        for(let i=0;i<parts.length;i++){const found=cur?.querySelector?.(parts[i])??null;if(!found){cur=null;break;}if(i===parts.length-1)push(found);else cur=found.shadowRoot??found;}
      }else{for(const el of document.querySelectorAll(sel))push(el);}
    }else{
      const scan=(root)=>{
        if(!root||els.length>=40)return;
        for(const c of root.querySelectorAll?.('canvas')||[])push(c);
        if(!walkShadow)return;
        for(const n of root.querySelectorAll?.('*')||[]){if(n.shadowRoot)scan(n.shadowRoot);}
      };
      scan(document);
    }
    const deepTop=(x,y)=>{
      let root=document,hit=null;
      for(let d=0;d<6;d++){
        const stack=root.elementsFromPoint?root.elementsFromPoint(x,y):(root.elementFromPoint?[root.elementFromPoint(x,y)]:[]);
        const first=stack.find((e)=>e&&getComputedStyle(e).pointerEvents!=='none')??null;
        if(!first)return hit;
        hit=first;
        if(!first.shadowRoot)return hit;
        root=first.shadowRoot;
      }
      return hit;
    };
    const candidates=[];
    for(let idx=0;idx<els.length;idx++){
      const el=els[idx];
      const st=getComputedStyle(el);
      if(st.display==='none'||st.visibility==='hidden'||st.opacity==='0')continue;
      const r=el.getBoundingClientRect();
      if(!(r.width>=minPx&&r.height>=minPx))continue;
      const vx0=Math.max(0,r.left),vy0=Math.max(0,r.top),vx1=Math.min(vw,r.right),vy1=Math.min(vh,r.bottom);
      const visW=Math.max(0,vx1-vx0),visH=Math.max(0,vy1-vy0),visArea=visW*visH;
      const inVp=visW>=minPx&&visH>=minPx;
      let hitFree=0,blocker=null;
      if(inVp){
        const padX=Math.min(18,Math.max(3,visW*0.1)),padY=Math.min(18,Math.max(3,visH*0.1));
        const pts=[
          [vx0+visW/2,vy0+visH/2],
          [vx0+padX,vy0+padY],
          [vx1-padX,vy0+padY],
          [vx0+padX,vy1-padY],
          [vx1-padX,vy1-padY],
        ];
        for(const[px,py]of pts){
          const top=deepTop(px,py);
          if(top===el||(top&&el.contains&&el.contains(top))){hitFree++;}
          else if(!blocker&&top){blocker={tag:String(top.tagName||'').toLowerCase(),id:top.id||null,className:typeof top.className==='string'?top.className.slice(0,80):null};}
        }
      }
      const actionable=inVp&&hitFree>=1;
      const inset=Math.min(4,Math.floor(Math.min(visW,visH)*0.02));
      const drawBounds=inVp?{
        x:Math.round(vx0+inset),
        y:Math.round(vy0+inset),
        width:Math.max(1,Math.round(visW-inset*2)),
        height:Math.max(1,Math.round(visH-inset*2)),
        minX:Math.round(vx0+inset),
        minY:Math.round(vy0+inset),
        maxX:Math.round(vx1-inset),
        maxY:Math.round(vy1-inset),
      }:null;
      const iw=Number(el.width)||0,ih=Number(el.height)||0;
      const score=Math.round(visArea*(actionable?(0.4+0.12*hitFree):0.05));
      candidates.push({
        index:idx,
        id:el.id||null,
        className:typeof el.className==='string'?el.className.slice(0,120)||null:null,
        ariaLabel:el.getAttribute?.('aria-label')||null,
        selectorHint:el.id?'#'+CSS.escape(el.id):(el.className&&typeof el.className==='string'&&el.className.trim()?('canvas.'+el.className.trim().split(/\\s+/)[0]):'canvas'),
        rect:{x:Math.round(r.left),y:Math.round(r.top),width:Math.round(r.width),height:Math.round(r.height)},
        visibleRect:{x:Math.round(vx0),y:Math.round(vy0),width:Math.round(visW),height:Math.round(visH),area:Math.round(visArea),inViewport:inVp},
        drawBounds,
        intrinsic:{width:iw,height:ih,dprX:r.width>0?Math.round((iw/r.width)*1000)/1000:1,dprY:r.height>0?Math.round((ih/r.height)*1000)/1000:1},
        style:{cursor:st.cursor||null,pointerEvents:st.pointerEvents||null,touchAction:st.touchAction||null,position:st.position||null,zIndex:st.zIndex||null},
        hitFree,
        actionable,
        blocker,
        score,
      });
    }
    candidates.sort((a,b)=>b.score-a.score);
    return {viewport:{width:vw,height:vh,devicePixelRatio:dpr},totalFound:candidates.length,candidates};
  })()`;
}

export const INK_LISTENER_INSTALL = `(()=>{
  const w=window;
  if(!w.__ocCanvasInkProbe){
    const s=w.__ocCanvasInkProbe={pointerDown:0,mouseDown:0,canvasPointerDown:0,canvasMouseDown:0,pointerTypes:{},trusted:0};
    const isCanvas=(t)=>Boolean(t&&t.tagName==='CANVAS');
    w.addEventListener('pointerdown',(e)=>{
      s.pointerDown++;
      const pt=String(e.pointerType||'unknown');
      s.pointerTypes[pt]=(s.pointerTypes[pt]||0)+1;
      if(e.isTrusted)s.trusted++;
      if(isCanvas(e.target))s.canvasPointerDown++;
    },true);
    w.addEventListener('mousedown',(e)=>{
      s.mouseDown++;
      if(isCanvas(e.target))s.canvasMouseDown++;
    },true);
  }
  const s=w.__ocCanvasInkProbe;
  s.pointerDown=0;s.mouseDown=0;s.canvasPointerDown=0;s.canvasMouseDown=0;s.pointerTypes={};s.trusted=0;
  return {installed:true};
})()`;

export const INK_LISTENER_READ = `(()=>{const s=window.__ocCanvasInkProbe;return s?{...s,pointerTypes:{...s.pointerTypes}}:null;})()`;

function pickProbePoint(drawBounds, probePoint) {
  if (probePoint && Number.isFinite(Number(probePoint.x)) && Number.isFinite(Number(probePoint.y))) {
    return {
      x: clamp(Math.round(Number(probePoint.x)), drawBounds.minX, drawBounds.maxX),
      y: clamp(Math.round(Number(probePoint.y)), drawBounds.minY, drawBounds.maxY),
    };
  }
  const padX = Math.min(20, Math.max(4, Math.floor(drawBounds.width * 0.08)));
  const padY = Math.min(20, Math.max(4, Math.floor(drawBounds.height * 0.08)));
  return {
    x: Math.round(drawBounds.minX + padX),
    y: Math.round(drawBounds.maxY - padY),
  };
}

async function captureClipPng(cdp, tabId, pt, sessionId) {
    const res = await cdp.send(
      tabId,
      "Page.captureScreenshot",
      {
        format: "png",
        clip: { x: Math.max(0, pt.x - 10), y: Math.max(0, pt.y - 10), width: 24, height: 24, scale: 1 },
      },
      { sessionId, timeoutMs: 4000 },
    );
    return typeof res?.data === "string" && res.data.length > 0 ? res.data : null;
}

async function dispatchCtrlZ(cdp, tabId, sessionId) {
  await cdp.send(tabId, "Input.dispatchKeyEvent", {
    type: "rawKeyDown",
    modifiers: 2,
    key: "z",
    code: "KeyZ",
    windowsVirtualKeyCode: 90,
  }, { sessionId });
  await cdp.send(tabId, "Input.dispatchKeyEvent", {
    type: "keyUp",
    modifiers: 2,
    key: "z",
    code: "KeyZ",
    windowsVirtualKeyCode: 90,
  }, { sessionId });
}

/**
 * Empirically test whether a canvas paints/receives pointerType="pen" vs "mouse"
 * via a tiny 2px micro-stroke + optional 24x24 screenshot diff + Ctrl+Z undo.
 */
export async function probeCanvasPointerMode(cdp, tabId, candidate, {
  sessionId = null,
  probePoint = null,
  undoAfter = true,
  sleep = defaultSleep,
} = {}) {
  const bounds = candidate?.drawBounds;
  if (!bounds) {
    return { ok: false, recommendedPointerMode: "mouse", confidence: "no_bounds", modes: {} };
  }
  const pt = pickProbePoint(bounds, probePoint);
  const modes = {};
  let penOk = false;
  let mouseOk = false;
  let completedInputs = 0;
  const sendInput = async (params) => {
    const result = await cdp.send(tabId, "Input.dispatchMouseEvent", params, { sessionId });
    completedInputs++;
    return result;
  };

  try {
  for (const mode of ["pen", "mouse"]) {
    await cdp.send(tabId, "Runtime.evaluate", { expression: INK_LISTENER_INSTALL, returnByValue: true }, { sessionId }).catch(() => null);
    const before = await captureClipPng(cdp, tabId, pt, sessionId);
    const extraPen = mode === "pen" ? { force: 0.72, tiltX: 0, tiltY: 0, twist: 0 } : {};
    await sendInput({ type: "mouseMoved", x: pt.x, y: pt.y, button: "none", buttons: 0, pointerType: mode });
    await sendInput({ type: "mousePressed", x: pt.x, y: pt.y, button: "left", buttons: 1, clickCount: 1, pointerType: mode, ...extraPen });
    await sendInput({ type: "mouseMoved", x: clamp(pt.x + 2, bounds.minX, bounds.maxX), y: pt.y, button: "none", buttons: 1, pointerType: mode, ...extraPen });
    await sendInput({ type: "mouseReleased", x: clamp(pt.x + 2, bounds.minX, bounds.maxX), y: pt.y, button: "left", buttons: 0, clickCount: 1, pointerType: mode, ...(mode === "pen" ? { force: 0 } : {}) });
    await sleep(45);

    const after = await captureClipPng(cdp, tabId, pt, sessionId);
    const obs = (await cdp.send(tabId, "Runtime.evaluate", { expression: INK_LISTENER_READ, returnByValue: true }, { sessionId }))?.result?.value ?? null;
    const inkChanged = Boolean(before && after && before !== after);
    let undone = false;
    if (inkChanged && undoAfter !== false) {
      await dispatchCtrlZ(cdp, tabId, sessionId);
      await sleep(45);
      const afterUndo = await captureClipPng(cdp, tabId, pt, sessionId);
      undone = Boolean(afterUndo && afterUndo === before);
    }
    const sawCanvas = Boolean((obs?.canvasPointerDown ?? 0) > 0 || (obs?.canvasMouseDown ?? 0) > 0);
    modes[mode] = { inkChanged, undone, sawCanvas, events: obs };
    if (inkChanged || sawCanvas) {
      if (mode === "pen") penOk = inkChanged ? "pixel" : "event";
      if (mode === "mouse") mouseOk = inkChanged ? "pixel" : "event";
    }
    if (mode === "pen" && inkChanged) break;
  }

  let recommendedPointerMode = "mouse";
  let confidence = "fallback";
  if (penOk === "pixel") {
    recommendedPointerMode = "pen";
    confidence = "pixel_verified";
  } else if (mouseOk === "pixel") {
    recommendedPointerMode = "mouse";
    confidence = "pixel_verified";
  } else if (penOk === "event") {
    recommendedPointerMode = "pen";
    confidence = "event_verified";
  } else if (mouseOk === "event") {
    recommendedPointerMode = "mouse";
    confidence = "event_verified";
  }

  return {
    ok: true,
    probePoint: pt,
    recommendedPointerMode,
    confidence,
    modes,
  };
  } catch (error) {
    // A later command's not_sent only describes that command; earlier probe
    // input (including a key held during undo) may already have affected the app.
    if (completedInputs > 0) throw new ToolError(error?.code ?? E.ACTION_UNCERTAIN, error?.message ?? "Canvas probe effects could not be verified.", {
      hint: "Inspect the canvas before retrying the probe.",
      details: { ...error?.details, tabId: Number(tabId), effectState: "unknown", stage: "partial_action" },
    });
    throw error;
  }
}

/**
 * Inspect visible drawing canvases across the target frame (or all attached frames)
 * and cache the winning primary canvas geometry per (tabId, frame).
 */
export async function inspectCanvases(cdp, tabId, {
  frame = null,
  sessionId = null,
  allFrames = true,
  selector = null,
  minSize = 32,
  includeShadow = true,
  probeInk = false,
  undoProbe = true,
  probePoint = null,
  sleep = defaultSleep,
} = {}) {
  const targets = [];
  if (frame || !allFrames) {
    targets.push({ frame: frame ?? null, sessionId: sessionId ?? null });
  } else {
    targets.push({ frame: null, sessionId: null });
    const childFrames = cdp.listFrames?.(tabId) ?? [];
    for (const f of childFrames) {
      const fs = cdp.frameSession?.(tabId, f.alias)?.sessionId ?? f.sessionId ?? null;
      if (f?.alias && fs && !targets.some((t) => t.sessionId === fs)) {
        targets.push({ frame: f.alias, sessionId: fs });
      }
    }
  }

  const expr = buildCanvasProbeExpr({ selector, minSize, includeShadow });
  const allCandidates = [];
  let viewport = { width: 1280, height: 800, devicePixelRatio: 1 };

  for (const t of targets) {
    const res = await cdp.send(tabId, "Runtime.evaluate", { expression: expr, returnByValue: true }, { sessionId: t.sessionId }).catch(() => null);
    const val = res?.result?.value;
    if (!val) continue;
    if (t.frame === null && val.viewport) viewport = val.viewport;
    for (const c of val.candidates ?? []) {
      allCandidates.push({
        ...c,
        frame: t.frame,
        sessionId: t.sessionId,
      });
    }
  }

  allCandidates.sort((a, b) => b.score - a.score);
  const primary = allCandidates[0] ?? null;

  let inkProbe = null;
  let recommendedPointerMode = getCanvasHint(tabId, primary?.frame ?? frame)?.recommendedPointerMode ?? null;
  if (probeInk && primary?.actionable) {
    inkProbe = await probeCanvasPointerMode(cdp, tabId, primary, {
      sessionId: primary.sessionId,
      probePoint,
      undoAfter: undoProbe,
      sleep,
    });
    recommendedPointerMode = inkProbe.recommendedPointerMode;
  }

  if (primary) {
    setCanvasHint(tabId, primary.frame, {
      rect: primary.rect,
      drawBounds: primary.drawBounds,
      intrinsic: primary.intrinsic,
      frame: primary.frame,
      sessionId: primary.sessionId,
      recommendedPointerMode: recommendedPointerMode ?? "pen",
    });
  }

  return {
    tabId: Number(tabId),
    viewport,
    framesScanned: targets.length,
    totalFound: allCandidates.length,
    primary,
    candidates: allCandidates,
    recommendedPointerMode: recommendedPointerMode ?? (primary ? "pen" : null),
    inkProbe,
  };
}
