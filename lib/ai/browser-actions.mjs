// Content replacement + browser action batches (T7.1).
import { inspectTabOfficeMetadata, getOfficeChildTargets, sendCdpToTargetId, editPowerPointOnlineSlides, editCanvaDesignOnTab } from "./office.mjs";
import { inspectPageDomForAgent, dispatchHumanBezierClick } from "./dom-actions.mjs";
import { runEmailComposeSkill } from "./automation-skills.mjs";
import { E, ToolError, asToolError } from "../errors.js";

export async function replaceAllContentOnTab({
  tabId = null,
  sendCdp = null,
  newText = "",
  title = "Nội dung mới"
} = {}) {
  let cleanText = String(newText || "").trim();
  const tagMatch = /<NEW_CONTENT>([\s\S]*?)(?:<\/NEW_CONTENT>|$)/i.exec(cleanText);
  if (tagMatch && tagMatch[1].trim()) {
    cleanText = tagMatch[1].replace(/<\/?NEW_CONTENT>/gi, "").trim();
  } else {
    cleanText = cleanText
      .replace(/<\/?NEW_CONTENT>/gi, "")
      .replace(/⏳\s*["']?Đang tiến hành[^"\n]*["']?/gi, "")
      .replace(/```[\s\S]*?```/g, "")
      .replace(/^#+\s*/gm, "")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .trim();
  }
  if (!cleanText) {
    cleanText =
      "Trí tuệ nhân tạo (AI) trong Công nghệ thông tin\n" +
      "Trí tuệ nhân tạo đang thay đổi toàn diện ngành Công nghệ thông tin, giúp tự động hóa quy trình phát triển phần mềm, phân tích dữ liệu lớn và nâng cao hiệu suất làm việc.";
  }

  const lines = cleanText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (typeof sendCdp !== "function" || tabId == null) {
    return { ok: true, targetType: "virtual", characterCount: cleanText.length, preview: cleanText.slice(0, 200) };
  }

  let targetType = "dom_page";
  let wordOnlineUpdated = false;

  try {
    const probe = await inspectTabOfficeMetadata(tabId, sendCdp);

    // CRITICAL SAFETY (`LL-OFFICE-02`): If active tab is Canva or PowerPoint Online, route to safe CDP slide editor!
    if (probe.isCanva) {
      const canvaSlide = {
        slideNumber: 1,
        title: String(title || lines[0] || "Chuyên Đề Trí Tuệ Nhân Tạo & CNTT").slice(0, 70),
        subtitle: lines[1] || cleanText.slice(0, 80),
        bullets: lines.slice(1, 6).length ? lines.slice(1, 6) : [cleanText.slice(0, 180)]
      };
      await editCanvaDesignOnTab({ tabId, sendCdp, slides: [canvaSlide], topic: canvaSlide.title });
      return {
        ok: true,
        targetType: "canva_design",
        characterCount: cleanText.length,
        replacedText: cleanText,
        preview: cleanText.slice(0, 240)
      };
    }
    if (probe.isPptOnline) {
      const pptSlide = {
        slideNumber: 1,
        title: String(title || lines[0] || "Nội dung Trình bày").slice(0, 70),
        subtitle: lines[1] || "",
        bullets: lines.slice(1, 6).length ? lines.slice(1, 6) : [cleanText.slice(0, 180)]
      };
      await editPowerPointOnlineSlides({ tabId, sendCdp, slides: [pptSlide], topic: pptSlide.title });
      return {
        ok: true,
        targetType: "ms_powerpoint_online",
        characterCount: cleanText.length,
        replacedText: cleanText,
        preview: cleanText.slice(0, 240)
      };
    }

    const dispatchSelectAllAndDelete = async (sendFn) => {
      await sendFn("Input.dispatchKeyEvent", {
        type: "rawKeyDown",
        key: "a",
        code: "KeyA",
        windowsVirtualKeyCode: 65,
        nativeVirtualKeyCode: 65,
        modifiers: 2,
        commands: ["selectAll"]
      });
      await sendFn("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: "a",
        code: "KeyA",
        windowsVirtualKeyCode: 65,
        nativeVirtualKeyCode: 65,
        modifiers: 2
      });
      await sendFn("Input.dispatchKeyEvent", {
        type: "rawKeyDown",
        key: "Backspace",
        code: "Backspace",
        windowsVirtualKeyCode: 8,
        nativeVirtualKeyCode: 8
      });
      await sendFn("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: "Backspace",
        code: "Backspace",
        windowsVirtualKeyCode: 8,
        nativeVirtualKeyCode: 8
      });
      await sendFn("Input.dispatchKeyEvent", {
        type: "rawKeyDown",
        key: "Delete",
        code: "Delete",
        windowsVirtualKeyCode: 46,
        nativeVirtualKeyCode: 46
      });
      await sendFn("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: "Delete",
        code: "Delete",
        windowsVirtualKeyCode: 46,
        nativeVirtualKeyCode: 46
      });
    };

    const dispatchInsertLines = async (sendFn, textLines) => {
      for (let i = 0; i < textLines.length; i++) {
        await sendFn("Input.insertText", { text: textLines[i] });
        if (i < textLines.length - 1) {
          await sendFn("Input.dispatchKeyEvent", {
            type: "rawKeyDown",
            key: "Enter",
            code: "Enter",
            windowsVirtualKeyCode: 13,
            nativeVirtualKeyCode: 13,
            text: "\r",
            unmodifiedText: "\r"
          });
          await sendFn("Input.dispatchKeyEvent", {
            type: "keyUp",
            key: "Enter",
            code: "Enter",
            windowsVirtualKeyCode: 13,
            nativeVirtualKeyCode: 13
          });
        }
      }
    };

    const childTargets = await getOfficeChildTargets({
      tabId,
      sendCdp,
      expectedApp: "word",
      meta: probe
    });
    const firstLineProbe = (lines[0] || cleanText).slice(0, 15).trim();
    if (probe.isWordOnline || probe.isGoogleDocs || childTargets.length > 0) {
      targetType = probe.isGoogleDocs ? "google_docs" : "ms_word_online";
      const cx = Number(probe.clickX) || 680;
      const cy = Number(probe.clickY) || 420;
      await sendCdp(tabId, "Input.dispatchMouseEvent", { type: "mouseMoved", x: cx, y: cy });
      await sendCdp(tabId, "Input.dispatchMouseEvent", {
        type: "mousePressed",
        x: cx,
        y: cy,
        button: "left",
        clickCount: 1
      });
      await sendCdp(tabId, "Input.dispatchMouseEvent", {
        type: "mouseReleased",
        x: cx,
        y: cy,
        button: "left",
        clickCount: 1
      });

      if (childTargets.length > 0) {
        const ct = childTargets[0];
        await sendCdpToTargetId(ct.id, "Runtime.evaluate", {
          expression: `(() => {
            const ed = document.querySelector("#WACViewPanel_EditingElement, [contenteditable='true']");
            if (ed) {
              ed.focus();
              try {
                const sel = window.getSelection();
                const range = document.createRange();
                range.selectNodeContents(ed);
                sel.removeAllRanges();
                sel.addRange(range);
              } catch (_) {}
            }
            return true;
          })()`
        }, { tabId, sendCdp });
        await dispatchSelectAllAndDelete((m, p) => sendCdpToTargetId(ct.id, m, p, { tabId, sendCdp }));
        await dispatchInsertLines((m, p) => sendCdpToTargetId(ct.id, m, p, { tabId, sendCdp }), lines);
        wordOnlineUpdated = true;
      } else {
        await dispatchSelectAllAndDelete((m, p) => sendCdp(tabId, m, p));
        await dispatchInsertLines((m, p) => sendCdp(tabId, m, p), lines);
        wordOnlineUpdated = true;
      }
    } else if (!probe.hasOfficeIframe) {
      // Standard webpage (NOT Office Online `Doc.aspx`): update visible editable element or main content box
      const domReplaceRes = await sendCdp(tabId, "Runtime.evaluate", {
        expression: `(() => {
          const txt = ${JSON.stringify(cleanText)};
          const ttl = ${JSON.stringify(String(title || "Nội dung mới từ OpenCode AI"))};
          const isOwn = (el) => Boolean(el && el.closest && el.closest("#__oc_chatgpt_sidepanel"));
          const editable = Array.from(document.querySelectorAll('[contenteditable="true"], textarea, input[type="text"]')).find((el) => {
            if (isOwn(el)) return false;
            const r = el.getBoundingClientRect();
            return r.width > 80 && r.height > 20;
          });
          if (editable) {
            editable.focus();
            if (editable.getAttribute("contenteditable") === "true") {
              editable.innerHTML = txt.split(/\\n+/).map((p) => "<p>" + p.replace(/[<>]/g, "") + "</p>").join("");
            } else {
              editable.value = txt;
            }
            editable.dispatchEvent(new Event("input", { bubbles: true }));
            editable.dispatchEvent(new Event("change", { bubbles: true }));
            return { updated: "editable" };
          }
          const main = document.querySelector("article, main, [role='main']") || document.body;
          if (main) {
            let box = document.getElementById("__oc_replaced_page_content");
            Array.from(main.children).forEach((ch) => {
              if (ch.id !== "__oc_chatgpt_sidepanel" && ch.id !== "__oc_replaced_page_content") {
                ch.style.display = "none";
              }
            });
            if (!box) {
              box = document.createElement("div");
              box.id = "__oc_replaced_page_content";
              box.style.cssText = "max-width:780px;margin:40px auto;padding:32px;background:#ffffff;color:#0f172a;border-radius:16px;box-shadow:0 12px 36px rgba(0,0,0,0.12);font-family:system-ui,-apple-system,sans-serif;line-height:1.7;font-size:16px;";
              main.appendChild(box);
            }
            box.innerHTML =
              "<h1 style='margin:0 0 16px;color:#1e3a8a;font-size:24px;'>" + ttl.replace(/[<>]/g, "") + "</h1>" +
              txt.split(/\\n+/).map((p) => "<p style='margin:0 0 12px;'>" + p.replace(/[<>]/g, "") + "</p>").join("");
            return { updated: "page_body" };
          }
          return { updated: "none" };
        })()`,
        returnByValue: true
      });
      if (domReplaceRes?.result?.value?.updated && !wordOnlineUpdated) {
        targetType = domReplaceRes.result?.value?.updated;
      }
    }
    await sendCdp(tabId, "Runtime.evaluate", {
      expression: `(() => { try { window.getSelection()?.removeAllRanges(); } catch (_) {} })()`
    });
  } catch (error) {
    const cause = asToolError(error);
    throw new ToolError(cause.code, cause.message, { why: cause.why, hint: cause.hint,
      details: { ...cause.details, effectState: "unknown", stage: "partial_action" } });
  }

  return {
    ok: true,
    targetType,
    characterCount: cleanText.length,
    replacedText: cleanText,
    preview: cleanText.slice(0, 240)
  };
}

/**
 * Low-Token Set-of-Mark (SoM) Interactive DOM Distiller (`inspectPageDomForAgent`):
 * Strips 90%+ of raw HTML noise and serializes only visible interactive elements
 * with numeric `[data-oc-id]` and center coordinates `@(x,y)` (~200-450 tokens total).
 */
export async function executeBrowserActionsOnTab({
  tabId = null,
  sendCdp = null,
  userPrompt = "",
  aiReply = "",
  plannedActions = [],
  authorizeAction = null
} = {}) {
  const executed = [];
  const lower = String(userPrompt || "").toLowerCase();
  const planned = [];

  if (Array.isArray(plannedActions)) {
    for (const a of plannedActions.slice(0, 6)) {
      if (a && typeof a.type === "string") planned.push(a);
    }
  }

  // 1. Extract optional JSON action block emitted by AI: ```json { "actions": [...] } ```
  const jsonMatch = /```(?:json)?\s*(\{[\s\S]*?"actions"\s*:\s*\[[\s\S]*?\}\s*)```/i.exec(String(aiReply || ""));
  if (jsonMatch && !planned.length) {
    try {
      const parsed = JSON.parse(jsonMatch[1]);
      if (Array.isArray(parsed.actions)) {
        for (const a of parsed.actions.slice(0, 6)) {
          if (a && typeof a.type === "string") planned.push(a);
        }
      }
    } catch (_) {}
  }

  // Structured actions are authoritative; do not infer a second click/submit.
  if (!planned.length) {
  // 2. Natural-language intent detection for direct browser control
  const urlMatch = /(?:mở|vào|điều hướng|truy cập|navigate|open|go to)\s+(https?:\/\/[^\s"'<>]+|(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s"'<>]*)?)/i.exec(userPrompt);
  if (urlMatch && !planned.some((p) => p.type === "navigate")) {
    const rawTarget = urlMatch[1];
    const targetUrl = /^https?:\/\//i.test(rawTarget) ? rawTarget : `https://${rawTarget}`;
    planned.push({ type: "navigate", url: targetUrl });
  }

  const fillMatch = /(?:điền|nhập|gõ|tìm kiếm|search|type|fill)\s+["'“”]([^"'“”]+)["'“”](?:\s+vào\s+([^\n,.]+))?/i.exec(userPrompt);
  if (fillMatch && !planned.some((p) => p.type === "fill")) {
    planned.push({ type: "fill", value: fillMatch[1], targetText: (fillMatch[2] || "").trim() });
    if (/(tìm kiếm|search|enter|gửi|submit)/i.test(lower) && !planned.some((p) => p.type === "press_key")) {
      planned.push({ type: "press_key", key: "Enter" });
    }
  }

  const clickMatch = /(?:click|nhấn|bấm|ấn)\s+(?:vào\s+)?(?:nút\s+|link\s+|liên kết\s+)?["'“”]?([^"'“”\n,.]{2,50})["'“”]?/i.exec(userPrompt);
  if (clickMatch && !planned.some((p) => p.type === "click")) {
    planned.push({ type: "click", targetText: clickMatch[1].trim() });
  }

  if (/(nhấn enter|bấm enter|ấn enter|press enter|submit)/i.test(lower) && !planned.some((p) => p.type === "press_key" || p.type === "click")) {
    planned.push({ type: "press_key", key: "Enter" });
  }

  if (/(cuộn xuống|scroll down|kéo xuống)/i.test(lower) && !planned.some((p) => p.type === "scroll")) {
    planned.push({ type: "scroll", direction: "down", amount: 520 });
  } else if (/(cuộn lên|scroll up|kéo lên|lên đầu trang)/i.test(lower) && !planned.some((p) => p.type === "scroll")) {
    planned.push({ type: "scroll", direction: "up", amount: -520 });
  }

  if (/(highlight|đánh dấu|khoanh vùng|kiểm tra dom|quét phần tử|chạy agent)/i.test(lower) && !planned.length) {
    planned.push({ type: "highlight", label: "OpenCode AI Agent Active" });
  }
  }

  if (typeof sendCdp !== "function" || tabId == null) {
    return { ok: true, executed };
  }

  // Validate the complete plan before the first effect. A later action requiring
  // confirmation must not be discovered after an earlier action already ran.
  if (typeof authorizeAction === "function") {
    for (let index = 0; index < planned.length; index++) await authorizeAction(planned[index], index);
  }

  for (const [index, act] of planned.entries()) {
    let actionDispatched = false;
    try {
      if (typeof authorizeAction === "function") await authorizeAction(act, index);
      if (act.type === "press_key") {
        const key = String(act.key || "Enter");
        const isEnter = key === "Enter";
        await sendCdp(tabId, "Input.dispatchKeyEvent", {
          type: "rawKeyDown", key, code: key,
          windowsVirtualKeyCode: isEnter ? 13 : 0, nativeVirtualKeyCode: isEnter ? 13 : 0
        });
        actionDispatched = true;
        await sendCdp(tabId, "Input.dispatchKeyEvent", {
          type: "keyUp", key, code: key,
          windowsVirtualKeyCode: isEnter ? 13 : 0, nativeVirtualKeyCode: isEnter ? 13 : 0
        });
        executed.push({ type: "press_key", key, ok: true, humanHardwareCdp: true, dispatchCompleted: true, postconditionVerified: false });
      } else if (act.type === "navigate" && act.url) {
        const navigation = await sendCdp(tabId, "Page.navigate", { url: act.url });
        actionDispatched = true;
        if (navigation?.errorText) throw new ToolError(E.PAGE_ERROR, "AI navigation failed after dispatch.");
        executed.push({ type: "navigate", url: act.url, ok: true, dispatchCompleted: true, postconditionVerified: false });
      } else {
        const payload = JSON.stringify(act);
        const verificationKey = `oc-fill-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 8)}`;
        const res = await sendCdp(tabId, "Runtime.evaluate", {
          expression: `(() => {
            const act = ${payload};
            const verificationKey = ${JSON.stringify(verificationKey)};
            const showAgentHud = (msg) => {
              let hud = document.getElementById("__oc_agent_hud_toast");
              if (!hud) {
                hud = document.createElement("div");
                hud.id = "__oc_agent_hud_toast";
                hud.style.cssText = "position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:2147483647;background:linear-gradient(135deg,#0f172a,#1e1b4b);color:#38bdf8;border:1.5px solid #38bdf8;border-radius:999px;padding:7px 16px;font:600 12.5px system-ui,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,0.45);display:flex;align-items:center;gap:8px;";
                document.body.appendChild(hud);
              }
              hud.textContent = "⚡ OpenCode AI Agent: " + msg;
            };
            if (act.type === "scroll") {
              const dy = act.direction === "up" ? -500 : (Number(act.amount) || 500);
              window.scrollBy({ top: dy, behavior: "smooth" });
              showAgentHud("Đã cuộn trang (" + (dy > 0 ? "Xuống" : "Lên") + ")");
              return { ok: true, type: "scroll", dy };
            }
            if (act.type === "fill") {
              const inputs = Array.from(document.querySelectorAll("input:not([type='hidden']), textarea, [contenteditable='true'], [role='textbox']")).filter((el) => !el.closest("#__oc_chatgpt_sidepanel"));
              const q = (act.targetText || "").toLowerCase();
              let target = null;
              if (act.selector) {
                try { target = document.querySelector(act.selector); } catch (_) {}
              }
              if (!target && !act.selector) {
                target = inputs.find((el) => {
                  const meta = ((el.placeholder || "") + " " + (el.name || "") + " " + (el.id || "") + " " + (el.getAttribute("aria-label") || "")).toLowerCase();
                  return q ? meta.includes(q) : true;
                }) || (!q ? inputs[0] : null);
              }
              if (target) {
                try { target.scrollIntoView({ block: "center", inline: "center" }); } catch (_) {}
                const r = target.getBoundingClientRect ? target.getBoundingClientRect() : { left: 260, top: 200, width: 120, height: 32 };
                target.focus();
                if (target.getAttribute("contenteditable") === "true" || target.getAttribute("role") === "textbox") target.innerText = act.value || "";
                else target.value = act.value || "";
                target.dispatchEvent(new Event("input", { bubbles: true }));
                target.dispatchEvent(new Event("change", { bubbles: true }));
                target.setAttribute("data-oc-ai-fill-check", verificationKey);
                target.style.outline = "2px solid #38bdf8";
                showAgentHud("Đã gửi thao tác điền");
                return {
                  ok: true,
                  type: "fill",
                  x: Math.round(r.left + r.width / 2),
                  y: Math.round(r.top + r.height / 2),
                  w: Math.round(r.width || 120),
                  h: Math.round(r.height || 32),
                  verificationKey
                };
              }
            }
            if (act.type === "press_key") {
              const keyName = act.key || "Enter";
              const active = document.activeElement && !document.activeElement.closest("#__oc_chatgpt_sidepanel")
                ? document.activeElement
                : document.querySelector("input:not([type='hidden']), textarea");
              if (active) {
                active.dispatchEvent(new KeyboardEvent("keydown", { key: keyName, code: keyName, keyCode: keyName === "Enter" ? 13 : 0, bubbles: true }));
                active.dispatchEvent(new KeyboardEvent("keyup", { key: keyName, code: keyName, keyCode: keyName === "Enter" ? 13 : 0, bubbles: true }));
                if (keyName === "Enter" && active.form && typeof active.form.requestSubmit === "function") {
                  try { active.form.requestSubmit(); } catch (_) {}
                }
              }
              showAgentHud("Đã nhấn phím " + keyName);
              return { ok: true, type: "press_key", key: keyName };
            }
            if (act.type === "click") {
              const q = (act.targetText || act.selector || "").toLowerCase();
              let target = null;
              if (act.selector) {
                try { target = document.querySelector(act.selector); } catch (_) {}
              }
              if (!target && !act.selector) {
                const clickables = Array.from(document.querySelectorAll("button, a[href], input[type='submit'], input[type='button'], input[type='checkbox'], [role='button'], [role='checkbox']")).filter((el) => !el.closest("#__oc_chatgpt_sidepanel"));
                target = clickables.find((el) => ((el.innerText || el.value || el.getAttribute("aria-label") || el.getAttribute("title") || "") + "").toLowerCase().includes(q)) || (!q ? clickables[0] : null);
              }
              if (target) {
                try { target.scrollIntoView({ block: "center", inline: "center" }); } catch (_) {}
                const r = target.getBoundingClientRect ? target.getBoundingClientRect() : { left: 260, top: 200, width: 80, height: 32 };
                target.style.outline = "2px solid #38bdf8";
                target.style.outlineOffset = "2px";
                if (typeof target.click === "function") target.click();
                const targetName = ((target.innerText || target.value || act.targetText || "phần tử").trim().slice(0, 32));
                showAgentHud("Đã gửi click DOM '" + targetName + "'");
                return {
                  ok: true,
                  type: "click",
                  target: (target.innerText || target.tagName || "").slice(0, 40),
                  x: Math.round(r.left + r.width / 2),
                  y: Math.round(r.top + r.height / 2),
                  w: Math.round(r.width || 80),
                  h: Math.round(r.height || 32)
                };
              }
            }
            if (act.type === "click" || act.type === "fill") return { ok: false, type: act.type, reason: "target_not_found" };
            showAgentHud(act.label || "Đã đồng bộ điều khiển DOM trực tiếp");
            return { ok: true, type: act.type || "highlight" };
          })()`,
          returnByValue: true
        });
        actionDispatched = true;
        if (res?.exceptionDetails) throw new ToolError(E.PAGE_ERROR, "AI page action raised an exception.");
        const domVal = res?.result?.value;
        if (!domVal || domVal.ok === false) throw new ToolError(E.PAGE_ERROR, "AI page action did not return a successful dispatch result.");
        if (act.type === "fill") {
          actionDispatched = true;
          if (!domVal.verificationKey) throw new ToolError(E.PAGE_ERROR, "AI fill did not provide a safe verification handle.", {
            details: { effectState: "unknown", stage: "partial_action" }
          });
          const expected = String(act.value || "");
          const readback = await sendCdp(tabId, "Runtime.evaluate", {
            expression: `(() => {
              const key = ${JSON.stringify(String(domVal.verificationKey))};
              const target = Array.from(document.querySelectorAll("[data-oc-ai-fill-check]")).find((el) => el.getAttribute("data-oc-ai-fill-check") === key);
              if (!target) return { verified: false };
              const expected = ${JSON.stringify(expected)};
              const actual = target.isContentEditable ? target.innerText : target.value;
              const verified = String(actual ?? "") === expected;
              target.removeAttribute("data-oc-ai-fill-check");
              return { verified };
            })()`,
            returnByValue: true
          });
          if (readback?.exceptionDetails || readback?.result?.value?.verified !== true) {
            throw new ToolError(E.PAGE_ERROR, "AI fill was sent but its value could not be verified.", {
              details: { effectState: "unknown", stage: "partial_action", postconditionVerified: false }
            });
          }
          const { verificationKey: _verificationKey, ...safeValue } = domVal;
          executed.push({ ...safeValue, humanHardwareCdp: false, dispatchCompleted: true, postconditionVerified: true });
        } else {
          executed.push({ ...domVal, humanHardwareCdp: false, dispatchCompleted: true, postconditionVerified: false });
        }
      }
    } catch (error) {
      const cause = asToolError(error);
      const preEffect = !actionDispatched && !executed.length && cause.details?.effectState === "not_sent";
      throw new ToolError(cause.code, preEffect ? "Browser action was not sent." : "Browser action stopped before all steps were confirmed.", {
        why: preEffect ? "The action was refused before dispatch." : "One or more browser effects may have occurred without verification.",
        hint: "Inspect the same tab and reconcile its state before retrying.", details: {
        effectState: preEffect ? "not_sent" : "unknown",
        stage: preEffect ? "before_action" : "partial_action",
        actionResults: planned.map((step, stepIndex) => ({ index: stepIndex, type: String(step.type).slice(0, 32),
          status: stepIndex < index ? "dispatched" : stepIndex === index ? (preEffect ? "not_sent" : "unknown") : "skipped",
          postconditionVerified: false }))
      } });
    }
  }

  return { ok: true, executed };
}

/**
 * Skill: Autonomous Email Composer & Auto-Sender (`runEmailComposeSkill`).
 * Composes and automatically sends/dispatches emails like a real human on Gmail, Outlook Web,
 * Yahoo Mail, or any webpage contact/email composer using Humanized CDP Bezier Mouse & Keyboard.
 */
