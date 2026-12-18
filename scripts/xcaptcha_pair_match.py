#!/usr/bin/env python3
"""xCaptcha text/click pair matcher (research prototype).

Input: a PNG saved by `challenge_shot` with challengeRect around the xCaptcha
modal (300x455 CSS px). Output: ranked tile pairs (1-based, row-major 2x4).

Pipeline:
  1. crop the code strip and the eight tile cells;
  2. threshold dark glyph pixels and close small gaps;
  3. split the code strip into connected glyph components;
  4. SIFT-match each code component against every tile (ratio test);
  5. assign each component to its best tile and rank pairs by coverage.

This is a host-side helper. It needs opencv-python-headless + numpy.
"""
import argparse
import collections
import itertools
import json
import os
import re
import sys

import cv2
import numpy as np


def detect_cells(img):
    """Return (code, tiles) for a 300x455-ish modal screenshot.

    The xCaptcha modal uses light-blue rounded cell borders. We detect the
    horizontal/vertical border peaks; if detection fails, fall back to the
    standard 330x480 layout produced by a 300x455 challengeRect.
    """
    h, w = img.shape[:2]
    # light blue border ~ (204,222,245) RGB
    b, g, r = img[:, :, 0].astype(int), img[:, :, 1].astype(int), img[:, :, 2].astype(int)
    mask = (abs(r - 204) < 28) & (abs(g - 222) < 24) & (abs(b - 245) < 20)
    rows = mask.sum(axis=1)
    cols = mask.sum(axis=0)
    row_peaks = [i for i, v in enumerate(rows) if v > max(80, w * 0.45)]
    col_peaks = [i for i, v in enumerate(cols) if v > max(60, h * 0.15)]
    if len(row_peaks) >= 3 and len(col_peaks) >= 2:
        # collapse adjacent peaks
        def collapse(xs):
            out = []
            for x in xs:
                if not out or x - out[-1] > 4:
                    out.append(x)
            return out
        rp, cp = collapse(row_peaks), collapse(col_peaks)
        if len(rp) >= 3 and len(cp) >= 2:
            top, bottom = rp[0], rp[-1]
            # four tile rows between top and bottom
            step = (bottom - top) / 4.0
            tiles = []
            for row in range(4):
                y0 = int(round(top + row * step))
                y1 = int(round(top + (row + 1) * step))
                for col in range(2):
                    x0 = cp[0] if col == 0 else cp[1]
                    x1 = cp[1] if col == 0 else (cp[2] if len(cp) > 2 else w - 12)
                    tiles.append(img[y0:y1, x0:x1])
            code = img[max(0, top - 160):max(0, top - 55), 10:w - 10]
            if len(tiles) == 8 and code.size:
                return code, tiles

    # fallback: 300x455 live challenge_shot (xcaptcha.com demo / 2captcha login)
    if 285 <= w <= 320 and 430 <= h <= 480:
        code = img[8:106, 8:w - 8]
        tiles = []
        for row in range(4):
            for col in range(2):
                x0 = 10 + col * 141
                y0 = 150 + row * 52
                tiles.append(img[y0:y0 + 50, x0:x0 + 139])
        return code, tiles

    # fallback: standard 330x480 saved shot
    code = img[15:95, 15:315]
    tiles = []
    for row in range(4):
        for col in range(2):
            x0 = 27 + col * 138
            y0 = 166 + row * 52
            tiles.append(img[y0:y0 + 48, x0:x0 + 134])
    return code, tiles


def up(img):
    return cv2.resize(img, None, fx=5, fy=5, interpolation=cv2.INTER_CUBIC)


def _norm_text(s):
    return re.sub(r"[^A-Z0-9]", "", str(s or "").upper())


def _lev(a, b):
    if a == b:
        return 0
    if not a:
        return len(b)
    if not b:
        return len(a)
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(cur[-1] + 1, prev[j] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def ocr_pair(code_img, tiles, model_dir=None):
    """Optional host OCR solver. EasyOCR is local; no API key or network model download."""
    import easyocr

    reader = easyocr.Reader(
        ["en"],
        model_storage_directory=model_dir or os.environ.get("EASYOCR_MODEL_DIR"),
        download_enabled=False,
        gpu=False,
    )

    def read_one(img):
        variants = [
            img,
            cv2.resize(img, None, fx=3, fy=3, interpolation=cv2.INTER_CUBIC),
            cv2.cvtColor(img, cv2.COLOR_BGR2GRAY),
        ]
        best = ""
        for v in variants:
            try:
                out = reader.readtext(
                    v,
                    detail=0,
                    paragraph=False,
                    allowlist="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789",
                )
            except Exception:
                out = []
            s = _norm_text(" ".join(str(x) for x in out))
            if len(s) > len(best):
                best = s
        return best

    code = read_one(code_img)
    texts = [read_one(t) for t in tiles]
    ranked = []
    for i, j in itertools.combinations(range(len(texts)), 2):
        for order in ((i, j), (j, i)):
            joined = texts[order[0]] + texts[order[1]]
            ranked.append({
                "tiles0": list(order),
                "tiles": [order[0] + 1, order[1] + 1],
                "distance": _lev(code, joined),
                "joined": joined,
                "ocr": [texts[order[0]], texts[order[1]]],
            })
    ranked.sort(key=lambda r: (r["distance"], r["tiles0"]))
    return {"method": "ocr", "code": code, "tiles_ocr": texts, "ranked": ranked[:8]}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("image")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--ocr", action="store_true", help="use local EasyOCR and fuzzy code matching (best effort)")
    ap.add_argument("--easyocr-model-dir", default=os.environ.get("EASYOCR_MODEL_DIR"))
    args = ap.parse_args()
    img = cv2.imread(args.image)
    if img is None:
        sys.exit(f"cannot read {args.image}")

    code, tiles = detect_cells(img)

    if args.ocr:
        try:
            out = ocr_pair(code, tiles, args.easyocr_model_dir)
            if args.json:
                print(json.dumps(out, indent=2))
            else:
                print("code:", out["code"])
                print("tiles:", out["tiles_ocr"])
                print("top pairs:", [(r["tiles0"], r["distance"], r["joined"]) for r in out["ranked"][:5]])
            return
        except Exception as e:
            print(f"ocr unavailable: {e}", file=sys.stderr)

    gray = cv2.cvtColor(code, cv2.COLOR_BGR2GRAY)
    mask = (gray < 165).astype(np.uint8) * 255
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
    n, labels, stats, _ = cv2.connectedComponentsWithStats(mask, 8)
    comps = [i for i in range(1, n) if stats[i, 4] > 25]
    comps.sort(key=lambda i: stats[i, 0])

    sift = cv2.SIFT_create(nfeatures=800, contrastThreshold=0.004, edgeThreshold=15)

    def desc(image):
        return sift.detectAndCompute(up(image), None)[1]

    tile_desc = [desc(t) for t in tiles]
    bf = cv2.BFMatcher(cv2.NORM_L2)
    tally = collections.Counter()
    detail = []
    for ci in comps:
        x, y, w, h, _ = stats[ci]
        pad = 4
        x0, y0 = max(0, x - pad), max(0, y - pad)
        x1, y1 = min(code.shape[1], x + w + pad), min(code.shape[0], y + h + pad)
        glyph = code[y0:y1, x0:x1].copy()
        keep = labels[y0:y1, x0:x1] == ci
        glyph[~keep] = 255
        dc = desc(glyph)
        scores = []
        for d in tile_desc:
            if dc is None or d is None:
                scores.append(0)
                continue
            ms = bf.knnMatch(dc, d, k=2)
            scores.append(sum(1 for a, b in ms if a.distance < 0.75 * b.distance))
        best = int(np.argmax(scores)) + 1
        tally[best] += 1
        detail.append({"x": int(x), "w": int(w), "tile": best, "scores": scores})

    ranked = []
    for i in range(1, 9):
        for j in range(i + 1, 9):
            ranked.append({"tiles": [i, j], "score": tally[i] + tally[j]})
    ranked.sort(key=lambda r: (-r["score"], r["tiles"]))
    out = {"tally": dict(tally), "ranked": ranked[:8], "components": detail}
    if args.json:
        print(json.dumps(out, indent=2))
    else:
        print("components:", [(c["x"], c["tile"], c["scores"]) for c in detail])
        print("tally:", dict(tally))
        print("top pairs:", [(r["tiles"], r["score"]) for r in ranked[:5]])


if __name__ == "__main__":
    main()
