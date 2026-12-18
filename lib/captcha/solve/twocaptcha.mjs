import { E, ToolError } from "../../errors.js";
import { bool, sleep as defaultSleep } from "../../util.js";
const te = (c, m, o) => new ToolError(c, m, o);
export const TWO_CAPTCHA_IN_URL = "https://2captcha.com/in.php";
export const TWO_CAPTCHA_RES_URL = "https://2captcha.com/res.php";
export const CAPTCHA_CONFIG_STORAGE_KEY = "oc:captcha_config:v1";
const TWO_CAPTCHA_METHOD_BY_PROVIDER = { recaptcha: "userrecaptcha", google: "userrecaptcha", cloudflare: "turnstile", turnstile: "turnstile", hcaptcha: "hcaptcha", funcaptcha: "funcaptcha", arkose: "funcaptcha" };

export function maskCaptchaSecret(value) {
  const v = String(value ?? "");
  if (!v) return "";
  if (v.length <= 8) return "****";
  return `${v.slice(0, 4)}****${v.slice(-4)}`;
}

export async function resolveTwoCaptchaConfig(args = {}, { storage } = {}) {
  const providerArg = String(args.captchaProvider || "").trim().toLowerCase();
  const keyArg = String(args.captchaApiKey || "").trim();
  if (keyArg) return { provider: providerArg || "2captcha", apiKey: keyArg, source: "args" };
  const st = storage ?? globalThis.chrome?.storage?.local ?? null;
  try {
    if (st?.get) {
      const data = await st.get(CAPTCHA_CONFIG_STORAGE_KEY);
      const cfg = data?.[CAPTCHA_CONFIG_STORAGE_KEY];
      const key = String(cfg?.apiKey || "").trim();
      const prov = String(cfg?.provider || "2captcha").trim().toLowerCase();
      if (key && prov === "2captcha") return { provider: "2captcha", apiKey: key, source: "storage" };
    }
  } catch {}
  return { provider: providerArg || null, apiKey: "", source: null };
}

export function planTwoCaptchaRequest(detect = {}, args = {}) {
  const provider = String(detect.provider || "").toLowerCase();
  const forced = String(args.captchaMethod || "").trim().toLowerCase();
  const method = forced || TWO_CAPTCHA_METHOD_BY_PROVIDER[provider] || null;
  if (!method) return { ok: false, reason: "unsupported_provider", provider: provider || null };
  const sitekey = String(args.captchaSitekey || detect.sitekey || "").trim();
  const pageUrl = String(args.pageUrl || detect.url || detect.pageUrl || "").trim();
  if (!sitekey) return { ok: false, reason: "missing_sitekey", method, provider };
  if (!pageUrl) return { ok: false, reason: "missing_pageurl", method, provider };
  const params = { method };
  if (method === "userrecaptcha") params.googlekey = sitekey;
  else if (method === "funcaptcha") params.publickey = sitekey;
  else params.sitekey = sitekey;
  params.pageurl = pageUrl;
  if (bool(args.captchaInvisible, false)) params.invisible = 1;
  const action = String(args.captchaAction || detect.dataAction || "").trim();
  if (action) params.action = action;
  const version = String(args.captchaVersion || "").trim();
  if (version) params.version = version;
  if (args.captchaMinScore !== undefined && Number.isFinite(Number(args.captchaMinScore))) params.min_score = Number(args.captchaMinScore);
  const data = String(args.captchaData || "").trim();
  if (data) { if (method === "turnstile") params.data = data; else params["data-s"] = data; }
  return { ok: true, method, params, provider: provider || null, sitekey, pageUrl };
}

export function parseTwoCaptchaResponse(raw, { phase = "in" } = {}) {
  const text = String(raw ?? "").trim();
  if (!text) return { ok: false, pending: false, error: "empty_response" };
  if (text.startsWith("{") || text.startsWith("[")) {
    let j = null;
    try { j = JSON.parse(text); } catch { return { ok: false, pending: false, error: "bad_json", snippet: text.slice(0, 120) }; }
    const errText = String(j?.errorText ?? j?.error_text ?? "");
    if (Number(j?.errorId) === 0 && !errText) {
      const sol = j?.solution && typeof j.solution === "object" ? j.solution : null;
      const token = sol ? String(sol.gRecaptchaResponse || sol.gRecaptchaRecaptchaEnterpriseResponse || sol.hcaptcha || sol.token || "") : "";
      if (phase === "in") {
        const requestId = j?.requestId !== undefined && j?.requestId !== null ? String(j.requestId) : "";
        return requestId ? { ok: true, pending: false, requestId } : { ok: false, pending: false, error: "no_request_id" };
      }
      return token ? { ok: true, pending: false, token } : { ok: false, pending: true, error: "no_solution_yet" };
    }
    if (/NOT_READY/i.test(errText)) return { ok: false, pending: true, error: errText };
    return { ok: false, pending: false, error: errText || "unknown_error" };
  }
  if (/^OK\|/i.test(text)) {
    const value = text.slice(3);
    return phase === "in" ? { ok: true, pending: false, requestId: value } : { ok: true, pending: false, token: value };
  }
  if (/NOT_READY/i.test(text)) return { ok: false, pending: true, error: text.slice(0, 60) };
  return { ok: false, pending: false, error: text.slice(0, 120) };
}

export function buildTwoCaptchaInjectExpression(token, callbackName = "", submit = false) {
  return `(()=>{const tok=${JSON.stringify(String(token))},cbN=${JSON.stringify(String(callbackName || ""))},wantSub=${Boolean(submit)};let injected=0,cbOk=false;const setField=(sel)=>{for(const el of Array.from(document.querySelectorAll(sel))){try{const proto=el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;const d=Object.getOwnPropertyDescriptor(proto,'value');if(d?.set)d.set.call(el,tok);else el.value=tok;}catch{try{el.value=tok;}catch{}}el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));injected++;}};setField('textarea[name="g-recaptcha-response"],input[name="g-recaptcha-response"]');setField('input[name="cf-turnstile-response"],textarea[name="cf-turnstile-response"]');setField('textarea[name="h-captcha-response"],input[name="h-captcha-response"]');setField('input[name="arkose-token"]');const resolveFn=(p)=>{try{let cur=window;for(const seg of String(p).split('.')){const m=/^(\\w+)\\[(\\d+)\\]$/.exec(seg);cur=m?cur?.[m[1]]?.[Number(m[2])]:cur?.[seg];if(cur==null)return null;}return typeof cur==='function'?cur:null;}catch{return null;}};if(cbN){const fn=resolveFn(cbN)||(typeof window[cbN]==='function'?window[cbN]:null);if(fn){try{fn(tok);cbOk=true;}catch{}}}if(!injected&&!cbOk){const host=document.querySelector('.g-recaptcha,.cf-turnstile,.h-captcha,[data-sitekey],form')||document.body;if(host){const inp=document.createElement('input');inp.type='hidden';inp.name='g-recaptcha-response';inp.value=tok;host.appendChild(inp);injected=1;}}let sub=false;if(wantSub){const sb=document.querySelector('button[type="submit"],input[type="submit"],[data-captcha-verify],.verify-btn');if(sb?.click){sb.click();sub=true;}}return{injectedCount:injected,callbackInvoked:cbOk,submitted:sub};})()`;
}

export async function solveWithTwoCaptcha({ apiKey = "", plan = null, fetchText = null, inject = null, verify = null, sleep = defaultSleep, timeoutMs = 120000, pollMs = 5000, now = () => Date.now() } = {}) {
  if (typeof fetchText !== "function" || typeof inject !== "function") throw te(E.BAD_ARGS, "solveWithTwoCaptcha can fetchText + inject.");
  if (!plan?.ok) return { solved: false, error: plan?.reason || "bad_plan" };
  if (!String(apiKey || "").trim()) return { solved: false, error: "need_api_key" };
  const t0 = now(), to = Math.max(10000, Number(timeoutMs) || 120000), poll = Math.max(1000, Number(pollMs) || 5000);
  const q = (extra = {}) => new URLSearchParams({ key: String(apiKey), json: "1", ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, String(v)])) }).toString();
  const inRaw = await fetchText(`${TWO_CAPTCHA_IN_URL}?${q(plan.params)}`);
  const inRes = parseTwoCaptchaResponse(inRaw, { phase: "in" });
  if (!inRes.ok) return { solved: false, error: inRes.error || "in_failed", method: plan.method };
  const taskId = String(inRes.requestId);
  let lastError = null;
  while (now() - t0 < to) {
    await sleep(poll);
    const resRaw = await fetchText(`${TWO_CAPTCHA_RES_URL}?${q({ action: "get", id: taskId })}`);
    const res = parseTwoCaptchaResponse(resRaw, { phase: "res" });
    if (res.ok && res.token) {
      const inj = (await inject(res.token)) ?? {};
      let solved = Boolean(inj.callbackInvoked || inj.injectedCount);
      if (typeof verify === "function") { try { solved = (await verify()) || solved; } catch {} }
      return { solved, method: plan.method, taskId, tokenMask: maskCaptchaSecret(res.token), waitedMs: now() - t0, injectedCount: Number(inj.injectedCount) || 0, callbackInvoked: Boolean(inj.callbackInvoked), submitted: Boolean(inj.submitted), lastError: null };
    }
    if (!res.pending) return { solved: false, error: res.error || "poll_failed", method: plan.method, taskId, waitedMs: now() - t0 };
    lastError = res.error || null;
  }
  return { solved: false, error: "timeout", lastError, method: plan.method, taskId, waitedMs: now() - t0 };
}

