# Repository Context: `opencode-chrome-extension`

## Executive Summary
- Token Budget: 12000
- Raw Repository Tokens: 1111077
- Fidelity Allocation: TREE: 310 | SIGS: 21 | SKEL: 21 | FULL: 6
- Focus Query: human bezier mouse trajectory fitts law click keyboard type captcha turnstile email compose upload file browser_act

## Repository Directory Tree
```
"opencode-chrome-extension"/
- "popup.css"
- "lib/errors.js"
- "scripts/mcp-dir.mjs"
- "lib/util.js"
- "scripts/agents-phase-c.mjs"
- "scripts/gen-agents.mjs"
- "lib/tools.js"
- "lib/human.js"
- "mcp/src/index.js"
- "mcp/src/bridge.js"
- "popup.html"
- "lib/claude-parity.mjs"
- "background.js"
- "lib/forms.js"
- "lib/os-matrix.mjs"
- "lib/refs.js"
- "lib/ai-studio.mjs"
- "bench/agent-eval.mjs"
- "scripts/gate.mjs"
- "lib/tools-extras.js"
- "bench/scenario-runner.mjs"
- "bench/snapshot.mjs"
- "bench/scenarios/tabs.json"
- "lib/protocol.js"
- "lib/workflow.js"
- "lib/tools-trace.js"
- "lib/auth.js"
- "lib/leases.js"
- "lib/dom.js"
- "lib/tools-visual.js"
- "feature_tree_chunks/step3_execution_nodes/scenarios_m03_human_bezier_stealth_captcha_totp.json"
- "lib/policy.js"
- "feature_tree_chunks/step2_module_scopes/module_m03_human_bezier_stealth_captcha_totp.json"
- "lib/tools-actions.js"
- "feature_tree_chunks/step2_module_scopes/PROMPT_STEP2_M03.md"
- "feature_tree_chunks/step3_execution_nodes/PROMPT_STEP3_M03.md"
- "feature_tree_chunks/step3_execution_nodes/bdd_features/m03_human_bezier_stealth_captcha_totp.feature"
- "lib/ax.js"
- "lib/keyboard.js"
- "lib/tools-find.js"
- "lib/png.js"
- "lib/settle.js"
- "docs/PLAN-v2.18.md"
- "docs/RESEARCH-PHASE-D.md"
- "feature_tree_chunks/step1_architecture_overview/STEP1_AI_PROMPT_ARCHITECTURE_OVERVIEW.md"
- "test/live/multi-client.mjs"
- "lib/tools-assert.js"
- "docs/REPORT-v2.18.md"
- ".github/workflows/gate.yml"
- "feature_tree_chunks/step1_architecture_overview/step1_architecture_overview.json"
- "lib/dispatch.js"
- "docs/PLAN-v2.19.md"
- "feature_tree_chunks/step3_execution_nodes/scenarios_m07_office_word_ppt_canva_email_upload.json"
- "lib/axcache.js"
- "lib/capabilities.js"
- "docs/REPORT-v2.19.md"
- "lib/cdp.js"
- "skills/opencode-browser-control/SKILL.md"
- "lib/trace.js"
- "agents/tasks.json"
- "docs/RESEARCH-PHASE-E.md"
- "lib/ws-client.js"
- "feature_tree_chunks/00_master_chunking_manifest.json"
- "lib/session.js"
- "docs/PLAN-v2.21.md"
- "lib/downloads.js"
- "feature_tree_chunks/step3_execution_nodes/bdd_features/m07_office_word_ppt_canva_email_upload.feature"
- "feature_tree_chunks/step3_execution_nodes/PROMPT_STEP3_M07.md"
- "README.md"
- "docs/LESSONS-LEARNED.md"
- "lib/wait.js"
- "popup.js"
- "lib/tools-session.js"
- "agents/registry.json"
- "lib/network-events.js"
- ".opencode/agents/human-physics-engineer.md"
- "lib/webmcp.js"
- "scripts/release.mjs"
- "bench/eval-policies.mjs"
- "lib/visual-store.js"
- "bench/bench-snapshot.mjs"
- "lib/retry.js"
- "docs/RESEARCH-PHASE-G.md"
- "docs/AUDIT-CODE.md"
- "feature_tree_chunks/step2_module_scopes/module_m07_office_word_ppt_canva_email_upload.json"
- "docs/PLAN-v2.28.md"
- "lib/a11y.js"
- "docs/PLAN-v2.20.md"
- "docs/REPORT-v2.17.md"
- ".opencode/agents/captcha-sandbox-engineer.md"
- "lib/snapshot.js"
- "docs/CODEX-PARITY.md"
- "docs/workflow-recorder.md"
- "docs/REPORT-v2.21.md"
- "scripts/release-guard.mjs"
- "docs/RESEARCH-PHASE-F.md"
- "docs/RESEARCH-PHASE-I.md"
- "lib/mask.js"
- "feature_tree_chunks/step2_module_scopes/PROMPT_STEP2_M07.md"
- "docs/PLAN-v2.4.md"
- "docs/GRAPH-AUDIT.md"
- "docs/REPORT.md"
- "lib/browser-id.js"
- "docs/REPORT-v2.20.md"
- "docs/RESEARCH.md"
- "docs/AUDIT-CONTRACT.md"
- "docs/advanced-forms.md"
- "docs/REPORT-v2.28.md"
- "mcp/README.md"
- "feature_tree_chunks/step2_module_scopes/module_m05_audit_autofix_os_matrix_pii_safety.json"
- "docs/PLAN-v2.23.md"
- "docs/REPORT-v2.23.md"
- "feature_tree_chunks/step2_module_scopes/module_m01_bridge_rpc_multi_browser_lease.json"
- "docs/ROADMAP-2026.md"
... 244 files omitted
```

## Compiled Files (Ordered by Architectural Centrality)

### `lib/errors.js` [FULL]
```javascript
export const E={BAD_ARGS:"E_BAD_ARGS",NO_TAB:"E_NO_TAB",TAB_CLOSED:"E_TAB_CLOSED",NEED_SNAPSHOT:"E_NEED_SNAPSHOT",NO_BASELINE:"E_NO_BASELINE",STALE_BASELINE:"E_STALE_BASELINE",AMBIGUOUS:"E_AMBIGUOUS",ASSERTION_FAILED:"E_ASSERTION_FAILED",STALE_REF:"E_STALE_REF",REF_NOT_FOUND:"E_REF_NOT_FOUND",DEBUGGER_BUSY:"E_DEBUGGER_BUSY",BLOCKED_PAGE:"E_BLOCKED_PAGE",CDP_TIMEOUT:"E_CDP_TIMEOUT",DIALOG_OPEN:"E_DIALOG_OPEN",TAB_BACKGROUND:"E_TAB_BACKGROUND",NOT_INTERACTIVE:"E_NOT_INTERACTIVE",UNSUPPORTED:"E_UNSUPPORTED",TIMEOUT:"E_TIMEOUT",TAB_LEASED:"E_TAB_LEASED",CONFIRM_REQUIRED:"E_CONFIRM_REQUIRED",POLICY_DENIED:"E_POLICY_DENIED",INTERNAL:"E_INTERNAL"};const M={E_BRIDGE_DOWN:["MCP Bridge Server chua chay hoac cong ws://127.0.0.1:18760 dang dong.","Khoi chay MCP Bridge Server (npx opencode-chrome-mcp) roi bam Ket noi lai."],E_BRIDGE_STALE:["Ket noi WebSocket toi MCP Bridge bi treo, khong phan hoi ping.","Bam Ket noi lai hoac khoi dong lai MCP Bridge Server."],E_AUTH:["Token OPENCODE_BRIDGE_TOKEN khong khop giua extension va MCP server.","Dong bo OPENCODE_BRIDGE_TOKEN roi bam Ket noi lai."],E_REF_NOT_FOUND:["Khong tim thay phan tu khop selector/ref tren DOM hien tai.","Goi snapshot hoac find de lay ref moi."],E_STALE_REF:["Phan tu cua ref da bi go khoi DOM hoac trang vua dieu huong.","Goi snapshot de lay ref moi roi thu lai."],E_CDP_TIMEOUT:["Lenh CDP hoac bieu thuc tren trang vuot qua thoi gian cho.","Tang timeoutMs hoac kiem tra trang dang ban."],E_TIMEOUT:["Thao tac cho dieu kien tren trang vuot qua timeoutMs.","Tang timeoutMs hoac chay audit diagnostics."],E_DIALOG_OPEN:["Trang dang mo hop thoai JS (alert/confirm/prompt) chan lenh CDP.","Goi handle_dialog de dong hop thoai truoc."],E_DEBUGGER_BUSY:["DevTools hoac extension khac dang chiem debugger tren tab nay.","Dong DevTools tren tab nay roi thu lai."],E_BLOCKED_PAGE:["Khong dieu khien duoc trang he thong chrome://, edge://, Web Store.","Mo trang web http(s) binh thuong de dieu khien."],E_POLICY_DENIED:["Thao tac hoac origin bi chan boi cau hinh Safety Policy.","Kiem tra Allowed/Blocked Hosts trong Cai dat."],E_CONFIRM_REQUIRED:["Thao tac nhay cam yeu cau truyen co confirm:true.","Truyen confirm:true sau khi kiem tra tac dong."],E_TAB_LEASED:["Tab dang bi khoa (lease) boi mot phien agent khac.","Doi nha lease hoac chon tab khac."],E_ASSERTION_FAILED:["Dieu kien assert khong khop trang thai thuc te cua trang.","Kiem tra actual/expected hoac chay audit diagnostics."],E_NO_TAB:["Khong tim thay tab dang active de thuc thi lenh.","Truyen ro tabId hoac goi tabs_list de chon."],E_TAB_CLOSED:["Tab da bi dong hoac dieu huong sang tien trinh khac.","Goi tabs_list de chon tab con mo."],E_NEED_SNAPSHOT:["Chua co snapshot cho tab nay trong phien hien tai.","Goi snapshot tren tab truoc khi dung ref."],E_NOT_INTERACTIVE:["Phan tu dang bi an, disabled hoac ngoai viewport.","Scroll phan tu vao viewport hoac goi snapshot lai."],E_TAB_BACKGROUND:["Tab dang o background nen phim/tuong tac bi bo qua.","Goi tabs_activate hoac dat activate:true."],E_BAD_ARGS:["Tham so truyen vao cong cu bi thieu hoac sai dinh dang.","Kiem tra lai ten va kieu tham so."],E_UNSUPPORTED:["Tinh nang hoac thao tac khong duoc ho tro tren trang nay.","Dung snapshot/click (CDP) fallback."]};
export function explainErrorCode(c,m="",o={}){const k=String(c||"").trim(),p=M[k],s=String(m||"").trim();return p?{why:o?.why||p[0],hint:o?.hint||p[1]}:{why:o?.why||(k?`Loi (${k}): ${s||"Thao tac that bai."}`:s||"Loi khong xac dinh."),hint:o?.hint||"Goi snapshot hoac audit diagnostics roi thu lai."};}
export class ToolError extends Error{constructor(c,m,o={}){super(m);this.name="ToolError";this.code=c;const x=explainErrorCode(c,m,o);this.why=o.why??x.why??null;this.hint=o.hint??x.hint??null;this.details=o.details??null;}toJSON(){return{code:this.code,message:this.message,why:this.why,hint:this.hint,details:this.details};}}
export function fail(c,m,o){throw new ToolError(c,m,o);}
export function asToolError(e,f=E.INTERNAL){if(e instanceof ToolError)return e;const m=e?.message||String(e),p=mapChromeError(m);return new ToolError(p.code??f,m,p);}
export function mapChromeError(m){const c=/No tab with (given )?id|Target closed|Detached while handling command|Inspected target navigated or closed/i.test(m)?E.TAB_CLOSED:/Another debugger is already attached|not attached/i.test(m)?E.DEBUGGER_BUSY:/Cannot access a chrome|chrome:\/\//i.test(m)?E.BLOCKED_PAGE:/timed out|timeout/i.test(m)?E.CDP_TIMEOUT:/Node with given id|Could not find node|No node with/i.test(m)?E.STALE_REF:null;return c?{code:c,...explainErrorCode(c,m)}:{};}
export function toWireError(r){const e=asToolError(r),t=e.attempts?` [attempts=${e.attempts}${e.retryExhausted?" exhausted":""}]`:"";return{code:-32000,message:e.code?`${e.code}: ${e.message}${t}`:`${e.message}${t}`,data:{code:e.code,why:e.why,hint:e.hint,details:e.details,...(e.attempts?{attempts:e.attempts,retryCodes:e.retryCodes,retryExhausted:Boolean(e.retryExhausted)}:{})}};}
```

### `scripts/mcp-dir.mjs` [FULL]
```javascript
// scripts/mcp-dir.mjs — tim MCP source/runtime trong monorepo hoac may local
//
// Repo co mcp/ de clone/worktree la du. May dev hien tai co the chua npm ci
// trong mcp/, nen runtime (ws) fallback ve D:/Tools/opencode-chrome-mcp.

import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

const EXTERNAL = "D:/Tools/opencode-chrome-mcp";

function envDir(cwd) {
  const env = process.env.OPENCODE_CHROME_MCP_DIR;
  return env ? resolve(cwd, env) : null;
}

/** Source de doc contract/index.js (khong can node_modules). */
export function resolveMcpSource(cwd = process.cwd()) {
  const env = envDir(cwd);
  if (env) return env;
  const local = join(cwd, "mcp");
  if (existsSync(join(local, "src", "index.js"))) return local;
  return EXTERNAL;
}

/** Runtime de import ws; uu tien mcp/ da npm ci, roi fallback may dev. */
export function resolveMcpRuntime(cwd = process.cwd()) {
  const env = envDir(cwd);
  if (env) return env;
  const local = join(cwd, "mcp");
  if (existsSync(join(local, "node_modules", "ws", "index.js"))) return local;
  if (existsSync(join(EXTERNAL, "node_modules", "ws", "index.js"))) return EXTERNAL;
  return local;
}
```

### `lib/util.js` [FULL]
```javascript
export async function mapLimit(items,limit,fn){const out=new Array(items.length);let b=0;const a=Array.from({length:Math.min(Math.max(1,limit),items.length)},async()=>{for(;;){const i=b++;if(i>=items.length)return;out[i]=await fn(items[i],i);}});await Promise.all(a);return out;}
export function truncate(text,maxChars,label="noi dung"){const s=String(text??"");const max=Math.max(200,Number(maxChars)||20000);if(s.length<=max)return{text:s,truncated:false,totalChars:s.length};return{text:`${s.slice(0, max)}\n... [da cat ${s.length - max} ky tu cua ${label}; tong ${s.length}]`,truncated:true,totalChars:s.length,};}
export function num(v,fallback){const n=Number(v);return Number.isFinite(n)?n:fallback;}
export function bool(v,fallback=false){if(v===undefined||v===null)return fallback;if(typeof v==="boolean")return v;if(typeof v==="string")return!/^(false|0|no|off)$/i.test(v.trim());return Boolean(v);}
export function jsonBrief(value,maxChars=4000){let s;try{s=JSON.stringify(value);}catch{s=String(value);}if(s===undefined)return"undefined";return s.length>maxChars?`${s.slice(0, maxChars)}… (${s.length} chars)`:s;}
export function sleep(ms){return new Promise((r)=>setTimeout(r,Math.max(0,Number(ms)||0)));}
```

### `scripts/agents-phase-c.mjs` [SIGS]
```javascript
const body = (text) => {};
```

### `scripts/gen-agents.mjs` [SIGS]
```javascript
import { mkdirSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { PHASE_C_AGENTS } from "./agents-phase-c.mjs";
```

### `lib/tools.js` [SKEL]
```javascript
import{captureSnapshot,boxesFor}from"./ax.js";
import{SnapshotStore}from"./refs.js";
import{TabLeases}from"./leases.js";
import{DEFAULT_CLIENT_ID}from"./protocol.js";
import{E,ToolError,asToolError}from"./errors.js";
import{parseKey,keyEventPayloads}from"./keyboard.js";
import*as dom from"./dom.js";
import*as forms from"./forms.js";
import{waitForLoad,waitForFunction,waitForText,waitForNavigation,pageState}from"./wait.js";
import{setBrowserLabel,browserIdentity}from"./browser-id.js";
import{mapLimit,truncate,num,bool,jsonBrief,sleep}from"./util.js";
import{registerExtras,buildHar,handleNetworkExtra,sanitizePromptInjectionText,sanitizeJsOutput,storeSessionImage,hideAgentIndicatorForCapture,restoreAgentIndicatorAfterCapture,uploadImageOrBase64File,articleTextProbeExpr}from"./tools-extras.js";
import{redactUrl}from"./network-events.js";
import{registerFindTools}from"./tools-find.js";
import{registerTraceTools}from"./tools-trace.js";
import{registerSessionTools}from"./tools-session.js";
import{registerVisualTools}from"./tools-visual.js";
import{registerActionTools}from"./tools-actions.js";
import{applySensitiveMask}from"./mask.js";
import{registerAssertTool}from"./tools-assert.js";
import{registerWebmcpTools}from"./webmcp.js";
import{buildCapabilities}from"./capabilities.js";
import{withRetry,RETRYABLE_CODES}from"./retry.js";
import{hasDownloadsApi,listDownloads,waitForDownload,startDownload,cancelDownload,eraseDownload,setAutoAllowDownloads,getAutoAllowDownloads}from"./downloads.js";
import{moveHumanPointer,dispatchTouchGesture,minJerk}from"./human.js";
import{collectBotDetectionExpression,injectSomOverlay,removeSomOverlay}from"./auth.js";
export const TOOLS=new Map(),te=(c,m,o)=>{ /* ... */ };const a=40000;const L="__retry_probe";function j(url){ /* ... */ }function v(url){ /* ... */ }function V(args){ /* ... */ }
export function registerTools(rpc,M,{store=new SnapshotStore(),leases=new TabLeases(),getConfig:_b=()=>{ /* ... */ }}={}){ /* ... */ }
```

### `lib/human.js` [SKEL]
```javascript
import{sleep as defaultSleep}from"./util.js";const k=new Map(),o=64,A=new Set(["th","he","in","er","an","re","on","at","en","nd","ng","tr","ch","nh","es","or","te","ti"]);function e(v,lo,hi){ /* ... */ }
export function minJerk(t){ /* ... */ }
export function fittsDurationMs(distancePx,targetWidthPx,{a=75,b=85,minMs=90,maxMs=680}={}){ /* ... */ }
export function pickTargetPoint(box={},{rng=Math.random,marginRatio=0.2}={}){ /* ... */ }
export function buildBezierPath(from,to,{steps,overshoot=true,rng=Math.random,targetWidth=28}={}){ /* ... */ }
export function buildTypingSchedule(text,{wpm=68,rng=Math.random}={}){ /* ... */ }
export function buildTouchGesturePoints(gesture,{x=200,y=200,toX,toY,scale=1.5,steps=10,holdMs=550,pressure,force,radiusX,radiusY,rotationAngle,twist,tiltX,tiltY}={}){ /* ... */ }
export function getLastCursor(tabId){ /* ... */ }
export function setLastCursor(tabId,pt){ /* ... */ }
export async function moveHumanPointer(cdp,tabId,toPoint,{sessionId=null,box=null,rng=Math.random,sleep=defaultSleep}={}){ /* ... */ }
export async function dispatchTouchGesture(cdp,tabId,gesture,{x,y,toX,toY,scale=1.5,steps=10,holdMs=550,pressure,force,radiusX,radiusY,rotationAngle,twist,tiltX,tiltY,sessionId=null,sleep=defaultSleep}={}){ /* ... */ }
export function planSliderSteps(startX,startY,distance,{steps,durationMs,rng=Math.random,overshoot=true}={}){ /* ... */ }
export function planHoldSteps(x,y,holdMs=2000,{rng=Math.random}={}){ /* ... */ }
```

### `mcp/src/index.js` [SIGS]
```javascript
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { startBridge } from "./bridge.js";
const call = async function call(name, args, { image = false } = {}) {};
const browserCount = async function browserCount() {};
const dispatch = function dispatch(map, action, args, opts) {};
const main = async function main() {};
```

### `mcp/src/bridge.js` [SIGS]
```javascript
import { join } from "node:path";
import { tmpdir, homedir } from "node:os";
const loadExpectedToken = function loadExpectedToken() {};
const isAllowedOrigin = function isAllowedOrigin(origin) {};
const pidAlive = function pidAlive(pid) {};
const acquireLock = function acquireLock() {};
const releaseLock = function releaseLock() {};
const Bridge = class Bridge {
    constructor() {}
    log(...a) {}
    async startServer() {}
    async serverOnMessage(ws, data) {}
    sendTo(ws, obj) {}
    broadcastExtensionLost(id) {}
    retireExtension(ws, id) {}
    async listBrowsers(filter = null) {}
    browsers(filter) {}
    async forwardToExtension(params, timeoutMs = 90000, browserFilter = null, clientId = "host") {}
    forwardToOne(ws, params, timeoutMs = 90000, clientId = "host") {}
    broadcastToExtensions(method, params) {}
    async startClient() {}
    async clientOnMessage(data) {}
    newestExtension() {}
    get connected() {}
    get info() {}
    async callTool(name, args = {}, timeoutMs = 90000) {}
    async stop() {}
};
const probeExistingServer = async function probeExistingServer(host, port, timeoutMs = 1500) {};
const startBridge = async function startBridge() {};
```

### `background.js` [SIGS]
```javascript
import { RpcServer } from "./lib/rpc.js";
import { BridgeClient } from "./lib/ws-client.js";
import { CdpManager } from "./lib/cdp.js";
import { registerTools, TOOLS } from "./lib/tools.js";
import { registerDispatcher } from "./lib/dispatch.js";
import { getConfig, setConfig, DEFAULTS, onChange } from "./lib/config.js";
import { LastErrorStore } from "./lib/last-error.js";
const getConfig = () => {};
const getIdentity = () => {};
const getSnapshotGeneration = (clientId, tabId) => {};
const setBadge = function setBadge(text, color) {};
const findActiveHttpTab = async function findActiveHttpTab() {};
const simulatePolicy = async function simulatePolicy(msg = {}) {};
const inspectActiveTab = async function inspectActiveTab(kind, requestedTabId = null, requestedUrl = null) {};
const statusPayload = async function statusPayload() {};
const selfTest = async function selfTest() {};
const applyAutoDownload = async function applyAutoDownload(cfg) {};
const boot = async function boot() {};
```

### `lib/forms.js` [SIGS]
```javascript
const normalizeText = function normalizeText(value) {};
const asBoolean = function asBoolean(value) {};
const checkTemporalFormat = function checkTemporalFormat(type,value) {};
const a = function a(z,field,w,x={}) {};
const inspectField = async function inspectField(n,m,c,{sessionId:e=null}={}) {};
const j = function j(kind,info,field) {};
const k = async function k(n,m,c,value,{sessionId:e,field}) {};
const g = async function g(n,m,c,value,{sessionId:e,field}) {};
const d = async function d(n,m,c,value,{sessionId:e,field,type}) {};
const i = async function i(n,m,c,value,{sessionId:e,field}) {};
const setEditableText = async function setEditableText(n,m,c,text,{sessionId:e=null,field="contenteditable",slowly:y=false,delayMs:t=25}={}) {};
const pasteText = async function pasteText(n,m,c,text,{sessionId:e=null,field="paste",clear=false}={}) {};
const h = async function h(n,m,c,e) {};
const setFieldValue = async function setFieldValue(n,m,c,value,{sessionId:e=null,field="field",kind=null,files=null}={},) {};
const uploadFiles = async function uploadFiles(n,m,c,files,{sessionId:e=null,field="file"}={}) {};
const selectTextInElement = async function selectTextInElement(n,m,c,r,{sessionId:e=null,field="field"}={},) {};
```

### `lib/refs.js` [SKEL]
```javascript
import{E,ToolError}from"./errors.js";
import{DEFAULT_CLIENT_ID}from"./protocol.js";
import{AxTreeCache}from"./axcache.js";
export const REF_PREFIX="e",HINT_STORAGE_PREFIX="oc:hints:v1:";
const te=(c,m,o)=>{ /* ... */ };
export function makeRef(e,gen){ /* ... */ }
export function parseRef(ref){ /* ... */ }
export class SnapshotStore{constructor({maxEntries=80,ttlMs=1800000,maxHints=2000,hintTtlMs=600000,cache={},area=null}={}){ /* ... */ }_storageArea(){ /* ... */ }static storageKey(c,t){ /* ... */ }static key(c,t){ /* ... */ }static hintKey(c,r){ /* ... */ }nextGeneration(){ /* ... */ }set(clientId,tabId,snap){ /* ... */ }_persistHints(clientId,tabId){ /* ... */ }async ensureHintsLoaded(){ /* ... */ }get(c,t){ /* ... */ }hintFor(c,r){ /* ... */ }async hintForAsync(c,r){ /* ... */ }resolve(clientId,tabId,{ref,element_index}={}){ /* ... */ }invalidateTab(tabId){ /* ... */ }forgetTab(tabId){ /* ... */ }invalidateClient(clientId){ /* ... */ }clear(){ /* ... */ }sweepHints(now=Date.now()){ /* ... */ }sweep(now=Date.now()){ /* ... */ }stats(){ /* ... */ }}
```

### `bench/agent-eval.mjs` [SIGS]
```javascript
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { existsSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { resolveMcpRuntime } from "../scripts/mcp-dir.mjs";
const call = (method, params = {}, ms = 60000) => {};
const tool = (name, args = {}) => {};
const findBrowser = async function findBrowser() {};
const step = async (name, fn) => {};
const stat = (xs) => {};
```

### `scripts/gate.mjs` [SIGS]
```javascript
import { readFileSync, readdirSync, statSync, existsSync, writeFileSync } from "node:fs";
import { join, dirname, relative, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveMcpSource, resolveMcpRuntime } from "./mcp-dir.mjs";
const add = (id, ok, detail) => {};
const read = function read(rel) {};
const exists = function exists(rel) {};
const walk = function walk(dir, out = []) {};
const between = function between(text, start, end) {};
```

### `lib/tools-extras.js` [SIGS]
```javascript
import{OS_DP,DEVICE_PRESETS,DEVICE_SUITES,resolveDevicePreset,applyOsDeviceEmulation,clearOsDeviceEmulation,platformProbeExpr,auditAutoQa,auditAutoFix,applyLiveCssFix,rollbackLiveCssFix,buildCssPatchText,buildUnifiedGitDiff}from"./os-matrix.mjs";
import{sanitizePromptInjectionText,sanitizeJsOutput,storeSessionImage,getSessionImage,listSessionImages,clearSessionImages,handleUpdatePlan,getPlanState,checkDomainTransitionGuard,updateAgentIndicator,hideAgentIndicatorForCapture,restoreAgentIndicatorAfterCapture,encodeAnimatedGif89a,handleGifCreator,uploadImageOrBase64File,auditPromptInjection,handleShortcuts,executeClaudeComputer,executeBrowserBatch,articleTextProbeExpr,handleClaudeEmulate}from"./claude-parity.mjs";
const te = (c,m,o)=> {};
const auditResponsive = async function auditResponsive(cdp,tabId,args={},{sessionId=null}={}) {};
const d = function d(value) {};
const buildHar = async function buildHar({cdp:y,tabId:I,args:f={}}) {};
const h = function h(e) {};
const handleNetworkExtra = async function handleNetworkExtra({cdp:y,tabId:I,args:f={}}) {};
const registerExtras = function registerExtras(TOOLS,T) {};
```

### `bench/scenario-runner.mjs` [SIGS]
```javascript
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { join, basename } from "node:path";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { resolveMcpRuntime } from "../scripts/mcp-dir.mjs";
const flagValue = (name) => {};
const call = (method, params = {}, ms = 60000) => {};
const tool = (name, args = {}) => {};
const browser = async function browser() {};
const subst = function subst(value, now = Date.now()) {};
const getPath = function getPath(obj, path) {};
const checkExpectation = function checkExpectation(result, exp) {};
const checkStep = function checkStep(result, step) {};
const openTab = async function openTab(url, b, { newTab = false } = {}) {};
const runScenario = async function runScenario(file, b) {};
```

### `bench/snapshot.mjs` [SIGS]
```javascript
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolveMcpRuntime } from "../scripts/mcp-dir.mjs";
const tool = (name, args = {}) => {};
const pct = (arr, p) => {};
const stat = (arr) => {};
```

### `bench/scenarios/tabs.json` [FULL]
```json
{
  "name": "multi-tab-login-spa",
  "tabs": {
    "login": { "url": "{{base}}/login" },
    "app": { "url": "{{base}}/spa" }
  },
  "steps": [
    {
      "tab": "login",
      "tool": "set_value",
      "args": { "selector": "#email", "value": "agent@test.dev" }
    },
    {
      "tab": "login",
      "tool": "set_value",
      "args": { "selector": "#password", "value": "secret" }
    },
    {
      "tab": "login",
      "tool": "click",
      "args": { "selector": "#login", "waitActionable": true, "actionableTimeoutMs": 4000 }
    },
    {
      "tab": "login",
      "tool": "assert",
      "args": { "selector": "#status", "assertState": "text", "text": "welcome", "timeoutMs": 4000 }
    },
    {
      "tab": "app",
      "tool": "click",
      "args": { "selector": "#load", "settle": true, "settleTimeoutMs": 4000, "settleQuietMs": 150 }
    },
    {
      "tab": "app",
      "tool": "assert",
      "args": { "selector": "#status", "assertState": "text", "text": "loaded:42", "timeoutMs": 4000 }
    }
  ]
}
```

### `lib/protocol.js` [FULL]
```javascript
export const PROTOCOL_VERSION = 2;
export const DEFAULT_CLIENT_ID = "default";
export const TOOL_NAMES = [
 "tabs_list",
 "tabs_open",
 "tabs_close",
 "tabs_activate",
 "tabs_lease",
 "navigate",
 "navigate_back",
 "navigate_forward",
 "navigate_reload",
 "snapshot",
 "click",
 "hover",
 "type",
 "set_value",
 "press_key",
 "scroll",
 "screenshot",
 "pdf",
 "emulate",
 "audit",
 "assert",
 "trace",
 "visual_diff",
 "read_text",
 "evaluate",
 "cdp_raw",
 "console_messages",
 "find",
 "wait_for",
 "fill_form",
 "select_option",
 "checkbox",
 "highlight",
 "cookies",
 "session_export",
 "session_import",
 "network",
 "downloads",
 "upload_file",
 "handle_dialog",
 "status",
 "set_browser_label",
 "reload_self",
 "release",
 "capabilities",
 "webmcp_list",
 "webmcp_call",
 ];
```

### `lib/workflow.js` [SIGS]
```javascript
const isSensitiveHint = function isSensitiveHint(A) {};
const o = (A)=> {};
const R = (A,m=200)=> {};
const Y = (A)=> {};
const l = (A)=> {};
const d = (A)=> {};
const isScenarioUrl = function isScenarioUrl(A) {};
const scenarioTabNames = function scenarioTabNames(a) {};
const planScenarioTabs = function planScenarioTabs(a) {};
const resolveStepTab = function resolveStepTab(step,a) {};
const tabStepLabel = function tabStepLabel(step,i,name) {};
const tabCleanupList = function tabCleanupList(ct) {};
const validateScenarioTabs = function validateScenarioTabs(a) {};
const targetOf = (G)=> {};
const L = (G,ks)=> {};
const P = (tg)=> {};
const O = (tl,tg)=> {};
const g = function g(G,k,c) {};
const x = function x(entry,G,tg,c) {};
const z = function z(entry) {};
const buildWorkflowScenario = function buildWorkflowScenario(m,_c={}) {};
const validateScenario = function validateScenario(a) {};
```

### `lib/tools-trace.js` [SKEL]
```javascript
import{E,ToolError}from"./errors.js";
import{num,truncate}from"./util.js";
import{trace}from"./trace.js";
import{buildWorkflowScenario}from"./workflow.js";
import{enforcePolicy,getPolicy}from"./policy.js";
const d=new Set(["status","dump","clear","plan","replay_plan","otel","replay","workflow_export","export_workflow","export_playwright"]),te=(c,m,o)=>{ /* ... */ },b=(i,seq)=>{ /* ... */ },a=(r)=>{ /* ... */ };
export function registerTraceTools(TOOLS){ /* ... */ }
```

### `lib/auth.js` [SKEL]
```javascript
import{E,ToolError}from"./errors.js";
import{sleep as defaultSleep}from"./util.js";
export{collectBotDetectionExpression,collectAuthStateExpression,auditAuthState,extractOtp,auditStorage,auditPerformance,executeSolveChallenge,injectSomOverlay,removeSomOverlay,auditDiagnostics,layoutProbeExpr,auditUiUx}from"./os-matrix.mjs";
const I="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567",l=new Map(),Z=new Map(),te=(k,m,o)=>{ /* ... */ },OTP_SEL='input[autocomplete="one-time-code"],[data-input-otp],input[name*="otp" i],input[name*="totp" i],input[name*="code" i],input[id*="otp" i],input[id*="totp" i]',SPLIT_SEL='input[maxlength="1"],[data-input-otp-slot],[data-input-otp-slot] input,input.otp-digit,input[aria-label*="digit" i]',REC_SEL='input[name*="recovery" i],input[name*="backup" i],input[id*="recovery" i]',SWITCH_RE=/try another way|use verification code|enter a code|authenticator app|use a code|phuong thuc khac/i,f=(cdp,$c,_u,sessionId=null,_o=false)=>{ /* ... */ };
export function buildStealthScript(z={}){ /* ... */ }
export async function resetTabStealth(cdp,$c){ /* ... */ }
export async function handleStealthEmulate(cdp,$c,action,args={},{sessionId=null}={}){ /* ... */ }
export async function auditFingerprint(cdp,$c,args={},{sessionId=null}={}){ /* ... */ }
export function decodeBase32(_v){ /* ... */ }function N(alg){ /* ... */ }
export function parseOtpAuthUri(_r){ /* ... */ }async function O(D,A,$){ /* ... */ }
export async function generateTotp(_e,z={}){ /* ... */ }
export async function resetTabWebAuthn(cdp,$c){ /* ... */ }
export async function handleWebAuthnEmulate(cdp,$c,action,args={},{sessionId=null}={}){ /* ... */ }
export async function fillTotpOrMfa(cdp,$c,args={},{sessionId=null,sleep=defaultSleep}={}){ /* ... */ }
```

### `lib/leases.js` [SKEL]
```javascript
import{E,ToolError}from"./errors.js";const c=1000,e=86400000,MARKS=new Set(["deliverable","handoff","ephemeral"]),te=(k,m,o)=>{ /* ... */ };
export const LEASE_STORAGE_KEY="oc:leases:v1";
export class TabLeases{constructor({defaultTtlMs=60000,now=()=>{ /* ... */ },area=null}={}){ /* ... */ }_storageArea(){ /* ... */ }static key(t){ /* ... */ }_persist(now=this.now()){ /* ... */ }async ensureLoaded(){ /* ... */ }hydrate(){ /* ... */ }purge(now=this.now()){ /* ... */ }lease(tabId,clientId,ttlMs=this.defaultTtlMs,opts={}){ /* ... */ }acquire(t,cl,ttl=this.defaultTtlMs,o={}){ /* ... */ }verifySnapshot(tabId,info,{expectedUrl,expectedTitle}={}){ /* ... */ }mark(tabId,clientId,markKind,ttlMs=this.defaultTtlMs){ /* ... */ }async cleanup(clientId,{closeTab=null}={}){ /* ... */ }assertAccess(tabId,clientId){ /* ... */ }check(t,cl){ /* ... */ }release(tabId,clientId){ /* ... */ }releaseClient(clientId){ /* ... */ }releaseAll(){ /* ... */ }clearTab(tabId){ /* ... */ }onTabClosed(t){ /* ... */ }list(){ /* ... */ }stats(){ /* ... */ }async runTool(args={},{client,requireTab,tabInfo,cdp,store,num}){ /* ... */ }conflict(l,now=this.now()){ /* ... */ }}
export function createLeaseManager(opts){ /* ... */ }
export{TabLeases as TabLeaseManager};
```

### `lib/tools-visual.js` [SKEL]
```javascript
import{E,ToolError}from"./errors.js";
import{bool,num}from"./util.js";
import{decodePng,encodePng,diffRgba,fingerprint,base64FromBytes,bytesFromBase64}from"./png.js";
import{applyMask,applyMaskRects,normalizeMaskRects}from"./mask.js";
import{createVisualStore,VisualQuotaError}from"./visual-store.js";
const d=8_000_000,te=(c,m,o)=>{ /* ... */ },o=(ms)=>{ /* ... */ },f=(rs)=>{ /* ... */ },mp=(m,rm)=>{ /* ... */ };
export function registerVisualTools(TOOLS,{requireTab,captureScreenshot,cdp,sessionForFrame,visualStore=null}){ /* ... */ }
```

### `feature_tree_chunks/step2_module_scopes/module_m03_human_bezier_stealth_captcha_totp.json` [SKEL]
```json
{
  "step": 2,
  "module_id": "<elided>",
  "slug": "<elided>",
  "name": "<elided>",
  "layer_or_port": "<elided>",
  "contextcraft_tier": "<elided>",
  "scope_constraint_for_ai": "<elided>",
  "scoped_files": [
    "lib/human.js",
    "lib/keyboard.js",
    "lib/auth.js",
    "lib/tools-actions.js",
    "lib/ai-studio.mjs"
  ],
  "sub_features": [
    {
      "code": "<elided>",
      "title": "<elided>",
      "desc": "<elided>"
    },
    {
      "code": "<elided>",
      "title": "<elided>",
      "desc": "<elided>"
    },
    {
      "code": "<elided>",
      "title": "<elided>",
      "desc": "<elided>"
    },
    {
      "code": "<elided>",
      "title": "<elided>",
      "desc": "<elided>"
    }
  ],
  "execution_node_ids": [
    "NODE-M03-01",
    "NODE-M03-02",
    "NODE-M03-03"
  ],
  "next_step_file": "<elided>",
  "next_step_prompt": "<elided>"
}
```

### `lib/tools-actions.js` [SKEL]
```javascript
import{resolveActionability}from"./actionability.js";
import{waitForSettled}from"./settle.js";
import*as forms from"./forms.js";
import{moveHumanPointer,dispatchTouchGesture,buildTypingSchedule}from"./human.js";
import{executeSolveChallenge,fillTotpOrMfa}from"./auth.js";
export function registerActionTools(TOOLS,ctx){ /* ... */ }
```

### `lib/ax.js` [SKEL]
```javascript
import{buildEntries,renderSnapshot}from"./snapshot.js";
import{mapLimit}from"./util.js";
export async function readAxTree(cdp,tabId){ /* ... */ }function g({interactiveOnly,maxDepth,includeText}){ /* ... */ }
export async function readAxTreeCached(cdp,store,{clientId,tabId,frame=null}){ /* ... */ }function d(store,entry,c,build){ /* ... */ }
export function buildEntriesCached(store,entry,tree,opts={}){ /* ... */ }
export async function boxesFor(cdp,tabId,entries,{concurrency=6}={}){ /* ... */ }
export async function captureSnapshot({cdp,store,clientId,tabId,url="",title="",source="snapshot",maxNodes=200,offset=0,interactiveOnly=false,depth=20,includeText=true,includeBoxes=false,diff=false,frames=true,maxFrames=5,}){ /* ... */ }
```

### `lib/keyboard.js` [SIGS]
```javascript
const d = function d(ch) {};
const c = function c(token) {};
const parseKey = function parseKey(input) {};
const keyEventPayloads = function keyEventPayloads(parsed) {};
```

### `lib/tools-find.js` [SKEL]
```javascript
import{E,ToolError}from"./errors.js";
import{bool,num}from"./util.js";
import{readAxTreeCached,buildEntriesCached}from"./ax.js";const te=(c,m,o)=>{ /* ... */ };
export function registerFindTools(TOOLS,{cdp,store,clientIdOf,requireTab,tabInfo}){ /* ... */ }
```

### `lib/png.js` [SKEL]
```javascript
const F=new Uint8Array([137,80,78,71,13,10,26,10]);
export function bytesFromBase64(input){ /* ... */ }
export function base64FromBytes(bytes){ /* ... */ }let l=null;function J(){ /* ... */ }
export function crc32(bytes){ /* ... */ }async function A(bytes,stream){ /* ... */ }
export function inflateZlib(bytes){ /* ... */ }
export function deflateZlib(bytes){ /* ... */ }function u32(view,off){ /* ... */ }function m(arr,off,v){ /* ... */ }function H(parts){ /* ... */ }function E(bytes){ /* ... */ }function R(a,b,c){ /* ... */ }function K(raw,width,height,e){ /* ... */ }
export async function decodePng(input){ /* ... */ }function r(type,data){ /* ... */ }
export async function encodePng({width,height,data}){ /* ... */ }
export function fingerprint(input){ /* ... */ }
export function diffRgba(before,after,{threshold=0.1,buildImage=true}={}){ /* ... */ }
export async function diffPng(beforeBytes,afterBytes,opts={}){ /* ... */ }
```

### `lib/settle.js` [SKEL]
```javascript
import{E,ToolError}from"./errors.js";
import{sleep}from"./util.js";
export async function waitForSettled(cdp,tabId,{timeoutMs=3000,quietMs=250,pollMs=80,sessionId=null}={},){ /* ... */ }
```

### `test/live/multi-client.mjs` [SIGS]
```javascript
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { resolveMcpRuntime } from "../../scripts/mcp-dir.mjs";
const ok = (name, detail) => {};
const bad = (name, detail) => {};
const info = (name, detail) => {};
const Client = class Client {
    constructor(name) {}
    async connect() {}
    request(method, params = {}, timeoutMs = 60000) {}
    tool(name, args = {}) {}
    close() {}
};
const sleep = (ms) => {};
const tabIds = (text) => {};
const main = async function main() {};
const report = function report() {};
```

### `lib/tools-assert.js` [SKEL]
```javascript
import{E,ToolError}from"./errors.js";
import{num,bool,sleep,truncate}from"./util.js";const h=new Set(["visible","hidden","enabled","disabled","text","value","count","attribute","element_info"]),i=new Set(["ui","network","console","url","element_info"]),te=(c,m,o)=>{ /* ... */ };function g(attribute,cnt="1"){ /* ... */ }function probeExpression(selector,attribute){ /* ... */ }function j(state,probe,args){ /* ... */ }function b(s,state){ /* ... */ }
export function matchUrlPattern(url,pattern){ /* ... */ }function a(args){ /* ... */ }function c(req,args,re){ /* ... */ }function d(msg,args,re){ /* ... */ }
export function registerAssertTool(TOOLS,{cdp,requireTab,resolveAnyTarget,sessionForFrame,dom}){ /* ... */ }
```

### `.github/workflows/gate.yml` [FULL]
```yaml
name: gate

on:
  push:
  pull_request:

jobs:
  gate:
    runs-on: ubuntu-latest
    env:
      OPENCODE_CHROME_MCP_DIR: mcp
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: "24"
          cache: npm
          cache-dependency-path: mcp/package-lock.json
      - name: Install MCP bridge dependencies
        working-directory: mcp
        run: npm ci
      - name: Unit + integration tests
        run: node --test "test/**/*.test.mjs"
      - name: Gate (manifest, contract, docs, secrets, bridge security)
        run: node scripts/gate.mjs
      - name: Package
        run: node scripts/package.mjs
      - name: Verify release manifest + zip
        run: node scripts/release-verify.mjs
      - uses: actions/upload-artifact@v4
        with:
          name: extension-zip
          path: |
            dist/*.zip
            dist/release-manifest.json
```

### `lib/dispatch.js` [SKEL]
```javascript
import{TOOLS}from"./tools.js";
import{E,ToolError,asToolError}from"./errors.js";
import{trace}from"./trace.js";
import{enforcePolicy,getPolicy as getStoredPolicy}from"./policy.js";async function defaultTabUrl(tabId){ /* ... */ }
export function registerDispatcher(rpc,{tools=TOOLS,getIdentity=()=>{ /* ... */ },getSnapshotGeneration=()=>{ /* ... */ },getPolicy=getStoredPolicy,getTabUrl=defaultTabUrl,}={},){ /* ... */ }
```

### `lib/capabilities.js` [SIGS]
```javascript
const c = ([risk,readOnly,destructive,idempotent])=> {};
const capabilityFor = function capabilityFor(name) {};
const buildCapabilities = function buildCapabilities({version="0.0.0",toolNames=[]}={}) {};
```

### `lib/ws-client.js` [SKEL]
```javascript
import{browserIdentity}from"./browser-id.js";
import{PROTOCOL_VERSION}from"./protocol.js";const DEFAULTS={url:"ws://127.0.0.1:18760",token:"",maxBackoffMs:30000,baseBackoffMs:1000,stableAfterMs:10000,heartbeatMs:20000,};
export class BridgeClient{constructor(opts={}){ /* ... */ }status(s,detail){ /* ... */ }connect(){ /* ... */ }startHeartbeat(){ /* ... */ }checkHeartbeat(a=this.opts.heartbeatMs??20000){ /* ... */ }stopHeartbeat(){ /* ... */ }isSuperseded(raw){ /* ... */ }isRejected(raw){ /* ... */ }scheduleReconnect(){ /* ... */ }sendHello(){ /* ... */ }sendHelloPayload(){ /* ... */ }send(obj){ /* ... */ }updateConfig({url,token,heartbeatMs}){ /* ... */ }close(){ /* ... */ }}
```

### `lib/downloads.js` [SKEL]
```javascript
import{sleep}from"./util.js";
export function hasDownloadsApi(){ /* ... */ }
export async function listDownloads(limit=20){ /* ... */ }
export function normalize(item){ /* ... */ }
export async function startDownload({url,filename,saveAs=false}){ /* ... */ }
export async function waitForDownload({id=null,since=0,timeoutMs=30000}={}){ /* ... */ }
export async function cancelDownload(id){ /* ... */ }
export async function eraseDownload(id){ /* ... */ }
export function hasContentSettings(){ /* ... */ }
export async function setAutoAllowDownloads(enabled,pattern="<all_urls>"){ /* ... */ }
export async function getAutoAllowDownloads(url="https://example.com/"){ /* ... */ }
```

### `lib/wait.js` [SKEL]
```javascript
import{E,ToolError}from"./errors.js";
export async function pageState(cdp,tabId){ /* ... */ }
export async function waitForLoad(cdp,tabId,{timeoutMs=15000,waitUntil="load",pollMs=120}={}){ /* ... */ }
export async function waitForFunction(cdp,tabId,expression,{timeoutMs=15000,pollMs=150,sessionId=null}={}){ /* ... */ }
export function waitForText(cdp,tabId,text,opts={}){ /* ... */ }function b(u){ /* ... */ }
export async function waitForNavigation(cdp,tabId,{epochBefore=0,targetUrl="",timeoutMs=15000,waitUntil="load",pollMs=120}={}){ /* ... */ }
```

### `lib/tools-session.js` [SKEL]
```javascript
import{E,ToolError}from"./errors.js";
import{exportSession,importSession}from"./session.js";function exportText(result){ /* ... */ }
export function registerSessionTools(TOOLS,{cdp,requireTab,tabInfo}){ /* ... */ }
```

### `.opencode/agents/human-physics-engineer.md` [SIGS]
```markdown
[
  {
    "name": "Human Physics Engineer",
    "kind": "heading"
  },
  {
    "name": "Scope",
    "kind": "heading"
  },
  {
    "name": "Rules",
    "kind": "heading"
  },
  {
    "name": "Rules",
    "kind": "heading"
  }
]
```

### `bench/eval-policies.mjs` [SIGS]
```javascript
import { readFileSync, writeFileSync, existsSync } from "node:fs";
```

### `lib/retry.js` [SKEL]
```javascript
import{asToolError,E}from"./errors.js";
export const RETRYABLE_CODES=new Set([E.STALE_REF,E.REF_NOT_FOUND,E.TIMEOUT,E.CDP_TIMEOUT]);
export async function withRetry(fn,{retries=2,shouldRetry=()=>{ /* ... */ },beforeRetry=null}={}){ /* ... */ }
```

### `lib/browser-id.js` [SKEL]
```javascript
 const c="opencodeBrowserLabel";const a="opencodeInstanceId";async function getInstanceId(){ /* ... */ }
export function deriveLabel(){ /* ... */ }
export async function getBrowserLabel(){ /* ... */ }
export async function setBrowserLabel(label){ /* ... */ }
export async function browserIdentity(){ /* ... */ }
```

### `scripts/package.mjs` [SIGS]
```javascript
import { relative } from "node:path";
import { ROOT, buildRelease, runTestSuite } from "./release.mjs";
import { validateRelease } from "./release-guard.mjs";
```

### `scripts/release-verify.mjs` [SIGS]
```javascript
import { ROOT, runTestSuite } from "./release.mjs";
import { verifyRelease } from "./release-guard.mjs";
```

### `lib/actionability.js` [SIGS]
```javascript
const resolveActionability = function resolveActionability(args={}) {};
```

### `bench/fixture-server.mjs` [SIGS]
```javascript
import { createServer } from "node:http";
```
