// Game entry for trains + stations only (three.js only, no other dependency, no external assets).
//   import { buildTrainCars, buildStation, TRAIN_IDS, STATION_IDS, disposeRail } from './rail';
export { buildTrainCars, TRAIN_IDS, BG, MG, SG, MG_ENVELOPE } from './Trains';
export type { TrainCar, TrainSet, TrainOptions, CarKind } from './Trains';
export { buildStation, STATION_IDS } from './Stations';
export type { StationOptions } from './Stations';
import type * as THREE from 'three';

/** Frees geometries of a train car or station (materials are shared and stay). */
export function disposeRail(g: THREE.Object3D): void {
  g.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); });
}
