import{E,ToolError}from"./errors.js";
import{bool}from"./util.js";
export const POLICY_KEY="opencodeChromePolicy";
export const APPROVAL_KEY="oc:approvals:v1";
export const POLICY_DEFAULTS=Object.freeze({allowedOrigins:[],denied:[],requireConfirm:[]});
export const DEFAULT_REQUIRE_CONFIRM=Object.freeze(["cookies:set","cookies:delete","session_export","click:submit","fill_form:submit","type:submit","submit","upload_file","chat_word_edit","chat_ppt_create"]);
export const DEFAULT_NEVER_REMEMBER=Object.freeze(["click","click:submit","fill_form:submit","type:submit","submit","upload_file","navigate","cookies:delete","session_import","chat_word_edit","chat_ppt_create"]);
const list=(v)=>(Array.isArray(v)?v:typeof v==="string"?v.split(/[\n,]+/):[]);
const uniq=(a)=>[...new Set(a)];
const l=/^[A-Za-z0-9_.:*?+-]{1,120}$/;
export function normalizeOrigin(raw){const s=String(raw??"").trim();if(!s)return null;if(s==="*")return"*";if(/^about:(blank|srcdoc)$/i.test(s))return s.toLowerCase();if(/^file:/i.test(s))return s.toLowerCase()==="file://"?"file://":null;const url=/^[a-z][a-z0-9+.-]*:\/\//i.test(s)?s:`https://${s}`;if(!/^([a-z][a-z0-9+.-]*):\/\/([^/?#]+)/i.test(url))return null;try{return new URL(url).origin.toLowerCase();}catch{return null;}}
const act=(raw,f)=>{const s=String(raw??"").trim();if(!s)return null;if(!l.test(s))throw new Error(`${f}: action glob khong hop le: ${s}`);return s;};
const acts=(raw,f,st=true)=>list(raw).flatMap((v)=>{try{const a=act(v,f);return a?[a]:[];}catch(e){if(st)throw e;return[];}});
export function normalizePolicy(input,base=POLICY_DEFAULTS){
  const src=input&&typeof input==="object"?input:{};
  const out={
    allowedOrigins:uniq(list(src.allowedOrigins??base.allowedOrigins).map((r)=>{const o=normalizeOrigin(r);if(!o)throw new Error(`allowedOrigins: origin khong hop le: ${r}`);return o;}).filter((o)=>o!=="*")),
    denied:uniq(acts(src.denied??src.deny??base.denied,"denied")),
    requireConfirm:uniq(acts(src.requireConfirm??base.requireConfirm,"requireConfirm"))
  };
  const remembered=src.requireConfirmRemembered??base.requireConfirmRemembered;
  if(remembered!==undefined)out.requireConfirmRemembered=uniq(acts(remembered,"requireConfirmRemembered"));
  const neverRemember=src.neverRemember??base.neverRemember;
  if(neverRemember!==undefined)out.neverRemember=uniq(acts(neverRemember,"neverRemember"));
  return out;
}
const sanitize=(raw)=>{
  const src=raw&&typeof raw==="object"?raw:{};
  const out={
    allowedOrigins:uniq(list(src.allowedOrigins).map(normalizeOrigin).filter((o)=>o&&o!=="*")),
    denied:uniq(acts(src.denied??src.deny,"denied",false)),
    requireConfirm:uniq(acts(src.requireConfirm,"requireConfirm",false))
  };
  if(src.requireConfirmRemembered!==undefined)out.requireConfirmRemembered=uniq(acts(src.requireConfirmRemembered,"requireConfirmRemembered",false));
  if(src.neverRemember!==undefined)out.neverRemember=uniq(acts(src.neverRemember,"neverRemember",false));
  return out;
};
const approvals=new Map();
let activeArea=null;
let hydrated=false;
let hydrating=null;
let areaEpoch=0;
const clientEpochs=new Map();
function sessionArea(){
  try{
    const area=globalThis.chrome?.storage?.session??null;
    return area&&typeof area.get==="function"&&typeof area.set==="function"?area:null;
  }catch{return null;}
}
function syncArea(){
  const area=sessionArea();
  if(area!==activeArea){
    activeArea=area;
    hydrated=false;
    hydrating=null;
    areaEpoch+=1;
    clientEpochs.clear();
    approvals.clear();
  }
  return area;
}
function serializeApprovals(){
  const out={};
  for(const[cid,actions]of approvals){
    if(actions.size)out[cid]=Object.fromEntries(actions);
  }
  return out;
}
function persistApprovals(area){
  if(!area)return Promise.resolve(false);
  const data=serializeApprovals();
  try{
    if(Object.keys(data).length){
      return Promise.resolve(area.set({[APPROVAL_KEY]:data})).then(()=>true).catch(()=>false);
    }
    if(typeof area.remove==="function"){
      return Promise.resolve(area.remove(APPROVAL_KEY)).then(()=>true).catch(()=>false);
    }
    return Promise.resolve(area.set({[APPROVAL_KEY]:{}})).then(()=>true).catch(()=>false);
  }catch{return Promise.resolve(false);}
}
export async function ensureApprovalsLoaded(){
  const area=syncArea();
  if(!area){hydrated=true;return;}
  if(hydrated)return;
  if(!hydrating){
    const startArea=area;
    const startEpoch=areaEpoch;
    const startClientEpochs=new Map(clientEpochs);
    hydrating=(async()=>{
      try{
        const raw=(await area.get(APPROVAL_KEY))?.[APPROVAL_KEY];
        if(syncArea()!==startArea||areaEpoch!==startEpoch)return;
        if(raw&&typeof raw==="object"){
          for(const[cid,entries]of Object.entries(raw)){
            if(!entries||typeof entries!=="object")continue;
            if((clientEpochs.get(cid)??0)!==(startClientEpochs.get(cid)??0))continue;
            let clientMap=approvals.get(cid);
            if(!clientMap){clientMap=new Map();approvals.set(cid,clientMap);}
            for(const[actKey,at]of Object.entries(entries)){
              const k=normA(actKey);
              if(k&&!clientMap.has(k))clientMap.set(k,Number(at)||Date.now());
            }
          }
        }
        hydrated=true;
      }catch{hydrated=true;}
      finally{hydrating=null;}
    })();
  }
  await hydrating;
}
export async function clearApprovals(clientId){
  const area=syncArea();
  if(clientId===undefined||clientId===null){
    areaEpoch+=1;
    clientEpochs.clear();
    approvals.clear();
    hydrated=true;
    hydrating=null;
    if(!area)return;
    try{
      if(typeof area.remove==="function")await area.remove(APPROVAL_KEY);
      else await area.set({[APPROVAL_KEY]:{}});
    }catch{}
    return;
  }
  const cid=String(clientId);
  const clearEpoch=(clientEpochs.get(cid)??0)+1;
  clientEpochs.set(cid,clearEpoch);
  approvals.delete(cid);
  if(!area)return;
  if(!hydrated){
    await ensureApprovalsLoaded();
    if(clientEpochs.get(cid)===clearEpoch)approvals.delete(cid);
  }
  await persistApprovals(syncArea());
}
export async function getPolicy(){
  await ensureApprovalsLoaded();
  try{
    const raw=(await chrome.storage.local.get(POLICY_KEY))?.[POLICY_KEY];
    if(!raw)return{...POLICY_DEFAULTS};
    try{return normalizePolicy(raw);}
    catch{
      const c=sanitize(raw),d=list(raw.allowedOrigins).map((v)=>String(v??"").trim()).filter(Boolean);
      if(d.length&&!c.allowedOrigins.length)c.broken=true;
      return c;
    }
  }catch{return{...POLICY_DEFAULTS};}
}
export async function setPolicy(patch){
  const cur=await getPolicy();
  if(cur.broken&&patch?.allowedOrigins===undefined)throw new ToolError(E.BAD_ARGS,"allowedOrigins dang hong (fail closed); phai gui allowedOrigins moi de sua.",{hint:"Gui lai set-policy voi allowedOrigins hop le.",details:{reason:"allowlist_broken"}});
  const base=cur.broken?{...POLICY_DEFAULTS,denied:cur.denied,requireConfirm:cur.requireConfirm,...(cur.requireConfirmRemembered!==undefined?{requireConfirmRemembered:cur.requireConfirmRemembered}:{}),...(cur.neverRemember!==undefined?{neverRemember:cur.neverRemember}:{})}:cur;
  const next=normalizePolicy({...base,...(patch??{})},base);
  await chrome.storage.local.set({[POLICY_KEY]:next});
  return next;
}
const esc=(c)=>(/[\\^$.*+?()[\]{}|]/.test(c)?`\\${c}`:c),normA=(v)=>String(v??"").trim().toLowerCase().replace(/\./g,":"),flag=(v)=>v!==undefined&&v!==null&&bool(v,false);
export function globMatch(pat,k){const p=String(pat??"").trim().toLowerCase(),v=String(k??"").trim().toLowerCase();return Boolean(p&&v)&&new RegExp(`^${[...p].map((c)=>(c==="*"?".*":c==="?"?".":esc(c))).join("")}$`,"s").test(v);}
export function actionMatches(pat,actN){const p=normA(pat),a=normA(actN);return Boolean(p&&a)&&(globMatch(p,a)||(!p.includes(":")&&a.startsWith(`${p}:`)));}
export function firstMatch(actions,f){for(const a of actions)for(const p of f??[])if(actionMatches(p,a))return{action:a,pattern:p};return null;}
export function urlOrigin(url){const s=String(url??"").trim();if(!s)return null;if(/^about:(blank|srcdoc)$/i.test(s))return s.toLowerCase();const n=/^[a-z][a-z0-9+.-]*:\/\//i.test(s)||/^about:/i.test(s)?s:`https://${s}`;try{const u=new URL(n);return(u.protocol==="about:"?u.href:u.origin&&u.origin!=="null"?u.origin:`${u.protocol}//${u.host}`).toLowerCase();}catch{return null;}}
export function originAllowed(origin,allowed=[]){const f=(allowed??[]).filter(Boolean);if(String(origin??"").toLowerCase()==="file://")return f.some((p)=>String(p).trim().toLowerCase()==="file://");return!f.length||(Boolean(origin)&&f.some((p)=>globMatch(p,String(origin).toLowerCase())));}
const g={"Page.navigate":["navigate"],"Page.navigateToHistoryEntry":["navigate"],"Target.createTarget":["navigate","tabs_open"],"DOM.setFileInputFiles":["upload_file"],"Page.setDownloadBehavior":["downloads"],"Browser.setDownloadBehavior":["downloads"],"Network.setCookie":["session_import","cookies:set"],"Network.setCookies":["session_import","cookies:set"],"Storage.setCookies":["session_import","cookies:set"],"Network.deleteCookies":["cookies:delete"],"Storage.deleteCookies":["cookies:delete"],"Storage.clearCookies":["cookies:delete"],"Network.getAllCookies":["session_export","cookies:get"],"Storage.getCookies":["session_export","cookies:get"],"Network.getCookies":["cookies:get"],"Runtime.evaluate":["evaluate"],"Runtime.callFunctionOn":["evaluate"],"Network.getResponseBody":["network:body"],"Page.captureScreenshot":["screenshot:unredacted"]};
export function actionsFor(tool,args={}){const b=String(tool??""),out=new Set([b]);if(typeof args.action==="string"&&args.action.trim())out.add(`${b}:${args.action.trim()}`);if(b==="click"){const hint=`${args.selector??""} ${args.healName??""} ${args.text??""}`;if(flag(args.submit)||String(args.type??"").trim().toLowerCase()==="submit"||/(?:^|[^a-z])submit/i.test(hint)||/[a-z]S(?:ubmit|UBMIT)/.test(hint))out.add("click:submit");}if(b==="fill_form"&&flag(args.submit))out.add("fill_form:submit");if(b==="fill_form"&&Array.isArray(args.fields)&&args.fields.some((f)=>Array.isArray(f?.files)&&f.files.length>0))out.add("upload_file");if(b==="type"&&flag(args.submit))out.add("type:submit");if(b==="emulate"){const sub=String(args.action??"").trim().toLowerCase();if(sub==="upload_image"||sub==="file_upload")out.add("upload_file");if(sub==="computer"){const ca=String(args.computerAction||args.subAction||(args.action!=="computer"?args.action:"screenshot")).trim().toLowerCase();if(["left_click","right_click","double_click","triple_click","middle_click"].includes(ca)){out.add("click");if(flag(args.submit))out.add("click:submit");}else if(ca==="type"){out.add("type");if(flag(args.submit))out.add("type:submit");}else if(ca==="key"){out.add("press_key");}else if(ca==="screenshot"||ca==="zoom"){out.add("screenshot");out.add("screenshot:unredacted");}}}if(args.redactSensitive===false){if(b==="screenshot")out.add("screenshot:unredacted");if(b==="visual_diff"){out.add("visual_diff:unredacted");out.add("screenshot:unredacted");}}if(b==="webmcp_call"&&typeof args.name==="string"&&args.name.trim())out.add(`webmcp_call:${args.name.trim()}`);if(b==="cdp_raw"&&args.method){out.add(`cdp_raw:${args.method}`);for(const eq of g[String(args.method)]??[])out.add(eq);}return[...out];}
const h=(r)=>list(r).map((v)=>String(v??"").trim()).filter(Boolean),domUrl=(d,p)=>{const x=String(d??"").replace(/^\./,"").trim();return x?`https://${x}${p??"/"}`:null;};
export function targetOrigins(tool,args={},ctx={}){const out=[],add=(u)=>out.push(urlOrigin(u)),addHistory=()=>{if(ctx.historyTargetUrl?.noHistory!==true)add(ctx.historyTargetUrl??null);};if(tool==="navigate"){const action=String(args.url??"").trim().toLowerCase();if(action==="back"||action==="forward")addHistory();else add(args.url);}else if(tool==="tabs_open")add(args.url);if(tool==="navigate_back"||tool==="navigate_forward")addHistory();if(tool==="network"&&typeof args.action==="string"&&args.action.startsWith("guard_")){for(const origin of Array.isArray(args.origins)?args.origins:[])add(origin);}if(tool==="downloads"&&(args.action==="start"||args.url!==undefined))add(args.url);if(tool==="cookies"){const a=String(args.action??"get").toLowerCase();if(args.url)add(args.url);if(args.domain&&a!=="get")add(domUrl(args.domain,args.path));if(!args.url&&!(args.domain&&a!=="get"))add(ctx.tabUrl??null);}if(tool==="cdp_raw"){const m=String(args.method??""),p=args.params&&typeof args.params==="object"?args.params:{};if(m==="Page.navigate"||m==="Target.createTarget")add(p.url);if(m==="Network.setCookie"||m==="Network.deleteCookies"||m==="Storage.deleteCookies"){if(p.url)add(p.url);if(p.domain)add(domUrl(p.domain,p.path));if(!p.url&&!p.domain)add(null);}if(m==="Storage.clearCookies")add(ctx.tabUrl??null);if(m==="Network.setCookies"||m==="Storage.setCookies")for(const c of Array.isArray(p.cookies)?p.cookies:[])add(c?.url?c.url:c?.domain?domUrl(c.domain,c.path):null);if(m==="Network.getCookies"||m==="Storage.getCookies"){const us=Array.isArray(p.urls)?p.urls:p.url?[p.url]:[];if(us.length)for(const u of us)add(u);else add(ctx.tabUrl??null);}}if(tool==="session_export"){const j=h(args.origins);if(j.length)for(const o of j)add(o);else add(ctx.tabUrl??null);}if(tool==="session_import"){const d=args.data&&typeof args.data==="object"?args.data:{};for(const o of[...h(d.origins),...Object.keys(d.localStorage??{})])add(o);}if(tool==="cdp_raw"&&String(args.method??"")==="Page.navigateToHistoryEntry")addHistory();if(!out.length&&(ctx.currentDocument===true&&!ctx.tabUrl||/^file:/i.test(String(ctx.tabUrl??""))))add(ctx.tabUrl??null);return uniq(out);}
function resolveClientId(clientId,args){
  const raw=clientId??args?.__clientId;
  if(raw===undefined||raw===null)return"default";
  const trimmed=String(raw).trim();
  return trimmed||"default";
}
function approvalActionKey(confirmAction,actions){
  const key=normA(confirmAction);
  if(key.includes(":"))return key;
  const prefix=`${key}:`;
  const sub=actions.map(normA).find((a)=>a.startsWith(prefix));
  return sub||key;
}
function isRemembered(clientId,actionKey){
  return Boolean(approvals.get(clientId)?.has(actionKey));
}
function recordApproval(clientId,actionKey){
  const area=syncArea();
  clientEpochs.set(clientId,(clientEpochs.get(clientId)??0)+1);
  let clientMap=approvals.get(clientId);
  if(!clientMap){clientMap=new Map();approvals.set(clientId,clientMap);}
  clientMap.set(actionKey,Date.now());
  persistApprovals(area);
}
function isNeverRemembered(actionKey,actions,policy){
  const custom=policy?.neverRemember;
  return Boolean(
    firstMatch([actionKey],DEFAULT_NEVER_REMEMBER)||
    firstMatch([actionKey],custom)||
    firstMatch(actions,DEFAULT_NEVER_REMEMBER)||
    firstMatch(actions,custom)
  );
}
export function checkPolicy(policy,{tool,args={},tabUrl,historyTargetUrl,currentDocument=false,clientId,dryRun=false}={}){
  const p=policy??POLICY_DEFAULTS;
  const actions=actionsFor(tool,args);
  const origins=targetOrigins(tool,args,{tabUrl,historyTargetUrl,currentDocument});
  const cid=resolveClientId(clientId,args);
  const no=(code,reason,message,hint,details,extra={})=>({ok:false,code,reason,message,hint,details,...extra});
  const historyNavigation=tool==="navigate_back"||tool==="navigate_forward"||tool==="navigate"&&["back","forward"].includes(String(args.url??"").trim().toLowerCase())||tool==="cdp_raw"&&String(args.method??"")==="Page.navigateToHistoryEntry";
  if(historyNavigation&&origins.includes(null))return no(E.POLICY_DENIED,"history_target_unknown","History destination could not be resolved.","Inspect navigation history before retrying.",{reason:"history_target_unknown",origin:null,tool});
  for(const origin of origins){
    if(p.broken)return no(E.POLICY_DENIED,"allowlist_broken","allowedOrigins co entry khong hop le va bi fail closed.","Sua allowedOrigins trong popup.",{reason:"allowlist_broken",origin,allowedOrigins:[],tool});
    if(!originAllowed(origin,p.allowedOrigins))return no(E.POLICY_DENIED,"origin_not_allowed",`Origin ${origin??"(unknown)"} bi policy chan.`,"Them origin vao allowedOrigins trong popup.",{reason:"origin_not_allowed",origin,allowedOrigins:p.allowedOrigins,tool});
  }
  const barred=firstMatch(actions,p.denied);
  if(barred)return no(E.POLICY_DENIED,"action_denied",`Action "${barred.action}" bi policy "${barred.pattern}" chan.`,"Sua denied trong policy popup.",{reason:"action_denied",action:barred.action,pattern:barred.pattern,tool,actions});
  const confirm=firstMatch(actions,p.requireConfirm)??firstMatch(actions,DEFAULT_REQUIRE_CONFIRM);
  if(confirm){
    syncArea();
    const actionKey=approvalActionKey(confirm.action,actions);
    const never=isNeverRemembered(actionKey,actions,p);
    const rememberable=!never&&Boolean(firstMatch([actionKey],p.requireConfirmRemembered));
    if(args?.confirm===true){
      if(rememberable&&!dryRun)recordApproval(cid,actionKey);
    }else if(!rememberable||!isRemembered(cid,actionKey)){
      return no(E.CONFIRM_REQUIRED,"confirm_required",`Action "${confirm.action}" can confirm:true (policy "${confirm.pattern}").`,"Goi lai CHINH tool do voi confirm:true.",{reason:"confirm_required",action:confirm.action,pattern:confirm.pattern,tool,actions,confirmArg:"confirm:true",neverRemembered:never},{neverRemembered:never});
    }
    return{ok:true,actions,origins,neverRemembered:never};
  }
  return{ok:true,actions,origins};
}
export function enforcePolicy(policy,call){const d=checkPolicy(policy,call);if(!d.ok)throw new ToolError(d.code,d.message,{hint:d.hint,details:d.details});return d;}
export function revokeFailedApproval(policy,call){const p=policy??POLICY_DEFAULTS;const args=call?.args??{};if(args.confirm!==true)return false;const actions=actionsFor(call.tool,args);const confirm=firstMatch(actions,p.requireConfirm)??firstMatch(actions,DEFAULT_REQUIRE_CONFIRM);if(!confirm)return false;const actionKey=approvalActionKey(confirm.action,actions);if(isNeverRemembered(actionKey,actions,p)||!firstMatch([actionKey],p.requireConfirmRemembered))return false;const cid=resolveClientId(call.clientId,args);const m=approvals.get(cid);if(!m||!m.has(actionKey))return false;m.delete(actionKey);if(!m.size)approvals.delete(cid);persistApprovals(syncArea());return true;}
