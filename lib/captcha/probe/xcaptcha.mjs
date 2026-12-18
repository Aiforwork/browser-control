// xCaptcha frame probe - extracted from os-matrix.mjs (T2).
// The login widget is a same-origin proxied iframe (#_2cFrame2); this probe
// reports cells/confirm/sprite readiness without clicking anything.
export function xCaptchaProbeExpression() {
  return `(()=>{const f=document.querySelector('#_2cFrame2'),d=f?.contentDocument;if(!d)return null;const c=[...d.querySelectorAll('.cell')],b=d.querySelector('button.primary'),s=c[0]?getComputedStyle(c[0]).backgroundImage:'';return{ok:true,cells:c.length,confirm:b?{disabled:b.disabled,text:String(b.innerText||'').slice(0,24)}:null,sprite:typeof s==='string'?s.length:0};})()`;
}

// ---------------------------------------------------------------- T1/T2 frame path
// The vendor demo (xcaptcha.com/app/demo) serves the panel from api.xcaptcha.com,
// so it is an OOPIF: contentDocument is null and the DOM is only reachable through
// an isolated world (Page.getFrameTree + Page.createIsolatedWorld). The login page
// proxies the same widget under 2captcha.com, so the same-origin path must stay.
export const XCAPTCHA_FRAME_NAME = "_2cFrame2";
export const XCAPTCHA_FRAME_URL_RE = /api\.xcaptcha\.com\/captcha\/|2captcha\.com\/captcha\/api\.xcaptcha\.com\/captcha\//i;
export const XCAPTCHA_TOKEN_SELECTOR = 'input[name="wcaptcha_response"]';

export function xCaptchaFrameMatch(frame) {
  if (!frame) return false;
  if (String(frame.name || "") === XCAPTCHA_FRAME_NAME) return true;
  XCAPTCHA_FRAME_URL_RE.lastIndex = 0;
  return XCAPTCHA_FRAME_URL_RE.test(String(frame.url || ""));
}

// Same rule as the in-frame token read below: 4+4 for long values, fully masked
// for short ones, empty when the field is absent or still "none".
export function maskXCaptchaToken(v) {
  const s = String(v ?? "").trim();
  if (!s || s === "none") return "";
  return s.length > 8 ? `${s.slice(0, 4)}****${s.slice(-4)}` : "****";
}

// Frame-local probe. Runs inside the resolved frame context: never touches
// contentDocument, never clicks. 8 cells = 2 columns x 4 rows (row-major 0..7).
export function xCaptchaFrameProbeExpression() {
  return `(()=>{const cs=[...document.querySelectorAll('.cell')],b=document.querySelector('button.button.primary,button.primary'),g=cs[0]?cs[0].parentElement:null,gt=g?getComputedStyle(g).gridTemplateColumns:'',cols=String(gt||'').split(' ').filter(Boolean).length||2,isSel=c=>c.classList.contains('selected')||c.classList.contains('active')||c.classList.contains('checked')||c.getAttribute('aria-selected')==='true'||c.getAttribute('aria-pressed')==='true',bx=el=>{if(!el)return null;const r=el.getBoundingClientRect();return r.width>0&&r.height>0?{x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)}:null;},strip=document.querySelector('.task .wrapper > div > div')||document.querySelector('.task > div > div'),ss=strip?getComputedStyle(strip):null;return{ok:cs.length>0,cells:cs.length,cols:cols,rows:cs.length?Math.ceil(cs.length/cols):0,selected:cs.filter(isSel).length,boxes:cs.map((c,i)=>{const r=c.getBoundingClientRect();return{i:i,x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)};}),confirm:{exists:Boolean(b),disabled:b?Boolean(b.disabled):null,text:String(b&&b.innerText||'').slice(0,24),box:bx(b)},instruction:String((document.querySelector('.instruction')||{}).innerText||'').replace(/\\s+/g,' ').slice(0,140),stripImage:ss?{w:Math.round(strip.getBoundingClientRect().width),bg:String(ss.backgroundImage||'').length,pos:String(ss.backgroundPosition||'')}:null,error:String((document.querySelector('#error')||{}).innerText||'').replace(/\\s+/g,' ').slice(0,80)};})()`;
}

// Frame-local click of exactly the given cell indices, then Confirm only when the
// widget itself enabled it. Resolves with the observed state (no optimism).
export function xCaptchaFrameClickExpression(indices, { confirm = true, settleMs = 260 } = {}) {
  const pick = JSON.stringify((Array.isArray(indices) ? indices : []).map(Number).filter((i) => Number.isInteger(i) && i >= 0 && i < 64));
  const wait = Math.max(0, Math.min(4000, Number(settleMs) || 260));
  const wantConfirm = confirm ? "true" : "false";
  return `(async()=>{const pick=${pick},cs=[...document.querySelectorAll('.cell')],clicked=[],skipped=[];for(const i of pick){const c=cs[i];if(!c){skipped.push(i);continue;}try{c.scrollIntoView({block:'nearest'});}catch(e){}try{c.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,view:window}));c.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,cancelable:true,view:window}));}catch(e){}try{c.click();}catch(e){}clicked.push(i);}await new Promise(r=>setTimeout(r,${wait}));const isSel=c=>c.classList.contains('selected')||c.classList.contains('active')||c.classList.contains('checked')||c.getAttribute('aria-selected')==='true'||c.getAttribute('aria-pressed')==='true',b=document.querySelector('button.button.primary,button.primary'),state={cells:cs.length,clicked:clicked,skipped:skipped,selected:cs.filter(isSel).length,cellClasses:clicked.map(i=>String(cs[i]&&cs[i].className||'').slice(0,40))};if(!b)return Object.assign({ok:false,err:'no_confirm_button'},state);const disabled=Boolean(b.disabled);let confirmed=false;if(${wantConfirm}&&!disabled){try{b.click();confirmed=true;}catch(e){}}await new Promise(r=>setTimeout(r,300));return Object.assign({ok:true},state,{confirm:{disabled:disabled,clicked:confirmed,text:String(b.innerText||'').slice(0,24)}});})()`;
}

// Main-frame token read. The widget sets input[name="wcaptcha_response"] from
// __wcaptcha.success(token); the raw value never leaves the page - only a mask.
export function xCaptchaTokenExpression() {
  return `(()=>{const el=document.querySelector('input[name="wcaptcha_response"],#wcaptcha_response'),raw=el?String(el.value||'').trim():'',present=Boolean(raw)&&raw!=='none';let solved=null;try{if(window.__wcaptcha&&typeof window.__wcaptcha.solved==='function')solved=Boolean(window.__wcaptcha.solved());}catch(e){}return{present:present,length:raw.length,solved:solved,valueIsNone:raw==='none',mask:present?(raw.length>8?raw.slice(0,4)+'****'+raw.slice(-4):'****'):'',field:el?'wcaptcha_response':null};})()`;
}
