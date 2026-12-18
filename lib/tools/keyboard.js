// Keyboard tool slice (P2c move-only): press_key, extracted from lib/tools.js.
import { pageSleep } from "../human/timer.mjs";
export function registerPressKey({ TOOLS, o, Y, te, E, num, K, P, bool, parseKey, keyEventPayloads, M, sleep }) {
TOOLS.set("press_key",async(args)=>{const id=await o(args);Y(id);const key=args.key??args.text;if(!key)throw te(E.BAD_ARGS,"Can key");const _h=Math.min(10000,Math.max(0,args.holdMs!==undefined?num(args.holdMs,0):args.duration!==undefined?Math.round(num(args.duration,0)*1000):0,),);const rep=Math.min(100,Math.max(1,num(args.repeat,1)));const B=K(id,args.frame);const fg=await P(id,{activate:bool(args.activate,true)});const parsed=parseKey(key);const ev=keyEventPayloads(parsed);const autoRepeat=bool(args.autoRepeat,false);if(autoRepeat&&rep>1){await M.send(id,"Input.dispatchKeyEvent",ev.down,{sessionId:B});for(let r=1;r<rep;r++){await M.send(id,"Input.dispatchKeyEvent",{...ev.down,autoRepeat:true},{sessionId:B});}if(_h>0)await pageSleep(M,id,_h,{sessionId:B});await M.send(id,"Input.dispatchKeyEvent",ev.up,{sessionId:B});}else{for(let r=0;r<rep;r++){await M.send(id,"Input.dispatchKeyEvent",ev.down,{sessionId:B});if(_h>0)await pageSleep(M,id,_h,{sessionId:B});await M.send(id,"Input.dispatchKeyEvent",ev.up,{sessionId:B});}}return{text:`Key "${key}" (${parsed.key})${rep>1?` x${rep}`:""}${autoRepeat&&rep>1?" [held/autoRepeat]":""}${fg.activated?" [da dua tab len foreground]":""}`,data:{tabId:id,key:parsed.key,code:parsed.code,modifiers:parsed.modifiers,heldMs:_h,repeat:rep,autoRepeat:autoRepeat&&rep>1,activated:fg.activated,frame:args.frame??null,},};});

// Convenience chords are separate tools so the MCP surface stays 1:1. Literal
// names keep the gate/release tool scan accurate.
TOOLS.set("copy",(args={})=>TOOLS.get("press_key")({...args,key:"Control+C"}));
TOOLS.set("cut",(args={})=>TOOLS.get("press_key")({...args,key:"Control+X"}));
TOOLS.set("undo",(args={})=>TOOLS.get("press_key")({...args,key:"Control+Z"}));
TOOLS.set("redo",(args={})=>TOOLS.get("press_key")({...args,key:"Control+Y"}));
TOOLS.set("select_all",(args={})=>TOOLS.get("press_key")({...args,key:"Control+A"}));
// ---------------------------------------------------------------- human-keyboard
// key_down/key_up keep the physical hold in this closure, capped per tab. The
// MV3 worker can be recycled between calls, so key_up never trusts the list
// blindly: with an explicit key it still sends the keyUp and reports held=false.
// Every event below is built with parseKey + keyEventPayloads, and Ctrl/Alt/Meta
// chords are sent as rawKeyDown so a page can never receive shortcut text.
const HELD = new Map();
const MODBIT = { control: 2, ctrl: 2, alt: 1, option: 1, shift: 8, meta: 4, command: 4, cmd: 4, win: 4, super: 4 };
const CANON = { control: "Control", ctrl: "Control", alt: "Alt", option: "Alt", shift: "Shift", meta: "Meta", command: "Meta", cmd: "Meta", win: "Meta", super: "Meta" };
const RANK = { Control: 0, Alt: 1, Shift: 2, Meta: 3 };

// ["A","Control"] | "Ctrl+A" -> { keys:["Control","A"], chord:"Control+A" }.
// Modifier order is fixed (Control, Alt, Shift, Meta) so the same intent always
// produces byte-identical CDP payloads.
function canonHotkey(input) {
  let tokens;
  if (Array.isArray(input)) tokens = input.map((t) => String(t).trim()).filter(Boolean);
  else {
    const raw = String(input ?? "").trim();
    if (!raw) tokens = [];
    else if (raw === "+") tokens = ["+"];
    else if (raw.endsWith("++")) tokens = [...raw.slice(0, -2).split("+"), "+"];
    else tokens = raw.split("+").map((t) => t.trim()).filter(Boolean);
  }
  const mods = [];
  let key = null;
  for (const token of tokens) {
    const name = CANON[token.replace(/_(L|R)$/i, "").toLowerCase()];
    if (name) mods.push(name);
    else key = token;
  }
  const uniq = [...new Set(mods)].sort((a, b) => RANK[a] - RANK[b]);
  if (key === null && uniq.length) key = uniq.pop();
  if (key === null) return null;
  const keys = [...uniq, key];
  return { keys, chord: keys.join("+") };
}

const modList = (mods) => (Array.isArray(mods) ? mods : mods === undefined || mods === null || mods === "" ? [] : [mods]).map((t) => String(t));
function modBits(mods) {
  if (typeof mods === "number" && Number.isFinite(mods)) return mods & 15;
  const list = modList(mods);
  if (!list.length) return 0;
  const canon = canonHotkey(list);
  return canon ? parseKey(canon.chord).modifiers : 0;
}
function parseChord(key, mods) {
  const parsed = parseKey(String(key ?? ""));
  if (mods === undefined || mods === null || mods === "") return parsed;
  const bits = modBits(mods);
  if (!bits) throw te(E.BAD_ARGS, `modifiers khong hop le: ${Array.isArray(mods) ? mods.join("+") : String(mods)}`);
  const out = { ...parsed, modifiers: parsed.modifiers | bits };
  if ((out.modifiers & 8) && typeof out.text === "string" && out.text.length === 1) out.text = out.text.toUpperCase();
  return out;
}

const heldEntries = (id) => HELD.get(id) ?? [];
const heldBits = (id) => heldEntries(id).reduce((n, h) => n | (MODBIT[String(h.key).toLowerCase()] ?? 0), 0);
function withHeld(parsed, bits) {
  const out = { ...parsed, modifiers: parsed.modifiers | bits };
  if ((out.modifiers & 8) && typeof out.text === "string" && out.text.length === 1) out.text = out.text.toUpperCase();
  if (out.modifiers & 7) delete out.text;
  return out;
}
async function sendPair(id, B, parsed, { holdMs = 0, repeat = 1, bits = 0 } = {}) {
  const p = withHeld(parsed, bits);
  const ev = keyEventPayloads(p);
  for (let r = 0; r < repeat; r++) {
    await M.send(id, "Input.dispatchKeyEvent", ev.down, { sessionId: B });
    if (holdMs > 0) await pageSleep(M, id, holdMs, { sessionId: B });
    await M.send(id, "Input.dispatchKeyEvent", ev.up, { sessionId: B });
  }
  return { key: p.key, code: p.code, modifiers: p.modifiers };
}

TOOLS.set("key_down", async (args) => {
  const id = await o(args); Y(id);
  const key = args.key ?? args.text;
  if (!key) throw te(E.BAD_ARGS, "Can key");
  const B = K(id, args.frame);
  const fg = await P(id, { activate: bool(args.activate, true) });
  const parsed = withHeld(parseChord(key, args.modifiers), heldBits(id));
  const ev = keyEventPayloads(parsed);
  await M.send(id, "Input.dispatchKeyEvent", ev.down, { sessionId: B });
  const list = heldEntries(id).slice();
  const at = list.findIndex((h) => h.key === parsed.key && h.modifiers === parsed.modifiers);
  if (at >= 0) list.splice(at, 1);
  list.push({ key: parsed.key, code: parsed.code, modifiers: parsed.modifiers, up: ev.up });
  HELD.set(id, list.slice(-8));
  return {
    text: `Key down "${key}" (${parsed.key})${fg.activated ? " [da dua tab len foreground]" : ""}`,
    data: { tabId: id, via: "key_down", key: parsed.key, code: parsed.code, modifiers: parsed.modifiers, held: true, heldKeys: heldEntries(id).map((h) => h.key), activated: fg.activated, frame: args.frame ?? null },
  };
});

TOOLS.set("key_up", async (args) => {
  const id = await o(args); Y(id);
  const key = args.key ?? args.text;
  const B = K(id, args.frame);
  const fg = await P(id, { activate: bool(args.activate, true) });
  const list = heldEntries(id).slice();
  const want = key ? parseChord(key, args.modifiers) : null;
  const at = want ? list.findIndex((h) => h.key.toLowerCase() === want.key.toLowerCase()) : list.length - 1;
  if (!want && at < 0) throw te(E.BAD_ARGS, "key_up can 'key': khong co key_down nao dang giu tren tab nay.", { details: { tabId: id, heldKeys: [] } });
  const held = at >= 0 ? list[at] : null;
  const parsed = want ?? { key: held.key, code: held.code, modifiers: held.modifiers };
  const selfBit = MODBIT[String(parsed.key).toLowerCase()] ?? 0;
  const up = { ...(held ? held.up : keyEventPayloads(parsed).up), modifiers: ((held ? held.modifiers : 0) | heldBits(id)) & ~selfBit };
  await M.send(id, "Input.dispatchKeyEvent", up, { sessionId: B });
  if (at >= 0) list.splice(at, 1);
  if (list.length) HELD.set(id, list); else HELD.delete(id);
  return {
    text: `Key up "${key ?? parsed.key}" (${parsed.key})${held ? " [da nha key_down]" : " [khong co key_down]"}`,
    data: { tabId: id, via: "key_up", key: parsed.key, code: parsed.code, modifiers: up.modifiers, held: Boolean(held), released: Boolean(held), heldKeys: heldEntries(id).map((h) => h.key), activated: fg.activated, frame: args.frame ?? null },
  };
});

TOOLS.set("hotkey", async (args) => {
  const id = await o(args); Y(id);
  const raw = args.keys ?? args.chord ?? args.key;
  const canon = canonHotkey(raw);
  if (!canon) throw te(E.BAD_ARGS, 'Can keys: ["Control","A"] hoac "Ctrl+A"');
  const B = K(id, args.frame);
  const fg = await P(id, { activate: bool(args.activate, true) });
  const holdMs = Math.min(10000, Math.max(0, num(args.holdMs, 0)));
  const repeat = Math.min(100, Math.max(1, num(args.repeat, 1)));
  const sent = await sendPair(id, B, parseKey(canon.chord), { holdMs, repeat, bits: heldBits(id) });
  
  return {
    text: `Hotkey ${canon.chord}${repeat > 1 ? ` x${repeat}` : ""}${fg.activated ? " [da dua tab len foreground]" : ""}`,
    data: { tabId: id, via: "hotkey", chord: canon.chord, keys: canon.keys, key: sent.key, code: sent.code, modifiers: sent.modifiers, holdMs, repeat, activated: fg.activated, frame: args.frame ?? null },
  };
});

const CHORDS = {
  copy: { keys: ["Control", "C"], label: "Copy" },
  cut: { keys: ["Control", "X"], label: "Cut" },
  undo: { keys: ["Control", "Z"], label: "Undo" },
  redo: { keys: ["Control", "Y"], label: "Redo" },
  select_all: { keys: ["Control", "A"], label: "Select all" },
};
for (const [name, spec] of Object.entries(CHORDS)) {
  TOOLS.set(name, async (args) => {
    const id = await o(args); Y(id);
    const mod = args.meta === true || String(args.modifier ?? "").toLowerCase() === "meta" ? "Meta" : "Control";
    const canon = canonHotkey(spec.keys.map((k) => (k === "Control" ? mod : k)));
    const B = K(id, args.frame);
    const fg = await P(id, { activate: bool(args.activate, true) });
    const holdMs = Math.min(10000, Math.max(0, num(args.holdMs, 0)));
    const sent = await sendPair(id, B, parseKey(canon.chord), { holdMs, bits: heldBits(id) });
    
    return {
      text: `${spec.label} (${canon.chord})${fg.activated ? " [da dua tab len foreground]" : ""}`,
      data: { tabId: id, via: "chord", action: name, chord: canon.chord, keys: canon.keys, modifiers: sent.modifiers, holdMs, activated: fg.activated, frame: args.frame ?? null },
    };
  });
}

TOOLS.set("paste", async (args) => {
  const id = await o(args); Y(id);
  if (args.ref !== undefined || args.selector !== undefined || args.element_index !== undefined) {
    throw te(E.UNSUPPORTED, "paste chi dan vao element dang focus; hay focus truoc (click/fill_form) roi goi paste khong ref.", { hint: "Focus element truoc (click/fill_form) roi goi paste; lane human-keyboard khong resolve ref trong file nay.", details: { ref: args.ref ?? null, selector: args.selector ?? null } });
  }
  const text = args.text === undefined || args.text === null ? null : String(args.text);
  const B = K(id, args.frame);
  const fg = await P(id, { activate: bool(args.activate, true) });
  const holdMs = Math.min(10000, Math.max(0, num(args.holdMs, 0)));
  let via = "clipboard", fallbackReason = null, written = 0;
  if (text !== null) {
    const expr = `(async()=>{try{if(!navigator.clipboard||typeof navigator.clipboard.writeText!=="function")return{ok:false,reason:"no_clipboard"};await navigator.clipboard.writeText(${JSON.stringify(text)});return{ok:true};}catch(e){return{ok:false,reason:String((e&&e.message)||e)}}})()`;
    let res = null;
    try {
      res = await M.send(id, "Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, { sessionId: B });
    } catch (e) {
      fallbackReason = `Runtime.evaluate: ${e?.message ?? e}`;
    }
    const value = res?.result?.value;
    if (value && value.ok === true) written = text.length;
    else {
      via = "insertText";
      fallbackReason = fallbackReason ?? (value?.reason ?? (res?.exceptionDetails ? "clipboard_denied" : "clipboard_unavailable"));
    }
  }
  let modifiers = heldBits(id);
  if (via === "clipboard") modifiers = (await sendPair(id, B, parseKey("Control+V"), { holdMs, bits: heldBits(id) })).modifiers;
  else await M.send(id, "Input.insertText", { text }, { sessionId: B });
  
  const chars = text === null ? 0 : text.length;
  return {
    text: via === "clipboard" ? `Paste${text === null ? "" : ` ${written}`} ky tu qua clipboard (Control+V)${fg.activated ? " [da dua tab len foreground]" : ""}` : `Paste ${chars} ky tu qua Input.insertText (clipboard: ${fallbackReason})`,
    data: { tabId: id, via, chars, clipboard: via === "clipboard", fallbackReason, modifiers, holdMs, activated: fg.activated, frame: args.frame ?? null },
  };
});

function autocompletePlan(strategy) {
  const s = String(strategy ?? "arrowdown").trim().toLowerCase();
  if (/^tab$/.test(s)) return ["Tab"];
  if (/^(enter|return)$/.test(s)) return ["Enter"];
  if (/^(escape|esc)$/.test(s)) return ["Escape"];
  if (/^(arrowup|arrow_up|up)/.test(s)) return ["ArrowUp", "Enter"];
  return ["ArrowDown", "Enter"];
}

TOOLS.set("autocomplete", async (args) => {
  const id = await o(args); Y(id);
  const pick = args.option ?? args.optionText ?? (args.pick ? args.value : undefined);
  if (pick !== undefined && pick !== null && String(pick).trim() !== "") {
    // Click the visible option, then verify the page accepted it. Arrow keys are
    // not sent here; a missing/rejected option throws instead of faking success.
    const label = String(pick).trim();
    const B = K(id, args.frame);
    const fg = await P(id, { activate: bool(args.activate, true) });
    const clickExpr = `/*oc-autocomplete-click*/ (()=>{const label=${JSON.stringify(label)};const input=document.activeElement;const visible=(el)=>{const r=el&&el.getBoundingClientRect?el.getBoundingClientRect():null;return Boolean(r&&r.width>0&&r.height>0);};const els=[...document.querySelectorAll('[role="option"],li,[data-value],[aria-selected]')];const cand=els.find((el)=>visible(el)&&String(el.innerText||el.textContent||el.getAttribute('aria-label')||'').trim().toLowerCase().includes(label.toLowerCase()));if(!cand)return{ok:false,reason:'option_not_found'};cand.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,view:window}));cand.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,cancelable:true,view:window}));if(typeof cand.click==='function')cand.click();return{ok:true,text:String(cand.innerText||cand.textContent||'').trim().slice(0,120),ariaSelected:cand.getAttribute?cand.getAttribute('aria-selected'):null,inputValue:input&&input.value!==undefined?String(input.value):null};})()`;
    const clicked = (await M.send(id, "Runtime.evaluate", { expression: clickExpr, returnByValue: true, userGesture: true }, { sessionId: B }))?.result?.value;
    if (!clicked?.ok) throw te(E.NOT_INTERACTIVE, `Khong tim thay option "${label}" de click.`, { details: { option: label, reason: clicked?.reason ?? null, via: "dom" }, hint: "Mo dropdown roi thu lai, hoac dung autocomplete {strategy} bang phim." });
    await pageSleep(M, id, 60, { sessionId: B });
    const verifyExpr = `/*oc-autocomplete-verify*/ (()=>{const input=document.activeElement;const sel=document.querySelector('[role="option"][aria-selected="true"],[aria-selected="true"]');return{ariaSelected:sel?sel.getAttribute('aria-selected'):null,selectedText:sel?String(sel.innerText||sel.textContent||'').trim().slice(0,120):null,inputValue:input&&input.value!==undefined?String(input.value):null};})()`;
    const observed = (await M.send(id, "Runtime.evaluate", { expression: verifyExpr, returnByValue: true }, { sessionId: B }))?.result?.value ?? {};
    const accepted = observed.ariaSelected === "true" || String(observed.inputValue ?? "").includes(label);
    if (!accepted) throw te(E.ASSERTION_FAILED, `Autocomplete option "${label}" khong duoc page chap nhan (aria-selected=${observed.ariaSelected ?? "null"}, input="${observed.inputValue ?? ""}").`, { details: { option: label, observed, via: "dom" }, hint: "Kiem tra option co aria-selected=true hoac input value da cap nhat; khong bao thanh cong gia." });
    return { text: `Autocomplete pick "${label}" (aria-selected=${observed.ariaSelected ?? "?"}, input="${observed.inputValue ?? clicked.inputValue ?? ""}")`, data: { tabId: id, via: "dom", fallbackReason: null, strategy: "option_click", option: label, applied: { clicked: true, ariaSelected: observed.ariaSelected ?? clicked.ariaSelected ?? null, inputValue: observed.inputValue ?? clicked.inputValue ?? null }, observed, activated: fg.activated, frame: args.frame ?? null } };
  }
  const strategy = String(args.strategy ?? "arrowdown").trim().toLowerCase();
  const plan = autocompletePlan(strategy);
  const B = K(id, args.frame);
  const fg = await P(id, { activate: bool(args.activate, true) });
  const gapMs = Math.min(2000, Math.max(0, num(args.keyDelayMs, 40)));
  const bits = heldBits(id);
  const sent = [];
  for (const k of plan) {
    const parsed = withHeld(parseKey(k), bits);
    const ev = keyEventPayloads(parsed);
    await M.send(id, "Input.dispatchKeyEvent", ev.down, { sessionId: B });
    if (gapMs > 0) await pageSleep(M, id, gapMs, { sessionId: B });
    await M.send(id, "Input.dispatchKeyEvent", ev.up, { sessionId: B });
    sent.push(parsed.key);
  }
  
  return {
    text: `Autocomplete ${strategy} -> ${sent.join("+")}${fg.activated ? " [da dua tab len foreground]" : ""}`,
    data: { tabId: id, via: "keyboard", strategy, sent, acceptedWith: sent[sent.length - 1], keyDelayMs: gapMs, activated: fg.activated, frame: args.frame ?? null },
  };
});
}
