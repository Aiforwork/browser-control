// Adaptive Canvas Web-App UI Helper Hints & Automation Recipes (Wave 3/v2).
//
// Keeps UI interaction logic generic across random web canvas apps while encoding
// exact empirically-verified recipes for Kleki (`kleki.com`):
//   - brush mode tabs (`Bút mực` / `Hòa trộn` / `Phác thảo` / `Tẩy`)
//   - `#` manual hex popover (`Control+A`, type `#RRGGBB`, close via `×` / Escape)
//   - class-agnostic slider detection + `balanced` pointer drag using Kleki's
//     quadratic size curve `ratio = sqrt(px / 200)`

/**
 * Return structured DOM probe & interaction hints tailored to Kleki.
 */
export function buildKlekiUiCommands({ color = null, brushSizePx = null, opacity = null, toolHint = "brush" } = {}) {
  const modeTitleMap = {
    brush: ["Bút mực", "Pen"],
    blend: ["Hòa trộn", "Blend"],
    pencil: ["Bút mực", "Pen"],
    sketchy: ["Phác thảo", "Sketchy"],
    eraser: ["Tẩy [E]", "Eraser [E]"],
  };
  const desiredTitles = modeTitleMap[String(toolHint || "brush").toLowerCase()] ?? modeTitleMap.brush;
  const clampedPx = brushSizePx !== null && brushSizePx !== undefined
    ? Math.max(1, Math.min(200, Number(brushSizePx)))
    : null;
  const clampedOpacity = opacity !== null && opacity !== undefined
    ? Math.max(0.05, Math.min(1, Number(opacity)))
    : null;

  return {
    app: "kleki",
    selectMainBrushToolExpr: `(() => {
      const inkVisible = [...document.querySelectorAll('[title="Bút mực"], [title="Pen"]')].some((el) => {
        const r = el.getBoundingClientRect?.();
        return r && r.width > 0 && r.height > 0;
      });
      const activeToolTitle = document.querySelector('[title*="Nhấp lại để xem thêm công cụ" i], [title*="Click again" i]')?.getAttribute('title') || '';
      if (inkVisible && !/Thùng sơn|Paint Bucket/i.test(activeToolTitle)) {
        return { selected: 'already-brush' };
      }
      const btn = [...document.querySelectorAll('[title="Cọ vẽ"], [title="Brush"]')].find((b) => {
        const r = b.getBoundingClientRect?.();
        const t = b.getAttribute?.('title') || '';
        return r && r.width > 0 && r.height > 0 && !t.includes('/') && !/Thùng sơn/i.test(t);
      });
      if (btn) { btn.click?.(); return { selected: btn.title || 'brush-tool' }; }
      return { selected: null };
    })()`,
    selectBrushTabExpr: `(() => {
      const titles = ${JSON.stringify(desiredTitles)};
      const tab = titles.map((t) => document.querySelector('[title="' + t + '"]')).find(Boolean);
      if (tab) { tab.click(); return { selected: tab.title }; }
      return { selected: null };
    })()`,
    openHexButtonExpr: `(() => {
      const btns = [...document.querySelectorAll('.color-picker-preview-button')];
      const el = btns.find((b) => (b.textContent || '').trim() === '#') || document.querySelector('[title="Nhập màu thủ công"], [title*="manual" i]');
      if (!el) return null;
      const alreadyOpen = [...document.querySelectorAll('input[type="text"], input:not([type])')].some((i) => {
        const r = i.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && /^#?[0-9a-f]{3,8}$/i.test((i.value || '').trim());
      });
      if (!alreadyOpen) el.click?.();
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), domOpened: true };
    })()`,
    hexInputAndCloseExpr: `(() => {
      const targetHex = ${JSON.stringify(color ? (String(color).startsWith("#") ? String(color) : `#${color}`) : "")};
      const inp = [...document.querySelectorAll('input[type="text"], input:not([type])')].find((i) => {
        const r = i.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && /^#?[0-9a-f]{3,8}$/i.test((i.value || '').trim());
      });
      if (!inp) return null;
      inp.focus();
      if (targetHex) {
        const proto = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
        proto?.set?.call(inp, targetHex);
        inp.value = targetHex;
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.dispatchEvent(new Event('change', { bubbles: true }));
      }
      const closeEl = document.querySelector('.popup-x');
      if (closeEl) {
        closeEl.click?.();
        return { appliedDom: Boolean(targetHex), closePt: null };
      }
      inp.select?.();
      const pop = inp.closest('[class*="popup"], [class*="dialog"], div[style*="position"]') || inp.parentElement?.parentElement;
      const closeBtn = pop
        ? [...pop.querySelectorAll('button, [role="button"], div, span')].find((el) => {
            const t = (el.textContent || '').trim();
            const title = el.getAttribute?.('title') || '';
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.width <= 48 && r.height > 0 && r.height <= 48 && (t === '×' || t === '✕' || t === 'X' || /close|đóng/i.test(title));
          })
        : null;
      const cr = closeBtn?.getBoundingClientRect();
      return {
        appliedDom: Boolean(targetHex),
        closePt: cr ? { x: Math.round(cr.x + cr.width / 2), y: Math.round(cr.y + cr.height / 2) } : null,
      };
    })()`,
    desiredHex: color ? (String(color).startsWith("#") ? String(color) : `#${color}`) : null,
    sliderDragPlanExpr: `(() => {
      const findBoxByLabel = (re) => {
        const labels = [...document.querySelectorAll('*')].filter((el) => el.children.length === 0 && re.test((el.textContent || '').trim()));
        for (const label of labels) {
          let b = label;
          while (b && b.parentElement && b.getBoundingClientRect().width < 170) b = b.parentElement;
          const r = b?.getBoundingClientRect();
          if (r && r.width >= 170 && r.height >= 16 && r.height <= 45) {
            return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), text: (b.textContent || '').trim() };
          }
        }
        return null;
      };
      return {
        size: findBoxByLabel(/K.ch th..c|Size/i),
        opacity: findBoxByLabel(/Độ mờ|.. m. ..c|Opacity/i),
      };
    })()`,
    // Empirically calibrated to Kleki's sliders: size ≈ 1 + 199*t^2, opacity ≈ t^1.62
    // Allow true 1px fineliner (`ratio = 0`) when requested <= 1.05px
    desiredSizeRatio: clampedPx !== null
      ? (clampedPx <= 1.05 ? 0 : Math.max(0.01, Math.min(0.98, Math.sqrt(Math.max(0, clampedPx - 1) / 199))))
      : null,
    desiredOpacityRatio: clampedOpacity !== null
      ? Math.max(0.02, Math.min(1, Math.pow(clampedOpacity, 0.617)))
      : null,
    disablePressureSensitivityExpr: `(() => {
      const btns = [...document.querySelectorAll('.kl-box-toggle--active')].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && /lực nhấn|pressure/i.test(el.getAttribute('title') || '');
      });
      btns.forEach((b) => b.click());
      return btns.length;
    })()`,
    readStabilizerExpr: `(() => {
      const btn = document.querySelector('button[name="stabilizer-strength"]');
      if (!btn) return null;
      const lbl = btn.querySelector('.St2lzG_label')?.textContent?.trim();
      return lbl ?? '';
    })()`,
    openStabilizerExpr: `(() => {
      const btn = document.querySelector('button[name="stabilizer-strength"]');
      if (!btn) return false;
      btn.click();
      return true;
    })()`,
    pickStabilizerZeroExpr: `(() => {
      const opt = [...document.querySelectorAll('[role="option"]')].find((el) => (el.textContent || '').trim() === '0');
      if (!opt) return false;
      opt.click();
      return true;
    })()`,
  };
}

/**
 * Execute verified Kleki brush + color + size + opacity setup over bridge (`callTool`).
 */
export async function applyKlekiToolStyle(callTool, target, {
  color = null,
  brushSizePx = null,
  opacity = null,
  toolHint = "brush",
  prevStyle = null,
  delay = (ms) => new Promise((r) => setTimeout(r, ms)),
} = {}) {
  const plan = buildKlekiUiCommands({ color, brushSizePx, opacity, toolHint });
  const prev = prevStyle?.applied ?? prevStyle;

  // 1. Ensure main Kleki tool is Brush (leaving Paint Bucket if active), then select brush tab (`Bút mực`, `Hòa trộn`, ...)
  const normalizedHint = String(toolHint || "brush").toLowerCase();
  const prevTabKey = prev?.toolHint === "pencil" ? "brush" : prev?.toolHint;
  const nextTabKey = normalizedHint === "pencil" ? "brush" : normalizedHint;
  if (normalizedHint !== "bucket" && (!prev || prevTabKey !== nextTabKey)) {
    const mainRes = await callTool("evaluate", { ...target, expression: plan.selectMainBrushToolExpr }).catch(() => null);
    if (!mainRes?.data?.value?.selected) {
      await callTool("press_key", { ...target, key: "b" }).catch(() => null);
      await delay(60);
      const checkRes = await callTool("evaluate", { ...target, expression: plan.selectMainBrushToolExpr }).catch(() => null);
      if (!checkRes?.data?.value?.selected) {
        // Fallback: click Kleki's top tool dropdown (`Thùng sơn [G]`) and pick `Cọ vẽ` / `Brush`
        await callTool("evaluate", {
          ...target,
          expression: `(() => {
            const top = document.querySelector('[title*="Nhấp lại để xem thêm công cụ" i], [title*="Click again" i]');
            top?.click?.();
            return Boolean(top);
          })()`,
        }).catch(() => null);
        await delay(60);
        await callTool("evaluate", { ...target, expression: plan.selectMainBrushToolExpr }).catch(() => null);
      }
    }
    await delay(40);
    await callTool("evaluate", { ...target, expression: plan.selectBrushTabExpr }).catch(() => null);
    await delay(50);
    await callTool("evaluate", { ...target, expression: plan.disablePressureSensitivityExpr }).catch(() => null);
    const stabCur = await callTool("evaluate", { ...target, expression: plan.readStabilizerExpr }).catch(() => null);
    if (stabCur?.data?.value !== undefined && stabCur?.data?.value !== null && String(stabCur.data.value) !== "0") {
      await callTool("evaluate", { ...target, expression: plan.openStabilizerExpr }).catch(() => null);
      await delay(45);
      await callTool("evaluate", { ...target, expression: plan.pickStabilizerZeroExpr }).catch(() => null);
    }
    await delay(30);
  }

  // 2. Apply manual `#RRGGBB` color & close popup cleanly only when hex changed
  if (plan.desiredHex && (!prev || String(prev.color || "").toLowerCase() !== plan.desiredHex.toLowerCase())) {
    const hashRes = await callTool("evaluate", { ...target, expression: plan.openHexButtonExpr }).catch(() => null);
    const hashPt = hashRes?.data?.value;
    if (hashPt) {
      if (!hashPt.domOpened) {
        await callTool("click", { ...target, x: hashPt.x, y: hashPt.y });
      }
      await delay(50);
      const modalRes = await callTool("evaluate", { ...target, expression: plan.hexInputAndCloseExpr }).catch(() => null);
      const modal = modalRes?.data?.value;
      if (modal) {
        if (!modal.appliedDom) {
          await callTool("press_key", { ...target, key: "Control+A" });
          await callTool("type", { ...target, text: plan.desiredHex, submit: false });
          await delay(30);
          if (modal.closePt) {
            await callTool("click", { ...target, x: modal.closePt.x, y: modal.closePt.y });
          } else {
            await callTool("press_key", { ...target, key: "Escape" }).catch(() => {});
          }
          await delay(50);
        }
      } else {
        await callTool("press_key", { ...target, key: "Escape" }).catch(() => {});
      }
    }
  }

  // 3. Drag Kleki's sliders horizontally only for dimensions that meaningfully changed
  const needSize = plan.desiredSizeRatio !== null && (!prev || Math.abs((Number(prev.brushSizePx) || 0) - Number(brushSizePx)) >= 0.35);
  const needOpacity = plan.desiredOpacityRatio !== null && (!prev || Math.abs((Number(prev.opacity) ?? 1) - Number(opacity)) >= 0.025);
  if (needSize || needOpacity) {
    const sRes = await callTool("evaluate", { ...target, expression: plan.sliderDragPlanExpr }).catch(() => null);
    const sliders = sRes?.data?.value;
    const dragSlider = async (rect, ratio) => {
      if (!rect || rect.w < 20 || ratio === null) return;
      const cy = Math.round(rect.y + rect.h * 0.5);
      // Start far enough away (>30px) so Kleki's drag listener always commits target ratio
      const startRatio = ratio < 0.45 ? 0.72 : 0.12;
      const startX = Math.round(rect.x + Math.max(6, Math.min(rect.w - 6, rect.w * startRatio)));
      const endPad = ratio >= 0.99 || ratio <= 0.02 ? 0 : 6;
      const endX = ratio <= 0.005
        ? Math.round(rect.x)
        : ratio >= 0.995
          ? Math.round(rect.x + rect.w - 1)
          : Math.round(rect.x + Math.max(endPad, Math.min(rect.w - endPad, rect.w * ratio)));
      await callTool("stroke_path", {
        ...target,
        pointerMode: "mouse",
        pace: "balanced",
        hoverTransit: false,
        points: [[startX, cy], [endX, cy]],
        style: "raw",
      });
      await delay(40);
    };
    if (needSize && sliders?.size) {
      await dragSlider(sliders.size, plan.desiredSizeRatio);
    }
    if (needOpacity && sliders?.opacity) {
      await dragSlider(sliders.opacity, plan.desiredOpacityRatio);
    }
  }

  return { ok: true, applied: { toolHint, color: plan.desiredHex, brushSizePx, opacity } };
}

// ============================================================================
// Multi-Site Adaptive Canvas UI Adapters (Kleki / JS Paint / Excalidraw /
// Photopea / Generic HTML5 Canvas)
// ============================================================================

const NAMED_COLORS = {
  black: [0, 0, 0],
  white: [255, 255, 255],
  red: [255, 0, 0],
  lime: [0, 255, 0],
  green: [0, 128, 0],
  blue: [0, 0, 255],
  yellow: [255, 255, 0],
  cyan: [0, 255, 255],
  aqua: [0, 255, 255],
  magenta: [255, 0, 255],
  fuchsia: [255, 0, 255],
  orange: [255, 165, 0],
  purple: [128, 0, 128],
  pink: [255, 192, 203],
  brown: [165, 42, 42],
  gray: [128, 128, 128],
  grey: [128, 128, 128],
  silver: [192, 192, 192],
  maroon: [128, 0, 0],
  navy: [0, 0, 128],
  teal: [0, 128, 128],
  olive: [128, 128, 0],
};

function parseColorToRgb(color) {
  if (!color) return null;
  const s = String(color).trim().toLowerCase();
  if (!s) return null;
  if (NAMED_COLORS[s]) {
    const [r, g, b] = NAMED_COLORS[s];
    return { r, g, b };
  }
  const hexMatch = s.match(/^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
  if (hexMatch) {
    let h = hexMatch[1];
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    const n = parseInt(h.slice(0, 6), 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }
  const rgbMatch = s.match(/rgba?\(\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)/i);
  if (rgbMatch) {
    return {
      r: Math.max(0, Math.min(255, Math.round(Number(rgbMatch[1])))),
      g: Math.max(0, Math.min(255, Math.round(Number(rgbMatch[2])))),
      b: Math.max(0, Math.min(255, Math.round(Number(rgbMatch[3])))),
    };
  }
  return null;
}

function normalizeHexColor(color) {
  const rgb = parseColorToRgb(color);
  if (!rgb) {
    if (!color) return null;
    const raw = String(color).trim();
    return raw ? (raw.startsWith("#") ? raw : `#${raw}`) : null;
  }
  const toHex = (v) => v.toString(16).padStart(2, "0");
  return `#${toHex(rgb.r)}${toHex(rgb.g)}${toHex(rgb.b)}`;
}

// Shared browser-context snippets injected into `evaluate` expressions so DOM
// color parsing, visibility checks, and React-safe value setting stay DRY.
const BROWSER_DOM_HELPERS = `
  const isVisible = (el) => {
    if (!el) return false;
    try {
      if (typeof getComputedStyle === 'function') {
        const cs = getComputedStyle(el);
        if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0')) return false;
      }
    } catch {}
    const r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    return !r || (r.width > 0 && r.height > 0);
  };
  const setReactInputValue = (el, val) => {
    if (!el) return false;
    const setter = (typeof window !== 'undefined' && window.HTMLInputElement && window.HTMLInputElement.prototype)
      ? Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
      : null;
    if (setter) setter.call(el, String(val));
    else el.value = String(val);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };
  const NAMED = ${JSON.stringify(NAMED_COLORS)};
  const parseRgb = (raw) => {
    if (!raw) return null;
    const s = String(raw).trim().toLowerCase();
    if (!s || s === 'transparent' || s === 'none') return null;
    if (NAMED[s]) return { r: NAMED[s][0], g: NAMED[s][1], b: NAMED[s][2] };
    const hm = s.match(/#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})\\b/i);
    if (hm) {
      let h = hm[1];
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      const n = parseInt(h.slice(0, 6), 16);
      return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
    }
    const rm = s.match(/rgba?\\(\\s*([0-9.]+)\\s*[,\\s]\\s*([0-9.]+)\\s*[,\\s]\\s*([0-9.]+)(?:\\s*[,/]\\s*([0-9.]+))?/i);
    if (rm) {
      if (rm[4] !== undefined && Number(rm[4]) === 0) return null;
      return { r: Math.round(Number(rm[1])), g: Math.round(Number(rm[2])), b: Math.round(Number(rm[3])) };
    }
    for (const [name, rgb] of Object.entries(NAMED)) {
      if (new RegExp('\\\\b' + name + '\\\\b', 'i').test(s)) return { r: rgb[0], g: rgb[1], b: rgb[2] };
    }
    return null;
  };
  const rgbDist = (a, b) => {
    const dr = a.r - b.r;
    const dg = a.g - b.g;
    const db = a.b - b.b;
    return dr * dr + dg * dg + db * db;
  };
  const getLabelText = (el) => {
    const parts = [
      el.getAttribute?.('aria-label') || '',
      el.getAttribute?.('name') || '',
      el.getAttribute?.('id') || '',
      el.getAttribute?.('title') || '',
    ];
    if (el.id) {
      const lbl = document.querySelector('label[for="' + el.id.replace(/"/g, '\\\\"') + '"]');
      if (lbl) parts.push(lbl.textContent || '');
    }
    if (el.labels && el.labels.length) {
      for (const l of el.labels) parts.push(l.textContent || '');
    }
    const wrapLabel = el.closest?.('label');
    if (wrapLabel) parts.push(wrapLabel.textContent || '');
    if (el.parentElement) {
      const siblings = [...(el.parentElement.children || [])].filter((c) => c !== el && (c.tagName === 'LABEL' || c.tagName === 'SPAN'));
      for (const s of siblings) parts.push(s.textContent || '');
      if (parts.join(' ').trim().length < 2) parts.push(el.parentElement.textContent || '');
    }
    return parts.join(' ').trim();
  };
`;

/**
 * Identify the active drawing web application from its URL or app hint.
 * @returns {"kleki" | "jspaint" | "excalidraw" | "photopea" | "generic"}
 */
export function detectCanvasApp(url) {
  const raw = String(url ?? "").trim();
  if (!raw) return "generic";
  let host = "";
  let path = "";
  try {
    const parsed = new URL(raw);
    host = parsed.hostname.toLowerCase();
    path = parsed.pathname.toLowerCase();
  } catch {
    host = raw.toLowerCase();
  }
  if (/(^|\.)kleki\.com$|\bkleki\b/.test(host) || /\/kleki(\/|$)/.test(path)) return "kleki";
  if (/(^|\.)jspaint\.app$|\bjspaint\b/.test(host) || /\/jspaint(\/|$)/.test(path)) return "jspaint";
  if (/(^|\.)excalidraw\.com$|\bexcalidraw\b/.test(host) || /\/excalidraw(\/|$)/.test(path)) return "excalidraw";
  if (/(^|\.)photopea\.com$|\bphotopea\b/.test(host) || /\/photopea(\/|$)/.test(path)) return "photopea";
  return "generic";
}

function buildSwatchPickSnippet(targetRgbVar, selectorExpr) {
  return `
    let bestSwatch = null;
    let bestDist = Infinity;
    let bestRaw = null;
    for (const el of ${selectorExpr}) {
      if (!isVisible(el)) continue;
      if (/\b(?:current-colors|color-selection|foreground-color|background-color)\b/.test(String(el.className || ''))) continue;
      const r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
      if (r && (r.width > 140 || r.height > 140)) continue;
      const rawCandidates = [
        el.getAttribute?.('data-color'),
        el.style?.backgroundColor,
        el.style?.background,
        (typeof getComputedStyle === 'function' ? getComputedStyle(el)?.backgroundColor : null),
        el.getAttribute?.('aria-label'),
        el.getAttribute?.('title'),
      ];
      let parsed = null;
      let rawUsed = null;
      for (const cand of rawCandidates) {
        parsed = parseRgb(cand);
        if (parsed) { rawUsed = cand; break; }
      }
      if (!parsed) {
        const cv = el.tagName === 'CANVAS' ? el : el.querySelector?.('canvas');
        if (cv && cv.width > 0 && cv.height > 0) {
          try {
            const ctx = cv.getContext?.('2d');
            if (ctx) {
              const px = ctx.getImageData(Math.floor(cv.width / 2), Math.floor(cv.height / 2), 1, 1).data;
              if (px && px[3] > 0) {
                parsed = { r: px[0], g: px[1], b: px[2] };
                rawUsed = 'rgb(' + px[0] + ',' + px[1] + ',' + px[2] + ')';
              }
            }
          } catch {}
        }
      }
      if (!parsed) continue;
      const d = rgbDist(parsed, ${targetRgbVar});
      if (d < bestDist) {
        bestDist = d;
        bestSwatch = el;
        bestRaw = rawUsed;
      }
    }
    if (bestSwatch) {
      try {
        const r = bestSwatch.getBoundingClientRect ? bestSwatch.getBoundingClientRect() : null;
        const cx = r ? r.left + r.width / 2 : 0;
        const cy = r ? r.top + r.height / 2 : 0;
        const base = { bubbles: true, cancelable: true, view: typeof window !== 'undefined' ? window : undefined, button: 0, clientX: cx, clientY: cy };
        if (typeof bestSwatch.dispatchEvent === 'function') {
          if (typeof PointerEvent === 'function') {
            bestSwatch.dispatchEvent(new PointerEvent('pointerdown', { ...base, buttons: 1, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
          }
          if (typeof MouseEvent === 'function') {
            bestSwatch.dispatchEvent(new MouseEvent('mousedown', { ...base, buttons: 1 }));
          }
          if (typeof PointerEvent === 'function') {
            bestSwatch.dispatchEvent(new PointerEvent('pointerup', { ...base, buttons: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
          }
          if (typeof MouseEvent === 'function') {
            bestSwatch.dispatchEvent(new MouseEvent('mouseup', { ...base, buttons: 0 }));
          }
        }
      } catch {}
      bestSwatch.click?.();
      return { mode: 'swatch', applied: bestRaw, distance: bestDist };
    }
  `;
}

/**
 * Build generic React/DOM-safe expressions for arbitrary HTML5 canvas apps.
 */
export function buildGenericCanvasUiCommands({
  color = null,
  brushSizePx = null,
  opacity = null,
  toolHint = "brush",
} = {}) {
  const desiredHex = normalizeHexColor(color);
  const desiredRgb = parseColorToRgb(desiredHex ?? color);
  const normalizedTool = String(toolHint || "brush").toLowerCase();
  const clampedSize = brushSizePx !== null && brushSizePx !== undefined && Number.isFinite(Number(brushSizePx))
    ? Math.max(1, Number(brushSizePx))
    : null;
  const clampedOpacity = opacity !== null && opacity !== undefined && Number.isFinite(Number(opacity))
    ? Math.max(0.01, Math.min(1, Number(opacity)))
    : null;

  const toolPatternMap = {
    brush: "brush|pen|draw|paint",
    pencil: "pencil|pen|draw",
    sketchy: "sketch|pencil|brush",
    blend: "blend|smudge|brush",
    eraser: "eras",
    bucket: "bucket|fill",
  };
  const toolReSrc = toolPatternMap[normalizedTool] ?? toolPatternMap.brush;

  const selectToolExpr = `(() => {
    ${BROWSER_DOM_HELPERS}
    const re = new RegExp(${JSON.stringify(toolReSrc)}, 'i');
    const candidates = [...document.querySelectorAll('[data-tool], [role="button"], button, [aria-label], [title]')];
    const match = candidates.find((el) => {
      if (!isVisible(el)) return false;
      const meta = [el.getAttribute?.('data-tool') || '', el.getAttribute?.('aria-label') || '', el.getAttribute?.('title') || '', (el.textContent || '').trim()].join(' ');
      return re.test(meta);
    });
    if (match) {
      match.click?.();
      return { selected: match.getAttribute?.('data-tool') || match.getAttribute?.('aria-label') || match.getAttribute?.('title') || (match.textContent || '').trim() };
    }
    return { selected: null };
  })()`;

  const setColorExpr = desiredHex && desiredRgb ? `(() => {
    ${BROWSER_DOM_HELPERS}
    const targetHex = ${JSON.stringify(desiredHex)};
    const targetRgb = ${JSON.stringify(desiredRgb)};
    const colorInputs = [...document.querySelectorAll('input[type="color"]')].filter(isVisible);
    if (colorInputs.length > 0) {
      const preferred = colorInputs.find((el) => /color|stroke|brush|fg|foreground|primary/i.test(getLabelText(el))) || colorInputs[0];
      setReactInputValue(preferred, targetHex);
      return { mode: 'color-input', applied: targetHex };
    }
    ${buildSwatchPickSnippet("targetRgb", `document.querySelectorAll('[data-color], [style*="background"], [aria-label]')`)}
    return { mode: null, applied: null };
  })()` : null;

  const setSizeExpr = clampedSize !== null ? `(() => {
    ${BROWSER_DOM_HELPERS}
    const targetSize = ${JSON.stringify(clampedSize)};
    const ranges = [...document.querySelectorAll('input[type="range"]')].filter(isVisible);
    const sizeRange = ranges.find((el) => {
      const lbl = getLabelText(el);
      return /size|width|thickness|radius/i.test(lbl) && !/opacity|alpha/i.test(lbl);
    }) || (ranges.length === 1 && !/opacity|alpha/i.test(getLabelText(ranges[0])) ? ranges[0] : null);
    if (!sizeRange) return { applied: null };
    const min = sizeRange.min !== '' && Number.isFinite(Number(sizeRange.min)) ? Number(sizeRange.min) : 1;
    const max = sizeRange.max !== '' && Number.isFinite(Number(sizeRange.max)) ? Number(sizeRange.max) : 100;
    const clamped = Math.max(min, Math.min(max, targetSize));
    setReactInputValue(sizeRange, clamped);
    return { applied: clamped };
  })()` : null;

  const setOpacityExpr = clampedOpacity !== null ? `(() => {
    ${BROWSER_DOM_HELPERS}
    const targetOpacity = ${JSON.stringify(clampedOpacity)};
    const ranges = [...document.querySelectorAll('input[type="range"]')].filter(isVisible);
    const opRange = ranges.find((el) => /opacity|alpha/i.test(getLabelText(el)));
    if (!opRange) return { applied: null };
    const min = opRange.min !== '' && Number.isFinite(Number(opRange.min)) ? Number(opRange.min) : 0;
    const max = opRange.max !== '' && Number.isFinite(Number(opRange.max)) ? Number(opRange.max) : 1;
    const scaled = max > 1.5 ? Math.round(targetOpacity * max) : targetOpacity;
    const clamped = Math.max(min, Math.min(max, scaled));
    setReactInputValue(opRange, clamped);
    return { applied: clamped };
  })()` : null;

  return {
    app: "generic",
    toolHint: normalizedTool,
    desiredHex,
    desiredRgb,
    brushSizePx: clampedSize,
    opacity: clampedOpacity,
    selectToolExpr,
    setColorExpr,
    setSizeExpr,
    setOpacityExpr,
  };
}

/**
 * Build JS Paint (`jspaint.app`) tool, palette swatch, and stroke-size expressions.
 */
export function buildJsPaintUiCommands({
  color = null,
  brushSizePx = null,
  toolHint = "brush",
} = {}) {
  const desiredHex = normalizeHexColor(color);
  const desiredRgb = parseColorToRgb(desiredHex ?? color);
  const normalizedTool = String(toolHint || "brush").toLowerCase();
  const clampedSize = brushSizePx !== null && brushSizePx !== undefined && Number.isFinite(Number(brushSizePx))
    ? Math.max(1, Number(brushSizePx))
    : null;

  const titleMap = {
    brush: "Brush",
    pencil: "Pencil",
    eraser: "Eraser",
    bucket: "Fill With Color",
    fill: "Fill With Color",
  };
  const desiredTitle = titleMap[normalizedTool] ?? titleMap.brush;

  const selectToolExpr = `(() => {
    ${BROWSER_DOM_HELPERS}
    const titleNeedle = ${JSON.stringify(desiredTitle)};
    const selectors = [
      '.tools .tool[title*="' + titleNeedle + '"]',
      '[title*="' + titleNeedle + '"]',
      '.tools .tool[aria-label*="' + titleNeedle + '"]',
    ];
    for (const sel of selectors) {
      try {
        const el = [...document.querySelectorAll(sel)].find(isVisible);
        if (el) {
          el.click?.();
          return { selected: el.getAttribute?.('title') || el.getAttribute?.('aria-label') || titleNeedle };
        }
      } catch {}
    }
    const needleLower = titleNeedle.toLowerCase();
    const fallback = [...document.querySelectorAll('.tools .tool, [title], [aria-label]')].find((el) => {
      if (!isVisible(el)) return false;
      const meta = (el.getAttribute?.('title') || el.getAttribute?.('aria-label') || '').toLowerCase();
      return meta.includes(needleLower);
    });
    if (fallback) {
      fallback.click?.();
      return { selected: fallback.getAttribute?.('title') || fallback.getAttribute?.('aria-label') || titleNeedle };
    }
    return { selected: null };
  })()`;

  const setColorExpr = desiredHex && desiredRgb ? `(() => {
    ${BROWSER_DOM_HELPERS}
    const targetRgb = ${JSON.stringify(desiredRgb)};
    ${buildSwatchPickSnippet("targetRgb", `document.querySelectorAll('.palette .color-button, .palette .swatch, .swatch, .colors-component canvas, .palette canvas')`)}
    return { mode: null, applied: null };
  })()` : null;

  const setSizeExpr = clampedSize !== null ? `(() => {
    ${BROWSER_DOM_HELPERS}
    const targetSize = ${JSON.stringify(clampedSize)};
    const containers = [...document.querySelectorAll('.choose-stroke-size')].filter(isVisible);
    if (!containers.length) return { applied: null };
    let options = [];
    for (const c of containers) {
      const kids = [...c.querySelectorAll('[data-size], button, [role="button"], div, canvas, li, span')].filter((k) => {
        if (!isVisible(k)) return false;
        const r = k.getBoundingClientRect ? k.getBoundingClientRect() : null;
        return !r || (r.width <= 120 && r.height <= 120);
      });
      if (kids.length > 0) options.push(...kids);
    }
    if (options.length === 0) options = containers;
    const withNum = options
      .map((el) => {
        const raw = el.getAttribute?.('data-size') || el.getAttribute?.('title') || el.getAttribute?.('aria-label') || '';
        const m = String(raw).match(/([0-9]+(?:\\.[0-9]+)?)/);
        return m ? { el, size: Number(m[1]) } : null;
      })
      .filter(Boolean);
    let chosen = null;
    if (withNum.length > 0) {
      withNum.sort((a, b) => Math.abs(a.size - targetSize) - Math.abs(b.size - targetSize));
      chosen = withNum[0].el;
    } else {
      const ratio = Math.max(0, Math.min(1, (targetSize - 1) / 15));
      const idx = Math.round(ratio * (options.length - 1));
      chosen = options[idx];
    }
    if (chosen) {
      chosen.click?.();
      return { applied: chosen.getAttribute?.('data-size') || chosen.getAttribute?.('title') || targetSize };
    }
    return { applied: null };
  })()` : null;

  return {
    app: "jspaint",
    toolHint: normalizedTool,
    desiredTitle,
    desiredHex,
    desiredRgb,
    brushSizePx: clampedSize,
    selectToolExpr,
    setColorExpr,
    setSizeExpr,
  };
}

/**
 * Build Excalidraw (`excalidraw.com`) tool shortcut/selector, `#` hex input, and stroke width expressions.
 */
export function buildExcalidrawUiCommands({
  color = null,
  brushSizePx = null,
  toolHint = "brush",
} = {}) {
  const desiredHex = normalizeHexColor(color);
  const desiredRgb = parseColorToRgb(desiredHex ?? color);
  const normalizedTool = String(toolHint || "brush").toLowerCase();
  const clampedSize = brushSizePx !== null && brushSizePx !== undefined && Number.isFinite(Number(brushSizePx))
    ? Math.max(1, Number(brushSizePx))
    : null;

  const shortcutMap = {
    brush: "p",
    pencil: "p",
    freedraw: "p",
    sketchy: "p",
    eraser: "e",
    line: "l",
    rectangle: "r",
    ellipse: "o",
    arrow: "a",
  };
  const toolShortcut = shortcutMap[normalizedTool] ?? "p";
  const toolSelectors = normalizedTool === "eraser"
    ? ['[data-testid="tool-eraser"]', '[data-testid="toolbar-eraser"]', '[aria-label*="Eraser"]', '[title*="Eraser"]']
    : ['[data-testid="tool-freedraw"]', '[data-testid="toolbar-freedraw"]', '[aria-label*="Draw"]', '[aria-label*="Freedraw"]', '[title*="Draw"]'];

  const selectToolExpr = `(() => {
    ${BROWSER_DOM_HELPERS}
    const selectors = ${JSON.stringify(toolSelectors)};
    for (const sel of selectors) {
      try {
        const el = [...document.querySelectorAll(sel)].find(isVisible);
        if (el) {
          el.click?.();
          return { selected: el.getAttribute?.('data-testid') || el.getAttribute?.('aria-label') || sel };
        }
      } catch {}
    }
    const needle = ${JSON.stringify(normalizedTool === "eraser" ? "eraser" : "draw")};
    const fallback = [...document.querySelectorAll('[data-testid], [aria-label], [title]')].find((el) => {
      if (!isVisible(el)) return false;
      const meta = ((el.getAttribute?.('data-testid') || '') + ' ' + (el.getAttribute?.('aria-label') || '') + ' ' + (el.getAttribute?.('title') || '')).toLowerCase();
      return meta.includes(needle);
    });
    if (fallback) {
      fallback.click?.();
      return { selected: fallback.getAttribute?.('data-testid') || fallback.getAttribute?.('aria-label') || needle };
    }
    return { selected: null };
  })()`;

  const setColorExpr = desiredHex && desiredRgb ? `(() => {
    ${BROWSER_DOM_HELPERS}
    const targetHex = ${JSON.stringify(desiredHex)};
    const targetRgb = ${JSON.stringify(desiredRgb)};
    const inputs = [...document.querySelectorAll('.color-picker__input, input[aria-label*="Hex" i], input[data-testid*="color" i], input[type="text"], input:not([type])')].filter(isVisible);
    const hexInp = inputs.find((inp) => {
      const cls = inp.className || '';
      const aria = inp.getAttribute?.('aria-label') || '';
      const ph = inp.getAttribute?.('placeholder') || '';
      const val = (inp.value || '').trim();
      const nearHash = (inp.parentElement?.textContent || '').includes('#');
      return /color-picker/i.test(cls) || /hex|color/i.test(aria) || nearHash || /^#?[0-9a-f]{3,8}$/i.test(val) || /^#?[0-9a-f]{3,8}$/i.test(ph);
    });
    if (hexInp) {
      const nextVal = hexInp.maxLength === 6 ? targetHex.replace(/^#/, '') : targetHex;
      setReactInputValue(hexInp, nextVal);
      return { mode: 'hex-input', applied: nextVal };
    }
    ${buildSwatchPickSnippet("targetRgb", `document.querySelectorAll('.color-picker-key, [data-testid*="color"], .color-picker button, button[style*="background"], button[aria-label]')`)}
    return { mode: null, applied: null };
  })()` : null;

  const strokeWidthTier = clampedSize === null ? null : clampedSize <= 3 ? "thin" : clampedSize <= 8 ? "bold" : "extra bold";
  const setSizeExpr = clampedSize !== null ? `(() => {
    ${BROWSER_DOM_HELPERS}
    const tier = ${JSON.stringify(strokeWidthTier)};
    const selectors = tier === 'thin'
      ? ['[data-testid="strokeWidth-thin"]', '[aria-label*="Thin" i]', '[title*="Thin" i]']
      : tier === 'bold'
        ? ['[data-testid="strokeWidth-bold"]', '[aria-label*="Bold" i]:not([aria-label*="Extra" i])', '[title*="Bold" i]']
        : ['[data-testid="strokeWidth-extraBold"]', '[aria-label*="Extra bold" i]', '[title*="Extra bold" i]'];
    for (const sel of selectors) {
      const el = [...document.querySelectorAll(sel)].find(isVisible);
      if (el) {
        el.click?.();
        return { applied: tier };
      }
    }
    return { applied: null };
  })()` : null;

  return {
    app: "excalidraw",
    toolHint: normalizedTool,
    toolShortcut,
    desiredHex,
    desiredRgb,
    brushSizePx: clampedSize,
    selectToolExpr,
    setColorExpr,
    setSizeExpr,
  };
}

/**
 * Inspect the active page URL (or `opts.app`), detect the canvas web app, and
 * apply tool/color/brush-size/opacity settings over the MCP bridge.
 */
export async function applyAdaptiveToolStyle(callTool, target, opts = {}) {
  const {
    color = null,
    brushSizePx = null,
    opacity = null,
    toolHint = "brush",
    prevStyle = null,
    app: explicitApp = null,
    delay = (ms) => new Promise((r) => setTimeout(r, ms)),
  } = opts;

  let app = explicitApp ? detectCanvasApp(explicitApp) : null;
  if (!app) {
    const urlRes = await callTool("evaluate", { ...target, expression: "location.href" }).catch(() => null);
    const url = urlRes?.data?.value ?? urlRes?.result?.value ?? "";
    app = detectCanvasApp(url);
  }

  if (app === "kleki") {
    const res = await applyKlekiToolStyle(callTool, target, opts);
    return { ...res, app: "kleki" };
  }

  const toolChanged = !prevStyle || prevStyle.toolHint !== toolHint;
  const normalizedHex = normalizeHexColor(color);
  const colorChanged = Boolean(
    normalizedHex && (!prevStyle || String(prevStyle.color || "").toLowerCase() !== normalizedHex.toLowerCase()),
  );
  const sizeChanged = brushSizePx !== null && brushSizePx !== undefined &&
    (!prevStyle || Math.abs((Number(prevStyle.brushSizePx) || 0) - Number(brushSizePx)) >= 0.5);
  const opacityChanged = opacity !== null && opacity !== undefined &&
    (!prevStyle || Math.abs((Number(prevStyle.opacity) ?? 1) - Number(opacity)) >= 0.025);

  if (app === "jspaint") {
    const plan = buildJsPaintUiCommands({ color, brushSizePx, toolHint });
    if (toolChanged) {
      await callTool("evaluate", { ...target, expression: plan.selectToolExpr }).catch(() => null);
      await delay(40);
    }
    if (colorChanged && plan.setColorExpr) {
      await callTool("evaluate", { ...target, expression: plan.setColorExpr }).catch(() => null);
      await delay(30);
    }
    if (sizeChanged && plan.setSizeExpr) {
      await callTool("evaluate", { ...target, expression: plan.setSizeExpr }).catch(() => null);
      await delay(30);
    }
    return { ok: true, app, applied: { toolHint: plan.toolHint, color: plan.desiredHex, brushSizePx, opacity } };
  }

  if (app === "excalidraw") {
    const plan = buildExcalidrawUiCommands({ color, brushSizePx, toolHint });
    if (toolChanged) {
      const selRes = await callTool("evaluate", { ...target, expression: plan.selectToolExpr }).catch(() => null);
      const selected = selRes?.data?.value?.selected ?? selRes?.result?.value?.selected ?? null;
      if (!selected && plan.toolShortcut) {
        await callTool("press_key", { ...target, key: plan.toolShortcut }).catch(() => null);
      }
      await delay(40);
    }
    if (colorChanged && plan.setColorExpr) {
      await callTool("evaluate", { ...target, expression: plan.setColorExpr }).catch(() => null);
      await delay(30);
    }
    if (sizeChanged && plan.setSizeExpr) {
      await callTool("evaluate", { ...target, expression: plan.setSizeExpr }).catch(() => null);
      await delay(30);
    }
    return { ok: true, app, applied: { toolHint: plan.toolHint, color: plan.desiredHex, brushSizePx, opacity } };
  }

  const genericPlan = buildGenericCanvasUiCommands({ color, brushSizePx, opacity, toolHint });
  if (app === "photopea") {
    const hotkey = String(toolHint || "brush").toLowerCase() === "eraser"
      ? "e"
      : String(toolHint || "").toLowerCase() === "bucket"
        ? "g"
        : "b";
    if (toolChanged) {
      await callTool("press_key", { ...target, key: hotkey }).catch(() => null);
      await delay(40);
    }
  } else if (toolChanged) {
    await callTool("evaluate", { ...target, expression: genericPlan.selectToolExpr }).catch(() => null);
    await delay(30);
  }

  if (colorChanged && genericPlan.setColorExpr) {
    await callTool("evaluate", { ...target, expression: genericPlan.setColorExpr }).catch(() => null);
    await delay(25);
  }
  if (sizeChanged && genericPlan.setSizeExpr) {
    await callTool("evaluate", { ...target, expression: genericPlan.setSizeExpr }).catch(() => null);
    await delay(25);
  }
  if (opacityChanged && genericPlan.setOpacityExpr) {
    await callTool("evaluate", { ...target, expression: genericPlan.setOpacityExpr }).catch(() => null);
    await delay(25);
  }

  return {
    ok: true,
    app,
    applied: { toolHint: genericPlan.toolHint, color: genericPlan.desiredHex, brushSizePx, opacity },
  };
}

/**
 * Explicitly switch to Paint Bucket / Fill tool and click the target point on the canvas.
 */
export async function clickBucketAt(callTool, target, canvasRect, fillPoint, opts = {}) {
  const {
    app: explicitApp = null,
    color = null,
    normalized = undefined,
    delay = (ms) => new Promise((r) => setTimeout(r, ms)),
  } = opts;

  let app = explicitApp ? detectCanvasApp(explicitApp) : null;
  if (!app) {
    const urlRes = await callTool("evaluate", { ...target, expression: "location.href" }).catch(() => null);
    const url = urlRes?.data?.value ?? urlRes?.result?.value ?? "";
    app = detectCanvasApp(url);
  }

  if (app === "kleki") {
    const bucketRes = await callTool("evaluate", {
      ...target,
      expression: `(() => {
        const el = [...document.querySelectorAll('[title*="Paint Bucket" i], [title*="Thùng sơn" i], [title*="Bucket" i], [title*="Fill" i]')].find((b) => {
          const r = b.getBoundingClientRect?.();
          return !r || (r.width > 0 && r.height > 0);
        });
        if (el) { el.click?.(); return { selected: el.title || 'bucket' }; }
        return { selected: null };
      })()`,
    }).catch(() => null);
    if (!bucketRes?.data?.value?.selected) {
      await callTool("press_key", { ...target, key: "g" }).catch(() => null);
    }
  } else if (app === "jspaint") {
    const plan = buildJsPaintUiCommands({ toolHint: "bucket", color });
    await callTool("evaluate", { ...target, expression: plan.selectToolExpr }).catch(() => null);
  } else if (app === "photopea") {
    await callTool("press_key", { ...target, key: "g" }).catch(() => null);
  } else {
    const plan = buildGenericCanvasUiCommands({ toolHint: "bucket", color });
    await callTool("evaluate", { ...target, expression: plan.selectToolExpr }).catch(() => null);
  }
  await delay(40);

  if (color) {
    await applyAdaptiveToolStyle(callTool, target, {
      app,
      color,
      toolHint: "bucket",
      prevStyle: { toolHint: "bucket" },
      delay,
    });
  }

  const rawX = Array.isArray(fillPoint) ? Number(fillPoint[0]) : Number(fillPoint?.x);
  const rawY = Array.isArray(fillPoint) ? Number(fillPoint[1]) : Number(fillPoint?.y);
  const useNormalized = normalized !== undefined
    ? Boolean(normalized)
    : Boolean(canvasRect && canvasRect.width > 1 && canvasRect.height > 1 && rawX >= 0 && rawX <= 1 && rawY >= 0 && rawY <= 1);

  const absX = useNormalized && canvasRect
    ? Math.round(canvasRect.x + rawX * canvasRect.width)
    : Math.round(rawX);
  const absY = useNormalized && canvasRect
    ? Math.round(canvasRect.y + rawY * canvasRect.height)
    : Math.round(rawY);
  const x = canvasRect ? Math.max(Math.round(canvasRect.x), Math.min(Math.round(canvasRect.x + canvasRect.width - 1), absX)) : absX;
  const y = canvasRect ? Math.max(Math.round(canvasRect.y), Math.min(Math.round(canvasRect.y + canvasRect.height - 1), absY)) : absY;

  await callTool("click", { ...target, x, y });
  return { ok: true, app, x, y };
}

/**
 * Auto-confirm Kleki's image import dialog after Paste (`Ctrl+V`), Drag-Drop PNG, or File Input.
 * Prefers `"As layer"` / `"Làm lớp mới"` (preserving Ctrl+Z + existing canvas) then clicks `OK`.
 */
export async function confirmKlekiImportModal(callTool, target, {
  importAsLayer = true,
  delay = (ms) => new Promise((r) => setTimeout(r, ms)),
} = {}) {
  const modeRe = importAsLayer
    ? /dưới\s*dạng\s*lớp|as\s*layer|làm\s*lớp|them\s*lop|thêm\s*lớp|into\s*layer/i
    : /dưới\s*dạng\s*ảnh|as\s*image|ảnh\s*mới|new\s*image/i;
  let selectedMode = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    const step1 = await callTool("evaluate", {
      ...target,
      expression: `(() => {
        const vis = (el) => {
          if (!el || !el.getBoundingClientRect) return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        };
        const popupBtns = [...document.querySelectorAll('.kl-popup button, .kl-popup__btn, [role="dialog"] button, [role="dialog"] [role="button"]')].filter(vis);
        const modeBtn = popupBtns.find((b) => new RegExp(${JSON.stringify(modeRe.source)}, 'i').test((b.textContent || b.getAttribute?.('title') || b.getAttribute?.('aria-label') || '').trim()));
        if (modeBtn) {
          modeBtn.click?.();
          return { clickedMode: (modeBtn.textContent || '').trim(), count: popupBtns.length };
        }
        const okDirect = popupBtns.find((b) => /^(ok|xong|apply|create|tạo)$/i.test((b.textContent || '').trim()));
        if (okDirect) {
          okDirect.click?.();
          return { clickedOk: (okDirect.textContent || '').trim(), count: popupBtns.length };
        }
        return { clickedMode: null, count: popupBtns.length };
      })()`,
    }).catch(() => null);
    const val = step1?.data?.value ?? step1?.result?.value;
    if (val?.confirmed === true) {
      await delay(60);
      return val;
    }
    if (val?.clickedMode) {
      selectedMode = val.clickedMode;
      break;
    }
    if (val?.clickedOk) {
      await delay(60);
      return { confirmed: true, selectedMode: null, okText: val.clickedOk };
    }
    await delay(80);
  }

  // Step 2: Kleki transitions to crop/transform preview dialog with an `OK` primary button
  await delay(140);
  let okText = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    const step2 = await callTool("evaluate", {
      ...target,
      expression: `(() => {
        const vis = (el) => {
          if (!el || !el.getBoundingClientRect) return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        };
        const popupBtns = [...document.querySelectorAll('.kl-popup button, .kl-popup__btn, [role="dialog"] button')].filter(vis);
        const okBtn = popupBtns.find((b) => /^(ok|xong|apply|create|tạo)$/i.test((b.textContent || '').trim()))
          || popupBtns.find((b) => b.classList?.contains('kl-button-primary') && !/dưới\s*dạng|as\s*(layer|image)/i.test((b.textContent || '').trim()));
        if (okBtn) {
          okBtn.click?.();
          return { confirmed: true, okText: (okBtn.textContent || '').trim() };
        }
        return { confirmed: false };
      })()`,
    }).catch(() => null);
    const v2 = step2?.data?.value ?? step2?.result?.value;
    if (v2?.confirmed) {
      okText = v2.okText;
      break;
    }
    await delay(70);
  }
  await delay(80);
  return { confirmed: Boolean(selectedMode || okText), selectedMode, okText };
}
