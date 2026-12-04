import * as THREE from 'three';
import { fireBurnSeconds } from '../vehicles/VehicleFire';
import type { Player } from '../characters';
import { Config } from '../core/Config';
import { PhysicsConfig } from '../physics/PhysicsConfig';
import type { PeopleManager } from '../people/PeopleManager';
import type { Person } from '../people/Person';
import type { TerrainPhysics } from '../terrain';
import type { CityPlan } from '../city/CityPlan';
import { getWorldZoneAt } from '../city/WorldZones';
import type { RoadKind } from '../roads/RoadTypes';
import { canUTurn } from '../roads/UTurns';
import { unitVehicleOk } from './UTurnGap';
import { SPECS, canUse, canUseRoad, canUsePlace, groundY, type Vehicle, type VehicleManager, type VehicleSpec } from '../vehicles';
import { ENERGY } from '../vehicles/Energy';
import type { BusStops } from './BusStops';
import { AIDriver, type Obstacle } from './AIDriver';
import { RoadGraph, type RoadPoint } from './RoadGraph';
import { RouteBuilder, type RouteRule } from './Route';
import { planRoute } from './RoutePlanner';
import { StationStops } from './StationStops';
import type { RaceCourse } from '../race/RaceCourse';
import type { TrafficSignals } from './TrafficSignals';
import { J1_ROAD_START } from './J1Link';
import { oneway, randomRoadSpot, type OsmLine } from '../bogura/OsmRoads';
import { boguraInside } from '../bogura/BoguraTerrain';
import { OsmRoute } from '../bogura/OsmRoute';

/** STEP J1-AI2: the player is this close (m) to the J1 centre -> some AI cars are placed inside the star (zone radius 315 m + the spawn ring 260 m = the zone is reachable). */
const J1_SPAWN_NEAR = J1_ROAD_START + 260;

export interface TrafficDeps {
  graph: RoadGraph;
  /** City areas (homes, bazaar, campus ...): decides where small / special vehicles belong inside a city. */
  plan: CityPlan;
  vehicles: VehicleManager;
  people: PeopleManager;
  player: Player;
  terrainPhysics: TerrainPhysics;
  /** Buses halt at these. */
  stops?: BusStops;
  /** Traffic lights: AI drivers obey them. */
  signals?: TrafficSignals;
  /** OUR BOGURA: ground height for the OSM routes */
  heightAt?: (x: number, z: number) => number;
}

/** Cargo trucks, fuel tankers and buses: they keep to the slow kerb lane of a big highway. */
const isHeavy = (spec: VehicleSpec): boolean => spec.look.kind === 'truck' || spec.look.kind === 'bus' || spec.id === 'tanker' || (spec.cruiseMax !== undefined && spec.cruiseMax < 20);
/** Too slow for a freeway (cycle rickshaw, CNG auto): never spawns on one and never turns onto one. */
const isSlow = (spec: VehicleSpec): boolean => spec.cruiseMax !== undefined && spec.cruiseMax <= 14;
/** OUR BOGURA: may this vehicle drive on this OSM line? No rickshaw / CNG on a highway carriageway outside town; buses keep to the highways
 *  and the town main roads (not the service lanes or the small roads). */
function osmAllowed(spec: VehicleSpec, L: OsmLine): boolean {
  const kd = spec.look.kind;
  const highway = L.c === 0 && !L.sl;
  if ((kd === 'rickshaw' || kd === 'auto') && highway && !L.town) return false;
  if (kd === 'bus' && !highway) return false;
  return true;
}

const tmpPt: RoadPoint = { x: 0, z: 0, y: 0, hx: 0, hz: 0 };
const V3 = new THREE.Vector3();
const VEL = { x: 0, z: 0 };
const F3 = new THREE.Vector3();

/**
 * AI traffic. A car only ever exists WITH a driver: spawning a car means creating a person, seating him, and
 * giving him a route. Drivers follow the roads in the left lane (Bangladesh), turn at junctions, brake for
 * people and other cars, and disappear (together with their car) when far from the player or at a dead end.
 * Also removes the car the player walked away from (it would be empty).
 */
export class TrafficManager {
  private timer = 1;
  private obstacles: Obstacle[] = [];
  private _aiCount = 0;
  /** AI STEP 2: the fuel stations / charge points AI cars drive into when their tank / battery is low. */
  private stations: StationStops;

  constructor(private d: TrafficDeps) {
    this.stations = new StationStops(d.graph);
  }

  get aiCount(): number {
    return this._aiCount;
  }

  /** 60 Hz, before the physics step: every AI driver decides his pedals. */
  fixedUpdate(dt: number): void {
    const vs = this.d.vehicles.vehicles;
    const obs = this.obstacles;
    obs.length = 0;
    for (const v of vs) {
      if (!v.enabled) continue;
      v.physWorld(V3);
      v.velocityXZ(VEL);
      const hz = v.spec.half.z;
      if (hz > 3) {
        // a long vehicle (bus, tank) counts as a row of circles along its length
        v.forwardVector(F3);
        const l = Math.hypot(F3.x, F3.z) || 1;
        const n = Math.ceil((hz * 2) / 3.2);
        for (let k = 0; k < n; k++) {
          const off = (k / (n - 1) - 0.5) * (hz * 2 - 3.6);
          obs.push({ x: V3.x + (F3.x / l) * off, z: V3.z + (F3.z / l) * off, vx: VEL.x, vz: VEL.z, r: 2.0, kind: 'vehicle', ref: v });
        }
      } else obs.push({ x: V3.x, z: V3.z, vx: VEL.x, vz: VEL.z, r: hz < 1.2 ? 1.2 : 2.0, kind: 'vehicle', ref: v });
    }
    this.d.people.collectObstacles(obs);
    for (const v of vs) {
      if (!v.ai || !v.enabled) continue;
      if (this.d.stops && v.spec.look.kind === 'bus' && !v.ai.stop) {
        v.physWorld(V3);
        v.forwardVector(F3);
        const l = Math.hypot(F3.x, F3.z) || 1;
        v.ai.stop = this.d.stops.nextAhead(V3.x, V3.z, F3.x / l, F3.z / l, v.ai.served);
      }
      v.ai.update(dt, obs);
    }
  }

  /** Every frame. */
  update(dt: number, focus: THREE.Vector3): void {
    const T = Config.traffic;
    const vm = this.d.vehicles;
    this.stations.update(dt);
    let ai = 0;
    for (let i = vm.vehicles.length - 1; i >= 0; i--) {
      const v = vm.vehicles[i];
      if (v === vm.driver || v.persistent) continue;
      v.physWorld(V3);
      const dist = Math.hypot(V3.x - focus.x, V3.z - focus.z);
      if (v.state === 'wrecked') {
        // a burnt-out wreck stays a while (it is something to look at) and then goes away
        if (v.wreckedFor > Math.max(30, fireBurnSeconds(v.spec.look.kind, v.spec.id) + 8) || dist > T.despawnRadius) this.remove(v);
        continue;
      }
      if (v.driver === null) {
        // the player got out: the empty car goes away once he has walked off (never in front of his eyes)
        v.abandonedFor += dt;
        // ... unless its owner is running back to it to take it again
        const owner = this.d.people.onFoot.some((q) => q.stolen === v && q.task === 'retake');
        if (owner ? v.abandonedFor > 75 : dist > 30 || v.abandonedFor > 90) this.remove(v);
        continue;
      }
      if (v.ai) {
        ai++;
        if (v.ai.dead || v.ai.finishedFor > 4 || dist > T.despawnRadius) this.remove(v);
      }
    }
    this._aiCount = ai;

    this.timer -= dt;
    if (this.timer <= 0 && ai < Math.round(T.target * T.densityMul) && this.d.player.active) {
      this.timer = T.spawnEvery;
      this.trySpawn(focus);
    }
  }

  /** OUR BOGURA: a new AI car on an OSM road line (OsmRoute), 110-260 m from the player, with a driver, like every other spawn. */
  private trySpawnOsm(focus: THREE.Vector3): void {
    const T = Config.traffic;
    const rmax = Math.min(T.spawnMax, PhysicsConfig.activeRadius * 0.9);
    const ground = this.d.heightAt ?? ((): number => 0);
    for (let attempt = 0; attempt < 10; attempt++) {
      const spot = randomRoadSpot(focus.x, focus.z, T.spawnMin, rmax, Math.random, (L) => !L.bridge && !L.fly && L.w >= 3);
      if (!spot) return;
      if (!this.d.terrainPhysics.hasColliderAt(spot.x, spot.z)) continue;
      if (boguraInside(spot.x, spot.z) < 120) continue; // 2026-12-04: no new car near the district wall (they piled up there)
      let crowded = false;
      for (const v of this.d.vehicles.vehicles) {
        v.physWorld(V3);
        if (Math.hypot(V3.x - spot.x, V3.z - spot.z) < T.spawnGap) { crowded = true; break; }
      }
      if (crowded) continue;
      const kind: RoadKind = spot.L.c === 0 ? 'arterial' : spot.L.c === 1 ? 'collector' : 'local';
      const spec = this.pickSpecOsm(spot.L, kind, spot.x, spot.z);
      if (!spec) continue;
      if (spot.L.w < 4.5 && spec.look.kind === 'bus') continue;
      const ow = oneway(spot.L);
      const dir: 1 | -1 = ow !== 0 ? (ow as 1 | -1) : Math.random() < 0.5 ? 1 : -1;
      const route = new OsmRoute(spot.L, spot.v, spot.t, dir, 0.7 + Math.random() * 0.28, ground, (L) => L.c !== 3 && !L.bridge && !(L.w < 4.5 && spec.look.kind === 'bus') && osmAllowed(spec, L));
      route.start();
      route.fill(0, 12);
      if (route.pts.length < 2) continue;
      const p0 = route.pts[0], p1 = route.pts[1];
      const yaw = Math.atan2(p1.x - p0.x, p1.z - p0.z);
      V3.set(p0.x, p0.y - groundY(spec) + 0.25, p0.z);
      const driver = this.d.people.createPerson();
      const car = this.d.vehicles.spawn(spec, V3, yaw, driver, this.paint(spec));
      const [lo, hi] = spec.pax ?? [0, 0];
      const pax = lo + Math.floor(Math.random() * (hi - lo + 1));
      for (let i = 0; i < pax; i++) if (!car.seatPassenger(this.d.people.createPerson())) break;
      car.ai = new AIDriver(car, route as unknown as RouteBuilder);
      if (spec.reckless && Math.random() < spec.reckless) car.ai.reckless = 0.6 + Math.random() * 0.4;
      car.setEnabled(true);
      return;
    }
  }

  private trySpawn(focus: THREE.Vector3): void {
    if (Config.bogura.enabled) { this.trySpawnOsm(focus); return; }
    const T = Config.traffic;
    const g = this.d.graph;
    // STEP J1-AI2: the open star of J1 is not a road (arms start 315 m from its centre), so the normal spawn below never finds a spot inside it. Near J1 some spawns go there.
    const j1 = g.j1;
    if (j1) {
      const dc = Math.hypot(focus.x - j1.centre.x, focus.z - j1.centre.z);
      if (dc < J1_SPAWN_NEAR && Math.random() < (dc < J1_ROAD_START + 15 ? 0.85 : 0.4) && this.trySpawnJ1(focus)) return;
    }
    for (let attempt = 0; attempt < 12; attempt++) {
      const spot = g.randomSpotInRing(focus.x, focus.z, T.spawnMin, Math.min(T.spawnMax, PhysicsConfig.activeRadius * 0.9), Math.random);
      if (!spot) return; // no road around the player
      const dir: 1 | -1 = Math.random() < 0.5 ? 1 : -1;
      const road = g.roads[spot.roadId];
      if (spot.s < 20 || spot.s > road.length - 60) continue;
      if (g.rte?.deadZone(spot.roadId, spot.s, dir)) continue; // RT-E: the arm ends at the ring, a car must not appear after the last exit
      if (g.hk?.deadZone(spot.roadId, spot.s, dir)) continue; // HK-11b: the arm / link end at the node, a car must not appear after the C-D tip
      if (g.j300?.deadZone(spot.roadId, spot.s, dir)) continue; // J10: R6-7 / R4-9 end at the arm far end, a car must not appear right before it
      g.at(spot.roadId, spot.s, dir, g.laneOffset(spot.roadId), tmpPt);
      const dist = Math.hypot(tmpPt.x - focus.x, tmpPt.z - focus.z);
      if (dist < T.spawnMin || dist > Math.min(T.spawnMax, PhysicsConfig.activeRadius * 0.9)) continue;
      if (!this.d.terrainPhysics.hasColliderAt(tmpPt.x, tmpPt.z)) continue;
      if (g.onBridge(spot.roadId, spot.s) || g.onBridge(spot.roadId, spot.s + dir * 30)) continue;
      let crowded = false;
      for (const v of this.d.vehicles.vehicles) {
        v.physWorld(V3);
        if (Math.hypot(V3.x - tmpPt.x, V3.z - tmpPt.z) < T.spawnGap) {
          crowded = true;
          break;
        }
      }
      if (crowded) continue;

      // which vehicle belongs on THIS road in THIS area (a rickshaw never appears on a freeway, a bus not in a lane)
      const spec = this.pickSpec(road.kind, tmpPt.x, tmpPt.z);
      if (!spec) continue;
      const temper = 0.7 + Math.random() * 0.28;
      const route = new RouteBuilder(g, Math.random, spot.roadId, spot.s, dir, temper, this.routeRule(spec));
      // big highway: slow / heavy vehicles keep the kerb lane, ordinary cars take the middle (careful) or the fast lane (quick drivers)
      const hw = g.isBigHighway(spot.roadId);
      if (hw) {
        route.lane = isHeavy(spec) ? 0 : temper > 0.85 ? 2 : 1;
        if (route.lane > 0) g.at(spot.roadId, spot.s, dir, g.laneOffset(spot.roadId, route.lane), tmpPt);
      }
      route.start();
      const yaw = Math.atan2(tmpPt.hx, tmpPt.hz);
      const colour = this.paint(spec);
      V3.set(tmpPt.x, tmpPt.y - groundY(spec) + 0.25, tmpPt.z);
      // the driver first: a vehicle cannot be created without one
      const driver = this.d.people.createPerson();
      const car = this.d.vehicles.spawn(spec, V3, yaw, driver, colour);
      const [lo, hi] = spec.pax ?? [0, 0];
      const pax = lo + Math.floor(Math.random() * (hi - lo + 1));
      for (let i = 0; i < pax; i++) if (!car.seatPassenger(this.d.people.createPerson())) break;
      car.ai = new AIDriver(car, route, this.d.signals, this.stations);
      car.energy = this.spawnEnergy(spec, spot.roadId, spot.s, dir);
      // some drivers (rickshaws) are reckless: they speed, run red lights and brake late, so crashes with cars really happen
      if (spec.reckless && Math.random() < spec.reckless) {
        car.ai.reckless = 0.6 + Math.random() * 0.4;
        car.ai.ignoreSignals = true;
      }
      car.setEnabled(true);
      // on a freeway the traffic is already moving (nobody appears standing still in the fast lane)
      if (hw) {
        const v0 = route.pts[0].vmax * 0.8;
        car.body.setLinvel({ x: tmpPt.hx * v0, y: 0, z: tmpPt.hz * v0 }, true);
      }
      return;
    }
  }

  /**
   * STEP J1-AI2: a new AI car INSIDE the lane zone of a J1 arm (inbound, in the start lane of a movement), 110-260 m from the player like every other spawn.
   * It then drives through the star (signal, stop line) and out on the target arm. True = a car was created.
   */
  private trySpawnJ1(focus: THREE.Vector3): boolean {
    const T = Config.traffic;
    const g = this.d.graph;
    const j1 = g.j1;
    if (!j1) return false;
    const rmax = Math.min(T.spawnMax, PhysicsConfig.activeRadius * 0.9);
    for (let attempt = 0; attempt < 10; attempt++) {
      const k = Math.floor(Math.random() * 4);
      const armRoad = j1.roadOfArm[k];
      if (armRoad < 0) continue;
      const spec = this.pickSpec('highway', j1.centre.x, j1.centre.z);
      if (!spec) continue;
      const temper = 0.7 + Math.random() * 0.28;
      const route = new RouteBuilder(g, Math.random, armRoad, 0, -1, temper, this.routeRule(spec));
      // the same lane rule as on a big highway: heavy vehicles the kerb lane, quick drivers the fast lane
      route.lane = isHeavy(spec) ? 0 : temper > 0.85 ? 2 : 1;
      const m = route.pickJ1Move(j1, k);
      if (!m) continue;
      const [lo, hi] = RouteBuilder.j1ZoneRange(m);
      if (hi <= lo) continue;
      const sa = lo + Math.random() * (hi - lo);
      const [x, z] = j1.armWorld(k, m.o0, sa);
      const dist = Math.hypot(x - focus.x, z - focus.z);
      if (dist < T.spawnMin || dist > rmax) continue;
      if (!this.d.terrainPhysics.hasColliderAt(x, z)) continue;
      let crowded = false;
      for (const v of this.d.vehicles.vehicles) {
        v.physWorld(V3);
        if (Math.hypot(V3.x - x, V3.z - z) < T.spawnGap) {
          crowded = true;
          break;
        }
      }
      if (crowded) continue;
      if (!route.startInJ1(k, m, sa) || route.pts.length < 2) continue;
      const p0 = route.pts[0];
      const p1 = route.pts[1];
      const yaw = Math.atan2(p1.x - p0.x, p1.z - p0.z);
      V3.set(p0.x, p0.y - groundY(spec) + 0.25, p0.z);
      const driver = this.d.people.createPerson();
      const car = this.d.vehicles.spawn(spec, V3, yaw, driver, this.paint(spec));
      const [plo, phi] = spec.pax ?? [0, 0];
      const pax = plo + Math.floor(Math.random() * (phi - plo + 1));
      for (let i = 0; i < pax; i++) if (!car.seatPassenger(this.d.people.createPerson())) break;
      car.ai = new AIDriver(car, route, this.d.signals, this.stations);
      car.energy = this.spawnEnergy(spec, route.roadId, route.s, route.dir);
      if (spec.reckless && Math.random() < spec.reckless) {
        car.ai.reckless = 0.6 + Math.random() * 0.4;
        car.ai.ignoreSignals = true;
      }
      car.setEnabled(true);
      // the traffic of the star is already moving (nobody appears standing still in the lane zone)
      const v0 = p0.vmax * 0.5;
      const l = Math.hypot(p1.x - p0.x, p1.z - p0.z) || 1;
      car.body.setLinvel({ x: ((p1.x - p0.x) / l) * v0, y: 0, z: ((p1.z - p0.z) / l) * v0 }, true);
      return true;
    }
    return false;
  }

  /**
   * How full the tank / battery of a new AI car is: `startMin`..1, or (chance `lowShare`) nearly empty when a free station of its kind lies ahead on the same road,
   * so the player sees cars drive into stations (Config.traffic.energy).
   */
  private spawnEnergy(spec: VehicleSpec, roadId: number, s: number, dir: 1 | -1): number {
    const en = ENERGY[spec.id];
    if (!en) return 1;
    const E = Config.traffic.energy;
    let level = E.startMin + Math.random() * (1 - E.startMin);
    if (spec.id !== 'tanker' && spec.id !== 'tank' && Math.random() < E.lowShare) {
      const near = this.stations.find(roadId, dir, s, en.kind === 'fuel' ? 'fuel' : 'charge', spec.look.kind === 'bus', 110, E.nearStationM);
      if (near) level = E.lowStartMin + Math.random() * (E.lowStartMax - E.lowStartMin);
    }
    return level;
  }

  /** What road kinds / places / U-turns this vehicle's AI route may use (and its freeway speed cap). */
  private routeRule(spec: VehicleSpec): RouteRule {
    const H = Config.traffic.highway;
    return {
      roadOk: (k) => canUseRoad(spec.use, k) && !(k === 'highway' && isSlow(spec)),
      placeOk: (x, z) => canUsePlace(spec.use, getWorldZoneAt(x, z).kind, this.d.plan.areaAt(x, z)?.kind ?? null),
      uturnOk: (section) => canUTurn(spec, section),
      unitOk: () => unitVehicleOk(spec), // STEP 4c: cars / pickups only (kinds in Config.roads.uturnUnit.ai), and the body must fit the unit
      highwayMax: spec.id === 'tanker' ? H.tankerKmh / 3.6 : spec.look.kind === 'truck' ? H.truckKmh / 3.6 : undefined,
      // sports cars cruise much faster than the normal 130 km/h freeway limit (so they overtake the others)
      highwayLimit: spec.id === 'hypercar' || spec.id === 'evhypar' ? H.sportKmh / 3.6 : undefined,
    };
  }

  /**
   * CAR RACE: the AI racers on the starting grid of the course. They follow the planned way (F1 -> F2 -> F3) to the finish, drive fast (race limit),
   * overtake like everybody on the freeway, wait on the line while `ai.hold` is true, and are `persistent`: normal traffic never removes them, the race does (removeRacer).
   * Empty = there is no way from the start to the finish.
   */
  spawnRacers(c: RaceCourse): Vehicle[] {
    const g = this.d.graph;
    const out: Vehicle[] = [];
    const plan = planRoute(g, c.startRef, c.finishRef);
    if (!plan) return out;
    const specs = [SPECS.hypercar, SPECS.evhypar, SPECS.sedan, SPECS.jeep, SPECS.hypercar];
    const paints = [0xe03a2f, 0x2f7bd9, 0xf2f2f0, 0xf2b705, 0x2fbf71];
    const H = Config.traffic.highway;
    c.grid.forEach((slot, i) => {
      const spec = specs[i % specs.length];
      const rule: RouteRule = { ...this.routeRule(spec), highwayMax: undefined, highwayLimit: H.sportKmh / 3.6 };
      const route = new RouteBuilder(g, Math.random, slot.roadId, slot.s, slot.dir, 0.88 + Math.random() * 0.1, rule);
      route.lane = slot.lane;
      route.plan = plan.slice();
      route.target = { roadId: c.finishRef.roadId, s: c.finishRef.s };
      route.start();
      g.at(slot.roadId, slot.s, slot.dir, g.laneOffset(slot.roadId, slot.lane), tmpPt);
      const yaw = Math.atan2(tmpPt.hx, tmpPt.hz);
      V3.set(tmpPt.x, tmpPt.y - groundY(spec) + 0.25, tmpPt.z);
      const driver = this.d.people.createPerson();
      const car = this.d.vehicles.spawn(spec, V3, yaw, driver, paints[i % paints.length]);
      car.ai = new AIDriver(car, route, this.d.signals);
      car.ai.ignoreSignals = true;
      car.ai.hold = true;
      car.persistent = true;
      car.setEnabled(true);
      out.push(car);
    });
    return out;
  }

  /** CAR RACE: take a racer (and its driver) out of the world. */
  removeRacer(v: Vehicle): void {
    this.remove(v);
  }

  /**
   * The owner of a stolen car got it back (the player left it empty): he sits down again and drives off along the nearest road.
   * False = no road close by (nothing changes; the owner gives up).
   */
  resume(car: Vehicle, driver: Person): boolean {
    const g = this.d.graph;
    car.physWorld(V3);
    const near = g.nearestSpot(V3.x, V3.z, 25);
    if (!near || car.state === 'wrecked' || car.driver !== null) return false;
    g.at(near.roadId, near.s, 1, 0, tmpPt);
    car.forwardVector(F3);
    const dir: 1 | -1 = tmpPt.hx * F3.x + tmpPt.hz * F3.z >= 0 ? 1 : -1;
    const spec = car.spec;
    const route = new RouteBuilder(g, Math.random, near.roadId, near.s, dir, 0.7 + Math.random() * 0.28, this.routeRule(spec));
    route.start();
    this.d.people.dispose(driver);
    car.seatDriver(driver);
    car.abandonedFor = 0;
    car.coast = false;
    car.ai = new AIDriver(car, route, this.d.signals, this.stations);
    car.setEnabled(true);
    return true;
  }

  /**
   * OUR BOGURA traffic mix by road (Roktim 2026-12-04): buses on the highways (a few in town), no rickshaw / CNG on a highway carriageway,
   * the service lanes are for rickshaws and CNGs (a car / jeep only now and then), few cars / jeeps on the village and other small roads.
   */
  private pickSpecOsm(L: OsmLine, road: RoadKind, x: number, z: number): VehicleSpec | null {
    for (let k = 0; k < 6; k++) {
      const spec = this.pickSpec(road, x, z);
      if (!spec) return null;
      if (!osmAllowed(spec, L)) continue;
      const kd = spec.look.kind;
      const slowOne = kd === 'rickshaw' || kd === 'auto';
      if (kd === 'bus' && L.town && Math.random() > 0.25) continue;
      if (L.sl && !slowOne && Math.random() > 0.08) continue;
      if (!L.sl && L.c !== 0 && !L.town && !slowOne && kd !== 'truck' && kd !== 'bus' && Math.random() > 0.3) continue;
      return spec;
    }
    return null;
  }

  /** A vehicle that may use this kind of road in this kind of zone, by weight (null = nothing suits this place). */
  private pickSpec(road: RoadKind, x: number, z: number): VehicleSpec | null {
    const zone = getWorldZoneAt(x, z).kind;
    const area = this.d.plan.areaAt(x, z)?.kind ?? null;
    let buses = 0;
    for (const v of this.d.vehicles.vehicles) if (v.spec.look.kind === 'bus' && v.state !== 'wrecked') buses++;
    const fits: { spec: VehicleSpec; w: number }[] = [];
    let total = 0;
    for (const spec of Object.values(SPECS)) {
      if (!canUse(spec.use, road, zone, area)) continue;
      if (road === 'highway' && isSlow(spec)) continue; // no cycle rickshaw / CNG auto on a freeway
      if (spec.look.kind === 'bus' && buses >= Math.round(Config.traffic.maxBuses * Config.traffic.densityMul)) continue;
      fits.push({ spec, w: spec.use.weight });
      total += spec.use.weight;
    }
    let r = Math.random() * total;
    for (const f of fits) {
      if (r < f.w) return f.spec;
      r -= f.w;
    }
    return fits.length > 0 ? fits[fits.length - 1].spec : null;
  }

  private paint(spec: VehicleSpec): number {
    switch (spec.look.kind) {
      case 'rickshaw': return RICKSHAW_COLOURS[Math.floor(Math.random() * RICKSHAW_COLOURS.length)];
      case 'bus': return BUS_COLOURS[Math.floor(Math.random() * BUS_COLOURS.length)];
      case 'auto': return AUTO_COLOURS[Math.floor(Math.random() * AUTO_COLOURS.length)];
      default: return BODY_COLOURS[Math.floor(Math.random() * BODY_COLOURS.length)];
    }
  }

  /** Remove a vehicle and (if there is one) its driver and passengers. */
  private remove(v: Vehicle): void {
    v.ai?.releaseStation(); // a car that was on its way to a station gives it back
    for (const p of v.removePassengers()) this.d.people.dispose(p);
    const who = this.d.vehicles.remove(v);
    if (who && who !== 'player') this.d.people.dispose(who);
  }
}

const RICKSHAW_COLOURS = [0x2e6fbd, 0xc8402e, 0x2f9e5b, 0xe0a82a, 0x8a3fa8, 0x1c9fb0];
const BUS_COLOURS = [0xd23a2c, 0x2f7d5b, 0x2d4f8a, 0xe0a82a];
const AUTO_COLOURS = [0x2f9e5b, 0x2a8f50, 0x35a964, 0x2b9656]; // Bogura CNG: green body, black hood (Roktim's photo)
const BODY_COLOURS = [0xf2f2f0, 0xb8302a, 0x2d4f8a, 0x3a3f46, 0xd9b53a, 0x2f7d5b, 0x8a8f96, 0x1d1d20];
