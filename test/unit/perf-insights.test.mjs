import test from "node:test";
import * as P from "../../mcp/perf-insights.mjs";
import assert from "node:assert/strict";
import {runPerfInsights} from "../../mcp/src/perf-insights-controller.js";
import {buildInsights,detectUnusedCss,detectRenderBlocking,summarizeThirdParty,analyzePerformance} from "../../mcp/perf-insights.mjs";

const ok=(data)=>({text:"observed",data});
const audit=(extra={})=>ok({browserId:"browser-a",tabId:17,url:"https://fixture.test/page",lcpMs:4200,fcpMs:2000,ttfbMs:900,cls:0.12,...extra});
const resources=(extra={})=>ok({browserId:"browser-a",tabId:17,value:{url:"https://fixture.test/page",resources:[],total:0,truncated:false},...extra});
function fixture(first=audit(),second=resources()) {
  const calls=[];
  const callTool=async(name,args)=>{calls.push({name,args});if(name==="audit")return first;if(name==="evaluate")return second;throw Error("unexpected mutation");};
  return {calls,run:args=>runPerfInsights(args,{callTool})};
}
const payload=(result)=>JSON.parse(result.content[0].text);
test("perf insights pins the actual browser and tab after one audit",async()=>{
  const f=fixture();
  const result=await f.run({browser:"chosen-label"});
  assert.equal(f.calls[0].args.browser,"chosen-label");
  assert.equal(result.isError,false);
  assert.equal(f.calls.filter(c=>c.name==="audit").length,1);
  assert.deepEqual(payload(result).target,{browserId:"browser-a",tabId:17});
  assert.equal(f.calls[1].args.browser,"browser-a");
  assert.equal(f.calls[1].args.tabId,17);
  assert.deepEqual(f.calls.map(c=>c.name),["audit","evaluate"]);
  assert.ok(!f.calls.some(c=>c.name==="cdp_raw"));
});
test("perf insights refuses an unproven or changed target without trying another browser",async()=>{
  for(const data of [{tabId:17},{browserId:"browser-a"},{browserId:"browser-a",tabId:18}]) {
    const f=fixture(ok(data));
    const result=await f.run({browser:"browser-a",tabId:17});
    assert.equal(result.isError,true);
    assert.equal(payload(result).error.code,"E_TARGET_UNAVAILABLE");
    assert.equal(f.calls.length,1);
  }
  const f=fixture(audit(),resources({browserId:"browser-b"}));
  const result=payload(await f.run({}));
  assert.equal(result.coverage.resources.state,"unavailable");
  assert.equal(result.status,"partial");
  assert.equal(f.calls.length,2);
});
test("missing measurements remain unknown and CSS is never silently tracked",async()=>{
  const f=fixture(audit({lcpMs:null,fcpMs:null,ttfbMs:null,cls:null}));
  const p=payload(await f.run({}));
  assert.equal(p.metrics.lcpMs,null);
  assert.equal(p.metrics.fcpMs,null);
  assert.equal(p.metrics.ttfbMs,null);
  assert.equal(p.metrics.cls,null);
  assert.deepEqual(p.coverage.vitals.missing,["lcpMs","fcpMs","ttfbMs","cls"]);
  assert.equal(p.coverage.cssUsage.state,"unavailable");
  assert.equal(p.coverage.cssUsage.unusedRatio,null);
  assert.equal(p.status,"partial");
  assert.equal(p.insights.length,0);
  assert.equal(JSON.stringify(p).includes("no issues"),false);
});
test("a primary bridge error stays an error rather than an empty success",async()=>{
  const f=fixture({isError:true,text:"unsafe raw /secret/path?token=canary",data:{code:"E_DIALOG_OPEN"}});
  const result=await f.run({});
  assert.equal(result.isError,true);
  assert.equal(payload(result).error.code,"E_DIALOG_OPEN");
  assert.equal(f.calls.length,1);
  assert.equal(result.content[0].text.includes("canary"),false);
});
test("secondary failures and navigation drift report unavailable coverage",async()=>{
  for(const second of [{isError:true,data:{}},resources({value:{url:"https://fixture.test/other",resources:[],total:0}})]) {
    const p=payload(await fixture(audit(),second).run({}));
    assert.equal(p.status,"partial");
    assert.equal(p.coverage.resources.state,"unavailable");
    assert.ok(p.insights.length>0);
  }
});
test("perf insights redacts resource URLs queries credentials and token-shaped strings",async()=>{
  const bad="https://user:canary@cdn.test/sk_live_PATHSECRET1234567890.js?token=QUERY_CANARY#fragment-secret";
  const f=fixture(audit({url:"https://fixture.test/page?session=PAGE_CANARY",lcpElement:'img[data-key="sk_live_ABCDEF1234567890"]'}),resources({value:{url:"https://fixture.test/page?session=PAGE_CANARY",resources:[{name:bad,duration:1800,transferSize:300000,initiatorType:"img",startTime:100,responseEnd:1900}],total:1}}));
  const r=await f.run({});
  const encoded=r.content[0].text;
  for(const secret of ["QUERY_CANARY","PAGE_CANARY","fragment-secret","user:canary","sk_live_ABCDEF1234567890","sk_live_PATHSECRET1234567890"])assert.equal(encoded.includes(secret),false,secret);
  assert.ok(payload(r).insights.length>0);
});
test("perf insights bounds entries insights and complete serialized output",async()=>{
  const rs=Array.from({length:800},(_,i)=>({name:"https://cdn.test/"+i+".png",duration:1000+i,transferSize:5000,initiatorType:"img",startTime:0,responseEnd:1000+i}));
  const p=await fixture(audit(),resources({value:{url:"https://fixture.test/page",resources:rs,total:800,truncated:true}})).run({maxChars:5000});
  assert.equal(p.isError,false);
  assert.ok(payload(p).insights.length<=50);
  assert.ok(p.content[0].text.length<=5000);
  assert.equal(payload(p).truncated,true);
});
test("pure insights keep threshold and sorting semantics",()=>{
  assert.deepEqual(buildInsights(null),[]);
  assert.deepEqual(analyzePerformance("garbage"),[]);
  assert.equal(buildInsights({perf:{lcpMs:2500}}).length,0);
  assert.equal(buildInsights({perf:{lcpMs:2501}})[0].id,"lcp-slow");
  assert.equal(buildInsights({perf:{cls:0.1}}).length,0);
  assert.equal(buildInsights({perf:{cls:0.11}})[0].id,"cls-shift");
  assert.equal(buildInsights({perf:{longTasks:[{duration:50}]}}).length,0);
  assert.equal(detectUnusedCss([{startOffset:0,endOffset:100,used:false}]).triggered,true);
  assert.equal(detectRenderBlocking([{name:"https://cdn.test/a.css",duration:100,startTime:0,responseEnd:100,initiatorType:"link"}],{documentUrl:"https://fixture.test",domContentLoadedMs:200}).length,1);
  assert.equal(summarizeThirdParty([{name:"https://cdn.test/a",transferSize:1}],{documentUrl:"https://fixture.test"})[0].host,"cdn.test");
  const many=buildInsights({perf:{lcpMs:5000},resources:Array.from({length:100},(_,i)=>({name:"https://cdn.test/"+i,duration:1000}))});
  assert.ok(many.length<=50);
  assert.equal(many[0].severity,"error");
  for(const entry of many)for(const key of ["id","severity","impact","title","evidence","fix"])assert.ok(key in entry);
});

test("perf insights rejects a first record that cannot fit and reports exact used chars",async()=>{
  const small=await fixture(audit({lcpElement:"img."+"a".repeat(250)})).run({maxChars:1024});
  assert.equal(small.isError,true);
  assert.equal(payload(small).error.code,"E_OUTPUT_TOO_SMALL");
  const result=await fixture().run({});
  const p=payload(result);
  assert.equal(p.budget.usedChars,result.content[0].text.length);
  assert.equal(p.returned,p.insights.length);
  assert.equal(p.total>=p.returned,true);
});



const t=(name,run)=>test("handoff: "+name,()=>assert.equal(run(),true));

t("input {} -> []", ()=>{const r=P.buildInsights({}); return Array.isArray(r)&&r.length===0;});
t("perf undefined -> khong throw", ()=>{const r=P.buildInsights({perf:undefined}); return Array.isArray(r);});
t("perf null -> khong throw", ()=>{const r=P.buildInsights({perf:null,resources:null}); return Array.isArray(r);});
t("input rac (string) -> khong throw", ()=>{const r=P.buildInsights("rac"); return Array.isArray(r);});

const base={
  perf:{ttfbMs:200,fcpMs:400,lcpMs:4200,lcpElement:"img.hero",cls:0.02,domContentLoadedMs:1200,longTasks:[{startTime:100,duration:620}],loafEntries:[],resourceCount:5},
  resources:[
    {name:"https://x.test/app.css",initiatorType:"link",startTime:10,responseEnd:710,duration:700,transferSize:50000},
    {name:"https://x.test/app.js",initiatorType:"script",startTime:20,responseEnd:1020,duration:1000,transferSize:80000},
    {name:"https://cdn.other.test/w.js",initiatorType:"script",startTime:30,responseEnd:1530,duration:1500,transferSize:320000}
  ],
  cssRuleUsage:[{styleSheetId:"s1",startOffset:0,endOffset:40,used:true},{styleSheetId:"s1",startOffset:40,endOffset:140,used:false}],
  url:"https://x.test/"
};
const ins=P.buildInsights(base);
const ids=ins.map(i=>i.id);
t("co insight LCP", ()=>ids.some(i=>i.startsWith("lcp")));
t("co long-task", ()=>ids.includes("long-task"));
t("co unused-css", ()=>ids.includes("unused-css"));
t("co third-party-heavy", ()=>ids.includes("third-party-heavy"));
t("co render-blocking", ()=>ids.filter(i=>i.startsWith("render-blocking")).length>0);
t("sort error truoc warning", ()=>{
  const sev=ins.map(i=>i.severity);
  const firstWarn=sev.indexOf("warning");
  if(firstWarn<0) return true;
  return !sev.slice(firstWarn).some(s=>s==="error");
});
t("moi insight co du field", ()=>ins.every(i=>i.id&&i.severity&&i.impact&&i.title&&i.evidence&&i.fix));
t("cap 50", ()=>{
  const many=Array.from({length:120},(_,k)=>({name:`https://cdn${k}.t/x.js`,initiatorType:"script",startTime:1,responseEnd:900,duration:899,transferSize:300000}));
  return P.buildInsights({perf:base.perf,resources:many,cssRuleUsage:[],url:"https://x.test/"}).length<=50;
});

t("detectRenderBlocking thieu dcl -> []", ()=>P.detectRenderBlocking(base.resources,{documentUrl:"https://x.test/"}).length===0);

t("LCP 2500 khong bao, 2501 bao", ()=>{
  const a=P.buildInsights({perf:{lcpMs:2500},resources:[],url:"https://x.test/"}).filter(i=>i.id.startsWith("lcp"));
  const b=P.buildInsights({perf:{lcpMs:2501},resources:[],url:"https://x.test/"}).filter(i=>i.id.startsWith("lcp"));
  return a.length===0 && b.length>0;
});
t("CLS 0.1 khong bao, 0.11 bao", ()=>{
  const a=P.buildInsights({perf:{cls:0.1},url:"https://x.test/"}).filter(i=>i.id==="cls-shift");
  const b=P.buildInsights({perf:{cls:0.11},url:"https://x.test/"}).filter(i=>i.id==="cls-shift");
  return a.length===0 && b.length>0;
});
t("long task dung 50ms khong tinh", ()=>{
  const r=P.buildInsights({perf:{longTasks:[{startTime:1,duration:50}]},url:"https://x.test/"}).filter(i=>i.id==="long-task");
  return r.length===0;
});
t("unused css 50% khong bao khi threshold 0.4? (phai bao)", ()=>{
  const r=P.buildInsights({cssRuleUsage:[{startOffset:0,endOffset:50,used:true},{startOffset:50,endOffset:150,used:false}],url:"https://x.test/"}).filter(i=>i.id==="unused-css");
  return r.length===1;
});


test("MCP redaction removes assignment and percent-encoded token path segments",async()=>{
  for(const path of ["/token=REVIEW_SECRET_CANARY_12345","/sk%5Flive%5FREVIEW%5FSECRET%5FCANARY%5F12345","/api_key/REVIEW_SECRET_CANARY_12345"]) {
    const resource={name:"https://cdn.test"+path,duration:2000,transferSize:300000,initiatorType:"img",startTime:0,responseEnd:2000};
    const result=await fixture(audit(),resources({value:{url:"https://fixture.test/page",resources:[resource],total:1,truncated:false}})).run({});
    assert.equal(result.isError,false);
    const text=result.content[0].text;
    for(const canary of ["REVIEW_SECRET_CANARY","REVIEW%5FSECRET","sk%5Flive"])assert.equal(text.includes(canary),false,canary);
  }
});
test("MCP collection has one monotonic deadline and forwards remaining bridge timeouts",{timeout:1000},async()=>{
  const never=()=>new Promise(()=>{});
  const started=performance.now();
  const primary=await runPerfInsights({timeoutMs:100},{callTool:never});
  assert.equal(primary.isError,true);
  assert.equal(payload(primary).error.code,"E_PERF_TIMEOUT");
  assert.ok(performance.now()-started<500);
  const calls=[];
  const before=performance.now();
  const result=await runPerfInsights({timeoutMs:150},{callTool:async(name,args,timeout)=>{
    calls.push({name,args,timeout});
    if(name==="audit"){await new Promise(resolve=>setTimeout(resolve,20));return audit();}
    return never();
  }});
  assert.equal(result.isError,false);
  assert.equal(payload(result).coverage.resources.state,"unavailable");
  assert.equal(payload(result).status,"partial");
  assert.ok(performance.now()-before<500);
  assert.equal(calls.length,2);
  assert.ok(calls[0].timeout>0&&calls[0].timeout<=150);
  assert.ok(calls[1].timeout>0&&calls[1].timeout<calls[0].timeout);
  assert.equal(calls[1].args.timeoutMs,calls[1].timeout);
});
test("render-blocking timing is explicitly a heuristic rather than proven causality",async()=>{
  const result=await fixture(audit({domContentLoadedMs:1000}),resources({value:{url:"https://fixture.test/page",resources:[{name:"https://cdn.test/app.css",duration:800,startTime:0,responseEnd:800,transferSize:1000,initiatorType:"link"}],total:1,truncated:false}})).run({});
  const p=payload(result);
  const blocking=p.insights.find(row=>row.id==="render-blocking-css");
  assert.ok(blocking);
  assert.equal(blocking.evidenceKind,"heuristic");
  assert.match(blocking.title,/possible/i);
  assert.ok(p.warnings.includes("RENDER_BLOCKING_NOT_PROVEN"));
});
test("perf secondary pins the observed browser through the exact route and one shared budget",async()=>{
  const calls=[];
  const callTool=async(name,args,timeout,route)=>{
    calls.push({name,args,timeout,route});
    if(name==="audit")return audit();
    return resources();
  };
  const result=await runPerfInsights({browser:"chosen-label",timeoutMs:1000},{callTool});
  assert.equal(result.isError,false);
  assert.equal(calls.length,2);
  assert.equal(calls[0].route,undefined);
  assert.equal(calls[0].args.browser,"chosen-label");
  assert.deepEqual(calls[1].route,{exactBrowserId:"browser-a"});
  assert.equal(calls[1].args.browser,"browser-a");
  assert.equal(calls[1].args.tabId,17);
  assert.ok(calls[0].timeout>0&&calls[0].timeout<=1000);
  assert.ok(calls[1].timeout>0&&calls[1].timeout<=calls[0].timeout);
  assert.equal(calls[1].args.timeoutMs,calls[1].timeout);
});
test("perf does not dispatch a secondary after its deadline and never retries the primary",{timeout:2000},async()=>{
  const calls=[];
  let release;
  const blocked=new Promise(resolve=>{release=resolve;});
  const callTool=(name,args,timeout,route)=>{
    calls.push({name,args,timeout,route});
    if(name==="audit")return Promise.resolve(audit());
    return blocked;
  };
  const started=performance.now();
  const result=await runPerfInsights({timeoutMs:120},{callTool});
  const elapsed=performance.now()-started;
  assert.equal(result.isError,false);
  assert.equal(payload(result).coverage.resources.state,"unavailable");
  assert.ok(payload(result).warnings.includes("PERFORMANCE_COLLECTION_TIMEOUT"));
  assert.ok(elapsed<600,`perf returned in ${elapsed}ms`);
  release(resources());
  await new Promise(resolve=>setTimeout(resolve,50));
  assert.deepEqual(calls.map(call=>call.name),["audit","evaluate"]);
});
test("perf treats a dropped secondary target as unavailable without a fallback call",async()=>{
  const calls=[];
  const callTool=async(name,args)=>{
    calls.push({name,args});
    if(name==="audit")return audit();
    const error=Error("Exact browser target is unavailable.");
    error.data={code:"E_TARGET_UNAVAILABLE"};
    throw error;
  };
  const p=payload(await runPerfInsights({browser:"browser-a",tabId:17},{callTool}));
  assert.equal(p.coverage.resources.state,"unavailable");
  assert.equal(p.status,"partial");
  assert.deepEqual(p.target,{browserId:"browser-a",tabId:17});
  assert.equal(calls.length,2);
  assert.ok(p.warnings.includes("RESOURCE_TIMING_UNAVAILABLE"));
});
