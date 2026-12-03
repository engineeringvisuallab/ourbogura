import { TerrainGenerator } from '../terrain/TerrainGenerator';
import { Config } from '../core/Config';

/**
 * Paints the map picture of the whole world (incl. the margin) once, off the main thread.
 * Land colours by height with sun shading, sea/lakes/rivers in blue. North is up (row 0 = -z).
 */
export interface MinimapRequest {
  seed: number;
  /** Pixels per side. */
  size: number;
  /** Map covers x,z in [-half, +half] metres. */
  half: number;
  /** J9-d: the 300 ft junction switch of the main thread (the worker cannot see the page URL). */
  j300?: boolean;
  /**
   * SOUTH SEA: paint only this rectangle (x0..x1, z0..z1 in metres) as a w x h picture (terrain + islands, no roads), north up.
   * The generator of the first request is kept, so the second request does not build the road network again.
   */
  rect?: { x0: number; z0: number; x1: number; z1: number; w: number; h: number };
  /** S5-4: which rect picture this is ('south' / 'all'), echoed back in the result */
  id?: string;
}
export interface MinimapResult {
  rgba: Uint8ClampedArray;
  size: number;
  /** set for the south-sea picture */
  width?: number;
  height?: number;
  id?: string;
}

const ctx = self as unknown as Worker;

let keptGen: TerrainGenerator | null = null;

/** SOUTH SEA picture: the same colours as the main picture (sea by depth, sand, green), sun shading on land. */
function paintRect(gen: TerrainGenerator, rc: NonNullable<MinimapRequest['rect']>): Uint8ClampedArray {
  const { x0, z0, x1, z1, w, h } = rc;
  const mx = (x1 - x0) / w, mz = (z1 - z0) / h;
  const sc = gen.makeSample();
  const H = new Float32Array(w * h);
  const W = new Float32Array(w * h);
  for (let j = 0; j < h; j++) {
    const z = z0 + (j + 0.5) * mz;
    for (let i = 0; i < w; i++) {
      gen.sampleGround(x0 + (i + 0.5) * mx, z, sc);
      H[j * w + i] = sc.h;
      W[j * w + i] = sc.water;
    }
  }
  const out = new Uint8ClampedArray(w * h * 4);
  const lx = 0.55, ly = 0.62, lz = 0.45;
  const ll = Math.hypot(lx, ly, lz);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const k = j * w + i;
      const hh = H[k];
      const ww = W[k];
      let r: number, g: number, b: number;
      if (!Number.isNaN(ww) && ww > hh + 0.02) {
        const depth = Math.min(1, (ww - hh) / 45);
        r = 78 - 56 * depth;
        g = 158 - 92 * depth;
        b = 214 - 70 * depth;
      } else {
        if (hh < 1.8) [r, g, b] = [220, 207, 152];
        else if (hh < 60) [r, g, b] = [112 - hh * 0.25, 164 - hh * 0.2, 84];
        else [r, g, b] = [100 + (hh - 60) * 0.15, 150 - (hh - 60) * 0.1, 80];
        const hl = H[k - (i > 0 ? 1 : 0)], hr = H[k + (i < w - 1 ? 1 : 0)];
        const hu = H[k - (j > 0 ? w : 0)], hd = H[k + (j < h - 1 ? w : 0)];
        const nx = (hl - hr) / (2 * mx), nz = (hu - hd) / (2 * mz);
        const inv = 1 / Math.sqrt(nx * nx + 1 + nz * nz);
        const shade = 0.5 + 0.75 * Math.max(0, (nx * inv * lx + inv * ly + nz * inv * lz) / ll);
        r *= shade; g *= shade; b *= shade;
      }
      out[k * 4] = r; out[k * 4 + 1] = g; out[k * 4 + 2] = b; out[k * 4 + 3] = 255;
    }
  }
  return out;
}

ctx.onmessage = (e: MessageEvent<MinimapRequest>) => {
  const { seed, size, half, j300, rect, id } = e.data;
  if (j300 && !Config.roads.junctionJ300.enabled) Config.roads.junctionJ300.enabled = true; // before the generator (road network) is built
  const gen = keptGen ?? new TerrainGenerator(seed);
  keptGen = gen;
  if (rect) {
    const rgba = paintRect(gen, rect);
    ctx.postMessage({ rgba, size: rect.w, width: rect.w, height: rect.h, id } satisfies MinimapResult, [rgba.buffer]);
    return;
  }
  const mpp = (2 * half) / size;
  const sc = gen.makeSample();
  const H = new Float32Array(size * size);
  const W = new Float32Array(size * size);
  for (let j = 0; j < size; j++) {
    const z = -half + (j + 0.5) * mpp;
    for (let i = 0; i < size; i++) {
      gen.sample(-half + (i + 0.5) * mpp, z, sc);
      H[j * size + i] = sc.h;
      W[j * size + i] = sc.water;
    }
  }

  const rgba = new Uint8ClampedArray(size * size * 4);
  // sun from the south-east, like the game's sun
  const lx = 0.55;
  const ly = 0.62;
  const lz = 0.45;
  const ll = Math.hypot(lx, ly, lz);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const k = j * size + i;
      const h = H[k];
      const w = W[k];
      let r: number, g: number, b: number;
      if (!Number.isNaN(w) && w > h + 0.02) {
        const depth = Math.min(1, (w - h) / 45);
        r = 78 - 56 * depth;
        g = 158 - 92 * depth;
        b = 214 - 70 * depth;
      } else {
        if (h < 4) [r, g, b] = [220, 207, 152];
        else if (h < 60) [r, g, b] = [112 - h * 0.25, 164 - h * 0.2, 84];
        else if (h < 200) [r, g, b] = [100 + (h - 60) * 0.15, 150 - (h - 60) * 0.1, 80];
        else if (h < 330) [r, g, b] = [128 + (h - 200) * 0.1, 128 - (h - 200) * 0.05, 92 + (h - 200) * 0.2];
        else if (h < 420) [r, g, b] = [158, 150, 142];
        else [r, g, b] = [244, 245, 250];
        const hl = H[k - (i > 0 ? 1 : 0)];
        const hr = H[k + (i < size - 1 ? 1 : 0)];
        const hu = H[k - (j > 0 ? size : 0)];
        const hd = H[k + (j < size - 1 ? size : 0)];
        const nx = (hl - hr) / (2 * mpp);
        const nz = (hu - hd) / (2 * mpp);
        const inv = 1 / Math.sqrt(nx * nx + 1 + nz * nz);
        const lit = Math.max(0, (nx * inv * lx + inv * ly + nz * inv * lz) / ll);
        const shade = 0.5 + 0.75 * lit;
        r *= shade;
        g *= shade;
        b *= shade;
      }
      rgba[k * 4] = r;
      rgba[k * 4 + 1] = g;
      rgba[k * 4 + 2] = b;
      rgba[k * 4 + 3] = 255;
    }
  }

  // Rivers are thin (a few metres): stamp them at least 2 px wide so every stream stays visible.
  for (const s of gen.rivers.segments) {
    const steps = Math.max(2, Math.ceil(s.len / (mpp * 0.5)));
    for (let n = 0; n <= steps; n++) {
      const t = n / steps;
      const x = s.ax + (s.bx - s.ax) * t;
      const z = s.az + (s.bz - s.az) * t;
      const rad = Math.max(1.1, (s.hwA + (s.hwB - s.hwA) * t) / mpp);
      const ci = (x + half) / mpp;
      const cj = (z + half) / mpp;
      const r2 = Math.ceil(rad);
      for (let dj = -r2; dj <= r2; dj++) {
        for (let di = -r2; di <= r2; di++) {
          if (di * di + dj * dj > rad * rad) continue;
          const i = Math.floor(ci) + di;
          const j = Math.floor(cj) + dj;
          if (i < 0 || j < 0 || i >= size || j >= size) continue;
          const k = (j * size + i) * 4;
          rgba[k] = 60;
          rgba[k + 1] = 140;
          rgba[k + 2] = 205;
        }
      }
    }
  }

  // Roads (STAGE 6): dark outline first, then the coloured core on top, so junctions stay clean.
  // freeway = orange, primary = pale yellow, secondary = white, bridges = magenta.
  const stamp = (x: number, z: number, rad: number, cr: number, cg: number, cb: number): void => {
    const ci = (x + half) / mpp;
    const cj = (z + half) / mpp;
    const r2 = Math.ceil(rad);
    for (let dj = -r2; dj <= r2; dj++) {
      for (let di = -r2; di <= r2; di++) {
        if (di * di + dj * dj > rad * rad) continue;
        const i = Math.floor(ci) + di;
        const j = Math.floor(cj) + dj;
        if (i < 0 || j < 0 || i >= size || j >= size) continue;
        const k = (j * size + i) * 4;
        rgba[k] = cr;
        rgba[k + 1] = cg;
        rgba[k + 2] = cb;
      }
    }
  };
  for (const pass of [0, 1]) {
    // draw the small roads first so the big ones end up on top
    for (const tier of [3, 2, 1]) {
      const core = tier === 1 ? 1.8 : tier === 2 ? 1.45 : 1.15;
      for (const r of gen.roads.roads) {
        if (r.tier !== tier || r.earth) continue;
        const n = r.xs.length;
        for (let a = 0; a < n - 1; a++) {
          const len = Math.hypot(r.xs[a + 1] - r.xs[a], r.zs[a + 1] - r.zs[a]);
          const steps = Math.max(1, Math.ceil(len / (mpp * 0.5)));
          const onBridge = r.bridgeOf[a] >= 0;
          for (let q = 0; q <= steps; q++) {
            const t = q / steps;
            const x = r.xs[a] + (r.xs[a + 1] - r.xs[a]) * t;
            const z = r.zs[a] + (r.zs[a + 1] - r.zs[a]) * t;
            if (pass === 0) stamp(x, z, core + 0.85, 45, 32, 22);
            else if (onBridge) stamp(x, z, core, 235, 95, 205);
            else if (tier === 1) stamp(x, z, core, 255, 179, 71);
            else if (tier === 2) stamp(x, z, core, 255, 243, 196);
            else stamp(x, z, core, 255, 255, 255);
          }
        }
      }
    }
  }

  ctx.postMessage({ rgba, size } satisfies MinimapResult, [rgba.buffer]);
};
