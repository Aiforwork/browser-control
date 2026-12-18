// Procedural AI Scene Compiler (Wave C).
//
// Lets AI Agents author original illustrations (without a bitmap source image)
// using compact normalized shapes (ellipses, arcs, strokes, bezier, polygons,
// hatch regions, fill-sweep regions) organized by artistic layer, compiled cleanly
// into executable multi-group DrawPlan batches.

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function num(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function pointInPoly(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    const hit = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (hit) inside = !inside;
  }
  return inside;
}

function clipSegmentsInsidePolygon(poly, angleDeg = 0, spacing = 0.015) {
  if (!Array.isArray(poly) || poly.length < 3) return [];
  const pts = poly.map((p) => (Array.isArray(p) ? [Number(p[0]), Number(p[1])] : [Number(p.x), Number(p.y)]));
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const rad = (num(angleDeg, 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const rot = pts.map(([x, y]) => {
    const dx = x - cx;
    const dy = y - cy;
    return [dx * cos - dy * sin, dx * sin + dy * cos];
  });
  const unrot = ([rx, ry]) => [
    clamp(cx + rx * cos + ry * sin, 0, 1),
    clamp(cy - rx * sin + ry * cos, 0, 1),
  ];

  const minY = Math.min(...rot.map((p) => p[1]));
  const maxY = Math.max(...rot.map((p) => p[1]));
  const step = clamp(num(spacing, 0.015), 0.004, 0.08);
  const segments = [];

  for (let y = minY + step * 0.4; y <= maxY - step * 0.2; y += step) {
    const intersections = [];
    for (let i = 0, j = rot.length - 1; i < rot.length; j = i++) {
      const [x1, y1] = rot[j];
      const [x2, y2] = rot[i];
      if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
        const t = (y - y1) / (y2 - y1);
        intersections.push(x1 + t * (x2 - x1));
      }
    }
    intersections.sort((a, b) => a - b);
    for (let k = 0; k + 1 < intersections.length; k += 2) {
      const a = unrot([intersections[k], y]);
      const b = unrot([intersections[k + 1], y]);
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) >= 0.004) {
        segments.push([a, b]);
      }
    }
  }
  return segments;
}

/**
 * Compile normalized polygon into boustrophedon zigzag fill-sweep strokes so
 * every drawing site (even without a Paint Bucket tool) can fill colors by brush.
 */
export function buildFillSweepFromPolygon(poly, { spacing = 0.014, angleDeg = -18, style = "fill_sweep", connectPasses = true } = {}) {
  const segs = clipSegmentsInsidePolygon(poly, angleDeg, spacing);
  if (!segs.length) return [];
  if (!connectPasses) {
    return segs.map((pair) => ({ points: pair, style, curves: false }));
  }

  const groups = [];
  let chain = [];
  let flip = false;
  for (let i = 0; i < segs.length; i++) {
    const [a, b] = segs[i];
    const start = flip ? b : a;
    const end = flip ? a : b;
    const prevEnd = chain.length ? chain[chain.length - 1] : null;
    if (prevEnd) {
      const mid = [(prevEnd[0] + start[0]) / 2, (prevEnd[1] + start[1]) / 2];
      const polyPts = poly.map((p) => (Array.isArray(p) ? [Number(p[0]), Number(p[1])] : [Number(p.x), Number(p.y)]));
      const closeEnough = Math.hypot(start[0] - prevEnd[0], start[1] - prevEnd[1]) <= spacing * 3.5;
      if (closeEnough && pointInPoly(mid[0], mid[1], polyPts) && chain.length < 32) {
        chain.push(start, end);
      } else {
        groups.push({ points: chain, style, curves: false });
        chain = [start, end];
      }
    } else {
      chain.push(start, end);
    }
    flip = !flip;
  }
  if (chain.length >= 2) groups.push({ points: chain, style, curves: false });
  return groups;
}

function compileItem(item, defaultStyle) {
  if (!item || typeof item !== "object") return [];
  const kind = String(item.kind || item.type || (item.bezier ? "bezier" : item.points ? "stroke" : "")).toLowerCase();
  const style = item.style || defaultStyle || "lineart";
  const baseOpts = {
    ...(item.pressure !== undefined ? { pressure: item.pressure } : {}),
    ...(item.taperIn !== undefined ? { taperIn: item.taperIn } : {}),
    ...(item.taperOut !== undefined ? { taperOut: item.taperOut } : {}),
    ...(item.roughness !== undefined ? { roughness: item.roughness } : {}),
    ...(item.curves !== undefined ? { curves: item.curves } : {}),
    ...(item.cornerAngleDeg !== undefined ? { cornerAngleDeg: item.cornerAngleDeg } : {}),
  };

  if (kind === "stroke" || kind === "polyline") {
    return Array.isArray(item.points) && item.points.length ? [{ points: item.points, style, ...baseOpts }] : [];
  }
  if (kind === "bezier") {
    return Array.isArray(item.bezier) && item.bezier.length
      ? [{ from: item.from, bezier: item.bezier, style, ...baseOpts }]
      : [];
  }
  if (kind === "ellipse" || kind === "circle") {
    const cx = num(item.cx, 0.5);
    const cy = num(item.cy, 0.5);
    const rx = num(item.rx ?? item.r, 0.12);
    const ry = num(item.ry ?? item.r, 0.12);
    const a0 = (num(item.startDeg, 0) * Math.PI) / 180;
    const a1 = (num(item.endDeg, 360) * Math.PI) / 180;
    const steps = clamp(Math.round(num(item.segments, 24)), 8, 72);
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const ang = a0 + ((a1 - a0) * i) / steps;
      pts.push([clamp(cx + rx * Math.cos(ang), 0, 1), clamp(cy + ry * Math.sin(ang), 0, 1)]);
    }
    if (item.fill) {
      return buildFillSweepFromPolygon(pts, { spacing: item.spacing ?? 0.015, angleDeg: item.angleDeg ?? -15, style: "fill_sweep" });
    }
    return [{ points: pts, style, curves: true, ...baseOpts }];
  }
  if (kind === "rect") {
    const x = num(item.x, 0.2);
    const y = num(item.y, 0.2);
    const w = num(item.width ?? item.w, 0.2);
    const h = num(item.height ?? item.h, 0.2);
    const poly = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
    if (item.fill) {
      return buildFillSweepFromPolygon(poly, { spacing: item.spacing ?? 0.015, angleDeg: item.angleDeg ?? -15, style: "fill_sweep" });
    }
    return [{ points: [...poly, poly[0]], style, curves: false, cornerAngleDeg: 170, ...baseOpts }];
  }
  if (kind === "polygon") {
    const poly = Array.isArray(item.points) ? item.points : [];
    if (poly.length < 3) return [];
    if (item.fill) {
      return buildFillSweepFromPolygon(poly, { spacing: item.spacing ?? 0.015, angleDeg: item.angleDeg ?? -15, style: "fill_sweep" });
    }
    return [{ points: item.closed === false ? poly : [...poly, poly[0]], style, ...baseOpts }];
  }
  if (kind === "fill_region") {
    return buildFillSweepFromPolygon(item.polygon || item.points || [], {
      spacing: item.spacing ?? 0.012,
      angleDeg: item.angleDeg ?? -18,
      style: item.style || "fill_sweep",
      connectPasses: item.connectPasses !== false,
    });
  }
  if (kind === "hatch_region") {
    const segs = clipSegmentsInsidePolygon(item.polygon || item.points || [], item.angleDeg ?? 38, item.spacing ?? 0.018);
    return segs.map((pair) => ({ points: pair, style: item.style || "hatching", curves: true, ...baseOpts }));
  }
  return [];
}

/**
 * Compile high-level AI Scene layers into a DrawPlan ready for `PlanStore.savePlan`.
 */
export function compileSceneToDrawPlan(scene = {}) {
  const layers = Array.isArray(scene.layers) ? scene.layers : [];
  if (!layers.length) {
    throw new Error("Scene can mang 'layers' (>= 1 layer voi items).");
  }
  const groups = [];
  const palette = [];

  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i];
    if (!layer || typeof layer !== "object") continue;
    const defaultStyle = layer.style || (layer.phase === "base_fill" ? "fill_sweep" : layer.phase === "shading" ? "glazing" : "lineart");
    const items = Array.isArray(layer.items) ? layer.items : Array.isArray(layer.shapes) ? layer.shapes : [];
    const strokes = [];
    for (const item of items) {
      strokes.push(...compileItem(item, defaultStyle));
    }
    if (!strokes.length && !layer.fillPoint) continue;
    if (layer.color && !palette.includes(layer.color)) palette.push(layer.color);
    groups.push({
      groupId: layer.groupId || `g${groups.length}`,
      phase: layer.phase || "lineart",
      label: layer.label || layer.name || `layer ${i + 1}`,
      toolHint: layer.toolHint || layer.tool || (layer.phase === "base_fill" ? "brush" : "brush"),
      color: layer.color || "#000000",
      brushSizePx: layer.brushSizePx ?? layer.size ?? null,
      opacity: layer.opacity ?? 1,
      fillPoint: layer.fillPoint ?? null,
      strokes,
    });
  }

  if (!groups.length) throw new Error("Khong compile duoc stroke hop le nao tu scene.layers.");
  return {
    mode: "scene",
    aspectRatio: num(scene.aspectRatio, 1),
    palette,
    groups,
  };
}
