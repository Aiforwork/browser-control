// Scroll tool slice: wheel/smooth/inertia, scroll-then-pause, backtrack,
// until, page_scroll and scroll_into_view. Trusted wheel input always goes
// through Input.dispatchMouseEvent (via:"cdp"); a window.scrollBy fallback is
// opt-in (domFallback:true) and reported as via:"dom" with a fallbackReason.
import * as dom from "../dom.js";
import { E, ToolError } from "../errors.js";
import { getLastCursor, moveHumanPointer, setLastCursor } from "../human/pointer.mjs";
import { pageSleep } from "../human/timer.mjs";
import { backtrackDelta, boxVisible, buildWheelPlan, normalizeAlign, planPageScroll, untilProbeExpression } from "../human/scroll.mjs";

function boxFullyVisible(box, viewport = {}) {
  if (!box) return false;
  const width = Number(box.w ?? box.width) || 0, height = Number(box.h ?? box.height) || 0;
  const x = Number(box.x) || 0, y = Number(box.y) || 0;
  const vw = Number(viewport.w) || 1280, vh = Number(viewport.h) || 800;
  return width > 0 && height > 0 && x >= 0 && y >= 0 && x + width <= vw && y + height <= vh;
}

export function registerScroll({ TOOLS, o, Y, num, dispatchTouchGesture, M, sleep, bool, store = null, recheckIdentity = null }) {
  async function readViewport(id) {
    const raw = await M.send(id, "Runtime.evaluate", {
      expression: "JSON.stringify({x:Math.round(scrollX),y:Math.round(scrollY),w:innerWidth,h:innerHeight})",
      returnByValue: true,
    }).then((res) => JSON.parse(res?.result?.value ?? "{}")).catch(() => ({}));
    return { x: Number(raw.x) || 0, y: Number(raw.y) || 0, w: Math.max(2, Number(raw.w) || 1280), h: Math.max(2, Number(raw.h) || 800) };
  }

  // Move the pointer to the wheel point first. When the cached cursor already
  // sits there, a small settle wobble keeps the "pointer before wheel" contract.
  async function movePointer(id, x, y, args, bounds = {}) {
    const from = getLastCursor(id);
    if (Math.hypot(from.x - x, from.y - y) >= 6) {
      return moveHumanPointer(M, id, { x, y }, { sleep, windMouse: bool(args.windMouse, true) });
    }
    const started = Date.now();
    const maxX = Math.max(2, Number(bounds.w) || 1280) - 1;
    const maxY = Math.max(2, Number(bounds.h) || 800) - 1;
    const points = [{ x: x + 2, y: y - 1 }, { x: x - 2, y: y + 1 }, { x: x + 1, y: y }, { x: x, y: y }];
    for (const point of points) {
      await M.send(id, "Input.dispatchMouseEvent", {
        type: "mouseMoved", x: Math.min(maxX, Math.max(1, point.x)), y: Math.min(maxY, Math.max(1, point.y)),
        buttons: 0, pointerType: "mouse",
      }, { timeoutMs: 3000 });
      
    }
    setLastCursor(id, { x, y });
    return { points: points.length, durationMs: Date.now() - started, from, to: { x, y }, windMouse: true };
  }

  async function dispatchPlan(id, plan, x, y) {
    const started = Date.now(), deltasX = [], deltasY = [];
    let dispatchedX = 0, dispatchedY = 0, steps = 0;
    for (const step of plan.steps) {
      try {
        await M.send(id, "Input.dispatchMouseEvent", {
          type: "mouseWheel", x, y, deltaX: step.deltaX, deltaY: step.deltaY, pointerType: "mouse",
        }, { timeoutMs: 4000 });
      } catch (error) {
        error.dispatchedSteps = steps;
        error.partial = { deltasX, deltasY, dispatchedX, dispatchedY };
        throw error;
      }
      steps += 1; dispatchedX += step.deltaX; dispatchedY += step.deltaY;
      deltasX.push(step.deltaX); deltasY.push(step.deltaY);
      
    }
    return { steps, deltasX, deltasY, dispatchedX, dispatchedY, durationMs: Date.now() - started };
  }

  function resolveUntilRef(ref, args, tabId) {
    if (!/^e\d+$/.test(ref)) throw new ToolError(E.BAD_ARGS, `until.ref khong hop le: ${ref}`, { hint: "Dung ref tu snapshot (e<backendNodeId>)." });
    if (!store || typeof store.resolve !== "function") {
      throw new ToolError(E.BAD_ARGS, "Khong resolve duoc until.ref: thieu snapshot store.", { hint: "Goi snapshot truoc." });
    }
    const resolved = store.resolve(String(args?.__clientId ?? "default"), tabId, { ref });
    if (!resolved || !resolved.entry || !resolved.entry.backendNodeId) {
      throw new ToolError(E.REF_NOT_FOUND, `until.ref "${ref}" khong thuoc snapshot hien tai.`, { details: { ref }, hint: "Goi snapshot lai de lay ref moi." });
    }
    return { kind: "ref", ref, backendNodeId: resolved.entry.backendNodeId, snapshot: resolved.snapshot ?? null };
  }

  function resolveUntil(args, tabId) {
    const raw = args.until;
    if (raw === undefined || raw === null) return null;
    if (typeof raw === "string") {
      // String of shape "eN" must go through the same store + identity lookup as until:{ref:"eN"}.
      return /^e\d+$/.test(raw) ? resolveUntilRef(raw, args, tabId) : { kind: "text", text: raw };
    }
    if (raw.ref !== undefined) return resolveUntilRef(String(raw.ref), args, tabId);
    if (raw.selector) return { kind: "selector", selector: String(raw.selector) };
    if (raw.text) return { kind: "text", text: String(raw.text) };
    throw new ToolError(E.BAD_ARGS, "until can {ref|selector|text}.", { hint: 'Vi du: until:{selector:"#results"} hoac until:{text:"Ket qua"}.' });
  }

  function assertRefIdentityFresh(id, ref, snapshot, dispatchedSteps = 0) {
    if (!ref || !snapshot) return;
    if (typeof recheckIdentity === "function") {
      try {
        recheckIdentity({ ref }, snapshot, id);
        return;
      } catch (err) {
        if (err && typeof err === "object") err.dispatchedSteps = dispatchedSteps;
        throw err;
      }
    }
    const epoch = M.pageEpoch ? M.pageEpoch(id) : 0;
    if (snapshot.epoch !== undefined && snapshot.epoch !== epoch) {
      const err = new ToolError(E.STALE_REF, `Ref ${ref} cu (${snapshot.epoch}->${epoch})`, {
        details: { ref, recordedEpoch: snapshot.epoch, currentEpoch: epoch },
      });
      err.dispatchedSteps = dispatchedSteps;
      throw err;
    }
    if (typeof M.docIdentity === "function") {
      const ident = M.docIdentity(id);
      if (ident !== null) {
        const proof = snapshot.identity ?? null;
        if (proof?.mode === "unstable" || (proof && proof.mode !== "proven") || !ident?.known) {
          const err = new ToolError(E.STALE_REF, `Document identity is unknown for ${ref}; take a new snapshot.`, {
            details: { ref, reason: proof?.mode === "unstable" ? "capture_unstable" : "identity_unknown" },
          });
          err.dispatchedSteps = dispatchedSteps;
          throw err;
        }
        const recordedEpoch = proof?.main?.attachEpoch;
        if (recordedEpoch !== undefined && ident?.attachEpoch !== undefined && recordedEpoch !== ident.attachEpoch) {
          const err = new ToolError(E.STALE_REF, `Document was re-attached for ${ref}; snapshot again.`, {
            details: { ref, reason: "attach_changed" },
          });
          err.dispatchedSteps = dispatchedSteps;
          throw err;
        }
        const recordedLoader = proof?.main?.loaderId ?? snapshot.doc?.loaderId ?? null;
        if (recordedLoader && ident?.loaderId && recordedLoader !== ident.loaderId) {
          const err = new ToolError(E.STALE_REF, `Frame document changed for ${ref}`, {
            details: { ref, reason: "loader_changed", recordedLoader, liveLoader: ident.loaderId },
          });
          err.dispatchedSteps = dispatchedSteps;
          throw err;
        }
      }
    }
  }

  async function probeUntil(id, spec) {
    const started = Date.now();
    try {
      if (spec.kind === "ref") {
        const box = await dom.getViewportBox(M, id, spec.backendNodeId, { scroll: false });
        return { visible: boxVisible(box, await readViewport(id)), kind: spec.kind, box: box ?? null, elapsedMs: Date.now() - started };
      }
      const response = await M.send(id, "Runtime.evaluate", { expression: untilProbeExpression(spec), returnByValue: true });
      const value = response?.result?.value ?? {};
      return { visible: Boolean(value.visible), kind: spec.kind, box: value.box ?? null, reason: value.reason ?? null, elapsedMs: Date.now() - started };
    } catch (error) {
      return { visible: false, kind: spec.kind, error: error?.message ?? String(error), elapsedMs: Date.now() - started };
    }
  }

  async function targetNode(args, id) {
    if (args.selector) {
      const entry = await dom.resolveSelector(M, id, String(args.selector));
      return { backendNodeId: entry.backendNodeId, ref: null, selector: String(args.selector) };
    }
    const ref = String(args.ref ?? "");
    if (!/^e\d+$/.test(ref)) throw new ToolError(E.BAD_ARGS, "Can ref (e<id>) hoac selector.", { hint: "Goi snapshot de lay ref moi." });
    if (!store || typeof store.resolve !== "function") {
      throw new ToolError(E.BAD_ARGS, "Khong resolve duoc ref: thieu snapshot store.", { hint: "Goi snapshot truoc." });
    }
    const clientId = String(args?.__clientId ?? "default");
    const resolved = store.resolve(clientId, id, { ref });
    if (!resolved || !resolved.entry || !resolved.entry.backendNodeId) {
      throw new ToolError(E.REF_NOT_FOUND, `Ref "${ref}" khong thuoc snapshot hien tai.`, { details: { ref, tabId: id }, hint: "Goi snapshot lai de lay ref moi." });
    }
    return { backendNodeId: resolved.entry.backendNodeId, ref, selector: null, snapshot: resolved.snapshot ?? null };
  }

  async function wheelAction(id, args, options = {}) {
    // A background tab makes the Input domain unreliable: Chrome throttles
    // Input.dispatchMouseEvent to seconds while Runtime.evaluate stays fast, so a
    // wheel sent to a hidden tab can time out and never reach the page. Detect
    // that first and scroll from inside the document instead.
    if (options.domFallback !== true && bool(args.domFallback, false) !== true) {
      const vis = await M.send(id, "Runtime.evaluate", {
        expression: "document.visibilityState",
        returnByValue: true,
      }).then((r) => r?.result?.value ?? "unknown").catch(() => "unknown");
      if (vis === "hidden") {
        const vp0 = options.viewport ?? (await readViewport(id));
        const dx = Math.round(num(options.deltaX, num(args.deltaX, num(args.delta_x, 0))));
        const dy = Math.round(num(options.deltaY, num(args.deltaY, num(args.delta_y, 600))));
        const started = Date.now();
        await M.send(id, "Runtime.evaluate", {
          expression: `(()=>{window.scrollBy(${dx},${dy});return 1})()`,
          returnByValue: true,
        });
        const vp1 = await readViewport(id).catch(() => vp0);
        const afterY = vp1?.y ?? vp0.y;
        const movedY = afterY - vp0.y;
        const moved = movedY !== 0;
        return {
          text: `Scroll window.scrollBy y=${afterY}` + (moved ? "" : " [khong doi vi tri: wheel co the bi bo qua]"),
          data: {
            tabId: id, via: "dom", how: "window.scrollBy", mode: String(options.mode ?? args.mode ?? "wheel"), human: false, x: 400, y: 400,
            steps: dy !== 0 || dx !== 0 ? 1 : 0, deltaX: dx, deltaY: dy,
            dispatchedDeltaX: dx, dispatchedDeltaY: dy,
            deltasX: [dx], deltasY: [dy],
            durationMs: Date.now() - started,
            hiddenFallback: true,
            fallbackReason: "tab dang an (visibilityState=hidden); Input domain bi throttle",
            scrollBefore: { x: vp0.x, y: vp0.y },
            scrollAfter: { x: vp1?.x ?? vp0.x, y: afterY },
            moved, movedX: (vp1?.x ?? vp0.x) - vp0.x, movedY,
            viewportHeight: vp0.h ?? 600,
          },
        };
      }
    }
    const viewport = options.viewport ?? (await readViewport(id));
    const vw = viewport.w, vh = viewport.h;
    const x = Math.min(vw - 1, Math.max(1, Math.round(num(args.x, Math.min(400, vw - 1)))));
    const y = Math.min(vh - 1, Math.max(1, Math.round(num(args.y, Math.min(400, vh - 1)))));
    const pan = bool(args.horizontal, false) || bool(args.pan, false) || String(args.mode ?? "").toLowerCase() === "pan";
    const hasX = options.deltaX !== undefined || args.deltaX !== undefined || args.delta_x !== undefined;
    let deltaX = Math.round(num(options.deltaX, num(args.deltaX, num(args.delta_x, 0))));
    let deltaY = Math.round(num(options.deltaY, num(args.deltaY, num(args.delta_y, hasX ? 0 : 600))));
    if (pan) { deltaX = hasX ? deltaX : deltaY; deltaY = 0; }
    const humanFlag = bool(args.human, false);
    let mode = String(options.mode ?? args.mode ?? "").toLowerCase();
    if (!mode) mode = humanFlag || pan ? "inertia" : "wheel";
    if (!["wheel", "smooth", "inertia"].includes(mode)) mode = humanFlag ? "inertia" : "wheel";
    const human = options.human ?? (humanFlag || mode !== "wheel");
    const startedAt = Date.now();
    const before = { x: viewport.x, y: viewport.y };
    const plan = buildWheelPlan({ deltaX, deltaY, mode, steps: num(args.steps, 0) || undefined, notch: num(args.notch, 100), momentum: num(args.momentum, 0.9) });
    const untilSpec = options.until === null ? null : options.until ?? resolveUntil(args, id);
    let pointer = null, until = null, pauseMeasuredMs = 0, backtrack = null, via = "cdp", fallbackReason = null, fallback = null;
    let main = { steps: 0, deltasX: [], deltasY: [], dispatchedX: 0, dispatchedY: 0, durationMs: 0 };

    try {
      if (human) pointer = await movePointer(id, x, y, args, { w: vw, h: vh });
      if (untilSpec) {
        const timeoutMs = Math.max(200, num(args.untilTimeoutMs, 4000));
        const intervalMs = Math.max(20, num(args.untilIntervalMs, 120));
        const direction = /^up$/i.test(String(args.direction)) ? -1 : 1;
        const notch = Math.max(20, num(args.notch, 100));
        const span = Math.max(Math.abs(plan.totalX), Math.abs(plan.totalY));
        const scale = span > notch ? notch / span : 1;
        const perAttempt = plan.steps.length && span <= notch ? plan : buildWheelPlan({
          deltaX: Math.round(plan.totalX * scale),
          deltaY: plan.totalY || plan.totalX ? Math.round(plan.totalY * scale) : direction * notch,
          mode: human ? "inertia" : "wheel",
          notch,
          momentum: num(args.momentum, 0.9),
        });
        const untilStart = Date.now();
        if (untilSpec.kind === "ref") assertRefIdentityFresh(id, untilSpec.ref, untilSpec.snapshot, main.steps);
        let attempts = 0, probe = await probeUntil(id, untilSpec);
        while (!probe.visible) {
          if (Date.now() - untilStart >= timeoutMs) {
            const error = new ToolError(E.TIMEOUT, `until khong thay ${untilSpec.kind} sau ${Date.now() - untilStart}ms`, {
              details: { until: untilSpec, attempts, scrolledY: main.dispatchedY, lastProbe: probe },
              hint: "Tang untilTimeoutMs, kiem tra selector/text, hoac scroll thu cong.",
            });
            error.dispatchedSteps = main.steps;
            throw error;
          }
          if (untilSpec.kind === "ref") assertRefIdentityFresh(id, untilSpec.ref, untilSpec.snapshot, main.steps);
          const part = await dispatchPlan(id, perAttempt, x, y);
          main.steps += part.steps;
          main.deltasX.push(...part.deltasX); main.deltasY.push(...part.deltasY);
          main.dispatchedX += part.dispatchedX; main.dispatchedY += part.dispatchedY;
          main.durationMs += part.durationMs;
          attempts += 1;
          await pageSleep(M, id, intervalMs);
          if (untilSpec.kind === "ref") assertRefIdentityFresh(id, untilSpec.ref, untilSpec.snapshot, main.steps);
          probe = await probeUntil(id, untilSpec);
          if (probe.visible && untilSpec.kind === "ref") assertRefIdentityFresh(id, untilSpec.ref, untilSpec.snapshot, main.steps);
        }
        until = { found: true, attempts, elapsedMs: Date.now() - untilStart, kind: untilSpec.kind, lastProbe: probe };
      } else {
        main = await dispatchPlan(id, plan, x, y);
      }
      const pauseMs = Math.max(0, num(args.pauseMs, 0));
      if (pauseMs > 0) { const pauseStart = Date.now(); await pageSleep(M, id, pauseMs); pauseMeasuredMs = Date.now() - pauseStart; }
      if (bool(args.backtrack, false) || num(args.backtrackRatio, 0) > 0) {
        const ratio = typeof args.backtrack === "number" ? args.backtrack : num(args.backtrackRatio, 0.1);
        const backX = backtrackDelta(main.dispatchedX, { ratio }), backY = backtrackDelta(main.dispatchedY, { ratio });
        if (backX || backY) {
          const part = await dispatchPlan(id, buildWheelPlan({
            deltaX: backX, deltaY: backY, mode: human ? "inertia" : "wheel",
            notch: num(args.notch, 100), momentum: num(args.momentum, 0.9),
          }), x, y);
          backtrack = { deltaX: backX, deltaY: backY, ...part };
          main.steps += part.steps;
          main.dispatchedX += part.dispatchedX; main.dispatchedY += part.dispatchedY;
          main.durationMs += part.durationMs;
        }
      }
    } catch (error) {
      const dispatched = main.steps + Number(error?.dispatchedSteps ?? 0);
      if (error instanceof ToolError) throw error;
      if (!bool(args.domFallback, false) || dispatched > 0) {
        throw new ToolError(E.UNSUPPORTED, `Input dispatch that bai: ${error?.message ?? error}`, {
          details: { tabId: id, x, y, deltaX, deltaY, dispatchedSteps: dispatched },
          hint: 'Kiem tra Input domain/Debugger; hoac dat domFallback:true de dung window.scrollBy (via:"dom").',
        });
      }
      let response;
      try {
        response = await M.send(id, "Runtime.evaluate", {
          expression: `(()=>{window.scrollBy(${deltaX},${deltaY});return{x:Math.round(scrollX),y:Math.round(scrollY)};})()`, returnByValue: true,
        });
      } catch (fallbackError) {
        throw new ToolError(E.UNSUPPORTED, `window.scrollBy fallback that bai: ${fallbackError?.message ?? fallbackError}`, {
          details: { tabId: id, x, y, deltaX, deltaY },
          hint: "Kiem tra tab/page con song; thu lai voi human:false de chan doan Input.",
        });
      }
      via = "dom";
      fallbackReason = `Input.dispatchMouseEvent failed: ${error?.message ?? error}`;
      fallback = response?.result?.value ?? null;
    }

    // Wheel scrolling is animated: an immediate read lands before the page has
    // moved and would report "no movement" for a scroll that did happen. Poll
    // until the position settles (bounded) before judging the effect.
    let afterViewport = await readViewport(id).catch(() => viewport);
    if (via !== "dom") {
      const startY = before.y;
      const settleDeadline = Date.now() + Math.min(1500, Math.max(400, num(args.settleTimeoutMs, 900)));
      let prevY = afterViewport.y;
      let stableReads = 0;
      while (Date.now() < settleDeadline) {
        await new Promise((r) => setTimeout(r, 30));
        const again = await readViewport(id).catch(() => null);
        if (!again) break;
        const moved = again.y !== startY;
        afterViewport = again;
        if (again.y === prevY) stableReads += 1;
        else stableReads = 0;
        prevY = again.y;
        if (moved && stableReads >= 2) break;
      }
    }
    const after = { x: afterViewport.x, y: afterViewport.y };
    // A wheel the browser discards leaves the position unchanged, while the plan
    // still reports N steps dispatched. Measure the effect, not the intent, so a
    // no-op cannot be mistaken for a successful scroll.
    const movedY = after.y - before.y;
    const movedX = after.x - before.x;
    const moved = movedY !== 0 || movedX !== 0;
    if (via === "cdp" && main.steps === 0) via = "none";
    const how = via === "dom" ? "window.scrollBy" : human ? "humanWheel" : "mouseWheel";
    return {
      text: (via === "dom" ? `Scroll dom fallback y=${after.y} (${fallbackReason})` : `Scroll ${how} ${main.steps} steps y=${after.y}`) + (moved ? "" : " [khong doi vi tri: wheel co the bi bo qua]"),
      data: {
        tabId: id, via, how, mode, human: Boolean(human), x, y,
        steps: main.steps, deltaX, deltaY,
        dispatchedDeltaX: main.dispatchedX, dispatchedDeltaY: main.dispatchedY,
        deltasX: main.deltasX, deltasY: main.deltasY,
        durationMs: main.durationMs,
        pointerDurationMs: pointer?.durationMs ?? 0, pointerPoints: pointer?.points ?? 0,
        pauseMs: Math.max(0, num(args.pauseMs, 0)), pauseMeasuredMs,
        totalMs: Date.now() - startedAt,
        scrollBefore: before, scrollAfter: after, moved, movedX, movedY, viewportHeight: vh,
        ...(until ? { until } : {}),
        ...(backtrack ? { backtrack } : {}),
        ...(fallback ? { fallback } : {}),
        ...(fallbackReason ? { fallbackReason } : {}),
      },
    };
  }

  TOOLS.set("scroll", async (args) => {
    const id = await o(args);
    Y(id);
    if (args.gesture !== undefined) {
      // Gesture names are routed explicitly; an unknown name must not silently
      // degrade to a wheel scroll (that was a real wrong-path bug). `flick` is
      // the documented alias of `fling`.
      const raw = String(args.gesture ?? "").toLowerCase().replace(/-/g, "_");
      const gesture = raw === "flick" ? "fling" : raw;
      const supported = ["swipe", "pinch", "rotate", "fling"];
      if (!supported.includes(gesture)) {
        throw new ToolError(E.BAD_ARGS, `scroll gesture khong ho tro: ${raw}`, {
          details: { gesture: raw, supported },
          hint: "Dung swipe|pinch|rotate|fling (hoac flick); hanh vi wheel la mac dinh khi khong truyen gesture.",
        });
      }
      const x = num(args.x, 400), y = num(args.y, 400), deltaX = num(args.delta_x, 0), deltaY = num(args.delta_y, 600);
      const travel = gesture === "swipe" || gesture === "fling";
      const touchRes = await dispatchTouchGesture(M, id, gesture, {
        x, y,
        toX: args.toX ?? (travel ? x - deltaX : undefined),
        toY: args.toY ?? (travel ? y - deltaY : undefined),
        angle: args.angle,
        scale: num(args.scale, 1.5),
        steps: num(args.steps, 10),
        holdMs: num(args.holdMs, 550),
        sleep,
      });
      return {
        text: `Touch ${touchRes.gesture}`,
        data: { tabId: id, how: "touch", via: "touch", gesture: touchRes.gesture, steps: touchRes.frames, deltaX, deltaY, durationMs: touchRes.durationMs, scrollBefore: { x, y }, scrollAfter: await readViewport(id).then((v) => ({ x: v.x, y: v.y })).catch(() => ({ x, y })), ...touchRes },
      };
    }
    return wheelAction(id, args);
  });

  TOOLS.set("page_scroll", async (args) => {
    const id = await o(args);
    Y(id);
    const viewport = await readViewport(id);
    const page = planPageScroll({ direction: args.direction, count: args.count, viewportHeight: viewport.h });
    const human = args.human !== false;
    const result = await wheelAction(id, args, {
      deltaX: page.deltaX, deltaY: page.deltaY,
      mode: human ? "inertia" : "smooth", human, viewport, until: null,
    });
    result.data.direction = page.direction;
    result.data.count = page.count;
    result.text = `Page ${page.direction} x${page.count} y=${result.data.scrollAfter.y}`;
    return result;
  });

  TOOLS.set("scroll_into_view", async (args) => {
    const id = await o(args);
    Y(id);
    const target = await targetNode(args, id);
    const align = normalizeAlign(args.align);
    const startedAt = Date.now();
    const beforeViewport = await readViewport(id);
    const beforeBox = await dom.getViewportBox(M, id, target.backendNodeId, { scroll: false });
    if (!beforeBox) throw new ToolError(E.NOT_INTERACTIVE, `Khong co box cho ${target.ref ?? target.selector}`, { hint: "Goi snapshot lai de lay ref moi." });
    const visibleBefore = boxFullyVisible(beforeBox, beforeViewport);
    let steps = 0;
    if (!visibleBefore || bool(args.force, false) || args.align !== undefined) {
      if (target.ref && target.snapshot) {
        assertRefIdentityFresh(id, target.ref, target.snapshot);
      }
      await dom.runOnElement(
        M,
        id,
        target.backendNodeId,
        `if(el.scrollIntoView)el.scrollIntoView({block:${JSON.stringify(align)},inline:'nearest',behavior:'instant'});return true;`,
        {
          beforeCall: () => {
            if (target.ref && target.snapshot) assertRefIdentityFresh(id, target.ref, target.snapshot);
          },
        },
      );
      steps = 1;
      
    }
    const afterViewport = await readViewport(id);
    const afterBox = await dom.getViewportBox(M, id, target.backendNodeId, { scroll: false });
    return {
      text: `Scroll into view ${target.ref ?? target.selector} (${align}) y=${afterViewport.y}`,
      data: {
        tabId: id, via: steps ? "dom" : "none", how: "scrollIntoView", steps, align,
        ref: target.ref, selector: target.selector,
        deltaY: afterViewport.y - beforeViewport.y,
        durationMs: Date.now() - startedAt,
        scrollBefore: { x: beforeViewport.x, y: beforeViewport.y },
        scrollAfter: { x: afterViewport.x, y: afterViewport.y },
        visibleBefore, visible: boxFullyVisible(afterBox, afterViewport),
        box: afterBox ?? beforeBox,
      },
    };
  });
}
