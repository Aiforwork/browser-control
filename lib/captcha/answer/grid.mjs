// Challenge grid/coordinates probe (T4).
export function buildChallengeGridProbeExpression() {
  return `(()=>{const vh=innerHeight,vw=innerWidth;const visRect=(r)=>Boolean(r)&&r.width>4&&r.height>4&&r.bottom>-20&&r.top<vh+20&&r.right>-20&&r.left<vw+20;const conts=Array.from(document.querySelectorAll('.rc-imageselect'));let cont=conts.find((c)=>visRect(c.getBoundingClientRect()))||null;if(!cont&&conts.length)cont=conts[conts.length-1];let desc=cont?cont.querySelector('.rc-imageselect-desc-no-canonical,.rc-imageselect-desc'):document.querySelector('.rc-imageselect-desc-no-canonical,.rc-imageselect-desc');const prompt=desc?String(desc.innerText||'').replace(/\\s+/g,' ').trim().slice(0,200):'';const table=(cont||document).querySelector('table[class*="rc-imageselect-table"]');let cols=3,rows=3;if(table){const m=/rc-imageselect-table-(\\d)(\\d)/.exec(String(table.className||''));if(m){cols=Number(m[1]);rows=Number(m[2]);}}let els=Array.from((cont||document).querySelectorAll('.rc-image-tile-target'));if(!els.length)els=Array.from((cont||document).querySelectorAll('td.rc-imageselect-cell'));const cells=els.map((el,i)=>{const r=el.getBoundingClientRect();return{i,x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),w:Math.round(r.width),h:Math.round(r.height)};}).filter((c)=>c.w>4&&c.h>4&&visRect({width:c.w,height:c.h,bottom:c.y+c.h/2,top:c.y-c.h/2,right:c.x+c.w/2,left:c.x-c.w/2})).slice(0,20);const vb=(cont||document).querySelector('#recaptcha-verify-button,.rc-imageselect-verify-button,.rc-button-default');const vr=vb?vb.getBoundingClientRect():null;const err=(cont||document).querySelector('.rc-imageselect-incorrect-response,.rc-imageselect-error-dynamic-more,.rc-imageselect-error-select-more,.rc-imageselect-error-dynamic-exceeded');return{prompt,cols,rows,cells,verifyButton:vr&&vr.width>0?{x:Math.round(vr.x+vr.width/2),y:Math.round(vr.y+vr.height/2),w:Math.round(vr.width),h:Math.round(vr.height)}:null,errorText:err?String(err.innerText||'').replace(/\\s+/g,' ').trim().slice(0,120):null};})()`;
}

export function mapChallengeTiles(cells, offset = {}) {
  const ox = Number(offset?.x) || 0, oy = Number(offset?.y) || 0;
  return (Array.isArray(cells) ? cells : []).map((c, idx) => ({
    index: Number.isFinite(Number(c?.i)) ? Number(c.i) : idx,
    x: Math.round((Number(c?.x) || 0) + ox),
    y: Math.round((Number(c?.y) || 0) + oy),
    w: Math.max(8, Number(c?.w) || 16),
    h: Math.max(8, Number(c?.h) || 16),
  }));
}

export function geometricGridFromRect(rect, cols = 3, rows = 3) {
  const [x, y, x2, y2] = Array.isArray(rect) ? rect : [0, 0, 0, 0];
  const c = Math.max(1, Math.min(6, Number(cols) || 3)), r = Math.max(1, Math.min(6, Number(rows) || 3));
  const pad = 12, head = Math.round((y2 - y) * 0.18), foot = 64;
  const gw = Math.max(60, (x2 - x) - pad * 2), gh = Math.max(60, (y2 - y) - head - foot - pad);
  const tw = gw / c, th = gh / r, tiles = [];
  for (let ry = 0; ry < r; ry++) for (let cx = 0; cx < c; cx++) tiles.push({ index: ry * c + cx, x: Math.round(x + pad + tw * (cx + 0.5)), y: Math.round(y + head + th * (ry + 0.5)), w: Math.round(tw), h: Math.round(th) });
  return { frameAlias: "geometric", gridSource: "geometric", promptText: null, cols: c, rows: r, tiles, verifyButton: { x: Math.round(x2 - 70), y: Math.round(y2 - 32), w: 120, h: 44 }, errorText: null, challengeRect: [Math.max(0, x - 4), Math.max(0, y - 4), x2 + 4, y2 + 4] };
}

export const CHALLENGE_CHECKBOX_SELECTORS = [
  "#cf-turnstile-checkbox",
  ".cf-turnstile input[type=checkbox]",
  ".ctp-checkbox-label input[type=checkbox]",
  "input[type=checkbox]#checkbox",
  ".recaptcha-checkbox",
  "#recaptcha-anchor",
  "#checkbox",
  ".h-captcha input[type=checkbox]",
  "input[type=checkbox]",
];

