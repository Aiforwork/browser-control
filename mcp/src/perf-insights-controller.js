import {buildInsights} from "../perf-insights.mjs";

const RESOURCE_CAP=500;
const ARRAY_CAP=200;
const OUTPUT_CAP=32768;
const VITAL_KEYS=["lcpMs","fcpMs","ttfbMs","cls"];
const finite=value=>typeof value==="number"&&Number.isFinite(value)&&value>=0?value:null;
const object=value=>value&&typeof value==="object"&&!Array.isArray(value)?value:{};
const redactTokens=value=>value.replace(/\b(?:sk_(?:live|test)_[A-Za-z0-9_-]+|sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/g,"[REDACTED]");
function safeUrl(value) {
  try {
    const url=new URL(String(value).slice(0,4096));
    if(url.protocol!=="http:"&&url.protocol!=="https:")return "[url omitted]";
    const sensitive=/^(?:token|secret|password|passwd|api[-_]?key|authorization|session)$/i;
    const assignment=/(?:^|[/;?&\s])(?:token|secret|password|passwd|api[-_]?key|authorization|session)\s*[:=]/i;
    let redactNext=false;
    const pathname=url.pathname.split("/").map(segment=>{
      let decoded=segment;
      for(let i=0;i<3;i++) {
        let next;try{next=decodeURIComponent(decoded);}catch{break;}
        if(next===decoded)break;
        decoded=next;
      }
      if(redactNext){redactNext=false;return "[REDACTED]";}
      if(sensitive.test(decoded)){redactNext=true;return segment;}
      if(assignment.test(decoded)||redactTokens(decoded)!==decoded||/%[0-9a-f]{2}/i.test(decoded))return "[REDACTED]";
      return segment;
    }).join("/");
    return redactTokens(url.origin+pathname).slice(0,512);
  } catch {return "[url omitted]";}
}
function safeText(value,maximum=320) {
  return redactTokens(String(value??"").slice(0,4096))
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g,"\uFFFD")
    .replace(/https?:\/\/[^\s"'<>]+/gi,safeUrl)
    .replace(/\b(?:sk_(?:live|test)_[A-Za-z0-9_-]+|sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/g,"[REDACTED]")
    .replace(/\b(token|secret|password|passwd|api[-_]?key|authorization|session)\s*[:=]\s*["']?[^\s,;"')]+/gi,"$1=[REDACTED]")
    .slice(0,maximum);
}
const codeOf=error=>{
  const code=error?.data?.code??error?.data?.error?.code??error?.code;
  return typeof code==="string"&&/^E_[A-Z0-9_]{1,60}$/.test(code)?code:"E_PERF_UNAVAILABLE";
};
const codeOfExact=error=>{
  const code=error?.data?.code??error?.data?.error?.code??error?.code;
  return typeof code==="string"&&/^E_[A-Z0-9_]{1,60}$/.test(code);
};
function failure(code) {
  return {content:[{type:"text",text:JSON.stringify({error:{code,message:code==="E_OUTPUT_TOO_SMALL"?"Increase maxChars.":"Performance evidence is unavailable for the selected target."}})}],isError:true};
}
function metricValue(perf,key) {
  for(const layer of [perf,object(perf.vitals),object(perf.metrics)]) {
    const number=finite(layer[key]);
    if(number!==null)return number;
  }
  return null;
}
function sanitizePerf(perf,metrics) {
  const output={...metrics};
  for(const key of ["domContentLoadedMs","loadMs","lcpMs","fcpMs","ttfbMs","cls"]) {
    const value=metricValue(perf,key);
    if(value!==null)output[key]=value;
  }
  output.lcpElement=safeText(perf.lcpElement,256);
  for(const key of ["longTasks","loafEntries"])output[key]=Array.isArray(perf[key])?perf[key].slice(0,ARRAY_CAP).map(entry=>({
    durationMs:finite(entry?.durationMs??entry?.duration),
    startTimeMs:finite(entry?.startTimeMs??entry?.startTime)
  })):[];
  output.clsCulprits=Array.isArray(perf.clsCulprits)?perf.clsCulprits.slice(0,ARRAY_CAP).map(entry=>({selector:safeText(entry?.selector,256),value:finite(entry?.value)})):[];
  return output;
}
function projectInsight(entry) {
  const out={id:safeText(entry.id,80),severity:safeText(entry.severity,16),impact:safeText(entry.impact,16),title:safeText(entry.title,160),evidence:safeText(entry.evidence,320),fix:safeText(entry.fix,400)};
  if(entry.id==="render-blocking-css"||entry.id==="render-blocking-script") {
    out.title=entry.id==="render-blocking-css"?"Possible render-blocking CSS":"Possible render-blocking script";
    out.evidenceKind="heuristic";
    out.evidence=safeText(out.evidence+"; timing overlap does not prove render blocking.",400);
  }
  if(entry.selector)out.selector=safeText(entry.selector,256);
  if(entry.url)out.url=safeUrl(entry.url);
  if(entry.metric)out.metric={name:safeText(entry.metric.name,64),value:finite(entry.metric.value),threshold:finite(entry.metric.threshold)};
  return out;
}
function serialize(payload) {
  for(let i=0;i<5;i++) {
    const text=JSON.stringify(payload);
    if(payload.budget.usedChars===text.length)return text;
    payload.budget.usedChars=text.length;
  }
  return JSON.stringify(payload);
}
const resourceExpression="(()=>{const all=performance.getEntriesByType('resource');return{url:String(location.href||'').slice(0,300),resources:all.slice(0,500).map(r=>({name:String(r.name||'').slice(0,2048),initiatorType:r.initiatorType,startTime:r.startTime,responseEnd:r.responseEnd,duration:r.duration,transferSize:r.transferSize})),total:all.length,truncated:all.length>500};})()";

export async function runPerfInsights(args={}, {callTool}={}) {
  if(typeof callTool!=="function")return failure("E_PERF_UNAVAILABLE");
  const budgetMs=Math.max(100,Math.min(60000,Math.floor(finite(args.timeoutMs)??15000)));
  const deadline=performance.now()+budgetMs;
  const invoke=async(name,parameters,route)=>{
    const remaining=Math.max(0,Math.ceil(deadline-performance.now()));
    if(!remaining)throw Object.assign(Error("Performance deadline."),{code:"E_PERF_TIMEOUT"});
    let timer;
    try {
      return await Promise.race([
        Promise.resolve().then(()=>callTool(name,{...parameters,timeoutMs:remaining},remaining,route)),
        new Promise((_,reject)=>{timer=setTimeout(()=>reject(Object.assign(Error("Performance deadline."),{code:"E_PERF_TIMEOUT"})),remaining);})
      ]);
    } catch(error) {
      if(!codeOfExact(error)&&/timeout|khong phan hoi|không phản hồi|deadline/i.test(String(error?.message??""))) {
        throw Object.assign(Error("Performance deadline."),{code:"E_PERF_TIMEOUT"});
      }
      throw error;
    } finally {clearTimeout(timer);}
  };
  let primary;
  try {
    primary=await invoke("audit",{mode:"performance",...(args.browser!==undefined?{browser:args.browser}:{}),...(args.tabId!==undefined?{tabId:args.tabId}:{}),...(args.timeoutMs!==undefined?{timeoutMs:args.timeoutMs}:{})});
  } catch(error) {return failure(codeOf(error));}
  if(primary?.isError===true||primary?.data?.isError===true)return failure(codeOf(primary));
  const perf=object(primary?.data);
  const browserId=typeof perf.browserId==="string"&&perf.browserId.length>0&&perf.browserId.length<=256?perf.browserId:null;
  const tabId=Number.isSafeInteger(perf.tabId)&&perf.tabId>0?perf.tabId:null;
  if(!browserId||tabId===null||(args.tabId!==undefined&&Number(args.tabId)!==tabId))return failure("E_TARGET_UNAVAILABLE");
  const target={browserId:safeText(browserId,256),tabId};
  const metrics=Object.fromEntries(VITAL_KEYS.map(key=>[key,metricValue(perf,key)]));
  const missing=VITAL_KEYS.filter(key=>metrics[key]===null);
  const coverage={
    vitals:{measured:VITAL_KEYS.filter(key=>metrics[key]!==null),missing},
    resources:{state:"unavailable",returned:0,total:null,truncated:false},
    cssUsage:{state:"unavailable",reason:"not-collected-readonly",unusedRatio:null}
  };
  const warnings=["CSS_USAGE_NOT_COLLECTED","SNAPSHOT_NOT_ATOMIC"];
  let rows=[];
  try {
    const secondary=await invoke("evaluate",{browser:browserId,tabId,expression:resourceExpression,...(args.timeoutMs!==undefined?{timeoutMs:args.timeoutMs}:{})},{exactBrowserId:browserId});
    const data=object(secondary?.data),value=object(data.value);
    if(secondary?.isError===true||data.isError===true||data.browserId!==browserId||data.tabId!==tabId||!Array.isArray(value.resources)||typeof perf.url!=="string"||value.url!==perf.url)throw Error("unavailable");
    rows=value.resources.slice(0,RESOURCE_CAP).map(resource=>({
      name:safeUrl(resource?.name??resource?.url),
      initiatorType:safeText(resource?.initiatorType,32),
      duration:finite(resource?.duration),transferSize:finite(resource?.transferSize),
      startTime:finite(resource?.startTime),responseEnd:finite(resource?.responseEnd)
    }));
    coverage.resources={state:"observed",returned:rows.length,total:Number.isSafeInteger(value.total)&&value.total>=rows.length?value.total:rows.length,truncated:value.truncated===true||value.resources.length>RESOURCE_CAP};
  } catch(error) {warnings.push("RESOURCE_TIMING_UNAVAILABLE");if(codeOf(error)==="E_PERF_TIMEOUT")warnings.push("PERFORMANCE_COLLECTION_TIMEOUT");}
  if(missing.length)warnings.push("VITALS_PARTIALLY_UNAVAILABLE");
  const insights=buildInsights({perf:sanitizePerf(perf,metrics),resources:rows,url:typeof perf.url==="string"?safeUrl(perf.url):undefined}).slice(0,50).map(projectInsight);
  if(insights.some(row=>row.evidenceKind==="heuristic"))warnings.push("RENDER_BLOCKING_NOT_PROVEN");
  const requested=finite(args.maxChars);
  const maxChars=Math.max(1024,Math.min(OUTPUT_CAP,Math.floor(requested??OUTPUT_CAP)));
  const payload={status:"partial",target,metrics,coverage,insights:[],returned:0,total:insights.length,truncated:coverage.resources.truncated,warnings,untrusted:true,budget:{maxChars,usedChars:0}};
  if(serialize(payload).length>maxChars)return failure("E_OUTPUT_TOO_SMALL");
  for(const insight of insights) {
    payload.insights.push(insight);payload.returned=payload.insights.length;
    if(serialize(payload).length>maxChars) {
      payload.insights.pop();payload.returned=payload.insights.length;payload.truncated=true;
      if(payload.returned===0)return failure("E_OUTPUT_TOO_SMALL");
      break;
    }
  }
  const text=serialize(payload);
  return text.length<=maxChars?{content:[{type:"text",text}],isError:false}:failure("E_OUTPUT_TOO_SMALL");
}
