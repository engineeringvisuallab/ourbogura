// ARMY GARRISON (Roktim 2026-12-07: "Army banaw. army der akta dress thakbe. army area te thakbe. army tank, army helicopter thakbe"):
// when the player comes near the Majhira cantonment, soldiers in woodland camouflage take their posts: two gate guards, guards at the HQ,
// the helipad and the motor pool, a squad marching round the parade ground and patrols along the inner fence. Two real battle tanks
// (drivable, with the cannon) stand on the parade ground and an olive army helicopter (with rockets) on the helipad: walk up and press F.
// Soldiers carry rifles and fire back at a wanted player. Everything is built in code (no third-party models).
import * as THREE from 'three';
import type { TerrainGenerator } from '../terrain/TerrainGenerator';
import type { PeopleManager } from '../people/PeopleManager';
import type { VehicleManager } from '../vehicles/VehicleManager';
import type { HelicopterManager } from '../aircraft/HelicopterManager';
import type { Helicopter } from '../aircraft/Helicopter';
import type { Vehicle } from '../vehicles/Vehicle';
import { ARMY_LOOK } from '../people/PersonModel';
import { SPECS } from '../vehicles/VehicleSpec';
import { armyToWorld, ARMY_K } from './ArmyPlan';
import { POLICE_LOOK } from '../people/PeopleManager';
import { PROTO_POS, protoToWorld } from '../buildings/ProtoSite';

export interface GarrisonDeps {
  terrain: TerrainGenerator;
  people: PeopleManager;
  vehicles: VehicleManager;
  helis: HelicopterManager;
  playerWorld: (out: THREE.Vector3) => THREE.Vector3;
}

/** Soldiers appear inside this distance (m) from the camp centre; the tanks and the helicopter once the ground there has loaded. */
const NEAR = 520;
const K = ARMY_K;

interface Post { x: number; z: number; heading: number; route?: number[] }

export class ArmyGarrison {
  private p = new THREE.Vector3();
  private nearT = 0;
  private respawnT = 0;
  private tanks: Vehicle[] = [];
  private heli: Helicopter | null = null;
  private posts: Post[] = [];
  /** POLICE (Roktim 2026-12-07: "Police banaw"): constables on duty at the thana (Police Lines): gate sentries, a patrol along the front, two in the yard. */
  private policePosts: Post[] = [];
  private policeT = 0;

  constructor(private d: GarrisonDeps) {
    const plan = d.terrain.army.plan;
    const site = plan.site;
    const w = (x: number, z: number): { x: number; z: number } => armyToWorld(site, x, z);
    const post = (x: number, z: number, heading: number): void => { const q = w(x, z); this.posts.push({ x: q.x, z: q.z, heading: heading + site.heading }); };
    const round = (pts: [number, number][], start = 0): void => {
      const route: number[] = [];
      for (const [x, z] of pts) { const q = w(x, z); route.push(q.x, q.z); }
      const q = w(pts[start][0], pts[start][1]);
      this.posts.push({ x: q.x, z: q.z, heading: 0, route });
    };
    // gate guards (facing out of the gate, +Z local = south) and the HQ door
    post(-9, 125 * K - 3, 0);
    post(9, 125 * K - 3, 0);
    post(-6, -88 * K + 14, 0);
    post(6, -88 * K + 14, 0);
    // helipad and motor pool sentries
    post(plan.helipad.x + 15, plan.helipad.z, Math.PI / 2);
    post(70, 52, Math.PI);
    // parade ground: a squad marching round the west half in file (each starts a little further round)
    const parade: [number, number][] = [[-42, -30], [-8, -30], [-8, 14], [-42, 14]];
    for (let i = 0; i < 6; i++) {
      const pts = parade.map(([x, z]) => [x, z] as [number, number]);
      const route: number[] = [];
      for (const [x, z] of pts) { const q = w(x, z); route.push(q.x, q.z); }
      const t = i / 6, seg = Math.floor(t * 4), f = t * 4 - seg;
      const a = pts[seg], b = pts[(seg + 1) % 4];
      const q = w(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f);
      this.posts.push({ x: q.x, z: q.z, heading: 0, route });
    }
    // patrols along the inner fence
    const F: [number, number][] = [[-135, -84], [135, -84], [135, 84], [-135, 84]];
    round(F, 0);
    round(F, 2);
    round([[-100, 40], [-100, -40], [-40, -50], [-40, 40]], 1);

    const pw = (x: number, z: number): { x: number; z: number } => protoToWorld(x, z);
    for (const [x, z, h] of [[-4.5, 24, 0], [4.5, 24, 0], [-9, 6, 0.6], [9, 6, -0.6]] as [number, number, number][]) { const q = pw(x, z); this.policePosts.push({ x: q.x, z: q.z, heading: h + PROTO_POS.yaw }); }
    const route: number[] = [];
    for (const [x, z] of [[-30, 28], [30, 28]] as [number, number][]) { const q = pw(x, z); route.push(q.x, q.z); }
    route.push(route[2], route[3], route[0], route[1]); // (4 points: there and back)
    this.policePosts.push({ x: route[0], z: route[1], heading: 0, route });
  }

  update(dt: number): void {
    const site = this.d.terrain.army.plan.site;
    this.d.playerWorld(this.p);
    // police at the thana
    this.policeT -= dt;
    if (this.policeT <= 0) {
      this.policeT = 4;
      if (Math.hypot(this.p.x - PROTO_POS.x, this.p.z - PROTO_POS.z) < 420) {
        const have = this.d.people.countOnDuty('police');
        for (let i = have; i < this.policePosts.length; i++) {
          const q = this.policePosts[i];
          this.d.people.spawnOnDuty({ ...POLICE_LOOK, skin: [0xb87a56, 0x9a6642, 0xa86f4c][i % 3] }, 'police', q.x, q.z, q.heading, q.route ?? [], i < 2 ? 'smg' : 'pistol');
        }
      }
    }
    const dist = Math.hypot(this.p.x - site.cx, this.p.z - site.cz);
    if (dist > NEAR) { this.nearT = 0; return; }
    this.nearT += dt;
    // soldiers: (re)fill the posts every few seconds (the far ones were removed by the people manager when the player left)
    this.respawnT -= dt;
    if (this.respawnT <= 0) {
      this.respawnT = 4;
      const have = this.d.people.countOnDuty('soldier');
      for (let i = have; i < this.posts.length; i++) {
        const q = this.posts[i];
        const gun = i % 3 === 0 ? 'smg' : 'ak47';
        this.d.people.spawnOnDuty({ ...ARMY_LOOK, skin: [0xa86f4c, 0x8d5a3c, 0xb87a56, 0x9a6642][i % 4], bodyType: i % 5 === 0 ? 'stocky' : 'average' }, 'soldier', q.x, q.z, q.heading, q.route ?? [], gun);
      }
    }
    // the tanks and the helicopter: once, after the ground colliders of the camp have loaded
    if (this.nearT > 3 && this.tanks.length === 0) {
      const plan = this.d.terrain.army.plan;
      for (const [x, z] of [[28, 0], [40, -22]] as [number, number][]) {
        const q = armyToWorld(site, x, z);
        const v = this.d.vehicles.park(SPECS.tank, q.x, q.z, site.heading + Math.PI);
        this.tanks.push(v);
      }
      const h = armyToWorld(site, plan.helipad.x, plan.helipad.z);
      this.heli = this.d.helis.spawn(new THREE.Vector3(h.x, this.d.terrain.heightAt(h.x, h.z) + 1.5, h.z), site.heading + Math.PI / 2);
      this.heli.model.setLivery(0x4a5232, 0x1d2114);
    }
  }
}
