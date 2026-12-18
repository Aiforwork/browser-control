import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {createServer} from "node:net";
import {createInterface} from "node:readline";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {once} from "node:events";
import {randomBytes} from "node:crypto";
import {readFileSync,unlinkSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
const require=createRequire(new URL("../../mcp/package.json",import.meta.url));
const {WebSocket}=require("ws");
import { freePort } from "../helpers/free-port.mjs";
const fixtureToken=randomBytes(24).toString("hex");

test("real stdio MCP exposes performance schemas and routes direct actions plus aliases",{timeout:25000},async t=>{
  const port=await freePort();
  const child=spawn(process.execPath,[fileURLToPath(new URL("../../mcp/src/index.js",import.meta.url))],{
    cwd:fileURLToPath(new URL("../../mcp",import.meta.url)),
    env:{...process.env,OPENCODE_CHROME_PORT:String(port),OPENCODE_CHROME_HOST:"127.0.0.1",OPENCODE_CHROME_TOKEN:fixtureToken,OPENCODE_MCP_PROFILE:"core"},
    stdio:["pipe","pipe","pipe"],windowsHide:true
  });
  let stderr="";
  child.stderr.on("data",chunk=>{stderr=(stderr+chunk).slice(-4000);});
  const lines=createInterface({input:child.stdout});
  const pending=new Map();
  let sequence=1,extension=null;
  lines.on("line",line=>{
    let message;try{message=JSON.parse(line);}catch{return;}
    const p=pending.get(message.id);
    if(p){pending.delete(message.id);clearTimeout(p.timer);p.resolve(message);}
  });
  const rpc=(method,params={})=>new Promise((resolve,reject)=>{
    const id=sequence++;
    const timer=setTimeout(()=>{pending.delete(id);reject(Error("MCP fixture deadline: "+method));},8000);
    pending.set(id,{resolve,reject,timer});
    child.stdin.write(JSON.stringify({jsonrpc:"2.0",id,method,params})+"\n");
  });
  t.after(async()=>{
    extension?.terminate();
    for(const p of pending.values()){clearTimeout(p.timer);p.reject(Error("fixture closed"));}
    lines.close();
    child.stdin.end();
    if(child.exitCode===null){child.kill();await Promise.race([once(child,"exit"),new Promise(resolve=>setTimeout(resolve,1000))]);}
    try{const lock=join(tmpdir(),"opencode-chrome-bridge-"+port+".lock");if(readFileSync(lock,"utf8").trim()===String(child.pid))unlinkSync(lock);}catch{}
  });
  const initialized=await rpc("initialize",{protocolVersion:"2024-11-05",capabilities:{},clientInfo:{name:"perf-fixture",version:"1"}});
  assert.ok(initialized.result,stderr);
  assert.equal(initialized.result.serverInfo.version,JSON.parse(readFileSync(new URL('../../manifest.json',import.meta.url),'utf8')).version);
  child.stdin.write(JSON.stringify({jsonrpc:"2.0",method:"notifications/initialized"})+"\n");
  const listed=await rpc("tools/list");
  const page=listed.result.tools.find(tool=>tool.name==="chrome_page");
  for(const name of ["perf_insights","perf_trace","perf_trace_start","perf_trace_stop","perf_trace_status"])assert.ok(page.inputSchema.properties.action.enum.includes(name),name);
  assert.deepEqual(page.inputSchema.properties.perfAction.enum,["start","stop","status"]);
  extension=new WebSocket("ws://127.0.0.1:"+port,{origin:"chrome-extension://perf-fixture"});
  await once(extension,"open");
  const calls=[];
  let primaryFails=false;
  let auditDelayMs=0;
  let auditRequests=0;
  extension.on("message",bytes=>{
    const request=JSON.parse(bytes);
    if(request.method!=="tool.call")return;
    const name=request.params.name,args=request.params.arguments??{};
    calls.push({name,args});
    let result;
    if(name==="audit") {
      auditRequests++;
      result=primaryFails?{isError:true,text:"query?token=PRIVATE_CANARY",data:{tabId:17,code:"E_DIALOG_OPEN"}}:{text:"metrics",data:{tabId:17,url:"https://fixture.test/page",lcpMs:4300,fcpMs:2000,ttfbMs:900,cls:0.12}};
      if(auditDelayMs)setTimeout(()=>extension.send(JSON.stringify({jsonrpc:"2.0",id:request.id,result})),auditDelayMs);
      else extension.send(JSON.stringify({jsonrpc:"2.0",id:request.id,result}));
      return;
    }
    else if(name==="evaluate")result={text:"resources",data:{tabId:17,value:{url:"https://fixture.test/page",resources:[],total:0,truncated:false}}};
    else if(name==="perf_trace")result={text:"trace "+args.action,data:{tabId:17,action:args.action}};
    else result={isError:true,text:"unexpected fixture tool",data:{tabId:17,code:"E_BAD_ARGS"}};
    extension.send(JSON.stringify({jsonrpc:"2.0",id:request.id,result}));
  });
  extension.send(JSON.stringify({jsonrpc:"2.0",method:"hello",params:{client:"opencode-chrome-extension",instanceId:"perf-fixture-browser",label:"Perf fixture",version:"2.42.0",token:fixtureToken}}));
  let ready=false;
  for(let i=0;i<10;i++) {
    const browsers=await rpc("tools/call",{name:"chrome_tab",arguments:{action:"browsers"}});
    if(JSON.stringify(browsers).includes("perf-fixture-browser")){ready=true;break;}
  }
  assert.equal(ready,true,stderr);
  const result=await rpc("tools/call",{name:"chrome_page",arguments:{action:"perf_insights",browser:"perf-fixture-browser"}});
  assert.equal(result.result.isError,false,JSON.stringify(result));
  const body=JSON.parse(result.result.content[0].text);
  assert.deepEqual(body.target,{browserId:"perf-fixture-browser",tabId:17});
  assert.equal(body.coverage.cssUsage.state,"unavailable");
  assert.equal(body.untrusted,true);
  assert.equal(calls[1].args.tabId,17);
  assert.equal(calls[1].args.browser,"perf-fixture-browser");
  assert.deepEqual(calls.map(call=>call.name),["audit","evaluate"]);
  for(const [action,perfAction,want] of [["perf_trace","start","start"],["perf_trace","stop","stop"],["perf_trace","status","status"],["perf_trace_start",undefined,"start"],["perf_trace_stop",undefined,"stop"],["perf_trace_status",undefined,"status"]]) {
    const response=await rpc("tools/call",{name:"chrome_page",arguments:{action,browser:"perf-fixture-browser",tabId:17,...(perfAction?{perfAction}:{})}});
    assert.ok(!response.error,JSON.stringify(response));
    assert.equal(calls.at(-1).name,"perf_trace");
    assert.equal(calls.at(-1).args.action,want);
  }
  primaryFails=true;
  const denied=await rpc("tools/call",{name:"chrome_page",arguments:{action:"perf_insights",browser:"perf-fixture-browser",tabId:17}});
  assert.equal(denied.result.isError,true);
  assert.equal(JSON.parse(denied.result.content[0].text).error.code,"E_DIALOG_OPEN");
  assert.equal(JSON.stringify(denied).includes("PRIVATE_CANARY"),false);
  primaryFails=false;
  auditDelayMs=250;
  auditRequests=0;
  calls.length=0;
  const zombieStarted=performance.now();
  const timedOut=await rpc("tools/call",{name:"chrome_page",arguments:{action:"perf_insights",browser:"perf-fixture-browser",timeoutMs:120}});
  const zombieElapsed=performance.now()-zombieStarted;
  assert.equal(timedOut.result.isError,true,JSON.stringify(timedOut));
  assert.equal(JSON.parse(timedOut.result.content[0].text).error.code,"E_PERF_TIMEOUT");
  assert.ok(zombieElapsed<700,`perf returned after ${zombieElapsed}ms`);
  await new Promise(resolve=>setTimeout(resolve,900));
  assert.equal(auditRequests,1,"delayed audit must not be retried");
  assert.deepEqual(calls.map(call=>call.name),["audit"],"late audit must not produce a secondary evaluate");
});
