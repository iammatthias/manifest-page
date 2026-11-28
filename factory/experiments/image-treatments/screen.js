// A halftone drawn at display time from a small tone map. Shared by build.ts (renders for review) and
// page.html (renders live in the browser). Plain JavaScript so the page can inline it unchanged.
//
// The tone map is 8-bit lightness (sRGB-encoded), gw x gh, screened as encoded (like build.ts's dithers). The screen is a 45 degree clustered dot:
// dot centres at (i*c, j*c) with i+j even, c = outW / lines. Each output pixel is supersampled ss x ss,
// so dot edges are smooth at any size. Returns the fraction of each pixel covered by the darker colour.

const SPOT_CDF = (() => {
  const n = 192;
  const vals = new Float64Array(n * n);
  let k = 0;
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) vals[k++] = spot(((i + 0.5) / n) * 2, ((j + 0.5) / n) * 2);
  return vals.sort();
})();

// Distance to the nearest dot centre minus distance to the nearest hole centre, in cell units.
function spot(u, v) {
  const iu = Math.floor(u);
  const iv = Math.floor(v);
  let dDot = Infinity;
  let dHole = Infinity;
  for (let j = iv; j <= iv + 1; j++)
    for (let i = iu; i <= iu + 1; i++) {
      const d = Math.hypot(u - i, v - j);
      if ((((i + j) % 2) + 2) % 2 === 0) dDot = Math.min(dDot, d);
      else dHole = Math.min(dHole, d);
    }
  return dDot - dHole;
}

function rank(f) {
  let lo = 0;
  let hi = SPOT_CDF.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (SPOT_CDF[mid] < f) lo = mid + 1;
    else hi = mid;
  }
  return lo / SPOT_CDF.length;
}

export function screenToneMap(tone, gw, gh, outW, outH, lines, ss = 3) {
  const c = outW / lines;
  const out = new Float32Array(outW * outH);
  const sx = gw / outW;
  const sy = gh / outH;
  for (let y = 0; y < outH; y++) {
    const ty = Math.min(gh - 1, Math.max(0, (y + 0.5) * sy - 0.5));
    const y0 = Math.floor(ty);
    const y1 = Math.min(gh - 1, y0 + 1);
    const fy = ty - y0;
    for (let x = 0; x < outW; x++) {
      const tx = Math.min(gw - 1, Math.max(0, (x + 0.5) * sx - 0.5));
      const x0 = Math.floor(tx);
      const x1 = Math.min(gw - 1, x0 + 1);
      const fx = tx - x0;
      const g =
        (tone[y0 * gw + x0] * (1 - fx) + tone[y0 * gw + x1] * fx) * (1 - fy) + (tone[y1 * gw + x0] * (1 - fx) + tone[y1 * gw + x1] * fx) * fy;
      const dark = 1 - g / 255;
      let hit = 0;
      for (let j = 0; j < ss; j++)
        for (let i = 0; i < ss; i++) {
          const u = (x + (i + 0.5) / ss) / c;
          const v = (y + (j + 0.5) / ss) / c;
          if (rank(spot(u, v)) < dark) hit++;
        }
      out[y * outW + x] = hit / (ss * ss);
    }
  }
  return out;
}
