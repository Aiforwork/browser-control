// MCP host-side DrawController (Wave C + Fidelity v2).
//
// Coordinates image decoding, raster-to-stroke decomposition, procedural scene
// compilation, aspect-preserving `contain` canvas mapping, bounded DrawPlan caching,
// visual residual refinement (`draw_plan_refine`), and chunked dispatch down to
// the Chrome extension's `canvas_inspect`, `screenshot`, and `stroke_path` CDP tools.

import { decodeImagePixels } from "./image-decode.mjs";
import { imageToDrawPlan } from "./image-to-plan.mjs";
import { compileSceneToDrawPlan } from "./scene-compiler.mjs";
import { createDrawPlanStore } from "./plan-store.mjs";
import { buildRefinementGroups, computeContainRect, decodePngOrRgba } from "./visual-diff.mjs";
import { executeFastDraw } from "./fast-canvas-bridge.mjs";
import { applyAdaptiveToolStyle, buildKlekiUiCommands, clickBucketAt } from "./ui-adapters.mjs";

const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

function rectsDrifted(a, b) {
  if (!a || !b) return false;
  const dw = Math.abs((b.width || 0) - (a.width || 0)) / Math.max(1, a.width || 1);
  const dh = Math.abs((b.height || 0) - (a.height || 0)) / Math.max(1, a.height || 1);
  const dx = Math.abs((b.x || 0) - (a.x || 0));
  const dy = Math.abs((b.y || 0) - (a.y || 0));
  return dw >= 0.02 || dh >= 0.02 || dx >= 4 || dy >= 4;
}

export function createDrawController({ bridge, store = createDrawPlanStore() } = {}) {
  function textJson(obj, isError = false) {
    return { content: [{ type: "text", text: JSON.stringify(obj) }], ...(isError ? { isError: true } : {}) };
  }

  async function applyBrushStyle(target, style, stepCall) {
    // Adapters support older sites with best-effort fallbacks. At the step
    // boundary, never let one of their catches hide a failed bridge command or
    // continue dispatching after an uncertain effect. Do not cache intended
    // settings: neither a later chunk nor a different tab proves they survived.
    let failure = null;
    let priorEffects = false;
    let lastSelection;
    const kleki = buildKlekiUiCommands(style);
    const validSlider = (rect) => rect && [rect.x, rect.y, rect.w, rect.h].every(Number.isFinite) && rect.w >= 20 && rect.h > 0;
    const unverified = (control) => Object.assign(new Error(`Canvas ${control} setup was not acknowledged; no drawing stroke was sent.`), { code: "E_DRAW_STYLE_UNVERIFIED" });
    const call = stepCall;
    const checkedCall = async (name, args) => {
      if (failure) throw failure;
      try {
        const result = await call(name, args);
        if (result?.isError || result?.ok === false) {
          let detail = result.error ?? result.data?.error;
          if (!detail && result.content) {
            const text = result.content.find((c) => c.type === "text")?.text;
            try {
              const parsed = JSON.parse(text);
              detail = parsed.error ?? parsed;
            } catch {
              detail = text;
            }
          }
          throw Object.assign(new Error(detail?.message ?? String(detail || "Style command failed")), typeof detail === "object" ? detail : {});
        }
        const value = result?.data?.value ?? result?.result?.value;
        // Kleki uses null geometry and appliedDom rather than the generic
        // adapter's {applied:null}. Its best-effort fallbacks are not evidence
        // that the requested color/size/opacity controls were available.
        if (name === "evaluate") {
          if (args.expression === kleki.openHexButtonExpr && style.color &&
              (!value || !Number.isFinite(value.x) || !Number.isFinite(value.y))) throw unverified("color control");
          if (args.expression === kleki.hexInputAndCloseExpr && style.color && value?.appliedDom !== true) throw unverified("color");
          if (args.expression === kleki.sliderDragPlanExpr) {
            if (style.brushSizePx != null && !validSlider(value?.size)) throw unverified("brush size");
            if (style.opacity != null && !validSlider(value?.opacity)) throw unverified("opacity");
          }
        }
        if (name === "stroke_path" && result?.data?.stopped === true) throw unverified("slider");
        if (value && Object.hasOwn(value, "selected")) lastSelection = value.selected;
        if (value && Object.hasOwn(value, "applied") && (value.applied === null || value.applied === false)) {
          throw Object.assign(new Error("Canvas style control was not available; no drawing stroke was sent."), { code: "E_DRAW_STYLE_UNVERIFIED" });
        }
        if (name !== "evaluate" || args.expression !== "location.href") priorEffects = true;
        return result;
      } catch (error) {
        const wire = error?.data?.error ?? error?.data;
        const effectState = error?.effectState ?? error?.details?.effectState ?? wire?.effectState ?? wire?.details?.effectState ?? "unknown";
        failure = Object.assign(new Error(String(error?.message ?? error)), {
          code: error?.code ?? wire?.code ?? "E_DRAW_STYLE_UNVERIFIED",
          effectState: priorEffects && effectState === "not_sent" ? "partial_action" : effectState,
          stage: "style_setup",
        });
        throw failure;
      }
    };
    const result = await applyAdaptiveToolStyle(checkedCall, target, { ...style, prevStyle: null });
    if (failure) throw failure;
    if (lastSelection === null || lastSelection === false) {
      throw Object.assign(new Error("Canvas brush tool was not selected; no drawing stroke was sent."), {
        code: "E_DRAW_STYLE_UNVERIFIED", effectState: "unknown", stage: "style_setup",
      });
    }
    return result;
  }

  async function bindDrawStep(args) {
    // Resolve the actual tab and bridge-stamped browser once, before any write.
    // Supplied geometry does not establish either identity. Never rediscover
    // a target or fall back to a different browser during a multi-command step.
    const inspect = await (bridge.callToolOnce ?? bridge.callTool).call(bridge, "canvas_inspect", {
      ...(args.tabId !== undefined ? { tabId: args.tabId } : {}),
      ...(args.browser !== undefined ? { browser: args.browser } : {}),
      ...(args.frame !== undefined ? { frame: args.frame } : {}),
      allFrames: !args.frame, probeInk: false,
    });
    const browserId = inspect?.data?.browserId;
    const tabId = inspect?.data?.tabId;
    if (inspect?.isError || inspect?.ok === false || typeof bridge.callToolExact !== "function" ||
        typeof browserId !== "string" || !browserId || !Number.isInteger(tabId) || tabId < 0 ||
        (args.tabId !== undefined && args.tabId !== tabId)) {
      throw Object.assign(new Error("Draw browser/tab identity was not established; no drawing command was sent."), {
        code: "E_DRAW_TARGET_UNVERIFIED", effectState: "not_sent", stage: "target_resolution",
      });
    }
    const observedRect = inspect.data.primary?.drawBounds ?? inspect.data.primary?.rect;
    const target = { ...args, browser: browserId, tabId,
      ...(!args.canvasRect && observedRect ? { canvasRect: observedRect } : {}),
      ...((!args.pointerMode || args.pointerMode === "auto") && inspect.data.recommendedPointerMode
        ? { pointerMode: inspect.data.recommendedPointerMode } : {}),
    };
    const call = (name, subArgs) => bridge.callToolExact(name, { ...subArgs, browser: browserId, tabId }, browserId);
    return { args: target, call };
  }

  async function resolveCanvasTarget(args = {}, aspectRatio = 1, call = bridge.callTool.bind(bridge)) {
    let canvasRect = args.canvasRect ?? null;
    let resolvedPointerMode = args.pointerMode ?? "auto";
    const commonTarget = {
      ...(args.tabId !== undefined ? { tabId: args.tabId } : {}),
      ...(args.browser !== undefined ? { browser: args.browser } : {}),
      ...(args.frame !== undefined ? { frame: args.frame } : {}),
    };

    if (!canvasRect) {
      const inspected = await call("canvas_inspect", { ...commonTarget, allFrames: !args.frame, probeInk: false });
      const primary = inspected?.data?.primary ?? null;
      canvasRect = primary?.drawBounds ?? primary?.rect ?? null;
      if (!canvasRect) return { error: "Khong tim thay <canvas> ve kha dung tren tab hien tai." };
      if (resolvedPointerMode === "auto" && inspected?.data?.recommendedPointerMode) {
        resolvedPointerMode = inspected.data.recommendedPointerMode;
      }
    }

    const fit = args.fit ?? "contain";
    const targetRect = computeContainRect(canvasRect, aspectRatio, fit) ?? canvasRect;
    return { commonTarget, canvasRect, targetRect, resolvedPointerMode, fit };
  }

  async function waitForWindowFocusIfRequested(commonTarget, waitForFocusMs = 0, call = bridge.callTool.bind(bridge)) {
    const budget = Math.min(30000, Math.max(0, Number(waitForFocusMs) || 0));
    if (budget <= 0) return true;
    const deadline = Date.now() + budget;
    while (Date.now() < deadline) {
      const r = await call("evaluate", { ...commonTarget, expression: "document.hasFocus()" }).catch(() => null);
      if (r?.data?.value === true) return true;
      await sleepMs(350);
    }
    return false;
  }

  async function handlePageAction(action, args = {}) {
    try {
      if (action === "draw_plan_image") {
        const isHybrid = String(args.mode || "").toLowerCase() === "hybrid" || args.hybrid === true;
        const decoded = await decodeImagePixels(
          { imagePath: args.imagePath, imageBase64: args.imageBase64 },
          { maxDim: args.maxDim ?? "original" },
        );
        const compiled = imageToDrawPlan(decoded, {
          mode: isHybrid ? "cel_lineart" : (args.mode ?? "auto"),
          maxColors: args.maxColors ?? 16,
          tightCrop: args.tightCrop !== false,
          colorMaxDim: args.colorMaxDim ?? 720,
          bucketFill: !isHybrid && args.bucketFill !== false,
        });
        let basePaste = null;
        if (isHybrid) {
          compiled.mode = "hybrid";
          // Keep ONLY crisp top Bezier lineart for live CDP pen strokes (`base_color.png` already preserves true catchlights/highlights)
          compiled.groups = compiled.groups
            .filter((g) => g.phase === "lineart" && !/barrier/i.test(g.label || ""))
            .map((g, idx) => ({ ...g, groupId: `g${idx}` }));
          if (args.pasteBase !== false) {
            const target = {
              ...(args.tabId !== undefined ? { tabId: args.tabId } : {}),
              ...(args.browser !== undefined ? { browser: args.browser } : {}),
              ...(args.frame !== undefined ? { frame: args.frame } : {}),
            };
            basePaste = await executeFastDraw({
              bridge,
              target,
              imagePath: args.imagePath ?? null,
              imageBase64: args.imageBase64 ?? null,
              strategy: args.strategy ?? "paste",
              canvasRect: args.canvasRect ?? null,
              maxDim: args.maxDim ?? "original",
              tightCrop: args.tightCrop !== false,
              layerSplit: true,
              baseOnly: true,
              allowJsInjection: args.allowJsInjection === true,
              pasteFallbackCtrlV: args.pasteFallbackCtrlV !== false,
              importAsLayer: args.importAsLayer !== false,
            });
          }
        }
        if (args.patchExisting === true) {
          compiled.groups = [];
        }
        const summary = store.savePlan(compiled, { chunkSize: args.chunkSize ?? 70 });
        return textJson({
          ok: true,
          hybrid: isHybrid,
          decoder: decoded.decoder,
          originalSize: { width: decoded.originalWidth, height: decoded.originalHeight },
          analyzedSize: compiled.analyzedSize,
          cropBox: compiled.cropBox,
          ...(basePaste ? { basePaste } : {}),
          ...summary,
          hint: isHybrid
            ? "Hybrid da dan nen base_color sach lo kim; tiep tuc chrome_act action='draw_plan_step' de ve net Bezier that bang CDP pen."
            : "Su dung chrome_act action='draw_plan_step' voi drawPlanId nay de ve tung nhom/chunk bang chuot/co that.",
        });
      }

      if (action === "draw_plan_scene") {
        const compiled = compileSceneToDrawPlan({ layers: args.layers, aspectRatio: args.aspectRatio });
        const summary = store.savePlan(compiled, { chunkSize: args.chunkSize ?? 70 });
        return textJson({
          ok: true,
          ...summary,
          hint: "Su dung chrome_act action='draw_plan_step' voi drawPlanId nay de ve tung nhom/chunk.",
        });
      }

      if (action === "fast_draw") {
        if (args.hybrid === true) {
          return handlePageAction("draw_plan_image", { ...args, mode: "hybrid", hybrid: true });
        }
        const target = {
          ...(args.tabId !== undefined ? { tabId: args.tabId } : {}),
          ...(args.browser !== undefined ? { browser: args.browser } : {}),
          ...(args.frame !== undefined ? { frame: args.frame } : {}),
        };
        const res = await executeFastDraw({
          bridge,
          target,
          imagePath: args.imagePath ?? null,
          imageBase64: args.imageBase64 ?? null,
          strategy: args.strategy ?? "paste",
          canvasRect: args.canvasRect ?? null,
          maxDim: args.maxDim ?? 1280,
          tightCrop: args.tightCrop !== false,
          layerSplit: args.layerSplit === true,
          baseOnly: args.baseOnly === true,
          allowJsInjection: args.allowJsInjection === true,
          pasteFallbackCtrlV: args.pasteFallbackCtrlV !== false,
          importAsLayer: args.importAsLayer !== false,
        });
        return textJson(res);
      }

      if (action === "draw_plan_read") {
        const plan = store.getPlan(args.drawPlanId);
        if (!plan) return textJson({ ok: false, error: `drawPlanId "${args.drawPlanId ?? ""}" khong ton tai hoac da het han.` }, true);
        return textJson({ ok: true, ...store.summarizePlan(plan) });
      }

      if (action === "draw_plan_drop") {
        const res = store.dropPlan(args.drawPlanId ?? null);
        return textJson({ ok: true, ...res });
      }

      if (action === "draw_plan_refine") {
        const plan = store.getPlan(args.drawPlanId);
        if (!plan) return textJson({ ok: false, error: `drawPlanId "${args.drawPlanId ?? ""}" khong ton tai hoac da het han.` }, true);
        if (!plan.sourceData?.rgba) {
          return textJson({ ok: false, error: "draw_plan_refine chi ho tro plan tao tu draw_plan_image (co sourceData)." }, true);
        }
        const resolved = await resolveCanvasTarget(args, plan.aspectRatio);
        if (resolved.error) return textJson({ ok: false, error: resolved.error }, true);

        let shotInput = args.screenshotBase64 ?? null;
        if (!shotInput) {
          const dprRes = await bridge.callTool("evaluate", { ...resolved.commonTarget, expression: "window.devicePixelRatio || 1" }).catch(() => null);
          const dprVal = Number(dprRes?.data?.value ?? dprRes?.result?.value ?? 1);
          const clipScale = Number.isFinite(dprVal) && dprVal > 1 ? Math.min(2, dprVal) : 1;
          const clip = resolved.targetRect;
          const shot = await bridge.callTool("screenshot", {
            ...resolved.commonTarget,
            clip: { x: clip.x, y: clip.y, width: clip.width, height: clip.height, scale: clipScale },
          });
          shotInput = shot?.data?.base64 ?? null;
        }
        if (!shotInput) {
          return textJson({ ok: false, error: "Khong chup duoc anh canvas hien tai de so sanh." }, true);
        }

        const refined = buildRefinementGroups(plan.sourceData, shotInput, {
          existingGroupCount: plan.groups.length,
          round: (plan.refineRounds ?? 0) + 1,
          mode: plan.sourceMode,
          maxColors: args.maxColors ?? 12,
          maxPatchStrokes: args.maxPatchStrokes ?? 300,
          maxEdgeStrokes: args.maxEdgeStrokes ?? 140,
          deltaThreshold: args.deltaThreshold ?? 18,
        });
        const prevScore = Number(plan.lastCompositeScorePct);
        const curScore = Number(refined.metrics?.compositeScorePct ?? 0);
        const regressionAborted = Number.isFinite(prevScore) && prevScore >= 50 && curScore < prevScore - 18;
        if (!regressionAborted) {
          plan.lastCompositeScorePct = curScore;
        }
        const safeGroups = regressionAborted ? [] : refined.groups;
        const appended = safeGroups.length
          ? store.appendGroups(plan.drawPlanId, safeGroups, { chunkSize: args.chunkSize })
          : null;
        const freshSummary = store.summarizePlan(plan);
        const addedStrokes = safeGroups.reduce((s, g) => s + g.strokes.length, 0);

        return textJson({
          ok: true,
          drawPlanId: plan.drawPlanId,
          round: plan.refineRounds,
          targetRect: resolved.targetRect,
          metrics: refined.metrics,
          regressionAborted,
          addedGroups: appended?.added?.length ?? 0,
          addedStrokes,
          done: addedStrokes === 0,
          ...freshSummary,
        });
      }

      return textJson({ ok: false, error: `Unknown draw page action: ${action}` }, true);
    } catch (e) {
      return textJson({ ok: false, error: String(e?.message ?? e) }, true);
    }
  }

  async function executeStep(args = {}) {
    try {
      const lookup = store.getChunk(args.drawPlanId, {
        groupId: args.groupId ?? null,
        chunkIndex: args.chunkIndex ?? null,
      });
      if (lookup.error) return textJson({ ok: false, error: lookup.error }, true);
      if (lookup.done) return textJson({ ok: true, done: true, drawPlanId: lookup.drawPlanId, message: lookup.message });

      const bound = await bindDrawStep(args);
      args = bound.args;
      const callStep = bound.call;

      const stepCount = (lookup.plan.dispatchedSteps ?? 0) + 1;
      lookup.plan.dispatchedSteps = stepCount;
      const shouldCheckDrift = Boolean(args.checkCanvasDrift === true || (args.canvasRect && stepCount % 6 === 0));
      let effectiveArgs = args;
      let zoomDriftDetected = false;
      let reAnchoredCanvasRect = null;
      if (shouldCheckDrift) {
        const liveProbe = await callStep("canvas_inspect", {
          ...(args.tabId !== undefined ? { tabId: args.tabId } : {}),
          ...(args.browser !== undefined ? { browser: args.browser } : {}),
          ...(args.frame !== undefined ? { frame: args.frame } : {}),
          allFrames: !args.frame,
          probeInk: false,
        }).catch(() => null);
        const liveRect = liveProbe?.data?.primary?.drawBounds ?? liveProbe?.data?.primary?.rect ?? null;
        const baseRect = lookup.plan.baselineCanvasRect ?? args.canvasRect ?? null;
        if (liveRect && baseRect && rectsDrifted(baseRect, liveRect)) {
          zoomDriftDetected = true;
          reAnchoredCanvasRect = liveRect;
          lookup.plan.baselineCanvasRect = liveRect;
          effectiveArgs = { ...args, canvasRect: liveRect };
        }
      }

      const resolved = await resolveCanvasTarget(effectiveArgs, lookup.plan.aspectRatio, callStep);
      if (resolved.error) return textJson({ ok: false, error: resolved.error }, true);
      if (!lookup.plan.baselineCanvasRect && resolved.canvasRect) {
        lookup.plan.baselineCanvasRect = resolved.canvasRect;
      }

      if (args.waitForFocusMs) {
        await waitForWindowFocusIfRequested(resolved.commonTarget, args.waitForFocusMs, callStep);
      }

      const analyzedH = lookup.plan.analyzedSize?.height || 0;
      const scale = analyzedH > 0 && resolved.targetRect?.height ? resolved.targetRect.height / analyzedH : 1;
      const effRaw = lookup.group.brushSpace === "canvas" ? lookup.group.brushSizePx : lookup.group.brushSizePx * scale;
      const effectiveBrushSizePx = lookup.group.brushSizePx != null
        ? Math.round(Math.max(1, Math.min(80, effRaw)) * 10) / 10
        : null;

      const isBucket = String(lookup.group.toolHint || "").toLowerCase() === "bucket";
      let execRes = null;
      if (isBucket) {
        const pt = lookup.group.fillPoint ?? lookup.strokes[0]?.points?.[0] ?? null;
        if (!pt) return textJson({ ok: false, error: `Bucket group ${lookup.group.groupId} thieu fillPoint.` }, true);
        const sampleCornerRgb = async () => {
          const baseRect = resolved.canvasRect ?? resolved.targetRect;
          if (!baseRect) return null;
          const cx = Math.max(0, Math.round(baseRect.x + 2));
          const cy = Math.max(0, Math.round(baseRect.y + 2));
          const s = await callStep("screenshot", {
            ...resolved.commonTarget,
            clip: { x: cx, y: cy, width: 4, height: 4, scale: 1 },
          }).catch(() => null);
          const b64 = s?.data?.base64 ?? null;
          if (!b64) return null;
          try {
            const dec = decodePngOrRgba(b64);
            let r = 0, g = 0, b = 0;
            const n = Math.max(1, dec.width * dec.height);
            for (let i = 0; i < n; i++) {
              r += dec.rgba[i * 4];
              g += dec.rgba[i * 4 + 1];
              b += dec.rgba[i * 4 + 2];
            }
            return [r / n, g / n, b / n];
          } catch {
            return null;
          }
        };
        const cornerBefore = await sampleCornerRgb();
        const bRes = await clickBucketAt(callStep, resolved.commonTarget, resolved.targetRect, pt, {
          color: lookup.group.color,
          normalized: true,
        });
        await sleepMs(110);
        const cornerAfter = cornerBefore ? await sampleCornerRgb() : null;
        const cornerDist = cornerBefore && cornerAfter
          ? Math.hypot(cornerAfter[0] - cornerBefore[0], cornerAfter[1] - cornerBefore[1], cornerAfter[2] - cornerBefore[2])
          : 0;
        if (cornerDist > 20) {
          await callStep("hotkey", { ...resolved.commonTarget, keys: ["Control", "z"] }).catch(() => null);
          await sleepMs(120);
          const fbStrokes = lookup.group.fallbackStrokes ?? [];
          if (fbStrokes.length > 0) {
            const fbBrush = lookup.group.fallbackBrushSizePx ?? 3.5;
            await applyAdaptiveToolStyle(callStep, resolved.commonTarget, {
              color: lookup.group.color,
              brushSizePx: fbBrush,
              opacity: lookup.group.opacity ?? 1,
              toolHint: "brush",
              prevStyle: { toolHint: "bucket" },
            }).catch(() => null);
            await callStep("stroke_path", {
              ...resolved.commonTarget,
              normalized: true,
              clampToBounds: true,
              canvasRect: resolved.targetRect,
              pace: args.pace ?? "ai_turbo",
              pointerMode: resolved.resolvedPointerMode,
              hoverTransit: false,
              strokes: fbStrokes,
            });
          }
          execRes = { data: { stopped: false, strokesCompleted: lookup.strokes.length, pointsDispatched: fbStrokes.length || 1, bucket: bRes, bucketLeaked: true, undoRecovered: true } };
        } else {
          execRes = { data: { stopped: false, strokesCompleted: lookup.strokes.length, pointsDispatched: 1, bucket: bRes, bucketLeaked: false } };
        }
      } else {
        if (args.applyStyle !== false && (lookup.group.color || effectiveBrushSizePx !== null)) {
          await applyBrushStyle(resolved.commonTarget, {
            color: lookup.group.color ?? null,
            brushSizePx: effectiveBrushSizePx,
            opacity: lookup.group.opacity ?? 1,
            toolHint: lookup.group.toolHint ?? "brush",
          }, callStep);
        }
        execRes = await callStep("stroke_path", {
          ...resolved.commonTarget,
          normalized: true,
          clampToBounds: true,
          canvasRect: resolved.targetRect,
          pace: args.pace ?? "ai_turbo",
          pointerMode: resolved.resolvedPointerMode,
          ...(args.hoverTransit !== undefined ? { hoverTransit: args.hoverTransit } : {}),
          ...(args.seed !== undefined ? { seed: args.seed } : {}),
          strokes: lookup.strokes,
        });
      }

      const completedAll = Boolean(execRes?.data?.stopped !== true && (execRes?.data?.strokesCompleted ?? 0) === lookup.strokes.length);
      if (completedAll) {
        store.markChunkCompleted(lookup.drawPlanId, lookup.group.groupId, lookup.chunkIndex);
      }

      const freshSummary = store.summarizePlan(lookup.plan);
      const groupSummary = freshSummary.groups.find((g) => g.groupId === lookup.group.groupId);
      const nextPending = freshSummary.groups.find((g) => g.completedChunks < g.chunkCount) ?? null;

      return textJson({
        ok: true,
        drawPlanId: lookup.drawPlanId,
        groupId: lookup.group.groupId,
        phase: lookup.group.phase,
        label: lookup.group.label,
        toolHint: lookup.group.toolHint,
        color: lookup.group.color,
        brushSizePx: lookup.group.brushSizePx,
        effectiveBrushSizePx,
        opacity: lookup.group.opacity,
        targetRect: resolved.targetRect,
        zoomDriftDetected,
        ...(reAnchoredCanvasRect ? { reAnchoredCanvasRect } : {}),
        chunkIndex: lookup.chunkIndex,
        chunkCount: lookup.group.chunkCount,
        groupCompleted: groupSummary ? groupSummary.completedChunks >= groupSummary.chunkCount : completedAll,
        stopped: Boolean(execRes?.data?.stopped),
        strokesCompleted: execRes?.data?.strokesCompleted ?? lookup.strokes.length,
        pointsDispatched: execRes?.data?.pointsDispatched ?? null,
        measuredMs: execRes?.data?.measuredMs ?? null,
        nextGroup: nextPending,
        allDone: nextPending === null,
      });
    } catch (e) {
      const wire = e?.data?.error ?? e?.data;
      const code = e?.code ?? wire?.code;
      const effectState = e?.effectState ?? e?.details?.effectState ?? wire?.effectState ?? wire?.details?.effectState;
      return textJson({
        ok: false, error: String(e?.message ?? e),
        ...(code ? { code } : {}),
        ...(effectState ? { effectState } : {}),
        ...(e?.stage ? { stage: e.stage } : {}),
      }, true);
    }
  }

  return { handlePageAction, executeStep, store };
}
