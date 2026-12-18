// Set-of-Mark (SoM) overlay helpers and shared CDP value evaluator for captcha flows.
import { evalCdp } from "../os-matrix/eval.mjs";

export const evVal = async (c, i, x, s, a = false, f = null) =>
  (await evalCdp(c, i, x, s, a).catch(() => null))?.result?.value ?? f;

export async function injectSomOverlay(cdp, $c, { sessionId = null, maxMarks: _G = 60 } = {}) {
  const limit = Math.min(120, Math.max(1, Number(_G) || 60));
  const _q = await evVal(
    cdp,
    $c,
    `(()=>{document.getElementById('__oc_som_overlay__')?.remove();const rt=document.createElement('div');rt.id='__oc_som_overlay__';rt.style.cssText='position:fixed;inset:0;pointer-events:none;z-index:2147483647;overflow:hidden';const els=document.querySelectorAll('a,button,input,select,textarea,[role="button"],[role="link"],[role="checkbox"],[role="tab"],[onclick],[data-oc-ref]'),cols=['#f33','#07f','#3c5','#f90','#a5d'],out=[];let m=0;for(let i=0;i<els.length&&m<${limit};i++){const el=els[i],r=el.getBoundingClientRect?.();if(!r||r.width<6||r.height<6)continue;const cs=getComputedStyle(el);if(cs.display==='none'||cs.visibility==='hidden'||Number(cs.opacity||1)===0)continue;const c=cols[m++%5],bx=document.createElement('div'),bg=document.createElement('span'),ga=k=>el.getAttribute?.(k)||'';bx.style.cssText='position:fixed;left:'+Math.round(r.left)+'px;top:'+Math.round(r.top)+'px;width:'+Math.round(r.width)+'px;height:'+Math.round(r.height)+'px;border:1.5px dashed '+c;bg.textContent='#'+m;bg.style.cssText='position:absolute;left:0;top:'+(r.top>=14?'-14px':0)+';background:'+c+';color:#fff;font:700 10px monospace;padding:1px 3px';bx.appendChild(bg);rt.appendChild(bx);const tag=(el.tagName||'').toLowerCase();out.push({mark:m,ref:ga('data-oc-ref')||null,tag,role:ga('role')||(tag==='a'?'link':tag),name:String(ga('aria-label')||el.innerText||el.value||ga('placeholder')).trim().slice(0,80),selector:el.id?'#'+el.id:ga('data-testid')?'[data-testid='+JSON.stringify(ga('data-testid'))+']':tag,x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2),w:Math.round(r.width),h:Math.round(r.height)});}(document.body||document.documentElement)?.appendChild(rt);return out;})()`,
    sessionId,
    false,
    [],
  );
  return Array.isArray(_q) ? _q : [];
}

export async function removeSomOverlay(cdp, $c, { sessionId = null } = {}) {
  await evalCdp(cdp, $c, `document.getElementById('__oc_som_overlay__')?.remove()`, sessionId).catch(() => {});
}
