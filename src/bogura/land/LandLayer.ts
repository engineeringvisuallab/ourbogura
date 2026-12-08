import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';
import { railDistance, stationList } from '../RailRoute';
import { LAND_HOUSES, landPatches, type LandHouse, type LandPatch } from './Land';
import { ensureRoadLift, roadLiftAt } from '../RoadLift';

/**
 * OUR BOGURA real land (main thread): what the satellite screenshot showed, drawn over the terrain of each land patch (tools/make_bogura_land.py).
 *  - GROUND: one draped grid per patch; the fragment shader reads the 2 m class map and paints crop rows (green field), yellow mustard,
 *    pond water, packed yard earth (bari), leaf litter under the trees, dry grass on bare land. Class 0 and the outer rim fade to the terrain.
 *  - HOUSES: every roof found in the photo becomes a house of its size and direction: tin shed (gable roof), red tin, pucca 1 or 2 floors
 *    (flat roof with parapet). Merged into one mesh, a box collider each.
 * The trees are planted by the normal tree system (TreePlacement reads Land.ts): dense in the tree class, none on fields, ponds and houses.
 */
/** Roktim 2026-12-05: the satellite-colour layer draped over the terrain is OFF (false). Houses, trees and roads of the land layer stay. */
const GROUND_DRAPE = false;
const SHOW = 2600;
const LIFT = 0.05;
const GRID = 4;
const RIM = 24;

const VERT_HEAD = /* glsl */ `
attribute float landFade;
varying float vLandFade;
varying vec2 vLandM;
`;
const FRAG_HEAD = /* glsl */ `
uniform sampler2D landCls;
uniform vec2 landSize;
varying float vLandFade;
varying vec2 vLandM;
float lh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float ln(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(lh(i), lh(i + vec2(1, 0)), f.x), mix(lh(i + vec2(0, 1)), lh(i + vec2(1, 1)), f.x), f.y); }
float lfbm(vec2 p) { return ln(p) * 0.5 + ln(p * 2.03) * 0.3 + ln(p * 4.1) * 0.2; }
int landClass(vec2 m) { return int(texture2D(landCls, m / landSize).r * 255.0 + 0.5); }
`;
const FRAG_MAIN = /* glsl */ `
  vec2 m = vLandM;
  // ragged class edges: look the class up a little off the true point (noise), so the 2 m cells do not show
  vec2 jit = vec2(ln(m * 0.45) - 0.5, ln(m * 0.45 + 17.3) - 0.5) * 2.2;
  int cls = landClass(m + jit);
  if (cls == 0) discard;
  float fw = length(fwidth(m));
  float big = lfbm(m * 0.05);
  float mid = lfbm(m * 0.6);
  vec3 col;
  if (cls == 1) { // under the trees: leaf litter and dark earth
    col = mix(vec3(0.20, 0.18, 0.12), vec3(0.17, 0.22, 0.11), mid) * (0.85 + 0.3 * big);
  } else if (cls == 2 || cls == 3) { // field: crop rows (ail = earth bund at the cell blocks of 20 m)
    vec2 fld = floor((m + jit * 3.0) / 22.0);
    float fh = lh(fld);
    float ang = (fh - 0.5) * 0.3 + 0.03;
    float along = m.x * cos(ang) + m.y * sin(ang);
    float row = abs(fract(along / 0.32) - 0.5) * 2.0;
    float rows = mix(smoothstep(0.25, 0.75, row), 0.5, clamp(fw * 5.0, 0.0, 1.0));
    if (cls == 2) {
      vec3 g1 = mix(vec3(0.20, 0.33, 0.10), vec3(0.30, 0.42, 0.13), fh);   // paddy / wheat / vegetables
      col = mix(g1 * 0.72, g1 * 1.08, 1.0 - rows) * (0.9 + 0.2 * mid);
    } else {
      vec3 y1 = mix(vec3(0.62, 0.55, 0.10), vec3(0.70, 0.62, 0.14), fh);   // sorisha (mustard) in flower
      vec3 st = vec3(0.24, 0.34, 0.10);
      col = mix(y1, st, (1.0 - rows) * 0.35 + step(0.82, lh(floor(m * 6.0))) * 0.4) * (0.92 + 0.16 * mid);
    }
  } else if (cls == 4) { // pond (pukur): still green-brown water
    col = mix(vec3(0.10, 0.17, 0.13), vec3(0.14, 0.22, 0.17), big) + 0.03 * ln(m * 1.5);
  } else if (cls == 5) { // bari / bazar yard: packed earth, some swept clay
    col = mix(vec3(0.42, 0.36, 0.27), vec3(0.50, 0.44, 0.33), mid) * (0.9 + 0.2 * big);
  } else { // bare land: dry grass and earth
    col = mix(vec3(0.33, 0.33, 0.18), vec3(0.42, 0.37, 0.24), mid) * (0.9 + 0.2 * big);
  }
  diffuseColor.rgb = pow(col, vec3(2.2)) * 1.25; // the colours above are sRGB-like picks: to linear
  diffuseColor.a = vLandFade;
`;

/**
 * House texture ATLAS (Roktim 2026-12-07 "ghorbari real banano"): drawn in code, no photos. u ranges:
 *  0     .. 0.25   corrugated tin (ribs along v, light dents)            0.25 .. 0.5   rusty tin (brown rust runs down from the top)
 *  0.5   .. 0.625  plaster with rain stains and a damp band at the foot  0.625 .. 0.75 brick (running bond, mortar)
 *  0.75  .. 0.8125 window: white frame, dark glass, iron grill bars      0.8125 .. 0.875 wooden door (panels)
 *  0.875 .. 0.9375 painted steel / tin door (ribs)                       0.9375 .. 1   plain white
 * The vertex colour tints the tin / plaster / brick; windows and doors use white vertices (their colours are in the texture).
 */
const ATLAS = { tin: [0, 0.25], rust: [0.25, 0.5], plaster: [0.5, 0.625], brick: [0.625, 0.75], window: [0.75, 0.8125], wood: [0.8125, 0.875], steel: [0.875, 0.9375], plain: [0.9375, 1] } as const;
type Region = keyof typeof ATLAS;
function houseTexture(): THREE.CanvasTexture {
  const W = 2048, H = 512;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  let seed = 3;
  const rnd = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const X = (u: number): number => Math.round(u * W);
  // tin + rusty tin: ribs every 16 px (24 ribs = 6 m of wall)
  for (const [r, rust] of [[ATLAS.tin, false], [ATLAS.rust, true]] as [readonly number[], boolean][]) {
    for (let x = X(r[0]); x < X(r[1]); x++) {
      const v = 196 + 50 * Math.sin(((x - X(r[0])) / 21.3) * Math.PI * 2);
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(x, 0, 1, H);
    }
    for (let i = 0; i < 260; i++) { const v = 150 + rnd() * 90; g.fillStyle = `rgba(${v},${v},${v},0.25)`; g.fillRect(X(r[0]) + rnd() * (X(r[1]) - X(r[0])), rnd() * H, 2 + rnd() * 10, 1 + rnd() * 4); }
    // overlap seams every 128 px of height (sheets)
    g.fillStyle = 'rgba(60,60,60,0.35)';
    for (let y = 128; y < H; y += 128) g.fillRect(X(r[0]), y, X(r[1]) - X(r[0]), 2);
    if (rust) {
      for (let i = 0; i < 90; i++) {
        const x = X(r[0]) + rnd() * (X(r[1]) - X(r[0])), y = rnd() * H * 0.5, len = 40 + rnd() * 260, w = 4 + rnd() * 22;
        const gr = g.createLinearGradient(0, y, 0, y + len);
        gr.addColorStop(0, `rgba(${120 + rnd() * 40},${55 + rnd() * 20},25,0.75)`); gr.addColorStop(1, 'rgba(120,60,25,0)');
        g.fillStyle = gr; g.fillRect(x, y, w, len);
      }
    }
  }
  // plaster: off-white with dirt, rain streaks from the top, a damp darker band at the foot
  {
    const x0 = X(ATLAS.plaster[0]), x1 = X(ATLAS.plaster[1]);
    g.fillStyle = '#f2f0ea'; g.fillRect(x0, 0, x1 - x0, H);
    for (let i = 0; i < 2500; i++) { const v = 200 + rnd() * 55; g.fillStyle = `rgba(${v},${v},${v * 0.96},0.5)`; g.fillRect(x0 + rnd() * (x1 - x0), rnd() * H, 1 + rnd() * 3, 1 + rnd() * 3); }
    for (let i = 0; i < 70; i++) {
      const x = x0 + rnd() * (x1 - x0), len = 30 + rnd() * 240, w = 2 + rnd() * 9;
      const gr = g.createLinearGradient(0, H - 1, 0, H - 1 - len); // v = 1 is the TOP of the wall (see the wall uv)
      gr.addColorStop(0, `rgba(70,72,66,${0.18 + rnd() * 0.25})`); gr.addColorStop(1, 'rgba(70,72,66,0)');
      g.fillStyle = gr; g.fillRect(x, H - 1 - len, w, len);
    }
    const damp = g.createLinearGradient(0, 0, 0, 70);
    damp.addColorStop(0, 'rgba(80,78,64,0.45)'); damp.addColorStop(1, 'rgba(80,78,64,0)');
    g.fillStyle = damp; g.fillRect(x0, 0, x1 - x0, 70);
  }
  // brick: 32 x 12 px bricks, staggered, mortar lines, a little colour noise
  {
    const x0 = X(ATLAS.brick[0]), x1 = X(ATLAS.brick[1]);
    g.fillStyle = '#c9bfae'; g.fillRect(x0, 0, x1 - x0, H);
    for (let row = 0; row * 12 < H; row++) {
      for (let x = x0 - (row % 2) * 16; x < x1; x += 32) {
        const v = 0.85 + rnd() * 0.3;
        g.fillStyle = `rgb(${Math.round(176 * v)},${Math.round(96 * v)},${Math.round(70 * v)})`;
        g.fillRect(Math.max(x0, x + 1), row * 12 + 1, Math.min(30, x1 - x - 1), 10);
      }
    }
  }
  // window: frame, dark glass with a sky reflection, a sill, iron grill (5 vertical + 2 horizontal bars)
  {
    const x0 = X(ATLAS.window[0]), x1 = X(ATLAS.window[1]), w = x1 - x0;
    g.fillStyle = '#e9e6dc'; g.fillRect(x0, 0, w, H);
    const gr = g.createLinearGradient(0, 40, 0, H - 40);
    gr.addColorStop(0, '#5d7486'); gr.addColorStop(0.45, '#2b3843'); gr.addColorStop(1, '#1b2229');
    g.fillStyle = gr; g.fillRect(x0 + 14, 30, w - 28, H - 70);
    g.fillStyle = '#e9e6dc'; g.fillRect(x0 + w / 2 - 4, 30, 8, H - 70); // mullion
    g.fillStyle = '#2f5a3e';
    for (let i = 1; i <= 5; i++) g.fillRect(x0 + (i * w) / 6 - 3, 26, 6, H - 60);
    for (const y of [H * 0.35, H * 0.68]) g.fillRect(x0 + 10, y, w - 20, 6);
    g.fillStyle = '#bdb8ac'; g.fillRect(x0, 0, w, 26); // sill (v = 0 is the bottom)
  }
  // wooden door: frame, two-tone panels
  {
    const x0 = X(ATLAS.wood[0]), x1 = X(ATLAS.wood[1]), w = x1 - x0;
    g.fillStyle = '#4a2f1d'; g.fillRect(x0, 0, w, H);
    g.fillStyle = '#7a4f2e'; g.fillRect(x0 + 10, 6, w - 20, H - 16);
    g.fillStyle = '#5c3a22';
    for (const [y, h] of [[30, 180], [240, 120], [390, 100]]) { g.fillRect(x0 + 22, y, w / 2 - 30, h); g.fillRect(x0 + w / 2 + 8, y, w / 2 - 30, h); }
    g.fillStyle = '#c9a548'; g.fillRect(x0 + w / 2 - 4, 230, 8, 18); // latch
  }
  // steel door: painted blue-green ribs
  {
    const x0 = X(ATLAS.steel[0]), x1 = X(ATLAS.steel[1]);
    for (let x = x0; x < x1; x++) { const v = 0.82 + 0.18 * Math.sin(((x - x0) / 12) * Math.PI * 2); g.fillStyle = `rgb(${Math.round(60 * v)},${Math.round(110 * v)},${Math.round(118 * v)})`; g.fillRect(x, 0, 1, H); }
    g.fillStyle = 'rgba(30,30,30,0.6)'; g.fillRect(x0, 0, x1 - x0, 6); g.fillRect(x0, H - 6, x1 - x0, 6);
  }
  g.fillStyle = '#ffffff'; g.fillRect(X(ATLAS.plain[0]), 0, X(ATLAS.plain[1]) - X(ATLAS.plain[0]), H);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** UVs of a quad a b c d (bottom-left, bottom-right, top-right, top-left) in an atlas region: `span` = how much of the region's width (0..1). */
function ruv(r: Region, span = 1, v0 = 0, v1 = 1): number[] {
  const [a, b] = ATLAS[r], pad = 0.004, u0 = a + pad, u1 = u0 + (b - a - 2 * pad) * Math.min(1, span);
  return [u0, v0, u1, v0, u1, v1, u0, v1];
}

const TIN = [0x8f9396, 0x7f8487, 0x9a9c9a, 0x6f7476, 0x8a8478].map((h) => new THREE.Color(h));
const RED_TIN = [0x8e3d30, 0x9b4a36, 0x7d3a2e].map((h) => new THREE.Color(h));
const WALL_TIN = [0x8b9091, 0x7d8a8f, 0x96938a].map((h) => new THREE.Color(h));
const WALL_PLASTER = [0xd9d2c2, 0xcfc7b4, 0xc9d2c0, 0xe3cfae, 0xd8c3b4, 0xbfc6cc].map((h) => new THREE.Color(h));
const WALL_BRICK = [0xa0624a, 0x9a5a44].map((h) => new THREE.Color(h));
const ROOF_SLAB = [0xa9a59c, 0x9c988f, 0xb4afa5].map((h) => new THREE.Color(h));
const DARK = new THREE.Color(0x2a2522);
const CEMENT = new THREE.Color(0x9d9a92);
const MUD = new THREE.Color(0x7a5c43);
const WOOD = new THREE.Color(0x5a4030);
const TANK = new THREE.Color(0x1d1f21);
const RAIL = new THREE.Color(0x3d6b8a);

class Mesher {
  p: number[] = [];
  n: number[] = [];
  c: number[] = [];
  uv: number[] = [];
  /** quad a b c d (counter-clockwise seen from outside), flat normal, uv per corner. */
  quad(a: number[], b: number[], c: number[], d: number[], col: THREE.Color, uvs: number[]): void {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    for (const [q, k] of [[a, 0], [b, 1], [c, 2], [a, 0], [c, 2], [d, 3]] as [number[], number][]) {
      this.p.push(q[0], q[1], q[2]);
      this.n.push(nx, ny, nz);
      this.c.push(col.r, col.g, col.b);
      this.uv.push(uvs[k * 2], uvs[k * 2 + 1]);
    }
  }
  /** Same as quad, but the winding is turned so the face looks along `n` (x, y, z). */
  quadN(a: number[], b: number[], c: number[], d: number[], col: THREE.Color, uvs: number[], n: number[]): void {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (nx * n[0] + ny * n[1] + nz * n[2] >= 0) this.quad(a, b, c, d, col, uvs);
    else this.quad(b, a, d, c, col, uvs);
  }
  tri(a: number[], b: number[], c: number[], col: THREE.Color, uvs: number[]): void {
    this.quad(a, b, c, c, col, [...uvs, uvs[4], uvs[5]]);
  }
  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.computeBoundingSphere();
    return g;
  }
}

const PLAIN = ruv('plain');
/** House tiles (m) and the distance (m) inside which the houses get their full detail (windows, grills, sunshades, tanks ...). */
const TILE = 256;
const NEAR_HOUSES = 420;
interface HouseTile { cx: number; cz: number; ids: number[]; far: THREE.Mesh | null; near: THREE.Mesh | null }
/** Swallows the geometry: used to get the house sizes for the colliders without building meshes. */
class NullMesher { quad(): void {} quadN(): void {} tri(): void {} }
const WHITE = new THREE.Color(0xffffff);

export class LandLayer {
  readonly group = new THREE.Group();
  private readonly mats: THREE.Material[] = [];
  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly texs: THREE.Texture[] = [];
  private readonly bodies: RAPIER.RigidBody[] = [];
  private readonly boxes: { x0: number; z0: number; x1: number; z1: number }[] = [];
  private readonly tiles = new Map<string, HouseTile>();
  private houseMat: THREE.MeshLambertMaterial | null = null;

  constructor(
    private readonly root: THREE.Object3D,
    private readonly physics: PhysicsWorld,
    private readonly origin: { x: number; z: number },
    private readonly ground: (x: number, z: number) => number,
  ) {
    this.group.name = 'bogura-land';
    root.add(this.group);
    for (const p of landPatches()) this.boxes.push({ x0: p.x0, z0: p.z0, x1: p.x0 + p.nx * p.cell, z1: p.z0 + p.nz * p.cell });
  }

  private built = false;
  private building = false;
  /** Built the first time the camera comes near: the ground there must include the raised roads (RoadLift rasters) first. */
  private build(): void {
    this.building = true;
    void Promise.all(this.boxes.map((b) => ensureRoadLift(b.x0 - 50, b.z0 - 50, b.x1 + 50, b.z1 + 50))).then(() => {
      // Roktim 2026-12-05: the extra colour layer over the terrain is removed (no ground drape); houses stay.
      if (GROUND_DRAPE) for (const p of landPatches()) this.buildGround(p);
      if (LAND_HOUSES.length) this.buildHouses();
      this.built = true;
    });
  }

  private buildGround(P: LandPatch): void {
    const W = P.nx * P.cell, D = P.nz * P.cell;
    const nx = Math.ceil(W / GRID) + 1, nz = Math.ceil(D / GRID) + 1;
    const pos = new Float32Array(nx * nz * 3);
    const fade = new Float32Array(nx * nz);
    const uv = new Float32Array(nx * nz * 2);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const lx = Math.min(W, i * GRID), lz = Math.min(D, j * GRID);
      const x = P.x0 + lx, z = P.z0 + lz;
      const k = j * nx + i;
      pos[k * 3] = x; pos[k * 3 + 1] = this.ground(x, z) + LIFT; pos[k * 3 + 2] = z;
      const e = Math.min(lx, lz, W - lx, D - lz);
      // the road embankments keep the terrain's own bank texture (the overlay would also z-fight on their steep sides)
      const rl = roadLiftAt(x, z);
      fade[k] = Math.min(1, e / RIM) * (rl > 0.15 ? 0 : 1);
      uv[k * 2] = lx; uv[k * 2 + 1] = lz;
    }
    const idx: number[] = [];
    for (let j = 0; j + 1 < nz; j++) for (let i = 0; i + 1 < nx; i++) {
      const a = j * nx + i;
      idx.push(a, a + nx, a + 1, a + 1, a + nx, a + nx + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('landFade', new THREE.BufferAttribute(fade, 1));
    g.setIndex(idx);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    const tex = new THREE.DataTexture(P.cls, P.nx, P.nz, THREE.RedFormat, THREE.UnsignedByteType);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    const mat = new THREE.MeshLambertMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.landCls = { value: tex };
      sh.uniforms.landSize = { value: new THREE.Vector2(W, D) };
      sh.vertexShader = VERT_HEAD + sh.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\n  vLandFade = landFade;\n  vLandM = uv;');
      sh.fragmentShader = FRAG_HEAD + sh.fragmentShader.replace('#include <map_fragment>', FRAG_MAIN);
    };
    mat.customProgramCacheKey = () => 'bogura-land-ground';
    const mesh = new THREE.Mesh(g, mat);
    mesh.name = `land-${P.id}`;
    mesh.receiveShadow = true;
    mesh.renderOrder = -1;
    mesh.matrixAutoUpdate = false;
    this.group.add(mesh);
    this.geos.push(g);
    this.mats.push(mat);
    this.texs.push(tex);
  }

  /** The houses: colliders for all at once; the meshes per 256 m tile, a light FAR version within SHOW and the full DETAIL version near the camera. */
  private buildHouses(): void {
    const R = this.physics.RAPIER;
    const world = this.physics.world;
    const o = this.origin;
    const body = world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(-o.x, 0, -o.z));
    this.bodies.push(body);
    const sink = new NullMesher();
    const stations = stationList();
    LAND_HOUSES.forEach((q, i) => {
      // no house on the railway: keep the track + its slopes clear (6 m from the centre line plus the house's half size)
      const rd = railDistance(q.x, q.z);
      if (rd < 6 + Math.hypot(q.L, q.D) / 2) return;
      // and none on a station's platforms / buildings (rail-kit stations reach ~40 m from the track, 300 m long at most)
      if (rd < 45 && stations.some((st) => Math.hypot(st.x - q.x, st.z - q.z) < 175)) return;
      const r = this.emitHouse(sink as unknown as Mesher, q, i, false);
      const hh = (r.roofTop - r.base) / 2;
      const a = -Math.atan2(q.s, q.c); // three.js y rotation that turns local +x onto the house's long axis
      world.createCollider(
        R.ColliderDesc.cuboid(r.hl, hh, r.hd).setTranslation(q.x, r.base + hh, q.z).setRotation({ x: 0, y: Math.sin(a / 2), z: 0, w: Math.cos(a / 2) }).setFriction(0.7),
        body,
      );
      const k = `${Math.floor(q.x / TILE)},${Math.floor(q.z / TILE)}`;
      let t = this.tiles.get(k);
      if (!t) { t = { cx: (Math.floor(q.x / TILE) + 0.5) * TILE, cz: (Math.floor(q.z / TILE) + 0.5) * TILE, ids: [], far: null, near: null }; this.tiles.set(k, t); }
      t.ids.push(i);
    });
    const tex = houseTexture();
    this.houseMat = new THREE.MeshLambertMaterial({ vertexColors: true, map: tex });
    this.mats.push(this.houseMat);
    this.texs.push(tex);
  }

  private tileMesh(t: HouseTile, detail: boolean): THREE.Mesh {
    const M = new Mesher();
    for (const i of t.ids) this.emitHouse(M, LAND_HOUSES[i], i, detail);
    const g = M.geometry();
    const mesh = new THREE.Mesh(g, this.houseMat!);
    mesh.name = detail ? 'land-houses' : 'land-houses-far';
    mesh.castShadow = detail;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    this.group.add(mesh);
    this.geos.push(g);
    return mesh;
  }

  private emitHouse(M: Mesher, q: LandHouse, i: number, detail: boolean): { base: number; roofTop: number; hl: number; hd: number } {
    let seed = ((i * 2654435761) % 2147483646) + 1;
    const rnd = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const pick = <T>(a: T[]): T => a[Math.floor(rnd() * a.length) % a.length];
    const kind = q.kind;
    const pucca = kind === 1 || kind === 2;
    const floors = kind === 2 ? 2 : 1;
    const wallH = pucca ? 3.1 * floors : 2.5 + rnd() * 0.4;
    // ground under the footprint: the plinth stands on the highest corner, the walls reach down to the lowest
    let gmin = 1e9, gmax = -1e9;
    for (const [u, t] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0]]) {
      const h = this.ground(q.x + (u * q.L * q.c) / 2 - (t * q.D * q.s) / 2, q.z + (u * q.L * q.s) / 2 + (t * q.D * q.c) / 2);
      gmin = Math.min(gmin, h); gmax = Math.max(gmax, h);
    }
    const base = gmin - 0.2;
    const floorY = gmax + (pucca ? 0.45 : 0.3);
    const top = floorY + wallH;
    // shrink a little: the roof overhang of the photo
    const hl = Math.max(1.4, q.L / 2 - (pucca ? 0.15 : 0.35)), hd = Math.max(1.4, q.D / 2 - (pucca ? 0.15 : 0.35));
    const wall = pucca ? (rnd() < 0.15 ? pick(WALL_BRICK) : pick(WALL_PLASTER)) : rnd() < 0.55 ? pick(WALL_TIN) : rnd() < 0.6 ? pick(WALL_PLASTER) : pick(WALL_BRICK);
    const tinWalls = !pucca && WALL_TIN.includes(wall);
    const roofPick = kind === 3 ? pick(RED_TIN) : pick(TIN);
    const rustyRoof = kind !== 3 && rnd() < 0.45;
    const rustyWall = rnd() < 0.4;
    let roofTop = top;
    const P = (u: number, t: number, y: number): number[] => [q.x + u * q.c - t * q.s, y, q.z + u * q.s + t * q.c];
    const Nw = (nu: number, nt: number, ny = 0): number[] => [nu * q.c - nt * q.s, ny, nu * q.s + nt * q.c];
    const UP = [0, 1, 0], DOWN = [0, -1, 0];
    /** An axis-aligned (house frame) box without a bottom. */
    const box = (u0: number, u1: number, t0: number, t1: number, y0: number, y1: number, col: THREE.Color, uv = PLAIN): void => {
      const cs = [[u0, t0], [u1, t0], [u1, t1], [u0, t1]];
      for (let k = 0; k < 4; k++) {
        const [a0, b0] = cs[k], [a1, b1] = cs[(k + 1) % 4];
        const nu = Math.sign(a0 + a1 - u0 - u1) * (a0 === a1 ? 1 : 0), nt = Math.sign(b0 + b1 - t0 - t1) * (b0 === b1 ? 1 : 0);
        M.quadN(P(a1, b1, y0), P(a0, b0, y0), P(a0, b0, y1), P(a1, b1, y1), col, uv, Nw(nu, nt));
      }
      M.quadN(P(u0, t1, y1), P(u1, t1, y1), P(u1, t0, y1), P(u0, t0, y1), col, uv, UP);
    };
    // the 4 faces of the walls: start corner, end corner, outward normal (house frame), length
    const C = [[-hl, -hd], [hl, -hd], [hl, hd], [-hl, hd]];
    const faces = C.map((c0, k) => {
      const c1 = C[(k + 1) % 4], len = Math.hypot(c1[0] - c0[0], c1[1] - c0[1]);
      const nu = c0[1] === c1[1] ? 0 : Math.sign(c0[0]), nt = c0[0] === c1[0] ? 0 : Math.sign(c0[1]);
      return { c0, c1, len, nu, nt };
    });
    /** A point on face f, `s` metres from its start corner, at height y, `o` metres out from the wall. */
    const F = (f: (typeof faces)[number], sx: number, y: number, o = 0): number[] =>
      P(f.c0[0] + ((f.c1[0] - f.c0[0]) * sx) / f.len + f.nu * o, f.c0[1] + ((f.c1[1] - f.c0[1]) * sx) / f.len + f.nt * o, y);
    /** A flat panel on face f (window, door) from s0 to s1, y0 to y1, `o` out from the wall. */
    const panel = (f: (typeof faces)[number], s0: number, s1: number, y0: number, y1: number, o: number, col: THREE.Color, uv: number[]): void =>
      M.quadN(F(f, s1, y0, o), F(f, s0, y0, o), F(f, s0, y1, o), F(f, s1, y1, o), col, uv, Nw(f.nu, f.nt));
    /** A slab sticking out of face f (sunshade / chhaja, balcony floor, step): from s0 to s1, top at y, `depth` out, `th` thick. */
    const ledge = (f: (typeof faces)[number], s0: number, s1: number, y: number, depth: number, th: number, col: THREE.Color): void => {
      M.quadN(F(f, s0, y, 0), F(f, s1, y, 0), F(f, s1, y, depth), F(f, s0, y, depth), col, PLAIN, UP);
      M.quadN(F(f, s0, y - th, depth), F(f, s1, y - th, depth), F(f, s1, y, depth), F(f, s0, y, depth), col, PLAIN, Nw(f.nu, f.nt));
      M.quadN(F(f, s0, y - th, 0), F(f, s1, y - th, 0), F(f, s1, y - th, depth), F(f, s0, y - th, depth), col, PLAIN, DOWN);
      for (const [sa, sg] of [[s0, -1], [s1, 1]] as [number, number][]) {
        const dir = [((f.c1[0] - f.c0[0]) / f.len) * sg, ((f.c1[1] - f.c0[1]) / f.len) * sg];
        M.quadN(F(f, sa, y - th, 0), F(f, sa, y - th, depth), F(f, sa, y, depth), F(f, sa, y, 0), col, PLAIN, Nw(dir[0], dir[1]));
      }
    };
    const shade = (c: THREE.Color, k: number): THREE.Color => c.clone().multiplyScalar(k);

    if (pucca) {
      // ---- PUCCA (brick + plaster) house: cement plinth, stained plaster or bare brick walls, framed windows with iron grills and a sunshade
      // (chhaja) over each, a floor band between the floors, a wooden or steel door with a step, parapet with coping, often a black water tank,
      // and on 2-floor houses a stair room (mumty) and sometimes a front balcony.
      const brick = wall === WALL_BRICK[0] || wall === WALL_BRICK[1];
      const wallCol = brick ? WHITE : wall;
      const wreg: Region = brick ? 'brick' : 'plaster';
      if (!detail) {
        // far: just the block with its parapet and the roof slab
        for (const f of faces) M.quadN(F(f, f.len, base), F(f, 0, base), F(f, 0, top + 0.9), F(f, f.len, top + 0.9), wallCol, ruv(wreg, f.len / (brick ? 5 : 8)), Nw(f.nu, f.nt));
        M.quad(P(-hl, hd, top + 0.15), P(hl, hd, top + 0.15), P(hl, -hd, top + 0.15), P(-hl, -hd, top + 0.15), ROOF_SLAB[0], PLAIN);
        return { base, roofTop: top + 0.9, hl, hd };
      }
      box(-hl - 0.06, hl + 0.06, -hd - 0.06, hd + 0.06, base, floorY, CEMENT);
      for (const f of faces) M.quadN(F(f, f.len, floorY), F(f, 0, floorY), F(f, 0, top), F(f, f.len, top), wallCol, ruv(wreg, f.len / (brick ? 5 : 8)), Nw(f.nu, f.nt));
      const front = faces[2], frontS = front.len;
      const doorS = frontS * (0.3 + rnd() * 0.4);
      const doorReg: Region = rnd() < 0.55 ? 'wood' : 'steel';
      for (let fl = 0; fl < floors; fl++) {
        const y0 = floorY + fl * 3.1;
        if (fl > 0) for (const f of faces) ledge(f, -0.08, f.len + 0.08, y0 + 0.05, 0.07, 0.2, shade(wallCol, 0.86)); // floor band
        for (const f of faces) {
          const n = Math.floor((f.len - 0.8) / 2.6);
          for (let i = 0; i < n; i++) {
            const sc = ((i + 0.5) * f.len) / n;
            if (fl === 0 && f === front && Math.abs(sc - doorS) < 1.3) continue;
            const ww = f.len < 4 ? 0.8 : 1.1, wy0 = y0 + 0.85, wy1 = y0 + 2.15;
            panel(f, sc - ww / 2, sc + ww / 2, wy0, wy1, 0.03, WHITE, ruv('window'));
            ledge(f, sc - ww / 2 - 0.2, sc + ww / 2 + 0.2, wy1 + 0.22, 0.45, 0.07, shade(wallCol, 0.92)); // chhaja
          }
        }
      }
      // door + frame + step
      panel(front, doorS - 0.55, doorS + 0.55, floorY, floorY + 2.1, 0.035, WHITE, ruv(doorReg));
      ledge(front, doorS - 0.75, doorS + 0.75, floorY + 2.32, 0.6, 0.08, shade(wallCol, 0.9));
      ledge(front, doorS - 0.8, doorS + 0.8, floorY - 0.05, 0.45, floorY - 0.05 - base, CEMENT);
      // roof slab, parapet with a coping on top
      const slab = pick(ROOF_SLAB);
      M.quad(P(-hl, hd, top + 0.15), P(hl, hd, top + 0.15), P(hl, -hd, top + 0.15), P(-hl, -hd, top + 0.15), slab, PLAIN);
      const ph = 0.9, pt = 0.12;
      for (const f of faces) {
        M.quadN(F(f, f.len, top), F(f, 0, top), F(f, 0, top + ph), F(f, f.len, top + ph), wallCol, ruv(wreg, f.len / 8, 0.75, 1), Nw(f.nu, f.nt));
        M.quadN(F(f, 0, top, -pt), F(f, f.len, top, -pt), F(f, f.len, top + ph, -pt), F(f, 0, top + ph, -pt), shade(wallCol, 0.8), PLAIN, Nw(-f.nu, -f.nt));
        ledge(f, -0.05, f.len + 0.05, top + ph + 0.07, 0.05, 0.07, CEMENT); // coping
      }
      M.quad(P(-hl, hd, top + ph + 0.07), P(hl, hd, top + ph + 0.07), P(hl, hd - pt, top + ph + 0.07), P(-hl, hd - pt, top + ph + 0.07), CEMENT, PLAIN);
      roofTop = top + ph;
      // stair room (mumty) on a corner of the roof
      if (floors === 2 && hl > 3 && hd > 2.5) {
        const mu = -hl + 0.3, md = -hd + 0.3;
        box(mu, mu + 2.6, md, md + 2.9, top + 0.15, top + 2.6, wallCol, ruv(wreg, 0.3));
        box(mu - 0.2, mu + 2.8, md - 0.2, md + 3.1, top + 2.6, top + 2.72, slab);
        M.quadN(P(mu + 2.61, md + 0.9, top + 0.2), P(mu + 2.61, md + 1.9, top + 0.2), P(mu + 2.61, md + 1.9, top + 2.2), P(mu + 2.61, md + 0.9, top + 2.2), WHITE, ruv('steel'), Nw(1, 0));
        roofTop = top + 2.72;
      }
      // black plastic water tank on legs
      if (rnd() < 0.6) {
        const tu = hl - 1.3, tt = -hd + 1.3, tr = 0.6, ty0 = top + 0.15 + 0.5, ty1 = ty0 + 1.3;
        box(tu - 0.7, tu + 0.7, tt - 0.7, tt + 0.7, top + 0.15, ty0, CEMENT);
        for (let k = 0; k < 8; k++) {
          const a0 = (k / 8) * Math.PI * 2, a1 = ((k + 1) / 8) * Math.PI * 2, am = (a0 + a1) / 2;
          M.quadN(P(tu + tr * Math.cos(a0), tt + tr * Math.sin(a0), ty0), P(tu + tr * Math.cos(a1), tt + tr * Math.sin(a1), ty0), P(tu + tr * Math.cos(a1), tt + tr * Math.sin(a1), ty1), P(tu + tr * Math.cos(a0), tt + tr * Math.sin(a0), ty1), TANK, PLAIN, Nw(Math.cos(am), Math.sin(am)));
          M.quadN(P(tu, tt, ty1 + 0.15), P(tu + tr * Math.cos(a0), tt + tr * Math.sin(a0), ty1), P(tu + tr * Math.cos(a1), tt + tr * Math.sin(a1), ty1), P(tu, tt, ty1 + 0.15), TANK, PLAIN, UP);
        }
      }
      // front balcony on the first floor (2-floor houses): slab + low wall with a coloured rail
      if (floors === 2 && rnd() < 0.55 && frontS > 5) {
        const b0 = frontS * 0.2, b1 = frontS * 0.8, by = floorY + 3.15;
        ledge(front, b0, b1, by, 1.1, 0.14, shade(wallCol, 0.9));
        M.quadN(F(front, b1, by, 1.1), F(front, b0, by, 1.1), F(front, b0, by + 0.95, 1.1), F(front, b1, by + 0.95, 1.1), wallCol, ruv(wreg, 0.4, 0, 0.3), Nw(front.nu, front.nt));
        ledge(front, b0 - 0.02, b1 + 0.02, by + 1.0, 1.14, 0.06, RAIL);
      }
    } else {
      // ---- TIN house (tiner ghor): brick / mud plinth, corrugated tin walls (some rusty) on a wooden frame, gable roof with ridge cap and
      // eaves, a tin or wooden door, small windows with wooden shutters
      const rusty = rustyWall;
      const wreg: Region = tinWalls ? (rusty ? 'rust' : 'tin') : wall === WALL_BRICK[0] || wall === WALL_BRICK[1] ? 'brick' : 'plaster';
      const wallCol = wreg === 'brick' ? WHITE : wall;
      if (!detail) {
        for (const f of faces) M.quadN(F(f, f.len, base), F(f, 0, base), F(f, 0, top), F(f, f.len, top), wallCol, ruv(wreg, f.len / 6), Nw(f.nu, f.nt));
        const rise = Math.min(1.6, 0.35 * hd + 0.4), el = hl + 0.45, ed = hd + 0.45, ey = top - 0.15, ry = top + rise, ru = ruv(rustyRoof ? 'rust' : 'tin', el / 3);
        M.quad(P(-el, ed, ey), P(el, ed, ey), P(el, 0, ry), P(-el, 0, ry), roofPick, ru);
        M.quad(P(el, -ed, ey), P(-el, -ed, ey), P(-el, 0, ry), P(el, 0, ry), roofPick, ru);
        M.tri(P(hl, hd, top), P(hl, -hd, top), P(hl, 0, ry - 0.05), wallCol, ruv(wreg, 0.5));
        M.tri(P(-hl, -hd, top), P(-hl, hd, top), P(-hl, 0, ry - 0.05), wallCol, ruv(wreg, 0.5));
        return { base, roofTop: ry, hl, hd };
      }
      box(-hl - 0.08, hl + 0.08, -hd - 0.08, hd + 0.08, base, floorY, MUD);
      for (const f of faces) M.quadN(F(f, f.len, floorY), F(f, 0, floorY), F(f, 0, top), F(f, f.len, top), wallCol, ruv(wreg, f.len / 6), Nw(f.nu, f.nt));
      for (const [cu, ct] of C) box(cu - 0.07 * Math.sign(cu), cu + 0.05 * Math.sign(cu), ct - 0.07 * Math.sign(ct), ct + 0.05 * Math.sign(ct), floorY, top, WOOD); // corner posts
      const front = faces[2], doorS = front.len * (0.3 + rnd() * 0.4);
      panel(front, doorS - 0.45, doorS + 0.45, floorY, floorY + 1.95, 0.03, WHITE, ruv(rnd() < 0.5 ? 'wood' : 'steel'));
      for (const f of faces) {
        if (f.len < 3.5) continue;
        const sc = f === front ? (doorS > f.len / 2 ? doorS - 1.6 : doorS + 1.6) : f.len / 2;
        if (sc < 0.7 || sc > f.len - 0.7) continue;
        panel(f, sc - 0.4, sc + 0.4, floorY + 0.95, floorY + 1.75, 0.03, WHITE, ruv('window'));
        panel(f, sc - 0.85, sc - 0.42, floorY + 0.95, floorY + 1.75, 0.05, WHITE, ruv('wood', 0.5)); // open wooden shutter
      }
      const roof = roofPick;
      const rreg: Region = rustyRoof ? 'rust' : 'tin';
      const rise = Math.min(1.6, 0.35 * hd + 0.4);
      const oh = 0.45, el = hl + oh, ed = hd + oh, ey = top - 0.15;
      const ry = top + rise;
      const ru = ruv(rreg, el / 3);
      M.quad(P(-el, ed, ey), P(el, ed, ey), P(el, 0, ry), P(-el, 0, ry), roof, ru);
      M.quad(P(el, -ed, ey), P(-el, -ed, ey), P(-el, 0, ry), P(el, 0, ry), roof, ru);
      M.quad(P(el, ed, ey - 0.03), P(-el, ed, ey - 0.03), P(-el, 0, ry - 0.03), P(el, 0, ry - 0.03), DARK, PLAIN);
      M.quad(P(-el, -ed, ey - 0.03), P(el, -ed, ey - 0.03), P(el, 0, ry - 0.03), P(-el, 0, ry - 0.03), DARK, PLAIN);
      box(-el, el, -0.12, 0.12, ry - 0.06, ry + 0.06, shade(roof, 0.8)); // ridge cap
      for (const sg of [1, -1]) box(-el, el, sg * ed - 0.04, sg * ed + 0.04, ey - 0.12, ey + 0.02, WOOD); // fascia boards
      M.tri(P(hl, hd, top), P(hl, -hd, top), P(hl, 0, ry - 0.05), wallCol, ruv(wreg, 0.5));
      M.tri(P(-hl, -hd, top), P(-hl, hd, top), P(-hl, 0, ry - 0.05), wallCol, ruv(wreg, 0.5));
      roofTop = ry;
    }
    return { base, roofTop, hl, hd };
  }

  /** Hides the land far from the camera (absolute world x, z). */
  update(x: number, z: number): void {
    let near = false;
    for (const b of this.boxes) {
      const dx = Math.max(b.x0 - x, 0, x - b.x1), dz = Math.max(b.z0 - z, 0, z - b.z1);
      if (Math.hypot(dx, dz) < SHOW) near = true;
    }
    this.group.visible = near;
    if (near && !this.built && !this.building) this.build();
    if (!this.built || !near) return;
    // house tiles: FAR meshes within SHOW, DETAIL meshes near; a few tiles built per frame so nothing stalls
    let budget = 2;
    for (const t of this.tiles.values()) {
      const d = Math.hypot(t.cx - x, t.cz - z);
      const wantNear = d < NEAR_HOUSES + (t.near?.visible ? 80 : 0);
      const wantFar = d < SHOW;
      if (wantNear && !t.near && budget > 0) { t.near = this.tileMesh(t, true); budget--; }
      if (wantFar && !t.far && !wantNear && budget > 0) { t.far = this.tileMesh(t, false); budget--; }
      if (t.near) t.near.visible = wantNear;
      if (t.far) t.far.visible = wantFar && !(wantNear && t.near);
      // free the detail far away (memory)
      if (t.near && d > NEAR_HOUSES + 400) { this.group.remove(t.near); t.near.geometry.dispose(); this.geos.splice(this.geos.indexOf(t.near.geometry), 1); t.near = null; }
    }
  }

  dispose(): void {
    this.root.remove(this.group);
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    for (const t of this.texs) t.dispose();
    for (const b of this.bodies) this.physics.world.removeRigidBody(b);
  }
}

export type { LandHouse };
