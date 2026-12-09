// Tabletop Surface Analyzer. COCO-SSD has no "plate" class, so we look for
// plates/platters directly in pixels of the zoomed table crop:
//   1. ceramic-white coverage (high luminance, low saturation)
//   2. Sobel edge density
//   3. gradient-directed circular Hough transform (plates are round rims)
// The score is compared to a per-table empty-surface baseline captured when
// the table is AVAILABLE, so a white tablecloth does not read as "plate".
// Pure function over RGBA pixels → unit-testable without a browser.

export interface PixelBuffer {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface PlateResult {
  score: number;
  circleScore: number;
  whiteFrac: number;
  edgeDensity: number;
  /** Best circle in buffer-normalised coords (0..1). */
  circle: { cx: number; cy: number; r: number } | null;
}

export function analyzePlate(buf: PixelBuffer): PlateResult {
  const { data, width: W, height: H } = buf;
  const N = W * H;
  const lum = new Float32Array(N);
  let white = 0;
  for (let i = 0; i < N; i++) {
    const r = data[i * 4] / 255;
    const g = data[i * 4 + 1] / 255;
    const b = data[i * 4 + 2] / 255;
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    lum[i] = l;
    const sat = mx === 0 ? 0 : (mx - mn) / mx;
    if (l > 0.7 && sat < 0.2) white++;
  }
  const whiteFrac = white / N;

  // Sobel
  const gx = new Float32Array(N);
  const gy = new Float32Array(N);
  const mag = new Float32Array(N);
  let sum = 0;
  let sumSq = 0;
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      const a = lum[i - W - 1], b = lum[i - W], c = lum[i - W + 1];
      const d = lum[i - 1], f = lum[i + 1];
      const g = lum[i + W - 1], h = lum[i + W], k = lum[i + W + 1];
      const sx = c + 2 * f + k - (a + 2 * d + g);
      const sy = g + 2 * h + k - (a + 2 * b + c);
      gx[i] = sx;
      gy[i] = sy;
      const m = Math.hypot(sx, sy);
      mag[i] = m;
      sum += m;
      sumSq += m * m;
    }
  }
  const inner = (W - 2) * (H - 2);
  const mean = sum / inner;
  const std = Math.sqrt(Math.max(0, sumSq / inner - mean * mean));
  const thresh = Math.max(0.25, mean + 1.5 * std);

  const edges: number[] = [];
  for (let i = 0; i < N; i++) if (mag[i] > thresh) edges.push(i);
  const edgeDensity = edges.length / inner;

  // Gradient-directed circular Hough. Centres are binned at 2 px and peaks are
  // read as 3x3 neighbourhood sums, so rounding scatter does not split votes.
  const minR = Math.max(4, Math.round(Math.min(W, H) * 0.1));
  const maxR = Math.round(Math.min(W, H) * 0.48);
  const rStep = 2;
  const nR = Math.floor((maxR - minR) / rStep) + 1;
  const BW = Math.ceil(W / 2);
  const BH = Math.ceil(H / 2);
  const acc = new Uint16Array(BW * BH * nR);
  const stride = Math.max(1, Math.floor(edges.length / 2500));
  for (let e = 0; e < edges.length; e += stride) {
    const i = edges[e];
    const x = i % W;
    const y = (i / W) | 0;
    const m = mag[i] || 1;
    const ux = gx[i] / m;
    const uy = gy[i] / m;
    for (let ri = 0; ri < nR; ri++) {
      const r = minR + ri * rStep;
      for (let sgn = -1; sgn <= 1; sgn += 2) {
        const cx = Math.round(x + sgn * ux * r);
        const cy = Math.round(y + sgn * uy * r);
        if (cx < 0 || cy < 0 || cx >= W || cy >= H) continue;
        acc[((cy >> 1) * BW + (cx >> 1)) * nR + ri]++;
      }
    }
  }
  let bestScore = 0;
  let bestBx = -1, bestBy = -1, bestRi = -1;
  for (let by = 1; by < BH - 1; by++) {
    for (let bx = 1; bx < BW - 1; bx++) {
      for (let ri = 0; ri < nR; ri++) {
        if (acc[(by * BW + bx) * nR + ri] < 3) continue;
        let v = 0;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) v += acc[((by + dy) * BW + (bx + dx)) * nR + ri];
        const r = minR + ri * rStep;
        // Sobel rims are ~2 px thick, so a complete crisp rim yields ~2 votes per unit circumference.
        const s = v / ((2 * 2 * Math.PI * r) / stride);
        if (s > bestScore) {
          bestScore = s;
          bestBx = bx; bestBy = by; bestRi = ri;
        }
      }
    }
  }
  let circle: PlateResult["circle"] = null;
  let circleScore = 0;
  if (bestRi >= 0) {
    const r = minR + bestRi * rStep;
    const cx = bestBx * 2 + 1;
    const cy = bestBy * 2 + 1;
    // Rim contrast: inside the circle should differ from the ring just outside it.
    let inS = 0, inN = 0, outS = 0, outN = 0;
    for (let a = 0; a < 24; a++) {
      const th = (a / 24) * Math.PI * 2;
      const xi = Math.round(cx + Math.cos(th) * r * 0.8), yi = Math.round(cy + Math.sin(th) * r * 0.8);
      const xo = Math.round(cx + Math.cos(th) * r * 1.2), yo = Math.round(cy + Math.sin(th) * r * 1.2);
      if (xi >= 0 && yi >= 0 && xi < W && yi < H) { inS += lum[yi * W + xi]; inN++; }
      if (xo >= 0 && yo >= 0 && xo < W && yo < H) { outS += lum[yo * W + xo]; outN++; }
    }
    const contrast = inN && outN ? Math.abs(inS / inN - outS / outN) : 0;
    circleScore = Math.min(1, bestScore * 1.4) * Math.min(1, 0.35 + contrast * 3);
    circle = { cx: cx / W, cy: cy / H, r: r / Math.min(W, H) };
  }

  const score = Math.min(
    1,
    0.5 * circleScore + 0.3 * Math.min(1, whiteFrac * 3.5) + 0.2 * Math.min(1, edgeDensity * 8),
  );
  return { score, circleScore, whiteFrac, edgeDensity, circle };
}

/**
 * Plate decision. White paper such as a menu or a receipt scores high on
 * whiteness and edges alone, so a round rim is always required: measured on
 * the café clip, menus on empty tables reach a rim score of 0.53 at most,
 * the glasses left on a table 0.66-1.0. With a per-table empty-surface
 * baseline the score must also rise clearly above it; without one (the table
 * was never seen empty) the rim must be strong.
 */
export function isPlatePositive(score: number, baseline: number | null, circleScore = 1): boolean {
  if (baseline === null) return score >= 0.58 && circleScore >= 0.75;
  return score >= Math.max(0.45, baseline + 0.18) && circleScore >= 0.6;
}

/**
 * A plate or a glass does not move between two looks at the table; the
 * "circles" a person walking through the crop makes land somewhere new each
 * time. Coordinates are relative to the analysed crop.
 */
export function sameCircle(a: PlateResult["circle"], b: PlateResult["circle"]): boolean {
  if (!a || !b) return false;
  return Math.abs(a.cx - b.cx) <= 0.08 && Math.abs(a.cy - b.cy) <= 0.08 && Math.abs(a.r - b.r) <= 0.05;
}
