import * as THREE from 'three';
import { boguraWaterAt, makeWaterHit } from '../bogura/water/BoguraWater';
import { ShipModel } from './ShipModel';
import { SHIPS, type ShipSpec } from './ShipSpec';

/**
 * RIVER TRAFFIC ON THE JAMUNA (2026-12-07, Roktim: "real ship jamuna te"): passenger launches, cargo vessels and wooden country boats
 * (nouka) sail up and down the river near the player. They need no route: every second a ship looks ahead (straight, a bit left,
 * a bit right) and turns towards the deepest, widest water, so it keeps to the channel and goes round the chars. Kinematic (no
 * physics body); at absolute world coordinates under the world root, like the port ships.
 */

/** Two-deck river launch (Dhaka - Sirajganj style): white house, blue hull, red band. */
const LAUNCH: ShipSpec = {
  ...SHIPS.ferry,
  nameBn: 'লঞ্চ',
  nameEn: 'River launch',
  L: 46,
  B: 9,
  draft: 1.8,
  freeboard: 2.0,
  decks: 2,
  speedKn: 10,
  color: { lower: 0x1a3c6e, upper: 0xf2f2ee, house: 0xf4f3ee, accent: 0xc0392b },
};
/** Low river cargo vessel (sand / rice / cement): dark hull, small wheelhouse at the stern. */
const CARGO: ShipSpec = {
  ...SHIPS.ferry,
  nameBn: 'মালবাহী জাহাজ',
  nameEn: 'River cargo vessel',
  L: 40,
  B: 8,
  draft: 2.2,
  freeboard: 1.4,
  decks: 1,
  speedKn: 7,
  color: { lower: 0x5a1a14, upper: 0x2b3a4a, house: 0xe8e4da, accent: 0xd9a21b },
};

export type Kind = 'launch' | 'cargo' | 'nouka';

export interface RiverShip {
  kind: Kind;
  root: THREE.Object3D;
  dispose: () => void;
  x: number;
  z: number;
  yaw: number;
  /** target yaw (from the look-ahead) */
  want: number;
  speed: number;
  level: number;
  think: number;
  phase: number;
  /** half length (look-ahead distance grows with it) */
  half: number;
  /** THE PLAYER IS AT THE HELM (ShipPilot): no AI; `helm` -1..1 (+ = to the right), `want` speed (m/s, negative = astern). */
  piloted: boolean;
  helm: number;
  cmdSpeed: number;
  /** Height of the deck the player stands on (above the water level). */
  deck: number;
}

const MAX_SHIPS = 5;
const SPAWN_MIN = 250;
const SPAWN_MAX = 1400;
const REMOVE = 2600;

export class RiverShips {
  private ships: RiverShip[] = [];
  private hit = makeWaterHit();
  private spawnT = 0;
  private time = 0;
  private mats: THREE.Material[] = [];

  constructor(private readonly root: THREE.Object3D) {}

  /** Deep, open river water at (x, z)? Returns the water level or NaN. */
  private deepAt(x: number, z: number, minDepth: number, minSd: number): number {
    const h = this.hit;
    if (!boguraWaterAt(x, z, h)) return NaN;
    return h.sd >= minSd && h.depth >= minDepth ? h.level : NaN;
  }

  /** How good the water is (depth + distance from the bank, both capped); -1 = land / too shallow. */
  private score(x: number, z: number, minDepth: number): number {
    const h = this.hit;
    if (!boguraWaterAt(x, z, h) || h.sd <= 4 || h.depth < minDepth) return -1;
    return Math.min(h.sd, 120) + 4 * Math.min(h.depth, 10);
  }

  update(dt: number, player: THREE.Vector3): void {
    this.time += dt;
    this.spawnT -= dt;
    if (this.spawnT <= 0) {
      this.spawnT = 2.5;
      if (this.ships.length < MAX_SHIPS) this.trySpawn(player);
    }
    for (let i = this.ships.length - 1; i >= 0; i--) {
      const s = this.ships[i];
      if (!s.piloted && Math.hypot(s.x - player.x, s.z - player.z) > REMOVE) {
        this.remove(i);
        continue;
      }
      const minDepth = s.kind === 'nouka' ? 0.8 : 2.5;
      if (s.piloted) {
        this.steerByPlayer(s, dt, minDepth);
        continue;
      }
      s.think -= dt;
      if (s.think <= 0) {
        s.think = 0.8 + Math.random() * 0.4;
        const look = s.half * 2 + 50;
        let best = -1;
        let bestYaw = s.yaw;
        for (const off of [0, 0.25, -0.25, 0.55, -0.55, 0.9, -0.9]) {
          const a = s.yaw + off;
          const sc = Math.min(this.score(s.x + Math.sin(a) * look, s.z + Math.cos(a) * look, minDepth), this.score(s.x + Math.sin(a) * look * 0.5, s.z + Math.cos(a) * look * 0.5, minDepth));
          const v = sc - Math.abs(off) * 25; // prefer going on straight
          if (sc >= 0 && v > best) {
            best = v;
            bestYaw = a;
          }
        }
        s.want = best < 0 ? s.yaw + 0.6 : bestYaw; // nothing ahead: turn round slowly
      }
      const turn = Math.atan2(Math.sin(s.want - s.yaw), Math.cos(s.want - s.yaw));
      const rate = s.kind === 'nouka' ? 0.18 : 0.06;
      s.yaw += Math.max(-rate * dt, Math.min(rate * dt, turn));
      const v = s.speed * (1 - Math.min(0.6, Math.abs(turn))); // slower in a turn
      s.x += Math.sin(s.yaw) * v * dt;
      s.z += Math.cos(s.yaw) * v * dt;
      if (boguraWaterAt(s.x, s.z, this.hit)) s.level += (this.hit.level - s.level) * Math.min(1, dt);
      const t = this.time + s.phase;
      const bob = s.kind === 'nouka' ? 1 : 0.35;
      s.root.position.set(s.x, s.level + 0.05 * bob * Math.sin(t * 1.3), s.z);
      s.root.rotation.set(0.006 * bob * Math.sin(t * 0.9), s.yaw, 0.012 * bob * Math.sin(t * 0.7 + 1) - turn * 0.04, 'YXZ');
    }
  }

  /** The player steers: the helm turns the ship (slower when it goes slowly), the speed follows the telegraph; it will not run onto a char or the bank. */
  private steerByPlayer(s: RiverShip, dt: number, minDepth: number): void {
    const maxV = (s.kind === 'launch' ? LAUNCH.speedKn * 1.6 : s.kind === 'cargo' ? CARGO.speedKn * 1.6 : 6) * 0.5144;
    const want = Math.max(-maxV * 0.35, Math.min(maxV, s.cmdSpeed));
    const acc = s.kind === 'nouka' ? 1.2 : 0.35;
    s.speed += Math.max(-acc * dt, Math.min(acc * dt, want - s.speed));
    const rate = (s.kind === 'nouka' ? 0.5 : 0.16) * Math.min(1, 0.25 + Math.abs(s.speed) / 3);
    s.yaw -= s.helm * rate * dt * Math.sign(s.speed || 1); // yaw + turns to the left (x east, z south)
    const dir = Math.sign(s.speed) || 1;
    const look = s.half + 6;
    const ahead = this.score(s.x + Math.sin(s.yaw) * look * dir, s.z + Math.cos(s.yaw) * look * dir, minDepth * 0.7);
    if (ahead < 0 && Math.abs(s.speed) > 0.05) {
      s.speed *= Math.max(0, 1 - 3 * dt); // aground ahead: she stops (no running up the bank)
      if (Math.abs(s.speed) < 0.3) s.speed = 0;
    }
    s.x += Math.sin(s.yaw) * s.speed * dt;
    s.z += Math.cos(s.yaw) * s.speed * dt;
    if (boguraWaterAt(s.x, s.z, this.hit)) s.level += (this.hit.level - s.level) * Math.min(1, dt);
    const t = this.time + s.phase;
    const bob = s.kind === 'nouka' ? 1 : 0.35;
    s.root.position.set(s.x, s.level + 0.05 * bob * Math.sin(t * 1.3), s.z);
    s.root.rotation.set(0.006 * bob * Math.sin(t * 0.9), s.yaw, 0.012 * bob * Math.sin(t * 0.7 + 1) - s.helm * Math.min(1, Math.abs(s.speed) / 4) * 0.03, 'YXZ');
  }

  /** The ship whose hull is closest to (x, z) within `reach` m of its side, or null. */
  nearest(x: number, z: number, reach: number): RiverShip | null {
    let best: RiverShip | null = null, bd = Infinity;
    for (const s of this.ships) {
      // distance to the ship's centre line (a segment of length 2 * half along the yaw)
      const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw);
      const along = Math.max(-s.half, Math.min(s.half, (x - s.x) * fx + (z - s.z) * fz));
      const d = Math.hypot(x - (s.x + fx * along), z - (s.z + fz * along));
      if (d < reach && d < bd) { bd = d; best = s; }
    }
    return best;
  }

  /** Is (x, z) dry land (for stepping off)? */
  dryAt(x: number, z: number): boolean {
    return !boguraWaterAt(x, z, this.hit);
  }

  private trySpawn(player: THREE.Vector3): void {
    for (let k = 0; k < 12; k++) {
      const a = Math.random() * Math.PI * 2;
      const r = SPAWN_MIN + Math.random() * (SPAWN_MAX - SPAWN_MIN);
      const x = player.x + Math.cos(a) * r;
      const z = player.z + Math.sin(a) * r;
      const roll = Math.random();
      const kind: Kind = roll < 0.35 ? 'launch' : roll < 0.6 ? 'cargo' : 'nouka';
      const level = this.deepAt(x, z, kind === 'nouka' ? 1 : 4, kind === 'nouka' ? 15 : 45);
      if (Number.isNaN(level)) continue;
      if (this.ships.some((s) => Math.hypot(s.x - x, s.z - z) < 120)) continue;
      // start along (or against) the current, so it sails along the river, not across it
      const h = this.hit;
      boguraWaterAt(x, z, h);
      let yaw = Math.hypot(h.fx, h.fz) > 0.01 ? Math.atan2(h.fx, h.fz) : Math.random() * Math.PI * 2;
      if (Math.random() < 0.5) yaw += Math.PI;
      const built = this.build(kind);
      this.root.add(built.root);
      const speedKn = kind === 'launch' ? LAUNCH.speedKn : kind === 'cargo' ? CARGO.speedKn : 4;
      this.ships.push({ kind, root: built.root, dispose: built.dispose, x, z, yaw, want: yaw, speed: speedKn * 0.5144, level, think: 0, phase: Math.random() * 10, half: built.half, piloted: false, helm: 0, cmdSpeed: 0, deck: kind === 'nouka' ? 0.25 : kind === 'launch' ? LAUNCH.freeboard + 0.1 : CARGO.freeboard + 0.1 });
      return;
    }
  }

  private build(kind: Kind): { root: THREE.Object3D; dispose: () => void; half: number } {
    if (kind !== 'nouka') {
      const spec = kind === 'launch' ? LAUNCH : CARGO;
      const m = new ShipModel(spec);
      return { root: m.root, dispose: () => m.dispose(), half: spec.L / 2 };
    }
    return this.nouka();
  }

  /** Wooden country boat (nouka): a long hull pointed at both ends with raised tips, a curved bamboo-mat roof (chhoi), a boatman with an oar. */
  private nouka(): { root: THREE.Object3D; dispose: () => void; half: number } {
    const g = new THREE.Group();
    const geos: THREE.BufferGeometry[] = [];
    const lam = (c: number, side: THREE.Side = THREE.FrontSide): THREE.MeshLambertMaterial => {
      const m = new THREE.MeshLambertMaterial({ color: c, side });
      this.mats.push(m);
      return m;
    };
    const wood = lam(0x5b3a22, THREE.DoubleSide);
    const woodDark = lam(0x3b2414);
    const mat = lam(0xb48a52, THREE.DoubleSide);
    const skin = lam(0x8a5a3a);
    const cloth = lam(0xe8e2d0);
    const lungi = lam(0x2f5d8a);
    const add = (geo: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh => {
      geos.push(geo);
      const mesh = new THREE.Mesh(geo, m);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      g.add(mesh);
      return mesh;
    };
    // hull: open shell; half width follows sin(), the two ends sweep up
    const L = 9;
    const B = 1.05;
    const nz = 24;
    const nr = 9;
    const pos: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= nz; i++) {
      const u = i / nz;
      const z = (u - 0.5) * L;
      const w = B * Math.pow(Math.sin(Math.PI * u), 0.7);
      const rise = 0.55 * Math.pow(Math.abs(u - 0.5) * 2, 3); // ends sweep up
      for (let j = 0; j <= nr; j++) {
        const a = Math.PI * (j / nr); // 0 = left gunwale, PI = right gunwale, PI/2 = keel
        const x = Math.cos(a) * w;
        const y = -Math.sin(a) * 0.55 * (0.3 + 0.7 * Math.sin(Math.PI * u)) + 0.35 + rise;
        pos.push(x, y, z);
      }
    }
    for (let i = 0; i < nz; i++)
      for (let j = 0; j < nr; j++) {
        const a = i * (nr + 1) + j;
        const b = a + nr + 1;
        idx.push(a, b, a + 1, a + 1, b, b + 1);
      }
    const hull = new THREE.BufferGeometry();
    hull.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    hull.setIndex(idx);
    hull.computeVertexNormals();
    add(hull, wood);
    // floor boards, thwarts
    add(new THREE.BoxGeometry(1.4, 0.04, 6.2), woodDark, 0, 0.12, 0);
    for (const z of [-2.6, 2.6]) add(new THREE.BoxGeometry(1.7, 0.06, 0.18), woodDark, 0, 0.36, z);
    // chhoi: curved bamboo-mat roof over the middle
    const roof = new THREE.CylinderGeometry(0.85, 0.85, 3.2, 14, 1, true, -Math.PI / 2, Math.PI);
    roof.rotateX(Math.PI / 2);
    add(roof, mat, 0, 0.55, -0.2);
    // boatman at the stern with a long oar
    add(new THREE.CylinderGeometry(0.09, 0.07, 0.42, 8), lungi, 0, 0.6, -3.4); // legs (lungi)
    add(new THREE.CylinderGeometry(0.15, 0.13, 0.5, 8), cloth, 0, 1.05, -3.4); // body
    add(new THREE.SphereGeometry(0.11, 10, 8), skin, 0, 1.43, -3.4); // head
    const oar = add(new THREE.CylinderGeometry(0.025, 0.025, 3.2, 6), woodDark, 0.35, 0.9, -3.9);
    oar.rotation.x = 1.0;
    g.scale.setScalar(1);
    return {
      root: g,
      dispose: () => {
        for (const geo of geos) geo.dispose();
      },
      half: L / 2,
    };
  }

  private remove(i: number): void {
    const s = this.ships[i];
    s.root.removeFromParent();
    s.dispose();
    this.ships.splice(i, 1);
  }

  /** For tests / the minimap: positions of the river ships. */
  list(): readonly { kind: string; x: number; z: number }[] {
    return this.ships;
  }

  dispose(): void {
    for (let i = this.ships.length - 1; i >= 0; i--) this.remove(i);
    for (const m of this.mats) m.dispose();
  }
}
