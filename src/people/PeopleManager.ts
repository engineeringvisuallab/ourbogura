import { randomRoadSpot } from '../bogura/OsmRoads';
import * as THREE from 'three';
import type { Player } from '../characters';
import type { FloatingOrigin } from '../world/FloatingOrigin';
import type { TerrainGenerator } from '../terrain';
import type { Obstacle } from '../traffic/AIDriver';
import type { RoadGraph, RoadPoint } from '../traffic/RoadGraph';
import type { VehicleManager } from '../vehicles';
import type { Vehicle } from '../vehicles/Vehicle';
import { Config } from '../core/Config';
import { Person, type PersonRole } from './Person';
import type { RailNetwork } from '../rail/RailNetwork';
import { stationAccesses, type StationAccess } from '../rail/StationAccess';
import { alightSpot } from '../trains/TrainRide';
import { CONSIST } from '../trains/TrainConfig';
import type { TrainManager } from '../trains/TrainManager';
import type { Train } from '../trains/TrainSim';
import { randomAppearance, type Appearance } from './PersonModel';
import { rayVsPerson } from '../combat/Hit';
import { weaponSpec, type WeaponId } from '../combat/Weapons';
import type { CombatHooks } from '../combat/CombatHooks';

export const POLICE_LOOK: Appearance = {
  skin: 0xb87a56, hair: 0x111111, shirt: 0x2a4a86, pants: 0x14213d, shoes: 0x101010,
  scale: 1.02, headwear: 'cap', headwearColor: 0x14213d, vest: false,
};

export interface PeopleDeps {
  scene: THREE.Scene;
  terrain: TerrainGenerator;
  origin: FloatingOrigin;
  graph: RoadGraph;
  vehicles: VehicleManager;
  player: Player;
}

/** Owner of a stolen car: gives up after this many seconds, or when the car is this far (m) away. */
const RETAKE_GIVE_UP_S = 90;
const RETAKE_LOSE_DIST = 95;

const STATION_CLEAR = 16;
/** Chance that somebody who has finished standing around goes to a railway station, how near (m) a station stair must be, and how many people may stand on one platform side. */
const STATION_SHARE = 0.35;
const STATION_RANGE = 450;
const tmpPt: RoadPoint = { x: 0, z: 0, y: 0, hx: 0, hz: 0 };
/** Offsets (x, z pairs, m) probed for a bridge deck under / beside a person who stepped out of a car on a bridge. */
const DECK_PROBES = [0, 0, 2.5, 0, -2.5, 0, 0, 2.5, 0, -2.5];

/**
 * Everybody who is not sitting in a vehicle: people walking along the road edges, people wandering around the
 * city zones, people who just got thrown out of a car. People are cheap (no physics body): they are snapped to
 * the ground and the cars brake for them. They appear around the player and disappear far away.
 * Drivers are people too - TrafficManager makes them (createPerson) and they live inside their vehicle.
 */
export class PeopleManager {
  /** People on foot. */
  readonly onFoot: Person[] = [];
  private spawnTimer = 0;
  private policeTimer = 0;
  /** Guns, wanted level, effects (set by the Engine; without it nobody has a gun - the old behaviour). */
  private combat: CombatHooks | null = null;
  private tmpA = new THREE.Vector3();
  private tmpB = new THREE.Vector3();
  private sc;
  private tmpV = new THREE.Vector3();
  /** Railway stations: the stairs people use, the trains they board / leave (null until the Engine calls setStations). */
  private st: { rail: RailNetwork; trains: TrainManager; accesses: StationAccess[] } | null = null;
  private focusX = 0;
  private focusZ = 0;
  /** RAIN strength 0..1 (set by the Engine every frame): people open their umbrellas. */
  private rain = 0;

  constructor(private d: PeopleDeps) {
    this.sc = d.terrain.makeSample();
  }

  /** People walk to the stations: up the stairs, wait on the platform and board the standing trains; people who step out of a train walk down. */
  setStations(rail: RailNetwork, trains: TrainManager): void {
    this.st = { rail, trains, accesses: stationAccesses(rail, (x, z) => this.d.terrain.heightAt(x, z)) };
    trains.fleet.listeners.push((n) => {
      if (n.kind === 'arrive') this.alight(n.train);
    });
  }

  get count(): number {
    return this.onFoot.length;
  }

  setCombat(h: CombatHooks): void {
    this.combat = h;
  }

  /** People who are alive (bodies on the ground do not count). */
  private get aliveCount(): number {
    let n = 0;
    for (const p of this.onFoot) if (p.role !== 'police' && p.role !== 'soldier' && !p.dead && !p.worker) n++;
    return n;
  }

  /** A new person who is not in the world yet (a driver, or a pedestrian about to be placed). */
  createPerson(): Person {
    return new Person(randomAppearance(Math.random));
  }

  /** A separate seated driver used by police pursuit vehicles (not added to the pedestrian population). */
  createPoliceDriver(): Person {
    const p = new Person({ ...POLICE_LOOK, skin: Math.random() < 0.5 ? 0xb87a56 : 0x9a6642 });
    p.role = 'police';
    p.weapon = 'smg';
    p.model.setGun('smg');
    return p;
  }

  /** Put a person on the ground at a world position (thrown out of a car, or freshly spawned). */
  adopt(p: Person, world: THREE.Vector3, task: 'idle' | 'flee' | 'wander' | 'sidewalk' | 'station' | 'work' | 'retake'): void {
    p.vehicle = null;
    p.world.copy(world);
    // stepped out on a bridge / elevated road: he keeps walking on the deck (not snapped down to the ground below)
    p.deckY = task === 'station' || task === 'work' ? null : this.deckNear(world.x, world.z, world.y) === null ? null : world.y;
    p.task = task;
    p.timer = task === 'flee' ? 4 + Math.random() * 2 : 0;
    p.model.setSeated(false);
    p.model.root.scale.setScalar(p.model.look.scale);
    p.model.root.rotation.set(0, p.heading, 0);
    this.d.scene.add(p.model.root);
    this.onFoot.push(p);
    this.place(p);
  }

  /** Person leaves the world for good (also called for the driver of a removed car). */
  dispose(p: Person): void {
    p.model.root.removeFromParent();
    p.model.dispose();
    const i = this.onFoot.indexOf(p);
    if (i >= 0) this.onFoot.splice(i, 1);
  }

  /** Every person on foot (and the player, if walking) as something a driver must not hit. */
  collectObstacles(out: Obstacle[]): void {
    for (const p of this.onFoot) {
      if (p.dead) continue;
      out.push({ x: p.world.x, z: p.world.z, vx: Math.sin(p.heading) * p.speed, vz: Math.cos(p.heading) * p.speed, r: 0.45, kind: 'person', ref: p });
    }
    const pl = this.d.player;
    if (pl.active && !pl.inVehicle) {
      pl.getWorldPosition(this.tmpV);
      out.push({ x: this.tmpV.x, z: this.tmpV.z, vx: pl.vel.x, vz: pl.vel.z, r: 0.5, kind: 'person', ref: pl });
    }
  }

  /** How hard it rains (0 = dry). Most people open an umbrella when it gets stronger than their own limit (0.1 .. 0.18). */
  setRain(level: number): void {
    this.rain = level;
  }

  update(dt: number, focus: THREE.Vector3): void {
    const T = Config.people;
    this.focusX = focus.x;
    this.focusZ = focus.z;
    // ---- spawn / despawn around the player ----
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0 && this.aliveCount < T.target && this.d.player.active) {
      this.spawnTimer = T.spawnEvery;
      this.trySpawn(focus);
    }
    for (let i = this.onFoot.length - 1; i >= 0; i--) {
      const p = this.onFoot[i];
      const dist = Math.hypot(p.world.x - focus.x, p.world.z - focus.z);
      if (dist > T.despawnRadius) {
        this.dispose(p);
        continue;
      }
      if (p.dead) {
        p.deadT += dt;
        if (p.deadT > Config.combat.deadLinger) {
          this.dispose(p);
          continue;
        }
      } else {
        this.think(p, dt);
        if (p.vehicle) continue; // he just climbed back into his car (the vehicle owns the body now)
      }
      this.place(p);
      p.model.setUmbrella(this.rain > 0.1 + 0.08 * p.umbrellaRoll && p.umbrellaRoll < 0.8 && !p.dead);
      // far away: the cheaper mesh, and the animation only every 3rd frame (the same skeleton, nobody sees the difference)
      p.model.setLod(dist > 70 ? 1 : 0);
      if (dist > 120) {
        p.animAcc += dt;
        if (++p.animTick % 3 === 0) {
          p.model.update(p.animAcc, p.speed, p.mode);
          p.animAcc = 0;
        }
      } else {
        p.model.update(dt, p.speed, p.mode);
      }
    }
    if (this.combat) this.updatePolice(dt, focus);
  }

  /** Road height of a bridge / elevated road under (x, z) (or 2.5 m beside it) that is within ~1.2 m of `y`, else null. */
  private deckNear(x: number, z: number, y: number): number | null {
    const roads = this.d.terrain.roads;
    for (let i = 0; i < DECK_PROBES.length; i += 2) {
      const r = roads.roadHeightAt(x + DECK_PROBES[i], z + DECK_PROBES[i + 1]);
      if (r !== null && Math.abs(r - y) < 1.2) return r;
    }
    return null;
  }

  /** Where the feet are at (x, z): on the deck while the person is on a bridge, else on the terrain. Leaving the deck puts him on the ground. */
  private footY(p: Person, x: number, z: number): number {
    if (p.deckY !== null) {
      const r = this.deckNear(x, z, p.deckY);
      if (r !== null) {
        p.deckY = r;
        return r;
      }
      p.deckY = null;
    }
    return this.d.terrain.heightAt(x, z);
  }

  /** `passable` for somebody who may stand on a bridge: on the deck he can go wherever the deck goes (the ground / river below does not matter). */
  private passableFor(p: Person, x: number, z: number): boolean {
    if (p.deckY !== null) return this.deckNear(x, z, p.deckY) !== null;
    return this.passable(x, z);
  }

  private place(p: Person): void {
    const o = this.d.origin.origin;
    p.model.root.position.set(p.world.x - o.x, p.world.y, p.world.z - o.z);
    p.model.setHeading(p.heading, 1 / 30);
  }

  // ------------------------------------------------------------------ spawning
  private trySpawn(focus: THREE.Vector3): void {
    const T = Config.people;
    // near a station: some people are already waiting on the platform
    if (this.st && Math.random() < 0.3 && this.spawnOnPlatform(focus)) return;
    if (Config.bogura.enabled) { this.trySpawnOsm(focus); return; }
    const g = this.d.graph;
    const inCity = this.d.terrain.sites.some((s) => Math.hypot(s.x - focus.x, s.z - focus.z) < s.coreRadius + 250);
    for (let attempt = 0; attempt < 8; attempt++) {
      const wander = inCity && Math.random() < T.wanderShare;
      const p = this.createPerson();
      if (wander) {
        const a = Math.random() * Math.PI * 2;
        const r = T.spawnMin + Math.random() * (T.spawnMax - T.spawnMin);
        const x = focus.x + Math.cos(a) * r;
        const z = focus.z + Math.sin(a) * r;
        if (!this.walkable(x, z)) continue;
        this.tmpV.set(x, this.d.terrain.heightAt(x, z), z);
        p.heading = Math.random() * Math.PI * 2;
        this.adopt(p, this.tmpV, 'idle');
        p.timer = Math.random() * 3;
        this.maybeArm(p);
        return;
      }
      const spot = g.randomSpotInRing(focus.x, focus.z, T.spawnMin, T.spawnMax, Math.random);
      if (!spot) continue;
      const dir: 1 | -1 = Math.random() < 0.5 ? 1 : -1;
      const side: 1 | -1 = Math.random() < 0.5 ? 1 : -1;
      const lateral = this.walkLateral(spot.roadId, spot.s, side);
      g.at(spot.roadId, spot.s, 1, lateral, tmpPt);
      const dist = Math.hypot(tmpPt.x - focus.x, tmpPt.z - focus.z);
      if (dist < T.spawnMin || dist > T.spawnMax) continue;
      if (g.onBridge(spot.roadId, spot.s) || this.nearStation(spot.roadId, spot.s, STATION_CLEAR)) continue;
      p.roadId = spot.roadId;
      p.s = spot.s;
      p.dir = dir;
      p.side = side;
      p.heading = Math.atan2(tmpPt.hx * dir, tmpPt.hz * dir);
      this.tmpV.set(tmpPt.x, tmpPt.y + 0.05 + this.walkLift, tmpPt.z);
      this.adopt(p, this.tmpV, 'sidewalk');
      this.maybeArm(p);
      return;
    }
  }

  /** OUR BOGURA: somebody at the side of an OSM road (on the verge, facing along the road or across it), who then stands around and strolls like everybody. */
  private trySpawnOsm(focus: THREE.Vector3): void {
    const T = Config.people;
    for (let attempt = 0; attempt < 8; attempt++) {
      const spot = randomRoadSpot(focus.x, focus.z, T.spawnMin, T.spawnMax, Math.random, (L) => !L.bridge);
      if (!spot) return;
      const p = spot.L.p, k = spot.v * 2;
      const dx = p[k + 2] - p[k], dz = p[k + 3] - p[k + 1], l = Math.hypot(dx, dz) || 1;
      const side = Math.random() < 0.5 ? 1 : -1;
      const off = spot.L.w / 2 + 0.8 + Math.random() * 2.5;
      const x = spot.x + (dz / l) * off * side, z = spot.z - (dx / l) * off * side;
      if (!this.walkable(x, z)) continue;
      const person = this.createPerson();
      this.tmpV.set(x, this.d.terrain.heightAt(x, z), z);
      person.heading = Math.random() < 0.7 ? Math.atan2(dx, dz) + (Math.random() < 0.5 ? 0 : Math.PI) : Math.random() * Math.PI * 2;
      this.adopt(person, this.tmpV, 'idle');
      person.timer = Math.random() * 4;
      this.maybeArm(person);
      return;
    }
  }

  private nearStation(roadId: number, s: number, clear: number): boolean {
    for (const st of this.d.graph.stations(roadId)) if (Math.abs(st.s - s) < clear) return true;
    return false;
  }

  /** Open ground a person may walk on: not water, not asphalt, not too steep. */
  private walkable(x: number, z: number): boolean {
    const t = this.d.terrain;
    t.sample(x, z, this.sc);
    if (!Number.isNaN(this.sc.water) && this.sc.h < this.sc.water + 0.4) return false;
    if (t.roads.surfaceAt(x, z) === 1) return false;
    const h = this.sc.h;
    const dx = t.heightAt(x + 1.5, z) - h;
    const dz = t.heightAt(x, z + 1.5) - h;
    return Math.hypot(dx, dz) / 1.5 < 0.7;
  }

  // ------------------------------------------------------------------ behaviour
  private think(p: Person, dt: number): void {
    // a fast vehicle coming at us -> get out of its way
    if (p.task !== 'flee' && p.task !== 'attack' && p.task !== 'retake' && !(p.task === 'station' && p.stPhase !== 'toFoot') && this.dodge(p)) p.task = 'flee';
    if (this.combat && p.role !== 'civilian' && p.task !== 'attack') this.checkAggro(p, dt);

    switch (p.task) {
      case 'idle':
        p.speed = 0;
        p.mode = 'idle';
        p.timer -= dt;
        if (p.timer <= 0) {
          if (p.post) p.task = p.post.route.length >= 4 ? 'patrol' : 'guard'; // on duty: back to the post / round
          else this.startWander(p);
        }
        break;
      case 'guard':
        this.guard(p, dt);
        break;
      case 'patrol':
        this.patrol(p, dt);
        break;
      case 'flee':
        p.timer -= dt;
        p.speed = Config.people.run;
        p.mode = 'run';
        this.move(p, dt, true);
        if (p.timer <= 0) {
          p.task = 'idle';
          p.timer = 1 + Math.random() * 2;
        }
        break;
      case 'attack':
        this.attack(p, dt);
        break;
      case 'engage':
        this.engage(p, dt);
        break;
      case 'retake':
        this.retake(p, dt);
        break;
      case 'wander':
        this.wander(p, dt);
        break;
      case 'work':
        if (this.workHook) this.workHook(p, dt);
        else p.task = 'idle';
        break;
      case 'station':
        this.stationWalk(p, dt);
        break;
      case 'sidewalk':
        this.sidewalk(p, dt);
        break;
      default:
        break;
    }
  }

  /** Step sideways away from a vehicle that is coming at us fast. Returns true if we must run. */
  private dodge(p: Person): boolean {
    for (const v of this.d.vehicles.vehicles) {
      if (!v.enabled || Math.abs(v.forwardSpeed) < 3) continue;
      v.forwardVector(this.tmpV);
      const fx = this.tmpV.x;
      const fz = this.tmpV.z;
      v.physWorld(this.tmpV);
      const rx = p.world.x - this.tmpV.x;
      const rz = p.world.z - this.tmpV.z;
      const dir = Math.sign(v.forwardSpeed);
      const hl = Math.hypot(fx, fz) || 1;
      const along = ((rx * fx + rz * fz) / hl) * dir;
      const lat = (rx * fz - rz * fx) / hl;
      if (along > 0 && along < 5 + Math.abs(v.forwardSpeed) * 0.9 && Math.abs(lat) < 2.6) {
        // run to the side we are already on
        const side = lat >= 0 ? 1 : -1;
        p.heading = Math.atan2(fz / hl * side, -fx / hl * side);
        p.timer = 1.6;
        return true;
      }
    }
    return false;
  }

  /** ROADS STEP 3: set by walkLateral: how far (m) the walk line is above the road surface (the raised footpath of a city road, else 0). */
  private walkLift = 0;

  /** Lateral offset of the walk line of a sidewalk walker. City road: on the raised footpath behind the tree pits; country road: as before. */
  private walkLateral(roadId: number, s: number, side: 1 | -1): number {
    const g = this.d.graph;
    const r = g.roads[roadId];
    g.at(roadId, s, 1, side * (r.halfWidth + 0.5), tmpPt);
    if (this.d.terrain.roads.cityWalkAt(tmpPt.x, tmpPt.z)) {
      this.walkLift = Config.city.footpath.height;
      return side * (r.halfWidth + Config.city.footpath.walkOffset);
    }
    this.walkLift = 0;
    return side * (r.halfWidth + r.shoulder * 0.55 + 0.2);
  }

  private sidewalk(p: Person, dt: number): void {
    const g = this.d.graph;
    const r = g.roads[p.roadId];
    p.speed = p.pace;
    p.mode = 'walk';
    const next = p.s + p.dir * p.pace * dt;
    let turn = next < 2 || next > r.length - 2 || g.onBridge(p.roadId, next);
    if (!turn) {
      for (const st of g.stations(p.roadId)) {
        const dn = Math.abs(st.s - next);
        if (dn < STATION_CLEAR && dn < Math.abs(st.s - p.s)) {
          turn = true;
          break;
        }
      }
    }
    if (turn) {
      p.dir = (p.dir === 1 ? -1 : 1) as 1 | -1;
      p.task = Math.random() < 0.5 ? 'idle' : 'sidewalk';
      p.timer = 2 + Math.random() * 6;
      if (p.task === 'sidewalk') p.timer = 0;
      return;
    }
    p.s = next;
    const lateral = this.walkLateral(p.roadId, p.s, p.side);
    g.at(p.roadId, p.s, 1, lateral, tmpPt);
    p.world.set(tmpPt.x, tmpPt.y + 0.05 + this.walkLift, tmpPt.z);
    p.heading = Math.atan2(tmpPt.hx * p.dir, tmpPt.hz * p.dir);
    // now and then stop and look around
    if (Math.random() < dt * 0.02) {
      p.task = 'idle';
      p.timer = 2 + Math.random() * 6;
      p.mode = 'idle';
      p.speed = 0;
    }
  }

  private startWander(p: Person): void {
    // some people go to a railway station
    if (this.st && p.role === 'civilian' && Math.random() < STATION_SHARE) {
      const a = this.nearestAccess(p.world.x, p.world.z, STATION_RANGE);
      if (a) {
        p.access = a;
        p.stPhase = 'toFoot';
        p.task = 'station';
        p.timer = 150;
        return;
      }
    }
    // somebody standing at the roadside keeps walking the roadside; everybody else picks a spot nearby
    if (p.roadId >= 0 && p.world.y > -1e8 && p.vehicle === null && this.d.graph.roads[p.roadId] && p.task === 'idle' && p.timer <= 0 && this.onRoadEdge(p)) {
      p.task = 'sidewalk';
      return;
    }
    const a = Math.random() * Math.PI * 2;
    const r = 8 + Math.random() * 35;
    p.goalX = p.world.x + Math.cos(a) * r;
    p.goalZ = p.world.z + Math.sin(a) * r;
    p.task = 'wander';
  }

  /** True while the person is standing at the road edge he was spawned on (sidewalk walkers only). */
  private onRoadEdge(p: Person): boolean {
    if (p.roadId < 0) return false;
    const lat = this.walkLateral(p.roadId, p.s, p.side);
    this.d.graph.at(p.roadId, p.s, 1, lat, tmpPt);
    return Math.hypot(tmpPt.x - p.world.x, tmpPt.z - p.world.z) < 1.5;
  }

  private wander(p: Person, dt: number): void {
    const dx = p.goalX - p.world.x;
    const dz = p.goalZ - p.world.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 1.2) {
      p.task = 'idle';
      p.timer = 2 + Math.random() * 8;
      p.speed = 0;
      p.mode = 'idle';
      return;
    }
    p.heading = Math.atan2(dx, dz);
    p.speed = p.pace;
    p.mode = 'walk';
    this.move(p, dt, false);
  }

  /** Move along the current heading on open ground; stops when something (water, road, cliff) is in the way. */
  private move(p: Person, dt: number, running: boolean): void {
    const sp = running ? Config.people.run : p.pace;
    const nx = p.world.x + Math.sin(p.heading) * sp * dt;
    const nz = p.world.z + Math.cos(p.heading) * sp * dt;
    // (somebody who ended up ON the asphalt is allowed to walk off it)
    if (p.task === 'wander' && !this.walkable(nx, nz) && this.walkable(p.world.x, p.world.z)) {
      p.task = 'idle';
      p.timer = 1 + Math.random() * 3;
      p.speed = 0;
      p.mode = 'idle';
      return;
    }
    p.world.x = nx;
    p.world.z = nz;
    p.world.y = p.deckY !== null ? this.footY(p, nx, nz) : this.d.terrain.heightAt(nx, nz) + (this.d.terrain.roads.cityWalkAt(nx, nz) ? Config.city.footpath.height : 0); // ROADS STEP 3: the raised footpath (on a bridge deck: the deck)
  }

  // ------------------------------------------------------------------ railway stations
  /** The stair whose foot is nearest to (x, z) within `range` m, or null. */
  private nearestAccess(x: number, z: number, range: number): StationAccess | null {
    let best: StationAccess | null = null;
    let bd = range;
    for (const a of this.st?.accesses ?? []) {
      const d = Math.hypot(a.foot.x - x, a.foot.z - z);
      if (d < bd) {
        bd = d;
        best = a;
      }
    }
    return best;
  }

  /** A person already standing on a platform within sight range of the player (not closer than the normal spawn distance). */
  private spawnOnPlatform(focus: THREE.Vector3): boolean {
    const T = Config.people;
    const a = this.nearestAccess(focus.x, focus.z, T.spawnMax + 60);
    if (!a) return false;
    const off = (Math.random() * 2 - 1) * 55;
    const x = a.top.x + a.tx * off + (Math.random() - 0.5) * 2;
    const z = a.top.z + a.tz * off + (Math.random() - 0.5) * 2;
    const dist = Math.hypot(x - focus.x, z - focus.z);
    if (dist < T.spawnMin || dist > T.spawnMax) return false;
    const p = this.createPerson();
    p.heading = Math.atan2(-a.ox, -a.oz);
    this.tmpV.set(x, a.top.y, z);
    this.adopt(p, this.tmpV, 'station');
    p.access = a;
    p.stPhase = 'wait';
    p.timer = 15 + Math.random() * 45;
    return true;
  }

  /** A train has stopped: a few passengers step out next to some of its cars and walk to the stair. */
  private alight(t: Train): void {
    const st = this.st;
    if (!st || this.aliveCount >= Config.people.target + 6) return;
    const fleet = st.trains.fleet;
    const n = 1 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      const spot = alightSpot(st.rail, fleet, (x, z) => this.d.terrain.heightAt(x, z), t, 1 + Math.floor(Math.random() * (CONSIST.length - 1)));
      if (!spot) return;
      if (Math.hypot(spot.x - this.focusX, spot.z - this.focusZ) > Config.people.spawnMax + 150) return;
      const a = this.nearestAccessTo(spot.x, spot.z);
      if (!a) return;
      const p = this.createPerson();
      p.heading = Math.random() * Math.PI * 2;
      this.tmpV.set(spot.x + (Math.random() - 0.5) * 1.5, a.top.y, spot.z + (Math.random() - 0.5) * 1.5);
      this.adopt(p, this.tmpV, 'station');
      p.access = a;
      p.stPhase = 'toTop';
      p.timer = 150;
    }
  }

  /** The stair whose head is nearest to a point on a platform. */
  private nearestAccessTo(x: number, z: number): StationAccess | null {
    let best: StationAccess | null = null;
    let bd = 60;
    for (const a of this.st?.accesses ?? []) {
      const d = Math.hypot(a.top.x - x, a.top.z - z);
      if (d < bd) {
        bd = d;
        best = a;
      }
    }
    return best;
  }

  /** Walk towards (x, z) at `speed` m/s, face the way; returns the distance left. */
  private walkTo(p: Person, x: number, z: number, speed: number, dt: number): number {
    const dx = x - p.world.x;
    const dz = z - p.world.z;
    const d = Math.hypot(dx, dz);
    if (d > 0.001) {
      p.heading = Math.atan2(dx, dz);
      const step = Math.min(d, speed * dt);
      p.world.x += (dx / d) * step;
      p.world.z += (dz / d) * step;
    }
    p.speed = speed;
    p.mode = 'walk';
    return d;
  }

  /** The whole trip: to the foot of the stair, up, along the platform, wait (board a standing train), or down and away. */
  private stationWalk(p: Person, dt: number): void {
    const a = p.access;
    if (!a || !this.st) {
      p.task = 'idle';
      p.timer = 1;
      return;
    }
    p.timer -= dt;
    switch (p.stPhase) {
      case 'toFoot': {
        // the entrance sign stands 1.2 m beyond the last step: walk through it onto the first step
        const d = this.walkTo(p, a.foot.x + a.ox * 1.2, a.foot.z + a.oz * 1.2, p.pace, dt);
        p.world.y = this.d.terrain.heightAt(p.world.x, p.world.z);
        if (d < 0.4) {
          p.stPhase = 'climb';
          p.stIdx = a.steps.length - 1;
        } else if (p.timer <= 0) this.leaveStation(p);
        break;
      }
      case 'climb': {
        const s = a.steps[p.stIdx];
        const d = this.walkTo(p, s.x, s.z, p.pace * 0.85, dt);
        p.world.y += (s.y - p.world.y) * Math.min(1, dt * 8);
        if (d < 0.15) {
          p.world.y = s.y;
          p.stIdx--;
          if (p.stIdx < 0) {
            p.stPhase = 'platform';
            const off = (Math.random() * 2 - 1) * 55;
            p.goalX = a.top.x + a.tx * off;
            p.goalZ = a.top.z + a.tz * off;
          }
        }
        break;
      }
      case 'platform': {
        p.world.y = a.top.y;
        const d = this.walkTo(p, p.goalX, p.goalZ, p.pace, dt);
        if (d < 0.4) {
          p.stPhase = 'wait';
          p.timer = 15 + Math.random() * 45;
        }
        break;
      }
      case 'wait': {
        p.world.y = a.top.y;
        p.speed = 0;
        p.mode = 'idle';
        p.heading = Math.atan2(-a.ox, -a.oz);
        // a train standing next to the platform: get on (the person leaves the world)
        for (const t of this.st.trains.trains) {
          if (t.state !== 'dwell') continue;
          if (this.st.trains.distanceTo(t, p.world.x, p.world.z) < 22) {
            this.dispose(p);
            return;
          }
        }
        if (p.timer <= 0) {
          p.stPhase = 'down';
          p.stIdx = 0;
        }
        break;
      }
      case 'toTop': {
        p.world.y = a.top.y;
        const d = this.walkTo(p, a.top.x, a.top.z, p.pace, dt);
        if (d < 0.5) {
          p.stPhase = 'down';
          p.stIdx = 0;
        }
        break;
      }
      case 'down': {
        const s = a.steps[p.stIdx];
        const d = this.walkTo(p, s.x, s.z, p.pace * 0.85, dt);
        p.world.y += (s.y - p.world.y) * Math.min(1, dt * 8);
        if (d < 0.15) {
          p.world.y = s.y;
          p.stIdx++;
          if (p.stIdx >= a.steps.length) {
            p.world.y = this.d.terrain.heightAt(p.world.x, p.world.z);
            this.leaveStation(p);
          }
        }
        break;
      }
    }
  }

  private leaveStation(p: Person): void {
    p.access = null;
    p.task = 'idle';
    p.timer = 1 + Math.random() * 3;
    p.speed = 0;
    p.mode = 'idle';
    p.world.y = this.d.terrain.heightAt(p.world.x, p.world.z);
  }

  // ------------------------------------------------------------------ guns
  /** Some people carry a gun and want to kill the player. */
  private maybeArm(p: Person): void {
    if (!this.combat || Math.random() > Config.combat.thugShare) return;
    p.role = 'thug';
    const roll = Math.random();
    this.giveGun(p, roll < 0.34 ? 'pistol' : roll < 0.52 ? 'combatPistol' : roll < 0.72 ? 'microSmg' : roll < 0.9 ? 'smg' : 'shotgun');
  }

  private giveGun(p: Person, w: WeaponId): void {
    p.weapon = w;
    p.model.setGun(w);
  }

  /** An armed person (or police while the player is wanted) notices the player and attacks. */
  // ------------------------------------------------------------------ ARMY / POLICE ON DUTY (2026-12-07)

  /**
   * A soldier or policeman on duty: `route` empty = a guard at a post facing `heading`; otherwise a patrol round the route points
   * (world x, z pairs) with a short stop at each. They do not wander off and come back to their duty after a fight.
   */
  spawnOnDuty(look: Appearance, role: PersonRole, x: number, z: number, heading: number, route: number[], gun: WeaponId | null): Person {
    const p = new Person(look);
    p.role = role;
    p.heading = heading;
    p.post = { heading, route, i: 0, wait: Math.random() * 3 };
    this.tmpV.set(x, this.d.terrain.heightAt(x, z), z);
    this.adopt(p, this.tmpV, 'idle');
    p.task = route.length >= 4 ? 'patrol' : 'guard';
    if (gun) this.giveGun(p, gun);
    return p;
  }

  /** People on duty (soldiers / police with a post) still standing. */
  countOnDuty(role: PersonRole): number {
    let n = 0;
    for (const q of this.onFoot) if (q.role === role && q.post && !q.dead) n++;
    return n;
  }

  private nearPlayer(p: Person, r: number): boolean {
    this.combat!.playerWorld(this.tmpA);
    return Math.hypot(this.tmpA.x - p.world.x, this.tmpA.z - p.world.z) < r;
  }

  private guard(p: Person, dt: number): void {
    p.speed = 0;
    p.mode = 'idle';
    const post = p.post!;
    const d = Math.atan2(Math.sin(post.heading - p.heading), Math.cos(post.heading - p.heading));
    p.heading += d * Math.min(1, dt * 3);
  }

  private patrol(p: Person, dt: number): void {
    const post = p.post!;
    const r = post.route;
    if (post.wait > 0) {
      post.wait -= dt;
      p.speed = 0;
      p.mode = 'idle';
      return;
    }
    const tx = r[post.i * 2], tz = r[post.i * 2 + 1];
    const dx = tx - p.world.x, dz = tz - p.world.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.8) {
      post.i = (post.i + 1) % (r.length / 2);
      post.wait = 2 + Math.random() * 4;
      return;
    }
    const want = Math.atan2(dx, dz);
    const d = Math.atan2(Math.sin(want - p.heading), Math.cos(want - p.heading));
    p.heading += d * Math.min(1, dt * 4);
    p.speed = p.pace;
    p.mode = 'walk';
    this.move(p, dt, false);
  }

  private checkAggro(p: Person, dt: number): void {
    const c = this.combat!;
    if (p.dead || p.task === 'flee') return;
    if (p.role === 'police' || p.role === 'soldier') {
      if (c.wanted.stars > 0 && (p.role === 'police' || this.nearPlayer(p, 140))) { p.foe = null; this.startAttack(p); return; }
      // ARMED CRIMINALS: police and soldiers go after a thug they can see (twice a second)
      if (p.task === 'engage') return;
      p.losT -= dt;
      if (p.losT > 0) return;
      p.losT = 0.5;
      const range = p.role === 'soldier' ? 160 : 110;
      let best: Person | null = null, bd = range;
      for (const q of this.onFoot) {
        if (q.role !== 'thug' || q.dead || q.vehicle) continue;
        const d = Math.hypot(q.world.x - p.world.x, q.world.z - p.world.z);
        if (d < bd) { bd = d; best = q; }
      }
      if (best) {
        p.foe = best;
        p.task = 'engage';
        p.fireT = 0.6 + Math.random() * 0.6;
        if (best.task !== 'attack') { best.task = 'flee'; best.timer = 5 + Math.random() * 4; } // the criminal runs for it
      }
      return;
    }
    p.losT -= dt;
    if (p.losT > 0) return;
    p.losT = 0.4;
    c.playerWorld(this.tmpA);
    const dist = Math.hypot(this.tmpA.x - p.world.x, this.tmpA.z - p.world.z);
    if (dist > Config.combat.sightRange) return;
    this.eyes(p, this.tmpB);
    if (!c.blocked(this.tmpB, this.tmpA)) this.startAttack(p);
  }

  /** POLICE / ARMY against an armed criminal: run to firing range, shoot (real hits), chase when he runs; back to duty when he is down or gone. */
  private engage(p: Person, dt: number): void {
    const c = this.combat;
    const f = p.foe;
    if (!c || !p.weapon || !f || f.dead || !this.onFoot.includes(f)) {
      if (f?.dead) this.alarm(f.world, f);
      p.foe = null;
      p.model.setAiming(false);
      p.task = 'idle';
      p.timer = 2;
      p.speed = 0;
      p.mode = 'idle';
      return;
    }
    const dx = f.world.x - p.world.x, dz = f.world.z - p.world.z, dist = Math.hypot(dx, dz);
    if (dist > 260) { p.foe = null; p.task = 'idle'; p.timer = 2; p.model.setAiming(false); return; }
    if (dist > 22) {
      this.chase(p, f.world.x, f.world.z, Config.people.run * 0.9, dt);
      return;
    }
    p.heading = Math.atan2(dx, dz);
    p.speed = 0;
    p.mode = 'idle';
    p.model.setAiming(true);
    p.fireT -= dt;
    if (p.fireT > 0) return;
    const w = weaponSpec(p.weapon);
    p.fireT = (w.auto ? 0.5 : 0.8) + Math.random() * 0.6;
    const o = this.d.origin.origin, sc = p.model.look.scale, fx = Math.sin(p.heading), fz = Math.cos(p.heading);
    const muzzle = this.tmpB.set(p.world.x - o.x + fx * (0.55 + w.gunLength) + fz * -0.3, p.world.y + 1.4 * sc, p.world.z - o.z + fz * (0.55 + w.gunLength) + fx * 0.3);
    const hit = Math.random() < Math.max(0.25, 0.7 - dist * 0.015);
    const miss = hit ? 0 : 0.8 + Math.random() * 1.5, a = Math.random() * Math.PI * 2;
    const end = new THREE.Vector3(f.world.x - o.x + Math.cos(a) * miss, f.world.y + 1.1, f.world.z - o.z + Math.sin(a) * miss);
    c.effects.tracer(muzzle, end);
    c.effects.muzzleFlash(muzzle);
    c.playerWorld(this.tmpA);
    c.audio.shot(w.id, Math.hypot(this.tmpA.x - p.world.x, this.tmpA.z - p.world.z));
    p.model.kick(Math.min(1.3, 0.5 + w.damage / 50));
    if (hit) {
      c.effects.hitPuff(end, this.tmpA.set(dx, 0, dz).normalize());
      this.damage(f, w.damage, Math.random() < 0.15, false, { x: dx, z: dz });
      if (!f.dead && f.task !== 'flee') { f.task = 'flee'; f.timer = 4; }
    } else c.effects.impact(end, 0x9a8a68, 3);
  }

  private startAttack(p: Person): void {
    if (p.task === 'attack' || p.dead) return;
    p.task = 'attack';
    p.fireT = 0.5 + Math.random() * 0.8; // a moment to react
    p.losT = 0;
    p.hasLos = false;
  }

  private eyes(p: Person, out: THREE.Vector3): THREE.Vector3 {
    return out.set(p.world.x, p.world.y + 1.45 * p.model.look.scale, p.world.z);
  }

  /** Can this person stand here? (water and steep cliffs: no; asphalt: yes - attackers cross roads) */
  private passable(x: number, z: number): boolean {
    const t = this.d.terrain;
    t.sample(x, z, this.sc);
    if (!Number.isNaN(this.sc.water) && this.sc.h < this.sc.water + 0.4) return false;
    const h = this.sc.h;
    return Math.hypot(t.heightAt(x + 1.5, z) - h, t.heightAt(x, z + 1.5) - h) / 1.5 < 0.8;
  }

  private attack(p: Person, dt: number): void {
    const c = this.combat;
    if (!c || !p.weapon) {
      p.task = 'idle';
      p.timer = 2;
      return;
    }
    const C = Config.combat;
    c.playerWorld(this.tmpA);
    const dx = this.tmpA.x - p.world.x;
    const dz = this.tmpA.z - p.world.z;
    const dist = Math.hypot(dx, dz);
    // police give up when nobody is wanted any more; armed civilians lose interest far away
    if (((p.role === 'police' || p.role === 'soldier') && c.wanted.stars === 0) || (p.role === 'thug' && dist > C.sightRange * 2.4) || (p.role === 'soldier' && dist > 220)) {
      p.task = 'idle';
      p.timer = 2;
      p.speed = 0;
      p.mode = 'idle';
      p.model.setAiming(false);
      return;
    }
    p.heading = Math.atan2(dx, dz);
    // line of sight, 4 times a second
    p.losT -= dt;
    if (p.losT <= 0) {
      p.losT = 0.25;
      this.eyes(p, this.tmpB);
      p.hasLos = dist < C.fireRange && !c.blocked(this.tmpB, this.tmpA);
    }
    const keep = C.keepDistance * (p.weapon === 'shotgun' ? 0.6 : 1);
    let moveSpeed = 0;
    let dirSign = 1;
    let side = 0;
    if (dist > keep + 4 || !p.hasLos) {
      moveSpeed = Config.people.run * 0.85; // run at the player
    } else if (dist < keep - 6) {
      moveSpeed = p.pace * 1.3;
      dirSign = -1; // back off
    } else {
      p.strafeT -= dt;
      if (p.strafeT <= 0) {
        p.strafeT = 1 + Math.random() * 2;
        p.strafe = Math.random() < 0.5 ? 1 : -1;
      }
      side = p.strafe;
      moveSpeed = p.pace * 0.9;
    }
    const nx0 = Math.sin(p.heading);
    const nz0 = Math.cos(p.heading);
    const mx = nx0 * dirSign + nz0 * side;
    const mz = nz0 * dirSign - nx0 * side;
    const ml = Math.hypot(mx, mz) || 1;
    const nx = p.world.x + (mx / ml) * moveSpeed * dt;
    const nz = p.world.z + (mz / ml) * moveSpeed * dt;
    if (this.passableFor(p, nx, nz)) {
      p.world.x = nx;
      p.world.z = nz;
      p.world.y = this.footY(p, nx, nz);
      p.speed = moveSpeed;
      p.mode = moveSpeed > 3 ? 'run' : 'walk';
    } else {
      p.speed = 0;
      p.mode = 'idle';
    }
    p.model.setAiming(p.hasLos);
    // shoot
    p.fireT -= dt;
    if (p.hasLos && p.fireT <= 0) this.npcShoot(p, dist);
  }

  /** One shot of an armed person at the player. The player never dies: a hit only flashes the screen. */
  private npcShoot(p: Person, dist: number, harmless = false): void {
    const c = this.combat!;
    const C = Config.combat;
    const w = weaponSpec(p.weapon!);
    const burstLen = w.auto ? 4 : 1;
    if (p.burstLeft <= 0) p.burstLeft = burstLen;
    p.burstLeft--;
    p.fireT = p.burstLeft > 0 ? w.interval * 1.6 : (w.auto ? 1.0 : 0.9) + Math.random() * (p.role === 'police' ? 0.8 : 1.4);
    const o = this.d.origin.origin;
    const sc = p.model.look.scale;
    const fx = Math.sin(p.heading);
    const fz = Math.cos(p.heading);
    const muzzle = this.tmpB.set(p.world.x - o.x + fx * (0.55 + w.gunLength) + fz * -0.3, p.world.y + 1.4 * sc, p.world.z - o.z + fz * (0.55 + w.gunLength) + fx * 0.3);
    c.playerWorld(this.tmpA);
    const hitChance = Math.max(C.minHit, C.baseHit - dist * C.hitFalloff) * (p.mode === 'run' ? 0.7 : 1);
    const pellets = w.pellets > 1 ? 3 : 1;
    let hit = false;
    for (let i = 0; i < pellets; i++) {
      const ok = !harmless && Math.random() < hitChance * (w.pellets > 1 ? 0.6 : 1); // harmless: every shot goes wide
      hit = hit || ok;
      const miss = ok ? 0 : 1 + Math.random() * 2.5;
      const a = Math.random() * Math.PI * 2;
      const end = new THREE.Vector3(this.tmpA.x - o.x + Math.cos(a) * miss, this.tmpA.y + 0.2 + (ok ? 0 : (Math.random() - 0.5) * 2), this.tmpA.z - o.z + Math.sin(a) * miss);
      c.effects.tracer(muzzle, end);
      if (!ok) c.effects.impact(end, 0x9a8a68, 3);
    }
    c.effects.muzzleFlash(muzzle);
    c.audio.shot(w.id, dist);
    p.model.kick(w.pellets > 1 ? 1.5 : Math.min(1.3, 0.5 + w.damage / 50));
    if (hit) c.playerHit(C.npcDamage);
  }

  // ------------------------------------------------------------------ the owner of a stolen car
  /** Called (by the Engine) when the empty stolen car is reached: the owner sits down again and drives off. True = done, false = he cannot (no road close by). */
  onRetake: ((p: Person, car: Vehicle) => boolean) | null = null;

  /**
   * The player took this person's car by force. He does not run away: he runs after the car and tugs at the door while it stands, shoots at
   * it when the player drives off (the shots go wide: nothing happens to the player), and climbs back in if the player leaves it empty.
   */
  startRetake(p: Person, car: Vehicle): void {
    p.stolen = car;
    p.retakeT = 0;
    p.tryT = 1.2;
    p.losT = 0;
    p.hasLos = false;
    p.fireT = 0.6 + Math.random() * 0.6;
    p.burstLeft = 0;
    p.timer = 0;
    p.task = 'retake';
    this.giveGun(p, 'pistol'); // the role stays 'civilian': he is the victim, not a criminal
  }

  private endRetake(p: Person): void {
    p.stolen = null;
    p.weapon = null;
    p.model.setGun(null);
    p.model.setAiming(false);
    p.task = 'idle';
    p.timer = 2;
    p.speed = 0;
    p.mode = 'idle';
  }

  /** Run straight at (tx, tz); sidestep a little when something blocks the way. */
  private chase(p: Person, tx: number, tz: number, speed: number, dt: number): void {
    const want = Math.atan2(tx - p.world.x, tz - p.world.z);
    for (const off of [0, 0.9, -0.9, 1.8, -1.8]) {
      const h = want + off;
      const nx = p.world.x + Math.sin(h) * speed * dt;
      const nz = p.world.z + Math.cos(h) * speed * dt;
      if (!this.passableFor(p, nx, nz)) continue;
      p.heading = h;
      p.world.x = nx;
      p.world.z = nz;
      p.world.y = this.footY(p, nx, nz);
      p.speed = speed;
      p.mode = 'run';
      p.model.setAiming(false);
      return;
    }
    p.speed = 0;
    p.mode = 'idle';
  }

  private retake(p: Person, dt: number): void {
    const car = p.stolen;
    const vm = this.d.vehicles;
    p.retakeT += dt;
    if (!car || p.retakeT > RETAKE_GIVE_UP_S || !vm.vehicles.includes(car) || car.state === 'wrecked') {
      this.endRetake(p);
      return;
    }
    car.physWorld(this.tmpV);
    const cx = this.tmpV.x;
    const cz = this.tmpV.z;
    const dist = Math.hypot(cx - p.world.x, cz - p.world.z);
    if (dist > RETAKE_LOSE_DIST) {
      this.endRetake(p);
      return;
    }
    const run = Config.people.run;

    if (vm.driver !== car) {
      // the player got out: run to the door and climb in again
      if (car.driver !== null) {
        this.endRetake(p);
        return;
      }
      if (dist < 2.4) {
        if (this.onRetake?.(p, car)) {
          p.stolen = null;
          p.weapon = null;
          p.model.setGun(null);
          p.model.setAiming(false);
        } else this.endRetake(p);
        return;
      }
      this.chase(p, cx, cz, run, dt);
      return;
    }

    // the player sits in it
    const speed = Math.abs(car.forwardSpeed);
    if (dist < 3.4 && speed < 2.5) {
      // at the door: tugs at the handle. The player keeps the car; nothing else happens.
      p.heading = Math.atan2(cx - p.world.x, cz - p.world.z);
      p.speed = 0;
      p.mode = 'idle';
      p.model.setAiming(false);
      p.tryT -= dt;
      if (p.tryT <= 0) {
        p.tryT = 2.2 + Math.random() * 1.6;
        car.openDoor(0.45);
      }
      return;
    }
    const c = this.combat;
    if (!c) {
      this.chase(p, cx, cz, run, dt); // no guns in this build: only run after it
      return;
    }
    c.playerWorld(this.tmpA);
    const dx = this.tmpA.x - p.world.x;
    const dz = this.tmpA.z - p.world.z;
    const pd = Math.hypot(dx, dz);
    p.losT -= dt;
    if (p.losT <= 0) {
      p.losT = 0.25;
      this.eyes(p, this.tmpB);
      p.hasLos = pd < Config.combat.fireRange && !c.blocked(this.tmpB, this.tmpA);
    }
    if (p.hasLos && speed > 4) {
      // the player is driving off: stop, aim and shoot (the bullets go wide). While the car stands he runs to the door instead.
      p.heading = Math.atan2(dx, dz);
      p.speed = 0;
      p.mode = 'idle';
      p.model.setAiming(true);
      p.fireT -= dt;
      if (p.fireT <= 0) this.npcShoot(p, pd, true);
    } else this.chase(p, cx, cz, run, dt);
  }

  // ------------------------------------------------------------------ being shot
  /**
   * Ray against everybody on foot (alive). Origin and direction are floating-origin LOCAL; `maxT` in metres.
   * Returns the nearest person hit.
   */
  rayHit(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number): { person: Person; t: number; head: boolean } | null {
    const o = this.d.origin.origin;
    const C = Config.combat;
    let best: { person: Person; t: number; head: boolean } | null = null;
    for (const p of this.onFoot) {
      if (p.dead) continue;
      const px = p.world.x - o.x;
      const pz = p.world.z - o.z;
      // quick reject: person farther than maxT from the start
      if (Math.abs(px - ox) > maxT + 1 || Math.abs(pz - oz) > maxT + 1) continue;
      const h = rayVsPerson(ox, oy, oz, dx, dy, dz, px, p.world.y, pz, 1.8 * p.model.look.scale, C.bodyRadius, C.headFrom, best ? best.t : maxT);
      if (h && (!best || h.t < best.t)) best = { person: p, t: h.t, head: h.head };
    }
    return best;
  }

  /** The player killed a criminal (a 'thug'). Used by the Gold economy (reward). */
  onCriminalKilled: ((p: Person) => void) | null = null;
  /** Farm workers: called every frame for people whose task is 'work' (FarmCrew moves them and sets the pose). */
  workHook: ((p: Person, dt: number) => void) | null = null;

  /** The player (or anybody) hurts a person. Returns true if the person died. */
  damage(p: Person, amount: number, head: boolean, byPlayer: boolean, dir?: { x: number; z: number }): boolean {
    if (p.dead) return false;
    const C = Config.combat;
    // REAL HITS (2026-12-08): a bullet in the head always kills
    p.health -= head && dir ? p.health + 1 : amount * (head ? C.headshotMultiplier : 1);
    const w = this.combat?.wanted;
    if (dir && p.health > 0) {
      // the bullet's push: a short stagger step along the shot
      const l = Math.hypot(dir.x, dir.z) || 1;
      p.world.x += (dir.x / l) * 0.12;
      p.world.z += (dir.z / l) * 0.12;
    }
    if (p.health <= 0) {
      this.kill(p, dir, head);
      if (byPlayer && p.role === 'thug') this.onCriminalKilled?.(p);
      if (byPlayer && w) w.add(p.role === 'police' || p.role === 'soldier' ? C.wanted.killPolice : p.role === 'thug' ? 0 : C.wanted.killCivilian);
      this.alarm(p.world, p);
      return true;
    }
    p.model.hit();
    if (byPlayer && w) w.add(p.role === 'police' || p.role === 'soldier' ? C.wanted.shootPolice : p.role === 'thug' ? 0 : C.wanted.woundCivilian);
    // reaction: armed people shoot back, everybody else runs
    if (p.role === 'civilian') this.panic(p);
    else this.startAttack(p);
    this.alarm(p.world, p);
    return false;
  }

  private kill(p: Person, dir?: { x: number; z: number }, head = false): void {
    p.task = 'dead';
    p.speed = 0;
    p.mode = 'idle';
    p.deadT = 0;
    p.health = 0;
    p.model.setAiming(false);
    if (dir) {
      // REAL DEATH: falls the way the bullet pushes the body; a blood pool spreads under it
      p.model.setDeadFrom(dir.x, dir.z, head);
      const o = this.d.origin.origin;
      this.combat?.effects.bloodPool(p.world.x - o.x, p.world.y + 0.03, p.world.z - o.z);
      return;
    }
    const r = Math.random();
    p.model.setDead(true, r < 0.5 ? 0 : r < 0.8 ? 1 : 2); // falls on his back / face down / on his side
  }

  /** Run away from the player for a while. */
  private panic(p: Person): void {
    if (p.dead || p.task === 'attack' || p.task === 'retake') return; // (the owner of a stolen car is angry, not scared)
    if (p.task === 'flee' && p.timer > 2) return; // already running
    const pw = this.tmpA;
    if (this.combat) this.combat.playerWorld(pw);
    else this.d.player.getWorldPosition(pw);
    p.heading = Math.atan2(p.world.x - pw.x, p.world.z - pw.z) + (Math.random() - 0.5) * 0.9;
    p.task = 'flee';
    p.timer = Config.combat.fleeSeconds * (0.7 + Math.random() * 0.6);
  }

  /** The player fired a gun at this WORLD point: people close by panic, armed people attack. */
  alarmAt(at: THREE.Vector3): void {
    this.alarm(at, null);
  }

  /** Gunfire / a body: everybody close runs; armed people close to the player attack. */
  private alarm(at: THREE.Vector3, except: Person | null): void {
    const R = Config.combat.alarmRadius;
    for (const q of this.onFoot) {
      if (q === except || q.dead || q.task === 'attack' || q.task === 'retake') continue;
      if (Math.hypot(q.world.x - at.x, q.world.z - at.z) > R) continue;
      if (q.role === 'civilian') this.panic(q);
      else this.startAttack(q);
    }
  }

  // ------------------------------------------------------------------ police
  private updatePolice(dt: number, focus: THREE.Vector3): void {
    const W = Config.combat.wanted;
    const c = this.combat!;
    let police = 0;
    for (let i = this.onFoot.length - 1; i >= 0; i--) {
      const p = this.onFoot[i];
      if (p.role !== 'police' || p.dead || p.post) continue; // (police on duty at the thana stay)
      police++;
      if (c.wanted.stars === 0) {
        p.idleT += dt;
        if (p.idleT > W.leaveAfter) {
          this.dispose(p);
          police--;
        }
      } else p.idleT = 0;
    }
    this.policeTimer -= dt;
    if (this.policeTimer > 0 || police >= c.wanted.policeTarget || !this.d.player.active) return;
    this.policeTimer = W.spawnEvery;
    for (let attempt = 0; attempt < 10; attempt++) {
      const a = Math.random() * Math.PI * 2;
      const r = W.spawnMin + Math.random() * (W.spawnMax - W.spawnMin);
      const x = focus.x + Math.cos(a) * r;
      const z = focus.z + Math.sin(a) * r;
      if (!this.passable(x, z)) continue;
      const p = new Person({ ...POLICE_LOOK, skin: Math.random() < 0.5 ? 0xb87a56 : 0x9a6642 });
      p.role = 'police';
      p.heading = a + Math.PI;
      this.tmpV.set(x, this.d.terrain.heightAt(x, z), z);
      this.adopt(p, this.tmpV, 'idle');
      this.giveGun(p, c.wanted.stars >= 5 ? 'ak47' : c.wanted.stars >= 3 ? 'smg' : 'pistol');
      this.startAttack(p);
      return;
    }
  }
}
