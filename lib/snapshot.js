import{makeRef}from"./refs.js";import{computeSnapshotMerkleDiff}from"./perception.js";
export const INTERACTIVE_ROLES=new Set(["button","link","textbox","searchbox","checkbox","radio","combobox","listbox","option","menuitem","menuitemcheckbox","menuitemradio","tab","switch","slider","spinbutton","treeitem","disclosuretriangle","togglebutton","popupbutton",]);const c=new Set(["dialog","alertdialog","form","region","main","navigation","banner","contentinfo","search","complementary","article","list","table","group","toolbar","menu","menubar","tablist","tree","grid","log","status","alert","progressbar","figure","note","application",]);const o=new Set(["StaticText","text","InlineTextBox"]);const j=new Set(["RootWebArea","WebArea","none","presentation","LineBreak","InlineTextBox","paragraph","generic","Section",]);const C=160;const u=120;const MAX_URL=100;
const SELECTED_ROLES=new Set(["option","menuitem","menuitemcheckbox","menuitemradio","listbox","combobox"]);function z(ax){if(!ax)return"";if(typeof ax==="string")return ax;return typeof ax.value==="string"?ax.value:"";}function G(ax){const out={};for(const p of ax.properties??[]){if(!p?.name)continue;out[p.name]=p.value?.value!==undefined?p.value.value:p.value;}return out;}function clip(s,n){const t=String(s??"").replace(/\s+/g," ").trim();return t.length>n?`${t.slice(0, n - 1)}…`:t;}function L(tree){const nodes=tree?.nodes??[];const I=new Map();for(const n of nodes)I.set(n.nodeId,n);const roots=nodes.filter((n)=>!n.parentId);const D=new Set();const F=[];const q=(node,depth)=>{if(!node||D.has(node.nodeId))return;D.add(node.nodeId);F.push({node,depth});const J=node.childIds??[];if(J.length){for(const id of J)q(I.get(id),depth+1);}};for(const r of roots.length?roots:nodes.slice(0,1))q(r,0);for(const n of nodes)if(!D.has(n.nodeId))q(n,0);return F;}function flagsOf(role,props,observe=false){const out=[];const bool=(v)=>v===true||v==="true";if(bool(props.disabled))out.push("disabled");if(props.checked!==undefined)out.push(`checked=${props.checked === "mixed" ? "mixed" : bool(props.checked)}`);if(props.expanded!==undefined)out.push(`expanded=${bool(props.expanded)}`);if(observe&&SELECTED_ROLES.has(role)){if(props.selected===true)out.push("selected");else if(props.selected===false)out.push("selected=false");else out.push("selected=unknown");}else if(props.selected!==undefined&&props.selected!==false)out.push("selected");if(bool(props.required))out.push("required");if(bool(props.readonly))out.push("readonly");if(props.invalid&&props.invalid!=="false")out.push(`invalid=${props.invalid}`);if(props.pressed!==undefined)out.push(`pressed=${props.pressed}`);if(props.level!==undefined)out.push(`level=${props.level}`);if(props.haspopup)out.push("haspopup");if(role==="link"&&props.url)out.push(`url=${clip(props.url, MAX_URL)}`);return out;}
function obsProps(node){const out={};for(const p of node.properties??[]){if(!p?.name)continue;out[p.name]=p.value?.value!==undefined?p.value.value:p.value;}return out;}function obsClip(s,n){const t=String(s??"").replace(/\s+/g," ").trim();return t.length>n?`${t.slice(0, n - 1)}…`:t;}const OBS={nodes:2000,edges:4000,controls:20,options:200,labels:8,budget:4096};
const CONTROL_ROLES=new Set(["combobox","listbox","menu"]);
const COUNTED_ROLES=new Set(["option","menuitem","menuitemcheckbox","menuitemradio"]);
const POPUP_ROLES=new Set(["listbox","menu","MenuListPopup","tree"]);
const OBS_STRUCT={menulistpopup:"mlp","controls-relation":"ctl","self-listbox":"self",none:"none"};
const OBS_SCAN={complete:"c",partial:"p",absent:"a"};
const OBS_SEL={single:"s",multiple:"m",none:"n",unknown:"u"};function tri(v){return v===true?"1":v===false?"0":"?";}
function relatedBackendIds(prop){const out=[];for(const n of prop?.value?.relatedNodes??[]){const id=Number(n?.backendDOMNodeId??n?.backendNodeId);if(Number.isFinite(id)&&id>0&&!out.includes(id))out.push(id);}return out;}
function escapeTokenLabel(s){return String(s??"").replace(/\\/g,"\\\\").replace(/\|/g,"\\|").replace(/[\u0000-\u001F\u007F\u0085\u2028\u2029]/g,(ch)=>`\\u${ch.charCodeAt(0).toString(16).toUpperCase().padStart(4,"0")}`);}
function canonicalSummary(c){const counts=c.optionsCount===null?"?":String(c.optionsCount);const sel=c.selectedCount===null?"?":String(c.selectedCount);const labels=c.optionLabels.map(escapeTokenLabel);return[OBS_STRUCT[c.structure],tri(c.multiple),tri(c.expanded),counts,OBS_SCAN[c.scan],c.optionsCapHit?"1":"0",OBS_SEL[c.selectedState],sel,c.activeDescendantRef??"-",c.labelsTruncated?"1":"0",String(c.optionsWithoutBackendId),c.setSizeInAx==="present"?"p":"a",String(labels.length),...labels].join("|");}
export function observeControls(tree,{maxNodes=OBS.nodes,maxEdges=OBS.edges}={}){
  const nodes=Array.isArray(tree?.nodes)?tree.nodes:[];
  const limit=Math.min(nodes.length,Math.max(1,maxNodes));
  const index=new Map(),backends=new Map();
  for(let i=0;i<limit;i++){const n=nodes[i];if(!n||n.nodeId===undefined||n.nodeId===null)continue;if(!index.has(n.nodeId))index.set(n.nodeId,n);const b=Number(n.backendDOMNodeId);if(Number.isFinite(b)&&b>0&&!backends.has(b))backends.set(b,n);}
  const indexComplete=limit===nodes.length;
  const order=[],pos=new Map(),endPos=new Map(),visited=new Set();
  const isControl=(n)=>Boolean(n)&&n.ignored!==true&&CONTROL_ROLES.has(n.role?.value);
  let edges=0,cycle=0,missing=0,edgeCapHit=false,stopped=false;
  const controlStack=[],damage=new Map(),defectPos=[];
  const noteDefect=(kind)=>{const owner=controlStack[controlStack.length-1];const at=pos.get(owner);if(at!==undefined)defectPos.push(at);if(owner===undefined)return;const d=damage.get(owner)??{cycle:false,missing:false,unresolved:false};d[kind]=true;damage.set(owner,d);};
  const walk=(rootId)=>{
    const stack=[{id:rootId,entered:false,ci:0}];
    while(stack.length){
      const frame=stack[stack.length-1];
      const node=index.get(frame.id);
      if(!frame.entered){
        if(visited.has(frame.id)){stack.pop();continue;}
        visited.add(frame.id);pos.set(frame.id,order.length);order.push(node);
        if(isControl(node))controlStack.push(frame.id);
        frame.entered=true;frame.ci=0;frame.kids=Array.isArray(node.childIds)?node.childIds:[];
        continue;
      }
      if(stopped){if(isControl(node))controlStack.pop();stack.pop();continue;}
      if(frame.ci<frame.kids.length){
        const childId=frame.kids[frame.ci++];
        if(edges>=Math.max(1,maxEdges)){edgeCapHit=true;stopped=true;continue;}
        edges+=1;
        if(visited.has(childId)){cycle+=1;noteDefect("cycle");continue;}
        if(!index.has(childId)){if(indexComplete){missing+=1;noteDefect("missing");}else noteDefect("unresolved");continue;}
        stack.push({id:childId,entered:false,ci:0});
        continue;
      }
      endPos.set(frame.id,order.length-1);
      if(isControl(node))controlStack.pop();
      stack.pop();
    }
  };
  const hasParentInIndex=(n)=>n?.parentId!==undefined&&index.has(n.parentId);
  for(const id of index.keys())if(!hasParentInIndex(index.get(id)))walk(id);
  for(const id of index.keys())if(!visited.has(id))walk(id);
  const capped=nodes.length>limit||edgeCapHit;
  const nodesRemaining=capped?Math.max(0,nodes.length-visited.size):null;
  const built=[];
  let controlsObserved=0;
  for(let oi=0;oi<order.length;oi+=1){
    const node=order[oi];
    if(!isControl(node))continue;
    controlsObserved+=1;
    if(built.length>=OBS.controls)continue;
    built.push(buildControlRow(node,oi));
  }
  function buildControlRow(node,startIdx){
    const props=obsProps(node);
    const multiple=typeof props.multiselectable==="boolean"?props.multiselectable:null;
    const expanded=typeof props.expanded==="boolean"?props.expanded:null;
    const ownEnd=endPos.get(node.nodeId);
    let structure="none",targetId=null;
    const popupLimit=ownEnd===undefined?startIdx:ownEnd;
    for(let i=startIdx+1;i<=popupLimit;i+=1){
      const child=order[i];
      if(isControl(child)){const e=endPos.get(child.nodeId);i=e===undefined?popupLimit:e;continue;}
      if(child.role?.value==="MenuListPopup"){structure="menulistpopup";targetId=child.nodeId;break;}
    }
    if(structure==="none"){
      const rel=node.properties?.find((p)=>p?.name==="controls");
      if(rel){const ids=relatedBackendIds(rel);if(ids.length===1&&backends.has(ids[0])){const target=backends.get(ids[0]);if(POPUP_ROLES.has(target.role?.value)){structure="controls-relation";targetId=target.nodeId;}}}
    }
    if(structure==="none"&&(node.role?.value==="listbox"||node.role?.value==="menu")){structure="self-listbox";targetId=node.nodeId;}
    const base={ref:Number(node.backendDOMNodeId)>0?`e${Number(node.backendDOMNodeId)}`:null,role:node.role?.value,name:obsClip(node.name?.value??"",160),structure,multiple,expanded,nodeId:node.nodeId};
    if(structure==="none"){
      const cut=ownEnd===undefined;
      return finishRow({...base,scan:cut?"partial":"absent",optionsCount:null,optionsCapHit:cut,observedOptions:0,labels:[],labelsTruncated:false,selectedState:"unknown",selectedCount:null,activeDescendantRef:null,optionsWithoutBackendId:0,setSizeInAx:"absent"});
    }
    const start=pos.get(targetId),end=endPos.get(targetId);
    if(start===undefined||end===undefined)return finishRow({...base,scan:"partial",optionsCount:null,optionsCapHit:true,observedOptions:0,labels:[],labelsTruncated:false,selectedState:"unknown",selectedCount:null,activeDescendantRef:null,optionsWithoutBackendId:0,setSizeInAx:"absent",damaged:true});
    const options=[];let capHit=false,withoutBackendId=0,setsize=false;
    const nested=[];
    for(let i=start;i<=end;i+=1){
      const current=order[i];
      if(i!==start&&isControl(current)){const e=endPos.get(current.nodeId);if(e===undefined){capHit=true;break;}nested.push([i,e]);i=e;continue;}
      if(current?.ignored===true)continue;
      if(!COUNTED_ROLES.has(current?.role?.value??""))continue;
      if(options.length>=OBS.options){capHit=true;break;}
      options.push(current);
      const b=Number(current.backendDOMNodeId);
      if(!(Number.isFinite(b)&&b>0))withoutBackendId+=1;
      if(obsProps(current).setsize!==undefined)setsize=true;
    }
    const dmg=damage.get(node.nodeId);
    const intervalClosed=endPos.has(targetId);
    const truncated=!intervalClosed;
    // F9: a defect inside this owned interval (excluding nested owned intervals) is this control's defect.
    const inOwnedInterval=defectPos.some((p)=>p>=start&&p<=end&&!nested.some(([a,b])=>p>=a&&p<=b));
    const scan=dmg||capHit||truncated||inOwnedInterval?"partial":"complete";
    const optionsCapHit=capHit||truncated||Boolean(dmg?.unresolved);
    const optionLabels=options.slice(0,OBS.labels).map((n)=>obsClip(n.name?.value??"",160));
    let selectedState="unknown",selectedCount=null;
    if(scan==="complete"&&options.length){
      let trues=0,explicitFalses=0,bad=false;
      for(const option of options){const p=obsProps(option);if(!Object.prototype.hasOwnProperty.call(p,"selected")||typeof p.selected!=="boolean"){bad=true;break;}if(p.selected===true)trues+=1;else explicitFalses+=1;}
      if(!bad){if(trues===1){selectedState="single";selectedCount=1;}else if(trues>1){selectedState="multiple";selectedCount=trues;}else if(explicitFalses===options.length){selectedState="none";selectedCount=0;}}
    }
    let activeDescendantRef=null;
    const ad=node.properties?.find((p)=>p?.name==="activedescendant");
    if(ad){for(const id of relatedBackendIds(ad)){const target=backends.get(id);if(!target||target.ignored===true)continue;const ti=pos.get(target.nodeId);if(ti===undefined||ti<start||ti>end)continue;if(Number(target.backendDOMNodeId)>0){activeDescendantRef=`e${Number(target.backendDOMNodeId)}`;break;}}}
    const optionsCount=scan==="complete"||options.length?options.length:null;
    return finishRow({...base,scan,optionsCount,optionsCapHit,observedOptions:options.length,labels:optionLabels,labelsTruncated:options.length>OBS.labels,selectedState,selectedCount,activeDescendantRef,optionsWithoutBackendId:withoutBackendId,setSizeInAx:setsize?"present":"absent",nodeId:node.nodeId,damaged:Boolean(dmg)||inOwnedInterval});
  }
  function finishRow(row){
    const control={ref:row.ref,role:row.role,name:row.name,structure:row.structure,multiple:row.multiple,expanded:row.expanded,scan:row.scan,optionsCount:row.optionsCount,optionsCapHit:row.optionsCapHit===true,optionsWithoutBackendId:row.optionsWithoutBackendId??0,selectedState:row.selectedState,selectedCount:row.selectedCount,activeDescendantRef:row.activeDescendantRef,setSizeInAx:row.setSizeInAx,optionLabels:row.labels,labelsTruncated:row.labelsTruncated===true,visibilityMeasured:false,advisory:true,untrusted:true};
    const exact=row.scan==="complete"&&!row.optionsCapHit?`options=${row.observedOptions}`:"options=?";
    return {control,nodeId:row.nodeId,damaged:row.damaged===true,flags:[exact,`sel=${control.selectedState}/${control.selectedCount===null?"?":control.selectedCount}`,`ad=${control.activeDescendantRef??"-"}`,`scan=${control.scan}`,`sum=${canonicalSummary(control)}`]};
  }
  const defectsOf=(rows)=>rows.filter((r)=>r.damaged===true).length;
  const scanFor=(rows)=>({nodesVisited:visited.size,edgesFollowed:edges,cycleSkipped:cycle,missingChildren:missing,intervalDefects:defectsOf(rows),nodesRemaining,capped,controlsObserved,controlsEmitted:rows.length});
  const obsBytes=(value)=>new TextEncoder().encode(JSON.stringify(value)).length;
  const fits=(rows)=>obsBytes({controls:rows.map((r)=>r.control),controlScan:scanFor(rows),controlsTruncated:controlsObserved>rows.length})<=OBS.budget;
  const trimmed=[];
  for(const row of built){
    const next=[...trimmed,row];
    if(!fits(next))break;
    trimmed.push(row);
  }
  while(trimmed.length&&!fits(trimmed))trimmed.pop();
  const flagsByNode=new Map();
  for(const row of trimmed)flagsByNode.set(row.nodeId,row.flags);
  const controlScan={nodesVisited:visited.size,edgesFollowed:edges,cycleSkipped:cycle,missingChildren:missing,intervalDefects:defectsOf(trimmed),nodesRemaining,capped,controlsObserved,controlsEmitted:trimmed.length};
  return {controls:trimmed.map((r)=>r.control),controlScan,controlsTruncated:controlsObserved>trimmed.length,flagsByNode};
}export function buildEntries(tree,opts={}){const{interactiveOnly=false,maxDepth=20,includeText=true,frame=null,observation=false,controlFlags=null}=opts;const entries=[];const path=[];let k=null;const frameDepth=frame?1:0;for(const{node,depth}of L(tree)){const role=node.role?.value??"";const name=z(node.name);const value=z(node.value);const props=G(node);const isText=o.has(role);if(!node.ignored){let b=false;if(isText){b=includeText&&Boolean(name.trim())&&name.trim()!==k;if(!includeText)b=false;}else if(INTERACTIVE_ROLES.has(role)){b=true;}else if(role==="heading"||role==="img"||role==="image"||role==="video"||role==="audio"){b=Boolean(name||value);}else if(c.has(role)){b=Boolean(name);}else if(!j.has(role)){b=Boolean(name||value);}if(interactiveOnly&&!INTERACTIVE_ROLES.has(role))b=false;if(b&&depth<=maxDepth){const entry={role:isText?"text":role,name:clip(name,C),value:isText?"":clip(value,u),flags:isText?[]:flagsOf(role,props,observation),depth:frameDepth+depth,path:[...path],frame,backendNodeId:node.backendDOMNodeId??null,axNodeId:node.nodeId,};entry.ref=makeRef(entry,0);if(observation&&!isText&&controlFlags){const extra=controlFlags.get(node.nodeId);if(extra)entry.flags=[...entry.flags,...extra];}entries.push(entry);k=isText?name.trim():null;}}if(!isText&&(name||INTERACTIVE_ROLES.has(role))&&!node.ignored){path.push(`${role}${name ? ` "${clip(name, 40)}"` : ""}`);if(path.length>6)path.shift();}}return entries;}function lineOf(entry,{boxes,duplicateMarkers}={}){const indent="  ".repeat(Math.min(entry.depth,10));let line;if(entry.role==="text"){line=`${indent}- text: ${entry.name}`;}else{line=`${indent}- ${entry.role}`;if(entry.name)line+=` "${entry.name}"`;if(entry.value)line+=` value="${entry.value}"`;for(const f of entry.flags??[])line+=` [${f}]`;if(entry.ref)line+=` [ref=${entry.ref}]`;}const duplicate=INTERACTIVE_ROLES.has(entry.role)?duplicateMarkers?.get(entry.ref):null;if(duplicate)line+=` [dup=${duplicate}]`;const box=boxes?.get(entry.ref);if(box)line+=` [box=${box.x},${box.y},${box.w},${box.h}]`;return line;}function d(e){return`${e.role}\u0001${e.name}\u0001${e.value}\u0001${(e.flags ?? []).join(",")}`;}
export function buildDelta(prevEntries,entries){const H=new Set(entries.map((e)=>e.ref));const E=new Map(prevEntries.map((e)=>[e.ref,e]));const A=new Map();let a=[];for(const old of prevEntries){if(H.has(old.ref)){if(a.length){A.set(old.ref,a);a=[];}}else{a.push(old);}}const ops=[];for(const e of entries){for(const old of A.get(e.ref)??[])ops.push({op:"-",entry:old});const old=E.get(e.ref);if(!old)ops.push({op:"+",entry:e});else if(d(old)!==d(e))ops.push({op:"~",entry:e,old});}for(const old of a)ops.push({op:"-",entry:old});return ops;}function oldSummary(e){return`${e.role}${e.name ? ` "${e.name}"` : ""}${e.value ? ` value="${e.value}"` : ""}`;}function l({prev,url,title,generation,ops,start,size,boxes,duplicateMarkers,merkle=null}){const page=ops.slice(start,start+size);const nextOffset=start+page.length<ops.length?start+page.length:null;const counts={added:0,removed:0,changed:0};for(const op of ops){if(op.op==="+")counts.added++;else if(op.op==="-")counts.removed++;else counts.changed++;}const lines=[`Page: ${url}`];if(title)lines.push(`Title: ${clip(title, 160)}`);lines.push(`Diff vs snapshot #${prev.generation}: +${counts.added} -${counts.removed} ~${counts.changed}`+(ops.length===0?" (khong doi)":""),);if(merkle)lines.push(`Merkle: ${merkle.stats.changed}/${merkle.stats.total} nodes changed across ${merkle.stats.changedRatio===1?"all":"some"} regions (${merkle.mode}, tier ${merkle.tier})`);const range=ops.length?page.length?` | hien ${start + 1}-${start + page.length}/${ops.length} thay doi`:` | 0/${ops.length} thay doi (offset=${start})`:" | 0 thay doi";lines.push(`Snapshot #${generation}${range} | ref on dinh theo node (e<backendNodeId>)`);if(nextOffset!==null)lines.push(`Con nua: goi snapshot voi offset=${nextOffset} (hoac tang maxNodes).`);lines.push("");for(const op of page){if(op.op==="+"){lines.push(`+ ${lineOf({ ...op.entry, depth: 0 }, { boxes,duplicateMarkers }).replace(/^-\s/, "")}`);}else if(op.op==="~"){lines.push(`~ ${lineOf({ ...op.entry, depth: 0 }, { boxes,duplicateMarkers }).replace(/^-\s/, "")}`);lines.push(`    (truoc: ${oldSummary(op.old)})`);}else{lines.push(`- ${lineOf({ ...op.entry, depth: 0, ref: null }, { boxes,duplicateMarkers }).replace(/^-\s/, "")}`);}}return{text:lines.join("\n"),shown:page.length,nextOffset,mode:"diff",delta:{...counts,total:ops.length},};}
function duplicateInfo(entries) {
  const groups = new Map(), markers = new Map();
  for (const entry of entries) {
    if (!INTERACTIVE_ROLES.has(entry.role)) continue;
    const frame = entry.frame ?? null;
    const key = JSON.stringify([frame, entry.role, entry.name]);
    if (!groups.has(key)) groups.set(key, { frame, role: entry.role, name: entry.name, refs: [] });
    groups.get(key).refs.push(entry.ref);
  }
  const duplicates = [...groups.values()].filter(group => group.refs.length > 1);
  for (const group of duplicates) group.refs.forEach((ref, index) => markers.set(ref, `${index + 1}/${group.refs.length}`));
  return { groups: duplicates, markers };
}

function duplicatePage(groups, visible) {
  const refs = new Set(visible.map(entry => entry.ref));
  const duplicates = [];
  let remaining = 200, duplicatesTruncated = false;
  for (const group of groups) {
    const shown = group.refs.filter(ref => refs.has(ref));
    if (!shown.length) continue;
    if (duplicates.length >= 40 || remaining === 0) { duplicatesTruncated = true; continue; }
    const kept = shown.slice(0, remaining);
    if (kept.length !== shown.length) duplicatesTruncated = true;
    remaining -= kept.length;
    duplicates.push({ ...group, refs: kept, count: group.refs.length });
  }
  return { duplicates, duplicatesTruncated };
}

function unifiedSnapshotDiff(ops, { prev, generation, duplicateMarkers }) {
  if (ops === null) return { changed: null, unifiedDiff: null, unifiedDiffTruncated: false };
  if (!ops.length) return { changed: false, unifiedDiff: "", unifiedDiffTruncated: false };
  if (ops.length > 80) return { changed: true, unifiedDiff: null, unifiedDiffTruncated: true };
  const lines = [`--- before snapshot #${prev.generation}`, `+++ after snapshot #${generation}`];
  for (const op of ops) {
    const render = entry => lineOf({ ...entry, depth: 0 }, { duplicateMarkers }).replace(/^-\s/, "");
    if (op.op !== "+") lines.push(`- ${render(op.old ?? op.entry)}`);
    if (op.op !== "-") lines.push(`+ ${render(op.entry)}`);
    if (JSON.stringify(lines.join("\n")).length > 2048) return { changed: true, unifiedDiff: null, unifiedDiffTruncated: true };
  }
  return { changed: true, unifiedDiff: lines.join("\n"), unifiedDiffTruncated: false };
}

function hasUnrepresentedChange(previous, entries) {
  const before = new Map(previous.map(entry => [entry.ref, entry]));
  const after = new Set(entries.map(entry => entry.ref));
  const sharedBefore = previous.filter(entry => after.has(entry.ref)).map(entry => entry.ref);
  const sharedAfter = entries.filter(entry => before.has(entry.ref)).map(entry => entry.ref);
  if (JSON.stringify(sharedBefore) !== JSON.stringify(sharedAfter)) return true;
  const structure = entry => [entry.backendNodeId, entry.axNodeId, entry.frame, entry.depth, entry.path];
  const content = entry => [entry.role, entry.name, entry.value, entry.flags];
  return entries.some(entry => {
    const old = before.get(entry.ref);
    return old && (JSON.stringify(structure(old)) !== JSON.stringify(structure(entry)) ||
      (d(old) === d(entry) && JSON.stringify(content(old)) !== JSON.stringify(content(entry))));
  });
}

export function renderSnapshot(entries, opts = {}) {
  const { prev = null, diff = false, url = "", title = "", generation = 0, epoch, maxNodes = 200, offset = 0, boxes = null, total = entries.length, frames = null } = opts;
  const start = Math.max(0, Number(offset) || 0);
  const size = Math.max(1, Math.min(1000, Number(maxNodes) || 200));
  const epochMatches = epoch === undefined || prev?.epoch === undefined || prev.epoch === epoch;
  const ops = diff && Array.isArray(prev?.entries) && prev.url === url && epochMatches ? buildDelta(prev.entries, entries) : null;
  const unrepresented = ops !== null && hasUnrepresentedChange(prev.entries, entries);
  const duplicateState = duplicateInfo(entries);
  const duplicateMarkers = duplicateState.markers;
  const visible = ops !== null && (!unrepresented || ops.length > 0) && ops.length / Math.max(entries.length, 1) <= 0.6
    ? ops.slice(start, start + size).map(op => op.entry)
    : entries.slice(start, start + size);
  const metadata = {
    ...duplicatePage(duplicateState.groups, visible),
    ...unifiedSnapshotDiff(ops === null || unrepresented ? null : ops.slice(start, start + size), { prev, generation, duplicateMarkers }),
    reused: { used: false },
  };
  if (unrepresented || (ops !== null && ops.length > 0)) metadata.changed = true;
  if (ops !== null && ops.length > 0 && start >= ops.length) metadata.unifiedDiff = null;
  if (ops !== null && (!unrepresented || ops.length > 0) && ops.length / Math.max(entries.length, 1) <= 0.6) {
    const merkle = computeSnapshotMerkleDiff(prev.entries, entries, { tier: "FULL" });
    return { ...l({ prev, url, title, generation, ops, start, size, boxes, duplicateMarkers, merkle }), merkle: { mode: merkle.mode, tier: merkle.tier, stats: merkle.stats, text: merkle.text }, ...metadata };
  }
  const page = entries.slice(start, start + size);
  const nextOffset = start + page.length < entries.length ? start + page.length : null;
  const lines = [`Page: ${url}`];
  if (title) lines.push(`Title: ${clip(title, 160)}`);
  i(lines, { generation, start, total, shown: page.length, nextOffset, frames });
  lines.push("");
  m(lines, page, { boxes, frames, duplicateMarkers });
  return { text: lines.join("\n"), shown: page.length, nextOffset, mode: "full", ...metadata };
}
function m(lines,page,{boxes,frames,duplicateMarkers}={}){let g=null;for(const e of page){if(e.frame&&e.frame!==g){const info=frames?.get?.(e.frame);lines.push(`- iframe [frame=${e.frame}] ${info?.url ? clip(info.url, 120) : ""}`.trimEnd());g=e.frame;}const line=lineOf(e,{boxes,duplicateMarkers});lines.push(e.frame?`  ${line}`:line);}}function i(lines,{generation,start,total,shown,nextOffset,frames}){const range=total>shown?` | hien ${start + 1}-${start + shown}/${total}`:` | ${total} node`;lines.push(`Snapshot #${generation}${range} | ref on dinh theo node (e<backendNodeId>)`);if(frames?.size){const list=[...frames.entries()].slice(0,5).map(([alias,info])=>`${alias}=${info.url || "?"}`);lines.push(`Frames (${frames.size}): ${list.join(" ")}${frames.size > 5 ? " …" : ""}`);}if(nextOffset!==null){lines.push(`Con nua: goi snapshot voi offset=${nextOffset} (hoac tang maxNodes).`);}}
export function snapshotStamp(snapshot){return`snapshot #${snapshot?.generation ?? "?"}`;}
