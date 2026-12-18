import test from "node:test";
import assert from "node:assert/strict";
import {once} from "node:events";
import {randomBytes} from "node:crypto";
import WebSocket,{WebSocketServer} from "ws";
const fixtureToken=randomBytes(24).toString("hex");
const priorToken=process.env.OPENCODE_CHROME_TOKEN;
process.env.OPENCODE_CHROME_TOKEN=fixtureToken;
const {Bridge}=await import("../src/bridge.js");
if(priorToken===undefined)delete process.env.OPENCODE_CHROME_TOKEN;
else process.env.OPENCODE_CHROME_TOKEN=priorToken;

function fixture({ownedNewer=false,failOwned=false}={}) {
  const bridge=new Bridge(),calls=[];
  bridge.log=()=>{};
  const owned={id:"browser-owned",label:"Chrome owned",at:ownedNewer?20:10,ws:{name:"owned"}};
  const collision={id:"browser-other",label:"Other browser-owned profile",at:ownedNewer?10:20,ws:{name:"other"}};
  bridge.extensions.set(owned.ws,owned);bridge.extensions.set(collision.ws,collision);
  bridge.forwardToOne=async(ws)=>{calls.push(ws.name);return failOwned&&ws.name==="owned"?{ok:false,error:"No tab with id: 7",data:{code:"E_TAB_CLOSED"}}:{ok:true,value:{text:"ok",data:{tabId:7}}};};
  return {bridge,calls};
}

test("an exact browser ID takes precedence over a newer matching label",async()=>{
  const f=fixture();const result=await f.bridge.forwardToExtension({name:"evaluate",arguments:{tabId:7}},1000,"browser-owned","review");
  assert.equal(result.ok,true);assert.equal(result.value.data.browserId,"browser-owned");
  assert.deepEqual(f.calls,["owned"]);
});

test("an explicit exact ID never retries a tab failure on a label-colliding browser",async()=>{
  const f=fixture({ownedNewer:true,failOwned:true});const result=await f.bridge.forwardToExtension({name:"evaluate",arguments:{tabId:7}},1000,"browser-owned","review");
  assert.equal(result.ok,false);assert.equal(result.data.code,"E_TAB_CLOSED");assert.deepEqual(f.calls,["owned"]);
});

test("fuzzy labels retain compatibility when no exact browser ID exists",async()=>{
  const f=fixture({ownedNewer:true,failOwned:true});
  f.bridge.extensions.values().next().value.label="Shared Chrome primary";
  [...f.bridge.extensions.values()][1].label="Shared Chrome secondary";
  const result=await f.bridge.forwardToExtension({name:"snapshot",arguments:{}},1000,"shared chrome","review");
  assert.equal(result.ok,true);assert.deepEqual(f.calls,["owned","other"]);
});

test("unfiltered tab discovery keeps its existing cross-browser fallback",async()=>{
  const f=fixture({ownedNewer:true,failOwned:true});const result=await f.bridge.forwardToExtension({name:"snapshot",arguments:{tabId:7}},1000,null,"review");
  assert.equal(result.ok,true);assert.deepEqual(f.calls,["owned","other"]);
});


async function until(predicate) {
  const deadline=performance.now()+1000;
  while(!predicate()) {
    if(performance.now()>=deadline)throw Error("owned bridge fixture did not settle");
    await new Promise(resolve=>setTimeout(resolve,5));
  }
}
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

function exactFixture() {
  const bridge=new Bridge(),calls=[];
  bridge.mode="server";bridge.log=()=>{};
  const owned={id:"browser-owned",label:"Chrome owned",at:10,ws:{name:"owned",readyState:1}};
  const collision={id:"browser-other",label:"browser-owned alias",at:20,ws:{name:"other",readyState:1}};
  bridge.extensions.set(owned.ws,owned);bridge.extensions.set(collision.ws,collision);
  bridge.forwardToOne=async(ws,params,timeoutMs,clientId)=>{
    calls.push({ws:ws.name,timeoutMs,clientId,params});
    return {ok:true,value:{text:"ok",data:{tabId:7}}};
  };
  return {bridge,calls};
}
const rejectCode=async(promise,code)=>{
  await assert.rejects(promise,error=>error?.data?.code===code);
};

test("an exact call stamps the trusted selected browser and never uses a label",async()=>{
  const f=exactFixture();
  const result=await f.bridge.callToolExact("evaluate",{tabId:7,browser:"browser-owned alias"},"browser-owned",1000);
  assert.equal(result.data.browserId,"browser-owned");
  assert.equal(result.data.tabId,7);
  assert.deepEqual(f.calls.map(call=>call.ws),["owned"]);
  assert.equal(f.calls[0].clientId,"host");
});

test("an exact call is case-sensitive and never fuzzy-matches a colliding foreign label",async()=>{
  const f=exactFixture();
  await rejectCode(f.bridge.callToolExact("evaluate",{tabId:7},"Browser-owned",1000),"E_TARGET_UNAVAILABLE");
  await rejectCode(f.bridge.callToolExact("evaluate",{tabId:7},"browser-missing",1000),"E_TARGET_UNAVAILABLE");
  assert.deepEqual(f.calls,[]);
});

test("an exact call rejects a different returned browser identity",async()=>{
  const f=exactFixture();
  f.bridge.forwardToOne=async(ws)=>({ok:true,value:{text:"foreign",data:{tabId:7,browserId:"browser-other"}}});
  await rejectCode(f.bridge.callToolExact("evaluate",{tabId:7},"browser-owned",1000),"E_TARGET_UNAVAILABLE");
});

test("an exact call preserves a genuine extension E_* code with a static message",async()=>{
  const f=exactFixture();
  f.bridge.forwardToOne=async()=>({ok:false,error:"No tab with id: 7 PRIVATE_CALLER",data:{code:"E_TAB_CLOSED"}});
  await assert.rejects(f.bridge.callToolExact("evaluate",{tabId:7},"browser-owned",1000),error=>{
    assert.equal(error.data.code,"E_TAB_CLOSED");
    assert.equal(error.message.includes("PRIVATE_CALLER"),false);
    assert.equal(error.message.includes("No tab"),false);
    return true;
  });
});

test("an exact call validates name and browser id and clamps its timeout",async()=>{
  const f=exactFixture();
  for(const [name,browserId]of [["", "browser-owned"],["evaluate",""],["evaluate","x".repeat(257)]]) {
    await rejectCode(f.bridge.callToolExact(name,{},browserId,1000),"E_BAD_ARGS");
  }
  await f.bridge.callToolExact("evaluate",{},"browser-owned",-10);
  await f.bridge.callToolExact("evaluate",{},"browser-owned",1e9);
  await f.bridge.callToolExact("evaluate",{},"browser-owned",NaN);
  assert.deepEqual(f.calls.map(call=>call.timeoutMs),[1,90000,90000]);
});

test("callToolOnce is single-attempt while ordinary callTool keeps its legacy retry",{timeout:3000},async()=>{
  const bridge=new Bridge();bridge.log=()=>{};bridge.mode="server";
  let attempts=0;
  bridge._callToolOnce=async()=>{attempts++;throw Error("Extension mat ket noi tam thoi");};
  await assert.rejects(bridge.callToolOnce("audit",{}));
  assert.equal(attempts,1);
  await sleep(800);
  assert.equal(attempts,1);
  attempts=0;
  await assert.rejects(bridge.callTool("snapshot",{}));
  assert.equal(attempts,2);
});

test("candidate fallback shares one forward budget and stops after the deadline",{timeout:3000},async()=>{
  const bridge=new Bridge();bridge.log=()=>{};
  const newest={id:"browser-new",label:"Shared Chrome",at:20,ws:{name:"new"}};
  const older={id:"browser-old",label:"Shared Chrome",at:10,ws:{name:"old"}};
  bridge.extensions.set(newest.ws,newest);bridge.extensions.set(older.ws,older);
  const budgets=[];
  bridge.forwardToOne=async(ws,params,timeoutMs)=>{
    budgets.push(timeoutMs);
    if(budgets.length===1)await sleep(25);
    return {ok:false,error:"No tab with id: 7"};
  };
  const deadline=performance.now()+30000;
  await bridge.forwardToExtension({name:"snapshot",arguments:{}},30000,null,"review",deadline);
  assert.equal(budgets.length,2);
  assert.ok(budgets[0]<=30000);
  assert.ok(budgets[1]>0&&budgets[1]<budgets[0]);
  budgets.length=0;
  const expired=await bridge.forwardToExtension({name:"snapshot",arguments:{}},30000,null,"review",performance.now()-1);
  assert.equal(expired.ok,false);
  assert.equal(expired.data.code,"E_PERF_TIMEOUT");
  assert.equal(budgets.length,0);
});

test("real strict sockets ignore labels wrong case and a disconnected exact target",async()=>{
  const bridge=new Bridge();bridge.port=0;bridge.log=()=>{};
  const extensions=[],calls=[];
  try {
    await bridge.startServer();
    const port=bridge.http.address().port;
    for(const [id,label]of [["browser-owned","Chrome owned"],["browser-other","browser-owned alias"]]) {
      const ws=new WebSocket(`ws://127.0.0.1:${port}`,{headers:{Origin:"chrome-extension://fixture"}});
      extensions.push({id,ws});
      ws.on("message",raw=>{
        const message=JSON.parse(raw.toString());
        if(message.method!=="tool.call")return;
        calls.push(id);
        ws.send(JSON.stringify({jsonrpc:"2.0",id:message.id,result:{text:"ok",data:{tabId:7}}}));
      });
      await once(ws,"open");
      ws.send(JSON.stringify({jsonrpc:"2.0",method:"hello",params:{client:"opencode-chrome-extension",instanceId:id,label,token:fixtureToken}}));
      await until(()=>bridge.extensions.size===extensions.length);
    }
    await rejectCode(bridge.callToolExact("evaluate",{tabId:7},"Browser-owned",500),"E_TARGET_UNAVAILABLE");
    assert.deepEqual(calls,[]);
    const ok=await bridge.callToolExact("evaluate",{tabId:7},"browser-owned",500);
    assert.equal(ok.data.browserId,"browser-owned");
    assert.deepEqual(calls,["browser-owned"]);
    extensions[0].ws.close();
    await until(()=>![...bridge.extensions.values()].some(entry=>entry.id==="browser-owned"));
    await rejectCode(bridge.callToolExact("evaluate",{tabId:7},"browser-owned",500),"E_TARGET_UNAVAILABLE");
    await sleep(800);
    assert.deepEqual(calls,["browser-owned"]);
  } finally {
    for(const entry of extensions)entry.ws.terminate();
    await bridge.stop();
  }
});

test("real strict RPC sends ordinary tool.call only to the selected socket and trusted relay client",{timeout:5000},async()=>{
  const bridge=new Bridge();bridge.port=0;bridge.log=()=>{};
  const relays=[],extensions=[],calls=[],methods=[];
  try {
    await bridge.startServer();
    const port=bridge.http.address().port;
    for(let i=0;i<2;i++) {
      const ws=new WebSocket(`ws://127.0.0.1:${port}`);
      const frames=[];
      ws.on("message",raw=>frames.push(JSON.parse(raw.toString())));
      await once(ws,"open");
      ws.send(JSON.stringify({jsonrpc:"2.0",method:"hello",params:{client:"opencode-chrome-mcp"}}));
      relays.push({ws,frames});
    }
    await until(()=>relays.every(r=>r.frames.some(frame=>frame.method==="bridge.welcome")));
    const clientId=relays[0].frames.find(frame=>frame.method==="bridge.welcome").params.clientId;
    for(const [id,label]of [["browser-owned","Chrome owned"],["browser-other","browser-owned alias"]]) {
      const ws=new WebSocket(`ws://127.0.0.1:${port}`,{headers:{Origin:"chrome-extension://fixture"}});
      extensions.push({id,ws});
      ws.on("message",raw=>{
        const message=JSON.parse(raw.toString());
        methods.push(message.method);
        if(message.method!=="tool.call")return;
        calls.push({id,method:message.method,params:message.params});
        if(id==="browser-owned")setTimeout(()=>ws.send(JSON.stringify({jsonrpc:"2.0",id:message.id,result:{text:"evaluated",data:{tabId:7}}})),60);
        else ws.send(JSON.stringify({jsonrpc:"2.0",id:message.id,error:{message:"No tab with id: 7",data:{code:"E_TAB_CLOSED"}}}));
      });
      await once(ws,"open");
      ws.send(JSON.stringify({jsonrpc:"2.0",method:"hello",params:{client:"opencode-chrome-extension",instanceId:id,label,token:fixtureToken}}));
      await until(()=>bridge.extensions.size===extensions.length);
    }
    relays[0].ws.send(JSON.stringify({jsonrpc:"2.0",id:900,method:"tool.call.exact",params:{name:"evaluate",arguments:{tabId:7,browser:"browser-other"},browserId:"browser-owned",timeoutMs:1000}}));
    await until(()=>relays[0].frames.some(frame=>frame.id===900));
    const response=relays[0].frames.find(frame=>frame.id===900);
    assert.ok(response.result,JSON.stringify(response));
    assert.deepEqual(response.result.data,{tabId:7,browserId:"browser-owned"});
    const owned=calls.filter(call=>call.id==="browser-owned");
    assert.equal(owned.length,1);
    assert.equal(owned[0].method,"tool.call");
    assert.equal(owned[0].params.clientId,clientId);
    assert.equal(owned[0].params.timeoutMs,undefined);
    assert.equal(calls.filter(call=>call.id==="browser-other").length,0);
    assert.equal(relays[1].frames.some(frame=>frame.id===900),false);
    await sleep(150);
    assert.equal(calls.filter(call=>call.id==="browser-owned").length,1);
    relays[0].ws.send(JSON.stringify({jsonrpc:"2.0",id:901,method:"tool.call.exact",params:{name:"evaluate",arguments:{tabId:7},browserId:"browser-other",timeoutMs:1000}}));
    await until(()=>relays[0].frames.some(frame=>frame.id===901));
    const failed=relays[0].frames.find(frame=>frame.id===901);
    assert.equal(failed.error.data.code,"E_TAB_CLOSED");
    assert.equal(failed.error.message.includes("browser-owned"),false);
    assert.equal(calls.filter(call=>call.id==="browser-owned").length,1);
    assert.equal(calls.filter(call=>call.id==="browser-other").length,1);
    assert.equal(methods.every(method=>method==="tool.call"),true);
  } finally {
    for(const relay of relays)relay.ws.terminate();
    for(const extension of extensions)extension.ws.terminate();
    await bridge.stop();
  }
});

test("client exact requests time out once against an old server without downgrade or resend",{timeout:5000},async()=>{
  const server=new WebSocketServer({host:"127.0.0.1",port:0});
  await once(server,"listening");
  const frames=[];
  server.on("connection",ws=>ws.on("message",raw=>frames.push(JSON.parse(raw.toString()))));
  const ws=new WebSocket(`ws://127.0.0.1:${server.address().port}`);
  await once(ws,"open");
  const bridge=new Bridge();bridge.log=()=>{};bridge.mode="client";bridge.clientWs=ws;bridge.port=server.address().port;
  try {
    await rejectCode(bridge.callToolExact("audit",{},"browser-a",80),"E_PERF_TIMEOUT");
    assert.equal(frames.length,1);
    assert.equal(frames[0].method,"tool.call.exact");
    assert.equal(frames[0].params.browserId,"browser-a");
    assert.equal(bridge.pending.size,0);
    await sleep(250);
    assert.equal(frames.length,1);
  } finally {
    bridge.mode="test";
    ws.close();
    await new Promise(resolve=>server.close(resolve));
  }
});

test("client exact requests verify or stamp the replied browser identity and ignore late replies",{timeout:5000},async()=>{
  const server=new WebSocketServer({host:"127.0.0.1",port:0});
  await once(server,"listening");
  const frames=[];
  server.on("connection",ws=>ws.on("message",raw=>{
    const request=JSON.parse(raw.toString());
    frames.push(request);
    if(request.params.name==="late")setTimeout(()=>ws.send(JSON.stringify({jsonrpc:"2.0",id:request.id,result:{text:"late",data:{tabId:7}}})),150);
    else ws.send(JSON.stringify({jsonrpc:"2.0",id:request.id,result:{text:"ok",data:request.params.name==="mismatch"?{tabId:7,browserId:"browser-b"}:{tabId:7}}}));
  }));
  const ws=new WebSocket(`ws://127.0.0.1:${server.address().port}`);
  await once(ws,"open");
  const bridge=new Bridge();bridge.log=()=>{};bridge.mode="client";bridge.clientWs=ws;bridge.port=server.address().port;
  ws.on("message",data=>bridge.clientOnMessage(data));
  try {
    const stamped=await bridge.callToolExact("evaluate",{tabId:7},"browser-a",1000);
    assert.equal(stamped.data.browserId,"browser-a");
    await rejectCode(bridge.callToolExact("mismatch",{tabId:7},"browser-a",1000),"E_TARGET_UNAVAILABLE");
    await rejectCode(bridge.callToolExact("late",{tabId:7},"browser-a",60),"E_PERF_TIMEOUT");
    assert.equal(bridge.pending.size,0);
    await sleep(250);
    assert.equal(frames.filter(frame=>frame.params.name==="late").length,1);
  } finally {
    bridge.mode="test";
    ws.close();
    await new Promise(resolve=>server.close(resolve));
  }
});

test("real loopback sockets never receive a request for another exact browser ID",async()=>{
  const bridge=new Bridge();bridge.port=0;bridge.log=()=>{};
  const clients=[],calls=[];let failOwned=false;
  try {
    await bridge.startServer();
    const address=bridge.http.address();
    for(const [id,label]of [["browser-owned","Chrome owned"],["browser-other","browser-owned alias"]]) {
      const client=new WebSocket(`ws://127.0.0.1:${address.port}`,{headers:{Origin:"chrome-extension://fixture"}});
      clients.push(client);
      client.on("message",raw=>{
        const message=JSON.parse(raw.toString());
        if(message.method!=="tool.call")return;
        calls.push(id);
        client.send(JSON.stringify(failOwned&&id==="browser-owned"
          ?{jsonrpc:"2.0",id:message.id,error:{message:"No tab with id: 7",data:{code:"E_TAB_CLOSED"}}}
          :{jsonrpc:"2.0",id:message.id,result:{text:"ok",data:{tabId:7}}}));
      });
      await new Promise((resolve,reject)=>{client.once("open",resolve);client.once("error",reject);});
      client.send(JSON.stringify({jsonrpc:"2.0",method:"hello",params:{client:"opencode-chrome-extension",instanceId:id,label,token:fixtureToken}}));
      await until(()=>bridge.extensions.size===clients.length);
    }
    const ok=await bridge.forwardToExtension({name:"evaluate",arguments:{tabId:7}},500,"browser-owned","review");
    assert.equal(ok.ok,true);assert.equal(ok.value.data.browserId,"browser-owned");
    failOwned=true;
    const failed=await bridge.forwardToExtension({name:"evaluate",arguments:{tabId:7}},500,"browser-owned","review");
    assert.equal(failed.ok,false);assert.deepEqual(calls,["browser-owned","browser-owned"]);
  } finally {
    for(const client of clients)client.terminate();
    await bridge.stop();
  }
});

const malformedResults=[
  ["null",()=>null],
  ["undefined",()=>undefined],
  ["string",()=>"ok"],
  ["array",()=>[1,2]],
  ["data-null",()=>({text:"x",data:null})],
  ["data-array",()=>({text:"x",data:[]})],
  ["data-string",()=>({text:"x",data:"nope"})],
];

test("strict server calls reject malformed results without sending a success frame",async()=>{
  for(const [label,make]of malformedResults) {
    const f=exactFixture();
    f.bridge.forwardToOne=async()=>({ok:true,value:make()});
    await assert.rejects(f.bridge.callToolExact("evaluate",{tabId:7},"browser-owned",1000),error=>{
      assert.equal(error.data.code,"E_TARGET_UNAVAILABLE",label);
      return true;
    });
  }
  const f=exactFixture();
  f.bridge.forwardToOne=async()=>({ok:true,value:{text:"no data"}});
  const stamped=await f.bridge.callToolExact("evaluate",{tabId:7},"browser-owned",1000);
  assert.deepEqual(stamped.data,{browserId:"browser-owned"});
});

test("strict server RPC rejects malformed results and never emits a bare JSON-RPC frame",{timeout:5000},async()=>{
  for(const [label,make]of malformedResults) {
    const bridge=new Bridge();bridge.port=0;bridge.log=()=>{};
    const extensions=[],relays=[];
    try {
      await bridge.startServer();
      const port=bridge.http.address().port;
      const relay=new WebSocket(`ws://127.0.0.1:${port}`);
      const frames=[];
      relay.on("message",raw=>frames.push(JSON.parse(raw.toString())));
      relays.push(relay);
      await once(relay,"open");
      relay.send(JSON.stringify({jsonrpc:"2.0",method:"hello",params:{client:"opencode-chrome-mcp"}}));
      await until(()=>frames.some(frame=>frame.method==="bridge.welcome"));
      const extension=new WebSocket(`ws://127.0.0.1:${port}`,{headers:{Origin:"chrome-extension://fixture"}});
      extensions.push(extension);
      extension.on("message",raw=>{
        const message=JSON.parse(raw.toString());
        if(message.method!=="tool.call")return;
        extension.send(JSON.stringify({jsonrpc:"2.0",id:message.id,result:make()}));
      });
      await once(extension,"open");
      extension.send(JSON.stringify({jsonrpc:"2.0",method:"hello",params:{client:"opencode-chrome-extension",instanceId:"browser-owned",label:"Chrome owned",token:fixtureToken}}));
      await until(()=>bridge.extensions.size===1);
      relay.send(JSON.stringify({jsonrpc:"2.0",id:77,method:"tool.call.exact",params:{name:"evaluate",arguments:{tabId:7},browserId:"browser-owned",timeoutMs:500}}));
      await until(()=>frames.some(frame=>frame.id===77));
      const response=frames.find(frame=>frame.id===77);
      assert.ok(response.error,`${label}: expected error frame, got ${JSON.stringify(response)}`);
      assert.equal(response.error.data.code,"E_TARGET_UNAVAILABLE",label);
      assert.equal("result" in response,false,label);
      await sleep(120);
      assert.equal(frames.filter(frame=>frame.id===77).length,1,label);
    } finally {
      for(const extension of extensions)extension.terminate();
      for(const relay of relays)relay.terminate();
      await bridge.stop();
    }
  }
});

test("strict client calls reject malformed replies and keep pending cleanup",{timeout:8000},async()=>{
  for(const [label,make]of malformedResults) {
    const server=new WebSocketServer({host:"127.0.0.1",port:0});
    await once(server,"listening");
    server.on("connection",ws=>ws.on("message",raw=>{
      const request=JSON.parse(raw.toString());
      ws.send(JSON.stringify({jsonrpc:"2.0",id:request.id,result:make()}));
    }));
    const ws=new WebSocket(`ws://127.0.0.1:${server.address().port}`);
    await once(ws,"open");
    const bridge=new Bridge();bridge.log=()=>{};bridge.mode="client";bridge.clientWs=ws;bridge.port=server.address().port;
    ws.on("message",data=>bridge.clientOnMessage(data));
    try {
      await assert.rejects(bridge.callToolExact("evaluate",{tabId:7},"browser-a",500),error=>{
        assert.equal(error.data.code,"E_TARGET_UNAVAILABLE",label);
        return true;
      });
      assert.equal(bridge.pending.size,0,label);
    } finally {
      bridge.mode="test";
      ws.close();
      await new Promise(resolve=>server.close(resolve));
    }
  }
});
