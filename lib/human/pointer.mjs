import{sleep as defaultSleep}from"../util.js";import{pageSleep}from"./timer.mjs";const k=new Map(),o=64;function e(v,lo,hi){return Math.min(hi,Math.max(lo,v));}
export function minJerk(t){const u=e(Number(t)||0,0,1);return u*u*u*(10+u*(-15+6*u));}
export function fittsDurationMs(distancePx,targetWidthPx,{a=75,b=85,minMs=90,maxMs=680}={}){return Math.round(e(a+b*Math.log2(1+Math.max(0,Number(distancePx)||0)/Math.max(8,Number(targetWidthPx)||24)),minMs,maxMs));}
export function pickTargetPoint(box={},{rng=Math.random,marginRatio=0.2}={}){const x=Number(box.x)||0,y=Number(box.y)||0,w=Math.max(0,Number(box.w??box.width)||0),h=Math.max(0,Number(box.h??box.height)||0),cx=Number.isFinite(Number(box.cx))?Number(box.cx):x+w/2,cy=Number.isFinite(Number(box.cy))?Number(box.cy):y+h/2;if(w<=4||h<=4)return{x:Math.round(cx),y:Math.round(cy)};const mr=e(Number(marginRatio)||0.2,0.05,0.45),C=Math.max(1,w*(0.5-mr)),D=Math.max(1,h*(0.5-mr));return{x:Math.round(e(x+w/2+(rng()+rng()-1)*C,x+w*mr,x+w*(1-mr))),y:Math.round(e(y+h/2+(rng()+rng()-1)*D,y+h*mr,y+h*(1-mr)))};}
function annotatePath(from,path,phase="ballistic"){let px=Number(from?.x)||0,py=Number(from?.y)||0;for(const q of path){q.movementX=q.x-px;q.movementY=q.y-py;if(!q.phase)q.phase=phase;px=q.x;py=q.y;}return path;}
export function buildWindMousePath(from,to,{steps,rng=Math.random,targetWidth=28,skew=0.8,windSigma=1.6,homing}={}){const x0=Number(from?.x)||0,y0=Number(from?.y)||0,x3=Number(to?.x)||0,y3=Number(to?.y)||0,dx=x3-x0,dy=y3-y0,dist=Math.hypot(dx,dy);if(dist<1)return annotatePath(from,[{x:Math.round(x3),y:Math.round(y3),dtMs:8}]);const ax=dx/dist,ay=dy/dist,nx=-ay,ny=ax,tw=Math.max(8,Number(targetWidth)||28),n=e(Number(steps)||Math.ceil(dist/14),10,60),total=fittsDurationMs(dist,tw),dtBase=Math.max(5,total/n),needHoming=homing??(dist>140||tw<36),errMag=needHoming?Math.min(0.06*dist,Math.max(3,tw*0.45))*(0.4+0.6*rng()):0,r=rng(),ang=r<0.7?(rng()<0.5?0:Math.PI):(rng()<0.5?1:-1)*Math.PI/2,ex=x3+(ax*Math.cos(ang)-ay*Math.sin(ang))*errMag,ey=y3+(ax*Math.sin(ang)+ay*Math.cos(ang))*errMag,k1=(rng()-0.5)*0.3*dist,k2=(rng()-0.5)*0.26*dist,p1x=x0+(ex-x0)*0.3+nx*k1,p1y=y0+(ey-y0)*0.3+ny*k1,p2x=x0+(ex-x0)*0.72+nx*k2,p2y=y0+(ey-y0)*0.72+ny*k2,out=[];let w=0;for(let i=1;i<=n;i++){const u=i/n,tau=minJerk(Math.pow(u,e(skew,0.5,1))),inv=1-tau;w=w*0.82+(rng()-0.5)*2*windSigma;const off=w*Math.sin(Math.PI*u),bx=inv*inv*inv*x0+3*inv*inv*tau*p1x+3*inv*tau*tau*p2x+tau*tau*tau*ex,by=inv*inv*inv*y0+3*inv*inv*tau*p1y+3*inv*tau*tau*p2y+tau*tau*tau*ey;out.push({x:Math.round(bx+nx*off),y:Math.round(by+ny*off),dtMs:Math.max(4,Math.round(dtBase*(0.8+0.4*rng()))),phase:"ballistic"});}if(needHoming){const kk=dist>300?3:dist>140?2:1;for(let j=1;j<=kk;j++){const s=minJerk(j/kk),tr=j===kk?0:(rng()-0.5)*3;out.push({x:Math.round(ex+(x3-ex)*s+nx*tr),y:Math.round(ey+(y3-ey)*s+ny*tr),dtMs:Math.round(11+rng()*11),phase:"homing"});}}out[out.length-1].x=Math.round(x3);out[out.length-1].y=Math.round(y3);return annotatePath(from,out);}
export function buildBezierPath(from,to,opts={}){if(opts.windMouse)return buildWindMousePath(from,to,opts);return annotatePath(from,bezierBase(from,to,opts));}
function bezierBase(from,to,{steps,overshoot=true,rng=Math.random,targetWidth=28}={}){const x0=Number(from?.x)||0,y0=Number(from?.y)||0,x3=Number(to?.x)||0,y3=Number(to?.y)||0,dx=x3-x0,dy=y3-y0,dist=Math.hypot(dx,dy),p=fittsDurationMs(dist,targetWidth),n=e(Number(steps)||Math.ceil(dist/28),6,28);if(dist<1)return[{x:Math.round(x3),y:Math.round(y3),dtMs:8}];const nx=-dy/dist,ny=dx/dist,k1=(rng()-0.5)*0.32*dist,k2=(rng()-0.5)*0.28*dist,m=Boolean(overshoot&&dist>260),B=m?5+rng()*9:0,endX=m?x3+(dx/dist)*B+nx*(rng()-0.5)*6:x3,endY=m?y3+(dy/dist)*B+ny*(rng()-0.5)*6:y3,p1x=x0+dx*0.3+nx*k1,p1y=y0+dy*0.3+ny*k1,p2x=x0+dx*0.72+nx*k2,p2y=y0+dy*0.72+ny*k2,dtBase=Math.max(4,Math.round(p/n)),out=[];for(let i=1;i<=n;i++){const tau=minJerk(i/n),inv=1-tau;out.push({x:Math.round(inv*inv*inv*x0+3*inv*inv*tau*p1x+3*inv*tau*tau*p2x+tau*tau*tau*endX),y:Math.round(inv*inv*inv*y0+3*inv*inv*tau*p1y+3*inv*tau*tau*p2y+tau*tau*tau*endY),dtMs:dtBase});}if(m){for(let j=1;j<=3;j++){const s=minJerk(j/3);out.push({x:Math.round(endX+(x3-endX)*s),y:Math.round(endY+(y3-endY)*s),dtMs:12});}}else if(out.length){out[out.length-1].x=Math.round(x3);out[out.length-1].y=Math.round(y3);}return out;}
export function getLastCursor(tabId){return k.get(Number(tabId))??{x:160,y:140};}
export function setLastCursor(tabId,pt){const key=Number(tabId);if(k.size>=o&&!k.has(key)){const E=k.keys().next().value;if(E!==undefined)k.delete(E);}k.set(key,{x:Math.round(Number(pt.x)||0),y:Math.round(Number(pt.y)||0)});}
export function buildSigmaLognormalPath(from,to,{steps,rng=Math.random,targetWidth=28,submovements}={}){
  const x0=Number(from?.x)||0,y0=Number(from?.y)||0,x3=Number(to?.x)||0,y3=Number(to?.y)||0,dx=x3-x0,dy=y3-y0,dist=Math.hypot(dx,dy);
  if(dist<1)return annotatePath(from,[{x:Math.round(x3),y:Math.round(y3),dtMs:8}]);
  const tw=Math.max(8,Number(targetWidth)||28),n=e(Number(steps)||Math.ceil(dist/14),12,56),total=fittsDurationMs(dist,tw),dtBase=Math.max(5,Math.round(total/n));
  const ux=dx/dist,uy=dy/dist,nx=-uy,ny=ux;
  const subs=e(Number(submovements)||(dist>180?2:1),1,3);
  const logn=(t,t0,mu,sig)=>{const dt=Math.max(1e-3,t-t0);const z=(Math.log(dt)-mu)/sig;return Math.exp(-0.5*z*z)/(dt*sig*2.506628);};
  const strokes=[{t0:0,mu:-0.65+(rng()-0.5)*0.12,sig:0.38+(rng()-0.5)*0.06,amp:0.92,lat:(rng()-0.5)*0.12*dist}];
  if(subs>=2)strokes.push({t0:0.48,mu:-1.15,sig:0.26,amp:0.12,lat:(rng()-0.5)*Math.min(8,tw*0.3)});
  if(subs>=3)strokes.push({t0:0.74,mu:-1.55,sig:0.2,amp:0.04,lat:0});
  const weights=[],lats=[];let wSum=0;
  for(let i=1;i<=n;i++){
    const u=i/n;let v=0,lat=0;
    for(const st of strokes){if(u>st.t0){const l=logn(u,st.t0,st.mu,st.sig);v+=st.amp*l;lat+=st.lat*Math.sin(Math.PI*u);}}
    weights.push(Math.max(1e-4,v));lats.push(lat);wSum+=Math.max(1e-4,v);
  }
  const out=[];let acc=0;
  for(let i=0;i<n;i++){
    acc+=weights[i]/wSum;const s=i===n-1?1:Math.min(1.03,acc);
    const px=i===n-1?x3:x0+dx*s+nx*lats[i],py=i===n-1?y3:y0+dy*s+ny*lats[i];
    const speedFactor=weights[i]*n/wSum;
    const dt=Math.max(4,Math.round(dtBase*e(1.25-0.35*Math.min(2,speedFactor),0.55,1.6)));
    out.push({x:Math.round(px),y:Math.round(py),dtMs:dt,phase:i/n>0.72&&subs>1?"homing":"ballistic"});
  }
  out[out.length-1].x=Math.round(x3);out[out.length-1].y=Math.round(y3);
  return annotatePath(from,out,"sigma_lognormal");
}
export function buildSteeringCorridorPath(from,to,{corridorWidth=24,corner=null,steps,rng=Math.random}={}){
  const p0={x:Math.round(Number(from?.x)||0),y:Math.round(Number(from?.y)||0)};
  const p2={x:Math.round(Number(to?.x)||0),y:Math.round(Number(to?.y)||0)};
  const w=Math.max(4,Number(corridorWidth)||24),maxLat=Math.max(1,Math.floor(w*0.35));
  const segs=corner&&Number.isFinite(Number(corner.x))&&Number.isFinite(Number(corner.y))?[[p0,{x:Math.round(Number(corner.x)),y:Math.round(Number(corner.y))}],[{x:Math.round(Number(corner.x)),y:Math.round(Number(corner.y))},p2]]:[[p0,p2]];
  const out=[];
  for(const[a,b]of segs){
    const dx=b.x-a.x,dy=b.y-a.y,dist=Math.hypot(dx,dy);
    if(dist<1){out.push({x:b.x,y:b.y,dtMs:8,phase:"steering"});continue;}
    const n=e(Number(steps)||Math.max(6,Math.ceil(dist/Math.max(10,w*0.7))),6,40);
    const tunnelMs=Math.round(80+45*(dist/w)),dtBase=Math.max(6,Math.round(tunnelMs/n));
    const nx=-dy/dist,ny=dx/dist;
    for(let i=1;i<=n;i++){
      const u=i/n,lat=i===n?0:e((rng()-0.5)*2*maxLat*Math.sin(Math.PI*u),-maxLat,maxLat);
      out.push({x:i===n?b.x:Math.round(a.x+dx*u+nx*lat),y:i===n?b.y:Math.round(a.y+dy*u+ny*lat),dtMs:dtBase,phase:"steering"});
    }
  }
  return annotatePath(p0,out,"steering");
}
// Planned, measured pointer path. Every point carries a positive dtMs; the
// caller awaits each one and reports the wall clock it actually spent, so a
// clamped or coalesced timer can never masquerade as a human-length gesture.
export function buildHumanPath(from,to,{windMouse=true,model=null,corridorWidth=null,corner=null,steps=undefined,jitter=1,rng=Math.random,targetWidth=28,overshoot=true}={}){
  const x0=Math.round(Number(from?.x)||0),y0=Math.round(Number(from?.y)||0);
  const x1=Math.round(Number(to?.x)||0),y1=Math.round(Number(to?.y)||0);
  const amp=e(Number.isFinite(Number(jitter))?Number(jitter):1,0,2);
  const rnd=()=>0.5+(rng()-0.5)*amp;
  const m=String(model??"").toLowerCase().replace(/-/g,"_");
  if(m==="steering"||corridorWidth!==null||corner!==null){
    return buildSteeringCorridorPath({x:x0,y:y0},{x:x1,y:y1},{corridorWidth:corridorWidth??24,corner,steps,rng:rnd});
  }
  if(m==="sigma_lognormal"||m==="lognormal"){
    return buildSigmaLognormalPath({x:x0,y:y0},{x:x1,y:y1},{steps,rng:rnd,targetWidth});
  }
  const opts={rng:rnd,targetWidth,overshoot};
  const n=Number(steps);
  if(Number.isFinite(n)&&n>0)opts.steps=Math.round(n);
  const raw=(windMouse!==false&&m!=="bezier"?buildWindMousePath:buildBezierPath)({x:x0,y:y0},{x:x1,y:y1},opts);
  const out=raw.map((q)=>({x:Math.round(q.x),y:Math.round(q.y),dtMs:Math.max(1,Math.round(Number(q.dtMs)||1)),movementX:q.movementX,movementY:q.movementY,phase:q.phase}));
  const dx=x1-x0,dy=y1-y0,dist=Math.hypot(dx,dy);
  if(overshoot!==false&&dist>260&&out.length>2){
    const ux=dx/dist,uy=dy/dist;
    const natural=out.reduce((m,q)=>Math.max(m,(q.x-x0)*ux+(q.y-y0)*uy),0)-dist;
    // buildBezierPath already overshoots long transits; only the windMouse path
    // needs this explicit tail, otherwise the two overshoots stack and the
    // correction is no longer monotonic.
    if(natural<=1){
      const b=6+Math.abs(rng())*8;
      const ox=Math.round(x1+ux*b),oy=Math.round(y1+uy*b);
      out[out.length-1]={x:ox,y:oy,dtMs:12,phase:"overshoot"};
      out.push({x:x1,y:y1,dtMs:12,phase:"correction"});
    }
  }
  return out;
}
export function fitPathDuration(path,durationMs){
  const list=Array.isArray(path)?path:[];
  const asked=Number(durationMs);
  if(!(asked>0)||!list.length)return list;
  const total=Math.max(list.length,Math.round(asked));
  const sum=list.reduce((n,q)=>n+Math.max(0,Number(q.dtMs)||0),0)||1;
  let spent=0;
  // Reserve 1 ms for every point that is still ahead, so the last point can
  // absorb the rounding remainder and the sum is exactly `total`.
  for(let i=0;i<list.length;i++){
    const remaining=list.length-i-1;
    const dt=i===list.length-1?total-spent:Math.min(Math.max(1,Math.round((Number(list[i].dtMs)||1)*(total/sum))),total-spent-remaining);
    list[i].dtMs=Math.max(1,dt);
    spent+=list[i].dtMs;
  }
  return list;
}
export async function playPointerPath(cdp,tabId,path,{sessionId=null,buttons=0,button=null,modifiers=0,sleep=defaultSleep,onPoint=null}={}){
  const list=Array.isArray(path)?path:[];
  const startedAt=Date.now();
  for(const q of list){
    if(onPoint)await onPoint(q);
    const payload={type:"mouseMoved",x:q.x,y:q.y,buttons};
    if(button)payload.button=button;
    if(modifiers)payload.modifiers=modifiers;
    const t0=Date.now();
    await cdp.send(tabId,"Input.dispatchMouseEvent",payload,{sessionId});
    const spent=Date.now()-t0;
    if(q.dtMs>0&&spent<=2)await pageSleep(cdp,tabId,q.dtMs,{sessionId});
  }
  const dts=list.map((q)=>Math.max(0,Number(q.dtMs)||0));
  const measuredMs=Math.max(0,Date.now()-startedAt);
  return{points:list.length,intendedMs:dts.reduce((n,v)=>n+v,0),measuredMs,durationMs:measuredMs,minDtMs:dts.length?Math.min(...dts):0,maxDtMs:dts.length?Math.max(...dts):0};
}
export async function movePointerHuman(cdp,tabId,toPoint,{sessionId=null,box=null,rng=Math.random,sleep=defaultSleep,windMouse=true,model=null,corridorWidth=null,corner=null,jitter=1,steps=undefined,durationMs=0}={}){
  const from=getLastCursor(tabId);
  const target=box?pickTargetPoint(box,{rng}):{x:Math.round(Number(toPoint?.x)||0),y:Math.round(Number(toPoint?.y)||0)};
  const targetWidth=box?Math.max(8,Math.min(Number(box.w??box.width)||28,Number(box.h??box.height)||28)):28;
  const path=fitPathDuration(buildHumanPath(from,target,{windMouse,model,corridorWidth,corner,jitter,steps,rng,targetWidth}),durationMs);
  const played=await playPointerPath(cdp,tabId,path,{sessionId,sleep});
  setLastCursor(tabId,target);
  return{...played,from,to:target,model:model||(corridorWidth||corner?"steering":windMouse!==false?"windmouse":"bezier"),windMouse:windMouse!==false,jitter:e(Number.isFinite(Number(jitter))?Number(jitter):1,0,2)};
}
export async function moveHumanPointer(cdp,tabId,toPoint,opts={}){
  return movePointerHuman(cdp,tabId,toPoint,opts);
}
// Where a pointer parks when it leaves a target: the first viewport corner that
// is outside the box, or an explicit leaveTo when the caller needs one.
export function pickExitPoint(box,viewport={},leaveTo=null){
  const vw=Math.max(1,Number(viewport.w)||1280),vh=Math.max(1,Number(viewport.h)||800);
  if(leaveTo&&Number.isFinite(Number(leaveTo.x))&&Number.isFinite(Number(leaveTo.y)))return{x:e(Math.round(Number(leaveTo.x)),0,vw-1),y:e(Math.round(Number(leaveTo.y)),0,vh-1)};
  const x=Number(box?.x)||0,y=Number(box?.y)||0,w=Math.max(0,Number(box?.w??box?.width)||0),h=Math.max(0,Number(box?.h??box?.height)||0);
  const inside=(px,py)=>px>=x-2&&px<=x+w+2&&py>=y-2&&py<=y+h+2;
  const corner=[{x:vw-3,y:vh-3},{x:3,y:3},{x:vw-3,y:3},{x:3,y:vh-3}].find((p)=>!inside(p.x,p.y));
  return corner??{x:e(Math.round(x-12),0,vw-1),y:e(Math.round(y-12),0,vh-1)};
}
export function planSliderSteps(startX,startY,distance,{steps,durationMs,rng=Math.random,overshoot=true}={}){const x0=Number(startX)||0,y0=Number(startY)||0,dist=Math.max(10,Number(distance)||200),endX=Math.round(x0+dist),endY=Math.round(y0),p=e(Number(durationMs)||fittsDurationMs(dist,32,{a:220,b:120,minMs:500,maxMs:1100}),500,1100),n=e(Number(steps)||Math.round(18+(dist/300)*10),18,30),dtBase=Math.max(12,Math.round(p/n)),I=overshoot?2+rng()*2:0,J=(rng()>=0.5?1:-1)*(0.6+rng()*0.9),list=[];for(let i=1;i<=n;i++){const t=i/n,s=minJerk(t);let px=x0+dist*s;if(overshoot&&t>=0.85&&t<0.96)px=x0+dist+I*Math.sin(((t-0.85)/0.11)*Math.PI);const wy=i===n?0:Math.sin(t*Math.PI*2)*J+(rng()-0.5)*0.6;list.push({x:i===n?endX:Math.round(px),y:i===n?endY:Math.round(y0+wy),dtMs:dtBase});}return{steps:list,durationMs:list.reduce((a,b)=>a+b.dtMs,0),distance:dist,endX,endY};}
export function planHoldSteps(x,y,holdMs=2000,{rng=Math.random}={}){const cx=Math.round(Number(x)||0),cy=Math.round(Number(y)||0),total=e(Number(holdMs)||2000,200,10000),steps=[];let q=0;while(q<total){const dtMs=Math.min(total-q,Math.round(90+rng()*60));steps.push({x:cx+Math.round((rng()-0.5)*2),y:cy+Math.round((rng()-0.5)*2),dtMs});q+=dtMs;}return{steps,holdMs:total};}

// --- wave3B measured pointer telemetry --------------------------------------
// The page records real pointermove/mouseout events; the tool reads them after
// the gesture so metrics are measured, not inferred from the planned curve.
export const POINTER_RECORDER_START=`(()=>{try{const w=window;if(!w.__ocMoveRec){const s={events:[],on:true};const push=(type)=>(e)=>{if(!s.on||s.events.length>=4000)return;s.events.push({type,x:Number(e.clientX)||0,y:Number(e.clientY)||0,timeStamp:Number(e.timeStamp)||0,related:type==='mouseout'?(e.relatedTarget?String(e.relatedTarget.tagName||'element'):null):null});};w.__ocMoveRec=s;w.addEventListener('pointermove',push('move'),true);w.addEventListener('mouseout',push('mouseout'),true);w.addEventListener('mouseleave',push('mouseleave'),true);}w.__ocMoveRec.events=[];w.__ocMoveRec.on=true;return{ok:true};}catch(e){return{ok:false,reason:String((e&&e.message)||e)};}})()`;
export const POINTER_RECORDER_READ=`(()=>{const s=window.__ocMoveRec;if(!s)return{ok:false};const ev=s.events.slice();s.on=false;return{ok:true,events:ev};})()`;
export function pointerSamplesFromEvents(events){return(Array.isArray(events)?events:[]).filter((e)=>e&&e.type==="move").map((e)=>({x:Number(e.x),y:Number(e.y),t:Number(e.timeStamp)})).filter((p)=>Number.isFinite(p.x)&&Number.isFinite(p.y)&&Number.isFinite(p.t));}
export function exitEvidence(events){const list=Array.isArray(events)?events:[];const out=list.find((e)=>e&&e.type==="mouseout"&&e.related===null)??list.find((e)=>e&&e.type==="mouseleave");return out?{left:true,type:out.type,related:out.related??null,at:Number(out.timeStamp)||null}:{left:false,type:null,related:null,at:null};}
