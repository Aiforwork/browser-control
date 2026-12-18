import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const port = Number(process.env.BROWSER_TEST_PORT || 9335);
const base = 'http://127.0.0.1:' + port;
const extensionId = 'admncfbcepanalhpnpfkolbhhddplolj';
const article = Array.from({length: 12}, (_, i) => 'Article sentence ' + i + ' explains browser observation and reliable source evidence.').join(' ');
const html = '<!doctype html><html><head><title>Browser source upgrade fixture</title></head><body><nav>' +
  Array.from({length: 20}, (_, i) => '<a href="#n' + i + '">Navigation ' + i + '</a>').join(' ') +
  '</nav><main><article><h1>Fixture article</h1><p>' + article + '</p></article>' +
  '<button>Save</button><button>Save</button><table><thead><tr><th>Item</th></tr></thead><tbody><tr><td>One</td></tr></tbody></table>' +
  '<table><tr><td>Two</td></tr></table></main><footer>Footer boilerplate</footer></body></html>';
const downloadRoot = mkdtempSync(join(tmpdir(), 'oc-browser-trace-downloads-'));
const guard=setTimeout(()=>{console.error('Live harness deadline');process.exit(1)},90000);
const server = createServer((req, res) => { res.writeHead(200, {'content-type': 'text/html; charset=utf-8'}); res.end(html); });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const url = 'http://127.0.0.1:' + server.address().port + '/';
let sequence = 0;
const pending = new Map();
const targets = await (await fetch(base + '/json/list')).json();
const worker = targets.find(t => t.url === 'chrome-extension://' + extensionId + '/background.js');
assert.ok(worker, 'owned test extension service worker is present');
const ws = new WebSocket(worker.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
ws.onmessage = event => {
  const m = JSON.parse(event.data); const p = pending.get(m.id);
  if (!p) return; clearTimeout(p.timer); pending.delete(m.id);
  m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
};
const cdp = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++sequence; const timer = setTimeout(() => { pending.delete(id); reject(new Error('owned worker CDP deadline')); }, 20000);
  pending.set(id, {resolve, reject, timer}); ws.send(JSON.stringify({id, method, params}));
});
const evaluate = async expression => {
  const r = await cdp('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
let browserId;
const bridge=new WebSocket('ws://127.0.0.1:18760');
await new Promise((resolve,reject)=>{bridge.onopen=resolve;bridge.onerror=reject;});
const requests=new Map();
bridge.onmessage=event=>{
  const message=JSON.parse(event.data),p=requests.get(message.id);
  if(!p)return;clearTimeout(p.timer);requests.delete(message.id);
  message.error?p.reject(Object.assign(new Error(message.error.message),{wire:message.error})):p.resolve(message.result);
};
bridge.send(JSON.stringify({jsonrpc:'2.0',method:'hello',params:{client:'opencode-chrome-mcp'}}));
const rpc=(method,params={})=>new Promise((resolve,reject)=>{
  const id=++sequence,timer=setTimeout(()=>{requests.delete(id);reject(new Error('fixture bridge deadline'))},20000);
  requests.set(id,{resolve,reject,timer});bridge.send(JSON.stringify({jsonrpc:'2.0',id,method,params}));
});
const call=(name,args={})=>rpc('tool.call',{name,arguments:{...args,browser:browserId},clientId:'browser-upgrade-owned-fixture'});
let tabId;
const results = [];
let browserSocket;
const configureDownloads = async () => {
  const version = await (await fetch(base + '/json/version')).json();
  browserSocket = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{browserSocket.onopen=resolve;browserSocket.onerror=reject;});
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('owned download configuration deadline')),10000);
    browserSocket.onmessage=event=>{const x=JSON.parse(event.data);if(x.id!==1)return;clearTimeout(timer);x.error?reject(new Error(x.error.message)):resolve(x.result);};
    browserSocket.send(JSON.stringify({id:1,method:'Browser.setDownloadBehavior',params:{behavior:'allow',downloadPath:downloadRoot}}));
  });
};
const check = async (name, fn) => { console.error('Checking '+name); const details = await fn(); results.push({name, ok: true, ...details}); };
try {
  console.error('Checking worker identity');
  const identity = await evaluate('({name:chrome.runtime.getManifest().name,version:chrome.runtime.getManifest().version})');
  assert.equal(identity.name, 'OpenCode Browser Control');
  browserId=await evaluate('(async()=>{const x=await chrome.storage.local.get(\'opencodeInstanceId\');return x.opencodeInstanceId;})()');
  const browsers=await rpc('browsers');assert.ok(browsers.some(x=>x.id===browserId),'owned test browser registered with bridge');
  tabId = await evaluate('(async()=>{const t=await chrome.tabs.create({url:' + JSON.stringify(url) + ',active:true});return t.id;})()');
  console.error('Checking fixture readiness');
  await evaluate('(async()=>{const t=await chrome.tabs.get('+tabId+');if(t.status===\'complete\')return true;return new Promise(resolve=>{const fn=(id,info)=>{if(id==='+tabId+'&&info.status===\'complete\'){chrome.tabs.onUpdated.removeListener(fn);resolve(true)}};chrome.tabs.onUpdated.addListener(fn);});})()');
  await check('table scope and item cap', async () => {
    const r = await call('read_text', {tabId, mode: 'tables', maxItems: 1});
    assert.equal(r.data.contentScope, 'table'); assert.equal(r.data.scanExhaustive, false);
    assert.equal(r.data.count, 1); return {scope: r.data.contentScope, exhaustive: r.data.scanExhaustive};
  });
  await check('complete table extraction within scope', async () => {
    const r = await call('read_text', {tabId, mode: 'tables', maxItems: 5, maxChars: 20000});
    assert.equal(r.data.count, 2); assert.equal(r.data.scanExhaustive, true);
    return {count: r.data.count};
  });
  await check('fit preserves article and removes navigation', async () => {
    const r = await call('read_text', {tabId, mode: 'fit', maxChars: 20000});
    assert.equal(r.data.contentScope, 'fit'); assert.ok(r.text.includes(article));
    assert.ok(!r.text.includes('Navigation 0')); assert.ok(!r.text.includes('Footer boilerplate'));
    return {chars: r.text.length, threshold: r.data.threshold};
  });
  await check('duplicate labels retain stable distinct refs', async () => {
    const r = await call('snapshot', {tabId, maxNodes: 200, force: true, interactiveOnly: true});
    assert.match(r.text, /dup=1\/2/); assert.match(r.text, /dup=2\/2/);
    const g = r.data.duplicates.find(x => x.role === 'button' && x.name === 'Save');
    assert.equal(g.count, 2); assert.equal(new Set(g.refs).size, 2);
    return {duplicateCount: g.count};
  });
  await check('unchanged predecessor and real page mutation', async () => {
    const r = await call('snapshot', {tabId, diff: true, maxNodes: 200, force: true, interactiveOnly: true});
    assert.equal(r.data.reused.used, true, JSON.stringify(r.data)); assert.equal(r.data.changed, false);
    await call('evaluate', {tabId, expression: "document.querySelectorAll('button')[1].textContent='Updated fixture button'"});
    const next = await call('snapshot', {tabId, diff: true, maxNodes: 200, force: true, interactiveOnly: true});
    assert.equal(next.data.reused.used, false); assert.equal(next.data.changed, true);
    assert.equal(typeof next.data.unifiedDiff, 'string'); assert.ok(next.data.unifiedDiff.length <= 2048);
    assert.ok(next.data.unifiedDiff.includes('Updated fixture button'));
    return {reused: true, changedAfterMutation: next.data.changed};
  });
  await check('timeout reports uncertainty and does not repeat the effect', async () => {
    let failure;
    try {
      await call('evaluate',{tabId,timeoutMs:1,expression:"new Promise(resolve=>setTimeout(()=>{window.fixtureEffects=(window.fixtureEffects||0)+1;resolve(window.fixtureEffects)},150))"});
    } catch (error) { failure=error.wire?.data; }
    assert.ok(failure,'evaluate must time out');
    assert.equal(failure.code,'E_CDP_TIMEOUT');
    assert.equal(failure.details.effectState,'unknown');
    const settled=await call('evaluate',{tabId,expression:"new Promise(resolve=>{const check=()=>window.fixtureEffects?resolve(window.fixtureEffects):requestAnimationFrame(check);check()})"});
    assert.equal(settled.data.value,1);
    return {code:failure.code,effectState:failure.details.effectState,observedEffects:settled.data.value};
  });
  await check('snapshot annotations sanitize invisible source characters', async () => {
    await call('evaluate',{tabId,expression:"document.querySelectorAll('button').forEach(x=>x.textContent='pay\\u200bload')"});
    const named=await call('snapshot',{tabId,maxNodes:200,force:true,interactiveOnly:true});
    const group=named.data.duplicates.find(x=>x.role==='button');
    assert.ok(group);assert.ok(!JSON.stringify(group).includes('\u200b'));
    await call('evaluate',{tabId,expression:"document.querySelectorAll('button')[1].textContent='change\\u200bnow'"});
    const diff=await call('snapshot',{tabId,diff:true,maxNodes:200,force:true,interactiveOnly:true});
    assert.equal(typeof diff.data.unifiedDiff,'string');
    assert.ok(!diff.data.unifiedDiff.includes('\u200b'));
    return {duplicatesSanitized:true,diffSanitized:true};
  });
  await check('actual stdio MCP insights preserve the owned browser target', async () => {
    const child=spawn(process.execPath,[fileURLToPath(new URL('../../mcp/src/index.js',import.meta.url))],{
      cwd:fileURLToPath(new URL('../../mcp',import.meta.url)),env:{...process.env,OPENCODE_CHROME_PORT:'18760',OPENCODE_CHROME_HOST:'127.0.0.1',OPENCODE_MCP_PROFILE:'core'},stdio:['pipe','pipe','pipe'],windowsHide:true
    });
    const lines=createInterface({input:child.stdout}),waiting=new Map();let id=0;
    child.stderr.on('data',()=>{});
    lines.on('line',line=>{let x;try{x=JSON.parse(line)}catch{return}const p=waiting.get(x.id);if(p){clearTimeout(p.timer);waiting.delete(x.id);p.resolve(x);}});
    const request=(method,params={})=>new Promise((resolve,reject)=>{const key=++id,timer=setTimeout(()=>{waiting.delete(key);reject(Error('owned MCP deadline'))},20000);waiting.set(key,{resolve,reject,timer});child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:key,method,params})+'\n');});
    try {
      const ready=await request('initialize',{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'owned-browser-upgrade-fixture',version:'1'}});
      assert.ok(ready.result);
      child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
      const response=await request('tools/call',{name:'chrome_page',arguments:{action:'perf_insights',browser:browserId,tabId,timeoutMs:10000,maxChars:4096}});
      assert.ok(response.result&&!response.result.isError,JSON.stringify(response));
      assert.equal(response.result.content.length,1);
      const text=response.result.content[0].text,data=JSON.parse(text);
      assert.deepEqual(data.target,{browserId,tabId});assert.equal(data.untrusted,true);
      assert.equal(data.coverage.cssUsage.state,'unavailable');assert.equal(data.coverage.cssUsage.unusedRatio,null);
      assert.equal(data.budget.usedChars,text.length);assert.ok(text.length<=4096);
      return {targetMatched:true,cssCoverage:'unavailable',chars:text.length,resourceCoverage:data.coverage.resources.state};
    } finally {
      for(const p of waiting.values()){clearTimeout(p.timer);p.reject(Error('owned MCP closed'))}
      lines.close();child.stdin.end();
      if(child.exitCode===null)await new Promise(resolve=>{child.once('exit',resolve);setTimeout(()=>{if(child.exitCode===null)child.kill();resolve()},1000)});
    }
  });
  await check('real ReturnAsStream trace downloads valid nonempty JSON', async () => {
    await configureDownloads();
    const start=await call('perf_trace',{tabId,action:'start'});
    assert.equal(start.data.state,'active');
    await call('evaluate',{tabId,expression:"(()=>{performance.mark('owned-fixture-start');for(let i=0;i<500;i++){const n=document.createElement('div');n.textContent='trace fixture '+i;document.body.appendChild(n);n.getBoundingClientRect();n.remove()}performance.mark('owned-fixture-end');performance.measure('owned-fixture-work','owned-fixture-start','owned-fixture-end');return true})()"});
    const stop=await call('perf_trace',{tabId,action:'stop',timeoutMs:30000});
    assert.equal(stop.data.complete,true);assert.equal(stop.data.truncated,false);
    assert.ok(stop.data.events>0);assert.ok(stop.data.bytes>0);
    const rel=relative(downloadRoot,stop.data.path);
    assert.ok(rel && !rel.startsWith('..') && !isAbsolute(rel),'trace artifact stays in owned download directory');
    const bytes=readFileSync(stop.data.path),parsed=JSON.parse(bytes.toString('utf8'));
    assert.ok(Array.isArray(parsed.traceEvents));assert.equal(parsed.traceEvents.length,stop.data.events);
    assert.equal(bytes.length,stop.data.bytes);
    return {events:parsed.traceEvents.length,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),complete:stop.data.complete,artifact:stop.data.path};
  });
  console.log(JSON.stringify({ok: true, transport: 'real bridge -> owned Chromium extension -> CDP', identity, checks: results}, null, 2));
} finally {
  if (tabId !== undefined) {
    try { await evaluate('chrome.tabs.remove(' + tabId + ')'); } catch {}
  }
  clearTimeout(guard); browserSocket?.close(); bridge.close(); ws.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
}
