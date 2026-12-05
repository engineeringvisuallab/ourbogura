import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';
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

function houseTexture(): THREE.CanvasTexture {
  // atlas: u 0..0.5 corrugated tin (ribs along v), u 0.5..1 plain rough plaster
  const W = 256, H = 128;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  for (let x = 0; x < W / 2; x++) {
    const v = 200 + 45 * Math.sin((x / 8) * Math.PI * 2);
    g.fillStyle = `rgb(${v},${v},${v})`;
    g.fillRect(x, 0, 1, H);
  }
  g.fillStyle = '#ffffff';
  g.fillRect(W / 2, 0, W / 2, H);
  let seed = 3;
  const rnd = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 1500; i++) {
    const v = 180 + rnd() * 75;
    g.fillStyle = `rgba(${v},${v},${v * 0.95},0.5)`;
    g.fillRect(rnd() * W, rnd() * H, 1 + rnd() * 3, 1 + rnd() * 3);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const TIN = [0x8f9396, 0x7f8487, 0x9a9c9a, 0x6f7476, 0x8a8478].map((h) => new THREE.Color(h));
const RED_TIN = [0x8e3d30, 0x9b4a36, 0x7d3a2e].map((h) => new THREE.Color(h));
const WALL_TIN = [0x8b9091, 0x7d8a8f, 0x96938a].map((h) => new THREE.Color(h));
const WALL_PLASTER = [0xd9d2c2, 0xcfc7b4, 0xc9d2c0, 0xe3cfae, 0xd8c3b4, 0xbfc6cc].map((h) => new THREE.Color(h));
const WALL_BRICK = [0xa0624a, 0x9a5a44].map((h) => new THREE.Color(h));
const ROOF_SLAB = [0xa9a59c, 0x9c988f, 0xb4afa5].map((h) => new THREE.Color(h));
const DARK = new THREE.Color(0x2a2522);
const WINDOW = new THREE.Color(0x3a4650);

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

const PLAIN = [0.55, 0.1, 0.95, 0.1, 0.95, 0.9, 0.55, 0.9];

export class LandLayer {
  readonly group = new THREE.Group();
  private readonly mats: THREE.Material[] = [];
  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly texs: THREE.Texture[] = [];
  private readonly bodies: RAPIER.RigidBody[] = [];
  private readonly boxes: { x0: number; z0: number; x1: number; z1: number }[] = [];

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

  private buildHouses(): void {
    const M = new Mesher();
    const R = this.physics.RAPIER;
    const world = this.physics.world;
    const o = this.origin;
    const body = world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(-o.x, 0, -o.z));
    this.bodies.push(body);
    let seed = 77;
    const rnd = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const pick = <T>(a: T[]): T => a[Math.floor(rnd() * a.length) % a.length];
    for (const q of LAND_HOUSES) {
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
      const P = (u: number, t: number, y: number): number[] => [q.x + u * q.c - t * q.s, y, q.z + u * q.s + t * q.c];
      const wall = pucca ? (rnd() < 0.15 ? pick(WALL_BRICK) : pick(WALL_PLASTER)) : rnd() < 0.55 ? pick(WALL_TIN) : rnd() < 0.6 ? pick(WALL_PLASTER) : pick(WALL_BRICK);
      const wallUv = pucca || wall !== WALL_TIN[0] ? PLAIN : [0, 0, 0.5, 0, 0.5, 1, 0, 1];
      const tinWalls = !pucca && WALL_TIN.includes(wall);
      const wu = tinWalls ? [0, 0, 0.5 * hl, 0, 0.5 * hl, 1, 0, 1] : wallUv;
      // 4 walls (outward normals: corners counter-clockwise seen from outside)
      const C = [[-hl, -hd], [hl, -hd], [hl, hd], [-hl, hd]];
      for (let k = 0; k < 4; k++) {
        const [u0, t0] = C[k], [u1, t1] = C[(k + 1) % 4];
        M.quad(P(u1, t1, base), P(u0, t0, base), P(u0, t0, top), P(u1, t1, top), wall, wu);
      }
      // door + windows on the long sides (t = +hd and -hd faces), a little proud of the wall
      for (const side of [1, -1]) {
        const t = side * (hd + 0.03);
        const doorU = (rnd() - 0.5) * hl;
        const dy0 = floorY, dy1 = floorY + 2.05;
        const a = P(doorU - 0.5 * side, t, dy0), b = P(doorU + 0.5 * side, t, dy0), c = P(doorU + 0.5 * side, t, dy1), d = P(doorU - 0.5 * side, t, dy1);
        if (side === 1 || rnd() < 0.4) M.quad(b, a, d, c, DARK, PLAIN);
        for (let f = 0; f < floors; f++) {
          const wy = floorY + 0.9 + f * 3.1;
          for (const wuu of [-hl * 0.6, hl * 0.6]) {
            if (Math.abs(wuu - doorU) < 1.3 || hl < 2.2) continue;
            const a2 = P(wuu - 0.45 * side, t, wy), b2 = P(wuu + 0.45 * side, t, wy), c2 = P(wuu + 0.45 * side, t, wy + 1.0), d2 = P(wuu - 0.45 * side, t, wy + 1.0);
            M.quad(b2, a2, d2, c2, WINDOW, PLAIN);
          }
        }
      }
      let roofTop = top;
      if (pucca) {
        // flat slab + parapet
        const slab = pick(ROOF_SLAB);
        M.quad(P(-hl, hd, top + 0.15), P(hl, hd, top + 0.15), P(hl, -hd, top + 0.15), P(-hl, -hd, top + 0.15), slab, PLAIN);
        const ph = 0.9, pt = 0.12;
        for (let k = 0; k < 4; k++) {
          const [u0, t0] = C[k], [u1, t1] = C[(k + 1) % 4];
          M.quad(P(u1, t1, top), P(u0, t0, top), P(u0, t0, top + ph), P(u1, t1, top + ph), wall, PLAIN);
          // inner face
          const s0 = [u0 - Math.sign(u0) * pt, t0 - Math.sign(t0) * pt], s1 = [u1 - Math.sign(u1) * pt, t1 - Math.sign(t1) * pt];
          M.quad(P(s0[0], s0[1], top), P(s1[0], s1[1], top), P(s1[0], s1[1], top + ph), P(s0[0], s0[1], top + ph), wall, PLAIN);
          M.quad(P(u0, t0, top + ph), P(s0[0], s0[1], top + ph), P(s1[0], s1[1], top + ph), P(u1, t1, top + ph), slab, PLAIN);
        }
        roofTop = top + ph;
      } else {
        // gable tin roof, ridge along the long side (u), eaves overhang 0.35 m
        const roof = kind === 3 ? pick(RED_TIN) : pick(TIN);
        const rise = Math.min(1.6, 0.35 * hd + 0.4);
        const oh = 0.35, el = hl + oh, ed = hd + oh, ey = top - 0.12;
        const ry = top + rise;
        const ru = [0, 0, 0.5 * (el / 1.5), 0, 0.5 * (el / 1.5), 1, 0, 1];
        M.quad(P(-el, ed, ey), P(el, ed, ey), P(el, 0, ry), P(-el, 0, ry), roof, ru);
        M.quad(P(el, -ed, ey), P(-el, -ed, ey), P(-el, 0, ry), P(el, 0, ry), roof, ru);
        // undersides (seen from below the eaves)
        M.quad(P(el, ed, ey - 0.03), P(-el, ed, ey - 0.03), P(-el, 0, ry - 0.03), P(el, 0, ry - 0.03), DARK, PLAIN);
        M.quad(P(-el, -ed, ey - 0.03), P(el, -ed, ey - 0.03), P(el, 0, ry - 0.03), P(-el, 0, ry - 0.03), DARK, PLAIN);
        // gable ends
        M.tri(P(hl, hd, top), P(hl, -hd, top), P(hl, 0, ry - 0.05), wall, wu);
        M.tri(P(-hl, -hd, top), P(-hl, hd, top), P(-hl, 0, ry - 0.05), wall, wu);
        roofTop = ry;
      }
      // collider: the body of the house (walls up to the roof)
      const hh = (roofTop - base) / 2;
      const a = -Math.atan2(q.s, q.c); // three.js y rotation that turns local +x onto the house's long axis
      world.createCollider(
        R.ColliderDesc.cuboid(hl, hh, hd).setTranslation(q.x, base + hh, q.z).setRotation({ x: 0, y: Math.sin(a / 2), z: 0, w: Math.cos(a / 2) }).setFriction(0.7),
        body,
      );
    }
    const g = M.geometry();
    const tex = houseTexture();
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, map: tex });
    const mesh = new THREE.Mesh(g, mat);
    mesh.name = 'land-houses';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    this.group.add(mesh);
    this.geos.push(g);
    this.mats.push(mat);
    this.texs.push(tex);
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
