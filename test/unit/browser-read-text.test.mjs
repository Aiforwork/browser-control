import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {registerReadText,registerSnapshot} from "../../lib/tools/inspect.js";
import {sanitizePromptInjectionText} from "../../lib/claude/sanitize.mjs";
import {truncate,num,bool} from "../../lib/util.js";

class Element {
  constructor(tag,children=[],attrs={}) {
    this.nodeType=1;
    this.tagName=tag.toUpperCase();
    this.childNodes=children.map(c=>typeof c==="string"?{nodeType:3,nodeValue:c}:c);
    this.attrs=attrs;
    this.id=attrs.id||"";
    this.name=attrs.name||"";
    this.type=attrs.type||"";
    this.value=attrs.value||"";
    this.required=false;
    for(const c of this.childNodes)c.parentNode=this;
  }
  get textContent(){return this.childNodes.map(c=>c.nodeType===3?c.nodeValue:c.textContent).join("");}
  get innerText(){return this.textContent;}
  get innerHTML(){return this.textContent;}
  get href(){return this.attrs.href||"";}
  get host(){try{return new URL(this.href).host;}catch{return "";}}
  getAttribute(k){return this.attrs[k]??null;}
  matches(selector) {
    if(selector.startsWith("#"))return this.id===selector.slice(1);
    const attribute=/^([a-z0-9-]*)?\[([\w-]+)(?:="([^"]*)")?\]$/.exec(selector);
    if(attribute)return (!attribute[1]||this.tagName===attribute[1].toUpperCase())&&this.getAttribute(attribute[2])!==null&&(attribute[3]===undefined||this.getAttribute(attribute[2])===attribute[3]);
    return this.tagName===selector.toUpperCase();
  }
  querySelectorAll(selector) {
    const matches=[];
    const stack=[...this.childNodes].reverse();
    while(stack.length) {
      const e=stack.pop();
      if(e.nodeType!==1)continue;
      if(selector.split(",").some(s=>{
        const tail=s.trim().split(/\s+/).at(-1);
        if(tail==="tr:first-child")return e.tagName==="TR"&&e.parentNode.childNodes[0]===e;
        return e.matches(tail);
      }))matches.push(e);
      stack.push(...[...e.childNodes].reverse());
    }
    return matches;
  }
  querySelector(s){return this.querySelectorAll(s)[0]??null;}
  closest(s){for(let n=this;n;n=n.parentNode)if(s.split(",").some(x=>n.matches?.(x)))return n;return null;}
}
const el=(tag,children=[],attrs={})=>new Element(tag,children,attrs);
function documentOf(body) {
  const html=el("html",[body]);
  html.lang="vi";
  return {body,documentElement:html,title:"Browser fixture",querySelector:s=>html.matches(s)?html:html.querySelector(s),querySelectorAll:s=>html.querySelectorAll(s)};
}
function setup(body) {
  const document=documentOf(body);
  const tools=new Map(),calls=[];
  const context={document,location:{href:"https://fixture.test/page",host:"fixture.test"},getComputedStyle:e=>({display:e.attrs?.hidden?"none":"block",visibility:"visible"}),fetch:()=>{throw Error("network must not run");}};
  registerReadText({
    TOOLS:tools,o:async()=>7,K:(_id,frame)=>frame??null,H:async()=>({entry:null,sessionId:null}),
    dom:{getElementInfo:async()=>({tag:"div"})},
    M:{send:async(id,method,p,options)=>{
      calls.push({id,method,options});
      assert.equal(method,"Runtime.evaluate");
      return {result:{value:vm.runInNewContext(p.expression,context,{timeout:1000})}};
    }},
    sanitizePromptInjectionText:text=>({text,sanitizedCount:0}),
    truncate,num,bool,
    articleTextProbeExpr:()=>"({text:'selected article', matchedSelector:'article'})",
    te:(code,message)=>Object.assign(Error(message),{code}),E:{BAD_ARGS:"E_BAD_ARGS",INTERNAL:"E_INTERNAL"}
  });
  return {read:async args=>JSON.parse(JSON.stringify(await tools.get("read_text")(args))),document,calls};
}
const table=(rows=1,cell="short cell")=>el("table",Array.from({length:rows},()=>el("tr",[el("td",[cell])])));

test("scope metadata distinguishes table caps without claiming the whole page",async()=>{
  for(const count of [0,1,2]) {
    const {read}=setup(el("body",Array.from({length:count},()=>table())));
    const r=await read({mode:"tables",maxItems:1});
    assert.equal(r.data.contentScope,"table");
    assert.equal(r.data.scanExhaustive,count<=1);
    assert.equal(r.data.count,Math.min(count,1));
  }
});
test("nested row field and normalized cell clipping makes extraction nonexhaustive",async()=>{
  for(const [body,args,want] of [
    [el("body",[table(50)]),{mode:"tables"},true],
    [el("body",[table(51)]),{mode:"tables"},false],
    [el("body",[table(1,"x".repeat(121))]),{mode:"tables"},false],
    [el("body",[el("form",Array.from({length:40},()=>el("input")))]),{mode:"forms"},true],
    [el("body",[el("form",Array.from({length:41},()=>el("input")))]),{mode:"forms"},false],
    [el("body",[el("p",["x".repeat(401)])]),{mode:"markdown"},false],
    [el("body",[el("p",["x".repeat(100)])]),{mode:"markdown"},true]
  ]) {
    const r=await setup(body).read(args);
    assert.equal(r.data.scanExhaustive,want,JSON.stringify(args));
  }
});
test("structured nested preview limits and extract field limits are recorded",async()=>{
  const structured=await setup(el("body",Array.from({length:20},()=>el("p",["q".repeat(300)])))).read({mode:"structured",maxChars:10000});
  assert.equal(structured.data.contentScope,"structured");
  assert.equal(structured.data.scanExhaustive,false);
  const extracted=await setup(el("body",[el("div",["x".repeat(301)],{id:"item"})])).read({mode:"structured_query",itemSelector:"#item",fields:{value:""}});
  assert.equal(extracted.data.contentScope,"extract");
  assert.equal(extracted.data.scanExhaustive,false);
});
test("outer max_chars selector frame and conservative probe scope are truthful",async()=>{
  const s=setup(el("body",[el("div",["a".repeat(300)],{id:"part"})]));
  const plain=await s.read({selector:"#part",max_chars:200,frame:"f1"});
  assert.ok(plain.text.startsWith("a".repeat(200)));
  assert.equal(plain.data.contentScope,"page_text");
  assert.equal(plain.data.scanExhaustive,false);
  assert.equal(s.calls[0].options.sessionId,"f1");
  assert.equal((await s.read({selector:"#part"})).data.scanExhaustive,true);
  assert.equal((await s.read({mode:"article"})).data.scanExhaustive,false);
  assert.equal((await s.read({elementInfo:true})).data.contentScope,"element_info");
});
test("fit prunes navigation without duplicating nested article paragraphs",async()=>{
  const sentence="\u0110\u01b0\u1eddng ph\u1ed1 H\u00e0 N\u1ed9i article has traditional food stalls and friendly local people.";
  const article=el("article",[el("h1",["Ha Noi"]),el("p",[sentence]),el("blockquote",[el("p",[sentence+" B?i vi?t k?t th?c."])])]);
  const nav=el("nav",Array.from({length:20},(_,i)=>el("a",["Menu "+i],{href:"https://fixture.test/"+i})));
  const body=el("body",[nav,article,el("footer",["Footer unwanted"])]);
  const before=body.textContent;
  const r=await setup(body).read({mode:"fit"});
  assert.ok(r.text.includes(sentence));
  assert.doesNotMatch(r.text,/Menu|Footer/);
  assert.equal(r.text.split(sentence).length-1,2);
  assert.equal(r.data.contentScope,"fit");
  assert.equal(r.data.threshold,0.45);
  assert.equal(r.data.removedBlocks,0);
  assert.equal(r.data.excludedBlocks,2);
  assert.equal(r.data.scanExhaustive,true);
  assert.equal("fitText" in r.data,false);
  assert.equal("text" in r.data,false);
  assert.equal(body.textContent,before);
});
test("fit rejects link-heavy short hidden blocks and keeps source order",async()=>{
  const body=el("body",[
    el("p",["First article sentence has enough meaningful text to be retained."]),
    el("p",[el("a",["This paragraph contains only navigation links."],{href:"https://fixture.test/menu"})]),
    el("p",["tiny"]),
    el("div",["Hidden block should never appear"],{hidden:true}),
    el("p",["Last article sentence also has enough meaningful text."])
  ]);
  const r=await setup(body).read({mode:"fit"});
  assert.ok(r.text.indexOf("First")<r.text.indexOf("Last"));
  assert.doesNotMatch(r.text,/navigation|tiny|Hidden/);
  assert.equal(r.data.removedBlocks,2);
  assert.equal(r.data.excludedBlocks,1);
});
test("fit bounds candidate text and deep traversal with explicit partial metadata",async()=>{
  const candidates=await setup(el("body",Array.from({length:501},()=>el("p",["Long enough paragraph retained by the content filter."])))).read({mode:"fit",maxChars:1000000});
  assert.equal(candidates.data.scanExhaustive,false);
  assert.ok(candidates.data.scannedBlocks<=500);
  const huge=await setup(el("body",[el("p",["\u{10437}".repeat(100001)])])).read({mode:"fit",maxChars:1000000});
  assert.equal(huge.data.scanExhaustive,false);
  assert.ok(huge.data.examinedChars<=200000);
  assert.equal(huge.text.isWellFormed(),true);
  let deep=el("div",["This deepest content must not exceed the traversal budget."]);
  for(let i=0;i<5100;i++)deep=el("div",[deep]);
  const bounded=await setup(el("body",[deep])).read({mode:"fit"});
  assert.equal(bounded.data.scanExhaustive,false);
  assert.equal(bounded.data.visitedNodes,5000);
});
test("fit handles empty scope and outer truncation honestly",async()=>{
  const empty=await setup(el("body")).read({mode:"fit"});
  assert.equal(empty.data.scanExhaustive,true);
  assert.equal(empty.data.scannedBlocks,0);
  const short=await setup(el("body",[el("p",["A sufficiently long paragraph is deliberately cut by the requested output limit.".repeat(5)])])).read({mode:"fit",max_chars:200});
  assert.equal(short.data.scanExhaustive,false);
  assert.equal(short.data.truncated,true);
  assert.ok(short.text.includes("[da cat"));
});


test("fit outer truncation never cuts a supplementary character in half",async()=>{
  const text="a".repeat(200)+"\u{10437}"+"b".repeat(300);
  const r=await setup(el("body",[el("p",[text])])).read({mode:"fit",max_chars:201});
  assert.equal(r.data.truncated,true);
  assert.equal(r.text.isWellFormed(),true);
  assert.ok(r.text.startsWith("a".repeat(200)));
});

function snapshotBoundary(rendered) {
  const tools=new Map();
  registerSnapshot({
    TOOLS:tools,o:async()=>7,O:async()=>({url:"https://fixture.test/page",title:"Fixture"}),
    captureSnapshot:async()=>({record:{generation:2,entries:[]},rendered,frames:new Map(),cache:{main:"hit"}}),
    M:{},store:{},N:()=>"client",num,bool,sanitizePromptInjectionText,truncate,a:20000
  });
  return tools.get("snapshot")({diff:true});
}
test("snapshot sanitizes new duplicate and unified diff channels without changing refs",async()=>{
  const label="pay\u200bload";
  const role="but\u200bton";
  const rendered={text:"+ "+label,unifiedDiff:"--- before\n+++ after\n+ "+label,
    duplicates:[{frame:null,role,name:label,refs:["e7","e8"],count:2}],
    changed:true,shown:1,nextOffset:null,mode:"diff"};
  const before=JSON.stringify(rendered);
  const result=await snapshotBoundary(rendered);
  assert.equal(result.text,sanitizePromptInjectionText(rendered.text).text);
  assert.equal(result.data.unifiedDiff,sanitizePromptInjectionText(rendered.unifiedDiff).text);
  assert.equal(result.data.duplicates[0].name,sanitizePromptInjectionText(label).text);
  assert.equal(result.data.duplicates[0].role,sanitizePromptInjectionText(role).text);
  assert.deepEqual(result.data.duplicates[0].refs,["e7","e8"]);
  assert.equal(JSON.stringify(result.data.duplicates).includes("\u200b"),false);
  assert.equal(result.data.unifiedDiff.includes("\u200b"),false);
  assert.equal(result.data.promptInjectionSanitizedCount,sanitizePromptInjectionText(rendered.text).sanitizedCount);
  assert.equal(JSON.stringify(rendered),before);
});
test("snapshot bounds sanitized unified diff by serialized chars and preserves unavailable state",async()=>{
  const oversized=await snapshotBoundary({text:"diff",unifiedDiff:'"'.repeat(1100),mode:"diff"});
  assert.equal(oversized.data.unifiedDiff,null);
  assert.equal(oversized.data.unifiedDiffTruncated,true);
  const exact=await snapshotBoundary({text:"diff",unifiedDiff:"a".repeat(2046),mode:"diff"});
  assert.equal(JSON.stringify(exact.data.unifiedDiff).length,2048);
  assert.equal(exact.data.unifiedDiffTruncated,false);
  const absent=await snapshotBoundary({text:"full",unifiedDiff:null,changed:null,mode:"full"});
  assert.equal(absent.data.unifiedDiff,null);
  assert.equal(absent.data.unifiedDiffTruncated,false);
  assert.equal(absent.data.changed,null);
});
