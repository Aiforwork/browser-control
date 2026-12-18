// Side-panel dock runtime (T7.2).
import { memoryAiConfig } from "../ai-provider.mjs";
import { aiState } from "./state.mjs";

export async function runSidePanelDockSkill({
  tabId,
  sendCdp,
  mode = "chat",
  open = true
} = {}) {
  let mounted = false;
  // Industry standard (ChatGPT, Claude in Chrome, Gemini): Permanently pin on the Right (`right: 0`)
  // Never dock on the left because 95%+ of SPAs (Canva, Word Online, Figma) mount fixed left:0 toolbars.
  const dockSide = "right";
  if (typeof sendCdp === "function" && tabId != null) {
    try {
      await sendCdp(tabId, "Runtime.enable", {}).catch(() => {});
      const recentTurns = aiState.chatHistory.slice(-8).map((t) => ({
        userPrompt: t.userPrompt,
        assistantReply: t.assistantReply,
        model: t.model || memoryAiConfig.model,
        tokenStats: t.tokenStats || null,
        toolTrace: Array.isArray(t.toolTrace) ? t.toolTrace.map((s) => ({ tool: s.tool })) : [],
        slides: Array.isArray(t.slides) ? t.slides : null,
        pptTopic: t.pptTopic || null,
        wordCard: t.wordCard || null,
        tabGroups: t.tabGroups || null,
        emailCard: t.emailCard || null,
        captchaCard: t.captchaCard || null,
        uploadCard: t.uploadCard || null,
        featuresCard: t.featuresCard || null,
        agiExecCard: t.agiExecCard || null
      }));
      const cfgPayload = JSON.stringify({
        mode,
        side: dockSide,
        open: Boolean(open),
        currentModelKey: `${memoryAiConfig.provider}:${memoryAiConfig.model}`,
        currentModelName: memoryAiConfig.model,
        uploadedFiles: aiState.uploadedFiles.slice(-3).map((f) => ({
          fileName: f.fileName,
          size: f.size,
          mimeType: f.mimeType
        })),
        recentTurns
      });
      const evalRes = await sendCdp(tabId, "Runtime.evaluate", {
        expression: `(() => {
          const cfg = ${cfgPayload};
          const PANEL_W = 360;
          // Always clean up legacy floating page overlays so the web canvas stays 100% clean
          const oldPpt = document.getElementById("__oc_ppt_studio");
          if (oldPpt) oldPpt.remove();
          const oldWord = document.getElementById("__oc_word_studio");
          if (oldWord) oldWord.remove();

          const existing = document.getElementById("__oc_chatgpt_sidepanel");
          const applyPanelPos = (el) => {
            if (!el) return;
            el.dataset.side = "right";
            el.style.setProperty("right", "0px", "important");
            el.style.setProperty("left", "auto", "important");
            el.style.setProperty("border-left", "1.5px solid #1e293b", "important");
            el.style.setProperty("border-right", "none", "important");
            el.style.setProperty("box-shadow", "-10px 0 30px rgba(0,0,0,0.45)", "important");
          };
          const applyPageShift = (isOpen) => {
            const html = document.documentElement;
            let styleEl = document.getElementById("__oc_page_shift_style");
            if (!isOpen) {
              if (styleEl) styleEl.remove();
              if (html) {
                html.style.removeProperty("margin-left");
                html.style.removeProperty("margin-right");
                html.style.removeProperty("width");
              }
              try { window.dispatchEvent(new Event("resize")); } catch (_) {}
              return;
            }
            if (!styleEl) {
              styleEl = document.createElement("style");
              styleEl.id = "__oc_page_shift_style";
              (document.head || document.documentElement).appendChild(styleEl);
            }
            if (html) {
              html.style.setProperty("margin-right", PANEL_W + "px", "important");
              html.style.removeProperty("margin-left");
              html.style.setProperty("width", "calc(100% - " + PANEL_W + "px)", "important");
            }
            styleEl.textContent =
              "#__oc_chatgpt_sidepanel { position: fixed !important; top: 0 !important; bottom: 0 !important; right: 0px !important; left: auto !important; width: " + PANEL_W + "px !important; height: 100vh !important; margin: 0 !important; transform: none !important; z-index: 2147483646 !important; } " +
              "html { margin-right: " + PANEL_W + "px !important; margin-left: 0 !important; width: calc(100% - " + PANEL_W + "px) !important; max-width: calc(100% - " + PANEL_W + "px) !important; box-sizing: border-box !important; overflow-x: hidden !important; } " +
              "body { margin-left: 0 !important; margin-right: 0 !important; width: 100% !important; max-width: 100% !important; box-sizing: border-box !important; } " +
              "#searchform, #sfcnt, div[role='navigation'], header[role='banner'], .yg51vc { left: 0 !important; right: " + PANEL_W + "px !important; width: calc(100% - " + PANEL_W + "px) !important; max-width: calc(100% - " + PANEL_W + "px) !important; box-sizing: border-box !important; } " +
              "iframe[id^='WacFrame'], iframe[name^='WacFrame'], iframe[src*='officeapps.live.com'], #office_frame, #WebApplicationFrame, #MainApp, #form1 { " +
              "margin-left: 0 !important; margin-right: " + PANEL_W + "px !important; width: calc(100vw - " + PANEL_W + "px) !important; max-width: calc(100vw - " + PANEL_W + "px) !important; left: 0 !important; right: " + PANEL_W + "px !important; box-sizing: border-box !important; }";
            try { window.dispatchEvent(new Event("resize")); } catch (_) {}
          };
          if (!cfg.open) {
            if (existing) existing.remove();
            applyPageShift(false);
            return { mounted: false, removed: true, side: "right" };
          }
          // Replace legacy panel if it lacks the new AGI Model Select, File Upload button, or Voice button
          if (
            existing &&
            (!existing.querySelector("#__oc_sp_input") ||
              existing.querySelector("#__oc_sp_flip_side") ||
              !existing.querySelector("#__oc_sp_group_tabs") ||
              !existing.querySelector("#__oc_sp_model_select") ||
              !existing.querySelector("#__oc_sp_upload_btn") ||
              !existing.querySelector("#__oc_sp_voice_btn"))
          ) {
            existing.remove();
          } else if (existing) {
            existing.dataset.mode = cfg.mode;
            applyPanelPos(existing);
            const sel = existing.querySelector("#__oc_sp_model_select");
            if (sel && cfg.currentModelKey) sel.value = cfg.currentModelKey;
            existing.style.userSelect = "none";
            existing.style.webkitUserSelect = "none";
            try { window.getSelection()?.removeAllRanges(); } catch (_) {}
            applyPageShift(true);
            return { mounted: true, mode: existing.dataset.mode, side: "right" };
          }
          const panel = document.createElement("aside");
          panel.id = "__oc_chatgpt_sidepanel";
          panel.className = "notranslate";
          panel.setAttribute("translate", "no");
          panel.dataset.mode = cfg.mode;
          panel.dataset.side = "right";
          panel.style.cssText = "position:fixed !important;top:0 !important;bottom:0 !important;width:" + PANEL_W + "px !important;height:100vh !important;z-index:2147483646 !important;background:#0b1120 !important;color:#e2e8f0 !important;display:flex !important;flex-direction:column !important;font-family:system-ui,-apple-system,sans-serif !important;box-sizing:border-box !important;user-select:none !important;-webkit-user-select:none !important;";
          applyPanelPos(panel);
          panel.innerHTML =
            '<div style="height:44px;padding:0 12px;background:#111a2e;border-bottom:1px solid #1e293b;display:flex;align-items:center;justify-content:space-between;gap:6px;">' +
              '<div style="display:flex;align-items:center;gap:6px;">' +
                '<span style="background:linear-gradient(135deg,#0284c7,#4f46e5);color:#fff;font-weight:800;font-size:11px;padding:3px 6px;border-radius:6px;">&gt;_</span>' +
                '<strong style="font-size:12.5px;color:#38bdf8;">OpenCode AGI</strong>' +
                '<span style="font-size:9px;background:rgba(16,185,129,0.16);color:#34d399;border:1px solid rgba(16,185,129,0.35);padding:1px 5px;border-radius:999px;font-weight:700;">4/30 ENABLED</span>' +
              '</div>' +
              '<div style="display:flex;align-items:center;gap:5px;">' +
                '<button type="button" id="__oc_sp_group_tabs" title="Gom nhóm thông minh các Tab đang mở theo chủ đề" style="border:1px solid #3b82f6;background:#1e3a8a;color:#f8fafc;border-radius:7px;padding:3px 7px;font-size:10px;cursor:pointer;font-weight:600;">🗂️ Gom nhóm</button>' +
                '<button type="button" id="__oc_sp_close" title="Đóng bảng Chat AI bên phải" style="border:1px solid #263554;background:#162038;color:#cbd5e1;border-radius:7px;padding:3px 7px;font-size:11px;cursor:pointer;font-weight:600;">✕</button>' +
              '</div>' +
            '</div>' +
            '<div style="padding:6px 12px;display:flex;align-items:center;justify-content:space-between;gap:6px;border-bottom:1px solid #1e293b;background:#0f172a;">' +
              '<div style="background:#162038;border:1px solid #263554;border-radius:999px;padding:2px;display:inline-grid;grid-template-columns:1fr 1fr;width:136px;flex-shrink:0;">' +
                '<span style="background:linear-gradient(135deg,#0284c7,#4f46e5);color:#fff;border-radius:999px;text-align:center;padding:2px 0;font-size:10.5px;font-weight:600;">Hội thoại</span>' +
                '<span style="text-align:center;padding:2px 0;font-size:10.5px;font-weight:600;color:#94a3b8;">AGI Agent</span>' +
              '</div>' +
              '<select id="__oc_sp_model_select" title="Chuyển đổi trực tiếp mô hình AI (0 Token)" style="background:#162038;color:#38bdf8;border:1px solid #0284c7;border-radius:8px;padding:3px 7px;font-size:10.5px;font-weight:700;cursor:pointer;outline:none;max-width:190px;">' +
                '<option value="gemini:gemini-3.8-flash">⚡ Gemini 3.8 Flash (Default)</option>' +
                '<option value="gemini:gemini-2.5-flash">⚡ Gemini 2.5 Flash (Low-Token)</option>' +
                '<option value="gemini:gemini-3.1-pro-preview">🧠 Gemini 3.1 Pro (Deep)</option>' +
                '<option value="gemini:gemma-4-31b-it">🔓 Gemma 4 31B IT</option>' +
                '<option value="anthropic:claude-sonnet-4-20250514">🤖 Claude Sonnet 4</option>' +
                '<option value="openai:gpt-4.1-mini">🚀 GPT-4.1 Mini</option>' +
                '<option value="openrouter:google/gemini-2.5-flash">🌐 OpenRouter Multi</option>' +
              '</select>' +
            '</div>' +
            '<div id="__oc_sp_messages" style="flex:1;padding:12px;overflow-y:auto;display:flex;flex-direction:column;gap:10px;background:radial-gradient(circle at 50% 0%,#162038 0%,#0b1120 70%);">' +
              '<div style="border-radius:12px;background:#162038;padding:10px 12px;border:1px solid #263554;">' +
                '<div style="font-weight:700;font-size:12px;margin-bottom:4px;color:#38bdf8;">⚡ AI hỗ trợ thao tác trình duyệt có xác nhận</div>' +
                '<div style="font-size:11px;color:#cbd5e1;line-height:1.45;margin-bottom:8px;">Đọc trang theo quyền hiện hành; upload, email, Word và slide sẽ yêu cầu xác nhận trước khi ghi. Các workflow thử nghiệm đang tắt.</div>' +
                '<div style="display:flex;flex-wrap:wrap;gap:5px;">' +
                  '<button type="button" class="__oc_sp_quick" data-prompt="Tóm tắt nội dung trang đang mở" style="border:1px solid #38bdf8;background:#0c4a6e;color:#e0f2fe;border-radius:7px;padding:4px 8px;font-size:10px;cursor:pointer;font-weight:600;">📖 Tóm tắt trang</button>' +
                  '<button type="button" class="__oc_sp_quick" data-prompt="Soạn email nháp cho người nhận tôi chỉ định" style="border:1px solid #10b981;background:#064e3b;color:#ecfdf5;border-radius:7px;padding:4px 8px;font-size:10px;cursor:pointer;font-weight:600;">✉️ Email nháp</button>' +
                  '<button type="button" class="__oc_sp_quick" data-prompt="/f10 soạn tài liệu Word từ yêu cầu của tôi" style="border:1px solid #f59e0b;background:#451a03;color:#fef3c7;border-radius:7px;padding:4px 8px;font-size:10px;cursor:pointer;font-weight:600;">📄 Soạn Word</button>' +
                  '<button type="button" class="__oc_sp_quick" data-prompt="/f9 tạo slide từ yêu cầu của tôi" style="border:1px solid #a855f7;background:#3b0764;color:#f3e8ff;border-radius:7px;padding:4px 8px;font-size:10px;cursor:pointer;font-weight:600;">📊 Tạo slide</button>' +
                '</div>' +
              '</div>' +
            '</div>' +
            '<div style="margin:0 10px 12px;padding:8px 10px;border-radius:14px;background:#162038;border:1px solid #263554;display:flex;flex-direction:column;gap:6px;box-shadow:0 8px 20px rgba(0,0,0,0.35);">' +
              '<div id="__oc_sp_upload_chips" style="display:none;flex-wrap:wrap;gap:4px;"></div>' +
            '<textarea id="__oc_sp_input" rows="2" placeholder="Hỏi về trang đang mở; upload, Word, email hoặc slide sẽ yêu cầu xác nhận…" style="width:100%;border:none;outline:none;resize:none;background:transparent;color:#f8fafc;font-size:12px;line-height:1.45;font-family:inherit;user-select:text;-webkit-user-select:text;"></textarea>' +
              '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">' +
                '<div style="display:flex;align-items:center;gap:5px;">' +
                  '<input type="file" id="__oc_sp_file_input" multiple style="display:none;" />' +
                  '<button type="button" id="__oc_sp_upload_btn" title="Đính kèm file vào ngữ cảnh Chat AI; upload lên website cần được xác nhận riêng" style="border:1px solid #38bdf8;background:#0f172a;color:#38bdf8;border-radius:7px;padding:3px 7px;font-size:10.5px;font-weight:600;cursor:pointer;">📎 Upload</button>' +
                  '<button type="button" id="__oc_sp_voice_btn" title="Ra lệnh giọng nói tiếng Việt 0-Token (F21)" style="border:1px solid #a855f7;background:#0f172a;color:#e9d5ff;border-radius:7px;padding:3px 7px;font-size:10.5px;font-weight:600;cursor:pointer;">🎙️ Voice</button>' +
                  '<span id="__oc_sp_status" style="font-size:10px;color:#94a3b8;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:145px;">Sẵn sàng • ' + String(cfg.currentModelName || "gemini-3.8-flash") + '</span>' +
                '</div>' +
                '<button type="button" id="__oc_sp_send" title="Gửi lệnh điều khiển trình duyệt" style="width:28px;height:28px;border:none;border-radius:8px;background:linear-gradient(135deg,#0284c7,#4f46e5);color:#fff;font-weight:700;font-size:14px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;">↑</button>' +
              '</div>' +
            '</div>';
          document.body.appendChild(panel);
          applyPageShift(true);

          const msgBox = panel.querySelector("#__oc_sp_messages");
          const statusEl = panel.querySelector("#__oc_sp_status");
          const inputEl = panel.querySelector("#__oc_sp_input");
          const modelSelectEl = panel.querySelector("#__oc_sp_model_select");
          const uploadBtnEl = panel.querySelector("#__oc_sp_upload_btn");
          const voiceBtnEl = panel.querySelector("#__oc_sp_voice_btn");
          const fileInputEl = panel.querySelector("#__oc_sp_file_input");
          const uploadChipsEl = panel.querySelector("#__oc_sp_upload_chips");

          if (modelSelectEl && cfg.currentModelKey) {
            modelSelectEl.value = cfg.currentModelKey;
          }

          const renderUploadChip = (fileName, size) => {
            if (!uploadChipsEl) return;
            uploadChipsEl.style.display = "flex";
            const chip = document.createElement("span");
            chip.className = "__oc_upload_chip";
            chip.style.cssText = "font-size:10px;background:#0c4a6e;color:#e0f2fe;border:1px solid #0284c7;padding:2px 7px;border-radius:999px;display:inline-flex;align-items:center;gap:4px;";
            chip.textContent = "📎 " + fileName + " (" + Math.max(1, Math.round((size || 0) / 1024)) + "KB)";
            uploadChipsEl.appendChild(chip);
          };

          if (Array.isArray(cfg.uploadedFiles)) {
            cfg.uploadedFiles.forEach((f) => renderUploadChip(f.fileName, f.size));
          }

          let sendPromptFromPanel = null;

          const buildSlideDeckCardDom = (slides, topic) => {
            if (!Array.isArray(slides) || !slides.length) return null;
            const wrap = document.createElement("div");
            wrap.className = "__oc_inchat_ppt_card";
            wrap.style.cssText = "margin-top:8px;background:#0f172a;border:1.5px solid #38bdf8;border-radius:10px;padding:10px;white-space:normal;";
            let idx = 0;
            const renderSlide = (nextIdx) => {
              idx = Math.max(0, Math.min(slides.length - 1, nextIdx));
              const s = slides[idx] || {};
              const bullets = Array.isArray(s.bullets) ? s.bullets : [];
              wrap.innerHTML =
                '<div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #1e293b;padding-bottom:6px;margin-bottom:8px;">' +
                  '<strong style="color:#38bdf8;font-size:11.5px;">📊 Slide ' + (idx + 1) + '/' + slides.length + ' • In-Chat Studio</strong>' +
                  '<div style="display:flex;gap:4px;">' +
                    '<button type="button" class="__oc_ppt_prev" style="background:#1e293b;color:#e2e8f0;border:1px solid #475569;border-radius:5px;padding:2px 7px;cursor:pointer;font-size:10.5px;">◀ Prev</button>' +
                    '<button type="button" class="__oc_ppt_next" style="background:#0284c7;color:#fff;border:none;border-radius:5px;padding:2px 7px;cursor:pointer;font-size:10.5px;">Next ▶</button>' +
                  '</div>' +
                '</div>' +
                '<div style="background:linear-gradient(135deg,#1e3a8a,#0f172a);border:1px solid #3b82f6;border-radius:8px;padding:10px;">' +
                  '<div style="font-size:10px;color:#93c5fd;text-transform:uppercase;letter-spacing:0.04em;">' + String(s.subtitle || topic || "Slide").replace(/[<>]/g, "") + '</div>' +
                  '<div style="margin:3px 0 7px 0;font-size:13px;font-weight:700;color:#ffffff;">' + String(s.title || "Slide " + (idx + 1)).replace(/[<>]/g, "") + '</div>' +
                  '<ul style="margin:0;padding-left:16px;font-size:11.5px;line-height:1.45;color:#e2e8f0;">' +
                    bullets.map((b) => '<li style="margin-bottom:4px;">' + String(b).replace(/[<>]/g, "") + '</li>').join("") +
                  '</ul>' +
                '</div>' +
                (s.notes ? '<div style="margin-top:6px;font-size:10.5px;color:#94a3b8;">💡 ' + String(s.notes).replace(/[<>]/g, "") + '</div>' : '');
              wrap.querySelector(".__oc_ppt_prev")?.addEventListener("click", () => renderSlide(idx - 1));
              wrap.querySelector(".__oc_ppt_next")?.addEventListener("click", () => renderSlide(idx + 1));
            };
            renderSlide(0);
            return wrap;
          };

          const buildWordCardDom = (wordCard) => {
            if (!wordCard || !wordCard.title) return null;
            const wrap = document.createElement("div");
            wrap.className = "__oc_inchat_word_card";
            wrap.style.cssText = "margin-top:8px;background:#0f172a;border:1px solid #3b82f6;border-radius:10px;padding:9px 10px;display:flex;justify-content:space-between;align-items:center;gap:8px;white-space:normal;";
            let blobUrl = "#";
            try {
              if (wordCard.wordDocHtml) {
                blobUrl = URL.createObjectURL(new Blob([wordCard.wordDocHtml], { type: "application/msword;charset=utf-8" }));
              }
            } catch (_) {}
            const safeName = String(wordCard.fileName || "opencode-doc.doc").replace(/[^a-zA-Z0-9_.-]+/g, "-");
            wrap.innerHTML =
              '<div>' +
                '<div style="font-size:11.5px;font-weight:700;color:#93c5fd;">📄 ' + String(wordCard.title).replace(/[<>]/g, "") + '</div>' +
                '<div style="font-size:10px;color:#94a3b8;">Định dạng Word (.DOC) trong khung chat</div>' +
              '</div>' +
              '<a href="' + blobUrl + '" download="' + safeName + '" style="background:#2563eb;color:#fff;padding:4px 9px;border-radius:6px;text-decoration:none;font-size:10.5px;font-weight:700;flex-shrink:0;">Tải .DOC</a>';
            return wrap;
          };

          const buildTabGroupsCardDom = (tabGroups) => {
            if (!tabGroups || !Array.isArray(tabGroups.groups) || !tabGroups.groups.length) return null;
            const wrap = document.createElement("div");
            wrap.className = "__oc_inchat_tabgroups_card";
            wrap.style.cssText = "margin-top:8px;background:#0f172a;border:1.5px solid #a855f7;border-radius:10px;padding:10px;white-space:normal;display:flex;flex-direction:column;gap:7px;";
            const header = document.createElement("div");
            header.style.cssText = "display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #1e293b;padding-bottom:5px;";
            header.innerHTML =
              '<strong style="color:#e9d5ff;font-size:11.5px;">🗂️ Đã gom ' + tabGroups.totalTabs + ' Tab vào ' + tabGroups.groupCount + ' Nhóm</strong>' +
              '<span style="font-size:9.5px;color:#c084fc;">Click để chuyển tab</span>';
            wrap.appendChild(header);

            tabGroups.groups.forEach((grp) => {
              const gBox = document.createElement("div");
              gBox.style.cssText = "background:#162038;border:1px solid #263554;border-radius:8px;padding:6px 8px;";
              const gTitle = document.createElement("div");
              gTitle.style.cssText = "font-size:11px;font-weight:700;color:#38bdf8;margin-bottom:4px;display:flex;justify-content:space-between;";
              gTitle.innerHTML = '<span>' + String(grp.label).replace(/[<>]/g, "") + '</span><span style="color:#94a3b8;">' + grp.count + ' tab</span>';
              gBox.appendChild(gTitle);

              (grp.tabs || []).forEach((tb) => {
                const btn = document.createElement("button");
                btn.type = "button";
                btn.style.cssText = "display:flex;justify-content:space-between;align-items:center;width:100%;text-align:left;background:#0b1120;color:#e2e8f0;border:1px solid #1e293b;border-radius:6px;padding:4px 7px;margin-top:3px;font-size:10.5px;cursor:pointer;";
                btn.innerHTML =
                  '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:210px;">' + String(tb.title || tb.domain).replace(/[<>]/g, "") + '</span>' +
                  '<span style="color:#64748b;font-size:9.5px;margin-left:6px;flex-shrink:0;">' + String(tb.domain || "").replace(/[<>]/g, "") + ' ↗</span>';
                btn.addEventListener("click", (ev) => {
                  if (ev.isTrusted !== true) return;
                  console.info("__OC_CHAT_CMD__:" + JSON.stringify({ type: "focus_tab", tabId: tb.id }));
                });
                gBox.appendChild(btn);
              });
              wrap.appendChild(gBox);
            });
            return wrap;
          };

          const buildEmailCardDom = (emailCard) => {
            if (!emailCard || !emailCard.recipient) return null;
            const wrap = document.createElement("div");
            wrap.className = "__oc_inchat_email_card";
            wrap.style.cssText = "margin-top:8px;background:#0f172a;border:1.5px solid #10b981;border-radius:10px;padding:10px;white-space:normal;display:flex;flex-direction:column;gap:6px;";
            wrap.innerHTML =
              '<div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #1e293b;padding-bottom:5px;">' +
                '<strong style="color:#34d399;font-size:11.5px;">✉️ Autonomous Email Composer</strong>' +
                '<span style="font-size:9.5px;background:rgba(16,185,129,0.2);color:#6ee7b7;padding:2px 6px;border-radius:999px;">' + (emailCard.autoSent ? "✓ Đã nhấn Send" : "✓ Đã điền Form") + '</span>' +
              '</div>' +
              '<div style="font-size:11px;color:#cbd5e1;"><strong>To:</strong> ' + String(emailCard.recipient).replace(/[<>]/g, "") + '</div>' +
              '<div style="font-size:11px;color:#e2e8f0;"><strong>Subject:</strong> ' + String(emailCard.subject || "").replace(/[<>]/g, "") + '</div>' +
              '<div style="font-size:10.5px;color:#94a3b8;background:#162038;padding:6px 8px;border-radius:6px;border:1px solid #1e293b;max-height:80px;overflow-y:auto;">' + String(emailCard.body || "").replace(/[<>]/g, "") + '</div>' +
              '<div style="display:flex;gap:6px;margin-top:2px;">' +
                '<a href="' + String(emailCard.gmailComposeUrl || "#") + '" target="_blank" rel="noopener" style="flex:1;text-align:center;background:#059669;color:#fff;padding:5px 8px;border-radius:6px;text-decoration:none;font-size:10.5px;font-weight:700;">Mở Gmail Web ↗</a>' +
                '<a href="' + String(emailCard.mailtoUrl || "#") + '" style="flex:1;text-align:center;background:#1e293b;color:#38bdf8;border:1px solid #38bdf8;padding:5px 8px;border-radius:6px;text-decoration:none;font-size:10.5px;font-weight:700;">Gửi Mail Client ✉️</a>' +
              '</div>';
            return wrap;
          };

          const buildCaptchaCardDom = (captchaCard) => {
            if (!captchaCard) return null;
            const wrap = document.createElement("div");
            wrap.className = "__oc_inchat_captcha_card";
            wrap.style.cssText = "margin-top:8px;background:#0f172a;border:1.5px solid #f59e0b;border-radius:10px;padding:10px;white-space:normal;display:flex;flex-direction:column;gap:5px;";
            const pt = captchaCard.clickPoint ? "(" + captchaCard.clickPoint.x + ", " + captchaCard.clickPoint.y + ")" : "(auto)";
            wrap.innerHTML =
              '<div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #1e293b;padding-bottom:5px;">' +
                '<strong style="color:#fbbf24;font-size:11.5px;">🛡️ Biometric CAPTCHA Verifier</strong>' +
                '<span style="font-size:9.5px;background:rgba(245,158,11,0.2);color:#fde68a;padding:2px 6px;border-radius:999px;">isTrusted: true</span>' +
              '</div>' +
              '<div style="font-size:11px;color:#e2e8f0;">Loại: <strong>' + String(captchaCard.challengeType || "none") + '</strong> (' + String(captchaCard.label || "") + ')</div>' +
              '<div style="font-size:10.5px;color:#94a3b8;">Quỹ đạo Bezier Fitts&#39;s Law: <strong>' + Number(captchaCard.trajectorySteps || 0) + ' bước</strong> tới tọa độ ' + pt + '</div>';
            return wrap;
          };

          const buildUploadCardDom = (uploadCard) => {
            if (!uploadCard || !uploadCard.fileName) return null;
            const wrap = document.createElement("div");
            wrap.className = "__oc_inchat_upload_card";
            wrap.style.cssText = "margin-top:8px;background:#0f172a;border:1.5px solid #38bdf8;border-radius:10px;padding:9px 10px;white-space:normal;display:flex;justify-content:space-between;align-items:center;";
            wrap.innerHTML =
              '<div>' +
                '<div style="font-size:11.5px;font-weight:700;color:#38bdf8;">📎 ' + String(uploadCard.fileName).replace(/[<>]/g, "") + '</div>' +
                '<div style="font-size:10px;color:#94a3b8;">' + (uploadCard.injectedToPage ? "✓ Đã bơm trực tiếp vào ô <input type=file> trên web" : "✓ Đã đính kèm vào bộ nhớ ngữ cảnh AI") + '</div>' +
              '</div>' +
              '<span style="font-size:10px;background:#0c4a6e;color:#e0f2fe;padding:3px 7px;border-radius:6px;font-weight:700;">' + Math.max(1, Math.round((uploadCard.size || 0) / 1024)) + ' KB</span>';
            return wrap;
          };

          const buildAgiExecCardDom = (execCard) => {
            if (!execCard || !execCard.code) return null;
            const wrap = document.createElement("div");
            wrap.className = "__oc_inchat_agi_exec_card";
            wrap.style.cssText = "margin-top:8px;background:#0f172a;border:1.5px solid #10b981;border-radius:10px;padding:10px;white-space:normal;display:flex;flex-direction:column;gap:6px;";
            const dlBtnHtml = execCard.downloadUrl
              ? '<a href="' + String(execCard.downloadUrl) + '" download="' + String(execCard.fileName || "opencode-export.txt").replace(/[^a-zA-Z0-9_.-]+/g, "-") + '" style="margin-top:4px;display:inline-block;text-align:center;background:#059669;color:#fff;padding:5px 10px;border-radius:6px;text-decoration:none;font-size:10.5px;font-weight:700;">⬇ Tải ' + String(execCard.fileName || "File") + '</a>'
              : "";
            wrap.innerHTML =
              '<div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #1e293b;padding-bottom:5px;">' +
                '<strong style="color:#34d399;font-size:11.5px;">⚡ ' + String(execCard.code) + ' • ' + String(execCard.title || "").replace(/[<>]/g, "") + '</strong>' +
                '<span style="font-size:9px;background:rgba(16,185,129,0.2);color:#6ee7b7;padding:2px 6px;border-radius:999px;font-weight:700;">ACTIVE • ' + String(execCard.tokenCost || "0 tok") + '</span>' +
              '</div>' +
              '<div style="font-size:11px;color:#e2e8f0;line-height:1.45;">' + String(execCard.summary || "").replace(/[<>]/g, "") + '</div>' +
              dlBtnHtml;
            return wrap;
          };

          const buildFeaturesCardDom = (featuresCard) => {
            if (!featuresCard || !Array.isArray(featuresCard.features)) return null;
            const wrap = document.createElement("div");
            wrap.className = "__oc_inchat_features_card";
            wrap.style.cssText = "margin-top:8px;background:#0f172a;border:1.5px solid #38bdf8;border-radius:10px;padding:10px;white-space:normal;display:flex;flex-direction:column;gap:6px;max-height:290px;overflow-y:auto;";
            const head = document.createElement("div");
            head.style.cssText = "display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #1e293b;padding-bottom:5px;";
            head.innerHTML =
              '<strong style="color:#38bdf8;font-size:11.5px;">🚀 ' + featuresCard.activeCount + '/' + featuresCard.totalFeatures + ' tính năng khả dụng</strong>' +
              '<span style="font-size:9.5px;color:#94a3b8;">Mục còn lại đang tắt</span>';
            wrap.appendChild(head);

            featuresCard.features.forEach((f) => {
              const row = document.createElement("div");
              row.style.cssText = "font-size:10.5px;background:#162038;border:1px solid #263554;border-radius:6px;padding:5px 7px;display:flex;justify-content:space-between;align-items:center;gap:6px;";
              const left = document.createElement("div");
              left.style.cssText = "display:flex;flex-direction:column;gap:2px;min-width:0;flex:1;";
              left.innerHTML =
                '<div style="font-weight:700;color:#f8fafc;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">#' + f.id + ' [' + String(f.code || ("F" + f.id)) + '] ' + String(f.title).replace(/[<>]/g, "") + '</div>' +
                '<div style="font-size:9.5px;color:#94a3b8;">' + String(f.category || "AGI") + ' • ' + String(f.tokenCost || "0 tok") + '</div>';
              const right = document.createElement("div");
              right.style.cssText = "display:flex;align-items:center;gap:4px;flex-shrink:0;";
              const badge = document.createElement("span");
              badge.style.cssText = f.status === "ACTIVE"
                ? "font-size:8.5px;padding:1px 5px;border-radius:4px;background:rgba(16,185,129,0.2);color:#34d399;font-weight:700;"
                : "font-size:8.5px;padding:1px 5px;border-radius:4px;background:rgba(148,163,184,0.16);color:#94a3b8;font-weight:700;";
              badge.textContent = f.status || "ACTIVE";
              const runBtn = document.createElement("button");
              runBtn.type = "button";
              runBtn.className = "__oc_run_feature_btn";
              runBtn.setAttribute("data-feature-id", String(f.id));
              runBtn.style.cssText = "border:1px solid #0284c7;background:#0c4a6e;color:#e0f2fe;border-radius:5px;padding:2px 6px;font-size:9.5px;font-weight:700;cursor:pointer;";
              runBtn.disabled = f.status !== "ACTIVE";
              runBtn.textContent = f.status === "ACTIVE" ? "▶ Chạy" : "Tắt";
              runBtn.addEventListener("click", (ev) => {
                if (ev.isTrusted !== true || runBtn.disabled) return;
                if (typeof sendPromptFromPanel === "function") {
                  sendPromptFromPanel(f.samplePrompt || ("/f" + f.id));
                }
              });
              right.appendChild(badge);
              right.appendChild(runBtn);
              row.appendChild(left);
              row.appendChild(right);
              wrap.appendChild(row);
            });
            return wrap;
          };

          const appendTurnDom = (t) => {
            if (!msgBox || !t) return;
            const pending = msgBox.querySelector("#__oc_sp_pending");
            if (pending) pending.remove();
            if (t.userPrompt) {
              const u = document.createElement("div");
              u.style.cssText = "background:linear-gradient(135deg,#1e3a8a,#312e81);color:#f8fafc;padding:8px 11px;border-radius:12px 12px 4px 12px;margin-left:auto;max-width:88%;font-size:12px;line-height:1.45;border:1px solid #3b82f6;white-space:pre-wrap;word-break:break-word;";
              u.textContent = t.userPrompt;
              msgBox.appendChild(u);
            }
            if (t.assistantReply) {
              const a = document.createElement("div");
              a.style.cssText = "background:#162038;color:#e2e8f0;padding:9px 11px;border-radius:12px 12px 12px 4px;margin-right:auto;max-width:96%;font-size:12px;line-height:1.5;border:1px solid #263554;white-space:pre-wrap;word-break:break-word;";
              const textSpan = document.createElement("div");
              textSpan.textContent = t.assistantReply;
              a.appendChild(textSpan);

              const emailCard = buildEmailCardDom(t.emailCard);
              if (emailCard) a.appendChild(emailCard);

              const captchaCard = buildCaptchaCardDom(t.captchaCard);
              if (captchaCard) a.appendChild(captchaCard);

              const uploadCard = buildUploadCardDom(t.uploadCard);
              if (uploadCard) a.appendChild(uploadCard);

              const agiExecCard = buildAgiExecCardDom(t.agiExecCard);
              if (agiExecCard) a.appendChild(agiExecCard);

              const featuresCard = buildFeaturesCardDom(t.featuresCard);
              if (featuresCard) a.appendChild(featuresCard);

              const slideCard = buildSlideDeckCardDom(t.slides, t.pptTopic);
              if (slideCard) a.appendChild(slideCard);

              const wordCard = buildWordCardDom(t.wordCard);
              if (wordCard) a.appendChild(wordCard);

              const tabGroupCard = buildTabGroupsCardDom(t.tabGroups);
              if (tabGroupCard) a.appendChild(tabGroupCard);

              if (Array.isArray(t.toolTrace) && t.toolTrace.length) {
                const tr = document.createElement("div");
                tr.style.cssText = "display:flex;flex-wrap:wrap;gap:4px;margin-top:6px;white-space:normal;";
                if (t.tokenStats && typeof t.tokenStats.savedPercent === "number") {
                  const tk = document.createElement("span");
                  tk.className = "__oc_token_saver_pill";
                  tk.style.cssText = "font-size:9.5px;background:rgba(16,185,129,0.18);color:#34d399;border:1px solid rgba(16,185,129,0.4);padding:2px 6px;border-radius:999px;font-weight:700;";
                  tk.textContent = "⚡ ~" + (t.tokenStats.distilledTokens || 0) + " tok (-" + t.tokenStats.savedPercent + "%)";
                  tr.appendChild(tk);
                }
                t.toolTrace.forEach((s) => {
                  const sp = document.createElement("span");
                  sp.style.cssText = "font-size:10px;background:#0f172a;color:#38bdf8;border:1px solid #1e3a8a;padding:2px 6px;border-radius:999px;";
                  sp.textContent = "✓ " + s.tool;
                  tr.appendChild(sp);
                });
                a.appendChild(tr);
              }
              msgBox.appendChild(a);
            }
            msgBox.scrollTop = msgBox.scrollHeight;
            if (statusEl) statusEl.textContent = "✓ Đã hoàn tất • " + String(t.model || cfg.currentModelName || "Gemini");
            try { window.getSelection()?.removeAllRanges(); } catch (_) {}
          };

          sendPromptFromPanel = (rawText) => {
            const txt = String(rawText || "").trim();
            if (!txt) return;
            if (inputEl) inputEl.value = "";
            if (statusEl) statusEl.textContent = "⏳ Đang điều khiển trình duyệt…";
            const pending = document.createElement("div");
            pending.id = "__oc_sp_pending";
            pending.style.cssText = "background:#1e293b;color:#38bdf8;padding:7px 10px;border-radius:9px;font-size:11.5px;border:1px dashed #38bdf8;";
            pending.textContent = "⏳ Đang thực thi: " + txt;
            msgBox.appendChild(pending);
            msgBox.scrollTop = msgBox.scrollHeight;
            console.info("__OC_CHAT_CMD__:" + JSON.stringify({ type: "chat", prompt: txt }));
          };

          window.__ocPushChatTurn = appendTurnDom;
          if (Array.isArray(cfg.recentTurns)) {
            cfg.recentTurns.forEach(appendTurnDom);
          }

          // Live Model Switcher event handler (0 LLM tokens)
          modelSelectEl?.addEventListener("change", (ev) => {
            if (ev.isTrusted !== true) return;
            const val = String(modelSelectEl.value || "gemini:gemini-3.8-flash");
            const parts = val.split(":");
            const provider = parts[0] || "gemini";
            const model = parts.slice(1).join(":") || "gemini-3.8-flash";
            if (statusEl) statusEl.textContent = "🔄 Đã đổi sang " + model;
            console.info("__OC_CHAT_CMD__:" + JSON.stringify({ type: "switch_model", provider, model }));
          });

          // Voice Command button handler (F21: Vietnamese Web Speech API -> 0-Token Command)
          voiceBtnEl?.addEventListener("click", (ev) => {
            if (ev.isTrusted !== true) return;
            const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
            if (SR) {
              try {
                const rec = new SR();
                rec.lang = "vi-VN";
                rec.interimResults = false;
                if (statusEl) statusEl.textContent = "🎙️ Đang nghe lệnh tiếng Việt…";
                rec.onresult = (ev) => {
                  const transcript = ev?.results?.[0]?.[0]?.transcript || "";
                  if (transcript) {
                    sendPromptFromPanel(transcript);
                  }
                };
                rec.onerror = () => {
                  sendPromptFromPanel("/f21 kích hoạt nhận diện giọng nói tiếng việt");
                };
                rec.start();
                return;
              } catch (_) {}
            }
            sendPromptFromPanel("/f21 kích hoạt nhận diện giọng nói tiếng việt");
          });

          // Attach user-selected files to AI context. Host-page file inputs are
          // never populated from this panel; page upload is a separate action.
          uploadBtnEl?.addEventListener("click", (ev) => {
            if (ev.isTrusted !== true) return;
            fileInputEl?.click();
          });
          fileInputEl?.addEventListener("change", (ev) => {
            if (ev.isTrusted !== true) return;
            const files = Array.from(fileInputEl.files || []);
            if (!files.length) return;
            files.forEach((file) => {
              renderUploadChip(file.name, file.size);
              const reader = new FileReader();
              reader.onload = () => {
                const resStr = String(reader.result || "");
                const base64Part = resStr.includes(",") ? resStr.split(",")[1] : "";
                let textExcerpt = "";
                try {
                  if (String(file.type || "").indexOf("text/") === 0 || /\\.(txt|md|csv|json|js|py|html)$/i.test(file.name)) {
                    textExcerpt = atob(base64Part).slice(0, 1500);
                  }
                } catch (_) {}
                if (statusEl) statusEl.textContent = "📎 Đã tải lên: " + file.name;
                console.info(
                  "__OC_CHAT_CMD__:" +
                    JSON.stringify({
                      type: "upload_file",
                      fileName: file.name,
                      mimeType: file.type || "application/octet-stream",
                      size: file.size,
                      base64Content: base64Part.slice(0, 65536),
                      textExcerpt
                    })
                );
              };
              reader.readAsDataURL(file);
            });
          });

          panel.querySelector("#__oc_sp_send")?.addEventListener("click", (ev) => {
            if (ev.isTrusted !== true) return;
            sendPromptFromPanel(inputEl?.value || "");
          });
          inputEl?.addEventListener("keydown", (ev) => {
            if (ev.isTrusted !== true) return;
            if (ev.key === "Enter" && !ev.shiftKey) {
              ev.preventDefault();
              sendPromptFromPanel(inputEl.value);
            }
          });
          panel.querySelectorAll(".__oc_sp_quick").forEach((btn) => {
            btn.addEventListener("click", (ev) => {
              if (ev.isTrusted !== true) return;
              sendPromptFromPanel(btn.getAttribute("data-prompt") || "");
            });
          });
          panel.querySelector("#__oc_sp_group_tabs")?.addEventListener("click", (ev) => {
            if (ev.isTrusted !== true) return;
            sendPromptFromPanel("gom nhóm các tab đang mở theo chủ đề");
          });
          panel.querySelector("#__oc_sp_close")?.addEventListener("click", () => {
            panel.remove();
            applyPageShift(false);
          });

          return { mounted: true, mode: panel.dataset.mode, side: "right" };
        })()`,
        returnByValue: true
      });
      mounted = Boolean(evalRes?.result?.value?.mounted);
    } catch (_) {}
  }
  return {
    ok: true,
    skill: "sidepanel_dock",
    mode,
    side: dockSide,
    open,
    mounted
  };
}

