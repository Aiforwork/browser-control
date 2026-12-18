import * as dom from "../dom.js";
import { asToolError } from "../errors.js";
import { buildHumanPath, buildBatchStrokePlan, dispatchTouchGesture, fitPathDuration, getCanvasHint, getLastCursor, inspectCanvases, pageSleep, pickExitPoint, pickTargetPoint, playPointerPath, playStrokeBatch, setLastCursor, POINTER_MODES, POINTER_RECORDER_START, POINTER_RECORDER_READ, STROKE_PACE_PROFILES, STROKE_STYLE_PRESETS, pointerSamplesFromEvents } from "../human.js";
import { pathKinematics, hoverJitter, hoverIntentMs, sigmaLognormalFit, steeringLawMetrics, hicksDecisionMs } from "../human/kinematics.mjs";
import { ELEMENT_SELECTION_EXPRESSION, DOCUMENT_SELECTION_EXPRESSION, caretRectExpression, substringSpanExpression, formatSelectionExpression, dragSelectedTextExpression } from "../human/selection.mjs";

const MOD_BITS={alt:1,option:1,ctrl:2,control:2,meta:4,cmd:4,command:4,win:4,shift:8};
function parseMods(m,args={}){
  let b=typeof m==="number"&&Number.isFinite(m)?m&15:0;
  const list=Array.isArray(m)?m:typeof m==="string"?m.split(/[+,|\s]+/):[];
  for(const k of list)b|=MOD_BITS[String(k).toLowerCase()]??0;
  if(args.altKey||args.alt===true)b|=1;if(args.ctrlKey||args.ctrl===true)b|=2;if(args.metaKey||args.meta===true)b|=4;if(args.shiftKey||args.shift===true)b|=8;
  return b;
}
function parseFormats(args={}){
  const out=[];
  const raw=args.format??args.formats;
  if(Array.isArray(raw))out.push(...raw);
  else if(typeof raw==="string"&&raw.trim())out.push(...raw.split(/[,+\s]+/));
  if(args.bold===true)out.push("bold");
  if(args.italic===true)out.push("italic");
  if(args.underline===true)out.push("underline");
  if(args.strikethrough===true||args.strike===true)out.push("strikethrough");
  if(args.highlight===true||typeof args.highlight==="string")out.push("highlight");
  if(args.code===true)out.push("code");
  return[...new Set(out.map((s)=>String(s).toLowerCase().trim()).filter(Boolean))];
}

export function registerPointerTools({ TOOLS, o, Y, V, W, te, E, bool, M, sleep, targetLabel, moveHumanPointer, recheckIdentity }) {
const num=(v,d)=>{const n=Number(v);return Number.isFinite(n)?n:d;};
const clamp=(v,lo,hi)=>Math.min(hi,Math.max(lo,v));
const checkTarget=(id,t)=>{if(recheckIdentity&&t?.entry&&t?.snapshot)recheckIdentity(t.entry,t.snapshot,id);};
async function runFencedDrag(id,{sessionId,fromPoint,toPoint,button="left",buttons=1,modifiers=0,holdMs=0,path,targets}){
  const fence=()=>{for(const t of targets)checkTarget(id,t);};
  fence();
  let pressed=false,released=false,caught=null,played=null;
  let lastValidated={x:fromPoint.x,y:fromPoint.y};
  try{
    const pressPayload={type:"mousePressed",x:fromPoint.x,y:fromPoint.y,button,buttons,clickCount:1};
    if(modifiers)pressPayload.modifiers=modifiers;
    await M.send(id,"Input.dispatchMouseEvent",pressPayload,{sessionId});
    pressed=true;
    if(holdMs>0)await sleep(holdMs);
    played=await playPointerPath(M,id,path,{sessionId,buttons,button,modifiers,sleep,onPoint:(q)=>{fence();lastValidated={x:Math.round(q.x),y:Math.round(q.y)};}});
    fence();
    const relPayload={type:"mouseReleased",x:toPoint.x,y:toPoint.y,button,buttons:0,clickCount:1};
    if(modifiers)relPayload.modifiers=modifiers;
    await M.send(id,"Input.dispatchMouseEvent",relPayload,{sessionId});
    released=true;
    setLastCursor(id,toPoint);
  }catch(err){
    caught=err;
  }finally{
    if(pressed&&!released){
      const cleanPoint={x:lastValidated.x,y:lastValidated.y};
      const cleanPayload={type:"mouseReleased",x:cleanPoint.x,y:cleanPoint.y,button,buttons:0,clickCount:1};
      if(modifiers)cleanPayload.modifiers=modifiers;
      let cleanOk=false,cleanErr=null;
      try{
        await M.send(id,"Input.dispatchMouseEvent",cleanPayload,{sessionId});
        cleanOk=true;
        released=true;
        setLastCursor(id,cleanPoint);
      }catch(ce){
        cleanErr=ce;
      }
      const wrapped=asToolError(caught??new Error("Drag aborted before mouseReleased."));
      wrapped.details={...(wrapped.details&&typeof wrapped.details==="object"?wrapped.details:{}),cleanupRelease:cleanOk,cleanupPoint:cleanPoint,...(cleanErr?{cleanupError:String(cleanErr?.message??cleanErr)}:{})};
      caught=wrapped;
    }
  }
  if(caught)throw caught;
  return played;
}
async function guardTarget(M,id,entry,sessionId,args){if(!entry?.backendNodeId||args?.actionability5===false)return null;let probe;try{probe=await dom.actionability5(M,id,entry.backendNodeId,{sessionId,autoScroll:true});}catch(e){probe={ok:false,actionable:false,reason:"probe_failed",error:String(e?.message??e)};}if(probe?.ok&&probe.actionable===false&&probe.reason&&probe.reason!=="not_found"){throw te(E.NOT_INTERACTIVE,`Element khong actionable: ${probe.reason}`,{details:{ref:entry.ref??null,frame:entry.frame??null,reason:probe.reason,blocker:probe.blocker??null,hitFree:probe.hitFree??null,hitTotal:probe.hitTotal??null},hint:"Dong overlay hoac cuon phan tu vao vung nhin roi thu lai; khong click mu."});}return probe;}
async function resolvePoint(M,id,spec,args,fallbackSession=null){if(spec===undefined||spec===null)return null;if(typeof spec==="string")return resolvePoint(M,id,{ref:spec},args,fallbackSession);const hasPoint=Number.isFinite(Number(spec.x))&&Number.isFinite(Number(spec.y))&&spec.ref===undefined&&spec.selector===undefined;if(hasPoint)return{x:Number(spec.x),y:Number(spec.y),sessionId:fallbackSession,entry:null,box:null,snapshot:null};const target={__clientId:args.__clientId,frame:spec.frame??args.frame,element_index:spec.element_index,heal:args.heal,selfHeal:args.selfHeal,healName:args.healName,healRole:args.healRole};if(spec.ref!==undefined)target.ref=spec.ref;if(spec.selector!==undefined)target.selector=spec.selector;const t=await W(target,id);await guardTarget(M,id,t.entry,t.sessionId,args);const pt=pickTargetPoint(t.box);return{x:pt.x,y:pt.y,sessionId:t.sessionId,entry:t.entry,box:t.box,snapshot:t.snapshot??null};}
async function viewportSize(M,id,sessionId){const raw=await M.send(id,"Runtime.evaluate",{expression:"innerWidth+','+innerHeight",returnByValue:true},{sessionId}).then((r)=>String(r?.result?.value??"").split(",").map(Number)).catch(()=>[]);return{w:raw.length===2&&raw[0]>0?raw[0]:1280,h:raw.length===2&&raw[1]>0?raw[1]:800};}
async function blurTarget(M,id,entry,sessionId){if(!entry?.backendNodeId)return false;try{const r=await dom.runOnElement(M,id,entry.backendNodeId,"if(typeof el.blur==='function')el.blur();return{ok:true};",{sessionId});return Boolean(r?.ok);}catch{return false;}}
async function movePointer(M,id,to,{human,windMouse=true,model=null,corridorWidth=null,corner=null,jitter=undefined,steps=undefined,durationMs=undefined,sessionId=null,sleep}){const from=getLastCursor(id);if(!human){const startedAt=Date.now();await M.send(id,"Input.dispatchMouseEvent",{type:"mouseMoved",x:to.x,y:to.y,buttons:0},{sessionId});setLastCursor(id,to);return{via:"cdp",fallbackReason:null,human:null,from,to:{x:to.x,y:to.y},points:1,intendedMs:0,measuredMs:Math.max(0,Date.now()-startedAt),durationMs:0,minDtMs:0,maxDtMs:0};}const m=await moveHumanPointer(M,id,to,{sessionId,sleep,windMouse,model,corridorWidth,corner,jitter,steps,durationMs});return{via:"cdp",fallbackReason:null,human:m,from:m.from,to:m.to,points:m.points,intendedMs:m.intendedMs,measuredMs:m.measuredMs,durationMs:m.measuredMs,minDtMs:m.minDtMs,maxDtMs:m.maxDtMs};}
async function leaveTarget(M,id,{entry=null,box=null,sessionId=null,human=false,sleep,leaveTo=null,leaveBlur=false}){const vp=await viewportSize(M,id,sessionId);const away=pickExitPoint(box,vp,leaveTo);const moved=await movePointer(M,id,away,{human,windMouse:true,sessionId,sleep});let blurred=false;if(leaveBlur)blurred=await blurTarget(M,id,entry,sessionId);return{...moved,blurred};}
async function readSelection(M,id,sessionId){try{const r=await M.send(id,"Runtime.evaluate",{expression:"(()=>{const a=document.activeElement;if(a&&typeof a.selectionStart==='number'&&typeof a.selectionEnd==='number'&&typeof a.value==='string')return a.value.slice(a.selectionStart,a.selectionEnd);const s=window.getSelection();return s?String(s):'';})()",returnByValue:true},{sessionId});return String(r?.result?.value??"").slice(0,4000);}catch{return"";}}
async function textSpan(M,id,entry,box,sessionId){if(entry?.backendNodeId){const r=await dom.runOnElement(M,id,entry.backendNodeId,"const range=document.createRange();range.selectNodeContents(el);const rects=[...range.getClientRects()].filter(b=>b.width>1&&b.height>1);if(!rects.length)return null;const first=rects[0],last=rects[rects.length-1];return{ax:Math.round(first.left+2),ay:Math.round(first.top+first.height/2),bx:Math.round(last.right-2),by:Math.round(last.top+last.height/2)};",{sessionId}).catch(()=>null);if(r&&Number.isFinite(Number(r.ax))&&Number.isFinite(Number(r.bx)))return{anchor:{x:Number(r.ax),y:Number(r.ay),sessionId},focus:{x:Number(r.bx),y:Number(r.by),sessionId}};}return{anchor:{x:box.x+3,y:box.y+3,sessionId},focus:{x:box.x+box.w-3,y:box.y+box.h-3,sessionId}};}
async function selectFallback(M,id,entry,sessionId){if(!entry?.backendNodeId)return null;try{return await dom.runOnElement(M,id,entry.backendNodeId,"if(typeof el.setSelectionRange==='function'&&typeof el.value==='string'){try{el.focus();}catch{}el.setSelectionRange(0,el.value.length);return{text:el.value.slice(0,4000),length:el.value.length,kind:'input'};}const range=document.createRange();range.selectNodeContents(el);const sel=window.getSelection();if(!sel)return{text:'',length:0,kind:'range'};sel.removeAllRanges();sel.addRange(range);return{text:String(sel).slice(0,4000),length:String(sel).length,kind:'range'};",{sessionId});}catch{return null;}}

async function startPointerRecorder(M,id,sessionId){try{await M.send(id,"Runtime.evaluate",{expression:POINTER_RECORDER_START,returnByValue:true},{sessionId});}catch{}}
async function readPointerEvents(M,id,sessionId){try{const r=await M.send(id,"Runtime.evaluate",{expression:POINTER_RECORDER_READ,returnByValue:true},{sessionId});const v=r?.result?.value;if(v?.ok&&Array.isArray(v.events))return v.events;}catch{}return null;}
function measuredPathMetrics(events,opts={}){const samples=pointerSamplesFromEvents(events);if(samples.length>=2){const out={source:"page",samples:samples.length,...pathKinematics(samples),sigmaLognormal:sigmaLognormalFit(samples)};if(opts.corridorWidth||opts.model==="steering")out.steeringLaw=steeringLawMetrics(samples,{corridorWidth:opts.corridorWidth??24});return out;}return{source:"plan",samples:samples?.length??0,reason:"no_page_pointer_events"};}

TOOLS.set("hover",async(args)=>{
  const id=await o(args);Y(id);
  const human=bool(args.human,false);
  const dwellMs=clamp(num(args.dwellMs,0),0,60000);
  const leaveAfter=bool(args.leaveAfter,false);
  const wantIntent=human&&(bool(args.hoverIntent,false)||args.intentMs!==undefined);
  let cx=args.x;let cy=args.y;let entry=null;let box=null;let sessionId=null;let probe=null;
  if(V(args)){const t=await W(args,id);entry=t.entry;box=t.box;sessionId=t.sessionId;if(human||dwellMs>0||leaveAfter)probe=await guardTarget(M,id,entry,sessionId,args);const pt=pickTargetPoint(box);cx=pt.x;cy=pt.y;}
  if(typeof cx!=="number"||typeof cy!=="number"){throw te(E.BAD_ARGS,"Can ref/x/y");}
  await startPointerRecorder(M,id,sessionId);
  let intent=null;
  if(wantIntent){const approach={x:Math.max(1,Math.round(cx-24)),y:Math.round(cy)};await movePointer(M,id,approach,{human:true,windMouse:bool(args.windMouse,true),model:args.model,corridorWidth:args.corridorWidth,corner:args.corner,jitter:args.jitter,sessionId,sleep});const enterAt=Date.now();await pageSleep(M,id,Math.max(0,Math.min(2000,num(args.intentMs,120))),{sessionId});intent={intentMs:hoverIntentMs({enterAt,commitAt:Date.now()}),approach};}
  const moved=await movePointer(M,id,{x:cx,y:cy},{human,windMouse:bool(args.windMouse,true),model:args.model,corridorWidth:args.corridorWidth,corner:args.corner,jitter:args.jitter,steps:args.steps,durationMs:args.durationMs,sessionId,sleep});
  await M.send(id,"Input.dispatchMouseEvent",{type:"mouseMoved",x:cx,y:cy,button:"none",buttons:0,pointerType:"mouse"},{sessionId});
  const transitEvents=await readPointerEvents(M,id,sessionId);
  const pointerMetrics=measuredPathMetrics(transitEvents,{corridorWidth:args.corridorWidth,model:args.model});
  let dwellActual=0,jitter=null;
  if(dwellMs>0){
    const t0=Date.now();
    const doJitter=human&&dwellMs>=80&&bool(args.hoverJitter,true);
    if(doJitter){
      await startPointerRecorder(M,id,sessionId);
      const n=clamp(Math.round(dwellMs/40),3,10),amp=Math.min(3,Math.max(0.8,num(args.jitterAmplitude,1.6))),dirs=[1,-1,1,-1,1,-1,1,-1,1,-1];
      for(let i=0;i<n;i++){const dx=Math.round(dirs[i%dirs.length]*amp*(0.6+0.4*((i%3)/2)));await M.send(id,"Input.dispatchMouseEvent",{type:"mouseMoved",x:cx+dx,y:cy+((i%2)?1:0),buttons:0,pointerType:"mouse"},{sessionId});await pageSleep(M,id,Math.max(12,Math.round(dwellMs/(n+1))),{sessionId});}
      const jitterEvents=await readPointerEvents(M,id,sessionId);
      const samples=pointerSamplesFromEvents(jitterEvents);
      jitter=samples.length>=2?{source:"page",samples:samples.length,...hoverJitter(samples)}:{source:"plan",samples:0,reason:"no_page_pointer_events",plannedPoints:n};
    }
    const spent=Date.now()-t0;
    if(spent<dwellMs)await pageSleep(M,id,dwellMs-spent,{sessionId});
    dwellActual=Math.max(0,Date.now()-t0);
  }
  let left=null;if(leaveAfter)left=await leaveTarget(M,id,{entry,box,sessionId,human,sleep,leaveTo:args.leaveTo,leaveBlur:bool(args.leaveBlur,false)});
  const label=entry?targetLabel(entry):`(${Math.round(moved.to.x)},${Math.round(moved.to.y)})`;
  return{text:`Hover ${label}${dwellActual?` dwell ${dwellActual}ms`:""}${left?` -> out (${left.to.x},${left.to.y})`:""}`,data:{tabId:id,ref:entry?.ref??null,frame:entry?.frame??null,x:moved.to.x,y:moved.to.y,...moved,dwellMs:dwellActual,leftAfter:left?{x:left.to.x,y:left.to.y,measuredMs:left.measuredMs,blurred:left.blurred}:null,actionability5:probe??null,metrics:{pointer:pointerMetrics,hoverJitter:jitter,hoverIntent:intent}}};
});

TOOLS.set("mouse_move",async(args)=>{const id=await o(args);Y(id);const human=bool(args.human,true);const from=getLastCursor(id);let entry=null;let box=null;let sessionId=null;let probe=null;let to=null;if(V(args)){const t=await W(args,id);entry=t.entry;box=t.box;sessionId=t.sessionId;probe=await guardTarget(M,id,entry,sessionId,args);to=pickTargetPoint(box);}else if(args.dx!==undefined||args.dy!==undefined){to={x:Math.round(from.x+num(args.dx,0)),y:Math.round(from.y+num(args.dy,0))};}else if(Number.isFinite(Number(args.x))&&Number.isFinite(Number(args.y))){to={x:Math.round(Number(args.x)),y:Math.round(Number(args.y))};}if(!to)throw te(E.BAD_ARGS,"mouse_move can 'x'/'y', 'dx'/'dy' hoac 'ref'/'selector'.",{hint:"Vi du: {x:400,y:300} | {dx:-120,dy:40} | {ref:'e12'}."});let hicksMs=0;if(human&&Number(args.choices)>1){hicksMs=hicksDecisionMs(args.choices);await pageSleep(M,id,hicksMs,{sessionId});}await startPointerRecorder(M,id,sessionId);const moved=await movePointer(M,id,to,{human,windMouse:bool(args.windMouse,true),model:args.model,corridorWidth:args.corridorWidth,corner:args.corner,jitter:args.jitter,steps:args.steps,durationMs:args.durationMs,sessionId,sleep});const events=await readPointerEvents(M,id,sessionId);const metrics=measuredPathMetrics(events,{corridorWidth:args.corridorWidth,model:args.model});if(hicksMs>0)metrics.hicksDecisionMs=hicksMs;const dx=moved.to.x-from.x;const dy=moved.to.y-from.y;return{text:`Move pointer -> (${moved.to.x},${moved.to.y}) [${moved.points} pts, ${moved.measuredMs}ms, via ${moved.via}]`,data:{tabId:id,ref:entry?.ref??null,frame:entry?.frame??null,x:moved.to.x,y:moved.to.y,...moved,dx:dx,dy:dy,distance:Math.round(Math.hypot(dx,dy)),metrics,actionability5:probe??null},};});

TOOLS.set("drag",async(args)=>{const id=await o(args);Y(id);const human=bool(args.human,true);const button=["left","right","middle"].includes(args.button)?args.button:"left";const buttons=button==="right"?2:button==="middle"?4:1;const modifiers=parseMods(args.modifiers,args);const holdMs=clamp(num(args.holdMs,human?40:0),0,10000);const fromSpec=args.from??(V(args)?{ref:args.ref,selector:args.selector,x:args.x,y:args.y}:(args.x!==undefined&&args.y!==undefined?{x:args.x,y:args.y}:null));const toSpec=args.to??(args.toX!==undefined||args.toY!==undefined?{x:args.toX,y:args.toY}:null);if(!fromSpec)throw te(E.BAD_ARGS,"drag can 'from': {ref|selector|x,y}.",{hint:"Vi du: {from:{ref:'e12'},to:{ref:'e34'}}."});if(!toSpec)throw te(E.BAD_ARGS,"drag can 'to': {ref|selector|x,y}.",{hint:"Vi du: {from:{x:100,y:100},to:{x:400,y:300}}."});const from=await resolvePoint(M,id,fromSpec,args);const to=await resolvePoint(M,id,toSpec,args);const fromPoint={x:Math.round(from.x),y:Math.round(from.y)};const toPoint={x:Math.round(to.x),y:Math.round(to.y)};const steps=args.steps===undefined?undefined:Math.max(4,num(args.steps,4));const path=fitPathDuration(buildHumanPath(fromPoint,toPoint,{windMouse:bool(args.windMouse,true),model:args.model,steps,jitter:human?args.jitter:0}),human?args.durationMs:0);while(path.length<4){const last=path.at(-1)??{x:toPoint.x,y:toPoint.y,dtMs:1};path.push({x:last.x,y:last.y,dtMs:last.dtMs||1});}if(!human)for(const q of path)q.dtMs=0;const fromSession=from.sessionId??null;const toSession=to.sessionId??null;if(fromSession!==toSession)throw te(E.UNSUPPORTED,"drag khong ho tro keo qua 2 frame/OOPIF session.",{details:{fromSession,toSession,from:fromPoint,to:toPoint},hint:"Chia drag thanh 2 buoc trong cung mot frame, hoac dung drag_and_drop (DOM) cho cross-frame."});const sessionId=fromSession??null;const startedAt=Date.now();const played=await runFencedDrag(id,{sessionId,fromPoint,toPoint,button,buttons,modifiers,holdMs,path,targets:[from,to]});const measuredMs=Math.max(0,Date.now()-startedAt);return{text:`Drag ${from.entry?targetLabel(from.entry):`(${fromPoint.x},${fromPoint.y})`} -> ${to.entry?targetLabel(to.entry):`(${toPoint.x},${toPoint.y})`} [${played.points} pts, ${measuredMs}ms]`,data:{tabId:id,from:{x:fromPoint.x,y:fromPoint.y,ref:from.entry?.ref??null,frame:from.entry?.frame??null},to:{x:toPoint.x,y:toPoint.y,ref:to.entry?.ref??null,frame:to.entry?.frame??null},via:"cdp",fallbackReason:null,button,buttons,modifiers,holdMs,human,points:played.points,intendedMs:played.intendedMs+holdMs,measuredMs,durationMs:measuredMs,minDtMs:played.minDtMs,maxDtMs:played.maxDtMs},};});

// In-page resize handle/splitter. The handle is grabbed with a trusted
// pointer press, dragged along a measured path, then released. The page's
// element box is re-measured afterwards: a box delta of at least 20px in the
// requested direction is the only pass signal. An ignored handle throws
// E_ASSERTION_FAILED with the measured delta; nothing is faked.
TOOLS.set("drag_handle",async(args)=>{
  const id=await o(args);Y(id);
  if(!V(args))throw te(E.BAD_ARGS,"drag_handle can 'ref' hoac 'selector' cua vung resize de do box.",{hint:"Vi du: {ref:'e12',deltaX:60,deltaY:40} | {selector:'.splitter',deltaX:-80}."});
  const wantX=num(args.deltaX??args.dx,0),wantY=num(args.deltaY??args.dy,0);
  const minDelta=Math.max(20,num(args.minDelta,20));
  if(Math.abs(wantX)<minDelta&&Math.abs(wantY)<minDelta)throw te(E.BAD_ARGS,`drag_handle can |deltaX| hoac |deltaY| >= ${minDelta}px.`,{details:{deltaX:wantX,deltaY:wantY,minDelta},hint:"Khong co cua so resize nao duoi 20px theo yeu cau; tang delta."});
  const human=bool(args.human,true);
  const t=await W(args,id);const entry=t.entry;const before=t.box;const sessionId=t.sessionId;
  let handle,hp=null;
  if(args.handle&&(args.handle.ref!==undefined||args.handle.selector!==undefined||args.handle.element_index!==undefined)){hp=await resolvePoint(M,id,args.handle,args,sessionId);handle={x:Math.round(hp.x),y:Math.round(hp.y)};}
  else if(args.handle&&Number.isFinite(Number(args.handle.x))&&Number.isFinite(Number(args.handle.y)))handle={x:Math.round(Number(args.handle.x)),y:Math.round(Number(args.handle.y))};
  else handle={x:Math.round(before.x+Math.max(2,before.w-4)),y:Math.round(before.y+Math.max(2,before.h-4))};
  const targets=hp?[t,hp]:[t];
  for(const tg of targets)checkTarget(id,tg);
  await movePointer(M,id,handle,{human,windMouse:false,sessionId,sleep,durationMs:num(args.approachMs,80)});
  const to={x:Math.round(handle.x+wantX),y:Math.round(handle.y+wantY)};
  const path=fitPathDuration(buildHumanPath(handle,to,{windMouse:false,steps:Math.max(6,num(args.steps,10)),jitter:0}),human?num(args.durationMs,240):0);
  if(!human)for(const q of path)q.dtMs=0;
  const startedAt=Date.now();
  const played=await runFencedDrag(id,{sessionId,fromPoint:handle,toPoint:to,button:"left",buttons:1,modifiers:0,holdMs:0,path,targets});
  await pageSleep(M,id,30,{sessionId});
  for(const tg of targets)checkTarget(id,tg);
  const after=entry?.backendNodeId?await dom.getViewportBox(M,id,entry.backendNodeId,{scroll:false,sessionId}):null;
  if(!after)throw te(E.ASSERTION_FAILED,`Khong do lai duoc box ${targetLabel(entry)} sau khi keo handle.`,{details:{ref:entry.ref,handle,via:"cdp"},hint:"Element co the da bi go khoi DOM; snapshot lai roi thu lai."});
  const deltaX=Math.round(after.w-before.w),deltaY=Math.round(after.h-before.h);
  const check=(want,got,axis)=>{if(Math.abs(want)<minDelta)return;if(Math.sign(got)!==Math.sign(want)||Math.abs(got)<minDelta)throw te(E.ASSERTION_FAILED,`Resize ${axis} khong duoc ap dung: yeu cau ${want}px, page doi ${got}px.`,{details:{ref:entry.ref,reason:"box_delta_too_small",axis,requested:want,applied:{deltaX,deltaY},before:{w:Math.round(before.w),h:Math.round(before.h)},after:{w:Math.round(after.w),h:Math.round(after.h)},handle,via:"cdp"},hint:"Dat handle dung vao goc resize/splitter cua page roi thu lai; khong bao thanh cong gia."});};
  check(wantX,deltaX,"width");check(wantY,deltaY,"height");
  return{text:`Resize ${targetLabel(entry)} ${Math.round(before.w)}x${Math.round(before.h)} -> ${Math.round(after.w)}x${Math.round(after.h)} (d ${deltaX},${deltaY}px)`,data:{tabId:id,ref:entry.ref,frame:entry.frame??null,via:"cdp",fallbackReason:null,handle,requested:{deltaX:wantX,deltaY:wantY,minDelta},applied:{deltaX,deltaY,before:{w:Math.round(before.w),h:Math.round(before.h)},after:{w:Math.round(after.w),h:Math.round(after.h)}},points:played.points,measuredMs:Date.now()-startedAt,human}};
});

// Exit intent: only the browser can emit mouseleave. The tool installs passive
// page listeners, moves the real pointer across the top edge and out of the
// viewport (y<0), then requires a native mouseleave/mouseout with
// relatedTarget=null. No MouseEvent is synthesized on the page.
const EXIT_INTENT_INSTALL=`/*oc-exit-intent-install*/ (()=>{if(!window.__occExitIntent){const events=[];const record=(e)=>{const rt=e.relatedTarget;events.push({type:e.type,relatedTarget:rt?{tag:rt.tagName||null,id:rt.id||null}:null,relatedTargetNull:rt===null||rt===undefined,clientX:Math.round(Number(e.clientX)||0),clientY:Math.round(Number(e.clientY)||0),isTrusted:Boolean(e.isTrusted),at:Date.now()});if(events.length>24)events.shift();};document.addEventListener('mouseout',record,true);document.addEventListener('mouseleave',record,true);window.__occExitIntent={events,installedAt:Date.now()};}window.__occExitIntent.events.length=0;return{installed:true};})()`;
const EXIT_INTENT_READ=`/*oc-exit-intent-read*/ (()=>{const s=window.__occExitIntent;if(!s)return{installed:false,events:[],popup:null};const visible=(el)=>{if(!el||!el.getBoundingClientRect)return false;const r=el.getBoundingClientRect();if(r.width<=0||r.height<=0)return false;const cs=getComputedStyle(el);return cs.visibility!=='hidden'&&cs.display!=='none'&&cs.opacity!=='0';};const nodes=[...document.querySelectorAll('[role="dialog"],[aria-modal="true"],dialog')].filter(visible);const popup=nodes.length?{tag:nodes[0].tagName||null,role:nodes[0].getAttribute?nodes[0].getAttribute('role'):null}:null;return{installed:true,events:s.events.slice(-12),popup};})()`;
TOOLS.set("exit_intent",async(args)=>{
  const id=await o(args);Y(id);
  const sessionId=args.frame?(M.frameSession?.(id,args.frame)?.sessionId??null):null;
  const vp=await viewportSize(M,id,sessionId);
  const from=getLastCursor(id);
  const x=Math.round(clamp(num(args.x,from.x>0?from.x:Math.round(vp.w/2)),1,vp.w-1));
  const overshoot=Math.max(4,num(args.overshoot,8));
  try{await M.send(id,"Runtime.evaluate",{expression:EXIT_INTENT_INSTALL,returnByValue:true},{sessionId});}catch(e){throw te(E.UNSUPPORTED,`Khong cai duoc listener mouseleave tren page: ${e?.message??e}`,{details:{via:"cdp",stage:"install",frame:args.frame??null},hint:"Kiem tra Runtime.evaluate con hoat dong tren tab nay."});}
  const steps=[{x,y:Math.round(clamp(num(args.startY,Math.round(vp.h*0.35)),1,vp.h-1))},{x,y:0},{x,y:-overshoot}];
  let dispatched=null;
  try{
    for(const p of steps){await M.send(id,"Input.dispatchMouseEvent",{type:"mouseMoved",x:p.x,y:p.y,button:"none",buttons:0,pointerType:"mouse"},{sessionId});dispatched=p;setLastCursor(id,p);await sleep(20);}
  }catch(e){throw te(E.UNSUPPORTED,`Browser/CDP tu choi pointer ra ngoai viewport (y<0): ${e?.message??e}`,{details:{via:"cdp",reason:"negative_pointer_rejected",attempt:dispatched,frame:args.frame??null},hint:"Dat Chrome o headed mode; exit-intent can pointer that su roi khoi viewport."});}
  const timeout=Math.min(3000,Math.max(60,num(args.timeoutMs,600)));
  const deadline=Date.now()+timeout;
  let observed=null;
  for(;;){
    observed=(await M.send(id,"Runtime.evaluate",{expression:EXIT_INTENT_READ,returnByValue:true},{sessionId}))?.result?.value??null;
    const events=Array.isArray(observed?.events)?observed.events:[];
    if(events.some((e)=>e.relatedTargetNull&&(e.type==="mouseleave"||e.type==="mouseout")))break;
    if(Date.now()>=deadline)break;
    await pageSleep(M,id,60,{sessionId});
  }
  const events=Array.isArray(observed?.events)?observed.events:[];
  const mouseleave=events.filter((e)=>e.relatedTargetNull&&(e.type==="mouseleave"||e.type==="mouseout")).at(-1)??null;
  if(!mouseleave)throw te(E.ASSERTION_FAILED,"Khong quan sat duoc mouseleave native (relatedTarget=null) sau khi dua pointer ra ngoai viewport.",{details:{reason:"no_native_mouseleave",via:"cdp",dispatched,events,popup:observed?.popup??null,installed:observed?.installed??false,frame:args.frame??null},hint:"Kiem tra overlay/iframe giu pointer hoac CDP da clamp toa do; khong dispatch MouseEvent gia."});
  const popup=observed?.popup??null;
  if(bool(args.expectPopup,false)&&!popup)throw te(E.ASSERTION_FAILED,"exit_intent thay mouseleave nhung khong thay popup nao.",{details:{reason:"popup_not_observed",via:"cdp",mouseleave,events},hint:"Tang timeoutMs hoac bo expectPopup neu page khong co popup."});
  return{text:`Exit intent: ${mouseleave.type} relatedTarget=null at (${mouseleave.clientX},${mouseleave.clientY})${popup?" + popup":""}`,data:{tabId:id,frame:args.frame??null,via:"cdp",fallbackReason:null,dispatched,observed:{mouseleave,events,popup},expectPopup:bool(args.expectPopup,false)}};
});

TOOLS.set("select_text",async(args)=>{
  const id=await o(args);Y(id);
  if(!V(args))throw te(E.BAD_ARGS,"select_text can 'ref' hoac 'selector'.",{hint:"Vi du: {ref:'e12',query:'quan trọng',format:'bold'}."});
  const human=bool(args.human,true);
  const t=await W(args,id);const entry=t.entry;const box=t.box;const sessionId=t.sessionId;
  await guardTarget(M,id,entry,sessionId,args);
  const query=String(args.query??args.substring??args.match??"").trim();
  const hasRange=args.start!==undefined||args.end!==undefined||Boolean(query);
  let subSpan=null;
  if(hasRange&&entry?.backendNodeId){
    subSpan=await dom.runOnElement(M,id,entry.backendNodeId,substringSpanExpression({query,occurrence:args.occurrence,start:args.start,end:args.end,select:false}),{sessionId}).catch(()=>null);
    if(!subSpan?.found)throw te(E.ASSERTION_FAILED,`select_text: khong tim thay doan text "${query||`${args.start}..${args.end}`}" trong ${targetLabel(entry)}.`,{details:{ref:entry.ref??null,query:query||null,start:args.start??null,end:args.end??null},hint:"Kiem tra noi dung text hoac truyen start/end hop le."});
  }
  const explicitAnchor=args.anchor??args.startRef;const explicitFocus=args.focus??args.endRef;
  let anchor=explicitAnchor?await resolvePoint(M,id,explicitAnchor,args,sessionId):(subSpan?{x:subSpan.ax,y:subSpan.ay,sessionId}:null);
  let focus=explicitFocus?await resolvePoint(M,id,explicitFocus,args,sessionId):(subSpan?{x:subSpan.bx,y:subSpan.by,sessionId}:null);
  if(!anchor||!focus){const span=await textSpan(M,id,entry,box,sessionId);anchor=anchor??span.anchor;focus=focus??span.focus;}
  if((anchor.sessionId??null)!==(sessionId??null)||(focus.sessionId??null)!==(sessionId??null))throw te(E.UNSUPPORTED,"select_text khong ho tro anchor/focus khac frame voi element.",{details:{sessionId:sessionId??null,anchorSession:anchor.sessionId??null,focusSession:focus.sessionId??null},hint:"Dung anchor/focus trong cung frame voi element, hoac chon tung doan rieng."});
  const shiftClick=bool(args.shiftClick,false)||String(args.mode??"").toLowerCase()==="shift_click";
  const path=fitPathDuration(buildHumanPath(anchor,focus,{windMouse:false,model:args.model,steps:Math.max(6,num(args.steps,8)),jitter:human?0.6:0}),human?num(args.durationMs,180):0);
  if(!human)for(const q of path)q.dtMs=0;
  const startedAt=Date.now();
  let played;
  if(shiftClick){
    await M.send(id,"Input.dispatchMouseEvent",{type:"mousePressed",x:Math.round(anchor.x),y:Math.round(anchor.y),button:"left",buttons:1,clickCount:1},{sessionId});
    await M.send(id,"Input.dispatchMouseEvent",{type:"mouseReleased",x:Math.round(anchor.x),y:Math.round(anchor.y),button:"left",buttons:0,clickCount:1},{sessionId});
    played=await playPointerPath(M,id,path,{sessionId,buttons:0,sleep});
    await M.send(id,"Input.dispatchMouseEvent",{type:"mousePressed",x:Math.round(focus.x),y:Math.round(focus.y),button:"left",buttons:1,clickCount:1,modifiers:8},{sessionId});
    await M.send(id,"Input.dispatchMouseEvent",{type:"mouseReleased",x:Math.round(focus.x),y:Math.round(focus.y),button:"left",buttons:0,clickCount:1,modifiers:8},{sessionId});
  }else{
    await M.send(id,"Input.dispatchMouseEvent",{type:"mousePressed",x:Math.round(anchor.x),y:Math.round(anchor.y),button:"left",buttons:1,clickCount:1},{sessionId});
    played=await playPointerPath(M,id,path,{sessionId,buttons:1,button:"left",sleep});
    await M.send(id,"Input.dispatchMouseEvent",{type:"mouseReleased",x:Math.round(focus.x),y:Math.round(focus.y),button:"left",buttons:0,clickCount:1},{sessionId});
  }
  setLastCursor(id,{x:Math.round(focus.x),y:Math.round(focus.y)});
  let text=await readSelection(M,id,sessionId);let via="cdp";let fallbackReason=null;let kind=shiftClick?"shift_click":"selection";
  if(subSpan&&(!text||text.trim()!==String(subSpan.text).trim())){
    const selSub=await dom.runOnElement(M,id,entry.backendNodeId,substringSpanExpression({query,occurrence:args.occurrence,start:args.start,end:args.end,select:true}),{sessionId}).catch(()=>null);
    if(selSub?.text){text=String(selSub.text);kind=selSub.kind??"substring";if(!fallbackReason)fallbackReason=shiftClick?"shift_click_range_sync":"substring_range_sync";}
  }
  if(!text){const fb=await selectFallback(M,id,entry,sessionId);if(fb?.text){text=String(fb.text);kind=fb.kind??"range";via="dom";fallbackReason="drag_selection_empty";}}
  if(!text)throw te(E.ASSERTION_FAILED,`select_text: vung chon rong tren ${targetLabel(entry)}`,{details:{ref:entry.ref??null,frame:entry.frame??null,anchor:{x:Math.round(anchor.x),y:Math.round(anchor.y)},focus:{x:Math.round(focus.x),y:Math.round(focus.y)},points:played.points},hint:"Kiem tra element co text/editable khong, hoac truyen anchor/focus ro rang."});
  const formats=parseFormats(args);
  let formatted=null;
  if(formats.length&&entry?.backendNodeId){
    if(human)await pageSleep(M,id,clamp(num(args.hesitationMs,120),20,1000),{sessionId});
    const keyMap={bold:{key:"b",code:"KeyB",windowsVirtualKeyCode:66},italic:{key:"i",code:"KeyI",windowsVirtualKeyCode:73},underline:{key:"u",code:"KeyU",windowsVirtualKeyCode:85}};
    for(const f of formats){
      const k=keyMap[f];
      if(k){
        await M.send(id,"Input.dispatchKeyEvent",{type:"rawKeyDown",modifiers:2,...k},{sessionId}).catch(()=>{});
        await M.send(id,"Input.dispatchKeyEvent",{type:"keyUp",modifiers:2,...k},{sessionId}).catch(()=>{});
      }
    }
    const color=typeof args.highlight==="string"?args.highlight:(args.highlightColor??"#fff3a3");
    formatted=await dom.runOnElement(M,id,entry.backendNodeId,formatSelectionExpression(formats,{color}),{sessionId}).catch(()=>null);
    if(!formatted?.ok)throw te(E.ASSERTION_FAILED,`select_text: khong the dinh dang (${formats.join(",")}) tren ${targetLabel(entry)}.`,{details:{ref:entry.ref??null,formats,formatted}});
  }
  let draggedSelection=null;
  const dragSpec=args.dragTo??args.dragSelectedTo??null;
  if(dragSpec&&entry?.backendNodeId){
    const mid={x:subSpan?.mx??Math.round((anchor.x+focus.x)/2),y:subSpan?.my??Math.round((anchor.y+focus.y)/2)};
    const dst=await resolvePoint(M,id,dragSpec,args,sessionId);
    const dragPath=fitPathDuration(buildHumanPath(mid,{x:Math.round(dst.x),y:Math.round(dst.y)},{windMouse:true,steps:8,jitter:human?0.5:0}),human?160:0);
    await M.send(id,"Input.dispatchMouseEvent",{type:"mousePressed",x:mid.x,y:mid.y,button:"left",buttons:1,clickCount:1},{sessionId});
    await playPointerPath(M,id,dragPath,{sessionId,buttons:1,button:"left",sleep});
    await M.send(id,"Input.dispatchMouseEvent",{type:"mouseReleased",x:Math.round(dst.x),y:Math.round(dst.y),button:"left",buttons:0,clickCount:1},{sessionId});
    setLastCursor(id,{x:Math.round(dst.x),y:Math.round(dst.y)});
    const toSel=typeof dragSpec==="object"&&dragSpec.selector?dragSpec.selector:null;
    draggedSelection=await dom.runOnElement(M,id,entry.backendNodeId,dragSelectedTextExpression({toSelector:toSel,toX:dst.x,toY:dst.y}),{sessionId}).catch(()=>null);
    if(!draggedSelection?.moved)throw te(E.ASSERTION_FAILED,`select_text: khong keo tha duoc text da chon.`,{details:{ref:entry.ref??null,dragTo:dragSpec,draggedSelection}});
  }
  const measuredMs=Math.max(0,Date.now()-startedAt);
  const snippet=text.length>120?`${text.slice(0,120)}...`:text;
  return{text:`Select text ${targetLabel(entry)} (${text.length} chars${shiftClick?", shiftClick":""}${formatted?`, format=${formatted.applied.join("+")}`:""}${draggedSelection?", dragged":""}): "${snippet}"`,data:{tabId:id,ref:entry.ref??null,frame:entry.frame??null,via,fallbackReason,anchor:{x:Math.round(anchor.x),y:Math.round(anchor.y)},focus:{x:Math.round(focus.x),y:Math.round(focus.y)},length:text.length,truncated:text.length>=4000,text:snippet,kind,shiftClick,substring:subSpan?{start:subSpan.start,end:subSpan.end,lines:subSpan.lines}:null,formatted,draggedSelection,human,points:played.points,intendedMs:played.intendedMs,measuredMs,durationMs:measuredMs},};
});

TOOLS.set("mouse_out",async(args)=>{const id=await o(args);Y(id);const human=bool(args.human,true);let entry=null;let box=null;let sessionId=null;let at=null;if(V(args)){const t=await W(args,id);entry=t.entry;box=t.box;sessionId=t.sessionId;at={x:Math.round(t.box.cx),y:Math.round(t.box.cy)};}else{const x=num(args.x,NaN);const y=num(args.y,NaN);if(!Number.isFinite(x)||!Number.isFinite(y))throw te(E.BAD_ARGS,"mouse_out can 'ref'/'selector' hoac 'x'/'y'.",{hint:"Vi du: {ref:'e12'} | {x:400,y:300} | {ref:'e12',blur:true}."});at={x:Math.round(x),y:Math.round(y)};}const left=await leaveTarget(M,id,{entry,box,sessionId,human,sleep,leaveTo:args.leaveTo,leaveBlur:bool(args.blur,false)});return{text:`Mouse out ${entry?targetLabel(entry):`(${at.x},${at.y})`} -> (${left.to.x},${left.to.y})${left.blurred?" + blur":""}`,data:{tabId:id,ref:entry?.ref??null,frame:entry?.frame??null,via:left.via,fallbackReason:left.fallbackReason,from:at,x:left.to.x,y:left.to.y,human:left.human,points:left.points,intendedMs:left.intendedMs,measuredMs:left.measuredMs,durationMs:left.measuredMs,blurred:left.blurred},};});

const TOUCH_GESTURES=["tap","double_tap","long_press","swipe","pinch","rotate","drag","fling"];
const optNum=(v)=>Number.isFinite(Number(v))?Number(v):null;
TOOLS.set("touch",async(args)=>{
  const id=await o(args);Y(id);
  const gesture=String(args.gesture??"tap").toLowerCase().replace(/-/g,"_");
  if(!TOUCH_GESTURES.includes(gesture))throw te(E.BAD_ARGS,`touch gesture khong ho tro: ${gesture}`,{details:{gesture,supported:TOUCH_GESTURES},hint:"Dung tap|double_tap|long_press|swipe|pinch|rotate|drag|fling."});
  const frameSession=args.frame?(M.frameSession?.(id,args.frame)?.sessionId??null):null;
  if(args.frame&&!frameSession)throw te(E.UNSUPPORTED,`Frame ${args.frame} khong con de dispatch touch.`,{details:{tabId:id,frame:args.frame},hint:"Goi snapshot de lam moi frame alias roi thu lai; khong fallback sang DOM click."});
  const rx=optNum(args.x);const ry=optNum(args.y);
  const fromSpec=args.from??(V(args)?{ref:args.ref,selector:args.selector,frame:args.frame,element_index:args.element_index}:(rx!==null&&ry!==null?{x:rx,y:ry}:null));
  if(!fromSpec)throw te(E.BAD_ARGS,"touch can 'ref'/'selector' hoac 'x'+'y'.",{hint:"Vi du: {gesture:'tap',ref:'e12'} | {gesture:'swipe',x:300,y:500,toX:300,toY:200}."});
  const from=await resolvePoint(M,id,fromSpec,args,frameSession);
  const sessionId=from.sessionId??frameSession??null;
  let to=null;
  if(gesture==="drag"){
    let toSpec=args.to??null;
    if(!toSpec&&args.toRef!==undefined)toSpec={ref:args.toRef,frame:args.frame};
    if(!toSpec&&args.toSelector!==undefined)toSpec={selector:args.toSelector,frame:args.frame,element_index:args.element_index};
    if(!toSpec&&optNum(args.toX)!==null&&optNum(args.toY)!==null)toSpec={x:Number(args.toX),y:Number(args.toY)};
    if(!toSpec)throw te(E.BAD_ARGS,"touch drag can 'to': {ref|selector|x,y} hoac 'toX'+'toY'.",{hint:"Vi du: {gesture:'drag',from:{ref:'e12'},to:{ref:'e34'}}."});
    to=await resolvePoint(M,id,toSpec,args,sessionId);
    if((to.sessionId??null)!==(from.sessionId??null))throw te(E.UNSUPPORTED,"touch drag khong ho tro keo qua 2 frame/OOPIF session.",{details:{fromSession:from.sessionId??null,toSession:to.sessionId??null},hint:"Chia drag thanh 2 buoc trong cung mot frame."});
  }else if(gesture==="swipe"||gesture==="fling"){
    const dx=optNum(args.deltaX);const dy=optNum(args.deltaY);
    const tx=optNum(args.toX)??(from.x+(dx??0));
    const ty=optNum(args.toY)??(from.y+(dy??-Math.max(24,num(args.distance,260))));
    to={x:tx,y:ty,sessionId:from.sessionId??null,entry:null,box:null};
  }
  const res=await dispatchTouchGesture(M,id,gesture,{
    x:from.x,y:from.y,toX:to?.x,toY:to?.y,
    angle:args.angle??args.deltaAngle,radius:args.radius,
    scale:num(args.scale,1.5),steps:args.steps===undefined?undefined:num(args.steps,10),
    holdMs:num(args.holdMs,550),
    pressure:args.pressure,force:args.force,radiusX:args.radiusX,radiusY:args.radiusY,
    rotationAngle:args.rotationAngle,twist:args.twist,tiltX:args.tiltX,tiltY:args.tiltY,
    handedness:args.handedness,coupleMotion:bool(args.coupleMotion,false),
    sessionId,sleep,touchEmulation:args.touchEmulation!==false,frame:args.frame??null,
  });
  const label=from.entry?.ref?targetLabel(from.entry):`(${Math.round(from.x)},${Math.round(from.y)})`;
  return{text:`Touch ${res.gesture} ${label}${res.to?` -> (${res.to.x},${res.to.y})`:""} [${res.frames} frames, ${res.moves} moves, ${res.durationMs}ms, via touch]`,data:{tabId:id,ref:from.entry?.ref??null,frame:from.entry?.frame??args.frame??null,...res},};
});

// Canonical drag-and-drop name for the A4 contract. HTML5 DnD is dispatched as
// a real DragEvent/DataTransfer chain on the page (via:"dom"); the browser only
// accepts it when dragover/drop preventDefault, and that acceptance is the
// observed evidence. `html5:false` is the documented alias of the trusted mouse
// `drag` tool (via:"cdp") for pages that only implement pointer dragging.
TOOLS.set("drag_and_drop",async(args)=>{
  const id=await o(args);Y(id);
  const html5=bool(args.html5,true);
  const src=args.from??(V(args)?{ref:args.ref,selector:args.selector,frame:args.frame,element_index:args.element_index}:(args.x!==undefined&&args.y!==undefined?{x:args.x,y:args.y}:null));
  const dst=args.to??(args.dragTo!==undefined?{ref:args.dragTo,frame:args.frame}:args.dropSelector!==undefined?{selector:args.dropSelector,frame:args.frame}:(args.toX!==undefined&&args.toY!==undefined?{x:args.toX,y:args.toY}:null));
  if(!src)throw te(E.BAD_ARGS,"drag_and_drop can 'from' (hoac ref/selector/x,y).",{hint:"Vi du: {ref:'e12',dragTo:'e34'}."});
  if(!dst)throw te(E.BAD_ARGS,"drag_and_drop can 'to' (hoac dragTo/dropSelector/toX,toY).",{hint:"Vi du: {ref:'e12',dragTo:'e34'}."});
  if(html5){
    const from=await resolvePoint(M,id,src,args);
    const to=await resolvePoint(M,id,dst,args);
    checkTarget(id,from);
    checkTarget(id,to);
    if(from.entry?.backendNodeId&&to.entry?.backendNodeId){
      const res=await dom.dragDropBetween(M,id,from.entry.backendNodeId,to.entry.backendNodeId,{sessionId:from.sessionId,text:args.text??args.value??""});
      const label=(entry)=>entry.ref?targetLabel(entry):`e${entry.backendNodeId}`;
      if(!res?.accepted)throw te(E.UNSUPPORTED,`Page khong nhan HTML5 drop ${label(from.entry)} -> ${label(to.entry)} (dragover/drop khong preventDefault).`,{details:{source:label(from.entry),target:label(to.entry),stage:"dragover",events:res?.events??null,via:"dom"},hint:"Neu trang chi ho tro pointer drag, goi lai voi html5:false (alias cua drag)."});
      return{text:`Drag-and-drop (HTML5) ${label(from.entry)} -> ${label(to.entry)} [drop duoc chap nhan]`,data:{tabId:id,via:"dom",fallbackReason:null,aliasOf:null,source:{ref:from.entry.ref??null,frame:from.entry.frame??null},target:{ref:to.entry.ref??null,frame:to.entry.frame??null},applied:{accepted:true,dragstart:Boolean(res.events?.dragstart),dragover:Boolean(res.events?.dragover),drop:Boolean(res.events?.drop),draggable:Boolean(res.draggable),targetDraggable:Boolean(res.targetDraggable),dataTypes:res.dataTypes??[]}}};
    }
    // Coordinates cannot prove HTML5 semantics; fall through to the mouse alias
    // and declare the reason instead of pretending DnD was proven.
    const base=await TOOLS.get("drag")({...args,from:src,to:dst});
    return{text:base.text,data:{...base.data,applied:{moved:true},aliasOf:"drag",fallbackReason:"html5_needs_element_endpoints"}};
  }
  const base=await TOOLS.get("drag")({...args,from:src,to:dst});
  return{text:base.text,data:{...base.data,applied:{moved:true},aliasOf:"drag",fallbackReason:null}};
});

// Caret placement: measure the Range rect for a character offset, click that
// exact point with trusted mouse input, then read selectionStart back. A miss is
// E_ASSERTION_FAILED; the tool never claims the caret moved without the page.
TOOLS.set("place_caret",async(args)=>{
  const id=await o(args);Y(id);
  if(!V(args))throw te(E.BAD_ARGS,"place_caret can 'ref' hoac 'selector' cua o text/contenteditable.",{hint:"Vi du: {ref:'e12',offset:5}."});
  const t=await W(args,id);const entry=t.entry;const box=t.box;const sessionId=t.sessionId;
  await guardTarget(M,id,entry,sessionId,args);
  const offset=Math.max(0,num(args.offset,0));
  const rect=await dom.runOnElement(M,id,entry.backendNodeId,caretRectExpression(offset),{sessionId});
  if(!rect?.found)throw te(E.NOT_INTERACTIVE,`Khong do duoc caret rect tai offset ${offset}.`,{details:{ref:entry.ref,offset},hint:"Element can co text node; dung select_text de chon ca vung."});
  const x=clamp(rect.x,box.x+1,box.x+Math.max(1,box.w)-1),y=clamp(rect.y,box.y+1,box.y+Math.max(1,box.h)-1);
  const moved=await movePointer(M,id,{x,y},{human:bool(args.human,true),windMouse:true,sessionId,sleep});
  await M.send(id,"Input.dispatchMouseEvent",{type:"mousePressed",x,y,button:"left",buttons:1,clickCount:1},{sessionId});
  await M.send(id,"Input.dispatchMouseEvent",{type:"mouseReleased",x,y,button:"left",buttons:0,clickCount:1},{sessionId});
  setLastCursor(id,{x,y});
  const state=await dom.runOnElement(M,id,entry.backendNodeId,ELEMENT_SELECTION_EXPRESSION,{sessionId});
  const applied=state?.selectionStart===undefined?null:state.selectionStart;
  if(applied!==null&&applied!==offset)throw te(E.ASSERTION_FAILED,`Caret ${targetLabel(entry)} dat offset ${offset} nhung page bao ${applied}.`,{details:{ref:entry.ref,expected:offset,applied,rect:{x,y},via:"cdp"},hint:"Kiem tra font/scale hoac dung select_text."});
  if(applied===null&&!state?.focused)throw te(E.ASSERTION_FAILED,`Click caret khong focus ${targetLabel(entry)}.`,{details:{ref:entry.ref,offset,observed:state,via:"cdp"}});
  return{text:`Caret ${targetLabel(entry)} @${offset} at (${x},${y})`,data:{tabId:id,ref:entry.ref,frame:entry.frame??null,via:"cdp",fallbackReason:null,offset,applied,observed:state,rect:{x,y,height:rect.height},human:moved.human,points:moved.points,measuredMs:moved.measuredMs}};
});

// Rubber-band/marquee selection over page content. The page selection is the
// only pass signal; an empty selection throws.
TOOLS.set("marquee",async(args)=>{
  const id=await o(args);Y(id);
  const from={x:Math.round(num(args.from?.x,num(args.x1,0))),y:Math.round(num(args.from?.y,num(args.y1,0)))};
  const to={x:Math.round(num(args.to?.x,num(args.x2,from.x+300))),y:Math.round(num(args.to?.y,num(args.y2,from.y+160)))};
  if(Math.abs(to.x-from.x)<20&&Math.abs(to.y-from.y)<20)throw te(E.BAD_ARGS,"marquee can 'from'/'to' (hoac x1,y1,x2,y2) cach nhau >= 20px.",{details:{from,to}});
  const sessionId=args.frame?(M.frameSession?.(id,args.frame)?.sessionId??null):null;
  const path=fitPathDuration(buildHumanPath(from,to,{windMouse:false,steps:Math.max(8,num(args.steps,16)),jitter:0.4}),num(args.durationMs,260));
  const startedAt=Date.now();
  await M.send(id,"Input.dispatchMouseEvent",{type:"mousePressed",x:from.x,y:from.y,button:"left",buttons:1,clickCount:1},{sessionId});
  const played=await playPointerPath(M,id,path,{sessionId,buttons:1,button:"left",sleep});
  await M.send(id,"Input.dispatchMouseEvent",{type:"mouseReleased",x:to.x,y:to.y,button:"left",buttons:0,clickCount:1},{sessionId});
  setLastCursor(id,to);
  const sel=(await M.send(id,"Runtime.evaluate",{expression:DOCUMENT_SELECTION_EXPRESSION,returnByValue:true},{sessionId}))?.result?.value;
  if(!sel||Number(sel.length)<=0)throw te(E.ASSERTION_FAILED,"Marquee khong chon duoc text nao.",{details:{from,to,points:played.points,observed:sel??null,via:"cdp"},hint:"Bat dau tu vung trong (khong tren control) va keo qua text."});
  return{text:`Marquee ${sel.length} chars from (${from.x},${from.y}) -> (${to.x},${to.y})`,data:{tabId:id,frame:args.frame??null,via:"cdp",fallbackReason:null,from,to,applied:{selected:true,length:sel.length},observed:sel,points:played.points,measuredMs:Date.now()-startedAt}};
});

TOOLS.set("stroke_path",async(args={})=>{
  const id=await o(args);Y(id);
  let sessionId=args.frame?(M.frameSession?.(id,args.frame)?.sessionId??null):null;
  if(args.frame&&!sessionId)throw te(E.REF_NOT_FOUND,`Frame ${args.frame} detached`,{details:{tabId:id,frame:args.frame}});
  const pace=String(args.pace??"ai_turbo").toLowerCase().replace(/-/g,"_");
  const style=String(args.style??"lineart").toLowerCase().replace(/-/g,"_");
  const requestedPointerMode=String(args.pointerMode??args.pointerType??"pen").toLowerCase();
  if(!Object.hasOwn(STROKE_PACE_PROFILES,pace))throw te(E.BAD_ARGS,`pace khong ho tro: ${pace}`,{details:{supported:Object.keys(STROKE_PACE_PROFILES)}});
  if(!Object.hasOwn(STROKE_STYLE_PRESETS,style))throw te(E.BAD_ARGS,`style khong ho tro: ${style}`,{details:{supported:Object.keys(STROKE_STYLE_PRESETS)}});
  if(!POINTER_MODES.includes(requestedPointerMode))throw te(E.BAD_ARGS,`pointerMode khong ho tro: ${requestedPointerMode}`,{details:{supported:POINTER_MODES}});

  let canvasRect=args.canvasRect??null;
  const needCanvas=Boolean(args.normalized||args.autoCanvas||args.clampToBounds===true);
  let hint=getCanvasHint(id,args.frame??null);
  if(!canvasRect&&(needCanvas||(requestedPointerMode==="auto"&&!hint))){
    if(!hint?.drawBounds){
      const inspected=await inspectCanvases(M,id,{frame:args.frame??null,sessionId,allFrames:!args.frame,selector:args.selector?String(args.selector):null,probeInk:Boolean(args.autoProbe),sleep});
      hint=inspected?.primary?{...getCanvasHint(id,inspected.primary.frame),frame:inspected.primary.frame,sessionId:inspected.primary.sessionId,drawBounds:inspected.primary.drawBounds,recommendedPointerMode:inspected.recommendedPointerMode}:null;
    }
    if(needCanvas&&!hint?.drawBounds){
      throw te(E.NOT_INTERACTIVE,"Khong tim thay canvas ve kha dung tren tab de map/clamp toa do.",{details:{tabId:id,frame:args.frame??null},hint:"Goi canvas_inspect hoac truyen canvasRect:{x,y,width,height} tuong minh."});
    }
    if(hint?.drawBounds){
      canvasRect=hint.drawBounds;
      if(!args.frame&&hint.sessionId)sessionId=hint.sessionId;
    }
  }
  const pointerMode=requestedPointerMode==="auto"?(hint?.recommendedPointerMode??"pen"):requestedPointerMode;

  let plan;
  try{
    plan=buildBatchStrokePlan({...args,pace,style,pointerMode,canvasRect},{from:getLastCursor(id)});
  }catch(e){
    throw te(E.BAD_ARGS,e?.message??String(e),{hint:"Truyen 'points' ([[x,y],...]) hoac 'strokes' ([{points,style,pressure,...}]) hoac 'bezier'."});
  }
  const res=await playStrokeBatch(M,id,plan,{sessionId,modifiers:parseMods(args.modifiers,args),sleep,checkStopped:args.checkStopped!==false});
  return{
    text:`Stroke path [${pace}/${style}/${pointerMode}]: ${res.strokesCompleted}/${res.strokesTotal} strokes, ${res.pointsDispatched} pts${res.stopped?" [STOPPED]":""} (${res.measuredMs}ms)`,
    data:{tabId:id,frame:args.frame??hint?.frame??null,style,pointerMode,normalized:Boolean(args.normalized),canvasRect,...res},
  };
});
}
