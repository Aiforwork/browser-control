function fitTextProbe(selector) {
  let root=document.body||document.documentElement;
  if(selector) {
    let scope=document;
    const parts=selector.split(/\s*>>>\s*/);
    for(let i=0;i<parts.length;i++) {
      root=scope?.querySelector?.(parts[i])??null;
      if(!root)break;
      scope=root.shadowRoot??root;
    }
  }
  if(!root)return {error:"Selected content was not found."};
  const excluded=new Set(["NAV","FOOTER","ASIDE","SCRIPT","STYLE","NOSCRIPT"]);
  const blocks=new Set(["P","PRE","BLOCKQUOTE","LI","TD","TH","H1","H2","H3","H4","H5","H6"]);
  const candidates=[];
  const stack=[{node:root,owner:null,link:false,semantic:false,entered:false,index:0}];
  let visitedNodes=0,examinedChars=0,excludedBlocks=0,scanExhaustive=true;
  const makeCandidate=(tag,semantic)=>{
    if(candidates.length>=500){scanExhaustive=false;return null;}
    const c={tag,semantic,parts:[],chars:0,linkChars:0,elements:1};
    candidates.push(c);
    return c;
  };
  while(stack.length) {
    const f=stack[stack.length-1],node=f.node;
    if(!f.entered) {
      if(visitedNodes>=5000){scanExhaustive=false;break;}
      visitedNodes++;
      if(node.nodeType===3) {
        const raw=String(node.nodeValue??"");
        if(raw) {
          const remaining=200000-examinedChars;
          if(raw.length>remaining)scanExhaustive=false;
          let end=Math.min(raw.length,remaining);
          if(end>0&&end<raw.length&&/[\uD800-\uDBFF]/.test(raw[end-1])&&/[\uDC00-\uDFFF]/.test(raw[end]))end--;
          const text=raw.slice(0,end);
          examinedChars+=end;
          if(text.trim()) {
            const c=f.owner??makeCandidate(node.parentNode?.tagName||"DIV",f.semantic);
            if(!c)break;
            c.parts.push(text);
            c.chars+=text.length;
            if(f.link)c.linkChars+=text.length;
          }
          if(!scanExhaustive)break;
        }
        stack.pop();
        continue;
      }
      if(node.nodeType!==1){stack.pop();continue;}
      const tag=node.tagName||"";
      const style=getComputedStyle(node);
      if(excluded.has(tag)||style.display==="none"||style.visibility==="hidden") {
        excludedBlocks++;
        stack.pop();
        continue;
      }
      f.semantic=f.semantic||tag==="ARTICLE"||tag==="MAIN";
      f.link=f.link||tag==="A";
      if(!f.owner&&blocks.has(tag)) {
        f.owner=makeCandidate(tag,f.semantic);
        if(!f.owner)break;
      } else if(f.owner)f.owner.elements++;
      f.entered=true;
    }
    const child=f.node.childNodes?.[f.index++];
    if(child)stack.push({node:child,owner:f.owner,link:f.link,semantic:f.semantic,entered:false,index:0});
    else stack.pop();
  }
  let removedBlocks=0;
  const kept=[];
  for(const c of candidates) {
    const text=c.parts.join(" ").replace(/\s+/g," ").trim();
    if(!text)continue;
    const linkDensity=c.linkChars/Math.max(c.chars,1);
    const textDensity=Math.min(1,text.length/Math.max(c.chars+c.elements*12,1));
    const base=/^H[1-6]$/.test(c.tag)||c.tag==="P"||c.tag==="PRE"?1:c.tag==="BLOCKQUOTE"?0.9:c.tag==="LI"?0.7:0.6;
    const tagWeight=Math.min(1,base+(c.semantic?0.15:0));
    const score=0.4*textDensity+0.4*(1-linkDensity)+0.2*tagWeight;
    if((text.length>=20||/^H[1-6]$/.test(c.tag))&&linkDensity<=0.5&&score>=0.45)kept.push(text);
    else removedBlocks++;
  }
  return {text:kept.join("\n\n"),threshold:0.45,removedBlocks,excludedBlocks,visitedNodes,examinedChars,scannedBlocks:candidates.length,scanExhaustive};
}

// Inspection tools: snapshot/read_text/evaluate/cdp_raw (P2d).
import { pageToolError, pageUrlFor } from "../page-error.js";
async function throwPageError(M, id, exceptionDetails, expression) {
  const pageUrl = await pageUrlFor(id);
  throw pageToolError(exceptionDetails, { expression, tabId: id, pageUrl, console: M.getConsole?.(id, 40) ?? [] });
}
export function registerSnapshot({ TOOLS, o, O, captureSnapshot, M, store, N, num, bool, sanitizePromptInjectionText, truncate, a }) {
TOOLS.set("snapshot",async(args)=>{const id=await o(args);const revision=M.navRevision?.(id);const info=await O(id);const{record:_c,rendered:T,frames:_e,cache,controls:_ctl,controlScan:_ctlscan,controlsTruncated:_ctlt}=await captureSnapshot({cdp:M,store,clientId:N(args),tabId:id,url:info.url,title:info.title,source:"snapshot",maxNodes:num(args.maxNodes,200),offset:num(args.offset,0),interactiveOnly:bool(args.interactiveOnly,String(args.filter||"").toLowerCase()==="interactive"),depth:num(args.depth,20),includeText:bool(args.includeText,true),includeBoxes:bool(args.includeBoxes,false),diff:bool(args.diff,false),frames:bool(args.frames,true),maxFrames:num(args.maxFrames,5),force:bool(args.force,false),observation:args.observation===true,});const rawTxt=args.ref_id?T.text.split("\n").filter((ln,i)=>i===0||ln.includes(String(args.ref_id))).join("\n"):T.text;const san=sanitizePromptInjectionText(rawTxt);const t=truncate(san.text,num(args.maxChars??args.max_chars,a),"snapshot");
  const duplicates=(T.duplicates??[]).map(group=>({...group,role:sanitizePromptInjectionText(group.role).text,name:sanitizePromptInjectionText(group.name).text}));
  const safeDiff=typeof T.unifiedDiff==="string"?sanitizePromptInjectionText(T.unifiedDiff).text:null;
  const diffTooLarge=safeDiff!==null&&JSON.stringify(safeDiff).length>2048;
  return{text:t.text,data:{tabId:id,url:info.url,title:info.title,generation:_c.generation,...(args.observation===true?{observation:{identity:revision===M.navRevision?.(id)?_c.identity:null,revision:revision===M.navRevision?.(id)?revision:null,epoch:_c.epoch},controls:_ctl,controlScan:_ctlscan,controlsTruncated:_ctlt}:{}),count:_c.entries.length,shown:T.shown,nextOffset:T.nextOffset,mode:T.mode,delta:T.delta??null,merkle:T.merkle??null,duplicates,duplicatesTruncated:T.duplicatesTruncated??false,reused:T.reused??{used:false},unifiedDiff:diffTooLarge?null:safeDiff,unifiedDiffTruncated:T.unifiedDiffTruncated===true||diffTooLarge,changed:T.changed??null,cache:cache?.main??"miss",truncated:t.truncated,totalChars:t.totalChars,promptInjectionSanitizedCount:san.sanitizedCount,frames:[..._e.entries()].map(([alias,info])=>({alias,...info})),frameCount:_e.size,},};})
}
export function registerReadText({ TOOLS, o, K, H, dom, sanitizePromptInjectionText, truncate, num, articleTextProbeExpr, M, te, E, bool, store, N }) {
TOOLS.set("read_text",async(args)=>{const id=await o(args);const cached=store?.get?.(N(args),id)??null,// The capture's own proven revision, written by lib/ax.js (revEnd ==
// navRevision). No synthetic field exists; an unstable or foreign capture has
// no proven identity and therefore no token.
cachedRevision=cached?.identity?.mode==="proven"&&typeof cached.identity.revision==="string"&&cached.identity.revision?cached.identity.revision:null,pre=M.navRevision?.(id);const rawSel=args.itemSelector??args.selector;const selector=rawSel?String(rawSel):null;const includeShadow=bool(args.includeShadow,false);let B=K(id,args.frame);if(args.elementInfo===true||args.attribute==="*"||(typeof args.x==="number"&&typeof args.y==="number")){let entry=null;if(args.ref||args.element_index!==undefined){const t=await H(args,id);entry=t.entry;B=t.sessionId;}const info=await dom.getElementInfo(M,id,{backendNodeId:entry?.backendNodeId??null,selector,x:args.x??null,y:args.y??null,sessionId:B,});return{text:JSON.stringify(info),data:{tabId:id,ref:entry?.ref??null,frame:args.frame??null,elementInfo:info,...info,contentScope:"element_info",scanExhaustive:false},};}const rawMode=args.mode?String(args.mode).toLowerCase():(args.fields&&args.itemSelector?"extract":"text");const mode=rawMode==="structured_query"?"extract":rawMode;if(mode==="fit"){
  const fit=await M.send(id,"Runtime.evaluate",{expression:`(${fitTextProbe.toString()})(${JSON.stringify(selector)})`,returnByValue:true},{sessionId:B});
  if(fit?.exceptionDetails)await throwPageError(M,id,fit.exceptionDetails,"read_text:fit");
  const result=fit?.result?.value??{};
  if(result.error)throw te(E.BAD_ARGS,"Selected content was not found.");
  const clean=sanitizePromptInjectionText(result.text??"");
  const maximum=Math.max(200,Math.floor(num(args.maxChars??args.max_chars,20000)||20000));
  let end=Math.min(clean.text.length,maximum);
  if(end>0&&end<clean.text.length&&/[\uD800-\uDBFF]/.test(clean.text[end-1])&&/[\uDC00-\uDFFF]/.test(clean.text[end]))end--;
  const partial=end<clean.text.length;
  const output={text:clean.text.slice(0,end)+(partial?`\n... [da cat ${clean.text.length-end} ky tu cua read_text:fit; tong ${clean.text.length}]`:""),truncated:partial,totalChars:clean.text.length};
  const {text:_text,...metadata}=result;
  return {text:output.text||"(khong co text)",data:{tabId:id,...metadata,contentScope:"fit",scanExhaustive:result.scanExhaustive===true&&!output.truncated,selector,frame:args.frame??null,length:output.text.length,totalChars:output.totalChars,truncated:output.truncated,promptInjectionSanitizedCount:clean.sanitizedCount}};
}if(mode==="article"){const ra=await M.send(id,"Runtime.evaluate",{expression:articleTextProbeExpr(),returnByValue:true},{sessionId:B});if(ra?.exceptionDetails)await throwPageError(M,id,ra.exceptionDetails,"read_text:article");const va=ra?.result?.value??{};const sa=sanitizePromptInjectionText(va.text??"");const ta=truncate(sa.text,num(args.maxChars??args.max_chars,50000),"read_text:article");return{text:ta.text||"(khong co text)",data:{tabId:id,...va,text:ta.text,length:ta.text.length,totalChars:ta.totalChars,truncated:ta.truncated,promptInjectionSanitizedCount:sa.sanitizedCount,frame:args.frame??null,contentScope:"article",scanExhaustive:false}};}if(mode!=="text"){if(!["markdown","tables","links","forms","structured","extract"].includes(mode))throw te(E.BAD_ARGS,`mode: ${rawMode}`);const maxItems=Math.min(500,Math.max(1,num(args.maxItems,mode==="tables"?20:mode==="links"?100:30))),fm=args.fields&&typeof args.fields==="object"&&!Array.isArray(args.fields)?args.fields:null;const r2=await M.send(id,"Runtime.evaluate",{expression:`(()=>{const sel=${JSON.stringify(selector)},mode=${JSON.stringify(mode)},cap=${maxItems},fm=${JSON.stringify(fm)},qd=(s,r=document)=>{const p=String(s).split(/\\s*>>>\\s*/);let c=r,e=null;for(let i=0;i<p.length;i++){e=c?.querySelector?.(p[i])??null;if(!e)return null;if(i<p.length-1)c=e.shadowRoot??e;}return e;},root=sel?qd(sel):(document.body||document.documentElement);if(!root)return{error:'Khong tim thay selector: '+sel};let clipped=false;const limit=(v,n)=>{if(v.length>n)clipped=true;return v.slice(0,n);};const url=limit(String(location.href||''),300),title=limit(String(document.title||''),200),cl=(s,n=120)=>limit(String(s??'').replace(/\\s+/g,' ').trim(),n),qa=(s,el=root)=>Array.from(el.querySelectorAll(s));if(mode==='extract'){const qda=(s)=>{if(!s)return[root];const p=String(s).split(/\\s*>>>\\s*/);if(p.length===1)return limit(qa(s,document),cap);const host=qd(p.slice(0,-1).join(' >>> '));return host?limit(Array.from((host.shadowRoot??host).querySelectorAll(p.at(-1))),cap):[];};const pick=(el,sp)=>{const[s,at]=String(sp||'').split('@'),t=s?qd(s,el):el;if(!t)return null;return at?(at==='html'?cl(t.innerHTML,500):cl(t.getAttribute?.(at)??t[at]??'',300)):cl(t.innerText??t.textContent??t.value??'',300);};const items=qda(sel).map(el=>fm?Object.fromEntries(Object.entries(fm).map(([k,v])=>[k,pick(el,v)])):{text:cl(el.innerText,300),href:el.href||el.querySelector?.('a[href]')?.href||null});return{url,title,mode,count:items.length,items,text:JSON.stringify(items),scanExhaustive:!clipped};}const getTables=(lim)=>limit(qa('table,[role="table"],[role="grid"]'),lim).map((tb,index)=>{const headers=qa('thead th,tr:first-child th,[role="columnheader"]',tb).map(c=>cl(c.innerText,80)),allRows=qa('tbody tr,tr,[role="row"]',tb).map(r=>qa('td,[role="cell"],[role="gridcell"]',r).map(c=>cl(c.innerText,120))).filter(r=>r.length>0);return{index,caption:cl(tb.querySelector('caption')?.innerText||tb.getAttribute?.('aria-label'),120)||null,headers,rows:limit(allRows,50),rowCount:allRows.length};});const getLinks=(lim)=>limit(qa('a[href]'),lim).map(a=>({text:cl(a.innerText||a.getAttribute('aria-label')||a.title),href:limit(String(a.href||''),300),external:Boolean(a.host&&a.host!==location.host),id:a.id||null}));const mf=(el)=>({tag:(el.tagName||'').toLowerCase(),type:(el.type||el.tagName||'').toLowerCase(),name:el.name||null,id:el.id||null,label:cl(el.labels?.[0]?.innerText||el.getAttribute?.('aria-label')||el.placeholder,80)||null,required:Boolean(el.required),value:el.type==='password'?'[REDACTED]':cl(el.value,100),selector:el.id?'#'+el.id:el.name?el.tagName.toLowerCase()+'[name='+JSON.stringify(el.name)+']':el.tagName.toLowerCase()});const getForms=(lim)=>{const fEls=limit(qa('form'),lim);if(fEls.length)return fEls.map(f=>({id:f.id||null,name:f.getAttribute('name')||null,action:f.getAttribute('action')||'',method:(f.getAttribute('method')||'get').toLowerCase(),fields:limit(qa('input,select,textarea,button[type="submit"]',f),40).map(mf)}));const inp=limit(qa('input,select,textarea'),40);return inp.length?[{id:null,name:null,action:'',method:'get',fields:inp.map(mf)}]:[];};const getMd=()=>{const out=[];for(const el of qa('h1,h2,h3,h4,h5,h6,p,li,pre,a[href]')){const t=(el.tagName||'').toUpperCase();if(/^H[1-6]$/.test(t))out.push('#'.repeat(Number(t[1]))+' '+cl(el.innerText,200));else if(t==='LI')out.push('- '+cl(el.innerText,200));else if(t==='PRE')out.push('\`\`\`\\n'+limit(String(el.innerText||'').trim(),600)+'\\n\`\`\`');else if(t==='P')out.push(cl(el.innerText,400));else if(t==='A'&&!el.closest('p,li,h1,h2,h3,h4,h5,h6,table'))out.push('['+cl(el.innerText||el.href,80)+']('+limit(String(el.href||''),200)+')');}for(const tb of getTables(5)){if(tb.headers.length){out.push('| '+tb.headers.join(' | ')+' |');out.push('| '+tb.headers.map(()=>'---').join(' | ')+' |');}for(const r of limit(tb.rows,10))out.push('| '+r.join(' | ')+' |');}return out.join('\\n\\n')||String(root.innerText||'').trim();};if(mode==='markdown')return{url,title,mode,text:getMd(),scanExhaustive:!clipped};if(mode==='tables'){const tables=getTables(cap);return{url,title,mode,count:tables.length,tables,text:JSON.stringify(tables),scanExhaustive:!clipped};}if(mode==='links'){const links=getLinks(cap);return{url,title,mode,count:links.length,links,text:links.map(l=>'- ['+(l.text||l.href)+']('+l.href+')').join('\\n'),scanExhaustive:!clipped};}if(mode==='forms'){const forms=getForms(cap);return{url,title,mode,count:forms.length,forms,text:JSON.stringify(forms),scanExhaustive:!clipped};}const qm=(s)=>document.querySelector(s)?.content,meta={description:cl(qm('meta[name="description"]'),240),ogTitle:cl(qm('meta[property="og:title"]'),200),ogDescription:cl(qm('meta[property="og:description"]'),240),canonical:limit(String(document.querySelector('link[rel="canonical"]')?.href||''),300),lang:String(document.documentElement?.lang||''),jsonLdCount:qa('script[type="application/ld+json"]',document).length},headings=limit(qa('h1,h2,h3'),40).map(h=>({level:Number(h.tagName[1]),text:cl(h.innerText,140)})),tables=getTables(10),forms=getForms(10),links=getLinks(30),md=limit(getMd(),4000);return{url,title,mode:'structured',meta,headings,tables,forms,links,markdownPreview:md,text:md,scanExhaustive:!clipped};})()`,returnByValue:true},{sessionId:B});if(r2?.exceptionDetails)await throwPageError(M,id,r2.exceptionDetails,`read_text:${mode}`);const v2=r2?.result?.value??{};if(v2.error)throw te(E.BAD_ARGS,v2.error);const t2=truncate(v2.text??"",num(args.maxChars??args.max_chars,20000),`read_text:${mode}`);const obs=args.observation===true&&cached?.identity?.mode==="proven"&&cachedRevision!==null&&cachedRevision===pre&&pre===M.navRevision?.(id)&&cached.epoch===M.pageEpoch?.(id)?{identity:cached.identity,revision:cachedRevision,epoch:cached.epoch}:null;return{text:t2.text||"(khong co text)",data:{tabId:id,...v2,mode:rawMode,text:t2.text,length:t2.text.length,totalChars:t2.totalChars,truncated:t2.truncated,selector,itemSelector:args.itemSelector??null,frame:args.frame??null,contentScope:mode==="tables"?"table":mode,scanExhaustive:v2.scanExhaustive===true&&!t2.truncated,...(args.observation===true?{observation:obs}:{})}};}const res=await M.send(id,"Runtime.evaluate",{expression:`(()=>{const sel=${JSON.stringify(selector)};const root=sel?(sel.includes('>>>')?sel.split(/\\s*>>>\\s*/).reduce((r,s,i,a)=>{const e=r?.querySelector?.(s)??null;return i<a.length-1?(e?.shadowRoot??e):e;},document):document.querySelector(sel)):document.body;if(!root)return{error:'Khong tim thay selector: '+sel};if(!${includeShadow}&&root.innerText!==undefined)return{text:root.innerText};const chunks=[];const walk=(node)=>{if(!node)return;if(node.nodeType===3){chunks.push(node.textContent);return;}if(node.nodeType!==1)return;const tag=node.tagName;if(tag==='SCRIPT'||tag==='STYLE'||tag==='NOSCRIPT')return;const st=getComputedStyle(node);if(st.display==='none'||st.visibility==='hidden')return;if(node.shadowRoot)walk(node.shadowRoot);for(const c of node.childNodes)walk(c);if(/^(P|DIV|LI|TR|H[1-6]|SECTION|ARTICLE|HEADER|FOOTER|BR)$/.test(tag))chunks.push('\\n');};walk(root);return{text:chunks.join('').replace(/\\n{3,}/g,'\\n\\n').trim()};})()`,returnByValue:true,},{sessionId:B},);if(res?.exceptionDetails)await throwPageError(M,id,res.exceptionDetails,"read_text");const value=res?.result?.value??{};if(value.error)throw te(E.BAD_ARGS,value.error);const sanT=sanitizePromptInjectionText(value.text??"");const t=truncate(sanT.text,num(args.maxChars??args.max_chars,20000),"read_text");return{text:t.text||"(khong co text)",data:{tabId:id,length:t.text.length,totalChars:t.totalChars,truncated:t.truncated,promptInjectionSanitizedCount:sanT.sanitizedCount,selector,frame:args.frame??null,contentScope:"page_text",scanExhaustive:!includeShadow&&!t.truncated},};})
}
export function registerEvaluate({ TOOLS, o, te, E, K, M, bool, num, sanitizeJsOutput, jsonBrief, truncate, a }) {
TOOLS.set("evaluate",async(args)=>{const id=await o(args);const expr=args.expression??args.text;if(!expr)throw te(E.BAD_ARGS,"Can expression");const B=K(id,args.frame);let res=await M.send(id,"Runtime.evaluate",{expression:String(expr),returnByValue:true,awaitPromise:bool(args.awaitPromise,true),userGesture:bool(args.userGesture,false),...(bool(args.replMode,false)?{replMode:true}:{})},{timeoutMs:num(args.timeoutMs,30000),sessionId:B},);if(res?.exceptionDetails&&/Illegal return statement/i.test(res.exceptionDetails.exception?.description||res.exceptionDetails.text||"")){res=await M.send(id,"Runtime.evaluate",{expression:`(async()=>{\n${String(expr)}\n})()`,returnByValue:true,awaitPromise:true,userGesture:bool(args.userGesture,false)},{timeoutMs:num(args.timeoutMs,30000),sessionId:B});}if(res?.exceptionDetails)await throwPageError(M,id,res.exceptionDetails,String(expr));const rawVal=res?.result?.value;const value=bool(args.redactSecrets,false)?sanitizeJsOutput(rawVal):rawVal;if(value===undefined){return{text:`undefined\n${jsonBrief(res?.result??res,500)}`,data:{tabId:id,value:null,raw:res,frame:args.frame??null},};}const t=truncate(typeof value==="string"?value:JSON.stringify(value,null,2),num(args.maxChars,a),"ket qua evaluate");return{text:t.text,data:{tabId:id,value,truncated:t.truncated,redactedSecrets:bool(args.redactSecrets,false),frame:args.frame??null}};})
}
import { j } from "../tools-core.js";
import { inspectCanvases } from "../human/canvas-probe.mjs";
async function assertFileUrlAccess(url,te,E){if(!/^file:/i.test(String(url??"")))return;const api=globalThis.chrome?.extension?.isAllowedFileSchemeAccess;let allowed=null;try{if(typeof api==="function")allowed=await api()}catch{}if(allowed===true)return;const id=String(globalThis.chrome?.runtime?.id??"");const details={capability:"file_scheme_access",available:false,reason:allowed===false?"file_access_disabled":"file_access_state_unknown",needsUserAction:true,...(id?{settingsUrl:`chrome://extensions/?id=${encodeURIComponent(id)}`}:{})};throw te(E.UNSUPPORTED,"Chrome chua cap quyen file URL cho extension.",{hint:"Mo chrome://extensions, chon extension nay va bat Allow access to file URLs; sau do thu lai.",details})}
export function registerCdpRaw({ TOOLS, o, te, E, _b, M, num, jsonBrief }) {
TOOLS.set("cdp_raw",async(args)=>{const id=await o(args);if(!args.method)throw te(E.BAD_ARGS,"Can method");const _E=_b()??{};if(_E.allowRawCdp===false){throw te(E.UNSUPPORTED,"cdp_raw disabled");}let params=args.params??{};if(/^(Page\.navigate|Target\.createTarget)$/i.test(String(args.method))&&params.url!==undefined){const target=j(params.url);await assertFileUrlAccess(target,te,E);params={...params,url:target};}const res=await M.send(id,args.method,params,{timeoutMs:num(args.timeoutMs,30000)});const value=res?.result?.value;return{text:`CDP ${args.method}\n${jsonBrief(value!==undefined?value:res,2000)}`,data:{tabId:id,method:args.method,result:res,value},};})
}
export function registerCanvasInspect({ TOOLS, o, K, M, num, bool, sleep }) {
TOOLS.set("canvas_inspect",async(args={})=>{
  const id=await o(args);
  const sessionId=args.frame?K(id,args.frame):null;
  const out=await inspectCanvases(M,id,{
    frame:args.frame??null,
    sessionId,
    allFrames:bool(args.allFrames,true),
    selector:args.selector?String(args.selector):null,
    minSize:num(args.minSize,32),
    includeShadow:bool(args.includeShadow,true),
    probeInk:bool(args.probeInk,false),
    undoProbe:bool(args.undoProbe,true),
    probePoint:args.probePoint??null,
    sleep,
  });
  const p=out.primary;
  const summary=p
    ?`Canvas (${out.totalFound} found): ${p.selectorHint} ${p.rect.width}x${p.rect.height} @(${p.rect.x},${p.rect.y}) DPR=${p.intrinsic.dprX}x${p.intrinsic.dprY} hitFree=${p.hitFree}/5 ptr=${out.recommendedPointerMode}`
    :`No drawing canvas found (${out.framesScanned} frame(s) scanned)`;
  return{text:summary,data:out};
});
}
