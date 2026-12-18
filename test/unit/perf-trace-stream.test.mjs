import test from "node:test";
import assert from "node:assert/strict";
import {createChromeMock} from "../harness.mjs";
import {CdpManager} from "../../lib/cdp.js";
import {handlePerfTrace} from "../../lib/perf-trace.js";

function fixture(options={}) {
  const mock=createChromeMock();
  const cdp=new CdpManager({traceMaxBytes:options.maxBytes??41943040,traceMaxEvents:options.maxEvents??200000});
  cdp.init();
  const calls=[],files=[];
  let parts=options.parts??[{data:JSON.stringify({traceEvents:[{name:"FunctionCall",args:{label:"\u754c"}}]}),eof:true}];
  mock.chrome.downloads={download:async opts=>{if(options.downloadFail)throw Error("private-canary");files.push(opts);return 1;},search:async()=>[{filename:"owned-trace.json",state:"complete"}]};
  cdp.ensureAttached=async()=>{};
  cdp.send=async(tabId,method,params={},sendOptions={})=>{
    calls.push({tabId,method,params,sendOptions});
    if(method==="Tracing.end") {
      if(options.loss)mock.emitDebuggerEvent(tabId,"Tracing.tracingComplete",{stream:"trace-stream",dataLossOccurred:true});
      else mock.emitDebuggerEvent(tabId,"Tracing.tracingComplete",{stream:"trace-stream",dataLossOccurred:false});
    }
    if(method==="IO.read") {if(options.readFail)throw Error("private-canary");return parts.shift()??{data:"",eof:true};}
    return {};
  };
  const run=(action,args={})=>handlePerfTrace({cdp,requireTab:async x=>x.tabId??1,args:{action,tabId:1,__clientId:"A",...args}});
  return {mock,cdp,calls,files,run};
}

test("stream-only completion is read closed and exported with real UTF8 byte count",async()=>{
  const f=fixture();await f.run("start");const r=await f.run("stop");
  assert.equal(r.data.events,1);assert.equal(r.data.complete,true);
  assert.equal(f.calls.filter(x=>x.method==="IO.read").length,1);
  assert.equal(f.calls.find(x=>x.method==="IO.read").params.size,65536);
  assert.equal(f.calls.filter(x=>x.method==="IO.close").length,1);
  const body=decodeURIComponent(f.files[0].url.split(",")[1]);
  assert.equal(r.data.bytes,new TextEncoder().encode(body).length);
  assert.equal(JSON.parse(body).traceEvents[0].args.label,"\u754c");
});

test("one browser-wide lease denies foreign clients and tabs before ending",async()=>{
  const f=fixture();await f.run("start");
  for(const args of [{__clientId:"B"},{tabId:2}]) {
    await assert.rejects(()=>f.run("stop",args),e=>e.code==="E_TRACE_OWNER");
    await assert.rejects(()=>f.run("status",args),e=>e.code==="E_TRACE_OWNER");
    await assert.rejects(()=>f.run("start",args),e=>e.code==="E_TRACE_BUSY");
  }
  assert.equal(f.calls.filter(x=>x.method==="Tracing.end").length,0);
  await f.run("stop");
});

test("new start discards stale buffer and late events cannot recreate a collector",async()=>{
  const f=fixture();f.cdp.pushTrace(1,[{name:"old"}]);await f.run("start");
  assert.equal(f.cdp.traceStats(1).events,0);
  await f.run("stop");f.mock.emitDebuggerEvent(1,"Tracing.dataCollected",{value:[{name:"late"}]});
  assert.equal(f.cdp.traceStats(1).events,0);
});

test("UTF8 decoding survives base64 chunks split inside a supplementary codepoint",async()=>{
  const text=JSON.stringify({traceEvents:[{name:"\u{10437}"}]});const bytes=new TextEncoder().encode(text);const at=bytes.indexOf(240)+2;
  const parts=[bytes.slice(0,at),bytes.slice(at)].map((b,i)=>({data:Buffer.from(b).toString("base64"),base64Encoded:true,eof:i===1}));
  const f=fixture({parts});await f.run("start");const r=await f.run("stop");assert.equal(r.data.complete,true);
  assert.equal(JSON.parse(decodeURIComponent(f.files[0].url.split(",")[1])).traceEvents[0].name,"\u{10437}");
});

test("stream read faults malformed archives and overflow close without publishing",async()=>{
  for(const opts of [{readFail:true},{parts:[{data:"not JSON",eof:true}]},{maxBytes:1024,parts:[{data:JSON.stringify({traceEvents:[{name:"\u754c".repeat(500)}]}),eof:true}]},{maxEvents:1,parts:[{data:JSON.stringify({traceEvents:[{},{}]}),eof:true}]}]) {
    const f=fixture(opts);await f.run("start");await assert.rejects(()=>f.run("stop"),e=>/^E_TRACE_/.test(e.code)&&!e.message.includes("private-canary"));
    assert.equal(f.files.length,0);assert.equal(f.calls.filter(x=>x.method==="IO.close").length,1);
  }
});

test("data loss never reports complete and save failure cannot claim an artifact",async()=>{
  const f=fixture({loss:true});await f.run("start");const r=await f.run("stop");assert.equal(r.data.complete,false);assert.equal(r.data.truncated,true);
  const g=fixture({downloadFail:true});await g.run("start");await assert.rejects(()=>g.run("stop"),e=>e.code==="E_TRACE_WRITE"&&!e.message.includes("private-canary"));
});

test("restart and attach epoch changes fail closed without sending end",async()=>{
  const f=fixture();await f.run("start");f.cdp.attachSeqs.set(1,9);
  await assert.rejects(()=>f.run("stop"),e=>e.code==="E_TRACE_INTERRUPTED");assert.equal(f.calls.filter(x=>x.method==="Tracing.end").length,0);
  const fresh=new CdpManager();fresh.ensureAttached=async()=>{};fresh.send=async()=>{throw Error("must not send");};
  await assert.rejects(()=>handlePerfTrace({cdp:fresh,requireTab:async()=>1,args:{action:"status",__clientId:"A"}}),e=>e.code==="E_TRACE_INTERRUPTED");
});

test("CDP event byte budget counts UTF8 and rejects foreign sessions",()=>{
  const f=fixture({maxBytes:1024});f.cdp.perfTraceLease={tabId:1,sessionId:null,attachEpoch:0,state:"active"};
  f.mock.emitDebuggerEvent(1,"Tracing.dataCollected",{value:[{name:"\u754c".repeat(500)}]});
  assert.equal(f.cdp.traceStats(1).events,0);assert.equal(f.cdp.traceStats(1).truncated,true);
});


test("oversized protocol chunks are rejected before publication",async()=>{
  const f=fixture({parts:[{data:JSON.stringify({traceEvents:[{name:"x".repeat(70000)}]}),eof:true}]});
  await f.run("start");await assert.rejects(()=>f.run("stop"),e=>e.code==="E_TRACE_STREAM");
  assert.equal(f.files.length,0);assert.equal(f.calls.filter(x=>x.method==="IO.close").length,1);
});

test("concurrent starts serialize and only one owner reaches CDP",async()=>{
  const f=fixture();const results=await Promise.allSettled([f.run("start"),f.run("start",{__clientId:"B",tabId:2})]);
  assert.equal(results[0].status,"fulfilled");assert.equal(results[1].reason.code,"E_TRACE_BUSY");
  assert.equal(f.calls.filter(x=>x.method==="Tracing.start").length,1);await f.run("stop");
});

test("detach and child-session events cannot complete the owner recording",async()=>{
  const f=fixture();await f.run("start");
  for(const listener of f.mock.listeners.debuggerEvent)listener({tabId:1,sessionId:"foreign"},"Tracing.tracingComplete",{stream:"foreign"});
  assert.equal(f.cdp.traceStats(1).done,false);
  f.mock.emitDetach(1);await assert.rejects(()=>f.run("stop"),e=>e.code==="E_TRACE_INTERRUPTED");
  assert.equal(f.calls.filter(x=>x.method==="Tracing.end").length,0);
});

test("storage failure before start does not issue a recording command",async()=>{
  const f=fixture();f.mock.chrome.storage.session.set=async()=>{throw Error("private-canary");};
  await assert.rejects(()=>f.run("start"),e=>e.code==="E_TRACE_STORAGE"&&!e.message.includes("private-canary"));
  assert.equal(f.calls.filter(x=>x.method==="Tracing.start").length,0);
});

test("active-state persistence failure compensates its owned start",async()=>{
  const f=fixture();const original=f.mock.chrome.storage.session.set;let n=0;
  f.mock.chrome.storage.session.set=async value=>{if(++n===2)throw Error("private-canary");return original(value);};
  await assert.rejects(()=>f.run("start"),e=>e.code==="E_TRACE_STORAGE");
  assert.equal(f.calls.filter(x=>x.method==="Tracing.end").length,1);
  assert.equal(f.calls.filter(x=>x.method==="IO.close").length,1);
  assert.equal(f.cdp.perfTraceLease.state,"interrupted");
});

test("a stalled stream respects the monotonic budget and still closes its handle",async()=>{
  const f=fixture();const original=f.cdp.send;
  f.cdp.send=async(...args)=>args[1]==="IO.read"?new Promise(()=>{}):original(...args);
  await f.run("start");const started=performance.now();
  await assert.rejects(()=>f.run("stop",{timeoutMs:1000}),e=>e.code==="E_TRACE_TIMEOUT");
  assert.ok(performance.now()-started<2500);
  assert.equal(f.calls.filter(x=>x.method==="IO.close").length,1);assert.equal(f.files.length,0);
});


test("owned trace transport refuses a missing or replaced session before attaching",async()=>{
  const mock=createChromeMock();const cdp=new CdpManager();let attached=0,sends=0;
  cdp.ensureAttached=async()=>{attached++;};mock.chrome.debugger.sendCommand=async()=>{sends++;return{};};
  const lease={tabId:1,sessionId:null,attachEpoch:0,state:"stopping"};cdp.perfTraceLease=lease;
  await assert.rejects(()=>cdp.send(1,"Tracing.end",{}, {traceLease:lease}),e=>e.code==="E_TRACE_INTERRUPTED");
  assert.equal(attached,0);assert.equal(sends,0);
  cdp.sessions.set(1,{attached:true});lease.state="active";
  await assert.rejects(()=>cdp.send(1,"IO.read",{handle:"s"},{traceLease:{...lease}}),e=>e.code==="E_TRACE_INTERRUPTED");
  assert.equal(attached,0);assert.equal(sends,0);
});

test("not-attached error on an owned trace command is never reattached or retried",async()=>{
  const mock=createChromeMock();const cdp=new CdpManager();let attached=0,sends=0;
  cdp.sessions.set(1,{attached:true});
  cdp.ensureAttached=async()=>{attached++;};
  mock.chrome.debugger.sendCommand=async()=>{sends++;if(sends===1)throw Error("Debugger is not attached to this tab");return{};};
  const lease={tabId:1,sessionId:null,attachEpoch:0,state:"stopping"};cdp.perfTraceLease=lease;
  await assert.rejects(()=>cdp.send(1,"Tracing.end",{}, {traceLease:lease}),e=>e.code==="E_TRACE_INTERRUPTED");
  assert.equal(sends,1);assert.equal(attached,1);assert.equal(lease.state,"interrupted");
});

test("unacknowledged start never clears ownership and permits a second recording",async()=>{
  const f=fixture();const original=f.cdp.send;
  f.cdp.send=async(...args)=>{if(args[1]==="Tracing.start")throw Object.assign(Error("private-canary"),{code:"E_CDP_TIMEOUT"});return original(...args);};
  await assert.rejects(()=>f.run("start"),e=>/^E_TRACE_/.test(e.code));
  assert.equal(f.cdp.perfTraceLease?.state,"interrupted");
  await assert.rejects(()=>f.run("start",{__clientId:"B"}),e=>e.code==="E_TRACE_BUSY");
  assert.equal(f.calls.filter(x=>x.method==="Tracing.end").length,0);
});


test("failed active-state persistence awaits delayed compensation completion and closes its stream",async()=>{
  const f=fixture();const originalSet=f.mock.chrome.storage.session.set;let writes=0;
  f.mock.chrome.storage.session.set=async value=>{if(++writes===2)throw Error("private-canary");return originalSet(value);};
  const originalSend=f.cdp.send;
  f.cdp.send=async(...args)=>{
    if(args[1]!=="Tracing.end")return originalSend(...args);
    f.calls.push({tabId:args[0],method:args[1],params:args[2]});
    setTimeout(()=>f.mock.emitDebuggerEvent(1,"Tracing.tracingComplete",{stream:"delayed-stream",dataLossOccurred:false}),10);
    return {};
  };
  await assert.rejects(()=>f.run("start"),e=>e.code==="E_TRACE_STORAGE");
  assert.equal(f.calls.filter(x=>x.method==="IO.close").length,1);
  assert.equal(f.cdp.perfTraceLease.state,"interrupted");
});

async function guardedResult(promise) {
  let timer;
  try{return await Promise.race([promise.then(()=>"success",error=>error),new Promise(resolve=>{timer=setTimeout(()=>resolve("guard-expired"),1300);})]);}
  finally{clearTimeout(timer);}
}

test("a hanging stop state write cannot exceed the requested operation budget",async()=>{
  const f=fixture();await f.run("start");
  f.mock.chrome.storage.session.set=async()=>new Promise(()=>{});
  const started=performance.now();const result=await guardedResult(f.run("stop",{timeoutMs:1000}));
  assert.notEqual(result,"guard-expired");assert.match(result.code,/^E_TRACE_/);
  assert.ok(performance.now()-started<1250);
  assert.equal(f.calls.filter(x=>x.method==="Tracing.end").length,0);
});

test("a hanging state read is bounded before any recording command",async()=>{
  const f=fixture();f.mock.chrome.storage.session.get=async()=>new Promise(()=>{});
  const result=await guardedResult(f.run("start",{timeoutMs:1000}));
  assert.notEqual(result,"guard-expired");assert.match(result.code,/^E_TRACE_/);
  assert.equal(f.calls.length,0);
});

test("IO close failure is an honest cleanup error and cannot publish a complete artifact",async()=>{
  const f=fixture();const original=f.cdp.send;
  f.cdp.send=async(...args)=>{if(args[1]==="IO.close")throw Error("private-canary");return original(...args);};
  await f.run("start");await assert.rejects(()=>f.run("stop"),e=>e.code==="E_TRACE_CLEANUP"&&!e.message.includes("private-canary"));
  assert.equal(f.files.length,0);
});
