// Mouse engine (device wave-4 lane).
//
// Pure frame planners plus the CDP dispatch for advanced mouse actions. The
// page is the witness: wheel deltas, pointer buttons, pointerover and
// document.pointerLockElement are read back from the page. Browser UI features
// (autoscroll bubble, rubber-band overscroll, back/forward navigation) are not
// page state and are rejected by the tool, not faked here.
import { sleep as defaultSleep } from "../util.js";
import { E, ToolError } from "../errors.js";

export const MOUSE_ACTIONS = [
  "wheel_tilt", "right_drag", "hover_preview", "drag_threshold", "pointer_lock", "middle_click",
];

export const MOUSE_INSTALL = `/*oc-device-mouse-install*/ (()=>{const w=window;if(!w.__occDeviceMouse){const s=w.__occDeviceMouse={events:{},wheel:{count:0,dx:0,dy:0},buttons:[],maxButtons:0,pointerLock:null,lockChanges:0,last:null};const bump=(k)=>{s.events[k]=(s.events[k]||0)+1;};for(const t of ['pointerover','pointerenter','pointerdown','pointermove','pointerup','pointerout','pointerleave','mousedown','mouseup','mousemove','wheel','auxclick','contextmenu','dragstart'])w.addEventListener(t,(e)=>{bump(t);if(t==='wheel'){s.wheel.count++;s.wheel.dx+=Number(e.deltaX)||0;s.wheel.dy+=Number(e.deltaY)||0;}if(t==='pointerdown'||t==='mousedown'){const b=Number(e.button);if(!s.buttons.includes(b))s.buttons.push(b);s.maxButtons=Math.max(s.maxButtons,Number(e.buttons)||0);}s.last={type:t,button:Number(e.button??-1),buttons:Number(e.buttons??0),deltaX:Number(e.deltaX??0),deltaY:Number(e.deltaY??0),pointerType:String(e.pointerType||'mouse'),isTrusted:Boolean(e.isTrusted)};},true);w.addEventListener('pointerlockchange',()=>{s.lockChanges++;const el=document.pointerLockElement;s.pointerLock=el?{tag:el.tagName,id:el.id||null}:null;},true);}const s=w.__occDeviceMouse;s.events={};s.wheel={count:0,dx:0,dy:0};s.buttons=[];s.maxButtons=0;s.lockChanges=0;s.last=null;const el=document.pointerLockElement;s.pointerLock=el?{tag:el.tagName,id:el.id||null}:null;return{installed:true};})()`;

export const MOUSE_READ = `/*oc-device-mouse-read*/ (()=>{const s=window.__occDeviceMouse;return s?{installed:true,events:{...s.events},wheel:{...s.wheel},buttons:[...s.buttons],maxButtons:s.maxButtons,pointerLock:s.pointerLock,lockChanges:s.lockChanges,last:s.last}:{installed:false,events:{},wheel:{count:0,dx:0,dy:0},buttons:[],maxButtons:0,pointerLock:null,lockChanges:0,last:null};})()`;

export const MOUSE_RELEASE_LOCK = `/*oc-device-mouse-release-lock*/ (()=>{if(document.pointerLockElement)document.exitPointerLock();return{released:true}})()`;

function n(v, d) {
  const x = Number(v);
  return Number.isFinite(x) ? x : d;
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

export function buildMousePlan(action, {
  x = 640, y = 400, toX, toY, dx = 80, dy = 0, thresholdPx = 4, steps = 6,
} = {}) {
  const a = String(action ?? "").trim().toLowerCase().replace(/-/g, "_");
  const x0 = Math.round(n(x, 640));
  const y0 = Math.round(n(y, 400));
  const x1 = Math.round(n(toX, a === "hover_preview" ? x0 : x0 + 120));
  const y1 = Math.round(n(toY, a === "hover_preview" ? y0 : y0 + 40));
  const events = [];
  const move = (px, py, buttons = 0) => events.push({ type: "mouseMoved", x: Math.round(px), y: Math.round(py), button: "none", buttons });
  const press = (px, py, button, buttons) => events.push({ type: "mousePressed", x: Math.round(px), y: Math.round(py), button, buttons, clickCount: 1 });
  const release = (px, py, button) => events.push({ type: "mouseReleased", x: Math.round(px), y: Math.round(py), button, buttons: 0, clickCount: 1 });

  if (a === "wheel_tilt") {
    move(x0, y0);
    events.push({ type: "mouseWheel", x: x0, y: y0, deltaX: Math.round(n(dx, 80)), deltaY: Math.round(n(dy, 0)), pointerType: "mouse" });
  } else if (a === "right_drag") {
    const count = clamp(Math.round(n(steps, 8)), 2, 32);
    move(x0, y0);
    press(x0, y0, "right", 2);
    for (let i = 1; i <= count; i++) {
      const s = i / count;
      move(x0 + (x1 - x0) * s, y0 + (y1 - y0) * s, 2);
    }
    release(x1, y1, "right");
  } else if (a === "hover_preview") {
    const entryX = x0 <= 4 && y0 <= 4 ? x0 + 48 : 1;
    const entryY = x0 <= 4 && y0 <= 4 ? y0 + 48 : 1;
    move(entryX, entryY);
    move(x0, y0);
    move(x1, y1);
    move(x1 + 1, y1);
  } else if (a === "drag_threshold") {
    // Small deliberate movement: the page sees pointermove; whether the host
    // turns it into a dragstart is reported, not claimed as a threshold.
    const total = clamp(Math.abs(n(thresholdPx, 4)), 1, 64);
    const count = clamp(Math.round(n(steps, 4)), 2, 16);
    move(x0, y0);
    press(x0, y0, "left", 1);
    for (let i = 1; i <= count; i++) move(x0 + (total * i) / count, y0, 1);
    release(x0 + total, y0, "left");
  } else if (a === "pointer_lock") {
    move(x0, y0);
    press(x0, y0, "left", 1);
    release(x0, y0, "left");
  } else if (a === "middle_click") {
    move(x0, y0);
    press(x0, y0, "middle", 4);
    release(x0, y0, "middle");
  } else {
    throw new ToolError(E.BAD_ARGS, `Mouse action "${a || "(none)"}" khong ho tro.`, {
      details: { mouseAction: a || null, supported: MOUSE_ACTIONS },
      hint: `Dung ${MOUSE_ACTIONS.join("|")}; autoscroll/rubber-band la browser/OS UI, khong nam trong page.`,
    });
  }

  const threshold = clamp(Math.abs(n(thresholdPx, 4)), 1, 64);
  return {
    action: a,
    events,
    from: { x: x0, y: y0 },
    to: { x: x1, y: y1 },
    deltaX: Math.round(n(dx, 80)),
    deltaY: Math.round(n(dy, 0)),
    thresholdPx: threshold,
    exceeded: threshold > 5,
  };
}

export async function dispatchMousePlan(cdp, tabId, action, {
  x, y, toX, toY, dx, dy, thresholdPx, steps, sessionId = null, frame = null,
  sleep = defaultSleep, dwellMs = 250, frameMs = 10,
} = {}) {
  const plan = buildMousePlan(action, { x, y, toX, toY, dx, dy, thresholdPx, steps });
  let pressed = null;
  let started = false;
  try {
    for (const event of plan.events) {
      if (event.type === "mousePressed") { pressed = { x: event.x, y: event.y, button: event.button }; started = true; }
      if (event.type === "mouseReleased") pressed = null;
      await cdp.send(tabId, "Input.dispatchMouseEvent", event, { sessionId });
      if (event.type === "mouseMoved") await sleep(Math.max(1, Math.min(16, n(frameMs, 10))));
    }
    if (plan.action === "hover_preview") await sleep(Math.max(0, Math.min(2000, n(dwellMs, 250))));
  } catch (cause) {
    // Do not leave a pressed button behind if a frame fails mid-drag.
    let cleaned = false;
    if (started && pressed) {
      try {
        await cdp.send(tabId, "Input.dispatchMouseEvent", { type: "mouseReleased", x: pressed.x, y: pressed.y, button: pressed.button, buttons: 0, clickCount: 1 }, { sessionId });
        cleaned = true;
      } catch {
        cleaned = false;
      }
    }
    throw new ToolError(E.UNSUPPORTED, `Khong dispatch duoc mouse ${plan.action}: ${cause?.message ?? cause}`, {
      details: { mouseAction: plan.action, tabId, frame, sessionId, stage: "dispatch", cleaned, cause: String(cause?.message ?? cause) },
      hint: "Kiem tra tab/frame con song; khong fallback sang DOM event.",
    });
  }
  return { ...plan, frames: plan.events.length };
}
