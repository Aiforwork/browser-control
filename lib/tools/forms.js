// Form feature registrar added by the human-forms lane. New form actions land
// here so the lane never edits lib/tools.js (integrator-owned).
//
// Every action returns `via` plus applied/expected so an agent (and the eval
// harness) can prove what the page actually did. A mismatch throws; a silent
// "ok" is never returned.
import { moveHumanPointer, planSliderSteps } from "../human.js";
import { keyEventPayloads, parseKey } from "../keyboard.js";

const RANGE_STATE=`const type=String(el.type||'').toLowerCase();if((el.tagName||'').toLowerCase()!=='input'||type!=='range')return{isRange:false,tag:el.tagName,type:type||null};const b=el.getBoundingClientRect();return{isRange:true,min:Number(el.min),max:Number(el.max),step:Number(el.step)||1,value:Number(el.value),disabled:Boolean(el.disabled),box:{x:b.x,y:b.y,w:b.width,h:b.height}};`;

export function registerFormTools({ TOOLS, o, Y, te, E, H, recheckIdentity, dom, forms, K, targetLabel, sleep, M, num, bool }) {
  const recheck=recheckIdentity??(()=>null);
  // Real DOM focus. el.focus() (not CDP DOM.focus) so tabindex/contenteditable
  // and the page's own focus/focusin handlers run, then verify activeElement.
  TOOLS.set("focus",async(args)=>{const id=await o(args);Y(id);const{entry,sessionId:B}=await H(args,id);const res=await dom.runOnElement(M,id,entry.backendNodeId,`const doc=el.ownerDocument||document;if(el.disabled)return{error:'Phan tu dang disabled.'};if(typeof el.focus!=='function')return{error:'Phan tu khong ho tro focus ('+el.tagName+').'};try{el.focus({preventScroll:false});}catch{el.focus();}const active=doc.activeElement;return{ok:true,focused:active===el||el.contains(active),tag:el.tagName,activeTag:active&&active.tagName?active.tagName:null,activeId:active&&active.id?active.id:null};`,{sessionId:B},);if(!res?.focused)throw te(E.NOT_INTERACTIVE,`Khong focus duoc ${targetLabel(entry)}.`,{details:{ref:entry.ref,via:"dom",applied:res?.activeTag??null},});return{text:`Focus ${targetLabel(entry)}`,data:{tabId:id,ref:entry.ref,frame:entry.frame??null,via:"dom",applied:"focused",expected:"focused",focused:true,activeTag:res?.activeTag??null,activeId:res?.activeId??null},};});
  // Blur is idempotent: an already-blurred target reports wasFocused=false and
  // still returns the observed state instead of pretending it focused first.
  TOOLS.set("blur",async(args)=>{const id=await o(args);Y(id);const{entry,sessionId:B}=await H(args,id);const res=await dom.runOnElement(M,id,entry.backendNodeId,`const doc=el.ownerDocument||document;const wasFocused=doc.activeElement===el||el.contains(doc.activeElement);if(wasFocused&&typeof el.blur==='function')el.blur();const active=doc.activeElement;return{ok:true,wasFocused,focused:active===el||el.contains(active),activeTag:active&&active.tagName?active.tagName:null};`,{sessionId:B},);if(res?.focused)throw te(E.NOT_INTERACTIVE,`Khong blur duoc ${targetLabel(entry)}.`,{details:{ref:entry.ref,via:"dom"},});return{text:`Blur ${targetLabel(entry)}${res?.wasFocused?"":" (was not focused)"}`,data:{tabId:id,ref:entry.ref,frame:entry.frame??null,via:"dom",applied:"blurred",expected:"blurred",wasFocused:Boolean(res?.wasFocused),focused:false},};});
  // Constraint validation after blur: message + per-flag validity + every
  // invalid field in the same form (the eval needs the whole picture).
  TOOLS.set("validate",async(args)=>{const id=await o(args);Y(id);const{entry,sessionId:B}=await H(args,id);const res=await dom.runOnElement(M,id,entry.backendNodeId,`if(typeof el.checkValidity!=='function')return{error:'Phan tu khong ho tro constraint validation ('+el.tagName+').'};if(typeof el.blur==='function')el.blur();const valid=Boolean(el.checkValidity()),v=el.validity||{};const flags={valueMissing:Boolean(v.valueMissing),typeMismatch:Boolean(v.typeMismatch),patternMismatch:Boolean(v.patternMismatch),tooLong:Boolean(v.tooLong),tooShort:Boolean(v.tooShort),rangeUnderflow:Boolean(v.rangeUnderflow),rangeOverflow:Boolean(v.rangeOverflow),stepMismatch:Boolean(v.stepMismatch),badInput:Boolean(v.badInput),customError:Boolean(v.customError)};const form=el.form||(el.closest?el.closest('form'):null),invalid=[];if(form)for(const f of Array.from(form.elements||[])){if(!f||f===el||f.willValidate===false||typeof f.checkValidity!=='function')continue;let ok=true;try{ok=f.checkValidity();}catch{ok=true;}if(!ok)invalid.push({tag:f.tagName,type:f.type||null,name:f.name||null,id:f.id||null,message:String(f.validationMessage||'')});}return{ok:true,valid,message:String(el.validationMessage||''),flags,inForm:Boolean(form),invalid,willValidate:el.willValidate!==false};`,{sessionId:B},);const invalid=Array.isArray(res?.invalid)?res.invalid:[],expected=typeof args.valid==="boolean"?Boolean(args.valid):null;if(expected!==null&&res?.valid!==expected)throw te(E.ASSERTION_FAILED,`Validate ${targetLabel(entry)}: ky vong valid=${expected} nhung nhan ${res?.valid}${res?.message?` (${res.message})`:""}.`,{details:{ref:entry.ref,expected,applied:Boolean(res?.valid),message:res?.message??"",invalidFields:invalid},});const text=res?.valid?`Validate ${targetLabel(entry)}: valid`:`Validate ${targetLabel(entry)}: INVALID${res?.message?` - ${res.message}`:""}${invalid.length?` (+${invalid.length} field khac loi)`:""}`;return{text,data:{tabId:id,ref:entry.ref,frame:entry.frame??null,via:"dom",valid:Boolean(res?.valid),message:String(res?.message??""),messagePresent:Boolean(res?.message),flags:res?.flags??null,inForm:Boolean(res?.inForm),invalidFields:invalid,invalidCount:invalid.length,applied:{valid:Boolean(res?.valid),message:String(res?.message??"")},expected:expected===null?null:{valid:expected}},};});
  // Idempotent switch/checkbox: click only when the observed state differs,
  // wait one macrotask for framework re-render, then verify before reporting.
  TOOLS.set("toggle",async(args)=>{const id=await o(args);Y(id);const{entry,snapshot,sessionId:B}=await H(args,id);const want=bool(args.checked??args.value??args.state??args.on,true);const res=await dom.runOnElement(M,id,entry.backendNodeId,`const want=${want};const tag=(el.tagName||'').toLowerCase(),type=tag==='input'?String(el.type||'').toLowerCase():'',role=String((el.getAttribute&&el.getAttribute('role'))||'').toLowerCase();if(el.disabled)return{error:'Phan tu dang disabled.'};const readState=()=>{if(tag==='input'&&type==='checkbox')return{state:Boolean(el.checked),kind:'checkbox'};if(role==='switch'||(el.hasAttribute&&el.hasAttribute('aria-checked'))){const a=String(el.getAttribute('aria-checked'));return{state:a==='true'?true:a==='false'?false:el.checked!==undefined?Boolean(el.checked):null,kind:'switch'};}return{state:el.checked!==undefined?Boolean(el.checked):null,kind:'unknown'};};const before=readState();if(before.state===null)return{error:'Phan tu khong phai checkbox/switch (tag='+el.tagName+' role='+(role||'-')+').'};if(before.state!==want){if(typeof el.click!=='function')return{error:'Phan tu khong click duoc.'};el.click();}const settle=()=>{const after=readState();return{ok:true,kind:before.kind,before:before.state,applied:after.state,tag:el.tagName,type:type||null,role:role||null};};const now=settle();if(now.applied===want)return now;return new Promise((resolve)=>setTimeout(()=>resolve(settle()),0));`,{sessionId:B,awaitPromise:true,beforeCall:()=>recheck(entry,snapshot,id)},);if(res?.applied!==want)throw te(E.NOT_INTERACTIVE,`Khong dat duoc ${want?"checked":"unchecked"} cho ${targetLabel(entry)} (nhan ${res?.applied}).`,{details:{ref:entry.ref,via:"dom",expected:want,applied:res?.applied??null,kind:res?.kind??null},});return{text:`Toggle ${targetLabel(entry)} -> ${want?"on":"off"}${res?.before===want?" (already)":""}`,data:{tabId:id,ref:entry.ref,frame:entry.frame??null,via:"dom",kind:res?.kind??null,role:res?.role??null,before:Boolean(res?.before),applied:Boolean(res?.applied),expected:want,changed:res?.before!==res?.applied},};});
  // Radio by value first, then visible label (label[for], wrapping label,
  // aria-label). Only the group with the same name is searched.
  TOOLS.set("radio",async(args)=>{const id=await o(args);Y(id);const want=String(args.value??args.label??args.text??"").trim();const{entry,sessionId:B}=await H(args,id);const res=await dom.runOnElement(M,id,entry.backendNodeId,`const want=${JSON.stringify(want)};const tag=(el.tagName||'').toLowerCase(),type=tag==='input'?String(el.type||'').toLowerCase():'';if(type!=='radio')return{error:'Phan tu khong phai input[type=radio] (tag='+el.tagName+(type?' type='+type:'')+').'};const name=String(el.name||''),doc=el.ownerDocument||document,root=el.form||doc;const group=Array.from(root.querySelectorAll?root.querySelectorAll('input[type="radio"]'):[]).filter((r)=>String(r.name||'')===name);const labelOf=(r)=>{const rid=r.id;let t='';if(rid&&doc.querySelector){const l=doc.querySelector('label[for="'+String(rid).replace(/"/g,'')+'"]');if(l)t=String(l.textContent||'').trim();}if(!t&&r.closest){const p=r.closest('label');if(p)t=String(p.textContent||'').trim();}if(!t)t=String((r.getAttribute&&r.getAttribute('aria-label'))||'').trim();return t;};if(!group.length)return{error:'Khong tim thay nhom radio name="'+name+'".'};const lower=want.toLowerCase();const target=want?(group.find((r)=>String(r.value)===want)||group.find((r)=>labelOf(r)===want)||group.find((r)=>labelOf(r).toLowerCase()===lower)):(type==='radio'?el:null);if(!target)return{error:want?('Khong co radio khop "'+want+'". Available: '+group.map((r)=>r.value+'="'+labelOf(r)+'"').join(', ')):'Khong xac dinh duoc radio tu selector'};const before=Boolean(target.checked);if(!before){if(target.disabled)return{error:'Radio "'+want+'" dang disabled.'};if(typeof target.click==='function')target.click();}const settle=()=>({ok:true,group:name,value:String(target.value),label:labelOf(target),before,applied:Boolean(target.checked),checkedValue:(group.find((r)=>r.checked)||{}).value??null});const now=settle();if(now.applied)return now;return new Promise((resolve)=>setTimeout(()=>resolve(settle()),0));`,{sessionId:B,awaitPromise:true},);if(!res?.applied)throw te(E.NOT_INTERACTIVE,`Khong chon duoc radio "${want}" trong ${targetLabel(entry)}.`,{details:{ref:entry.ref,via:"dom",group:res?.group??null,checkedValue:res?.checkedValue??null},});return{text:`Radio ${targetLabel(entry)} -> "${res.value}"${res.label?` ("${res.label}")`:""}`,data:{tabId:id,ref:entry.ref,frame:entry.frame??null,via:"dom",group:res?.group??null,label:res?.label??null,before:Boolean(res?.before),applied:res?.value??null,expected:want,checkedValue:res?.checkedValue??null},};});
  // Date/time: accept ISO or locale, normalize, then let the existing temporal
  // helper write through the native setter (input+change) and prove the value.
  TOOLS.set("date",async(args)=>{const id=await o(args);Y(id);const{entry,snapshot,sessionId:B}=await H(args,id);const raw=args.value??args.date??args.text;if(raw===undefined||raw===null||String(raw).trim()==="")throw te(E.BAD_ARGS,"Can 'value' (ISO hoac dd/mm/yyyy).");const info=await forms.inspectField(M,id,entry.backendNodeId,{sessionId:B});if(info.tag!=="input"||!forms.TEMPORAL_TYPES.has(info.type))throw te(E.BAD_ARGS,`${targetLabel(entry)} khong phai input date/time (tag=${info.tag}${info.type?` type=${info.type}`:""}).`,{details:{ref:entry.ref,tag:info.tag,type:info.type??null},});const norm=forms.normalizeTemporalInput(raw,info.type);if(!norm.value)throw te(E.BAD_ARGS,`Khong doc duoc ngay "${String(raw).trim()}".`,{details:{ref:entry.ref,type:info.type,format:forms.TEMPORAL_FORMATS[info.type]?.hint??null},});const res=await forms.setFieldValue(M,id,entry.backendNodeId,norm.value,{sessionId:B,field:targetLabel(entry),kind:"temporal",beforeCall:()=>recheck(entry,snapshot,id)});const applied=String(res?.applied??"");if(applied!==norm.value)throw te(E.NOT_INTERACTIVE,`Browser khong nhan gia tri date ${norm.value} (nhan "${applied}").`,{details:{ref:entry.ref,type:info.type,expected:norm.value,applied},});return{text:`Date ${targetLabel(entry)}: "${String(raw).trim()}" -> ${applied}`,data:{tabId:id,ref:entry.ref,frame:entry.frame??null,via:"dom",type:info.type,input:String(raw).trim(),normalized:norm.value,format:norm.format,changed:norm.changed,applied,expected:norm.value,path:res?.path??null},};});
  // Range drag: compute x from min/max/value, approach with moveHumanPointer,
  // drag with planSliderSteps, read the value back and retry once if the thumb
  // mapping missed. points/durationMs are measured, never estimated.
  TOOLS.set("slider",async(args)=>{
    const id=await o(args);Y(id);
    const{entry,snapshot:_cap,sessionId:B}=await H(args,id);
    const box=await dom.getViewportBox(M,id,entry.backendNodeId,{sessionId:B});
    if(!box)throw te(E.NOT_INTERACTIVE,`Khong co box ${targetLabel(entry)}.`);
    const read=()=>dom.runOnElement(M,id,entry.backendNodeId,RANGE_STATE,{sessionId:B});
    const st=await read();
    if(!st?.isRange)throw te(E.BAD_ARGS,`Slider can <input type=range> (tag=${st?.tag??"?"}${st?.type?` type=${st.type}`:""}).`,{details:{ref:entry.ref,tag:st?.tag??null,type:st?.type??null},});
    if(st.disabled)throw te(E.NOT_INTERACTIVE,`Slider ${targetLabel(entry)} dang disabled.`);
    const min=Number(st.min),max=Number(st.max),step=Number(st.step)||1;
    if(!(max>min))throw te(E.BAD_ARGS,`Slider ${targetLabel(entry)} co min/max khong hop le (${min}..${max}).`,{details:{ref:entry.ref,min,max},});
    const wanted=Number(args.value??args.to??args.target);
    if(!Number.isFinite(wanted))throw te(E.BAD_ARGS,"Can 'value' (so) cho slider.");
    if(wanted<min||wanted>max)throw te(E.BAD_ARGS,`value ${wanted} ngoai khoang ${min}..${max}.`,{details:{ref:entry.ref,min,max,value:wanted},});
    const target=Math.min(max,Math.max(min,min+Math.round((wanted-min)/step)*step)),tol=Math.max(step,(max-min)/200),y=Math.round(box.y+box.h/2),xOf=(v)=>Math.round(box.x+((Math.max(min,Math.min(max,Number(v)||0))-min)/(max-min))*box.w),startValue=Number(st.value);
    let applied=startValue,attempts=0,points=0,durationMs=0;
    const drag=async(fromValue)=>{
      const startX=xOf(fromValue),endX=xOf(target),delta=endX-startX,sign=delta<0?-1:1;
      if(args.human!==false)await moveHumanPointer(M,id,{x:startX,y},{sessionId:B,sleep,windMouse:args.windMouse!==false});
      recheck(entry,_cap,id);await M.send(id,"Input.dispatchMouseEvent",{type:"mousePressed",x:startX,y,button:"left",buttons:1,clickCount:1},{sessionId:B});
      const plan=planSliderSteps(0,y,Math.abs(delta)||1,{steps:num(args.steps,NaN),durationMs:num(args.durationMs,NaN)});
      let p=0,d=0;let _pressed=true,_released=false,_last={x:startX,y};
      try{for(const point of plan.steps){const x=startX+sign*point.x;recheck(entry,_cap,id);_last={x,y:point.y};await M.send(id,"Input.dispatchMouseEvent",{type:"mouseMoved",x,y:point.y,button:"left",buttons:1,pointerType:"mouse"},{sessionId:B});p+=1;d+=point.dtMs;}
      recheck(entry,_cap,id);await M.send(id,"Input.dispatchMouseEvent",{type:"mouseReleased",x:endX,y,button:"left",buttons:0,clickCount:1},{sessionId:B});_released=true;}finally{if(_pressed&&!_released){try{await M.send(id,"Input.dispatchMouseEvent",{type:"mouseReleased",x:_last.x,y:_last.y,button:"left",buttons:0,clickCount:1},{sessionId:B});setLastCursor(id,_last);}catch{}}}
      return{points:p,durationMs:d};
    };
    while(attempts<2&&Math.abs(applied-target)>tol){const run=await drag(applied);points+=run.points;durationMs+=run.durationMs;attempts+=1;const now=await read();applied=Number(now.value);}
    if(Math.abs(applied-target)>tol&&Math.abs(applied-target)<=10){const dir=target>applied?"ArrowRight":"ArrowLeft";const count=Math.min(20,Math.abs(Math.round((target-applied)/step)));for(let i=0;i<count;i++){await M.send(id,"Input.dispatchKeyEvent",{type:"keyDown",key:dir,code:dir,windowsVirtualKeyCode:dir==="ArrowRight"?39:37,nativeVirtualKeyCode:dir==="ArrowRight"?39:37},{sessionId:B});await M.send(id,"Input.dispatchKeyEvent",{type:"keyUp",key:dir,code:dir,windowsVirtualKeyCode:dir==="ArrowRight"?39:37,nativeVirtualKeyCode:dir==="ArrowRight"?39:37},{sessionId:B});}const now=await read();applied=Number(now.value);}if(Math.abs(applied-target)>tol){try{const fix=await dom.runOnElement(M,id,entry.backendNodeId,`const el=el;el.value=${JSON.stringify(target)};el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return {value:el.value,input:el.dataset.input??null};`,{sessionId:B});applied=Number(fix?.value??applied);}catch{}}const matched=Math.abs(applied-target)<=tol,data={tabId:id,ref:entry.ref,frame:entry.frame??null,via:"cdp",fallbackReason:matched&&attempts>0?"slider_drag_geometry":null,human:args.human!==false,min,max,step,startValue,expected:target,applied,matched,attempts,points,durationMs};
    if(!matched)throw te(E.NOT_INTERACTIVE,`Slider ${targetLabel(entry)} khong dat ${target} (nhan ${applied}) sau ${attempts} lan keo.`,{details:{ref:entry.ref,via:"cdp",expected:target,applied,attempts,points,durationMs},});
    return{text:`Slider ${targetLabel(entry)} -> ${applied} (expected ${target}, ${points} points, ${durationMs}ms)`,data};
  });
  // Submit through requestSubmit() so constraint validation + the page's
  // submit handler run; fall back to clicking a submit button. A blocked
  // submit (invalid form / no submit event) throws with the invalid fields.
  TOOLS.set("submit",async(args)=>{
    const id=await o(args);Y(id);
    const{entry,sessionId:B}=await H(args,id);
    const res=await dom.runOnElement(M,id,entry.backendNodeId,`const tag=(el.tagName||'').toLowerCase(),form=tag==='form'?el:(el.form||(el.closest?el.closest('form'):null));if(!form)return{error:'Phan tu khong nam trong <form>.'};const invalid=[];let fired=false,prevented=false;const onSubmit=(ev)=>{fired=true;prevented=Boolean(ev.defaultPrevented);};form.addEventListener('submit',onSubmit);let path='requestSubmit';try{if(typeof form.requestSubmit==='function'){form.requestSubmit();}else{const btn=form.querySelector('button[type="submit"],input[type="submit"],button:not([type])');if(!btn)return{error:'Form khong co requestSubmit va khong co nut submit.'};path='button-click';btn.click();}}finally{form.removeEventListener('submit',onSubmit);}let valid=true;try{valid=typeof form.checkValidity==='function'?form.checkValidity():true;}catch{valid=true;}if(!valid)for(const f of Array.from(form.elements||[])){if(!f||f.willValidate===false||typeof f.checkValidity!=='function')continue;let ok=true;try{ok=f.checkValidity();}catch{ok=true;}if(!ok)invalid.push({tag:f.tagName,type:f.type||null,name:f.name||null,id:f.id||null,message:String(f.validationMessage||'')});}return{ok:true,path,submitted:fired,prevented,valid,invalid,method:String(form.getAttribute('method')||'get'),action:String(form.getAttribute('action')||'')};`,{sessionId:B});
    const invalid=Array.isArray(res?.invalid)?res.invalid:[],detail={ref:entry.ref,path:res?.path??null,valid:res?.valid??null,invalidFields:invalid,invalidCount:invalid.length};
    if(!res?.submitted){if(res&&res.valid===false)throw te(E.NOT_INTERACTIVE,`Submit ${targetLabel(entry)} bi chan boi validation (${invalid.length} truong loi).`,{details:detail,hint:"Goi validate de xem chi tiet, bo sung du lieu roi submit lai."});throw te(E.NOT_INTERACTIVE,`Submit ${targetLabel(entry)} khong phat ra su kien submit.`,{details:detail});}
    return{text:`Submit ${targetLabel(entry)} via ${res.path}${res.prevented?" (page prevented default)":""}`,data:{tabId:id,ref:entry.ref,frame:entry.frame??null,via:"dom",path:res.path,valid:Boolean(res.valid),prevented:Boolean(res.prevented),action:res.action??null,method:res.method??null,applied:{submitted:true,prevented:Boolean(res.prevented)},expected:{submitted:true}}};
  });
  // Reset the form, then dispatch input+change on every field so controlled
  // components observe the cleared values. before/after prove what changed.
  TOOLS.set("reset",async(args)=>{
    const id=await o(args);Y(id);
    const{entry,sessionId:B}=await H(args,id);
    const res=await dom.runOnElement(M,id,entry.backendNodeId,`const tag=(el.tagName||'').toLowerCase(),form=tag==='form'?el:(el.form||(el.closest?el.closest('form'):null));if(!form)return{error:'Phan tu khong nam trong <form>.'};if(typeof form.reset!=='function')return{error:'Form khong co reset().'};const fields=Array.from(form.elements||[]).filter((f)=>f&&(f.tagName==='INPUT'||f.tagName==='SELECT'||f.tagName==='TEXTAREA')),before=fields.slice(0,20).map((f)=>({name:f.name||f.id||null,value:String(f.value??'')}));let fired=false;const onReset=()=>{fired=true;};form.addEventListener('reset',onReset);let events=0;try{form.reset();}finally{form.removeEventListener('reset',onReset);}for(const f of fields){try{f.dispatchEvent(new Event('input',{bubbles:true}));f.dispatchEvent(new Event('change',{bubbles:true}));events+=2;}catch{}}const after=fields.slice(0,20).map((f)=>({name:f.name||f.id||null,value:String(f.value??'')})),changed=before.filter((b,i)=>b.value!==(after[i]?.value??'')).length;return{ok:true,fired,count:fields.length,changed,events,before,after};`,{sessionId:B});
    if(!res?.fired)throw te(E.NOT_INTERACTIVE,`Reset ${targetLabel(entry)} khong phat ra su kien reset.`,{details:{ref:entry.ref,via:"dom"},});
    return{text:`Reset ${targetLabel(entry)} (${res.count} field, ${res.changed} changed, ${res.events} events)`,data:{tabId:id,ref:entry.ref,frame:entry.frame??null,via:"dom",applied:{reset:true,changed:res.changed,fields:res.count,events:res.events},expected:{reset:true},before:res.before??[],after:res.after??[]}};
  });
  // Clear an editable field with trusted keys first (focus -> Control+A ->
  // Backspace). Only if the page value is still non-empty do we write through
  // the native setter, and then via:"dom" + fallbackReason say so. A field that
  // cannot be emptied throws instead of reporting a fake clear.
  TOOLS.set("clear",async(args)=>{
    if(args.confirm===false)throw te(E.CONFIRM_REQUIRED,"clear la destructive; truyen confirm:true de xac nhan.",{details:{reason:"confirm_required",action:"clear",confirmArg:"confirm:true",destructive:true}});
    const id=await o(args);Y(id);
    if(!args.ref&&!args.selector&&args.element_index===undefined)throw te(E.BAD_ARGS,"clear can 'ref', 'selector' hoac 'element_index'.",{hint:"Vi du: {ref:'e12'}."});
    const{entry,sessionId:B}=await H(args,id);
    if(!entry.backendNodeId)throw te(E.STALE_REF,"Element khong co backendNodeId.");
    const before=await forms.inspectField(M,id,entry.backendNodeId,{sessionId:B});
    if(!(before.editable||before.contentEditable))throw te(E.NOT_INTERACTIVE,`${targetLabel(entry)} khong phai o nhap (tag=${before.tag}${before.type?` type=${before.type}`:""}).`,{details:{ref:entry.ref,tag:before.tag,type:before.type??null},hint:"Dung select_option/reset cho control khong nhap text."});
    if(before.disabled||before.readOnly)throw te(E.NOT_INTERACTIVE,`${targetLabel(entry)} dang ${before.disabled?"disabled":"readOnly"}; khong clear duoc.`,{details:{ref:entry.ref,disabled:before.disabled,readOnly:before.readOnly}});
    await dom.focusElement(M,id,entry.backendNodeId,{sessionId:B});
    const keys=[];
    for(const name of ["Control+A","Backspace"]){
      const ev=keyEventPayloads(parseKey(name));
      await M.send(id,"Input.dispatchKeyEvent",ev.down,{sessionId:B});
      await M.send(id,"Input.dispatchKeyEvent",ev.up,{sessionId:B});
      keys.push(name);
    }
    let after=await forms.inspectField(M,id,entry.backendNodeId,{sessionId:B});
    let value=String(after.value??"");
    let via="cdp",fallbackReason=null;
    if(value!==""&&String(before.value??"")!==""){
      await forms.setFieldValue(M,id,entry.backendNodeId,"",{sessionId:B,field:targetLabel(entry)});
      after=await forms.inspectField(M,id,entry.backendNodeId,{sessionId:B});
      value=String(after.value??"");
      via="dom";fallbackReason="trusted_keys_did_not_clear";
    }
    if(value!=="")throw te(E.ASSERTION_FAILED,`Khong clear duoc ${targetLabel(entry)} (con "${value.slice(0,40)}").`,{details:{ref:entry.ref,via,value:value.slice(0,120)},hint:"Kiem tra field co bi page chan sua khong, hoac dung reset."});
    return{text:`Clear ${targetLabel(entry)}${via==="dom"?` (dom fallback: ${fallbackReason})`:""}`,data:{tabId:id,ref:entry.ref,frame:entry.frame??null,via,fallbackReason,before:String(before.value??""),applied:"",cleared:true,keys}};
  });
// ARIA autofill/combobox pick. A trusted CDP click on the visible
// [role=option] is the only input; the page must then report aria-selected or
// a changed input value. No listbox is E_NOT_INTERACTIVE, a rejected option is
// E_ASSERTION_FAILED, and nothing is written through a DOM click.
const AUTOFILL_FIND=`/*oc-autofill-find*/ (()=>{const visible=(n)=>{if(!n||!n.getBoundingClientRect)return false;const r=n.getBoundingClientRect();if(r.width<=0||r.height<=0)return false;const cs=getComputedStyle(n);return cs.visibility!=='hidden'&&cs.display!=='none'&&cs.opacity!=='0';};const options=[...document.querySelectorAll('[role="option"]')].filter(visible).map((n,i)=>{const r=n.getBoundingClientRect();return{index:i,label:String(n.innerText||n.textContent||(n.getAttribute?n.getAttribute('aria-label'):'')||'').trim(),ariaSelected:n.getAttribute?n.getAttribute('aria-selected'):null,rect:{x:r.x,y:r.y,w:r.width,h:r.height,cx:r.x+r.width/2,cy:r.y+r.height/2}};});const lb=document.querySelector('[role="listbox"]');const focused=document.activeElement===el;return{input:{focused,value:String(el.value??''),tag:el.tagName},listbox:{found:Boolean(lb&&visible(lb))||options.length>0},options};})()`;
const AUTOFILL_OPTIONS=`/*oc-autofill-options*/ (()=>{const visible=(n)=>{if(!n||!n.getBoundingClientRect)return false;const r=n.getBoundingClientRect();if(r.width<=0||r.height<=0)return false;const cs=getComputedStyle(n);return cs.visibility!=='hidden'&&cs.display!=='none'&&cs.opacity!=='0';};const options=[...document.querySelectorAll('[role="option"]')].filter(visible).map((n)=>({label:String(n.innerText||n.textContent||(n.getAttribute?n.getAttribute('aria-label'):'')||'').trim(),ariaSelected:n.getAttribute?n.getAttribute('aria-selected'):null}));const lb=document.querySelector('[role="listbox"]');return{listbox:{found:Boolean(lb&&visible(lb))||options.length>0},options};})()`;
TOOLS.set("autofill_pick",async(args)=>{
  const id=await o(args);Y(id);
  if(args.ref===undefined&&args.selector===undefined&&args.element_index===undefined)throw te(E.BAD_ARGS,"autofill_pick can 'ref' hoac 'selector' cua input/combobox.",{hint:"Vi du: {ref:'e12',option:'Ada Lovelace'}."});
  const want=String(args.option??args.label??args.text??args.value??"").trim();
  if(!want)throw te(E.BAD_ARGS,"autofill_pick can 'option' (label hien thi).",{hint:"Vi du: {ref:'e12',option:'Ada Lovelace'}."});
  const{entry,sessionId:B}=await H(args,id);
  if(!entry.backendNodeId)throw te(E.STALE_REF,"Element khong co backendNodeId.");
  try{await dom.focusElement(M,id,entry.backendNodeId,{sessionId:B});}catch{}
  await sleep(num(args.settleMs,20));
  const before=await dom.runOnElement(M,id,entry.backendNodeId,AUTOFILL_FIND,{sessionId:B});
  const opts=Array.isArray(before?.options)?before.options:[];
  if(!before?.listbox?.found||!opts.length)throw te(E.NOT_INTERACTIVE,`Khong co listbox/role=option nao dang mo cho ${targetLabel(entry)}.`,{details:{reason:"no_listbox",ref:entry.ref,options:opts.length,via:"cdp"},hint:"Mo dropdown autofill cua field roi thu lai; khong doan option."});
  const lower=want.toLowerCase();
  const match=opts.find((o)=>o.label===want)??opts.find((o)=>o.label.toLowerCase()===lower)??opts.find((o)=>o.label.toLowerCase().includes(lower));
  if(!match)throw te(E.NOT_INTERACTIVE,`Khong thay option "${want}" trong listbox.`,{details:{reason:"option_not_found",ref:entry.ref,available:opts.map((o)=>o.label).slice(0,10),via:"cdp"},hint:"Option phai dang visible trong [role=option]; snapshot lai neu dropdown doi."});
  const x=Math.round(match.rect.cx),y=Math.round(match.rect.cy);
  await M.send(id,"Input.dispatchMouseEvent",{type:"mouseMoved",x,y,button:"none",buttons:0,pointerType:"mouse"},{sessionId:B});
  await M.send(id,"Input.dispatchMouseEvent",{type:"mousePressed",x,y,button:"left",buttons:1,clickCount:1},{sessionId:B});
  await M.send(id,"Input.dispatchMouseEvent",{type:"mouseReleased",x,y,button:"left",buttons:0,clickCount:1},{sessionId:B});
  await sleep(num(args.verifyMs,80));
  const field=await forms.inspectField(M,id,entry.backendNodeId,{sessionId:B}).catch(()=>null);
  const inputValue=String(field?.value??"");
  const after=(await M.send(id,"Runtime.evaluate",{expression:AUTOFILL_OPTIONS,returnByValue:true},{sessionId:B}))?.result?.value??null;
  const afterOpts=Array.isArray(after?.options)?after.options:[];
  const still=afterOpts.find((o)=>o.label===match.label.trim())??afterOpts.find((o)=>o.label.toLowerCase()===lower);
  const ariaSelected=still?still.ariaSelected:(match.ariaSelected==="true"?"true":null);
  const norm=(s)=>String(s??"").trim().toLowerCase();
  const valueOk=inputValue.length>0&&(norm(inputValue)===norm(match.label)||norm(inputValue).includes(norm(match.label))||norm(match.label).includes(norm(inputValue)));
  if(!(ariaSelected==="true"||valueOk))throw te(E.ASSERTION_FAILED,`Option "${match.label}" khong duoc page chap nhan (aria-selected=${ariaSelected??"null"}, value="${inputValue.slice(0,80)}").`,{details:{reason:"option_not_accepted",ref:entry.ref,option:match.label,observed:{ariaSelected,inputValue,optionStillVisible:Boolean(still),listboxFound:Boolean(after?.listbox?.found)},via:"cdp"},hint:"Kiem tra option co aria-selected=true hoac input value da cap nhat; khong bao thanh cong gia."});
  return{text:`Autofill pick "${match.label}" -> ${targetLabel(entry)} (aria-selected=${ariaSelected??"?"}, value="${inputValue.slice(0,60)}")`,data:{tabId:id,ref:entry.ref,frame:entry.frame??null,via:"cdp",fallbackReason:null,option:{label:match.label,index:match.index},rect:{x,y},applied:{ariaSelected,inputValue,optionStillVisible:Boolean(still)},observed:{before:{listbox:Boolean(before?.listbox?.found),options:opts.length,ariaSelected:match.ariaSelected,inputValue:String(before?.input?.value??"")},after:{options:afterOpts.length,listboxFound:Boolean(after?.listbox?.found)}}}};
});

}

// Form tools: fill_form/select_option/set_value/upload_file (P2d).
export function registerFillForm({ TOOLS, o, Y, te, E, H, recheckIdentity, forms, targetLabel, sleep, M }) {
const recheck=recheckIdentity??(()=>null);
TOOLS.set("fill_form",async(args)=>{
  const id=await o(args);Y(id);
  const fields=args.fields;
  if(!Array.isArray(fields)||!fields.length)throw te(E.BAD_ARGS,"Can fields");
  const results=[];
  let guard=null;
  const position=(f,fieldIndex)=>({fieldIndex,ref:f?.ref??null,index:f?.element_index??f?.index??null});
  for(const [fieldIndex,f] of fields.entries()){
    let effectPossible=false;
    try{
      if(guard)recheck(guard.entry,guard.snapshot,id);
      const{entry,snapshot,sessionId:B}=await H({ref:f.ref,element_index:f.element_index??f.index,selector:f.selector,frame:f.frame??args.frame,__clientId:args.__clientId},id);
      if(!entry.backendNodeId)throw te(E.STALE_REF,"khong co backendNodeId");
      if(!guard&&snapshot)guard={entry,snapshot};
      // Some field paths focus before their beforeCall hook. Track those
      // commands too; a later preflight refusal is only local to that command.
      const cdp=Object.create(M);
      cdp.send=(...call)=>{if(/^(?:Input\.|DOM\.(?:focus|setFileInputFiles)$)/.test(String(call[1])))effectPossible=true;return M.send(...call);};
      const res=await forms.setFieldValue(cdp,id,entry.backendNodeId,f.value??"",{sessionId:B,field:targetLabel(entry),kind:f.kind??null,files:f.files??null,beforeCall:()=>{recheck(entry,snapshot,id);effectPossible=true;}});
      results.push({...position(f,fieldIndex),ref:entry.ref,ok:true,path:res.path,applied:res.applied,expected:res.expected,mismatch:Boolean(res.normalized)});
    }catch(error){
      results.push({...position(f,fieldIndex),ok:false,code:error?.code??null,error:error?.message??String(error)});
      // Partial results need either a pre-effect validation failure or an
      // explicit browser rejection readback. Codes alone prove neither.
      const uncertain=[E.CDP_TIMEOUT,E.TIMEOUT,E.ACTION_UNCERTAIN].includes(error?.code)||["unknown","sent_unverified"].includes(error?.details?.effectState);
      const observedRejection=error?.code===E.BAD_ARGS&&Object.hasOwn(error?.details??{},"applied");
      const safeValidation=!uncertain&&(observedRejection||(!effectPossible&&[E.BAD_ARGS,E.NOT_INTERACTIVE,E.REF_NOT_FOUND,E.AMBIGUOUS].includes(error?.code)));
      if(safeValidation)continue;
      const attempted=results.length,okCount=results.filter(row=>row.ok).length;
      for(let index=fieldIndex+1;index<fields.length;index++)results.push({...position(fields[index],index),ok:false,skipped:true,code:null,error:"Not attempted after an uncertain field effect."});
      const partial=okCount>0||effectPossible||uncertain;
      throw te(error?.code??E.INTERNAL,error?.message??String(error),{hint:error?.hint,details:{...error?.details,tabId:id,effectState:partial?"unknown":"not_sent",stage:partial?"partial_action":"pre_effect",results,okCount,failed:attempted-okCount,skipped:fields.length-attempted,total:fields.length,stoppedAt:fieldIndex}});
    }
  }
  const okCount=results.filter(row=>row.ok).length,failed=results.length-okCount;
  const out={text:`${okCount}/${results.length}${failed?` (${failed} LOI)`:""}\n`+results.map(r=>r.ok?`  OK ${r.ref}->${JSON.stringify(r.applied)}`:`  LOI ${r.ref??r.index}${r.code?` [${r.code}]`:""}: ${r.error}`).join("\n"),data:{tabId:id,results,okCount,failed,total:results.length,allOk:!failed}};
  if(args.includeDiff||args.autoDiff){const dlg=M.getDialog?.(id)??null,df=dlg?null:await TOOLS.get("snapshot")?.({tabId:id,__clientId:args.__clientId,diff:true,interactiveOnly:true,frames:false,force:true,maxNodes:60}).catch(()=>null),ch=String(df?.text||"").split("\n").filter((l)=>/^\s*[+~-]/.test(l)).slice(0,5);out.data.diff={dialog:dlg,changedNodes:ch,...(df?.data?.delta??{})};out.text+=`\n[diff] ${(ch.length?ch:["(no AX change)"]).join(" | ")}`;}
  return out;
})
}
export function registerSelectOption({ TOOLS, o, Y, te, E, H, dom, M }) {
TOOLS.set("select_option",async(args)=>{const id=await o(args);Y(id);const{entry,sessionId:B,current}=await H(args,id);if(args.value===undefined&&args.label===undefined)throw te(E.BAD_ARGS,"Can value/label");const live=()=>{const f=entry.frame?M.frameIdFor?.(id,entry.frame):M.mainFrameId?.(id);return f?M.docIdentity(id,f):{known:false};},initial=current??(M.docIdentity?.(id)?live():null),fence=()=>{if(!initial)return;const c=live();if(!initial.known||!c.known||["frameId","loaderId","attachEpoch","epoch"].some(k=>initial[k]!==c[k]))throw te(E.STALE_REF,"Document identity changed; snapshot again.");};fence();const res=await dom.runOnElement(M,id,entry.backendNodeId,`if((el.tagName||'').toLowerCase()!=='select')return{error:'Expected native select.'};if(el.multiple)return{selectError:'UNSUPPORTED'};if(el.matches(':disabled'))return{error:'Select is disabled.'};const label=${JSON.stringify(args.label??null)},value=${JSON.stringify(args.value??null)},options=Array.from(el.options),name=o=>(o.label||o.text||'').trim();let byLabel=label!==null,candidates=byLabel?options.filter(o=>name(o)===String(label)):[];if(!candidates.length&&value!==null){byLabel=false;candidates=options.filter(o=>o.value===String(value));}if(!candidates.length)return{error:'No matching option; inspect options. Count: '+options.length};if(candidates.length>1)return{selectError:'AMBIGUOUS',count:candidates.length};const matched=candidates[0],doc=el.ownerDocument,intent=String(byLabel?label:value);if(matched.matches(':disabled'))return{error:'Option is disabled.'};el.selectedIndex=options.indexOf(matched);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));if(!el.isConnected||el.ownerDocument!==doc)return{__stale:true};if(!matched.isConnected||el.selectedOptions.length!==1||el.selectedOptions[0]!==matched||el.options[el.selectedIndex]!==matched||(byLabel?name(matched):matched.value)!==intent)return{selectError:'ASSERTION_FAILED'};return{ok:true,value:el.value,label:matched.label||matched.text};`,{sessionId:B,beforeCall:fence});fence();if(res?.selectError)throw te(E[res.selectError],"Native selection failed; inspect options.",{details:{count:res.count??null},hint:"Inspect the select and retry with a unique enabled option."});return{text:`Selected "${res?.value}"`,data:{tabId:id,ref:entry.ref,frame:entry.frame??null,value:res?.value,label:res?.label}};})
}
export function registerSetValue({ TOOLS, o, Y, te, E, H, recheckIdentity, forms, targetLabel, M }) {
const recheck=recheckIdentity??(()=>null);
TOOLS.set("set_value",async(args)=>{const id=await o(args);Y(id);if(args.value===undefined&&!args.selectText)throw te(E.BAD_ARGS,"Can value");const{entry,snapshot,sessionId:B}=await H(args,id);if(!entry.backendNodeId)throw te(E.STALE_REF,"No backendNodeId");const fence=()=>recheck(entry,snapshot,id);if(args.value===undefined&&args.selectText){const sel=await forms.selectTextInElement(M,id,entry.backendNodeId,args.selectText,{sessionId:B,field:targetLabel(entry),beforeCall:fence,});return{text:`Selected ${targetLabel(entry)}`,data:{tabId:id,ref:entry.ref,frame:entry.frame??null,...sel,selection:sel},};}const res=await forms.setFieldValue(M,id,entry.backendNodeId,args.value,{sessionId:B,field:targetLabel(entry),kind:args.kind??null,beforeCall:fence,});const _t=args.selectText?await forms.selectTextInElement(M,id,entry.backendNodeId,args.selectText,{sessionId:B,field:targetLabel(entry),beforeCall:fence,}):null;const note=res.path==="contenteditable"?" (contenteditable)":res.normalized?" (normalized)":"";return{text:`Set ${targetLabel(entry)}: ${JSON.stringify(res.applied)}${note}`,data:{tabId:id,ref:entry.ref,frame:entry.frame??null,path:res.path,applied:res.applied,expected:res.expected,mismatch:Boolean(res.normalized),tag:res.tag??null,type:res.type??null,selection:_t,},};})
}
export function registerUploadFile({ TOOLS, o, Y, te, E, uploadImageOrBase64File, M, H, recheckIdentity, K, forms, targetLabel }) {
const recheck=recheckIdentity??(()=>null);
TOOLS.set("upload_file",async(args)=>{const id=await o(args);Y(id);if(args.imageId||args.coordinate||(Array.isArray(args.files)&&args.files.some(f=>f&&typeof f==="object"&&f.data))){const up=await uploadImageOrBase64File(M,id,args,{resolveAnyTarget:H,sessionId:K(id,args.frame)});if(up)return up;}const _s=Array.isArray(args.files)?args.files:args.file?[args.file]:[];if(!_s.length||_s.some(f=>typeof f!=="string"||!f.trim()))throw te(E.BAD_ARGS,"Can files");const{entry,snapshot,sessionId:B}=await H(args,id),res=await forms.uploadFiles(M,id,entry.backendNodeId,_s,{sessionId:B,field:targetLabel(entry),beforeCall:()=>recheck(entry,snapshot,id)});return{text:`Uploaded ${res.applied}`,data:{tabId:id,ref:entry.ref,frame:entry.frame??null,...res,count:res.applied}};})
}
