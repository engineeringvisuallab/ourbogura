/**
 * OUR BOGURA WATER (rivers, ponds) from KMZ / KML (tools/make_bogura_water.py -> BoguraWaterData.ts). Pure functions, the same in every
 * worker, chunk and collider. Game grid: x = UTM45N easting - 739786, z = 2750212 - northing.
 *
 * Per place: sd = signed distance to the water edge (+ inside), level = water surface (m above sea), bank = how high the ground stands above
 * the water, depth = how deep the water is, (fx, fz) = flow (m/s).
 * Profile (applyWater): inside the bed goes down 1:2.5 (smoothstep) to `depth`; outside the bank rises steeply (3 - 5 m horizontal, smoothstep) to the natural ground.
 *   river: bank 4 - 8 m, depth 5 - 10 m.   pond: bank 2 - 3 m, depth 2 - 4 m.   (Roktim 2026-12-05; numbers live in the tool)
 */
import { CHAR_B64, CHAR_GREEN_B64, CHAR_META, CHAR_TILES } from './BoguraCharData';
import { WATER_BANK_B64, WATER_DEEP, WATER_DEPTH_B64, WATER_FLOW_B64, WATER_LVL_B64, WATER_META, WATER_SDF_B64, WATER_TILES } from './BoguraWaterData';

function decode(b64: string): Uint8Array {
  const s = atob(b64);
  const a = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
  return a;
}

const N = WATER_META.n; // SDF cells per tile side (4 m)
const CN = WATER_META.cn; // coarse cells per tile side (16 m)
const CELL = WATER_META.cell;
const CC = WATER_META.ccell;
const TILE = WATER_META.tile;
const QS = WATER_META.qs;
const SDF = new Int8Array(decode(WATER_SDF_B64).buffer);
const LVL = new Uint16Array(decode(WATER_LVL_B64).buffer);
const BANK = decode(WATER_BANK_B64);
const DEPTH = decode(WATER_DEPTH_B64);
const FLOW = new Int8Array(decode(WATER_FLOW_B64).buffer);

// SDF is stored only for tiles that are not deep inside big water (Jamuna): SDF_OFF[k] = tile number in the SDF array, -1 = deep (every cell 127)
const SDF_OFF = new Int32Array(WATER_TILES.length / 2);
{
  const deepSet = new Set<number>(WATER_DEEP);
  let c = 0;
  for (let k = 0; k < SDF_OFF.length; k++) SDF_OFF[k] = deepSet.has(k) ? -1 : c++;
}
const INDEX = new Map<number, number>();
for (let k = 0; k < WATER_TILES.length / 2; k++) INDEX.set((WATER_TILES[2 * k] + 4096) * 8192 + (WATER_TILES[2 * k + 1] + 4096), k);
const tileKey = (tx: number, tz: number): number => (tx + 4096) * 8192 + (tz + 4096);

/** How far from the water edge the bank can reach (m, largest bank 15 m x 3 + margin): beyond it nothing changes. */
export const WATER_REACH = 24;

export interface WaterHit {
  /** signed distance to the water edge, m (+ inside the water) */
  sd: number;
  /** water surface height, m above sea */
  level: number;
  /** ground height above the water at the edge, m */
  bank: number;
  /** water depth, m */
  depth: number;
  fx: number;
  fz: number;
  /** world position of the sample (set by boguraWaterAt; the char layer needs it) */
  x: number;
  z: number;
}

export function makeWaterHit(): WaterHit {
  return { sd: 0, level: 0, bank: 0, depth: 0, fx: 0, fz: 0, x: 0, z: 0 };
}

const SDF_FAR = -127 * QS;

/** Fine SDF value of global cell (i, j); a tile that is not stored is far from water. */
function sdfCell(i: number, j: number): number {
  const ti = Math.floor(i / N), tj = Math.floor(j / N);
  const k = INDEX.get(tileKey(ti, tj));
  if (k === undefined) return SDF_FAR;
  const so = SDF_OFF[k];
  if (so < 0) return 127 * QS; // deep inside the water
  return SDF[so * N * N + (j - tj * N) * N + (i - ti * N)] * QS;
}

/**
 * Is there water influence at (x, z)? Fills `o` and returns true when the point is inside the water or within the bank reach of it.
 * Far from water: one hash lookup and false.
 */
export function boguraWaterAt(x: number, z: number, o: WaterHit): boolean {
  const tx = Math.floor(x / TILE), tz = Math.floor(z / TILE);
  const kt = INDEX.get(tileKey(tx, tz));
  if (kt === undefined) return false;
  // SDF, bilinear between the 4 m cell centres
  const u = x / CELL - 0.5, v = z / CELL - 0.5;
  const i0 = Math.floor(u), j0 = Math.floor(v), fu = u - i0, fv = v - j0;
  const a = sdfCell(i0, j0), b = sdfCell(i0 + 1, j0), c = sdfCell(i0, j0 + 1), d = sdfCell(i0 + 1, j0 + 1);
  const sd = (a + (b - a) * fu) * (1 - fv) + (c + (d - c) * fu) * fv;
  if (sd < -WATER_REACH) return false;
  // coarse fields, bilinear between the 16 m cell centres (a tile that is not stored: the cell of this tile)
  const cu = x / CC - 0.5, cv = z / CC - 0.5;
  const ci = Math.floor(cu), cj = Math.floor(cv), gu = cu - ci, gv = cv - cj;
  let lv = 0, bk = 0, dp = 0, fx = 0, fz = 0;
  for (let q = 0; q < 4; q++) {
    const di = q & 1, dj = q >> 1;
    const wgt = (di ? gu : 1 - gu) * (dj ? gv : 1 - gv);
    if (wgt === 0) continue;
    let gi = ci + di, gj = cj + dj;
    let ti = Math.floor(gi / CN), tj = Math.floor(gj / CN);
    let k = INDEX.get(tileKey(ti, tj));
    if (k === undefined) { // clamp into this point's own tile
      ti = tx; tj = tz; k = kt;
      gi = Math.min(tx * CN + CN - 1, Math.max(tx * CN, gi));
      gj = Math.min(tz * CN + CN - 1, Math.max(tz * CN, gj));
    }
    const o2 = k * CN * CN + (gj - tj * CN) * CN + (gi - ti * CN);
    lv += LVL[o2] * wgt; bk += BANK[o2] * wgt; dp += DEPTH[o2] * wgt;
    fx += FLOW[2 * o2] * wgt; fz += FLOW[2 * o2 + 1] * wgt;
  }
  o.sd = sd;
  o.x = x;
  o.z = z;
  o.level = lv * 0.01;
  o.bank = bk * 0.1;
  o.depth = dp * 0.1;
  o.fx = fx * 0.02;
  o.fz = fz * 0.02;
  if (sd < 0 && -sd > o.bank * 2 + 4) return false;
  return true;
}


// ---------------------------------------------------------------- CHARS (sand bars / green islands inside the river; tools/make_bogura_chars.py)
// code per 4 m cell: -128 none | -100..0 bed at (code/100) x depth below the water | 1..127 land, 0.05 m above the water
const CH_N = CHAR_META.n, CH_TILE = CHAR_META.tile, CH_CELL = CHAR_META.cell;
const CHAR = new Int8Array(decode(CHAR_B64).buffer);
const CHAR_GREEN = decode(CHAR_GREEN_B64);
const CHAR_INDEX = new Map<number, number>();
for (let k = 0; k < CHAR_TILES.length / 2; k++) CHAR_INDEX.set(tileKey(CHAR_TILES[2 * k], CHAR_TILES[2 * k + 1]), k);

function charCell(i: number, j: number): number {
  const ti = Math.floor(i / CH_N), tj = Math.floor(j / CH_N);
  const k = CHAR_INDEX.get(tileKey(ti, tj));
  if (k === undefined) return -100;
  const c = CHAR[k * CH_N * CH_N + (j - tj * CH_N) * CH_N + (i - ti * CH_N)];
  return c === -128 ? -100 : c; // no char = the river bed (-100): continuous with the outer end of the char slope
}

/** Char code at (x, z), bilinear between 4 m cells (the code is monotonic in height, so mixing is fine). -100 = river bed (no char here). */
export function boguraCharCode(x: number, z: number): number {
  if (!CHAR_INDEX.has(tileKey(Math.floor(x / CH_TILE), Math.floor(z / CH_TILE)))) return -100;
  const u = x / CH_CELL - 0.5, v = z / CH_CELL - 0.5;
  const i0 = Math.floor(u), j0 = Math.floor(v), fu = u - i0, fv = v - j0;
  const a = charCell(i0, j0), b = charCell(i0 + 1, j0), c = charCell(i0, j0 + 1), d = charCell(i0 + 1, j0 + 1);
  return (a + (b - a) * fu) * (1 - fv) + (c + (d - c) * fu) * fv;
}

/** Is (x, z) on a GREEN char (grass, trees, houses) that is dry land? Returns the land height above the water in m, or -1. */
export function boguraGreenCharLand(x: number, z: number): number {
  const ti = Math.floor(x / CH_TILE), tj = Math.floor(z / CH_TILE);
  const k = CHAR_INDEX.get(tileKey(ti, tj));
  if (k === undefined) return -1;
  const i = Math.min(CH_N - 1, Math.floor((x - ti * CH_TILE) / CH_CELL)), j = Math.min(CH_N - 1, Math.floor((z - tj * CH_TILE) / CH_CELL));
  const o = k * CH_N * CH_N + j * CH_N + i;
  if (!CHAR_GREEN[o]) return -1;
  const c = CHAR[o];
  return c >= 4 ? c * 0.05 : -1;
}

/**
 * SAND on the chars (Roktim 2026-12-07: "jamuna er char er ground hobe sand"). 0..1 per (x, z): 1 on a bare char and its shallow slopes into the
 * water, about 0.35 on a GREEN char (sandy soil with grass on it), 0 off the chars. Used by the terrain colour (TerrainMeshData) and to keep grass off.
 */
export function boguraCharSand(x: number, z: number): number {
  const ti = Math.floor(x / CH_TILE), tj = Math.floor(z / CH_TILE);
  const k = CHAR_INDEX.get(tileKey(ti, tj));
  if (k === undefined) return 0;
  const cc = boguraCharCode(x, z);
  if (cc <= -85) return 0;
  const t = Math.min(1, (cc + 85) / 45); // fades in on the char slope below the water
  const i = Math.min(CH_N - 1, Math.floor((x - ti * CH_TILE) / CH_CELL)), j = Math.min(CH_N - 1, Math.floor((z - tj * CH_TILE) / CH_CELL));
  const o = k * CH_N * CH_N + j * CH_N + i;
  const green = CHAR_GREEN[o] && CHAR[o] >= 4;
  return t * t * (3 - 2 * t) * (green ? 0.35 : 1);
}

const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** Bed slope inside the water: the bed reaches the full depth at INNER x depth metres from the edge (1:2.5). */
const INNER = 2.5;
/** Bank slope (Roktim 2026-12-05): steep, the bank climbs to the natural ground within 3 - 5 m horizontal (4 m bank -> 3 m, 8 m bank -> 5 m). */
function bankRun(bank: number): number {
  return Math.min(5, Math.max(3, 3 + (bank - 4) * 0.5));
}
/** Water level is given where the ground is this close to the edge (m): the mesh needs a level next to the shore. */
const LEVEL_MARGIN = 3;

/**
 * Cut the water into the natural ground height `g`. Returns the new ground height; `res.water` (NaN = none) and `res.fx/fz` are the water
 * surface and flow for TerrainGenerator.
 */
export function waterGround(g: number, w: WaterHit, res: { water: number; fx: number; fz: number }): number {
  if (w.sd >= 0) {
    const t = Math.min(1, w.sd / Math.max(1, w.depth * INNER));
    res.water = w.level; res.fx = w.fx; res.fz = w.fz;
    const bed = w.level - w.depth * smooth(t);
    // CHARS: a char only RAISES the bed (max); its slopes are gentle and end at the river bed, so there is no step
    const cc = boguraCharCode(w.x, w.z);
    if (cc > -100) {
      const ch = cc <= 0 ? w.level + (w.depth * cc) / 100 : w.level + cc * 0.05;
      return Math.max(bed, ch);
    }
    return bed;
  }
  const s = -w.sd, run = bankRun(w.bank);
  if (s < LEVEL_MARGIN) { res.water = w.level; res.fx = w.fx; res.fz = w.fz; } else res.water = NaN;
  if (s >= run) return g;
  const span = Math.max(g - w.level, 0.5);
  return w.level + span * smooth(s / run);
}

/** Is there water (or its bank) inside this box (m)? Used to build the terrain finer there (tiles are 256 m, so this is a cheap, slightly generous test). */
export function boguraWaterNearBox(x0: number, z0: number, x1: number, z1: number, margin = 30): boolean {
  for (let tx = Math.floor((x0 - margin) / TILE); tx <= Math.floor((x1 + margin) / TILE); tx++)
    for (let tz = Math.floor((z0 - margin) / TILE); tz <= Math.floor((z1 + margin) / TILE); tz++)
      if (INDEX.has(tileKey(tx, tz))) return true;
  return false;
}
