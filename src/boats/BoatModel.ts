import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { BOAT } from './BoatSpec';

type Pt = readonly [number, number];

/** One cross-section (a station) of the hull at height-plane z. Right half only (x >= 0); the left half is the mirror image. */
interface Sec {
  z: number;
  /** half beam at the gunwale / at the chine */
  b: number;
  bc: number;
  /** y of the keel / chine / gunwale (sheer line) */
  ky: number;
  cy: number;
  sy: number;
  /** boot stripe: bottom edge (x, y) and top edge (x, y) on the topsides */
  xb: number;
  yb: number;
  xb2: number;
  yb2: number;
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
/** Stern (transom) z and bow tip z of the hull. */
const Z_STERN = BOAT.stern.z;
const Z_BOW = Z_STERN + BOAT.length;
/** z where the open cockpit ends and the closed fore deck begins. */
const Z_DASH = 0.9;
/** Cockpit floor height. */
const FLOOR_Y = 0.0;
/** Stations (denser near the bow where the shape changes fast). */
const STATIONS = [-3.0, -2.6, -2.2, -1.8, -1.4, -1.0, -0.6, -0.2, 0.2, 0.6, Z_DASH, 1.25, 1.65, 2.05, 2.4, 2.7, 2.95, 3.12, 3.26, 3.34, 3.4];

/** Hull shape: a V-bottom sport hull, flat aft, sharp and deep-V forward, the sheer line sweeping up to the bow. */
function section(z: number): Sec {
  const s = clamp01((z - 0.3) / (Z_BOW - 0.3));
  let b = 1.12 * Math.pow(Math.max(0, 1 - Math.pow(s, 2.4)), 0.55);
  if (z < -2.4) b *= 1 - 0.05 * ((-2.4 - z) / 0.6);
  const sk = clamp01((z - 0.5) / (Z_BOW - 0.5));
  const ky = BOAT.keelY + 1.03 * Math.pow(sk, 2.2);
  const sy = 0.52 + 0.34 * Math.pow(clamp01((z + 0.2) / (Z_BOW + 0.2)), 1.9) + 0.05 * Math.pow(clamp01((-z - 0.5) / 2.5), 2);
  const sc = clamp01((z + 0.5) / (Z_BOW + 0.5));
  const bc = b * (0.88 - 0.45 * sc);
  const cy = Math.min(ky + 0.08 + 0.34 * sc, (ky + sy) * 0.5);
  const yb = Math.min(Math.max(-0.07, cy + 0.02), sy - 0.03);
  const yb2 = Math.min(yb + 0.07, sy - 0.01);
  const onSide = (y: number): number => {
    const t = sy - cy > 1e-6 ? clamp01((y - cy) / (sy - cy)) : 1;
    return bc + (b - bc) * t;
  };
  return { z, b, bc, ky, cy, sy, xb: onSide(yb), yb, xb2: onSide(yb2), yb2 };
}

/** Loft a polyline (same number of points at every station) along z into a surface; `mirror` adds the left half. */
function loft(secs: Sec[], pts: (s: Sec) => Pt[], mirror: boolean, xScale = 1): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const k = pts(secs[0]).length;
  const half = (sign: number): void => {
    const base = pos.length / 3;
    for (const s of secs) for (const [x, y] of pts(s)) pos.push(x * sign * xScale, y, s.z);
    for (let i = 0; i < secs.length - 1; i++) {
      for (let j = 0; j < k - 1; j++) {
        const a = base + i * k + j;
        const b = a + 1;
        const c = a + k;
        const d = c + 1;
        if (sign > 0) idx.push(a, b, d, a, d, c);
        else idx.push(a, d, b, a, c, d);
      }
    }
  };
  half(1);
  if (mirror) half(-1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Flat polygon (x, y) in the plane z = 0, e.g. the transom. */
function plate(points: Pt[]): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  points.forEach(([x, y], i) => (i === 0 ? shape.moveTo(x, y) : shape.lineTo(x, y)));
  shape.closePath();
  return new THREE.ShapeGeometry(shape);
}

/**
 * Procedural sport bowrider (no model files): lofted V-hull with a white topside, red boot stripe and a navy bottom, teak cockpit,
 * two bucket seats + a rear bench, a dash with screens, windshield, chrome bow rail, sun pad, swim steps and a big outboard.
 * Faces +Z, left = +X, origin = hull centre. The outboard swings with the rudder, the propeller spins with the throttle, the wheel turns.
 */
export class BoatModel {
  readonly root = new THREE.Group();
  private outboard = new THREE.Group();
  private prop = new THREE.Group();
  private wheel = new THREE.Group();
  private blurMat: THREE.MeshBasicMaterial;
  private mats: THREE.Material[] = [];
  private geos: THREE.BufferGeometry[] = [];
  private propAngle = 0;

  constructor() {
    const L = BOAT.look;
    const phong = (c: number, shininess = 70, specular = 0x555555, extra: Partial<THREE.MeshPhongMaterialParameters> = {}): THREE.MeshPhongMaterial => {
      const m = new THREE.MeshPhongMaterial({ color: c, shininess, specular, side: THREE.DoubleSide, ...extra });
      this.mats.push(m);
      return m;
    };
    const lambert = (c: number, extra: Partial<THREE.MeshLambertMaterialParameters> = {}): THREE.MeshLambertMaterial => {
      const m = new THREE.MeshLambertMaterial({ color: c, ...extra });
      this.mats.push(m);
      return m;
    };
    const white = phong(L.hull, 90, 0x666666);
    const navy = phong(L.bottom, 60, 0x334455);
    const accent = phong(L.accent, 80, 0x555555);
    const teak = lambert(L.deck, { side: THREE.DoubleSide });
    const liner = lambert(L.liner, { side: THREE.DoubleSide });
    const seatMat = lambert(L.seat);
    const dark = lambert(0x24272b);
    const metal = phong(0x6a7076, 60, 0x888888);
    const chrome = phong(L.chrome, 120, 0xffffff);
    const glass = phong(L.glass, 120, 0x99bbcc, { transparent: true, opacity: 0.45, depthWrite: false });
    const screenMat = new THREE.MeshBasicMaterial({ color: 0x6fd0ff });
    const screenMat2 = new THREE.MeshBasicMaterial({ color: 0xffb347 });
    this.mats.push(screenMat, screenMat2);

    const add = (g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D = this.root, shadow = true): THREE.Mesh => {
      this.geos.push(g);
      const mesh = new THREE.Mesh(g, m);
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    };
    const box = (w: number, h: number, l: number, m: THREE.Material, x: number, y: number, z: number, parent?: THREE.Object3D): THREE.Mesh => {
      const mesh = add(new THREE.BoxGeometry(w, h, l), m, parent);
      mesh.position.set(x, y, z);
      return mesh;
    };
    const rbox = (w: number, h: number, l: number, m: THREE.Material, x: number, y: number, z: number, r = 0.04): THREE.Mesh => {
      const mesh = add(new RoundedBoxGeometry(w, h, l, 3, r), m);
      mesh.position.set(x, y, z);
      return mesh;
    };
    /** A round bar between two points. */
    const tube = (a: THREE.Vector3, b: THREE.Vector3, r: number, m: THREE.Material, parent?: THREE.Object3D): THREE.Mesh => {
      const len = a.distanceTo(b);
      const mesh = add(new THREE.CylinderGeometry(r, r, len, 8), m, parent, false);
      mesh.position.copy(a).add(b).multiplyScalar(0.5);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
      return mesh;
    };
    const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

    // ------------------------------------------------------------------ hull
    const secs = STATIONS.map(section);
    const cockpit = secs.filter((s) => s.z <= Z_DASH + 1e-6);
    const fore = secs.filter((s) => s.z >= Z_DASH - 1e-6);
    const stripeSecs = secs.filter((s) => s.z >= -2.8 && s.z <= 0.6);
    const topX = (s: Sec, y: number): number => (s.sy - s.cy > 1e-6 ? s.bc + (s.b - s.bc) * clamp01((y - s.cy) / (s.sy - s.cy)) : s.b);

    add(loft(secs, (s) => [[0, s.ky], [s.bc, s.cy]], true), navy); // V bottom
    add(loft(secs, (s) => [[s.bc, s.cy], [s.xb, s.yb]], true), navy); // lower topsides (below the water line)
    add(loft(secs, (s) => [[s.xb, s.yb], [s.xb2, s.yb2]], true), accent); // boot stripe
    add(loft(secs, (s) => [[s.xb2, s.yb2], [s.b, s.sy]], true), white); // topsides
    // navy sweep along the topsides (a design line, floats 4 mm off the hull)
    add(
      loft(stripeSecs, (s) => {
        const y0 = Math.min(s.yb2 + 0.15, s.sy - 0.07);
        const y1 = Math.min(s.yb2 + 0.26, s.sy - 0.03);
        return [[topX(s, y0), y0], [topX(s, y1), y1]];
      }, true, 1.004),
      navy,
    );
    // transom
    const s0 = secs[0];
    const tr = (pts: Pt[]): void => {
      const m = add(plate(pts), white);
      m.position.z = s0.z;
    };
    const trNavy = add(plate([[0, s0.ky], [s0.bc, s0.cy], [s0.xb, s0.yb], [-s0.xb, s0.yb], [-s0.bc, s0.cy]]), navy);
    trNavy.position.z = s0.z;
    const trRed = add(plate([[s0.xb, s0.yb], [s0.xb2, s0.yb2], [-s0.xb2, s0.yb2], [-s0.xb, s0.yb]]), accent);
    trRed.position.z = s0.z;
    tr([[s0.xb2, s0.yb2], [s0.b, s0.sy], [-s0.b, s0.sy], [-s0.xb2, s0.yb2]]);

    // cockpit: rub rail, inner liner, teak floor
    const xf = (s: Sec): number => Math.max(0.3, Math.min(s.b - 0.22, s.bc * 0.9));
    add(loft(cockpit, (s) => [[s.b, s.sy], [s.b - 0.09, s.sy + 0.012]], true), chrome);
    add(loft(cockpit, (s) => [[s.b - 0.09, s.sy + 0.012], [xf(s), FLOOR_Y]], true), liner);
    add(loft(cockpit, (s) => [[-xf(s), FLOOR_Y], [xf(s), FLOOR_Y]], false), teak).castShadow = false;
    const inner = add(plate([[xf(s0), FLOOR_Y], [s0.b - 0.09, s0.sy + 0.012], [-(s0.b - 0.09), s0.sy + 0.012], [-xf(s0), FLOOR_Y]]), liner);
    inner.position.z = s0.z + 0.004;
    // fore deck (closed, slightly crowned)
    add(
      loft(fore, (s) => [0, 1, 2, 3, 4].map((k) => {
        const x = -s.b + (2 * s.b * k) / 4;
        const u = s.b > 1e-4 ? x / s.b : 0;
        return [x, s.sy + 0.075 * (1 - u * u)] as Pt;
      }), false),
      white,
    );
    // gunwale chrome strip on the fore deck edge
    add(loft(fore, (s) => [[s.b, s.sy], [s.b * 0.985, s.sy + 0.012]], true), chrome);

    // ------------------------------------------------------------------ dash, windshield
    const dashZ = (Z_DASH + 0.4) / 2;
    const dashW = 2 * (section(Z_DASH).b - 0.2);
    rbox(dashW, 0.52, Z_DASH - 0.4, white, 0, FLOOR_Y + 0.26, dashZ, 0.03); // dash body (white)
    box(dashW, 0.1, Z_DASH - 0.4 + 0.02, dark, 0, FLOOR_Y + 0.57, dashZ); // anti-glare top
    box(dashW - 0.1, 0.035, 0.03, accent, 0, FLOOR_Y + 0.4, 0.395); // accent strip on the face
    // instrument binnacle in front of the helm (right) + centre screens
    const bin = rbox(0.62, 0.2, 0.2, dark, -0.42, FLOOR_Y + 0.7, 0.62, 0.03);
    bin.rotation.x = 0.35; // leans back towards the helm
    for (let i = 0; i < 2; i++) {
      const g = add(new THREE.CircleGeometry(0.075, 18), i === 0 ? screenMat : screenMat2, bin, false);
      g.position.set(-0.17 + i * 0.34, 0.0, -0.101);
      g.rotation.set(0, Math.PI, 0); // the face looks at the driver (-z)
    }
    const scr = add(new THREE.PlaneGeometry(0.46, 0.25), screenMat, this.root, false);
    scr.position.set(0.18, FLOOR_Y + 0.69, 0.62);
    scr.rotation.set(0.35, Math.PI, 0);
    box(0.5, 0.29, 0.035, dark, 0.18, FLOOR_Y + 0.69, 0.635).rotation.x = 0.35;
    // grab rail for the passenger
    tube(V(0.45, FLOOR_Y + 0.5, 0.42), V(0.85, FLOOR_Y + 0.5, 0.42), 0.014, chrome);
    // throttle lever (a small chrome knob on a base, right of the wheel)
    box(0.07, 0.025, 0.2, dark, -0.82, FLOOR_Y + 0.63, 0.55);
    add(new THREE.SphereGeometry(0.03, 8, 6), chrome).position.set(-0.82, FLOOR_Y + 0.7, 0.62);

    // windshield: tinted glass, chrome frame
    const gb = Z_DASH - 0.02;
    const gy0 = FLOOR_Y + 0.6;
    const gz1 = 0.72;
    const gy1 = 1.18;
    const wb = dashW / 2 - 0.02;
    const wt = wb - 0.1;
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute([-wb, gy0, gb, wb, gy0, gb, wt, gy1, gz1, -wt, gy1, gz1], 3));
    wg.setIndex([0, 1, 2, 0, 2, 3]);
    wg.computeVertexNormals();
    add(wg, glass, this.root, false);
    const fr = 0.02;
    tube(V(-wb, gy0, gb), V(-wt, gy1, gz1), fr, chrome);
    tube(V(wb, gy0, gb), V(wt, gy1, gz1), fr, chrome);
    tube(V(-wt, gy1, gz1), V(wt, gy1, gz1), fr, chrome);
    tube(V(-wb, gy0, gb), V(wb, gy0, gb), fr, chrome);

    // steering wheel (in front of the helm seat)
    this.wheel.position.set(-0.42, FLOOR_Y + 0.84, 0.42);
    this.wheel.rotation.x = -0.9;
    add(new THREE.TorusGeometry(0.17, 0.02, 8, 18), dark, this.wheel, false);
    add(new THREE.BoxGeometry(0.34, 0.025, 0.025), dark, this.wheel, false);
    add(new THREE.BoxGeometry(0.025, 0.17, 0.025), dark, this.wheel, false).position.y = -0.085;
    add(new THREE.CylinderGeometry(0.05, 0.05, 0.04, 10), chrome, this.wheel, false).rotation.x = Math.PI / 2;
    this.root.add(this.wheel);
    tube(V(-0.42, FLOOR_Y + 0.7, 0.55), V(-0.42, FLOOR_Y + 0.8, 0.46), 0.03, dark);

    // ------------------------------------------------------------------ seats
    const seat = (x: number): void => {
      rbox(0.54, 0.32, 0.56, dark, x, FLOOR_Y + 0.16, -0.2, 0.04); // pedestal
      rbox(0.52, 0.1, 0.5, seatMat, x, FLOOR_Y + 0.37, -0.2, 0.04); // cushion
      const back = rbox(0.5, 0.58, 0.13, seatMat, x, FLOOR_Y + 0.7, -0.5, 0.05);
      back.rotation.x = -0.14;
      box(0.1, 0.4, 0.012, accent, x, FLOOR_Y + 0.7, -0.43).rotation.x = -0.14; // red centre stripe
      rbox(0.3, 0.17, 0.1, seatMat, x, FLOOR_Y + 1.08, -0.55, 0.04); // head rest
    };
    seat(-0.42);
    seat(0.42);
    // rear bench: three cushions against the transom
    for (const x of [-0.58, 0, 0.58]) {
      rbox(0.54, 0.1, 0.5, seatMat, x, FLOOR_Y + 0.37, -2.6, 0.04);
      const bk = rbox(0.54, 0.42, 0.1, seatMat, x, FLOOR_Y + 0.65, -2.86, 0.04);
      bk.rotation.x = 0.12;
    }
    rbox(1.76, 0.32, 0.5, dark, 0, FLOOR_Y + 0.16, -2.6, 0.04);
    // sun pad on the fore deck
    const pad = rbox(0.95, 0.07, 1.05, seatMat, 0, section(1.8).sy + 0.14, 1.8, 0.04);
    pad.rotation.x = -0.12;
    box(0.12, 0.012, 1.0, accent, 0, section(1.8).sy + 0.18, 1.78).rotation.x = -0.12;

    // ------------------------------------------------------------------ bow rail + hardware
    const railPts: THREE.Vector3[] = [];
    const ry = (z: number): number => section(z).sy + 0.075 + 0.3;
    for (const z of [1.3, 1.9, 2.4, 2.75]) railPts.push(V(section(z).b - 0.07, ry(z), z));
    railPts.push(V(0.12, ry(2.95), 2.95), V(-0.12, ry(2.95), 2.95));
    for (const z of [2.75, 2.4, 1.9, 1.3]) railPts.push(V(-(section(z).b - 0.07), ry(z), z));
    const railGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(railPts, false, 'catmullrom', 0.3), 40, 0.013, 6, false);
    add(railGeo, chrome, this.root, false);
    for (const z of [1.3, 2.0, 2.6]) {
      for (const sg of [1, -1]) {
        const sx = sg * (section(z).b - 0.07);
        tube(V(sx, section(z).sy + 0.04, z), V(sx, ry(z), z), 0.012, chrome);
      }
    }
    // anchor roller + bow eye
    const roller = add(new THREE.CylinderGeometry(0.03, 0.03, 0.18, 8), chrome, this.root, false);
    roller.rotation.z = Math.PI / 2;
    roller.position.set(0, section(3.1).sy + 0.07, 3.1);
    // cleats
    for (const sg of [1, -1]) box(0.16, 0.035, 0.04, chrome, sg * (section(-1.2).b - 0.12), section(-1.2).sy + 0.03, -1.2);
    // nav lights (red = left / +x, green = right) and a white stern light on a short pole
    const navL = new THREE.MeshBasicMaterial({ color: 0xff3030 });
    const navR = new THREE.MeshBasicMaterial({ color: 0x30ff60 });
    const navW = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.mats.push(navL, navR, navW);
    add(new THREE.SphereGeometry(0.045, 6, 5), navL, this.root, false).position.set(section(2.1).b - 0.03, section(2.1).sy + 0.1, 2.1);
    add(new THREE.SphereGeometry(0.045, 6, 5), navR, this.root, false).position.set(-(section(2.1).b - 0.03), section(2.1).sy + 0.1, 2.1);
    tube(V(0.82, section(-2.85).sy + 0.02, -2.85), V(0.82, 1.1, -2.85), 0.012, chrome);
    add(new THREE.SphereGeometry(0.05, 6, 5), navW, this.root, false).position.set(0.82, 1.14, -2.85);

    // swim steps (teak) beside the outboard + a rubber bumper strip along the transom top
    for (const sg of [1, -1]) {
      box(0.5, 0.05, 0.3, teak, sg * 0.74, -0.04, Z_STERN - 0.15);
      tube(V(sg * 0.5, -0.04, Z_STERN - 0.02), V(sg * 0.5, -0.04, Z_STERN - 0.3), 0.012, chrome);
    }
    box(2 * s0.b, 0.03, 0.05, dark, 0, s0.sy + 0.012, Z_STERN - 0.01);

    // ------------------------------------------------------------------ outboard (pivot at the transom, swings about the y axis)
    this.outboard.position.set(0, 0.12, BOAT.stern.z - 0.12);
    const cowl = add(new THREE.CapsuleGeometry(0.2, 0.4, 6, 14), white, this.outboard);
    cowl.position.set(0, 0.26, -0.12);
    cowl.scale.set(1, 1, 1.4);
    const cap = add(new THREE.SphereGeometry(0.2, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), accent, this.outboard);
    cap.position.set(0, 0.4, -0.12);
    cap.scale.set(1.0, 0.9, 1.4);
    box(0.41, 0.03, 0.7, accent, 0, 0.27, -0.12, this.outboard); // red belt line around the cowl
    const leg = add(new THREE.CylinderGeometry(0.15, 0.115, 0.72, 10), dark, this.outboard);
    leg.position.set(0, -0.28, -0.1);
    leg.scale.z = 1.5;
    box(0.5, 0.025, 0.46, metal, 0, -0.62, -0.1, this.outboard); // anti-cavitation plate
    const torp = add(new THREE.CapsuleGeometry(0.085, 0.38, 5, 10), dark, this.outboard);
    torp.rotation.x = Math.PI / 2;
    torp.position.set(0, -0.72, -0.2);
    box(0.03, 0.2, 0.3, dark, 0, -0.84, -0.18, this.outboard); // skeg
    this.prop.position.set(0, -0.72, -0.52);
    add(new THREE.SphereGeometry(0.06, 8, 6), metal, this.prop, false);
    for (let i = 0; i < 3; i++) {
      const arm = new THREE.Group();
      arm.rotation.z = (i * Math.PI * 2) / 3;
      const blade = box(0.12, 0.26, 0.015, metal, 0, 0.17, 0, arm);
      blade.rotation.y = 0.55; // blade pitch
      this.prop.add(arm);
    }
    this.blurMat = new THREE.MeshBasicMaterial({ color: 0x9fb4c4, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false });
    this.mats.push(this.blurMat);
    const blur = add(new THREE.CircleGeometry(0.3, 22), this.blurMat, this.prop, false);
    blur.receiveShadow = false;
    this.outboard.add(this.prop);
    this.root.add(this.outboard);
  }

  /** lever -1..1 (throttle), rudder in rad (+ = boat turns left). */
  animate(dt: number, lever: number, rudder: number, propInWater: boolean): void {
    this.outboard.rotation.y = -rudder;
    this.wheel.rotation.z = rudder * 2.2;
    const spin = Math.abs(lever) * (propInWater ? 1 : 1.7);
    this.propAngle += dt * (propInWater ? 6 : 30) * (0.4 + 4 * spin) * (lever < 0 ? -1 : 1);
    this.prop.rotation.z = this.propAngle;
    this.blurMat.opacity = propInWater ? Math.min(0.28, Math.abs(lever) * 0.4) : 0;
  }

  dispose(): void {
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
  }
}
