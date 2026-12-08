import { RAIL_LINES, RAIL_STATIONS } from './BoguraRailData';

/**
 * OUR BOGURA railway helpers (2026-12-07, Roktim: "railway te rail nai ... train niye ase bosaw, r station o anbe"):
 *  - proper station names (the OSM names are partly a bad Bangla -> Latin transliteration),
 *  - railDistance(): how far a point is from the nearest track (houses are kept off the line),
 *  - buildRoute(): a train route between two places over the joined OSM lines (Dijkstra over all line vertices),
 *    resampled every STEP m with the same levelled profile the track bed uses (RailTrackLayer), plus its station stops.
 */

/** OSM name -> [English, Bangla]. */
const NAMES: Record<string, [string, string]> = {
  phulchrri: ['Phulchhari', 'ফুলছড়ি'],
  bhrtkhaalii: ['Bharatkhali', 'ভরতখালী'],
  Bonarpara: ['Bonarpara Junction', 'বোনারপাড়া জংশন'],
  mhimaagnyj: ['Mohimaganj', 'মহিমাগঞ্জ'],
  shaalmaaraa: ['Shalmara', 'শালমারা'],
  Sonotala: ['Sonatala', 'সোনাতলা'],
  bhelurrpaarraa: ['Bhelurpara', 'ভেলুরপাড়া'],
  'saiyyd aahmed klej': ['Syed Ahmed College', 'সৈয়দ আহমদ কলেজ'],
  sukhaanpukur: ['Sukhanpukur', 'সুখানপুকুর'],
  gaabtlii: ['Gabtali', 'গাবতলী'],
  taalorraa: ['Talora', 'তালোড়া'],
  'Panchpir Majar Rail Station': ['Panchpir Majar', 'পাঁচপীর মাজার'],
  kaahaalu: ['Kahaloo', 'কাহালু'],
  'Bogura Railway Station': ['Bogura', 'বগুড়া'],
  'Joypurhat Railway Station': ['Joypurhat', 'জয়পুরহাট'],
  'Jamalganj Railway Station': ['Jamalganj', 'জামালগঞ্জ'],
  Akkelpur: ['Akkelpur', 'আক্কেলপুর'],
  'Tilakpur Station': ['Tilakpur', 'তিলকপুর'],
  Chatiangram: ['Chhatiangram', 'ছাতিয়ানগ্রাম'],
  aaltaaphngr: ['Altafnagar', 'আলতাফনগর'],
  nshrpur: ['Nasratpur', 'নশরতপুর'],
  'Nasratpur Station': ['Nasratpur', 'নশরতপুর'],
  aadmdighii: ['Adamdighi', 'আদমদীঘি'],
  'Santahar Junction': ['Santahar Junction', 'সান্তাহার জংশন'],
  'Raninagar Railway Station': ['Raninagar', 'রাণীনগর'],
  'Shahagola Railway Station, Mirat, Naogaon': ['Shahagola', 'শাহাগোলা'],
  Ahasangonj: ['Ahsanganj', 'আহসানগঞ্জ'],
  'Naldanga Hut Railway Station, Naogaon Highway, Naldanga, Natore': ['Naldanga', 'নলডাঙ্গা'],
  'Basudebpur Station': ['Basudebpur', 'বাসুদেবপুর'],
  'Dewangonj Railway Station': ['Dewanganj', 'দেওয়ানগঞ্জ'],
};

/** English + Bangla station name ('' when OSM has none). */
export function stationName(raw: string): { en: string; bn: string } {
  const n = NAMES[raw];
  if (n) return { en: n[0], bn: n[1] };
  return { en: raw, bn: '' };
}

/** The stations with one entry per place (OSM has doubles a few metres apart; nameless ones take the name of a named neighbour). */
export function stationList(): { x: number; z: number; raw: string; en: string; bn: string }[] {
  const out: { x: number; z: number; raw: string; en: string; bn: string }[] = [];
  const named = [...RAIL_STATIONS].sort((a, b) => (b.name ? 1 : 0) - (a.name ? 1 : 0));
  for (const s of named) {
    if (out.some((q) => Math.hypot(q.x - s.x, q.z - s.z) < 150)) continue;
    out.push({ x: s.x, z: s.z, raw: s.name, ...stationName(s.name) });
  }
  return out;
}

// ---------------------------------------------------------------- distance to the nearest track
const CELL = 100;
let segGrid: Map<number, number[]> | null = null;
const key = (i: number, j: number): number => (i + 2000) * 4096 + (j + 2000);

function grid(): Map<number, number[]> {
  if (segGrid) return segGrid;
  segGrid = new Map();
  for (const L of RAIL_LINES) {
    for (let k = 0; k + 1 < L.p.length; k++) {
      const [ax, az] = L.p[k], [bx, bz] = L.p[k + 1];
      const i0 = Math.floor((Math.min(ax, bx) - 20) / CELL), i1 = Math.floor((Math.max(ax, bx) + 20) / CELL);
      const j0 = Math.floor((Math.min(az, bz) - 20) / CELL), j1 = Math.floor((Math.max(az, bz) + 20) / CELL);
      for (let i = i0; i <= i1; i++) {
        for (let j = j0; j <= j1; j++) {
          const kk = key(i, j);
          let a = segGrid.get(kk);
          if (!a) segGrid.set(kk, (a = []));
          a.push(ax, az, bx, bz);
        }
      }
    }
  }
  return segGrid;
}

/** Distance (m) from (x, z) to the nearest rail centre line; Infinity when none within ~20 m of the grid cell. */
export function railDistance(x: number, z: number): number {
  const a = grid().get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
  if (!a) return Infinity;
  let best = Infinity;
  for (let q = 0; q < a.length; q += 4) {
    const ax = a[q], az = a[q + 1], dx = a[q + 2] - ax, dz = a[q + 3] - az;
    const l2 = dx * dx + dz * dz;
    let u = l2 > 1e-9 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
    u = Math.max(0, Math.min(1, u));
    best = Math.min(best, Math.hypot(ax + dx * u - x, az + dz * u - z));
  }
  return best;
}

// ---------------------------------------------------------------- routes
export const ROUTE_STEP = 10;

export interface RailRoute {
  /** resampled centre line every ROUTE_STEP m */
  x: Float64Array;
  z: Float64Array;
  /** rail-top height (m) */
  y: Float64Array;
  len: number;
  /** gauge class of most of the route (0 metre, 1 broad, 2 dual) */
  g: number;
  stops: { s: number; en: string; bn: string }[];
}

interface Graph { x: number[]; z: number[]; g: number[]; adj: number[][] }
let graph: Graph | null = null;

function buildGraph(): Graph {
  if (graph) return graph;
  const G: Graph = { x: [], z: [], g: [], adj: [] };
  const snap = new Map<string, number>();
  const node = (x: number, z: number, g: number): number => {
    // vertices within ~3 m of each other are one node (lines meet there)
    const i = Math.round(x / 3), j = Math.round(z / 3);
    for (let di = -1; di <= 1; di++) {
      for (let dj = -1; dj <= 1; dj++) {
        const n = snap.get(`${i + di},${j + dj}`);
        if (n !== undefined && Math.hypot(G.x[n] - x, G.z[n] - z) < 3) return n;
      }
    }
    const n = G.x.length;
    G.x.push(x); G.z.push(z); G.g.push(g); G.adj.push([]);
    snap.set(`${i},${j}`, n);
    return n;
  };
  const lineOf: number[] = [];
  const ends: number[] = [];
  RAIL_LINES.forEach((L, li) => {
    let prev = -1;
    L.p.forEach(([x, z], k) => {
      const n = node(x, z, L.g);
      if (lineOf[n] === undefined) lineOf[n] = li;
      if (k === 0 || k === L.p.length - 1) ends.push(n);
      if (prev >= 0 && prev !== n) { G.adj[prev].push(n); G.adj[n].push(prev); }
      prev = n;
    });
  });
  // OSM lines often stop short of each other (gaps up to ~100 m at junctions and station yards): join every line end to the nearest
  // vertex of another line within 150 m
  for (const e of ends) {
    let best = -1, bd = 150 * 150;
    for (let n = 0; n < G.x.length; n++) {
      if (lineOf[n] === lineOf[e] || n === e) continue;
      const d = (G.x[n] - G.x[e]) ** 2 + (G.z[n] - G.z[e]) ** 2;
      if (d < bd) { bd = d; best = n; }
    }
    if (best >= 0 && !G.adj[e].includes(best)) { G.adj[e].push(best); G.adj[best].push(e); }
  }
  graph = G;
  return G;
}

function nearestNode(G: Graph, x: number, z: number): number {
  let best = -1, bd = Infinity;
  for (let n = 0; n < G.x.length; n++) {
    const d = (G.x[n] - x) ** 2 + (G.z[n] - z) ** 2;
    if (d < bd) { bd = d; best = n; }
  }
  return best;
}

/** Shortest track path between the nodes nearest (ax, az) and (bx, bz), with its levelled profile and stops. */
export function buildRoute(ax: number, az: number, bx: number, bz: number, ground: (x: number, z: number) => number): RailRoute | null {
  const G = buildGraph();
  const a = nearestNode(G, ax, az), b = nearestNode(G, bx, bz);
  if (a < 0 || b < 0 || a === b) return null;
  const N = G.x.length;
  const dist = new Float64Array(N).fill(Infinity), from = new Int32Array(N).fill(-1);
  // binary heap of [dist, node]
  const hd: number[] = [], hn: number[] = [];
  const push = (d: number, n: number): void => {
    let i = hd.length;
    hd.push(d); hn.push(n);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (hd[p] <= hd[i]) break;
      [hd[p], hd[i]] = [hd[i], hd[p]]; [hn[p], hn[i]] = [hn[i], hn[p]];
      i = p;
    }
  };
  const pop = (): [number, number] => {
    const top: [number, number] = [hd[0], hn[0]];
    const ld = hd.pop()!, ln = hn.pop()!;
    if (hd.length) {
      hd[0] = ld; hn[0] = ln;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < hd.length && hd[l] < hd[m]) m = l;
        if (r < hd.length && hd[r] < hd[m]) m = r;
        if (m === i) break;
        [hd[m], hd[i]] = [hd[i], hd[m]]; [hn[m], hn[i]] = [hn[i], hn[m]];
        i = m;
      }
    }
    return top;
  };
  dist[a] = 0;
  push(0, a);
  while (hd.length) {
    const [d, n] = pop();
    if (d > dist[n]) continue;
    if (n === b) break;
    for (const m of G.adj[n]) {
      const nd = d + Math.hypot(G.x[m] - G.x[n], G.z[m] - G.z[n]);
      if (nd < dist[m]) { dist[m] = nd; from[m] = n; push(nd, m); }
    }
  }
  if (!Number.isFinite(dist[b])) return null;
  const path: number[] = [];
  for (let n = b; n >= 0; n = from[n]) path.push(n);
  path.reverse();

  // resample every ROUTE_STEP m
  const xs: number[] = [], zs: number[] = [];
  let gsum = 0;
  for (let k = 0; k + 1 < path.length; k++) {
    const p = path[k], q = path[k + 1];
    const len = Math.hypot(G.x[q] - G.x[p], G.z[q] - G.z[p]);
    gsum += G.g[p];
    const n = Math.max(1, Math.round(len / ROUTE_STEP));
    for (let s = 0; s < n; s++) { xs.push(G.x[p] + ((G.x[q] - G.x[p]) * s) / n); zs.push(G.z[p] + ((G.z[q] - G.z[p]) * s) / n); }
  }
  xs.push(G.x[b]); zs.push(G.z[b]);
  // even spacing (the sub-steps above are only nearly ROUTE_STEP)
  const raw = { x: xs, z: zs };
  const acc: number[] = [0];
  for (let k = 1; k < raw.x.length; k++) acc.push(acc[k - 1] + Math.hypot(raw.x[k] - raw.x[k - 1], raw.z[k] - raw.z[k - 1]));
  const total = acc[acc.length - 1];
  const n = Math.floor(total / ROUTE_STEP) + 1;
  const X = new Float64Array(n), Z = new Float64Array(n);
  let j = 0;
  for (let k = 0; k < n; k++) {
    const s = k * ROUTE_STEP;
    while (j + 1 < acc.length - 1 && acc[j + 1] < s) j++;
    const f = acc[j + 1] > acc[j] ? (s - acc[j]) / (acc[j + 1] - acc[j]) : 0;
    X[k] = raw.x[j] + (raw.x[j + 1] - raw.x[j]) * f;
    Z[k] = raw.z[j] + (raw.z[j + 1] - raw.z[j]) * f;
  }
  // levelled profile: same windows as the track bed (RailTrackLayer: moving max +-80 m, then average +-50 m, +0.6 m bed, +0.17 m rail)
  const gr = new Float64Array(n);
  for (let k = 0; k < n; k++) gr[k] = ground(X[k], Z[k]);
  const mx = new Float64Array(n), Y = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    let m = -Infinity;
    for (let q = Math.max(0, k - 8); q <= Math.min(n - 1, k + 8); q++) m = Math.max(m, gr[q]);
    mx[k] = m;
  }
  for (let k = 0; k < n; k++) {
    let s = 0, c = 0;
    for (let q = Math.max(0, k - 5); q <= Math.min(n - 1, k + 5); q++) { s += mx[q]; c++; }
    Y[k] = Math.max(s / c, gr[k]) + 0.6 + 0.17;
  }
  // stops: stations within 150 m of the route, in route order
  const stops: { s: number; en: string; bn: string }[] = [];
  for (const st of stationList()) {
    let best = Infinity, bk = 0;
    for (let k = 0; k < n; k += 2) {
      const d = (X[k] - st.x) ** 2 + (Z[k] - st.z) ** 2;
      if (d < best) { best = d; bk = k; }
    }
    if (Math.sqrt(best) < 150 && st.en) stops.push({ s: bk * ROUTE_STEP, en: st.en, bn: st.bn });
  }
  stops.sort((p, q) => p.s - q.s);
  return { x: X, z: Z, y: Y, len: (n - 1) * ROUTE_STEP, g: Math.round(gsum / Math.max(1, path.length - 1)), stops };
}

/** Point on the route at distance s (clamped): position, rail-top height. */
export function routeAt(r: RailRoute, s: number, out: { x: number; y: number; z: number }): void {
  const f = Math.max(0, Math.min(r.len, s)) / ROUTE_STEP;
  const k = Math.min(r.x.length - 2, Math.floor(f)), t = f - k;
  out.x = r.x[k] + (r.x[k + 1] - r.x[k]) * t;
  out.y = r.y[k] + (r.y[k + 1] - r.y[k]) * t;
  out.z = r.z[k] + (r.z[k + 1] - r.z[k]) * t;
}

let stCache: { x: number; z: number }[] | null = null;
/** True on the track bed + slopes (within `bed` m of the centre line) or on a station's ground (within 45 m of the track, 175 m of the station). No trees / houses there. */
export function railKeepClear(x: number, z: number, bed = 6): boolean {
  const d = railDistance(x, z);
  if (d < bed) return true;
  if (d >= 45) return false;
  stCache ??= stationList();
  return stCache.some((s) => Math.abs(s.x - x) < 175 && Math.abs(s.z - z) < 175 && Math.hypot(s.x - x, s.z - z) < 175);
}
