import * as THREE from 'three';
import { SharedSky } from '../water/WaterMaterial';
import { waveHeight } from '../water/WaterWaves';
import { BOAT } from './BoatSpec';

/** Rows (along the trail) and columns (across it) of the wake mesh. */
const ROWS = 170;
const COLS = 21;
/** Seconds a wake lives. */
export const WAKE_LIFE = 10;
const HALF_BEAM = BOAT.beam / 2;
const TAU = Math.PI * 2;

const VERT = /* glsl */ `
attribute float aFoam;
attribute float aAlpha;
varying float vFoam;
varying float vAlpha;
varying vec3 vWPos;
varying vec3 vNrm;
varying vec2 vAbs;
uniform vec2 uOrigin;
#include <fog_pars_vertex>
void main() {
  vFoam = aFoam;
  vAlpha = aAlpha;
  vNrm = normal;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWPos = wp.xyz;
  vAbs = wp.xz + uOrigin;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uHorizon;
uniform vec3 uZenith;
varying float vFoam;
varying float vAlpha;
varying vec3 vWPos;
varying vec3 vNrm;
varying vec2 vAbs;
#include <fog_pars_fragment>
float wHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float wNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(wHash(i), wHash(i + vec2(1.0, 0.0)), f.x), mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  vec3 V = normalize(cameraPosition - vWPos);
  vec3 N = normalize(vNrm);
  if (dot(N, V) < 0.0) N = -N;
  float n1 = wNoise(vAbs * 0.9 + uTime * 0.6);
  float n2 = wNoise(vAbs * 2.7 - uTime * 0.9);
  N = normalize(N + vec3(n1 - 0.5, 0.0, n2 - 0.5) * 0.22);
  float fres = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
  vec3 R = reflect(-V, N);
  vec3 sky = mix(uHorizon, uZenith, pow(clamp(R.y, 0.0, 1.0), 0.55));
  float s = max(dot(R, uSunDir), 0.0);
  sky += uSunColor * (pow(s, 350.0) * 3.0 + pow(s, 28.0) * 0.25);
  // aerated water (full of bubbles) is lighter and greener than the sea around it
  vec3 body = mix(vec3(0.02, 0.17, 0.27), vec3(0.10, 0.5, 0.5), clamp(vFoam * 1.4, 0.0, 1.0));
  vec3 col = mix(body, sky, fres * 0.9 + 0.04);
  float fn = n1 * 0.55 + n2 * 0.45 + wNoise(vAbs * 6.0) * 0.25;
  float foam = clamp(vFoam * 1.25 - (1.0 - fn) * 0.55, 0.0, 1.0);
  foam = smoothstep(0.12, 0.6, foam);
  col = mix(col, vec3(0.93, 0.96, 0.98), foam);
  float a = max(vAlpha, foam * 0.92 * smoothstep(0.0, 0.35, vAlpha + vFoam * 0.5));
  gl_FragColor = vec4(col, clamp(a, 0.0, 0.96));
  #include <colorspace_fragment>
  #include <fog_fragment>
}
`;

const sm = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** One trail point (absolute world metres). */
interface Sample {
  x: number;
  z: number;
  t: number;
  v: number;
  level: number;
  scale: number;
  depth: number;
}

export interface WakePoint {
  h: number;
  foam: number;
  half: number;
}

/**
 * The water that the hull pushes aside, as a real mesh: a ribbon that follows the path of the bow. Along it the surface is a height field:
 *  - the hull cuts a trough in the middle, the water it pushes aside piles up as two berms,
 *  - two Kelvin arms (V, about 19 degrees) with cross waves run out from the bow, spread, decay and fade,
 *  - the propeller wash and the arms are white with foam.
 * Positions are kept in ABSOLUTE world metres and rebuilt relative to the floating origin every frame (origin shifts need no care).
 * The surface under the ribbon is the real Gerstner sea (waveHeight), so the ribbon rides the swell.
 */
export class WakeRibbon {
  readonly mesh: THREE.Mesh;
  private geo = new THREE.BufferGeometry();
  private pos = new Float32Array(ROWS * COLS * 3);
  private nrm = new Float32Array(ROWS * COLS * 3);
  private foam = new Float32Array(ROWS * COLS);
  private alpha = new Float32Array(ROWS * COLS);
  private mat: THREE.ShaderMaterial;
  private samples: Sample[] = [];
  private lastX = 0;
  private lastZ = 0;
  private has = false;
  private uOrigin = { value: new THREE.Vector2() };
  private uTime = { value: 0 };
  private baseKey = new Float32Array(7);

  constructor(scene: THREE.Scene) {
    const idx: number[] = [];
    for (let r = 0; r < ROWS - 1; r++) {
      for (let c = 0; c < COLS - 1; c++) {
        const a = r * COLS + c;
        idx.push(a, a + COLS, a + 1, a + 1, a + COLS, a + COLS + 1);
      }
    }
    this.geo.setIndex(idx);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('normal', new THREE.BufferAttribute(this.nrm, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aFoam', new THREE.BufferAttribute(this.foam, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setDrawRange(0, 0);
    const dummy = { uHorizon: { value: new THREE.Color(0.7, 0.8, 0.9) }, uZenith: { value: new THREE.Color(0.3, 0.5, 0.8) }, uSunDir: { value: new THREE.Vector3(0.3, 0.8, 0.2) }, uSunColor: { value: new THREE.Color(1, 0.95, 0.85) } };
    const s = SharedSky.sky ?? dummy;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {}]),
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: true,
    });
    const u = this.mat.uniforms;
    u.uOrigin = this.uOrigin;
    u.uTime = this.uTime;
    u.uSunDir = s.uSunDir;
    u.uSunColor = s.uSunColor;
    u.uHorizon = s.uHorizon;
    u.uZenith = s.uZenith;
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  /** Disturbance of the water (m, relative to the calm surface): a = age (s), u = across the trail (m), vs = boat speed when the point was passed. */
  static height(a: number, u: number, vs: number): WakePoint {
    const D = Math.min(1.25, vs / 25);
    const au = Math.abs(u);
    const env = Math.exp(-a / 6.5);
    const grow = 1 - Math.exp(-a / 0.3);
    const lam = 5 + 0.15 * vs; // wavelength of the cross waves along the path (m)
    const cross = Math.cos((TAU * vs * a) / lam);
    // outer Kelvin arm: runs out sideways at 0.34 of the boat speed (about 19.5 degrees)
    const ur = HALF_BEAM + 0.34 * vs * a;
    const sr = 0.8 + 0.2 * a * (1 + 0.02 * vs);
    const amp = (0.12 + 0.011 * vs) * Math.min(1, vs / 10) * env * grow;
    const dr = (au - ur) / sr;
    const arm = Math.exp(-dr * dr);
    const ui = HALF_BEAM + 0.17 * vs * a;
    const di = (au - ui) / (sr * 0.85);
    const inner = Math.exp(-di * di);
    let h = amp * (arm * (0.7 + 0.3 * cross) + 0.4 * inner * (0.6 - 0.4 * cross));
    // the hull's trough in the middle, the water pushed aside piles up either side of it
    const tw = HALF_BEAM * 0.9 + 0.5 + 0.012 * vs * a;
    const trough = (0.18 + 0.006 * vs) * Math.min(1, vs / 12) * Math.exp(-a / 3.2) * sm(0, 0.2, a);
    const dt = u / tw;
    h -= trough * Math.exp(-dt * dt);
    const db = (au - tw * 1.7) / (tw * 0.7);
    h += 0.45 * trough * Math.exp(-db * db);
    // the hole refills: a low broad hump of wash a few seconds behind the boat
    const dw = (a - 2.6) / 1.4;
    const dm = u / (tw * 1.6);
    h += 0.12 * D * Math.exp(-dw * dw) * Math.exp(-dm * dm);
    // foam: propeller wash in the middle, breaking crests on the arms, white water at the bow
    const df = u / (tw * 1.1);
    let foam = Math.exp(-df * df) * Math.exp(-a / 5) * Math.min(1, vs / 8);
    foam += 0.85 * arm * Math.exp(-a / 3.5) * Math.min(1, vs / 10) * (0.55 + 0.45 * cross);
    foam += 0.5 * inner * Math.exp(-a / 2.5) * Math.min(1, vs / 12);
    const half = ur + 4 * sr + 8;
    return { h, foam: Math.min(1.2, foam), half };
  }

  /** Every frame with the bow position (ABSOLUTE world m) and the boat's state. `level` = calm water level, `scale` = waveScale, `now` = WaterClock.time. */
  update(now: number, bowX: number, bowZ: number, speed: number, level: number, scale: number, depth: number, wet: boolean, originX: number, originZ: number): void {
    const spacing = Math.max(0.8, speed * 0.067);
    if (wet && speed > 1.5) {
      if (this.has && Math.hypot(bowX - this.lastX, bowZ - this.lastZ) > 120) {
        this.samples.length = 0; // teleported (reset / far jump)
        this.has = false;
      }
      if (!this.has || Math.hypot(bowX - this.lastX, bowZ - this.lastZ) >= spacing) {
        this.samples.unshift({ x: bowX, z: bowZ, t: now, v: speed, level, scale, depth });
        this.lastX = bowX;
        this.lastZ = bowZ;
        this.has = true;
      }
    }
    while (this.samples.length > ROWS || (this.samples.length > 0 && now - this.samples[this.samples.length - 1].t > WAKE_LIFE)) this.samples.pop();
    const n = this.samples.length;
    if (n < 2) {
      this.mesh.visible = false;
      return;
    }
    this.mesh.visible = true;
    this.uOrigin.value.set(originX, originZ);
    this.uTime.value = now;

    for (let i = 0; i < n; i++) {
      const s = this.samples[i];
      const a = Math.max(0, now - s.t);
      const pj = this.samples[Math.min(n - 1, i + 1)];
      const pk = this.samples[Math.max(0, i - 1)];
      let tx = pk.x - pj.x;
      let tz = pk.z - pj.z;
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl;
      tz /= tl;
      const nx = -tz;
      const nz = tx;
      const half = WakeRibbon.height(a, 0, s.v).half;
      const life = 1 - sm(0.65, 1, a / WAKE_LIFE);
      const depthK = sm(0.8, 3, s.depth);
      const kn = this.baseKey;
      for (let k = 0; k < 7; k++) {
        const u = ((k / 6) * 2 - 1) * half;
        kn[k] = waveHeight(s.x + nx * u, s.z + nz * u, s.scale, now);
      }
      for (let c = 0; c < COLS; c++) {
        const fc = c / (COLS - 1);
        const q = fc * 2 - 1;
        const u = Math.sign(q) * Math.pow(Math.abs(q), 1.5) * half; // columns packed closer to the middle
        const w = WakeRibbon.height(a, u, s.v);
        const kf = fc * 6;
        const k0 = Math.min(5, Math.floor(kf));
        const base = kn[k0] + (kn[k0 + 1] - kn[k0]) * (kf - k0);
        const o = i * COLS + c;
        this.pos[o * 3] = s.x + nx * u - originX;
        this.pos[o * 3 + 1] = s.level + base + w.h + 0.025;
        this.pos[o * 3 + 2] = s.z + nz * u - originZ;
        this.foam[o] = w.foam * life * depthK;
        const lat = 1 - sm(0.6, 1, Math.abs(u) / half);
        const dis = sm(0.015, 0.14, Math.abs(w.h));
        this.alpha[o] = Math.min(0.92, dis * 0.85 + w.foam * 0.3) * lat * life * depthK * Math.min(1, s.v / 3) * (i === 0 ? 0 : 1);
      }
    }
    for (let i = 0; i < n; i++) {
      const i0 = Math.max(0, i - 1);
      const i1 = Math.min(n - 1, i + 1);
      for (let c = 0; c < COLS; c++) {
        const c0 = Math.max(0, c - 1);
        const c1 = Math.min(COLS - 1, c + 1);
        const a0 = (i0 * COLS + c) * 3;
        const a1 = (i1 * COLS + c) * 3;
        const b0 = (i * COLS + c0) * 3;
        const b1 = (i * COLS + c1) * 3;
        const rx = this.pos[a1] - this.pos[a0], ry = this.pos[a1 + 1] - this.pos[a0 + 1], rz = this.pos[a1 + 2] - this.pos[a0 + 2];
        const cx = this.pos[b1] - this.pos[b0], cy = this.pos[b1 + 1] - this.pos[b0 + 1], cz = this.pos[b1 + 2] - this.pos[b0 + 2];
        let nx = ry * cz - rz * cy;
        let ny = rz * cx - rx * cz;
        let nz = rx * cy - ry * cx;
        if (ny < 0) {
          nx = -nx;
          ny = -ny;
          nz = -nz;
        }
        const l = Math.hypot(nx, ny, nz) || 1;
        const o = (i * COLS + c) * 3;
        this.nrm[o] = nx / l;
        this.nrm[o + 1] = ny / l;
        this.nrm[o + 2] = nz / l;
      }
    }
    this.geo.setDrawRange(0, (n - 1) * (COLS - 1) * 6);
    for (const k of ['position', 'normal', 'aFoam', 'aAlpha']) (this.geo.getAttribute(k) as THREE.BufferAttribute).needsUpdate = true;
  }

  /** Disturbance (m) of the water at an ABSOLUTE position near the trail (other boats can ride the wake). 0 if the point is not near it. */
  heightAt(x: number, z: number, now: number): number {
    const n = this.samples.length;
    let best = 1e9;
    let bi = -1;
    for (let i = 0; i < n; i++) {
      const d = Math.hypot(x - this.samples[i].x, z - this.samples[i].z);
      if (d < best) {
        best = d;
        bi = i;
      }
    }
    if (bi < 0 || best > 70) return 0;
    const s = this.samples[bi];
    const a = now - s.t;
    if (a < 0 || a > WAKE_LIFE) return 0;
    const pj = this.samples[Math.min(n - 1, bi + 1)];
    const pk = this.samples[Math.max(0, bi - 1)];
    let tx = pk.x - pj.x;
    let tz = pk.z - pj.z;
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl;
    tz /= tl;
    const u = (x - s.x) * -tz + (z - s.z) * tx;
    return WakeRibbon.height(a, u, s.v).h * (1 - sm(0.65, 1, a / WAKE_LIFE));
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geo.dispose();
    this.mat.dispose();
  }
}
