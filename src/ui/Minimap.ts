import { Config } from '../core/Config';
import { PLAY_BOX } from '../world/WorldGrid';
import type { CitySite } from '../terrain';
import { ZONE_COLOR, type CityPlan } from '../city/CityPlan';
import { AIRPORT, AIRPORT_SEA, SEAPORT, WORLD_ZONE_COLOR, rasterizeWorldZones } from '../city/WorldZones';
import type { RailNetwork } from '../rail';
import type { RoadNetwork } from '../roads/RoadNetwork';
import { OSM_TILE, ensureRoads, loadedTiles } from '../bogura/OsmRoads';
import { RAIL_LINES } from '../bogura/BoguraRailData';
import { BOGURA_BORDER } from '../bogura/BoguraTerrainData';
import { J1_S_END } from '../roads/junction/GroundJ1Terrain';
import { j300Active } from '../roads/junction/J300Switch';
import { j300MapShapes } from '../roads/junction/J300Footprint';
import { bn, bnDigits, bnSigned } from '../i18n';
import type { MinimapRequest, MinimapResult } from '../workers/minimap.worker';
import { UI_FONT } from './theme';
import { autoHide } from './AutoHide';
import type { MapPin as MissionPin } from './MapPin';

export type MapMarkerKind = 'foot' | 'car' | 'heli' | 'boat' | 'train';

export interface MapMarker {
  x: number;
  z: number;
  /** Degrees clockwise from north. */
  heading: number;
  kind: MapMarkerKind;
  color?: string;
  /** Car marker size: length and width factor (bike small, bus long, tank wide). Default 1. */
  len?: number;
  wide?: number;
}

export interface MapState {
  /** The thing you are controlling: on foot, in a car, in the helicopter or in a boat. */
  me: MapMarker;
  /** Camera view direction in degrees (shows the view cone when on foot). */
  viewHeading: number | null;
  /** Everything else (parked vehicles, helicopters, boats). */
  others: MapMarker[];
  /** Bus stops (world x, z). */
  stops?: { x: number; z: number }[];
  /** City Mall (world x, z): always shown, so the player can find the shop. */
  mall?: { x: number; z: number };
  /** City Library (world x, z): always shown. */
  library?: { x: number; z: number };
  /** Prototype building (police station) (world x, z): always shown. */
  building?: { x: number; z: number };
  /** All placed building models (world x, z + dot colour): small dots, always shown. */
  buildings?: { x: number; z: number; color: string }[];
  /** EVC Agro Research Institute (world x, z): always shown. */
  agro?: { x: number; z: number };
  /** SWTP / STP plants (world x, z): always shown. */
  infra?: { x: number; z: number; id: string; color: string; mark: string }[];
  /** Fuel stations / charging points (world x, z): `fuel` = pump symbol, `charge` = lightning bolt, `both` = the two side by side (every small station gives fuel AND charge). */
  stations?: { x: number; z: number; kind: 'fuel' | 'charge' | 'both' }[];
  /** Missions (STAGE 13): every mission pin; the tracked one pulses and gets a dashed line, an edge arrow and the distance. */
  missions?: MissionPin[];
  /** The camera's world position: shown as numbers under the map. */
  camera?: { x: number; y: number; z: number };
  /** Time of day in hours (0 .. 24): shown as a faint clock next to the map. */
  hours?: number;
}

const PERIODS: [number, string][] = [[4, 'রাত'], [6, 'ভোর'], [12, 'সকাল'], [15, 'দুপুর'], [17, 'বিকেল'], [19, 'সন্ধ্যা'], [24, 'রাত']];

/** 8.52 -> { time: '০৮:৩১', period: 'সকাল' } (12-hour clock with the Bangla part of the day). */
export function formatClock(hours: number): { time: string; period: string } {
  const total = Math.floor(((hours % 24) + 24) % 24 * 60);
  const h24 = Math.floor(total / 60);
  const m = total % 60;
  const h12 = h24 % 12 || 12;
  const period = PERIODS.find(([end]) => h24 < end)![1];
  return { time: bnDigits(`${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')}`), period };
}

/** false = clean map: terrain, zones, railway (no names), trains and you. true = also bus stops, parked vehicles, station names, city-core circles. */
const MAP_CLUTTER = false;

const BASE_SIZE = 1024;
/** SOUTH SEA picture: from the bottom of the main picture (z = half + margin) to the south edge + margin ring, 12.5 m per pixel. */
const SOUTH_PICTURE = (m: number): { x0: number; z0: number; x1: number; z1: number; w: number; h: number } => {
  const SS = Config.world.southSea;
  const x0 = SS.x0 - m, x1 = SS.x1 + m, z0 = Config.world.size / 2 + m, z1 = SS.z1 + m;
  return { x0, z0, x1, z1, w: Math.round((x1 - x0) / 12.5), h: Math.round((z1 - z0) / 12.5) };
};
/** S5-4 whole-map picture: the whole 20 km x 30 km game (new sea included, + margin ring), 40 m per pixel, painted last as the backdrop under the sharper pictures. */
const ALL_PICTURE = (m: number): { x0: number; z0: number; x1: number; z1: number; w: number; h: number } => {
  const SA = Config.world.seaAll;
  const x0 = SA.x0 - m, x1 = SA.x1 + m, z0 = SA.z0 - m, z1 = SA.z1 + m;
  return { x0, z0, x1, z1, w: Math.round((x1 - x0) / 40), h: Math.round((z1 - z0) / 40) };
};
const seaAllMap = (): boolean => Config.world.seaAll.enabled && Config.world.southSea.enabled;
const ZOOM_SPANS = [600, 1000, 6000, 10600]; // metres across: close (300 m each side of you) / 1000 m (500 m each side) / medium / whole world

/**
 * The site map: always on screen (top-right), north is up, centred on you.
 * The terrain picture is painted once in a Web Worker. The U key cycles close / medium / whole world.
 * Shows rivers, lakes, sea, the city zones, you (with view cone) and the parked vehicles.
 */
export class Minimap {
  private canvas = document.createElement('canvas');
  private ctx: CanvasRenderingContext2D;
  private base: HTMLCanvasElement | null = null;
  /** SOUTH SEA picture (see SOUTH_PICTURE) */
  private south: HTMLCanvasElement | null = null;
  /** the whole-map backdrop picture (see ALL_PICTURE) */
  private all: HTMLCanvasElement | null = null;
  private zoom = 0;
  /** Zoom level used for marker sizes: = zoom, or derived from the span while the full map (U) is open. */
  private zl = 0;
  // ---- Full-screen map (U key) ----
  private parentEl: HTMLElement;
  private full = false;
  /** true only while the full map is being painted (the same drawing code paints the small minimap and the full map). */
  private big = false;
  private fullCanvas = document.createElement('canvas');
  private fullCtx: CanvasRenderingContext2D;
  private fullCx = 0;
  private fullCz = 0;
  private fullSpan = 10600;
  private lastMe = { x: 0, z: 0 };
  private backdrop: HTMLDivElement | null = null;
  private bar: HTMLDivElement | null = null;
  private pointers = new Map<number, { x: number; y: number }>();
  /** Called when the full map opens (true) or closes (false): the Engine frees / takes back the mouse. */
  onFullChange: ((open: boolean) => void) | null = null;

  private px = 220;
  private dpr = Math.min(window.devicePixelRatio || 1, 2);
  private worker: Worker;
  private t = 0;
  /** STAGE 11A: the whole-map zones (residential, industrial, airport, seaport ...) as one small picture, 100 m per pixel. */
  private zoneLayer: HTMLCanvasElement;
  /** Camera coordinates under the map, and the time of day as a faint watermark beside it. */
  private coords = document.createElement('div');
  private clock = document.createElement('div');
  private clockTime = document.createElement('div');
  private clockPeriod = document.createElement('div');
  private coordText = '';
  private clockText = '';

  constructor(
    parent: HTMLElement,
    seed: number,
    private sites: CitySite[],
    private plan: CityPlan,
    private rail: RailNetwork,
    private roads: RoadNetwork,
  ) {
    this.zoneLayer = Minimap.makeZoneLayer();
    this.parentEl = parent;
    this.fullCtx = this.fullCanvas.getContext('2d')!;
    const c = this.canvas;
    this.setSize();
    Object.assign(c.style, {
      position: 'fixed',
      right: '14px',
      top: '14px',
      borderRadius: '14px',
      border: '2px solid rgba(255,255,255,0.55)',
      boxShadow: '0 4px 18px rgba(0,0,0,0.45)',
      background: '#0c1a2a',
      pointerEvents: 'none',
      zIndex: '11',
    });
    parent.appendChild(c);
    this.ctx = c.getContext('2d')!;
    // camera coordinates: a small chip right under the map
    Object.assign(this.coords.style, {
      position: 'fixed', right: '14px', textAlign: 'center', boxSizing: 'border-box', padding: '4px 8px', borderRadius: '9px',
      background: 'rgba(14,22,34,0.66)', border: '1px solid rgba(255,255,255,0.25)', color: '#d8ecff',
      font: `600 12px/1.4 ${UI_FONT}`, whiteSpace: 'nowrap', pointerEvents: 'none', zIndex: '11',
    } satisfies Partial<CSSStyleDeclaration>);
    // time of day: big, faint, no box: a watermark on the left side of the map
    Object.assign(this.clock.style, {
      position: 'fixed', top: '14px', textAlign: 'right', color: '#ffffff', opacity: '0.62', pointerEvents: 'none', zIndex: '10',
      textShadow: '0 1px 4px rgba(0,0,0,0.65)', fontFamily: UI_FONT, userSelect: 'none',
    } satisfies Partial<CSSStyleDeclaration>);
    Object.assign(this.clockTime.style, { font: `700 13px/1.1 ${UI_FONT}`, letterSpacing: '0.5px' });
    Object.assign(this.clockPeriod.style, { font: `500 9px/1.3 ${UI_FONT}` });
    this.clock.append(this.clockTime, this.clockPeriod);
    autoHide(this.coords);
    parent.append(this.coords, this.clock);
    this.layoutInfo();
    window.addEventListener('resize', () => { this.setSize(); if (this.full) this.layoutFull(); });

    this.worker = new Worker(new URL('../workers/minimap.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<MinimapResult>) => {
      const b = document.createElement('canvas');
      const bw = e.data.width ?? e.data.size, bh = e.data.height ?? e.data.size;
      b.width = bw;
      b.height = bh;
      b.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(e.data.rgba.buffer as ArrayBuffer), bw, bh), 0, 0);
      if (e.data.width) { // a rect picture (2nd / 3rd request)
        if (e.data.id === 'all') {
          this.all = b;
          this.worker.terminate();
          return;
        }
        this.south = b;
        if (seaAllMap()) { // S5-4: the third picture = the whole 20 km x 30 km map as the backdrop (new sea + islands), same worker
          const seed3 = Config.world.seed;
          this.worker.postMessage({ seed: seed3, size: BASE_SIZE, half: 0, j300: j300Active(), rect: ALL_PICTURE(Config.world.chunkMargin * Config.world.chunkSize), id: 'all' } satisfies MinimapRequest);
        } else this.worker.terminate();
        return;
      }
      this.base = b;
      const SS = Config.world.southSea;
      if (SS.enabled) {
        // SOUTH SEA: a second picture of the 20 km x 10 km sea (+ margin ring), painted by the same worker (it keeps the generator)
        const m = Config.world.chunkMargin * Config.world.chunkSize;
        const rc = SOUTH_PICTURE(m);
        this.worker.postMessage({ seed, size: BASE_SIZE, half: 0, j300: j300Active(), rect: rc, id: 'south' } satisfies MinimapRequest);
      } else this.worker.terminate();
    };
    const half = Config.world.size / 2 + Config.world.chunkMargin * Config.world.chunkSize;
    this.worker.postMessage({ seed, size: BASE_SIZE, half, j300: j300Active() } satisfies MinimapRequest);
  }

  private static makeZoneLayer(): HTMLCanvasElement {
    const z = rasterizeWorldZones(100);
    const c = document.createElement('canvas');
    c.width = c.height = z.n;
    const g = c.getContext('2d')!;
    const img = g.createImageData(z.n, z.n);
    for (let k = 0; k < z.ids.length; k++) {
      const hex = WORLD_ZONE_COLOR[z.kinds[z.ids[k]]];
      img.data[k * 4] = parseInt(hex.slice(1, 3), 16);
      img.data[k * 4 + 1] = parseInt(hex.slice(3, 5), 16);
      img.data[k * 4 + 2] = parseInt(hex.slice(5, 7), 16);
      img.data[k * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    return c;
  }

  /** U key: close -> medium -> whole world. Returns the new zoom (0 .. 2). */
  cycleZoom(): number {
    this.zoom = (this.zoom + 1) % ZOOM_SPANS.length;
    return this.zoom;
  }

  get zoomLevel(): number {
    return this.zoom;
  }

  setZoom(z: number): void {
    this.zoom = Math.max(0, Math.min(ZOOM_SPANS.length - 1, Math.round(z)));
  }

  // ------------------------------------------------------------------
  // Full-screen map (U key): the whole world, wheel = zoom, wheel-click / drag = move, pinch on a phone.
  // It has its own canvas (the small minimap stays on screen), painted by the same code, so it shows exactly what the minimap shows.
  // ------------------------------------------------------------------
  get isFull(): boolean {
    return this.full;
  }

  toggleFull(): boolean {
    if (this.full) this.closeFull();
    else this.openFull();
    return this.full;
  }

  openFull(): void {
    if (this.full) return;
    this.full = true;
    this.fullCx = 0;
    this.fullCz = 0;
    this.fullSpan = 10600;
    this.ensureFullUi();
    this.backdrop!.style.display = 'block';
    this.bar!.style.display = 'flex';
    this.fullCanvas.style.display = 'block';
    this.layoutFull();
    this.onFullChange?.(true);
  }

  closeFull(): void {
    if (!this.full) return;
    this.full = false;
    this.pointers.clear();
    this.backdrop!.style.display = 'none';
    this.bar!.style.display = 'none';
    this.fullCanvas.style.display = 'none';
    this.onFullChange?.(false);
  }

  /** Big square map in the middle of the screen (re-done on resize). */
  private layoutFull(): void {
    const size = Math.max(200, Math.floor(Math.min(window.innerWidth, window.innerHeight) * 0.94));
    this.fullCanvas.width = size * this.dpr;
    this.fullCanvas.height = size * this.dpr;
    Object.assign(this.fullCanvas.style, {
      position: 'fixed', background: '#0c1a2a', border: '2px solid rgba(255,255,255,0.55)', boxShadow: '0 4px 24px rgba(0,0,0,0.6)',
      width: `${size}px`, height: `${size}px`,
      left: `${Math.round((window.innerWidth - size) / 2)}px`, top: `${Math.round((window.innerHeight - size) / 2)}px`, right: 'auto',
      zIndex: '91', pointerEvents: 'auto', touchAction: 'none', borderRadius: '10px', display: 'block',
    });
  }

  private clampView(): void {
    this.fullCx = Math.max(PLAY_BOX.x0 - 600, Math.min(PLAY_BOX.x1 + 600, this.fullCx));
    this.fullCz = Math.max(PLAY_BOX.z0 - 600, Math.min(PLAY_BOX.z1 + 600, this.fullCz));
  }

  /** Zoom by `factor` (> 1 = zoom out) and keep the world point under (clientX, clientY) where it is. */
  private zoomAt(clientX: number, clientY: number, factor: number): void {
    const r = this.fullCanvas.getBoundingClientRect();
    if (r.width <= 0) return;
    const ox = clientX - r.left - r.width / 2;
    const oy = clientY - r.top - r.height / 2;
    const k = this.fullSpan / r.width;
    const wx = this.fullCx + ox * k;
    const wz = this.fullCz + oy * k;
    this.fullSpan = Math.max(300, Math.min(seaAllMap() ? 32000 : Config.world.southSea.enabled ? 24000 : 12000, this.fullSpan * factor));
    const k2 = this.fullSpan / r.width;
    this.fullCx = wx - ox * k2;
    this.fullCz = wz - oy * k2;
    this.clampView();
  }

  private panBy(dxPx: number, dyPx: number): void {
    const r = this.fullCanvas.getBoundingClientRect();
    if (r.width <= 0) return;
    const k = this.fullSpan / r.width;
    this.fullCx -= dxPx * k;
    this.fullCz -= dyPx * k;
    this.clampView();
  }

  private ensureFullUi(): void {
    if (this.backdrop) return;
    const c = this.fullCanvas;
    const bd = document.createElement('div');
    Object.assign(bd.style, {
      position: 'fixed', inset: '0', zIndex: '90', display: 'none', background: 'rgba(4,10,18,0.82)', touchAction: 'none',
    } satisfies Partial<CSSStyleDeclaration>);
    bd.addEventListener('wheel', (e) => e.preventDefault(), { passive: false });
    bd.addEventListener('contextmenu', (e) => e.preventDefault());

    const bar = document.createElement('div');
    Object.assign(bar.style, {
      position: 'fixed', left: '0', right: '0', top: '0', zIndex: '92', display: 'none', justifyContent: 'space-between', alignItems: 'flex-start',
      padding: '10px 12px', pointerEvents: 'none', fontFamily: UI_FONT,
    } satisfies Partial<CSSStyleDeclaration>);
    const hint = document.createElement('div');
    hint.textContent = '🖱 চাকা = জুম · চাকা চেপে টানা = সরানো · ফোনে: দুই আঙুলে জুম, এক আঙুলে টানা · U / Esc = বন্ধ';
    Object.assign(hint.style, {
      color: '#d8ecff', font: `600 12px/1.4 ${UI_FONT}`, background: 'rgba(14,22,34,0.72)', border: '1px solid rgba(255,255,255,0.25)',
      borderRadius: '9px', padding: '5px 9px', maxWidth: '70%',
    } satisfies Partial<CSSStyleDeclaration>);
    const btns = document.createElement('div');
    Object.assign(btns.style, { display: 'flex', gap: '8px', pointerEvents: 'auto' } satisfies Partial<CSSStyleDeclaration>);
    const mk = (label: string, title: string, fn: () => void): HTMLButtonElement => {
      const b = document.createElement('button');
      b.textContent = label;
      b.title = title;
      Object.assign(b.style, {
        font: `700 16px/1 ${UI_FONT}`, color: '#fff', background: 'rgba(14,22,34,0.85)', border: '1px solid rgba(255,255,255,0.45)',
        borderRadius: '10px', padding: '9px 13px', cursor: 'pointer', touchAction: 'manipulation',
      } satisfies Partial<CSSStyleDeclaration>);
      b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
      return b;
    };
    btns.append(
      mk('📍', 'আমার জায়গা', () => { this.fullCx = this.lastMe.x; this.fullCz = this.lastMe.z; this.fullSpan = 1500; this.clampView(); }),
      mk('✕', 'বন্ধ', () => this.closeFull()),
    );
    bar.append(hint, btns);
    this.parentEl.append(bd, c, bar);
    this.backdrop = bd;
    this.bar = bar;

    // ---- mouse wheel zoom, wheel-click / drag move, touch pinch ----
    c.addEventListener('wheel', (e) => {
      if (!this.full) return;
      e.preventDefault();
      this.zoomAt(e.clientX, e.clientY, Math.exp(Math.max(-300, Math.min(300, e.deltaY)) * 0.0015));
    }, { passive: false });
    c.addEventListener('contextmenu', (e) => { if (this.full) e.preventDefault(); });
    c.addEventListener('auxclick', (e) => { if (this.full) e.preventDefault(); });
    c.addEventListener('pointerdown', (e) => {
      if (!this.full) return;
      if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1) return;
      if (e.button === 1) e.preventDefault(); // no browser auto-scroll on wheel-click
      try { c.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    });
    c.addEventListener('pointermove', (e) => {
      if (!this.full) return;
      const prev = this.pointers.get(e.pointerId);
      if (!prev) return;
      if (this.pointers.size === 1) {
        this.panBy(e.clientX - prev.x, e.clientY - prev.y);
      } else if (this.pointers.size === 2) {
        const other = [...this.pointers.entries()].find(([id]) => id !== e.pointerId)![1];
        const d0 = Math.hypot(prev.x - other.x, prev.y - other.y);
        const d1 = Math.hypot(e.clientX - other.x, e.clientY - other.y);
        const mx0 = (prev.x + other.x) / 2, my0 = (prev.y + other.y) / 2;
        const mx1 = (e.clientX + other.x) / 2, my1 = (e.clientY + other.y) / 2;
        if (d0 > 8 && d1 > 8) this.zoomAt(mx1, my1, d0 / d1);
        this.panBy(mx1 - mx0, my1 - my0);
      }
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    });
    const up = (e: PointerEvent): void => { this.pointers.delete(e.pointerId); };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    window.addEventListener('keydown', (e) => { if (this.full && e.code === 'Escape') this.closeFull(); }, true);
  }

  /** Put the coordinate chip under the map and the clock beside it (the map size depends on the window). */
  private layoutInfo(): void {
    this.coords.style.top = `${14 + this.px + 8}px`;
    this.coords.style.width = `${this.px}px`;
    this.clock.style.right = `${14 + this.px + 14}px`;
  }

  private setSize(): void {
    const lo = window.matchMedia?.('(pointer: coarse)').matches ? 92 : 150; // a phone in landscape is only ~360 px high
    this.px = Math.round(Math.max(lo, Math.min(230, Math.min(window.innerWidth, window.innerHeight) * 0.3)));
    this.canvas.width = this.px * this.dpr;
    this.canvas.height = this.px * this.dpr;
    this.canvas.style.width = `${this.px}px`;
    this.canvas.style.height = `${this.px}px`;
    this.layoutInfo();
  }

  /** Bounding box of every road (computed once): [minX, minZ, maxX, maxZ]. */
  private roadBox: Float64Array | null = null;

  private boxes(): Float64Array {
    if (this.roadBox) return this.roadBox;
    const list = this.roads.roads;
    const b = new Float64Array(list.length * 4);
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (let k = 0; k < r.xs.length; k++) {
        if (r.xs[k] < x0) x0 = r.xs[k];
        if (r.xs[k] > x1) x1 = r.xs[k];
        if (r.zs[k] < z0) z0 = r.zs[k];
        if (r.zs[k] > z1) z1 = r.zs[k];
      }
      b[i * 4] = x0; b[i * 4 + 1] = z0; b[i * 4 + 2] = x1; b[i * 4 + 3] = z1;
    }
    return (this.roadBox = b);
  }

  /**
   * The real roads (ring, J1 and its arms, R6 / R4 / R2, city streets) as vector lines in the true width,
   * drawn on top of the zone colours. Dark outline first, coloured core on top. Close and medium zoom only.
   */
  private drawRoads(c: CanvasRenderingContext2D, X: (x: number) => number, Z: (z: number) => number, ppm: number, cx: number, cz: number, span: number): void {
    const S = this.canvas.width;
    const reach = span * 0.5 * 1.45 + 40; // half the view diagonal + a margin
    const vx0 = cx - reach, vx1 = cx + reach, vz0 = cz - reach, vz1 = cz + reach;
    const minPx = 2.2 * this.dpr; // thin roads never get thinner than this
    const rim = 1.3 * this.dpr;
    const list = this.roads.roads;
    const box = this.boxes();
    c.save();
    c.lineCap = 'round';
    c.lineJoin = 'round';
    const trace = (r: (typeof list)[number], bridgeOnly: boolean): void => {
      const n = r.xs.length;
      const gap = 1.5 * this.dpr; // skip points closer than this on screen
      let lx = 0, lz = 0, open = false, first = true;
      c.beginPath();
      for (let i = 0; i < n; i++) {
        const onB = r.bridgeOf[i] >= 0;
        const x = X(r.xs[i]), z = Z(r.zs[i]);
        if (bridgeOnly && !(onB && (i + 1 < n && r.bridgeOf[i + 1] >= 0))) { open = false; first = true; continue; }
        if (x < -40 || z < -40 || x > S + 40 || z > S + 40) {
          // off screen: keep the line to the first outside point so it leaves the map straight, then break
          if (open) { c.lineTo(x, z); open = false; }
          first = true;
          continue;
        }
        if (first) { c.moveTo(x, z); lx = x; lz = z; open = true; first = false; continue; }
        if (i < n - 1 && Math.abs(x - lx) + Math.abs(z - lz) < gap) continue;
        c.lineTo(x, z); lx = x; lz = z;
      }
      c.stroke();
    };
    for (const pass of [0, 1]) {
      for (const tier of [4, 3, 2, 1] as const) {
        for (let i = 0; i < list.length; i++) {
          const r = list[i];
          if (r.tier !== tier || r.earth) continue;
          if (box[i * 4 + 2] < vx0 || box[i * 4] > vx1 || box[i * 4 + 3] < vz0 || box[i * 4 + 1] > vz1) continue;
          const wPx = Math.max(minPx, 2 * r.halfWidth * ppm);
          if (pass === 0) {
            c.strokeStyle = 'rgb(45,32,22)';
            c.lineWidth = wPx + rim * 2;
            trace(r, false);
          } else {
            c.strokeStyle = tier === 1 ? '#ffb347' : tier === 2 ? '#fff3c4' : '#ffffff';
            c.lineWidth = wPx;
            trace(r, false);
            if (r.bridgeOf.some((v) => v >= 0)) {
              c.strokeStyle = '#eb5fcd';
              trace(r, true);
            }
          }
        }
      }
      // the ground-level J1 (pad + 4 lane zones) is not in the road list: the 4 arms as straight bands from its centre
      const j1 = this.roads.j1;
      if (j1) {
        const arms = ['N', 'E', 'S', 'W'] as const;
        c.lineCap = 'butt';
        c.strokeStyle = pass === 0 ? 'rgb(45,32,22)' : '#ffb347';
        c.lineWidth = Math.max(minPx, 2 * 23.4 * ppm) + (pass === 0 ? rim * 2 : 0);
        for (const arm of arms) {
          const [x0, z0] = j1.axisPoint(arm, 0);
          const [x1, z1] = j1.axisPoint(arm, J1_S_END);
          c.beginPath();
          c.moveTo(X(x0), Z(z0));
          c.lineTo(X(x1), Z(z1));
          c.stroke();
        }
        c.lineCap = 'round';
      }
      // J9-d: the 300 ft junction (switch ON) is not in the road list: roundabout circle, the two arms and the four ramps from the J7-C data
      if (j300Active()) {
        const sh = j300MapShapes();
        c.lineCap = 'butt';
        c.strokeStyle = pass === 0 ? 'rgb(45,32,22)' : '#ffb347';
        for (const ln of sh.lines) {
          c.lineWidth = Math.max(minPx, 2 * ln.half * ppm) + (pass === 0 ? rim * 2 : 0);
          c.beginPath();
          ln.pts.forEach((p, i) => (i === 0 ? c.moveTo(X(p[0]), Z(p[1])) : c.lineTo(X(p[0]), Z(p[1]))));
          c.stroke();
        }
        c.beginPath();
        c.arc(X(sh.circle.x), Z(sh.circle.z), Math.max(minPx, sh.circle.r * ppm), 0, Math.PI * 2);
        c.fillStyle = pass === 0 ? 'rgb(45,32,22)' : '#ffb347';
        c.fill();
        c.lineCap = 'round';
      }
      // OUR BOGURA: the OSM roads (the loaded 5 km tiles), the same look: dark rim, then orange (primary) / cream (secondary) / white (others); trails thin and brown
      if (Config.bogura.enabled) {
        if (reach < 9000) void ensureRoads(vx0, vz0, vx1, vz1);
        for (const cls of [3, 2, 1, 0]) {
          for (const t of loadedTiles()) {
            const tx0 = t.i * OSM_TILE - 700, tz0 = t.j * OSM_TILE - 700;
            if (tx0 > vx1 || tx0 + OSM_TILE + 1400 < vx0 || tz0 > vz1 || tz0 + OSM_TILE + 1400 < vz0) continue;
            for (const L of t.lines) {
              if (L.c !== cls) continue;
              if (cls === 3 && pass === 0) continue;
              if (Math.abs(L.p[0] - cx) > reach + 620 || Math.abs(L.p[1] - cz) > reach + 620) continue; // pieces are at most ~600 m long
              const wPx = cls === 3 ? 1.2 * this.dpr : Math.max(minPx * (cls === 2 ? 0.75 : 1), L.w * ppm);
              c.strokeStyle = pass === 0 ? 'rgb(45,32,22)' : cls === 0 ? '#ffb347' : cls === 1 ? '#fff3c4' : cls === 2 ? '#ffffff' : '#b59a72';
              c.lineWidth = wPx + (pass === 0 ? rim * 2 : 0);
              const p = L.p;
              c.beginPath();
              let lx = -1e9, lz = -1e9;
              for (let k = 0; k < p.length; k += 2) {
                const x = X(p[k]), z = Z(p[k + 1]);
                if (k === 0) c.moveTo(x, z);
                else if (k === p.length - 2 || Math.abs(x - lx) + Math.abs(z - lz) > 1.5 * this.dpr) c.lineTo(x, z);
                else continue;
                lx = x; lz = z;
              }
              c.stroke();
            }
          }
        }
      }
    }
    c.restore();
  }

  update(dt: number, s: MapState): void {
    this.t += dt;
    if (s.camera) {
      const txt = `📷 X ${bnSigned(s.camera.x, 0)} · Y ${bnSigned(-s.camera.z, 0)} · Z ${bnSigned(s.camera.y, 0)}` // X / Y on the map (Y = north), Z = height;
      if (txt !== this.coordText) this.coords.textContent = this.coordText = txt;
    }
    if (s.hours !== undefined) {
      const c = formatClock(s.hours);
      const key = `${c.time}|${c.period}|${s.hours >= 6 && s.hours < 18}`;
      if (key !== this.clockText) {
        this.clockText = key;
        this.clockTime.textContent = c.time;
        this.clockPeriod.textContent = `${s.hours >= 6 && s.hours < 18 ? '☀️' : '🌙'} ${c.period}`;
      }
    }
    this.lastMe.x = s.me.x;
    this.lastMe.z = s.me.z;
    this.paint(s, false); // the small minimap is ALWAYS drawn, exactly as before
    if (this.full) this.paint(s, true); // the full map (U) is a second picture on its own canvas
  }

  /** Paint the map picture onto the small canvas (big = false) or the full-map canvas (big = true). */
  private paint(s: MapState, big: boolean): void {
    const sc = this.canvas, sx = this.ctx;
    if (big) { this.canvas = this.fullCanvas; this.ctx = this.fullCtx; }
    this.big = big;
    try {
      this.drawMap(s);
    } finally {
      this.canvas = sc;
      this.ctx = sx;
      this.big = false;
    }
  }

  private drawMap(s: MapState): void {
    const c = this.ctx;
    const S = this.canvas.width;
    const span = this.big ? this.fullSpan : ZOOM_SPANS[this.zoom];
    this.zl = this.big ? (span < 800 ? 0 : span < 2500 ? 1 : span < 9000 ? 2 : 3) : this.zoom;
    const half = Config.world.size / 2 + Config.world.chunkMargin * Config.world.chunkSize;
    const ppm = S / span; // canvas pixels per metre
    const cx = this.big ? this.fullCx : s.me.x;
    const cz = this.big ? this.fullCz : s.me.z;
    const X = (x: number) => (x - cx) * ppm + S / 2;
    const Z = (z: number) => (z - cz) * ppm + S / 2;

    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = '#0c1a2a';
    c.fillRect(0, 0, S, S);

    if (this.base) {
      // S5-4: whole-map backdrop (new sea + islands) under the sharper pictures
      if (this.all) {
        const ap = ALL_PICTURE(Config.world.chunkMargin * Config.world.chunkSize);
        c.imageSmoothingEnabled = true;
        c.drawImage(this.all, X(ap.x0), Z(ap.z0), (ap.x1 - ap.x0) * ppm, (ap.z1 - ap.z0) * ppm);
      }
      // map picture: world [-half, half] -> base [0, BASE_SIZE]
      const k = BASE_SIZE / (2 * half);
      c.imageSmoothingEnabled = true;
      c.imageSmoothingQuality = 'high';
      c.drawImage(this.base, 0, 0, BASE_SIZE, BASE_SIZE, X(-half), Z(-half), 2 * half * ppm, 2 * half * ppm);
      void k;
      // SOUTH SEA picture (below the main picture)
      if (this.south) {
        const sp = SOUTH_PICTURE(Config.world.chunkMargin * Config.world.chunkSize);
        c.drawImage(this.south, X(sp.x0), Z(sp.z0), (sp.x1 - sp.x0) * ppm, (sp.z1 - sp.z0) * ppm);
      }
      // edge of the playable area
      const e = Config.world.size / 2;
      c.strokeStyle = 'rgba(255,255,255,0.45)';
      c.lineWidth = Math.max(1, this.dpr);
      c.setLineDash([6 * this.dpr, 5 * this.dpr]);
      if (seaAllMap()) {
        // S5-4: the WALL round the whole map: nothing goes outside this rectangle
        const SA = Config.world.seaAll;
        c.setLineDash([]);
        c.strokeStyle = 'rgba(255,120,90,0.85)';
        c.lineWidth = Math.max(2, 2 * this.dpr);
        c.strokeRect(X(SA.x0), Z(SA.z0), (SA.x1 - SA.x0) * ppm, (SA.z1 - SA.z0) * ppm);
      } else if (Config.world.southSea.enabled) {
        // the playable outline = old square + south sea (one polygon)
        const SS = Config.world.southSea;
        c.beginPath();
        c.moveTo(X(-e), Z(-e)); c.lineTo(X(e), Z(-e)); c.lineTo(X(e), Z(SS.z0));
        c.lineTo(X(SS.x1), Z(SS.z0)); c.lineTo(X(SS.x1), Z(SS.z1)); c.lineTo(X(SS.x0), Z(SS.z1)); c.lineTo(X(SS.x0), Z(SS.z0));
        c.lineTo(X(-e), Z(SS.z0)); c.closePath();
        c.stroke();
      } else c.strokeRect(X(-e), Z(-e), 2 * e * ppm, 2 * e * ppm);
      c.setLineDash([]);
      // whole-map zones (Stage 11A): translucent colour per zone kind over the terrain picture
      {
        const e0 = Config.world.size / 2;
        c.save();
        c.globalAlpha = 0.42;
        c.imageSmoothingEnabled = false;
        if (!Config.bogura.enabled) c.drawImage(this.zoneLayer, X(-e0), Z(-e0), 2 * e0 * ppm, 2 * e0 * ppm); // OUR BOGURA: no EVCity zones
        c.restore();
        // OUR BOGURA: the district boundary
        if (Config.bogura.enabled) {
          c.strokeStyle = 'rgba(255,210,31,0.9)';
          c.lineWidth = 1.6 * this.dpr;
          c.setLineDash([6 * this.dpr, 4 * this.dpr]);
          c.beginPath();
          BOGURA_BORDER.forEach((q, i) => (i ? c.lineTo(X(q[0]), Z(q[1])) : c.moveTo(X(q[0]), Z(q[1]))));
          c.closePath();
          c.stroke();
          c.setLineDash([]);
        }
        // airport runway and port quay: thin white outlines so they read even at the whole-world zoom
        c.strokeStyle = '#ffffff';
        c.lineWidth = Math.max(1, this.dpr);
        for (const f of [AIRPORT, AIRPORT_SEA, SEAPORT]) c.strokeRect(X(f.x0), Z(f.z0), (f.x1 - f.x0) * ppm, (f.z1 - f.z0) * ppm);
        c.strokeStyle = '#ffffff';
        c.lineWidth = Math.max(1, this.dpr);
        for (const ap of [AIRPORT, AIRPORT_SEA]) {
          const rw = ap.areas[0];
          c.fillStyle = '#222';
          c.fillRect(X(rw.x0), Z(rw.z0), (rw.x1 - rw.x0) * ppm, Math.max(2 * this.dpr, (rw.z1 - rw.z0) * ppm));
        }
      }
      // planned city areas (Stage 10A): one translucent colour per zone kind; later areas are drawn first so the first (highest priority) is on top
      for (let i = this.plan.areas.length - 1; i >= 0; i--) {
        const a = this.plan.areas[i];
        c.fillStyle = ZONE_COLOR[a.kind] + (a.shape.t === 'ring' ? '38' : '88');
        if (a.shape.t === 'rect') {
          const s = a.shape;
          c.fillRect(X(a.cx + s.x0), Z(a.cz + s.z0), (s.x1 - s.x0) * ppm, (s.z1 - s.z0) * ppm);
        } else {
          c.beginPath();
          c.arc(X(a.cx), Z(a.cz), a.shape.r1 * ppm, 0, Math.PI * 2);
          if (a.shape.r0 > 0) c.arc(X(a.cx), Z(a.cz), a.shape.r0 * ppm, 0, Math.PI * 2, true);
          c.fill('evenodd');
        }
      }
      // city zones
      c.strokeStyle = '#ffd21f';
      c.lineWidth = 1.6 * this.dpr;
      if (MAP_CLUTTER) {
        for (const site of this.sites) {
          c.beginPath();
          c.arc(X(site.x), Z(site.z), site.coreRadius * ppm, 0, Math.PI * 2);
          c.stroke();
        }
      }
      // real roads as sharp vector lines (the baked picture is ~10 m per pixel: too blurry when zoomed in)
      if (this.zl < 3) this.drawRoads(c, X, Z, ppm, cx, cz, span);
      // railway network (Stage 11B): dark line + white dashes, station areas as rings
      {
        const line = (): void => {
          if (Config.bogura.enabled) {
            for (const L of RAIL_LINES) {
              c.beginPath();
              L.p.forEach((q, i) => (i ? c.lineTo(X(q[0]), Z(q[1])) : c.moveTo(X(q[0]), Z(q[1]))));
              c.stroke();
            }
          }
          for (const ed of this.rail.edges) {
            c.beginPath();
            for (let i = 0; i < ed.xs.length; i++) (i ? c.lineTo(X(ed.xs[i]), Z(ed.zs[i])) : c.moveTo(X(ed.xs[i]), Z(ed.zs[i])));
            c.stroke();
          }
        };
        c.lineJoin = 'round';
        c.strokeStyle = '#111';
        c.lineWidth = 1.2 * this.dpr;
        line();
        c.strokeStyle = '#fff';
        c.lineWidth = 0.5 * this.dpr;
        c.setLineDash([4 * this.dpr, 4 * this.dpr]);
        line();
        c.setLineDash([]);
        c.font = `700 ${10 * this.dpr}px ${UI_FONT}`;
        c.textAlign = 'center';
        c.textBaseline = 'bottom';
        for (const st of this.rail.stations) {
          c.beginPath();
          c.arc(X(st.x), Z(st.z), Math.max(3.5 * this.dpr, st.radius * ppm), 0, Math.PI * 2);
          c.fillStyle = 'rgba(255,255,255,0.25)';
          c.fill();
          c.strokeStyle = '#fff';
          c.lineWidth = 1.1 * this.dpr;
          c.stroke();
          if (MAP_CLUTTER && this.zl >= 1) {
            const name = bn.rail.station[st.id] ?? st.id;
            c.strokeStyle = 'rgba(0,0,0,0.75)';
            c.lineWidth = 3 * this.dpr;
            c.strokeText(name, X(st.x), Z(st.z) - 5 * this.dpr);
            c.fillStyle = '#fff';
            c.fillText(name, X(st.x), Z(st.z) - 5 * this.dpr);
          }
        }
      }
    } else {
      // painting the map: a soft moving highlight, no text
      const g = c.createLinearGradient(((this.t * 0.6) % 1.6) * S - S * 0.3, 0, ((this.t * 0.6) % 1.6) * S, S * 0.3);
      g.addColorStop(0, 'rgba(255,255,255,0)');
      g.addColorStop(0.5, 'rgba(255,255,255,0.10)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g;
      c.fillRect(0, 0, S, S);
    }

    // bus stops: blue square with a white bus window (only on the close / medium maps)
    if (MAP_CLUTTER && s.stops && this.zl < 3) {
      const d = this.dpr;
      const r = (this.zl === 0 ? 4.6 : 3.4) * d;
      for (const b of s.stops) {
        const bx = X(b.x);
        const bz = Z(b.z);
        if (bx < -r || bz < -r || bx > S + r || bz > S + r) continue;
        c.fillStyle = '#1456a8';
        c.strokeStyle = '#fff';
        c.lineWidth = 1.2 * d;
        c.beginPath();
        c.roundRect(bx - r, bz - r, 2 * r, 2 * r, 1.5 * d);
        c.fill();
        c.stroke();
        c.fillStyle = '#fff';
        c.fillRect(bx - r * 0.55, bz - r * 0.45, r * 1.1, r * 0.55);
      }
    }

    // City Mall: cyan shopping-bag marker (always visible, every zoom level)
    if (s.mall) {
      const d = this.dpr;
      const r = (this.zl === 0 ? 7.5 : this.zl === 1 ? 6 : 5) * d;
      const mx = X(s.mall.x);
      const mz = Z(s.mall.z);
      if (mx > -r && mz > -r && mx < S + r && mz < S + r) {
        c.fillStyle = '#0891b2';
        c.strokeStyle = '#fff';
        c.lineWidth = 1.6 * d;
        c.beginPath();
        c.roundRect(mx - r, mz - r, 2 * r, 2 * r, 3 * d);
        c.fill();
        c.stroke();
        c.fillStyle = '#fff';
        c.fillRect(mx - r * 0.5, mz - r * 0.15, r, r * 0.65); // bag
        c.strokeStyle = '#fff';
        c.lineWidth = 1.3 * d;
        c.beginPath();
        c.arc(mx, mz - r * 0.15, r * 0.3, Math.PI, 0); // handle
        c.stroke();
      }
    }

    // SWTP (blue drop) / STP (brown): always visible, every zoom level
    for (const pl of s.infra ?? []) {
      const d = this.dpr;
      const r = (this.zl === 0 ? 7.5 : this.zl === 1 ? 6 : 5) * d;
      const ix = X(pl.x);
      const iz = Z(pl.z);
      if (ix > -r && iz > -r && ix < S + r && iz < S + r) {
        c.save();
        c.fillStyle = pl.color;
        c.strokeStyle = '#fff';
        c.lineWidth = 1.6 * d;
        c.beginPath();
        c.roundRect(ix - r, iz - r, 2 * r, 2 * r, 3 * d);
        c.fill();
        c.stroke();
        c.fillStyle = '#fff';
        c.font = `700 ${Math.round(r * 1.25)}px sans-serif`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(pl.mark, ix, iz + r * 0.05);
        c.restore();
      }
    }

    // FUEL STATIONS (orange-red square, white pump) and CHARGING POINTS (green square, white lightning bolt): close and medium maps
    if (s.stations && this.zl < 3) {
      const d = this.dpr;
      const r = (this.zl === 0 ? 5.8 : 4.6) * d;
      const badge = (bx: number, bz: number, color: string, glyph: 'pump' | 'bolt'): void => {
        c.fillStyle = color;
        c.strokeStyle = '#fff';
        c.lineWidth = 1.4 * d;
        c.beginPath();
        c.roundRect(bx - r, bz - r, 2 * r, 2 * r, 2.5 * d);
        c.fill();
        c.stroke();
        c.fillStyle = '#fff';
        c.strokeStyle = '#fff';
        if (glyph === 'pump') {
          c.fillRect(bx - r * 0.5, bz - r * 0.6, r * 0.75, r * 1.2); // pump body
          c.fillStyle = color;
          c.fillRect(bx - r * 0.38, bz - r * 0.46, r * 0.51, r * 0.4); // display window
          c.strokeStyle = '#fff';
          c.lineWidth = 1.2 * d;
          c.beginPath();
          c.moveTo(bx + r * 0.3, bz - r * 0.3); // hose + nozzle
          c.lineTo(bx + r * 0.62, bz - r * 0.1);
          c.lineTo(bx + r * 0.62, bz + r * 0.4);
          c.stroke();
        } else {
          c.beginPath(); // lightning bolt
          c.moveTo(bx + r * 0.15, bz - r * 0.75);
          c.lineTo(bx - r * 0.45, bz + r * 0.1);
          c.lineTo(bx - r * 0.02, bz + r * 0.1);
          c.lineTo(bx - r * 0.18, bz + r * 0.75);
          c.lineTo(bx + r * 0.45, bz - r * 0.15);
          c.lineTo(bx + r * 0.02, bz - r * 0.15);
          c.closePath();
          c.fill();
        }
      };
      for (const st of s.stations) {
        const sx = X(st.x);
        const sz = Z(st.z);
        if (sx < -3 * r || sz < -r || sx > S + 3 * r || sz > S + r) continue;
        if (st.kind === 'both') {
          badge(sx - r * 1.1, sz, '#e8590c', 'pump');
          badge(sx + r * 1.1, sz, '#2f9e44', 'bolt');
        } else badge(sx, sz, st.kind === 'fuel' ? '#e8590c' : '#2f9e44', st.kind === 'fuel' ? 'pump' : 'bolt');
      }
    }

    // City Library: amber open-book marker (always visible, every zoom level)
    if (s.library) {
      const d = this.dpr;
      const r = (this.zl === 0 ? 7.5 : this.zl === 1 ? 6 : 5) * d;
      const lx = X(s.library.x);
      const lz = Z(s.library.z);
      if (lx > -r && lz > -r && lx < S + r && lz < S + r) {
        c.fillStyle = '#a16207';
        c.strokeStyle = '#fff';
        c.lineWidth = 1.6 * d;
        c.beginPath();
        c.roundRect(lx - r, lz - r, 2 * r, 2 * r, 3 * d);
        c.fill();
        c.stroke();
        c.fillStyle = '#fff';
        c.fillRect(lx - r * 0.62, lz - r * 0.4, r * 0.56, r * 0.8); // left page
        c.fillRect(lx + r * 0.06, lz - r * 0.4, r * 0.56, r * 0.8); // right page
      }
    }

    // placed building models: small coloured dots (always visible, every zoom level)
    if (s.buildings) {
      const d = this.dpr;
      const r = (this.zl === 0 ? 3.2 : 2.6) * d;
      c.lineWidth = 1 * d;
      c.strokeStyle = '#0f172a';
      for (const b of s.buildings) {
        const bx = X(b.x);
        const bz = Z(b.z);
        if (bx < -r || bz < -r || bx > S + r || bz > S + r) continue;
        c.fillStyle = b.color;
        c.beginPath();
        c.arc(bx, bz, r, 0, Math.PI * 2);
        c.fill();
        c.stroke();
      }
    }

    // Prototype building (police station): blue square with a white star (always visible, every zoom level)
    if (s.building) {
      const d = this.dpr;
      const r = (this.zl === 0 ? 7.5 : this.zl === 1 ? 6 : 5) * d;
      const bx = X(s.building.x);
      const bz = Z(s.building.z);
      if (bx > -r && bz > -r && bx < S + r && bz < S + r) {
        c.fillStyle = '#1d4ed8';
        c.strokeStyle = '#fff';
        c.lineWidth = 1.6 * d;
        c.beginPath();
        c.roundRect(bx - r, bz - r, 2 * r, 2 * r, 3 * d);
        c.fill();
        c.stroke();
        c.fillStyle = '#fff';
        c.beginPath();
        for (let i = 0; i < 10; i++) {
          const a = -Math.PI / 2 + (i * Math.PI) / 5;
          const rr = i % 2 === 0 ? r * 0.72 : r * 0.3;
          if (i === 0) c.moveTo(bx + Math.cos(a) * rr, bz + Math.sin(a) * rr);
          else c.lineTo(bx + Math.cos(a) * rr, bz + Math.sin(a) * rr);
        }
        c.closePath();
        c.fill();
      }
    }

    // EVC Agro Research Institute: green leaf marker (always visible, every zoom level)
    if (s.agro) {
      const d = this.dpr;
      const r = (this.zl === 0 ? 7.5 : this.zl === 1 ? 6 : 5) * d;
      const ax = X(s.agro.x);
      const az = Z(s.agro.z);
      if (ax > -r && az > -r && ax < S + r && az < S + r) {
        c.fillStyle = '#16a34a';
        c.strokeStyle = '#fff';
        c.lineWidth = 1.6 * d;
        c.beginPath();
        c.roundRect(ax - r, az - r, 2 * r, 2 * r, 3 * d);
        c.fill();
        c.stroke();
        c.fillStyle = '#fff';
        c.beginPath(); // leaf
        c.moveTo(ax - r * 0.55, az + r * 0.5);
        c.quadraticCurveTo(ax - r * 0.6, az - r * 0.55, ax + r * 0.55, az - r * 0.55);
        c.quadraticCurveTo(ax + r * 0.6, az + r * 0.55, ax - r * 0.55, az + r * 0.5);
        c.fill();
      }
    }

    // MISSIONS (STAGE 13): a pin for every mission, always visible at every zoom. The tracked one is the tracker: dashed line, pulsing ring, edge arrow + distance.
    if (s.missions && s.missions.length) this.drawMissions(c, S, X, Z, s.missions);

    // other vehicles
    for (const o of s.others) if (MAP_CLUTTER || o.kind === 'train') this.drawMarker(c, X(o.x), Z(o.z), o, false);

    // view cone (on foot) + you
    if (s.viewHeading !== null) {
      c.save();
      c.translate(S / 2, S / 2);
      c.rotate((s.viewHeading * Math.PI) / 180);
      const r = 34 * this.dpr;
      const g = c.createRadialGradient(0, 0, 0, 0, 0, r);
      g.addColorStop(0, 'rgba(255,255,255,0.55)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g;
      c.beginPath();
      c.moveTo(0, 0);
      c.arc(0, 0, r, -Math.PI / 2 - 0.55, -Math.PI / 2 + 0.55);
      c.closePath();
      c.fill();
      c.restore();
    }
    this.drawMarker(c, S / 2, S / 2, s.me, true);

    // north marker (the only letter on the map)
    c.fillStyle = '#fff';
    c.strokeStyle = 'rgba(0,0,0,0.7)';
    c.lineWidth = 3 * this.dpr;
    c.font = `700 ${12 * this.dpr}px ${UI_FONT}`;
    c.textAlign = 'center';
    c.textBaseline = 'top';
    c.strokeText(bn.map.north, S / 2, 5 * this.dpr);
    c.fillText(bn.map.north, S / 2, 5 * this.dpr);
  }

  /** Where the camera chip / mission chip may start (px from the top), so other UI can sit under the map. */
  get infoBottom(): number {
    return 14 + this.px + 8 + 30;
  }

  private drawMissions(c: CanvasRenderingContext2D, S: number, X: (x: number) => number, Z: (z: number) => number, pins: MissionPin[]): void {
    const d = this.dpr;
    const COLOR = { field: '#f97316', meeting: '#8b5cf6', presentation: '#ec4899', hall: '#14b8a6' } as const;
    const MARK = { field: '!', meeting: 'M', presentation: 'P', hall: 'H' } as const;
    const r0 = (this.zl === 0 ? 7.5 : this.zl === 1 ? 6.5 : 5.5) * d;
    const inset = 12 * d;
    const sorted = [...pins].sort((a, b) => Number(a.active) - Number(b.active)); // the tracked one is drawn last = on top
    for (const p of sorted) {
      const px = X(p.x);
      const pz = Z(p.z);
      const r = p.active ? r0 * 1.35 : r0;
      const inside = px > -r && pz > -r && px < S + r && pz < S + r;
      if (p.active) {
        // dashed line from you to the target
        c.save();
        c.strokeStyle = 'rgba(250,204,21,0.9)';
        c.lineWidth = 1.6 * d;
        c.setLineDash([5 * d, 4 * d]);
        c.lineDashOffset = -this.t * 14 * d;
        c.beginPath();
        c.moveTo(S / 2, S / 2);
        c.lineTo(px, pz);
        c.stroke();
        c.restore();
      }
      if (inside) {
        if (p.active) {
          const pulse = (this.t * 1.2) % 1;
          c.strokeStyle = `rgba(250,204,21,${(1 - pulse).toFixed(2)})`;
          c.lineWidth = 2.2 * d;
          c.beginPath();
          c.arc(px, pz, r + pulse * 16 * d, 0, Math.PI * 2);
          c.stroke();
        }
        c.fillStyle = p.done ? '#64748b' : COLOR[p.kind];
        c.strokeStyle = p.active ? '#facc15' : '#fff';
        c.lineWidth = (p.active ? 2.4 : 1.6) * d;
        c.beginPath();
        c.roundRect(px - r, pz - r, 2 * r, 2 * r, 3 * d);
        c.fill();
        c.stroke();
        c.fillStyle = '#fff';
        c.font = `800 ${Math.round(r * 1.35)}px ${UI_FONT}`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(p.done ? '\u2713' : MARK[p.kind], px, pz + r * 0.05);
      } else if (p.active) {
        // off the map: an arrow on the border that points to the target, with the distance
        const ang = Math.atan2(pz - S / 2, px - S / 2);
        // clamp to the square edge
        const k = Math.min((S / 2 - inset) / Math.max(Math.abs(Math.cos(ang)), 1e-6), (S / 2 - inset) / Math.max(Math.abs(Math.sin(ang)), 1e-6));
        const ax = S / 2 + Math.cos(ang) * k;
        const az = S / 2 + Math.sin(ang) * k;
        c.save();
        c.translate(ax, az);
        c.rotate(ang);
        c.fillStyle = '#facc15';
        c.strokeStyle = '#1b2a3a';
        c.lineWidth = 1.6 * d;
        c.beginPath();
        c.moveTo(9 * d, 0);
        c.lineTo(-6 * d, 7 * d);
        c.lineTo(-3 * d, 0);
        c.lineTo(-6 * d, -7 * d);
        c.closePath();
        c.fill();
        c.stroke();
        c.restore();
      }
      if (p.active && p.distance !== undefined && Number.isFinite(p.distance)) {
        const label = p.distance >= 1000 ? `${(p.distance / 1000).toFixed(1)} km` : `${Math.round(p.distance / 5) * 5} m`;
        const lx = Math.max(24 * d, Math.min(S - 24 * d, inside ? px : S / 2 + Math.cos(Math.atan2(pz - S / 2, px - S / 2)) * (S / 2 - 34 * d)));
        const lz = Math.max(14 * d, Math.min(S - 14 * d, inside ? pz + r + 9 * d : S / 2 + Math.sin(Math.atan2(pz - S / 2, px - S / 2)) * (S / 2 - 34 * d)));
        c.font = `700 ${11 * d}px ${UI_FONT}`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.strokeStyle = 'rgba(0,0,0,0.8)';
        c.lineWidth = 3 * d;
        c.strokeText(label, lx, lz);
        c.fillStyle = '#fde047';
        c.fillText(label, lx, lz);
      }
    }
  }

  private drawMarker(c: CanvasRenderingContext2D, x: number, y: number, m: MapMarker, me: boolean): void {
    const d = this.dpr;
    c.save();
    c.translate(x, y);
    c.rotate((m.heading * Math.PI) / 180);
    if (m.kind === 'foot' || me) {
      const a = (me ? 8 : 5) * d;
      c.fillStyle = me ? '#ff3b30' : (m.color ?? '#fff');
      c.strokeStyle = '#fff';
      c.lineWidth = 1.6 * d;
      c.beginPath();
      c.moveTo(0, -a);
      c.lineTo(a * 0.72, a * 0.85);
      c.lineTo(0, a * 0.42);
      c.lineTo(-a * 0.72, a * 0.85);
      c.closePath();
      c.fill();
      c.stroke();
    } else if (m.kind === 'car') {
      c.fillStyle = m.color ?? '#fff';
      c.strokeStyle = '#fff';
      c.lineWidth = 1.4 * d;
      c.beginPath();
      const hw = 3 * d * (m.wide ?? 1);
      const hh = 5 * d * (m.len ?? 1);
      c.roundRect(-hw, -hh, 2 * hw, 2 * hh, 1.5 * d);
      c.fill();
      c.stroke();
    } else if (m.kind === 'train') {
      // a train: a long amber capsule along the line (always drawn, near or far)
      c.fillStyle = m.color ?? '#f5b82e';
      c.strokeStyle = '#fff';
      c.lineWidth = 1.4 * d;
      c.beginPath();
      c.roundRect(-2.6 * d, -10 * d, 5.2 * d, 20 * d, 2.6 * d);
      c.fill();
      c.stroke();
    } else if (m.kind === 'boat') {
      // pointed hull (bow up), light blue so it reads as "on the water"
      c.fillStyle = m.color ?? '#7fd3ff';
      c.strokeStyle = '#fff';
      c.lineWidth = 1.4 * d;
      c.beginPath();
      c.moveTo(0, -6.5 * d);
      c.lineTo(3.2 * d, -1 * d);
      c.lineTo(2.6 * d, 5 * d);
      c.lineTo(-2.6 * d, 5 * d);
      c.lineTo(-3.2 * d, -1 * d);
      c.closePath();
      c.fill();
      c.stroke();
    } else {
      c.fillStyle = '#fff';
      c.strokeStyle = '#1b2a3a';
      c.lineWidth = 1.4 * d;
      c.beginPath();
      c.arc(0, 0, 4.2 * d, 0, Math.PI * 2);
      c.fill();
      c.stroke();
      c.beginPath();
      c.moveTo(-6 * d, 0);
      c.lineTo(6 * d, 0);
      c.moveTo(0, -6 * d);
      c.lineTo(0, 6 * d);
      c.stroke();
    }
    c.restore();
  }
}
