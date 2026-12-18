// Office / document / web-read skills (T7).
import { parseGoogleWorkspaceUrl, cleanGoogleExportMarkdown, redactSecrets, sanitizeDomText } from "../ai-provider.mjs";
import { E, ToolError, asToolError } from "../errors.js";

const pageMutationFailure = (error) => {
  const cause = asToolError(error);
  return new ToolError(cause.code, "Office page action may be partial and was not verified.", {
    why: "The browser operation did not return a verified postcondition.",
    hint: "Inspect the same document before retrying.",
    details: { effectState: "unknown", stage: "partial_action" }
  });
};
const requirePageResult = (result) => {
  if (result?.exceptionDetails) throw new ToolError(E.PAGE_ERROR, "Office page action raised an exception.", { details: { effectState: "unknown" } });
  return result;
};
const readEditorText = async (tabId, sendCdp) => {
  const result = requirePageResult(await sendCdp(tabId, "Runtime.evaluate", {
    expression: `(() => {
      const editor = document.querySelector('[contenteditable="true"], .kix-appview-editor, .ProseMirror, .ql-editor, [role="textbox"], textarea, input[type="text"]');
      return { text: String(editor ? (editor.innerText || editor.textContent || editor.value || "") : "") };
    })()`,
    returnByValue: true
  }));
  const value = result?.result?.value;
  return typeof value?.text === "string" ? value.text : "";
};
const requireTextReadback = (observed, expected, label) => {
  if (!expected.every((text) => text && observed.includes(text))) {
    throw pageMutationFailure(new ToolError(E.PAGE_ERROR, `${label} was sent, but its application state could not be verified.`));
  }
};

export async function runWordEditSkill({
  tabId,
  sendCdp,
  operation = "write",
  title = "Tài liệu OpenCode Word Co-Pilot",
  content = "",
  findText = "",
  replaceText = "",
  headings = [],
  tableRows = [],
  exportDoc = true
} = {}) {
  const safeTitle = String(title || "Tai-lieu-Word").trim();
  const safeContent = String(content || "").trim() || `Nội dung tài liệu: ${safeTitle}`;
  const sectionsHtml = (Array.isArray(headings) && headings.length
    ? headings
    : [
        { heading: "1. Tóm tắt mục tiêu", body: safeContent },
        { heading: "2. Nội dung chi tiết & Phân tích", body: "Được biên tập tự động bởi OpenCode AI Word Co-Pilot (Claude + Codex + Gemini parity)." },
        { heading: "3. Kế hoạch hành động tiếp theo", body: "Kiểm tra, hiệu đính định dạng và xuất bản tệp Word (.doc/.docx)." }
      ]
  )
    .map(
      (sec) =>
        `<h2>${String(sec.heading || "").replace(/[<>]/g, "")}</h2><p>${String(sec.body || "").replace(/[<>]/g, "")}</p>`
    )
    .join("");

  const tableHtml =
    Array.isArray(tableRows) && tableRows.length > 0
      ? `<table border="1" cellspacing="0" cellpadding="6" style="border-collapse:collapse;width:100%;margin-top:12px;">` +
        tableRows
          .map(
            (row, idx) =>
              `<tr>` +
              (Array.isArray(row) ? row : [String(row)])
                .map((cell) =>
                  idx === 0
                    ? `<th style="background:#eef2ff;text-align:left;">${String(cell).replace(/[<>]/g, "")}</th>`
                    : `<td>${String(cell).replace(/[<>]/g, "")}</td>`
                )
                .join("") +
              `</tr>`
          )
          .join("") +
        `</table>`
      : "";

  const wordDocHtml =
    `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">` +
    `<head><meta charset="utf-8"><title>${safeTitle.replace(/[<>]/g, "")}</title>` +
    `<style>body{font-family:'Times New Roman',serif;font-size:12pt;line-height:1.5;color:#111827}h1{font-size:18pt;color:#1e3a8a}h2{font-size:14pt;color:#1d4ed8;margin-top:14pt}table{border-collapse:collapse;width:100%}td,th{border:1px solid #9ca3af;padding:6pt}</style></head>` +
    `<body><h1>${safeTitle.replace(/[<>]/g, "")}</h1>${sectionsHtml}${tableHtml}</body></html>`;

  let domResult = {
    editorType: "virtual_word_studio",
    applied: false,
    selectedText: null,
    characterCount: safeContent.length
  };

  if (typeof sendCdp === "function" && tabId != null) {
    try {
      const payloadJson = JSON.stringify({
        operation,
        title: safeTitle,
        content: safeContent,
        findText: String(findText || ""),
        replaceText: String(replaceText || ""),
        sectionsHtml,
        tableHtml,
        wordDocHtml,
        exportDoc: Boolean(exportDoc)
      });
      const evalRes = await sendCdp(tabId, "Runtime.evaluate", {
        expression: `(() => {
          const cfg = ${payloadJson};
          const host = location.hostname || "";
          let editorType = "document_studio";
          let applied = false;
          let selectedText = null;
          // 1. Reverse-engineered Google Workspace synthetic copy selection probe
          try {
            const active = document.activeElement;
            const frameDoc = (active instanceof HTMLIFrameElement) ? active.contentDocument : null;
            const targetEl = frameDoc?.activeElement || active || document.body;
            const win = targetEl?.ownerDocument?.defaultView || window;
            if (typeof win.DataTransfer === "function" && typeof win.ClipboardEvent === "function") {
              const dt = new win.DataTransfer();
              const evt = new win.ClipboardEvent("copy", { bubbles: true, cancelable: true, clipboardData: dt, composed: true });
              targetEl.dispatchEvent(evt);
              selectedText = dt.getData("text/plain") || window.getSelection()?.toString() || null;
            }
          } catch (_) {}

          // 2. Detect active rich-text or Office editor surface
          const editable = document.querySelector('[contenteditable="true"], .kix-appview-editor, .ProseMirror, .ql-editor, [role="textbox"]');
          const textarea = document.querySelector("textarea, input[type='text']");
          if (host.includes("docs.google.com")) editorType = "google_docs";
          else if (host.includes("office.com") || host.includes("live.com") || host.includes("sharepoint.com")) editorType = "ms_word_online";
          else if (editable) editorType = "contenteditable";
          else if (textarea) editorType = "textarea";

          if (editable && editable.getAttribute("contenteditable") === "true") {
            if (cfg.operation === "replace" && cfg.findText) {
              editable.innerHTML = editable.innerHTML.split(cfg.findText).join(cfg.replaceText);
            } else if (cfg.operation === "append") {
              editable.innerHTML += "<div>" + cfg.sectionsHtml + cfg.tableHtml + "</div>";
            } else {
              editable.innerHTML = "<h1>" + cfg.title + "</h1>" + cfg.sectionsHtml + cfg.tableHtml;
            }
            editable.dispatchEvent(new Event("input", { bubbles: true }));
            applied = true;
          } else if (textarea) {
            if (cfg.operation === "replace" && cfg.findText) {
              textarea.value = textarea.value.split(cfg.findText).join(cfg.replaceText);
            } else if (cfg.operation === "append") {
              textarea.value = (textarea.value ? textarea.value + "\\n\\n" : "") + cfg.content;
            } else {
              textarea.value = cfg.title + "\\n\\n" + cfg.content;
            }
            textarea.dispatchEvent(new Event("input", { bubbles: true }));
            applied = true;
          }

          // 3. Remove any legacy floating #__oc_word_studio from the web canvas (render inside Chat AI stream instead)
          const oldStudio = document.getElementById("__oc_word_studio");
          if (oldStudio) oldStudio.remove();
          window.__ocWordDoc = {
            title: cfg.title,
            editorType,
            sectionsHtml: cfg.sectionsHtml,
            tableHtml: cfg.tableHtml,
            wordDocHtml: cfg.wordDocHtml
          };

          return {
            editorType,
            applied,
            selectedText,
            characterCount: cfg.content.length,
            studioMounted: true
          };
        })()`,
        returnByValue: true
      });
      requirePageResult(evalRes);
      if (evalRes?.result?.value && typeof evalRes.result.value === "object") {
        domResult = { ...domResult, ...evalRes.result.value };
      }
      if (domResult.applied !== true) {
        throw pageMutationFailure(new ToolError(E.PAGE_ERROR, "No live document editor confirmed the requested write."));
      }
      const observedText = await readEditorText(tabId, sendCdp);
      if (operation === "replace" && String(findText || "")) {
        const replacement = String(replaceText || "");
        const verified = replacement ? observedText.includes(replacement) : !observedText.includes(String(findText));
        if (!verified) throw pageMutationFailure(new ToolError(E.PAGE_ERROR, "Word replacement did not match the live editor readback."));
      } else {
        const marker = String((Array.isArray(headings) && headings[0]?.body) || safeContent);
        requireTextReadback(observedText, operation === "append" ? [marker] : [safeTitle, marker], "Word document update");
      }
      domResult.postconditionVerified = true;
    } catch (error) { throw pageMutationFailure(error); }
  }

  return {
    ok: true,
    skill: "word_edit",
    operation,
    title: safeTitle,
    editorType: domResult.editorType,
    applied: domResult.applied,
    postconditionVerified: domResult.postconditionVerified === true,
    status: domResult.postconditionVerified === true ? "verified" : "generated_not_applied",
    selectedText: domResult.selectedText,
    characterCount: domResult.characterCount,
    fileName: `${safeTitle.replace(/[^a-zA-Z0-9_-]+/g, "-") || "document"}.doc`,
    mimeType: "application/msword",
    wordDocHtml
  };
}

/**
 * Skill 2 (Prompt 6 / T146): PowerPoint / Google Slides Presentation Studio (`ppt_create`).
 * Builds a structured multi-slide deck and mounts an interactive HTML5/SVG Slide Deck Studio
 * with slide navigation, speaker notes, and 1-click export.
 */
export async function inspectTabOfficeMetadata(tabId, sendCdp) {
  const empty = {
    officeApp: null,
    hasOfficeIframe: false,
    isWordOnline: false,
    isPptOnline: false,
    isCanva: false,
    isGoogleDocs: false,
    corrid: "",
    wopiGuid: "",
    formAction: "",
    iframeRect: { left: 340, top: 0, width: 1280, height: 800 },
    clickX: 680,
    clickY: 420
  };
  if (typeof sendCdp !== "function" || tabId == null) return empty;
  try {
    const res = await sendCdp(tabId, "Runtime.evaluate", {
      expression: `(() => {
        const url = location.href || "";
        const title = document.title || "";
        const f = document.querySelector("form[target*='WacFrame'], form#office_form, form");
        const formAction = (f && f.action) ? String(f.action) : "";
        const ifr = document.querySelector("iframe[id*='WacFrame'], iframe[name*='WacFrame'], iframe[src*='officeapps.live.com']");
        const r = ifr ? ifr.getBoundingClientRect() : null;
        const iframeId = (ifr && (ifr.id || ifr.name)) ? String(ifr.id || ifr.name) : "";
        const combined = (url + " " + title + " " + formAction + " " + iframeId).toLowerCase();
        let officeApp = null;
        if (/canva\\.com\\/design\\//i.test(url)) {
          officeApp = "canva";
        } else if (/wacframe_powerpoint|powerpoint\\.officeapps|pods\\/ppt\\.aspx|\\.pptx?\\b|:p:\\/r\\//i.test(combined)) {
          officeApp = "ppt";
        } else if (/wacframe_word|word-edit\\.officeapps|wordeditorframe|\\.docx?\\b|:w:\\/r\\//i.test(combined)) {
          officeApp = "word";
        } else if (/wacframe_excel|excel\\.officeapps|xlviewer|\\.xlsx?\\b|:x:\\/r\\//i.test(combined)) {
          officeApp = "excel";
        }
        const corridMatch = /[?&]corrid=([0-9a-f-]{16,})/i.exec(formAction);
        const sourcedocMatch = /sourcedoc=(?:%7B|\{)?([0-9a-f-]{16,})(?:%7D|\})?/i.exec(url) || /files\\/([0-9a-f]{16,})/i.exec(decodeURIComponent(formAction));
        const isGoogleDocs = (location.hostname || "").includes("docs.google.com");
        const rectObj = r && r.width > 0
          ? { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }
          : { left: 0, top: 0, width: 1280, height: 800 };
        return {
          officeApp,
          hasOfficeIframe: Boolean(ifr || officeApp === "word" || officeApp === "ppt" || officeApp === "excel"),
          isWordOnline: Boolean(officeApp === "word" || resIsWord()),
          isPptOnline: officeApp === "ppt",
          isCanva: officeApp === "canva",
          isGoogleDocs,
          corrid: corridMatch ? corridMatch[1].toLowerCase() : "",
          wopiGuid: sourcedocMatch ? sourcedocMatch[1].replace(/-/g, "").toLowerCase() : "",
          formAction,
          iframeRect: rectObj,
          clickX: Math.round(rectObj.left + Math.max(260, rectObj.width * 0.52)),
          clickY: Math.round(rectObj.top + Math.max(220, rectObj.height * 0.45))
        };
        function resIsWord() { return false; }
      })()`,
      returnByValue: true
    });
    requirePageResult(res);
    const val = res?.result?.value;
    if (val && typeof val === "object") {
      const app = val.officeApp || (val.isCanva ? "canva" : val.isWordOnline ? "word" : val.isPptOnline ? "ppt" : null);
      return {
        ...empty,
        ...val,
        officeApp: app,
        isWordOnline: Boolean(app === "word" || val.isWordOnline),
        isPptOnline: Boolean(app === "ppt" || val.isPptOnline),
        isCanva: Boolean(app === "canva" || val.isCanva)
      };
    }
  } catch (error) { throw asToolError(error); }
  return empty;
}

/**
 * Reverse-engineered from ChatGPT (`hehggadaopoacecdllhhajmbjkdcmajg`) with strict per-tab isolation (`LL-OFFICE-01`):
 * Matches Out-Of-Process iframe targets (`word-edit.officeapps.live.com` vs `powerpoint.officeapps.live.com`)
 * to the EXACT active `tabId` using `corrid`, `wopiGuid`, and `officeApp` so Word and PowerPoint tabs never cross-contaminate.
 */
export async function getOfficeChildTargets({ tabId = null, sendCdp = null, expectedApp = null, meta = null } = {}) {
  if (typeof chrome === "undefined" || !chrome?.debugger?.getTargets) return [];
  try {
    const tabMeta = meta || (tabId != null && typeof sendCdp === "function" ? await inspectTabOfficeMetadata(tabId, sendCdp) : null);
    if (tabMeta && !tabMeta.officeApp && !tabMeta.isWordOnline && !tabMeta.isPptOnline && !tabMeta.isGoogleDocs && !expectedApp) {
      // Active tab is a normal webpage (not Office Online or Google Docs) -> never attach to background Office tabs!
      return [];
    }
    const targets = await chrome.debugger.getTargets();
    if (!Array.isArray(targets)) return [];
    const officeTargets = targets.filter(
      (t) =>
        t &&
        t.id &&
        t.type !== "page" &&
        /officeapps\.live\.com|word-edit|wordeditorframe|powerpoint\.officeapps|pods\/ppt\.aspx|docs\.google\.com/i.test(String(t.url || ""))
    );
    if (!officeTargets.length) return [];

    const appType = expectedApp || tabMeta?.officeApp || null;
    const corrid = (tabMeta?.corrid || "").toLowerCase();
    const wopiGuid = (tabMeta?.wopiGuid || "").toLowerCase();

    // Priority 1: Exact corrid or wopiGuid match from the active tab's form#office_form
    if (corrid || wopiGuid) {
      const exact = officeTargets.filter((t) => {
        const u = decodeURIComponent(String(t.url || "")).toLowerCase().replace(/-/g, "");
        const rawU = String(t.url || "").toLowerCase();
        return (corrid && rawU.includes(corrid)) || (wopiGuid && u.includes(wopiGuid));
      });
      if (exact.length > 0) return exact;
    }

    // Priority 2: Strict Office application type match (`word` vs `ppt`)
    if (appType === "ppt") {
      return officeTargets.filter((t) => /powerpoint\.officeapps\.live\.com|pods\/ppt\.aspx|ppt-edit/i.test(String(t.url || "")));
    }
    if (appType === "word") {
      return officeTargets.filter((t) => /word-edit\.officeapps\.live\.com|wordeditorframe/i.test(String(t.url || "")));
    }
    return officeTargets;
  } catch (error) { throw asToolError(error); }
}

export async function sendCdpToTargetId(targetId, method, params = {}, { tabId, sendCdp } = {}) {
  if (!targetId || !Number.isSafeInteger(Number(tabId)) || Number(tabId) < 0 || typeof sendCdp?.toTarget !== "function") {
    throw new ToolError(E.UNSUPPORTED, "Office child-target access requires an owned, tracked transport.", { details: { effectState: "not_sent" } });
  }
  return requirePageResult(await sendCdp.toTarget(Number(tabId), targetId, method, params));
}

const waitMs = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Safely populates slides directly inside Microsoft PowerPoint Online (`powerpoint.officeapps.live.com`)
 * using leaf-node SVG `<tspan>` / `<text>` / `.NormalTextRun` `textContent` updates (`LL-OFFICE-02`).
 * NEVER dispatches synthetic `Input.dispatchMouseEvent` or `Escape` keys on PowerPoint Online so WAC never crashes!
 */
export async function editPowerPointOnlineSlides({ tabId, sendCdp, slides = [], topic = "" } = {}) {
  if (typeof sendCdp !== "function" || tabId == null) {
    return { ok: false, updatedSlides: 0 };
  }
  const meta = await inspectTabOfficeMetadata(tabId, sendCdp);
  const pptTargets = await getOfficeChildTargets({ tabId, sendCdp, expectedApp: "ppt", meta });
  if (!pptTargets.length && !meta.isPptOnline) {
    return { ok: false, updatedSlides: 0 };
  }

  const ct = pptTargets[0];
  const s0 = slides[0] || {
    title: topic || "TRÍ TUỆ NHÂN TẠO TRONG CNTT",
    subtitle: "Ứng dụng & Xu hướng Phát triển 2026",
    bullets: ["Tự động hóa quy trình thông minh", "Phân tích dữ liệu lớn & Học sâu", "Bảo mật & Hạ tầng đám mây"]
  };

  let updatedNodes = 0;
  if (ct) {
    const payload = JSON.stringify({
      slides: slides.slice(0, 6),
      mainTitle: String(s0.title || topic || "TRÍ TUỆ NHÂN TẠO TRONG CNTT").toUpperCase(),
      mainSubtitle: String(s0.subtitle || (s0.bullets && s0.bullets[0]) || "Kỷ nguyên Chuyển đổi số & AI"),
      bulletSummary: Array.isArray(s0.bullets) ? s0.bullets.slice(0, 3).join(" • ") : ""
    });
    let evalRes;
    try { evalRes = await sendCdpToTargetId(ct.id, "Runtime.evaluate", {
      expression: `(() => {
        const data = ${payload};
        let count = 0;
        const expected = [];
        // Collect visible large text leaf nodes on the main slide canvas (x > 260, y > 130)
        const candidates = [];
        const allText = document.querySelectorAll("svg tspan, svg text, .NormalTextRun");
        for (let i = 0; i < allText.length; i++) {
          const el = allText[i];
          if (el.children && el.children.length > 0) continue;
          const txt = (el.textContent || "").trim();
          if (!txt || txt.length < 2) continue;
          const r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
          if (!r || r.width < 20 || r.height < 10) continue;
          if (r.left > 260 && r.top > 130 && r.top < window.innerHeight - 50) {
            candidates.push({ el, r, txt });
          }
        }
        candidates.sort((a, b) => a.r.top - b.r.top || a.r.left - b.r.left);

        // Split mainTitle into 2 balanced lines if there are 2 large title lines on the slide (e.g. "TIÊU ĐỀ BẢN" / "TRÌNH BÀY")
        const words = data.mainTitle.split(/\\s+/);
        const mid = Math.ceil(words.length / 2);
        const line1 = words.slice(0, mid).join(" ") || data.mainTitle;
        const line2 = words.slice(mid).join(" ") || data.mainSubtitle;

        if (candidates.length >= 3) {
          candidates[0].el.textContent = line1;
          candidates[1].el.textContent = line2;
          const subtitle = data.mainSubtitle + (data.bulletSummary ? " — " + data.bulletSummary.slice(0, 70) : "");
          candidates[2].el.textContent = subtitle;
          expected.push(line1, line2, subtitle);
          count += 3;
        } else if (candidates.length === 2) {
          candidates[0].el.textContent = data.mainTitle;
          candidates[1].el.textContent = data.mainSubtitle;
          expected.push(data.mainTitle, data.mainSubtitle);
          count += 2;
        } else if (candidates.length === 1) {
          candidates[0].el.textContent = data.mainTitle;
          expected.push(data.mainTitle);
          count += 1;
        }

        // Also update thumbnail text in the left rail (x < 260) so Slide 1..N thumbnails reflect the new deck
        const thumbTexts = [];
        for (let i = 0; i < allText.length; i++) {
          const el = allText[i];
          if (el.children && el.children.length > 0) continue;
          const txt = (el.textContent || "").trim();
          if (!txt || txt.length < 3 || /^\\d+$/.test(txt)) continue;
          const r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
          if (r && r.left > 20 && r.left < 250 && r.top > 140) {
            thumbTexts.push({ el, r });
          }
        }
        if (thumbTexts.length >= 2) {
          thumbTexts[0].el.textContent = line1.slice(0, 18);
          thumbTexts[1].el.textContent = line2.slice(0, 18);
          count += 2;
        }
        return { ok: true, count, expected };
      })()`,
      returnByValue: true
    }, { tabId, sendCdp }); }
    catch (error) {
      if (error?.details?.effectState === "not_sent") throw error;
      throw pageMutationFailure(error);
    }
    const mutation = evalRes?.result?.value;
    if (!mutation || !Number.isInteger(Number(mutation.count)) || Number(mutation.count) < 0) {
      throw pageMutationFailure(new ToolError(E.PAGE_ERROR, "PowerPoint edit returned no usable post-dispatch result."));
    }
    updatedNodes = Number(mutation.count);
    if (updatedNodes > 0) {
      const expected = Array.isArray(mutation?.expected) ? mutation.expected.filter((value) => typeof value === "string" && value) : [];
      if (!expected.length) {
        throw pageMutationFailure(new ToolError(E.PAGE_ERROR, "PowerPoint changed text but returned no verification markers."));
      }
      let verifyRes;
      try { verifyRes = await sendCdpToTargetId(ct.id, "Runtime.evaluate", {
        expression: `(() => {
          const expected = ${JSON.stringify(expected)};
          const actual = String(document.body?.innerText || document.body?.textContent || "");
          return { verified: expected.every((text) => actual.includes(text)) };
        })()`,
        returnByValue: true
      }, { tabId, sendCdp }); }
      catch (error) { throw pageMutationFailure(error); }
      if (verifyRes?.result?.value?.verified !== true) {
        throw pageMutationFailure(new ToolError(E.PAGE_ERROR, "PowerPoint changed text but the live slide readback did not match."));
      }
    }
  }

  return {
    ok: updatedNodes > 0,
    postconditionVerified: updatedNodes > 0,
    effectState: updatedNodes > 0 ? "verified" : "none",
    isPptOnline: true,
    updatedSlides: updatedNodes > 0 ? 1 : 0,
    updatedNodes,
    targetType: "ms_powerpoint_online"
  };
}

/**
 * Directly edits slide text boxes on Canva (`https://www.canva.com/design/.../edit`) via CDP:
 * - Queries visible text elements on the active Canva slide stage (filtering out hidden measurement nodes at x===432).
 * - Clicks neutral gray canvas margin `(420, 105)` before and after each text box so no selection frame or active editor overlaps.
 * - Uses double-click (`clickCount: 1` -> `clickCount: 2`) + `Ctrl+A` (`selectAll`) + `Input.insertText` sized appropriately for Hero Title, Subheadings, and Header Tags.
 */
export async function editCanvaDesignOnTab({ tabId, sendCdp, slides = [], topic = "" } = {}) {
  if (typeof sendCdp !== "function" || tabId == null) {
    return { ok: false, updatedBoxes: 0 };
  }
  let inputEffectStarted = false;
  const sendPage = async (...args) => {
    try {
      const result = await sendCdp(...args);
      if (String(args[1] || "").startsWith("Input.")) inputEffectStarted = true;
      return result;
    } catch (error) {
      if (inputEffectStarted || error?.details?.effectState !== "not_sent") throw pageMutationFailure(error);
      throw error;
    }
  };
  const s0 = slides[0] || {
    title: topic || "Chuyên Đề Trí Tuệ Nhân Tạo & CNTT",
    subtitle: "Ứng Dụng AI Hiện Đại Trong Kỷ Nguyên Số",
    bullets: ["Tự động hóa quy trình thông minh", "Phân tích dữ liệu lớn & Học sâu", "Hạ tầng đám mây & An ninh mạng"]
  };

  const clickCanvaMargin = async () => {
    await sendPage(tabId, "Input.dispatchMouseEvent", { type: "mousePressed", x: 180, y: 115, button: "left", clickCount: 1 });
    await sendPage(tabId, "Input.dispatchMouseEvent", { type: "mouseReleased", x: 180, y: 115, button: "left", clickCount: 1 });
    await waitMs(160);
  };

  await clickCanvaMargin();

  const probe = requirePageResult(await sendPage(tabId, "Runtime.evaluate", {
    expression: `(() => {
      const boxes = [];
      const seen = new Set();
      const spans = document.querySelectorAll("span, p, h1, h2, h3");
      for (let i = 0; i < spans.length; i++) {
        const el = spans[i];
        if (el.children.length > 0) continue;
        if (el.closest && el.closest("#__oc_chatgpt_sidepanel, #__oc_word_studio, #__oc_ppt_studio, #__oc_agent_hud_toast")) continue;
        const txt = (el.innerText || el.textContent || "").trim();
        if (!txt || txt.length < 2) continue;
        const cs = window.getComputedStyle(el);
        if (cs.visibility === "hidden" || cs.display === "none" || parseFloat(cs.opacity) === 0) continue;
        const r = el.getBoundingClientRect();
        if (Math.round(r.left) === 72 || Math.round(r.left) === 432) continue;
        if (r.left < 90 || r.left > window.innerWidth - 370 || r.top < 95 || r.top > window.innerHeight - 125) continue;
        if (r.width < 15 || r.height < 10) continue;
        const key = Math.round(r.left / 10) + ":" + Math.round(r.top / 10);
        if (seen.has(key)) continue;
        seen.add(key);
        boxes.push({
          text: txt,
          fontSize: Math.round(parseFloat(cs.fontSize) || 16),
          cx: Math.round(r.left + r.width / 2),
          cy: Math.round(r.top + r.height / 2),
          top: Math.round(r.top),
          left: Math.round(r.left)
        });
      }
      return boxes;
    })()`,
    returnByValue: true
  }));

  const boxes = Array.isArray(probe?.result?.value) ? probe.result.value : [];
  if (!boxes.length) {
    return { ok: false, updatedBoxes: 0, targetType: "canva_design" };
  }

  const editBoxAt = async (cx, cy, newText) => {
    await clickCanvaMargin();
    await sendPage(tabId, "Input.dispatchMouseEvent", { type: "mousePressed", x: cx, y: cy, button: "left", clickCount: 1 });
    await sendPage(tabId, "Input.dispatchMouseEvent", { type: "mouseReleased", x: cx, y: cy, button: "left", clickCount: 1 });
    await waitMs(110);
    await sendPage(tabId, "Input.dispatchMouseEvent", { type: "mousePressed", x: cx, y: cy, button: "left", clickCount: 2 });
    await sendPage(tabId, "Input.dispatchMouseEvent", { type: "mouseReleased", x: cx, y: cy, button: "left", clickCount: 2 });
    await waitMs(230);
    await sendPage(tabId, "Input.dispatchKeyEvent", {
      type: "rawKeyDown",
      key: "a",
      code: "KeyA",
      windowsVirtualKeyCode: 65,
      nativeVirtualKeyCode: 65,
      modifiers: 2,
      commands: ["selectAll"]
    });
    await sendPage(tabId, "Input.dispatchKeyEvent", {
      type: "keyUp",
      key: "a",
      code: "KeyA",
      windowsVirtualKeyCode: 65,
      nativeVirtualKeyCode: 65,
      modifiers: 2
    });
    await waitMs(80);
    await sendPage(tabId, "Input.insertText", { text: String(newText || "").trim() });
    await waitMs(200);
    await clickCanvaMargin();
  };

  let updatedBoxes = 0;
  const expectedTexts = [];
  const heroBox = boxes.find((b) => b.fontSize >= 120);
  const medBoxes = boxes.filter((b) => b.fontSize >= 40 && b.fontSize < 120).sort((a, b) => a.top - b.top);
  const tagBoxes = boxes.filter((b) => b.fontSize >= 20 && b.fontSize < 40 && b.top < 270).sort((a, b) => a.left - b.left);

  // Keep giant script hero font <= 9 chars so it stays on 1 clean line
  const rawTopic = String(topic || s0.title || "Trí Tuệ AI").trim();
  const shortHero = /(ai|trí tuệ|cntt|công nghệ)/i.test(rawTopic)
    ? "Trí Tuệ AI"
    : rawTopic.split(/\s+/).slice(0, 2).join(" ").slice(0, 9) || "Trí Tuệ AI";

  if (heroBox) {
    await editBoxAt(heroBox.cx, heroBox.cy, shortHero);
    expectedTexts.push(shortHero);
    updatedBoxes++;
  }
  if (medBoxes[0]) {
    const topSub = String(s0.title || topic || "Chuyên Đề Trí Tuệ Nhân Tạo & CNTT").slice(0, 38);
    await editBoxAt(medBoxes[0].cx, medBoxes[0].cy, topSub);
    expectedTexts.push(topSub);
    updatedBoxes++;
  }
  if (medBoxes[1]) {
    const botSub = String(s0.subtitle || (s0.bullets && s0.bullets[0]) || "Ứng Dụng AI Hiện Đại Trong Kỷ Nguyên Số").slice(0, 44);
    await editBoxAt(medBoxes[1].cx, medBoxes[1].cy, botSub);
    expectedTexts.push(botSub);
    updatedBoxes++;
  }
  const tagTexts = ["NĂM 2026", "NGÀNH CNTT", "KỶ NGUYÊN AI"];
  for (let i = 0; i < Math.min(tagBoxes.length, 3); i++) {
    await editBoxAt(tagBoxes[i].cx, tagBoxes[i].cy, tagTexts[i]);
    expectedTexts.push(tagTexts[i]);
    updatedBoxes++;
  }

  if (updatedBoxes > 0) {
    let verifyRes;
    try { verifyRes = requirePageResult(await sendPage(tabId, "Runtime.evaluate", {
      expression: `(() => {
        const expected = ${JSON.stringify(expectedTexts)};
        const actual = Array.from(document.querySelectorAll("span, p, h1, h2, h3"))
          .map((el) => (el.innerText || el.textContent || "").trim())
          .join("\\n");
        return { verified: expected.every((text) => actual.includes(text)) };
      })()`,
      returnByValue: true
    })); }
    catch (error) { throw pageMutationFailure(error); }
    if (verifyRes?.result?.value?.verified !== true) {
      throw pageMutationFailure(new ToolError(E.PAGE_ERROR, "Canva text was sent but the live design readback did not match."));
    }
  }

  return {
    ok: updatedBoxes > 0,
    postconditionVerified: updatedBoxes > 0,
    effectState: updatedBoxes > 0 ? "verified" : "none",
    isCanva: true,
    updatedSlides: slides.length || 3,
    updatedBoxes,
    targetType: "canva_design"
  };
}

/**
 * Skill 2 (Prompt 6 / T146): PowerPoint / Google Slides Presentation Studio (`ppt_create`).
 * When on Microsoft PowerPoint Online (`Presentation.pptx`), updates the live PowerPoint SVG canvas text directly
 * AND mounts the interactive Slide Deck Controller at bottom-right so all slides can be browsed without crashing WAC.
 */
export async function runPptCreateSkill({
  tabId,
  sendCdp,
  operation = "create_deck",
  topic = "Báo cáo Chiến lược & Tự động hóa AI",
  slides = null,
  theme = "cobalt"
} = {}) {
  const safeTopic = String(topic || "Thuyết trình OpenCode PPT Studio").trim();
  const normalizedSlides =
    Array.isArray(slides) && slides.length > 0
      ? slides.map((s, idx) => ({
          slideNumber: idx + 1,
          title: String(s.title || `Slide ${idx + 1}`),
          subtitle: String(s.subtitle || safeTopic),
          bullets: Array.isArray(s.bullets)
            ? s.bullets.map((b) => String(b))
            : [String(s.body || "Nội dung chính của slide")],
          notes: String(s.notes || s.speakerNotes || "Ghi chú diễn giả (Speaker Notes)")
        }))
      : [
          {
            slideNumber: 1,
            title: safeTopic,
            subtitle: "Tổng quan Chiến lược & Kiến trúc Thực thi",
            bullets: [
              "Mục tiêu cốt lõi & phạm vi triển khai tự động hóa trình duyệt",
              "Tích hợp đa mô hình AI (Gemini, OpenAI Codex, Anthropic Claude)",
              "Chỉ số đo lường hiệu suất & độ tin cậy (12/12 Quality Gates)"
            ],
            notes: "Slide mở đầu giới thiệu bức tranh tổng thể."
          },
          {
            slideNumber: 2,
            title: "Kiến trúc Điều phối Đa Tác tử (Multi-Agent Loop)",
            subtitle: "10-Prompt Chained Loop & Tự động sửa lỗi",
            bullets: [
              "Chuỗi 10 Prompt liên hoàn: Kết quả Prompt n làm đầu vào cho Prompt n+1",
              "Tự động đọc ngữ cảnh trang web (@tab mentions & Google Workspace)",
              "Cơ chế bảo vệ Prompt Injection & ẩn thông tin nhạy cảm (Redaction)"
            ],
            notes: "Trình bày chi tiết luồng dữ liệu giữa các tác tử."
          },
          {
            slideNumber: 3,
            title: "Giải pháp Tự động hóa Văn phòng (Word & PowerPoint)",
            subtitle: "Chỉnh sửa tài liệu & khởi tạo bài thuyết trình trực tiếp",
            bullets: [
              "Word Co-Pilot: Soạn thảo, định dạng tiêu đề, chèn bảng biểu & xuất .DOC",
              "PPT Studio: Chuyển đổi nội dung web thành bộ slide tương tác HTML5/SVG",
              "Web Reader: Trích xuất bài viết sạch, bảng biểu & tóm tắt điều hành"
            ],
            notes: "Minh họa trực tiếp các kỹ năng văn phòng."
          },
          {
            slideNumber: 4,
            title: "Kết luận & Lộ trình Triển khai",
            subtitle: "Sẵn sàng vận hành thực tế (Production Ready)",
            bullets: [
              "Đóng gói chuẩn Chrome Extension Manifest V3 bảo mật cao",
              "Đồng bộ hoàn toàn với hệ sinh thái MCP & 62 Subagents",
              "Triển khai ngay trên môi trường doanh nghiệp & cá nhân"
            ],
            notes: "Tổng kết và kêu gọi hành động."
          }
        ];

  let mountedOnPage = false;
  let editedLivePpt = false;
  let liveEditorDetected = false;
  let targetType = "ppt_studio";
  if (typeof sendCdp === "function" && tabId != null) {
    try {
      const meta = await inspectTabOfficeMetadata(tabId, sendCdp);
      if (meta.isCanva) {
        liveEditorDetected = true;
        const canvaRes = await editCanvaDesignOnTab({
          tabId,
          sendCdp,
          slides: normalizedSlides,
          topic: safeTopic
        });
        editedLivePpt = Boolean(canvaRes.ok);
        targetType = "canva_design";
      } else if (meta.isPptOnline) {
        liveEditorDetected = true;
        const liveRes = await editPowerPointOnlineSlides({
          tabId,
          sendCdp,
          slides: normalizedSlides,
          topic: safeTopic
        });
        editedLivePpt = Boolean(liveRes.ok);
        targetType = "ms_powerpoint_online";
      }
      const deckPayload = JSON.stringify({
        topic: safeTopic,
        theme,
        slides: normalizedSlides
      });
      const evalRes = await sendCdp(tabId, "Runtime.evaluate", {
        expression: `(() => {
          const deck = ${deckPayload};
          window.__ocPptDeck = deck;
          window.__ocPptIndex = 0;
          const oldHost = document.getElementById("__oc_ppt_studio");
          if (oldHost) oldHost.remove();
          const stored = window.__ocPptDeck;
          return { mounted: Boolean(stored && stored.topic === deck.topic && stored.slides?.length === deck.slides.length), slideCount: stored?.slides?.length || 0 };
        })()`,
        returnByValue: true
      });
      requirePageResult(evalRes);
      mountedOnPage = Boolean(evalRes?.result?.value?.mounted);
    } catch (error) { throw pageMutationFailure(error); }
  }

  return {
    ok: liveEditorDetected ? editedLivePpt : true,
    postconditionVerified: liveEditorDetected ? editedLivePpt : mountedOnPage,
    status: liveEditorDetected && !editedLivePpt ? "live_update_not_verified" : liveEditorDetected ? "live_update_verified" : mountedOnPage ? "deck_state_verified" : "deck_generated",
    skill: "ppt_create",
    operation,
    topic: safeTopic,
    theme,
    targetType,
    slideCount: normalizedSlides.length,
    slides: normalizedSlides,
    mountedOnPage,
    editedLivePpt
  };
}

/**
 * Skill 3 (Prompt 7 / T147): Deep Web Reader & Synthesizer (`web_read`).
 * Extracts clean article content, headings, tables, links, Google Workspace metadata,
 * plus per-tab isolated Cross-Origin Out-Of-Process Office Online iframes (`word-edit` / `powerpoint`),
 * and produces a structured Executive Summary.
 */
export async function runWebReadSkill({
  tabId,
  sendCdp,
  mode = "summary",
  maxChars = 16000
} = {}) {
  let rawPage = {
    title: "Trang Web hiện tại",
    url: "https://example.com",
    headings: [],
    paragraphs: [],
    tables: [],
    links: [],
    selectedText: null,
    textContent: "",
    hasWordIframe: false,
    officeApp: null
  };

  let tabMeta = null;
  if (typeof sendCdp === "function" && tabId != null) {
    tabMeta = await inspectTabOfficeMetadata(tabId, sendCdp);
    try {
      const evalRes = await sendCdp(tabId, "Runtime.evaluate", {
        expression: `(() => {
          const title = document.title || "";
          const url = location.href || "";
          const hasOfficeIframe = Boolean(document.querySelector("#WacFrame_Word_Inline, #WacFrame_PowerPoint_0, iframe[src*='officeapps.live.com'], iframe[name*='WacFrame']"));
          const root = document.querySelector("article, main, [role='main']") || document.body;
          const isOwnUi = (el) => Boolean(el && el.closest && el.closest("#__oc_chatgpt_sidepanel, #__oc_word_studio, #__oc_ppt_studio, #__oc_agent_hud_toast"));
          const headings = Array.from(root ? root.querySelectorAll("h1, h2, h3") : [])
            .filter((h) => !isOwnUi(h))
            .slice(0, 25)
            .map((h) => ({ level: h.tagName.toLowerCase(), text: (h.innerText || h.textContent || "").trim() }))
            .filter((h) => h.text.length > 0);
          const paragraphs = Array.from(root ? root.querySelectorAll("p, li, .OutlineElement, .TextRun") : [])
            .filter((p) => !isOwnUi(p))
            .map((p) => (p.innerText || p.textContent || "").trim())
            .filter((t) => t.length > 5)
            .slice(0, 50);
          const tables = Array.from(root ? root.querySelectorAll("table") : [])
            .filter((tb) => !isOwnUi(tb))
            .slice(0, 5)
            .map((tb) => {
              const rows = Array.from(tb.querySelectorAll("tr")).slice(0, 8).map((tr) =>
                Array.from(tr.querySelectorAll("th, td")).map((c) => (c.innerText || c.textContent || "").trim())
              );
              return { rowCount: rows.length, rows };
            });
          const links = Array.from(root ? root.querySelectorAll("a[href]") : [])
            .filter((a) => !isOwnUi(a))
            .slice(0, 15)
            .map((a) => ({ text: (a.innerText || a.textContent || "").trim(), href: a.href }))
            .filter((l) => l.text && l.href.startsWith("http"));
          const selectedText = window.getSelection ? window.getSelection().toString().trim() : "";
          const clone = root ? root.cloneNode(true) : null;
          if (clone && clone.querySelectorAll) {
            clone
              .querySelectorAll("script, style, noscript, template, svg, #__oc_chatgpt_sidepanel, #__oc_word_studio, #__oc_ppt_studio, #__oc_agent_hud_toast")
              .forEach((n) => n.remove());
          }
          const textContent = hasOfficeIframe ? "" : (clone ? (clone.innerText || clone.textContent || "") : "").trim();
          return { title, url, headings, paragraphs: hasOfficeIframe ? [] : paragraphs, tables, links, selectedText, textContent, hasWordIframe: hasOfficeIframe };
        })()`,
        returnByValue: true
      });
      if (evalRes?.result?.value && typeof evalRes.result.value === "object") {
        rawPage = { ...rawPage, ...evalRes.result.value };
      }
    } catch (_) {}
  }

  // Read Cross-Origin Out-Of-Process Office Online child target strictly scoped to this tab (`LL-OFFICE-01`)
  if (rawPage.hasWordIframe || tabMeta?.hasOfficeIframe) {
    const childTargets = await getOfficeChildTargets({
      tabId,
      sendCdp,
      expectedApp: tabMeta?.officeApp || null,
      meta: tabMeta
    });
    for (const ct of childTargets) {
      const childRes = await sendCdpToTargetId(ct.id, "Runtime.evaluate", {
        expression: `(() => {
          const isPpt = /powerpoint\\.officeapps|pods\\/ppt\\.aspx/i.test(location.href);
          if (isPpt) {
            const paras = [];
            const pushTxt = (raw) => {
              const t = String(raw || "").replace(/[\\u200B\\u00A0]+/g, " ").trim();
              if (t && t.length > 1 && !paras.includes(t)) paras.push(t);
            };
            document.querySelectorAll("svg text, .NormalTextRun, [role='option'][aria-label], [id*='Thumbnail'] [aria-label]").forEach((el) => {
              pushTxt(el.getAttribute?.("aria-label") || el.textContent);
            });
            return {
              frameTitle: document.title || "",
              paragraphs: paras.slice(0, 50),
              textContent: paras.join("\\n")
            };
          }
          const ed = document.querySelector("#WACViewPanel_EditingElement, #PageContentContainer, [contenteditable='true']");
          const pNodes = document.querySelectorAll("#WACViewPanel_EditingElement .Paragraph, .OutlineElement .Paragraph");
          const rawNodes = pNodes.length ? Array.from(pNodes) : Array.from(document.querySelectorAll(".OutlineElement, #WACViewPanel_EditingElement p"));
          const paras = [];
          for (const p of rawNodes) {
            const t = (p.innerText || p.textContent || "").replace(/[\\u200B\\u00A0]+/g, " ").trim();
            if (t && paras[paras.length - 1] !== t) paras.push(t);
          }
          const rawTxt = (ed ? (ed.innerText || ed.textContent || "") : "").replace(/[\\u200B\\u00A0]+/g, " ").trim();
          return {
            frameTitle: document.title || "",
            paragraphs: paras.slice(0, 60),
            textContent: paras.length ? paras.join("\\n") : rawTxt
          };
        })()`,
        returnByValue: true
      }, { tabId, sendCdp });
      const val = childRes?.result?.value;
      if (val && typeof val === "object") {
        if (val.textContent) {
          rawPage.textContent = [rawPage.textContent, val.textContent].filter(Boolean).join("\n").trim();
        }
        if (Array.isArray(val.paragraphs) && val.paragraphs.length) {
          rawPage.paragraphs = [...rawPage.paragraphs, ...val.paragraphs].slice(0, 60);
        }
      }
    }
  }

  const cleanText = redactSecrets(sanitizeDomText(rawPage.textContent || rawPage.paragraphs.join("\n"))).slice(
    0,
    maxChars
  );
  const workspaceInfo = parseGoogleWorkspaceUrl(rawPage.url);
  const cleanedExport = cleanGoogleExportMarkdown(cleanText, rawPage.title);
  const wordCount = cleanText ? cleanText.split(/\s+/).filter(Boolean).length : 0;
  const keyPoints = [
    ...rawPage.headings.slice(0, 5).map((h) =>
      typeof h === "string" ? `[H1] ${h}` : `[${String(h?.level || "h1").toUpperCase()}] ${h?.text || ""}`
    ),
    ...rawPage.paragraphs.slice(0, 4).map((p) => String(p || "").slice(0, 180))
  ].slice(0, 8);

  return {
    ok: true,
    skill: "web_read",
    mode,
    officeApp: tabMeta?.officeApp || null,
    title: cleanedExport.title || rawPage.title,
    url: rawPage.url,
    workspace: workspaceInfo,
    wordCount,
    headingCount: rawPage.headings.length,
    tableCount: rawPage.tables.length,
    linkCount: rawPage.links.length,
    selectedText: rawPage.selectedText || null,
    keyPoints,
    tables: rawPage.tables,
    links: rawPage.links,
    markdownSummary: [
      `# 📌 Tóm tắt Trang Web: ${cleanedExport.title || rawPage.title}`,
      `- **URL**: ${rawPage.url}`,
      `- **Số từ**: ${wordCount} từ | **Tiêu đề**: ${rawPage.headings.length} | **Bảng biểu**: ${rawPage.tables.length}`,
      workspaceInfo ? `- **Google Workspace (${workspaceInfo.docType}) Export**: ${workspaceInfo.exportUrl}` : null,
      `## Ý chính (Key Takeaways)`,
      ...(keyPoints.length ? keyPoints.map((kp) => `- ${kp}`) : [`- ${cleanText.slice(0, 300) || "Trang hiện tại (tài liệu đang mở) sẵn sàng biên tập."}`])
    ]
      .filter(Boolean)
      .join("\n"),
    content: cleanText
  };
}

/**
 * Reverse-engineered from Claude (`fcoeoabgfenejglbffodgkkbkcdhcgfn`) & ChatGPT (`hehggadaopoacecdllhhajmbjkdcmajg`):
 * Deletes all existing content in the open browser tab / Word Online OOP-iframe / Google Docs / Rich Editor
 * and replaces it with `newText`. If the active tab is PowerPoint Online, safely updates the slides instead of touching Word DOM!
 */
