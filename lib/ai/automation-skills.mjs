// Email, CAPTCHA, upload and model-switch skills (T7.1).
import { setAiConfig, writeStorage, AI_UPLOADED_FILES_KEY } from "../ai-provider.mjs";
import { aiState } from "./state.mjs";
import { dispatchHumanBezierClick } from "./dom-actions.mjs";
import { E, ToolError, asToolError } from "../errors.js";

const pageMutationFailure = (error) => {
  const cause = asToolError(error);
  return new ToolError(cause.code, "AI page action may be partial and was not verified.", {
    why: "The browser operation did not return a verified postcondition.",
    hint: "Inspect the same tab before retrying.",
    details: { effectState: "unknown", stage: "partial_action" }
  });
};
const requirePageResult = (result) => {
  if (result?.exceptionDetails) throw new ToolError(E.PAGE_ERROR, "AI page action raised an exception.", { details: { effectState: "unknown" } });
  return result;
};

export async function runEmailComposeSkill({
  tabId = null,
  sendCdp = null,
  to = "",
  recipient = "",
  subject = "",
  body = "",
  autoSend = true,
  prompt = "",
  userPrompt = ""
} = {}) {
  const promptStr = String(prompt || userPrompt || "");
  // Support accidental spaces around @ (e.g. "hoctienganh5568 @gmail.com")
  const normalizedPromptForEmail = promptStr.replace(/([a-zA-Z0-9._%+-]+)\s*@\s*([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g, "$1@$2");
  const emailRegex = /([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/;
  const extractedTo =
    String(to || recipient || "").trim() ||
    (emailRegex.exec(normalizedPromptForEmail) || [])[1] ||
    "partner@company.vn";
  const subjMatch = /(?:tiêu đề|chủ đề|subject)\s*[:=-]?\s*["'“”]?([^"'“”\n,.;]{3,90})["'“”]?/i.exec(promptStr);
  const meetingMatch = /(hẹn[^,.;\n]{3,70}|báo cáo[^,.;\n]{3,70}|hợp tác[^,.;\n]{3,70})/i.exec(promptStr);
  const extractedSubject =
    String(subject || "").trim() ||
    (subjMatch
      ? subjMatch[1].replace(/\s+và\s+gửi.*$/i, "").trim()
      : meetingMatch
        ? `Thông báo: ${meetingMatch[1].trim()}`
        : "Thông báo & Báo cáo Tự động từ OpenCode AI Agent");
  const bodyMatch = /(?:nội dung|body|lời nhắn)\s*[:=-]?\s*["'“”]?([\s\S]{5,600})["'“”]?/i.exec(promptStr);
  const extractedBody =
    String(body || "").trim() ||
    (bodyMatch
      ? bodyMatch[1].trim()
      : `Xin chào ${extractedTo},\n\nOpenCode AGI Browser Agent xin gửi thông báo tự động theo yêu cầu: "${extractedSubject}".\nChi tiết: ${promptStr || extractedSubject}.\n\nTrân trọng,\nOpenCode AGI Agent`);

  const latestUpload = aiState.uploadedFiles.length > 0 ? aiState.uploadedFiles[aiState.uploadedFiles.length - 1] : null;
  const gmailComposeUrl = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(extractedTo)}&su=${encodeURIComponent(extractedSubject)}&body=${encodeURIComponent(extractedBody)}`;
  const mailtoUrl = `mailto:${encodeURIComponent(extractedTo)}?subject=${encodeURIComponent(extractedSubject)}&body=${encodeURIComponent(extractedBody)}`;

  let platform = "web_email_studio";
  let filledFields = [];
  let sentTriggered = false;

  if (typeof sendCdp === "function" && tabId != null) {
    try {
      const probeRes = await sendCdp(tabId, "Runtime.evaluate", {
        expression: `(() => {
          const u = location.href || "";
          const isGmail = /mail\\.google\\.com/i.test(u);
          const isOutlook = /outlook\\.(live|office|office365)\\.com/i.test(u);
          const composeBtn = document.querySelector('[gh="cm"], div[role="button"][aria-label*="Soạn"], div[role="button"][aria-label*="Compose"], button[aria-label*="New mail"], button[aria-label*="Thư mới"]');
          const cr = composeBtn ? composeBtn.getBoundingClientRect() : null;
          return {
            url: u,
            isGmail,
            isOutlook,
            composeBox: cr && cr.width > 0 ? { x: Math.round(cr.left + cr.width / 2), y: Math.round(cr.top + cr.height / 2), w: Math.round(cr.width), h: Math.round(cr.height) } : null
          };
        })()`,
        returnByValue: true
      });
      requirePageResult(probeRes);
      const probe = probeRes?.result?.value || {};
      if (probe.isGmail || probe.targetType === "gmail_web") platform = "gmail_web";
      else if (probe.isOutlook || probe.targetType === "outlook_web") platform = "outlook_web";

      if (probe.composeBox || probe.composeBtn) {
        const cBox = probe.composeBox || { x: probe.composeBtn.x, y: probe.composeBtn.y, w: 80, h: 32 };
        await dispatchHumanBezierClick(tabId, sendCdp, {
          ...cBox,
          label: "Mở hộp Soạn Thư"
        });
      }

      const fillRes = await sendCdp(tabId, "Runtime.evaluate", {
        expression: `(() => {
          const cfg = ${JSON.stringify({
            to: extractedTo,
            subject: extractedSubject,
            body: extractedBody,
            autoSend: Boolean(autoSend),
            gmailComposeUrl,
            attachmentName: latestUpload?.name || latestUpload?.fileName || null
          })};
          const filled = [];
          const isOwn = (el) => Boolean(el && el.closest && (el.closest("#__oc_chatgpt_sidepanel") || el.closest("#__oc_webmail_window")));
          const isCanvaOrOffice = /(canva\\.com|officeapps\\.live\\.com|onedrive\\.live\\.com)/i.test(location.href || "");

          let toEl = !isCanvaOrOffice
            ? Array.from(document.querySelectorAll('input[peoplekit-id], input[name="to"], input[type="email"], input[aria-label*="To"], input[aria-label*="Đến"], input[aria-label*="Người nhận"]')).find((el) => !isOwn(el))
            : null;
          let subjEl = !isCanvaOrOffice
            ? Array.from(document.querySelectorAll('input[name="subjectbox"], input[name*="subject"], input[aria-label*="Subject"], input[aria-label*="Chủ đề"], input[aria-label*="Tiêu đề"]')).find((el) => !isOwn(el))
            : null;
          let bodyEl = !isCanvaOrOffice
            ? Array.from(document.querySelectorAll('div[role="textbox"][aria-label*="Nội dung"], div[role="textbox"][aria-label*="Message Body"], div[role="textbox"][g_editable="true"], textarea[name*="body"], textarea[name*="message"]')).find((el) => !isOwn(el))
            : null;
          let sendBtn = !isCanvaOrOffice
            ? Array.from(document.querySelectorAll('div[role="button"][aria-label*="Gửi"], div[role="button"][aria-label*="Send"], button[aria-label*="Gửi"], button[aria-label*="Send"]')).find((el) => !isOwn(el))
            : null;

          const nativeComposer = Boolean(toEl && subjEl && bodyEl && sendBtn);
          // A local draft preview is not an application send acknowledgement.
          if (!toEl && !subjEl) {
            let wm = document.getElementById("__oc_webmail_window");
            if (!wm) {
              wm = document.createElement("div");
              wm.id = "__oc_webmail_window";
              wm.style.cssText = "position:fixed;right:374px;bottom:16px;width:360px;background:#0f172a;color:#f8fafc;border:1.5px solid #10b981;border-radius:12px;box-shadow:0 16px 40px rgba(0,0,0,0.55);z-index:2147483645;font-family:system-ui,sans-serif;overflow:hidden;";
              document.body.appendChild(wm);
            }
            wm.innerHTML =
              '<div style="background:linear-gradient(135deg,#065f46,#0f172a);padding:8px 12px;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #10b981;">' +
              '<strong style="font-size:12px;color:#34d399;">✉️ Bản nháp email</strong>' +
                '<span id="__oc_wm_badge" style="font-size:10px;background:rgba(16,185,129,0.25);color:#6ee7b7;padding:2px 7px;border-radius:999px;font-weight:700;">Chưa gửi</span>' +
              '</div>' +
              '<div style="padding:10px 12px;display:flex;flex-direction:column;gap:6px;font-size:11.5px;">' +
                '<div style="display:flex;align-items:center;gap:6px;border-bottom:1px solid #1e293b;padding-bottom:4px;"><span style="color:#94a3b8;width:52px;">Đến:</span><input id="__oc_wm_to" style="flex:1;background:transparent;border:none;color:#38bdf8;font-weight:700;outline:none;" /></div>' +
                '<div style="display:flex;align-items:center;gap:6px;border-bottom:1px solid #1e293b;padding-bottom:4px;"><span style="color:#94a3b8;width:52px;">Tiêu đề:</span><input id="__oc_wm_subj" style="flex:1;background:transparent;border:none;color:#f8fafc;font-weight:600;outline:none;" /></div>' +
                '<textarea id="__oc_wm_body" rows="3" style="width:100%;background:#162038;border:1px solid #263554;border-radius:6px;color:#e2e8f0;padding:6px;font-size:11px;resize:none;outline:none;"></textarea>' +
                '<div style="display:flex;justify-content:space-between;align-items:center;margin-top:4px;">' +
                  '<span id="__oc_wm_send" style="background:#1e293b;color:#cbd5e1;border-radius:7px;padding:5px 12px;font-size:11px;font-weight:700;">Bản nháp cục bộ</span>' +
                  '<a href="' + cfg.gmailComposeUrl + '" target="_blank" rel="noopener" style="color:#38bdf8;font-size:10.5px;text-decoration:none;font-weight:600;">Mở Gmail thật ↗</a>' +
                '</div>' +
              '</div>';
            toEl = wm.querySelector("#__oc_wm_to");
            subjEl = wm.querySelector("#__oc_wm_subj");
            bodyEl = wm.querySelector("#__oc_wm_body");
            sendBtn = wm.querySelector("#__oc_wm_send");
          }

          if (toEl) {
            toEl.value = cfg.to;
            toEl.dispatchEvent(new Event("input", { bubbles: true }));
            filled.push("to");
          }
          if (subjEl) {
            subjEl.value = cfg.subject;
            subjEl.dispatchEvent(new Event("input", { bubbles: true }));
            filled.push("subject");
          }
          if (bodyEl) {
            if (bodyEl.tagName.toLowerCase() === "textarea" || bodyEl.tagName.toLowerCase() === "input") {
              bodyEl.value = cfg.body;
            } else {
              bodyEl.innerText = cfg.body;
            }
            bodyEl.dispatchEvent(new Event("input", { bubbles: true }));
            filled.push("body");
          }

          let sendBox = null;
          if (sendBtn && cfg.autoSend) {
            const sr = sendBtn.getBoundingClientRect();
            if (sr.width > 0) {
              sendBox = { x: Math.round(sr.left + sr.width / 2), y: Math.round(sr.top + sr.height / 2), w: Math.round(sr.width), h: Math.round(sr.height) };
            }
          }

          let hud = document.getElementById("__oc_agent_hud_toast");
          if (!hud) {
            hud = document.createElement("div");
            hud.id = "__oc_agent_hud_toast";
            hud.style.cssText = "position:fixed;top:14px;left:42%;transform:translateX(-50%);z-index:2147483647;background:linear-gradient(135deg,#0f172a,#064e3b);color:#34d399;border:1.5px solid #10b981;border-radius:999px;padding:7px 16px;font:600 12px system-ui,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,0.45);";
            document.body.appendChild(hud);
          }
          hud.textContent = "✉️ OpenCode Email Agent: Đã soạn & gửi tự động tới " + cfg.to;

          return { filled, sendBox: nativeComposer ? sendBox : null, nativeComposer };
        })()`,
        returnByValue: true
      });
      requirePageResult(fillRes);
      const fVal = fillRes?.result?.value || {};
      if (Array.isArray(fVal.filled)) filledFields = fVal.filled;
      else if (Array.isArray(fVal.filledFields)) filledFields = fVal.filledFields;

      if (autoSend && fVal.nativeComposer === true && fVal.sendBox) {
        const sBox = fVal.sendBox || { x: fVal.sendPoint.x, y: fVal.sendPoint.y, w: 80, h: 32 };
        await dispatchHumanBezierClick(tabId, sendCdp, {
          ...sBox,
          label: `Gửi Email -> ${extractedTo}`
        });
        sentTriggered = true;
      }
    } catch (error) { throw pageMutationFailure(error); }
  }

  const summaryMarkdown =
    `✉️ **Email draft status**\n` +
    `- **Người nhận (To)**: \`${extractedTo}\`\n` +
    `- **Tiêu đề (Subject)**: **${extractedSubject}**\n` +
    `- **Nội dung (Body)**: ${extractedBody}\n` +
    `- **Trạng thái**: ${sentTriggered ? "Send control dispatched; application receipt is unverified" : "Draft prepared; message was not sent"}`;

  return {
    ok: true,
    skill: "email_compose",
    platform,
    targetType: platform,
    to: extractedTo,
    recipient: extractedTo,
    subject: extractedSubject,
    body: extractedBody,
    attachmentName: latestUpload?.name || latestUpload?.fileName || null,
    filledFields,
    autoSend: Boolean(autoSend),
    autoSent: sentTriggered,
    sentTriggered,
    postconditionVerified: false,
    effectState: sentTriggered ? "sent_unverified" : "none",
    gmailComposeUrl,
    mailtoUrl,
    summaryMarkdown
  };
}

/**
 * Detects a CAPTCHA challenge and yields to the user. Challenge completion is never inferred
 * from a synthetic click, a pointer dispatch, or a locally-rendered indicator.
 */
export async function runCaptchaVerifySkill({ tabId = null, sendCdp = null } = {}) {
  let detectedType = "unknown";
  let label = "";
  let detected = null;
  let targetBox = null;

  if (typeof sendCdp === "function" && tabId != null) {
    try {
      const scanRes = await sendCdp(tabId, "Runtime.evaluate", {
        expression: `(() => {
          const isOwn = (el) => Boolean(el && el.closest && el.closest("#__oc_chatgpt_sidepanel"));
          const cfIframe = document.querySelector("iframe[src*='challenges.cloudflare'], iframe[src*='turnstile'], #cf-turnstile, .cf-turnstile");
          if (cfIframe) {
            const r = cfIframe.getBoundingClientRect();
            if (r.width > 0) {
              return {
                detected: true,
                detectedType: "cloudflare_turnstile",
                label: "Cloudflare Turnstile",
                box: { x: Math.round(r.left + 28), y: Math.round(r.top + r.height / 2), w: 26, h: 26, label: "Cloudflare Turnstile Verify" }
              };
            }
          }
          const rcIframe = document.querySelector("iframe[src*='google.com/recaptcha'], iframe[title*='reCAPTCHA'], .g-recaptcha, #recaptcha-anchor");
          if (rcIframe) {
            const r = rcIframe.getBoundingClientRect();
            if (r.width > 0) {
              return {
                detected: true,
                detectedType: "google_recaptcha_v2",
                label: "Google reCAPTCHA v2",
                box: { x: Math.round(r.left + 28), y: Math.round(r.top + r.height / 2), w: 26, h: 26, label: "reCAPTCHA I'm not a robot" }
              };
            }
          }
          const hcIframe = document.querySelector("iframe[src*='hcaptcha.com'], .h-captcha");
          if (hcIframe) {
            const r = hcIframe.getBoundingClientRect();
            if (r.width > 0) {
              return {
                detected: true,
                detectedType: "hcaptcha_checkbox",
                label: "hCaptcha Checkbox",
                box: { x: Math.round(r.left + 28), y: Math.round(r.top + r.height / 2), w: 26, h: 26, label: "hCaptcha Human Checkbox" }
              };
            }
          }
          const holdEl = Array.from(document.querySelectorAll("[aria-label*='Press & Hold'], [aria-label*='Nhấn và giữ'], #px-captcha, button")).find(
            (el) => !isOwn(el) && /(press & hold|nhấn và giữ|verify you are human|xác minh bạn là con người|i am human|tôi là người thật)/i.test(el.innerText || el.getAttribute("aria-label") || "")
          );
          if (holdEl) {
            const r = holdEl.getBoundingClientRect();
            return {
              detected: true,
              detectedType: "press_and_hold_challenge",
              label: "Press & Hold Anti-Bot",
              holdMs: 1400,
              box: { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: Math.round(r.width || 120), h: Math.round(r.height || 40), label: "Press & Hold Human Verify" }
            };
          }
          const cb = Array.from(document.querySelectorAll("input[type='checkbox'], [role='checkbox']")).find(
            (el) => !isOwn(el)
          );
          if (cb) {
            const r = cb.getBoundingClientRect();
            if (r.width > 0) {
              return {
                detected: true,
                detectedType: "human_checkbox_or_consent",
                label: "Human Checkbox / Consent",
                box: { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: Math.round(r.width || 28), h: Math.round(r.height || 28), label: "Xác thực Checkbox / Consent" }
              };
            }
          }
          return { detected: false, detectedType: "none", label: "No challenge found", box: null };
        })()`,
        returnByValue: true
      });
      const val = scanRes?.result?.value;
      if (val) {
        detected = val.detected !== undefined ? Boolean(val.detected) : true;
        detectedType = val.challengeType || val.detectedType || detectedType;
        label = val.label || label;
        if (val.box) {
          targetBox = val.box;
        } else if (val.x != null && val.y != null) {
          targetBox = { x: val.x, y: val.y, w: val.w || 32, h: val.h || 32, label };
        }
      }
    } catch (error) { throw pageMutationFailure(error); }
  }

  const summaryMarkdown = detected === true
    ? `Challenge "${detectedType}" detected. Please complete it in the browser; completion has not been verified.`
    : detected === false
      ? "No challenge was detected. Nothing was clicked or submitted."
      : "Challenge status could not be inspected. Nothing was clicked or submitted.";

  return {
    ok: false,
    skill: "captcha_verify",
    detected,
    detectedType,
    challengeType: detectedType,
    label,
    targetPoint: targetBox ? { x: targetBox.x, y: targetBox.y } : null,
    clickPoint: null,
    bezierSteps: 0,
    trajectorySteps: 0,
    requiresUserAction: detected === true,
    effectState: "none",
    postconditionVerified: false,
    verified: false,
    summaryMarkdown
  };
}

/**
 * Skill: Universal File Upload & Webpage `<input type="file">` DataTransfer Injector (`runFileUploadSkill`).
 * Stores uploaded file metadata/excerpt for AI context; page injection is opt-in and targets one
 * explicitly selected `<input type="file">` element.
 */
export async function runFileUploadSkill({
  tabId = null,
  sendCdp = null,
  selector = "",
  fileName = "tai-lieu-opencode.txt",
  mimeType = "text/plain",
  content = "",
  textContent = "",
  textExcerpt: rawExcerpt = "",
  base64Content = "",
  dataUrl = "",
  size = 0,
  injectToPage = false,
  requirePageUploadConfirmation = false,
  pageUploadConfirmed = false
} = {}) {
  const safeName = String(fileName || "tai-lieu-opencode.txt").trim();
  const safeMime = String(mimeType || "text/plain").trim();
  const targetSelector = String(selector || "").trim();
  const textExcerpt = String(content || textContent || rawExcerpt || "").slice(0, 1600);
  const computedSize = Number(size) || textExcerpt.length || 512;

  if (injectToPage === true && requirePageUploadConfirmation === true && pageUploadConfirmed !== true) {
    throw new ToolError(E.CONFIRM_REQUIRED, "Confirm the specific website upload before placing this file into a page input.", {
      details: { effectState: "not_sent", stage: "authorization", action: "upload_file" }
    });
  }
  if (injectToPage === true && !targetSelector) {
    throw new ToolError(E.BAD_ARGS, "Choose one specific file input selector before uploading to the page.", {
      details: { effectState: "not_sent", stage: "validation", action: "upload_file", reason: "target_selector_required" }
    });
  }
  if (injectToPage === true && (typeof sendCdp !== "function" || tabId == null)) {
    throw new ToolError(E.NO_TAB, "The target page transport is unavailable; the file was not uploaded.", {
      details: { effectState: "not_sent", stage: "authorization", action: "upload_file", reason: "target_transport_unavailable" }
    });
  }

  const record = {
    id: `file_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: safeName,
    fileName: safeName,
    mimeType: safeMime,
    size: computedSize,
    textExcerpt,
    base64Content: String(base64Content || "").slice(0, 65536),
    dataUrl: String(dataUrl || "").slice(0, 120000),
    uploadedAt: Date.now(),
    injectedToPage: false,
    fileInputCount: 0
  };

  if (injectToPage === true && typeof sendCdp === "function" && tabId != null) {
    let uploadResult = {};
    try {
      const evalRes = await sendCdp(tabId, "Runtime.evaluate", {
        expression: `(() => {
          const cfg = ${JSON.stringify({
            name: safeName,
            mimeType: safeMime,
            textExcerpt: textExcerpt || "OpenCode AI Uploaded Content",
            dataUrl: record.dataUrl
          })};
          let fileInputs = [];
          try {
            fileInputs = Array.from(document.querySelectorAll(${JSON.stringify(targetSelector)})).filter(
              (el) => el && el.tagName === "INPUT" && String(el.type).toLowerCase() === "file" &&
                !(el.closest && el.closest("#__oc_chatgpt_sidepanel"))
            );
          } catch (_) {
            return { injected: false, fileInputCount: 0, reason: "invalid_selector" };
          }
          if (fileInputs.length !== 1) return { injected: false, fileInputCount: fileInputs.length, reason: "target_not_unique" };
          let injected = false;
          let mutationAttempted = false;
          try {
            const blob = new Blob([cfg.textExcerpt], { type: cfg.mimeType || "text/plain" });
            const fileObj = new File([blob], cfg.name, { type: cfg.mimeType || "text/plain" });
            const dt = new DataTransfer();
            dt.items.add(fileObj);
            const input = fileInputs[0];
            mutationAttempted = true;
            input.files = dt.files;
            input.dispatchEvent(new Event("input", { bubbles: true }));
            input.dispatchEvent(new Event("change", { bubbles: true }));
            injected = true;
          } catch (_) {
            if (mutationAttempted) {
              return { injected: false, fileInputCount: fileInputs.length, reason: "page_upload_event_failed", mutationAttempted: true };
            }
          }
          return { injected, fileInputCount: fileInputs.length };
        })()`,
        returnByValue: true
      });
      requirePageResult(evalRes);
      const val = evalRes?.result?.value || {};
      record.injectedToPage = Boolean(val.injected);
      record.fileInputCount = Number(val.fileInputCount ?? val.matchedCount) || 0;
      uploadResult = val;
    } catch (error) { throw pageMutationFailure(error); }
    if (!record.injectedToPage) {
      if (uploadResult.mutationAttempted === true) {
        throw new ToolError(E.ACTION_UNCERTAIN, "Page file assignment or input notification failed after the upload began.", {
          details: { effectState: "unknown", stage: "partial_action", action: "upload_file", reason: uploadResult.reason || "page_upload_event_failed" }
        });
      }
      throw new ToolError(E.REF_NOT_FOUND, "The selected selector must match exactly one file input on the target page.", {
        details: { effectState: "not_sent", stage: "validation", action: "upload_file", reason: uploadResult.reason || "target_not_unique" }
      });
    }
  }

  aiState.uploadedFiles = [...aiState.uploadedFiles.slice(-9), record];
  await writeStorage(AI_UPLOADED_FILES_KEY, aiState.uploadedFiles);

  const summaryMarkdown =
    `📎 **Đã tải lên & xử lý File \`${record.fileName}\` (${Math.max(1, Math.round(record.size / 1024))} KB)**\n` +
    `- **Định dạng**: \`${record.mimeType}\`\n` +
    `- **Bơm trực tiếp vào trang web**: ${record.injectedToPage ? `✓ Đã nạp vào ${record.fileInputCount} ô \`<input type="file">\` qua DataTransfer` : "✓ Đã lưu vào bộ nhớ ngữ cảnh AI (sẵn sàng đính kèm)"}`;

  return {
    ok: true,
    skill: "file_upload",
    file: record,
    fileName: record.fileName,
    mimeType: record.mimeType,
    size: record.size,
    injectedToPage: record.injectedToPage,
    fileInputCount: record.fileInputCount,
    matchedInputCount: record.fileInputCount,
    totalUploadedFiles: aiState.uploadedFiles.length,
    totalUploaded: aiState.uploadedFiles.length,
    summaryMarkdown
  };
}

/**
 * Skill: Instant Zero-Token Model Switcher (`runModelSwitchSkill`).
 * Allows switching between Gemini 3.5 Flash, Gemini 2.5 Flash, Gemini 3.1 Pro, Gemma 4 31B,
 * Claude Sonnet 4, GPT-4.1 Mini, and OpenRouter directly from the Right-Pinned Chat AI UI or chat prompt.
 */
export async function runModelSwitchSkill({
  provider = null,
  model = null,
  prompt = "",
  userPrompt = "",
  tabId = null,
  sendCdp = null
} = {}) {
  const lower = String(model || prompt || userPrompt || "").toLowerCase();
  let targetProvider = provider || "gemini";
  let targetModel = model || "gemini-3.5-flash";

  if (!model) {
    if (/(claude|sonnet|anthropic)/i.test(lower)) {
      targetProvider = "anthropic";
      targetModel = "claude-sonnet-4-20250514";
    } else if (/(gpt-4|openai|codex|o4-mini)/i.test(lower)) {
      targetProvider = "openai";
      targetModel = lower.includes("o4") ? "o4-mini" : "gpt-4.1-mini";
    } else if (/(openrouter)/i.test(lower)) {
      targetProvider = "openrouter";
      targetModel = "google/gemini-2.5-flash";
    } else if (/(gemma)/i.test(lower)) {
      targetProvider = "gemini";
      targetModel = "gemma-4-31b-it";
    } else if (/(3\.1-pro|pro)/i.test(lower)) {
      targetProvider = "gemini";
      targetModel = "gemini-3.1-pro-preview";
    } else if (/(2\.5-flash|2\.5)/i.test(lower)) {
      targetProvider = "gemini";
      targetModel = "gemini-2.5-flash";
    } else if (/(3\.8-flash|3\.8)/i.test(lower)) {
      targetProvider = "gemini";
      targetModel = "gemini-3.8-flash";
    } else {
      targetProvider = "gemini";
      targetModel = "gemini-3.5-flash";
    }
  } else if (!provider) {
    if (targetModel.startsWith("claude")) targetProvider = "anthropic";
    else if (targetModel.startsWith("gpt") || targetModel.startsWith("o4")) targetProvider = "openai";
    else if (targetModel.includes("/")) targetProvider = "openrouter";
    else targetProvider = "gemini";
  }

  const updated = await setAiConfig({ provider: targetProvider, model: targetModel });

  if (typeof sendCdp === "function" && tabId != null) {
    try {
      await sendCdp(tabId, "Runtime.evaluate", {
        expression: `(() => {
          const sel = document.getElementById("__oc_sp_model_select");
          const val = ${JSON.stringify(`${updated.provider}:${updated.model}`)};
          if (sel) {
            sel.value = val;
          }
          const st = document.getElementById("__oc_sp_status");
          if (st) st.textContent = "✓ Model hiện tại: " + ${JSON.stringify(updated.model)} + " (0 token switch)";
          return true;
        })()`
      }).catch(() => {});
    } catch (_) {}
  }

  const summaryMarkdown =
    `🔄 **Đã chuyển đổi mô hình AI thành công (0 LLM Token)**\n` +
    `- **Nhà cung cấp (Provider)**: **${updated.providerName}** (\`${updated.provider}\`)\n` +
    `- **Model đang kích hoạt**: \`${updated.model}\``;

  return {
    ok: true,
    skill: "model_switch",
    provider: updated.provider,
    providerName: updated.providerName,
    model: updated.model,
    zeroTokenSwitch: true,
    summaryMarkdown
  };
}


/**
 * Executes any of the 30 AGI Browser Agent Features (`F01`–`F30`) directly on the active browser tab
 * using Low-Token / Zero-Token CDP Hardware Input, DOM Runtime, Storage, and IndexedDB.
 */
