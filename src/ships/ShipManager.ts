import { Config } from '../core/Config';
import * as THREE from 'three';
import { RiverShips } from './RiverShips';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { FloatingOrigin } from '../world/FloatingOrigin';
import { ShipBody, type Gangway } from './ShipPhysics';
import { ContainerShipModel } from './ContainerShipModel';
import { ShipModel } from './ShipModel';
import { containerRoute, ferryGangway, ferryRoute } from './ShipRoutes';
import { SHIPS, type ShipKind } from './ShipSpec';
import { MOVING_PHASES, ShipTraffic, type ShipPhase, type ShipRoute } from './ShipTraffic';
import type { ShipLike } from './ShipTypes';

/** Ships further than this from the player are not drawn (the schedule keeps running). */
const DRAW_DIST = 2600;
/** Within this distance of the ship the swell is switched off (the player's feet follow the physics body, which has no swell). */
const SWELL_OFF = 60;

/** What the ships need of the player (the Player class fits). */
export interface ShipRider {
  getWorldPosition(out: THREE.Vector3): THREE.Vector3;
  carryBy(dx: number, dy: number, dz: number, dHeading: number): void;
  readonly inVehicle: boolean;
  readonly active: boolean;
}

export interface ShipManagerDeps {
  root: THREE.Object3D;
  physics: PhysicsWorld;
  origin: FloatingOrigin;
  player: ShipRider;
  toast: (text: string) => void;
}

interface Call {
  id: ShipKind;
  model: ShipLike;
  traffic: ShipTraffic;
  body: ShipBody;
  /** Only the ferry has a gangway (the player cannot board the container ship yet). */
  gang: Gangway | null;
  gangMesh: THREE.Group | null;
  swell: number;
  /** Pose of the previous and the current physics step (for the interpolated picture). */
  px: number; pz: number; pyaw: number;
  cx: number; cz: number; cyaw: number;
}

const wrapAngle = (a: number): number => {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
};

/**
 * SH-3a/3b: the ships of the sea port. A ship is a THREE.Group at ABSOLUTE world coordinates under the world root, driven by a ShipTraffic schedule
 * (sea -> berth -> sea) in the fixed step, with ONE kinematic Rapier body (ShipBody). The player walks on it with the normal character controller; while the
 * player stands on the ship the ship's movement (and turn) is added to the player each step. Today: the passenger ferry at the east end of the container quay,
 * boarded over a gangway on the starboard side (only there while the ferry is at the quay).
 */
export class ShipManager {
  private calls: Call[] = [];
  /** OUR BOGURA: river traffic on the Jamuna */
  private river: RiverShips | null = null;
  private time = 0;
  private tmp = new THREE.Vector3();

  constructor(private readonly d: ShipManagerDeps) {
    if (Config.bogura.enabled) {
      this.river = new RiverShips(d.root); // OUR BOGURA: no sea / port, but launches, cargo vessels and country boats on the Jamuna
      return;
    }
    // both ships start at their quay (so the player finds them there) and leave one after the other: only ONE ship may move in the shared lanes at a time
    this.addCall('container', new ContainerShipModel(SHIPS.container), containerRoute(), false);
    this.addCall('ferry', new ShipModel(SHIPS.ferry, { hollow: true }), ferryRoute(), true);
  }

  private addCall(id: ShipKind, model: ShipLike, route: ShipRoute, gangway: boolean): void {
    const gang = gangway ? ferryGangway(model, route) : null;
    const body = new ShipBody(this.d.physics.RAPIER, this.d.physics.world, model, gang);
    const traffic = new ShipTraffic(route, 'berthed');
    const gangMesh = gang ? this.makeGangway(gang) : null;
    if (gangMesh) model.root.add(gangMesh);
    model.root.visible = false;
    this.d.root.add(model.root);
    const st = traffic.state;
    const c: Call = { id, model, traffic, body, gang, gangMesh, swell: Math.random() * 6, px: st.x, pz: st.z, pyaw: st.yaw, cx: st.x, cz: st.z, cyaw: st.yaw };
    this.calls.push(c);
    const o = this.d.origin.origin;
    body.place(st.x, st.z, st.yaw, o.x, o.z);
    body.setGangway(true);
    if (gangMesh) gangMesh.visible = true;
    traffic.onPhase = (p: ShipPhase): void => this.onPhase(c, p);
    traffic.canStart = (): boolean => !this.calls.some((q) => q !== c && MOVING_PHASES.includes(q.traffic.state.phase));
  }

  private makeGangway(g: Gangway): THREE.Group {
    const grp = new THREE.Group();
    const dx = g.toX - g.fromX, dy = g.y1 - g.y0;
    const len = Math.hypot(dx, dy);
    const mat = new THREE.MeshLambertMaterial({ color: 0x9aa0a6 });
    const rail = new THREE.MeshLambertMaterial({ color: 0xe0b020 });
    const slab = new THREE.Mesh(new THREE.BoxGeometry(len, 0.2, g.width), mat);
    slab.position.set(0, -0.1, 0);
    grp.add(slab);
    for (const sz of [-1, 1]) {
      const r = new THREE.Mesh(new THREE.BoxGeometry(len, 0.07, 0.07), rail);
      r.position.set(0, 1.0, sz * (g.width / 2 - 0.05));
      grp.add(r);
      for (const k of [-0.5, 0, 0.5]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.0, 0.06), rail);
        post.position.set(k * (len - 0.2), 0.5, sz * (g.width / 2 - 0.05));
        grp.add(post);
      }
    }
    grp.position.set((g.fromX + g.toX) / 2, (g.y0 + g.y1) / 2, g.z);
    grp.rotation.z = Math.atan2(dy, dx) - (dx < 0 ? Math.PI : 0); // drawn along local x, tilted to the ramp
    if (dx < 0) grp.scale.x = -1;
    return grp;
  }

  private onPhase(c: Call, p: ShipPhase): void {
    // the gangway is out only while the ferry lies at the quay
    const out = p === 'berthed';
    if (p === 'unberth') this.clearGangway(c);
    c.body.setGangway(out);
    if (c.gangMesh) c.gangMesh.visible = out;
    if (c.id !== 'ferry') return;
    if (p === 'berthed') this.d.toast('⛴️ ফেরি ঘাটে ভিড়েছে — সিঁড়ি (গ্যাংওয়ে) দিয়ে উঠুন');
    if (p === 'unberth') this.d.toast('⛴️ ফেরি ছেড়ে যাচ্ছে');
  }

  /** Someone on the gangway when it is pulled in is put just inside the door. */
  private clearGangway(c: Call): void {
    const pl = this.d.player;
    if (!c.gang || !pl.active || pl.inVehicle) return;
    pl.getWorldPosition(this.tmp);
    const st = c.traffic.state;
    const ox = this.tmp.x - st.x, oz = this.tmp.z - st.z;
    const cs = Math.cos(st.yaw), sn = Math.sin(st.yaw);
    const lx = ox * cs - oz * sn, lz = ox * sn + oz * cs; // world -> ship frame
    const g = c.gang;
    if (lx < g.fromX + 0.5 && lx > g.toX - 0.6 && Math.abs(lz - g.z) < g.width) {
      const tx = g.fromX + 2.5; // 2.5 m inside the door
      const dxl = tx - lx;
      this.d.player.carryBy(dxl * cs, 0, -dxl * sn, 0);
    }
  }

  /** Ship `i`'s current world pose (for cargo and the camera later). */
  pose(id: ShipKind): { x: number; z: number; yaw: number; phase: string } | null {
    const c = this.calls.find((q) => q.id === id);
    return c ? { x: c.traffic.state.x, z: c.traffic.state.z, yaw: c.traffic.state.yaw, phase: c.traffic.state.phase } : null;
  }

  /** 60 Hz, BEFORE the player's fixed update: move the ship and the player standing on it. */
  fixedUpdate(dt: number): void {
    const o = this.d.origin.origin;
    for (const c of this.calls) {
      const st0x = c.traffic.state.x, st0z = c.traffic.state.z, st0yaw = c.traffic.state.yaw;
      c.traffic.update(dt);
      const st = c.traffic.state;
      c.px = c.cx; c.pz = c.cz; c.pyaw = c.cyaw;
      c.cx = st.x; c.cz = st.z; c.cyaw = st.yaw;
      c.body.setPose(st.x, st.z, st.yaw, o.x, o.z);
      // carry the player standing on the ship
      const pl = this.d.player;
      if (!c.model.interior || !pl.active || pl.inVehicle) continue; // only a ship with an inside can be boarded
      pl.getWorldPosition(this.tmp);
      const spec = c.model.spec;
      const ox = this.tmp.x - st0x, oz = this.tmp.z - st0z;
      const cs = Math.cos(st0yaw), sn = Math.sin(st0yaw);
      const lx = ox * cs - oz * sn, lz = ox * sn + oz * cs; // world -> ship frame (inverse of rotation.y)
      if (Math.abs(lz) > spec.L / 2 || Math.abs(lx) > c.model.hull.halfBeamAt(lz) + 0.4 || this.tmp.y < 3.0 || this.tmp.y > c.model.topY + 2) continue;
      const dyaw = wrapAngle(st.yaw - st0yaw);
      const cs1 = Math.cos(st.yaw), sn1 = Math.sin(st.yaw);
      const nx = st.x + lx * cs1 + lz * sn1;
      const nz = st.z - lx * sn1 + lz * cs1;
      pl.carryBy(nx - this.tmp.x, 0, nz - this.tmp.z, dyaw);
    }
  }

  /** Every rendered frame. */
  update(dt: number, alpha: number, player: THREE.Vector3): void {
    this.time += dt;
    this.river?.update(dt, player);
    for (const c of this.calls) {
      const st = c.traffic.state;
      const x = c.px + (c.cx - c.px) * alpha;
      const z = c.pz + (c.cz - c.pz) * alpha;
      const yaw = c.pyaw + wrapAngle(c.cyaw - c.pyaw) * alpha;
      const dist = Math.hypot(x - player.x, z - player.z);
      const near = (st.inPort || st.phase === 'berthed') && dist < DRAW_DIST;
      c.model.root.visible = near;
      if (!near) continue;
      // a small swell, off close to the ship (the player's feet follow the physics body)
      const sw = Math.min(1, Math.max(0, (dist - SWELL_OFF) / 100)) * (st.phase === 'berthed' ? 0.5 : 1);
      const t = this.time + c.swell;
      c.model.root.position.set(x, 0.06 * sw * Math.sin(t * 0.8), z);
      c.model.root.rotation.set(0.004 * sw * Math.sin(t * 0.6), yaw, 0.006 * sw * Math.sin(t * 0.5 + 1), 'YXZ');
    }
  }

  dispose(): void {
    this.river?.dispose();
    for (const c of this.calls) {
      this.d.root.remove(c.model.root);
      c.body.dispose();
      c.model.dispose();
    }
    this.calls = [];
  }
}
