// Navigation tool slice (P2c).
import { collectAuthStateExpression as _cAuth } from "../auth.js";
import { E, ToolError } from "../errors.js";
import { enforcePolicy, getPolicy } from "../policy.js";
async function assertFileUrlAccess(url){if(!/^file:/i.test(String(url??"")))return true;const api=globalThis.chrome?.extension?.isAllowedFileSchemeAccess;let allowed=null;try{if(typeof api==="function")allowed=await api()}catch{}if(allowed===true)return true;const id=String(globalThis.chrome?.runtime?.id??"");const details={capability:"file_scheme_access",available:false,reason:allowed===false?"file_access_disabled":"file_access_state_unknown",needsUserAction:true,effectState:"not_sent",stage:"validation",...(id?{settingsUrl:`chrome://extensions/?id=${encodeURIComponent(id)}`}:{})};throw new ToolError(E.UNSUPPORTED,"Chrome chua cap quyen file URL cho extension.",{hint:"Mo chrome://extensions, chon extension nay va bat Allow access to file URLs; sau do thu lai.",details})}
export function registerTabsOpen({ TOOLS, j, N, _b, focusAllowed = (a, c = _b?.()) => c?.preventFocusSteal !== true || Boolean(a?.focusWindow === true || a?.bringToFront === true), bool, _N, _T, leases, M, store, waitForNavigation, num, O, v }) {
TOOLS.set("tabs_open",async(args={})=>{/* focus-optin: tabs_open active gated by preventFocusSteal and focusWindow */const{url,active:_G,waitUntil:_g="domcontentloaded",timeoutMs=15000,reuse:_U,newTab:_X,focusWindow:_P,isolatedWindow:_iso}=args;let target;try{target=j(url);await assertFileUrlAccess(target);}catch(error){if(error&&typeof error==="object")error.details={...error.details,effectState:"not_sent",stage:"validation"};throw error;}const _O=N(args),cfg=_b()??{},_S=bool(_X,false)?false:(_U!==undefined?Boolean(_U):Boolean(cfg.reuseExistingTab)),_Q=cfg.preventFocusSteal===true?Boolean(_G===true&&focusAllowed({focusWindow:_P===true,forceFocus:args.forceFocus===true},cfg)):Boolean(_G??true),_wake=async(id)=>{if(!_Q){await M.send?.(id,"Emulation.setFocusEmulationEnabled",{enabled:true})?.catch?.(()=>{});await M.send?.(id,"Page.setWebLifecycleState",{state:"active"})?.catch?.(()=>{});}};if(_S){let rt=null;if(args.tabId!==undefined&&args.tabId!==null)rt=await chrome.tabs.get(Number(args.tabId)).catch(()=>null);if(!rt&&_N.has(_O)){const ct=await chrome.tabs.get(_N.get(_O)).catch(()=>null);if(ct&&!ct.pinned&&!_T.test(String(ct.url||"")))rt=ct;}if(!rt){const _R=await chrome.tabs.query({}).catch(()=>[]),_V=/^(about:blank|chrome:\/\/newtab\/?|edge:\/\/newtab\/?)$/i;rt=_R.find((t)=>!t.pinned&&!t.active&&(v(t.url)===v(target)||t.url===target))||_R.find((t)=>!t.pinned&&!t.active&&_V.test(String(t.url||"")))||(_U==="any"?_R.find((t)=>!t.pinned&&!t.active&&!_T.test(String(t.url||""))):null);}if(rt&&rt.id!==undefined){const rId=Number(rt.id);let ok=true;try{if(typeof leases.assertOwnerMayDispatch==="function")leases.assertOwnerMayDispatch(rId,_O,{readOnly:false,mutating:true});else leases.assertAccess(rId,_O);}catch{ok=false;}if(ok){const Q=M.pageEpoch?.(rId)??0;await chrome.tabs.update(rId,{url:target,...(_Q?{active:true}:{})});store.invalidateTab(rId);_N.set(_O,rId);const loaded=await waitForNavigation(M,rId,{epochBefore:Q,targetUrl:target,timeoutMs:num(timeoutMs,15000),waitUntil:_g}).catch((e)=>({error:e?.message})),info=await O(rId).catch(()=>({id:rId,url:target,title:""}));await _wake(rId);const outcome=navigationOutcome(loaded,info,target);return{text:outcome.failed?navigationText("Open",rId,info,outcome):`Reused ${rId}: ${info.url||target}`,data:{tabId:rId,reused:true,...info,...outcome}};}}}let t=null,isoWinId=null;if(Boolean(cfg.agentWindowIsolation||_iso)&&!_Q&&typeof chrome.windows?.create==="function"){let aw=_N.get("__agentWinId__")??null;if(aw!==null){const wInfo=await chrome.windows?.get?.(aw).catch(()=>null);if(!wInfo)aw=null;}if(aw!==null){t=await chrome.tabs.create({url:target,active:_Q,windowId:aw});isoWinId=aw;}else{const nw=await chrome.windows.create({url:target,focused:false});isoWinId=nw?.id??null;if(isoWinId!==null)_N.set("__agentWinId__",isoWinId);t=nw?.tabs?.[0]??(await chrome.tabs.create({url:target,active:_Q,...(isoWinId!==null?{windowId:isoWinId}:{})}));}}else{t=await chrome.tabs.create({url:target,active:_Q});}_N.set(_O,t.id);const loaded=await waitForNavigation(M,t.id,{epochBefore:0,targetUrl:target,timeoutMs:num(timeoutMs,15000),waitUntil:_g,}).catch((e)=>({error:e?.message}));await _wake(t.id);const info=await O(t.id).catch(()=>({id:t.id,url:target,title:""}));const outcome=navigationOutcome(loaded,info,target);return{text:outcome.failed?navigationText("Open",t.id,info,outcome):`Opened ${t.id}: ${info.url||target}`+(loaded?.timedOut?` (timeout ${timeoutMs}ms)`:""),data:{tabId:t.id,reused:false,...(isoWinId!==null?{isolatedWindowId:isoWinId}:{}),...info,...outcome},};})
}
function navigationOutcome(loaded, info, target = "") {
  const infoUrl = String(info?.url ?? "").toLowerCase();
  const infoTitle = String(info?.title ?? "").toLowerCase();
  const infoFailure = /^(chrome|edge)-error:/.test(infoUrl) || infoUrl.includes("chromewebdata") || infoTitle.includes("this site can’t be reached") || infoTitle.includes("this site can't be reached") || infoTitle.includes("connection refused");
  const failed = Boolean(loaded?.failed || loaded?.error) || infoFailure;
  const loadedOk = !failed && !loaded?.timedOut && (loaded?.navigated === true || loaded?.urlMatched === true);
  return {
    ...info,
    targetUrl: target || null,
    waitedMs: loaded?.waitedMs ?? null,
    timedOut: Boolean(loaded?.timedOut),
    failed,
    loaded: loadedOk,
    navigated: Boolean(loaded?.navigated),
    urlMatched: Boolean(loaded?.urlMatched),
    dialogOpen: Boolean(loaded?.dialogOpen),
    ...(loaded?.failureCode ? { failureCode: loaded.failureCode, failureReason: loaded.failureReason ?? null } : loaded?.error ? { failureCode: "NAVIGATION_WAIT_FAILED", failureReason: "navigation_wait_error" } : infoFailure ? { failureCode: "CONNECTION_ERROR_PAGE", failureReason: "browser_error_page" } : {}),
  };
}
function navigationText(prefix, id, info, outcome) {
  if (outcome.failed) return `${prefix} ${id} failed: ${outcome.failureCode ?? "target did not load"} (${info.url || outcome.targetUrl || "unknown"})`;
  if (outcome.timedOut) return `${prefix} ${id}: ${info.url || outcome.targetUrl || "unknown"} (timeout ${outcome.waitedMs ?? "?"}ms)`;
  return `${prefix} ${id}: ${info.url || outcome.targetUrl || "unknown"} (${outcome.waitedMs ?? 0}ms)`;
}
export function registerNavigateTools({ TOOLS, j, o, M, bool, store, waitForNavigation, num, O }) {
Object.defineProperty(TOOLS,Symbol.for("oc.fileUrlAccess"),{value:assertFileUrlAccess,configurable:true});
const historyTargetUrl=async(tabId,directionOrEntry)=>{
  await M.ensureAttached(tabId);
  const history=await M.send(tabId,"Page.getNavigationHistory",{});
  const entries=history?.entries;
  if(!Array.isArray(entries))return null;
  if(directionOrEntry!=="back"&&directionOrEntry!=="forward")return entries.find(entry=>entry.id===directionOrEntry)?.url??null;
  if(!Number.isInteger(history?.currentIndex)||history.currentIndex<0||history.currentIndex>=entries.length)return null;
  const next=history.currentIndex+(directionOrEntry==="back"?-1:1);
  return next<0||next>=entries.length?{noHistory:true}:entries[next]?.url??null;
};
Object.defineProperty(TOOLS,Symbol.for("oc.historyTargetUrl"),{value:historyTargetUrl,configurable:true});
async function k(args,delta){
  const id=await o(args);
  await M.ensureAttached(id);
  const Q=M.pageEpoch?.(id)??0;
  const h=await M.send(id,"Page.getNavigationHistory",{});
  if(!Array.isArray(h?.entries)||!Number.isInteger(h?.currentIndex)||h.currentIndex<0||h.currentIndex>=h.entries.length)throw new ToolError(E.POLICY_DENIED,"History destination could not be resolved.",{details:{reason:"history_target_unknown",origin:null}});
  const next=h.currentIndex+delta;
  if(next<0||next>=h.entries.length)return{text:"No history",data:{tabId:id,moved:false,url:(await O(id)).url,loaded:false,failed:false}};
  const entryId=h.entries[next]?.id,rawTarget=h.entries[next]?.url;
  if(!Number.isInteger(entryId)||typeof rawTarget!=="string"||!rawTarget.trim())throw new ToolError(E.POLICY_DENIED,"History destination could not be resolved.",{details:{reason:"history_target_unknown",origin:null}});
  const target=j(rawTarget),resolvedArgs={...args,url:target,tabId:id};
  const dispatch=async()=>{await assertFileUrlAccess(target);return M.send(id,"Page.navigateToHistoryEntry",{entryId});};
  const runner=args?.[Symbol.for("oc.policyRunner")];
  if(typeof runner==="function")await runner("navigate",resolvedArgs,dispatch);
  else{enforcePolicy(await getPolicy(),{tool:"navigate",args:resolvedArgs});await dispatch();}
  store.invalidateTab(id);
  const loaded=await waitForNavigation(M,id,{epochBefore:Q,targetUrl:target,timeoutMs:num(args.timeoutMs,15000),waitUntil:args.waitUntil??"load"}).catch(e=>({error:e?.message}));
  const info=await O(id).catch(()=>({id,url:target,title:""})),outcome=navigationOutcome(loaded,info,target);
  return{text:navigationText(`History ${delta}`,id,info,outcome),data:{tabId:id,moved:true,...outcome}};
}
TOOLS.set("navigate",async(args={})=>{const{url,waitUntil:_g="load",timeoutMs=15000}=args;const rawU=String(url??"").trim().toLowerCase();if(rawU==="back"||rawU==="forward")return k(args,rawU==="back"?-1:1);const target=j(url);const id=await o(args);await assertFileUrlAccess(target);await M.ensureAttached(id);if(bool(args.force,false))await M.send(id,"Page.handleJavaScriptDialog",{accept:true}).catch(()=>{});const Q=M.pageEpoch?.(id)??0;await chrome.tabs.update(id,{url:target});store.invalidateTab(id);const loaded=await waitForNavigation(M,id,{epochBefore:Q,targetUrl:target,timeoutMs:num(timeoutMs,15000),waitUntil:_g,}).catch((e)=>({error:e?.message}));const info=await O(id).catch(()=>({id,url:target,title:""}));const outcome=navigationOutcome(loaded,info,target);return{text:navigationText("Navigation",id,info,outcome),data:{tabId:id,...outcome},};})
TOOLS.set("navigate_back",(args)=>k(args,-1))
TOOLS.set("navigate_forward",(args)=>k(args,1))
}
export function registerNavigateReload({ TOOLS, o, M, store, O, waitForNavigation, num }) {
TOOLS.set("navigate_reload",async(args)=>{const id=await o(args);await M.ensureAttached(id);const Q=M.pageEpoch?.(id)??0;const before=await O(id);await assertFileUrlAccess(before.url);await M.send(id,"Page.reload",{ignoreCache:Boolean(args.ignoreCache)});store.invalidateTab(id);const loaded=await waitForNavigation(M,id,{epochBefore:Q,targetUrl:before.url,timeoutMs:num(args.timeoutMs,15000),waitUntil:args.waitUntil??"load",}).catch((e)=>({error:e?.message}));const info=await O(id).catch(()=>before);const outcome=navigationOutcome(loaded,info,before.url);return{text:navigationText("Reload",id,info,outcome),data:{tabId:id,...outcome,reloaded:true},};})
}
export function registerWaitFor({ TOOLS, o, num, K, bool, leases, N, P, collectBotDetectionExpression, collectAuthStateExpression = _cAuth, M, sleep, te, E, waitForFunction, waitForText }) {
TOOLS.set("wait_for",async(args)=>{const id=await o(args);const timeoutMs=num(args.timeoutMs,15000);const _u=num(args.pollMs,150);const B=K(id,args.frame);let result;if(bool(args.challengeResolved,false)){leases?.mark?.(id,N(args),"handoff");await P(id,{activate:true,focusWindow:bool(args.bringToFront,false)}).catch(()=>{});const X=Date.now();const _B=collectBotDetectionExpression();for(;;){const r=await M.send(id,"Runtime.evaluate",{expression:_B,returnByValue:true},{sessionId:B});const val=r?.result?.value??{};if(!val.blocked||val.tokenPresent){result={elapsedMs:Date.now()-X,value:{challengeResolved:true,handoff:true,provider:val.provider??null,tokenPresent:Boolean(val.tokenPresent),},};break;}if(Date.now()-X>=timeoutMs){throw te(E.TIMEOUT,`Challenge timeout ${timeoutMs}ms`,{details:{provider:val.provider??null,reason:val.reason??null},});}await sleep(Math.min(_u,250));}}else if(bool(args.mfaResolved,false)||bool(args.pushApproved,false)){leases?.mark?.(id,N(args),"handoff");if(bool(args.bringToFront,false))await P(id,{activate:true,focusWindow:true}).catch(()=>{});const X=Date.now(),_B=collectAuthStateExpression();for(;;){const r=await M.send(id,"Runtime.evaluate",{expression:_B,returnByValue:true},{sessionId:B}),val=r?.result?.value??{};if(val.state==="authenticated"||(val.state&&!["mfa_totp","mfa_push","passkey_prompt","login_form"].includes(val.state))){result={elapsedMs:Date.now()-X,value:{mfaResolved:true,handoff:true,state:val.state??null,provider:val.provider??null,pushNumber:val.pushNumber??null}};break;}if(Date.now()-X>=timeoutMs)throw te(E.TIMEOUT,`MFA timeout ${timeoutMs}ms`,{details:{state:val.state??null,provider:val.provider??null,pushNumber:val.pushNumber??null}});await sleep(Math.min(_u,250));}}else if(bool(args.networkIdle,false)){const _y=num(args.idleMs,500);const X=Date.now();let b=null;for(;;){const n=M.inflightCount?.(id)??0;if(n===0){b??=Date.now();if(Date.now()-b>=_y){result={elapsedMs:Date.now()-X,value:{inflight:0,idleMs:_y}};break;}}else{b=null;}if(Date.now()-X>=timeoutMs){throw te(E.TIMEOUT,`Network busy (${n})`,{details:{inflight:n},});}await sleep(100);}}else if(args.selector){const sel=JSON.stringify(String(args.selector));const state=args.state==="hidden"?"hidden":"visible";const wantText=args.text!==undefined&&args.text!==null?JSON.stringify(String(args.text)):null;const _B=`(()=>{const el=document.querySelector(${sel});if(!el)return ${state==="hidden"};const r=el.getBoundingClientRect(),s=getComputedStyle(el),v=r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none',ok=${state==="visible"}?v:!v;if(!ok)return false;${wantText?`const t=String(el.innerText||el.textContent||el.value||'');if(!t.includes(${wantText}))return false;`:""}return true;})()`;result=await waitForFunction(M,id,_B,{timeoutMs,pollMs:_u,sessionId:B});}else if(args.expression){result=await waitForFunction(M,id,String(args.expression),{timeoutMs,pollMs:_u,sessionId:B});}else if(args.text!==undefined){result=await waitForText(M,id,args.text,{timeoutMs,pollMs:_u,sessionId:B});}else{throw te(E.BAD_ARGS,"Can dieu kien wait_for");}return{text:`OK ${result.elapsedMs}ms`,data:{tabId:id,elapsedMs:result.elapsedMs,value:result.value,frame:args.frame??null},};})
}
export function registerHandleDialog({ TOOLS, o, M, bool }) {
TOOLS.set("handle_dialog",async(args)=>{const id=await o(args);const dialog=await M.handleDialog(id,{accept:bool(args.accept,true),promptText:args.promptText,});return{text:`Dialog ${dialog.type}: ${String(dialog.message).slice(0,80)}`,data:{tabId:id,dialog,accepted:bool(args.accept,true)},};})
}
