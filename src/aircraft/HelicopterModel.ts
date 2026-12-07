import * as THREE from 'three';
import { HELI } from './HelicopterSpec';
import { ENGINEER_LOOK, PersonModel } from '../people/PersonModel';

/**
 * Procedural low-poly helicopter (no model files). Faces +Z, left = +X, origin = fuselage centre.
 * The main rotor and tail rotor spin with the rotor speed; a translucent disc shows the rotor "blur".
 */
export class HelicopterModel {
  readonly root = new THREE.Group();
  private mainRotor = new THREE.Group();
  private tailRotor = new THREE.Group();
  private blurMat: THREE.MeshBasicMaterial;
  private beaconMat: THREE.MeshBasicMaterial;
  private mats: THREE.Material[] = [];
  private geos: THREE.BufferGeometry[] = [];
  private mainAngle = 0;
  private tailAngle = 0;
  private blink = 0;
  /** the two cabin doors (hinged at their front edge): [-X (pilot's side), +X] */
  private doors: THREE.Group[] = [];
  /** the pilot you see through the glass while somebody flies it */
  private pilotModel: PersonModel | null = null;
  /** Seat (hips), model-local: right-hand seat like a real helicopter. Used by the boarding animation too. */
  static readonly SEAT = { x: -0.4, y: -0.3, z: 0.42, scale: 0.95 };
  /** Skid bottom (the ground), model-local y, and the half width at the doors. */
  static readonly GROUND_Y = -1.25;
  static readonly HALF_X = 1.0;

  /** Paint scheme: body and stripe colours (the army helicopter is olive drab with a black stripe). */
  setLivery(body: number, accent: number): void {
    (this.mats[0] as THREE.MeshLambertMaterial).color.setHex(body);
    (this.mats[1] as THREE.MeshLambertMaterial).color.setHex(accent);
  }

  constructor() {
    const L = HELI.look;
    const lambert = (c: number, extra: Partial<THREE.MeshLambertMaterialParameters> = {}) => {
      const m = new THREE.MeshLambertMaterial({ color: c, ...extra });
      this.mats.push(m);
      return m;
    };
    const body = lambert(L.body);
    const accent = lambert(L.accent);
    const glass = lambert(L.glass, { emissive: 0x050a10 });
    const dark = lambert(0x2a2d31);

    const add = (g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D = this.root) => {
      this.geos.push(g);
      const mesh = new THREE.Mesh(g, m);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    };
    const box = (w: number, h: number, l: number, m: THREE.Material, x: number, y: number, z: number, parent?: THREE.Object3D) => {
      const mesh = add(new THREE.BoxGeometry(w, h, l), m, parent);
      mesh.position.set(x, y, z);
      return mesh;
    };
    const ellipsoid = (rx: number, ry: number, rz: number, m: THREE.Material, x: number, y: number, z: number) => {
      const mesh = add(new THREE.SphereGeometry(1, 20, 14), m);
      mesh.scale.set(rx, ry, rz);
      mesh.position.set(x, y, z);
      return mesh;
    };
    /** Cylinder lying along the z axis (radiusFront at +z). */
    const zCyl = (rFront: number, rBack: number, len: number, m: THREE.Material, x: number, y: number, z: number) => {
      const mesh = add(new THREE.CylinderGeometry(rFront, rBack, len, 12), m);
      mesh.rotation.x = Math.PI / 2;
      mesh.position.set(x, y, z);
      return mesh;
    };

    void glass;
    void ellipsoid;
    // --- fuselage ---
    // REAL CABIN (2026-12-07, Roktim: "helicopter er samne glass na thakle dekhbe kivabe" + "helicopter a uthar system"):
    // the cabin bubble is cut into pieces of ONE ellipsoid: a clear wrap-around windscreen, a painted roof, chin and rear wall, and two
    // doors (glass top, painted bottom) cut from the same shape that swing open about their front edge. Inside: floor, seats, panel, sticks.
    const clear = new THREE.MeshLambertMaterial({ color: 0x9fb4c0, transparent: true, opacity: 0.26, depthWrite: false, side: THREE.DoubleSide });
    this.mats.push(clear);
    const C = { z: 0.3, rx: 1.0, ry: 0.95, rz: 1.9 };
    const seg = (p0: number, pl: number, t0: number, tl: number, m: THREE.Material, parent: THREE.Object3D = this.root, hinge?: THREE.Vector3) => {
      const g = new THREE.SphereGeometry(1, 32, 20, p0, pl, t0, tl);
      g.scale(C.rx, C.ry, C.rz);
      g.translate(0, 0, C.z);
      if (hinge) g.translate(-hinge.x, -hinge.y, -hinge.z);
      const mesh = add(g, m, parent);
      if (m === clear) mesh.castShadow = false;
      return mesh;
    };
    const BELT = 1.72; // theta of the window line (glass above, paint below)
    const ROOF = 0.5;
    const DF = 0.5; // door front edge (phi from the side towards the nose)
    const DB = 0.12; // door back edge (phi from the side towards the tail)
    const TAU = Math.PI * 2;
    seg(0, TAU, 0, ROOF, body); // roof
    seg(DF, Math.PI - 2 * DF, ROOF, BELT - ROOF, clear); // wrap-around windscreen
    seg(DF, Math.PI - 2 * DF, BELT, Math.PI - BELT, body); // chin
    seg(Math.PI + DB, Math.PI - 2 * DB, ROOF, Math.PI - ROOF, body); // rear wall
    for (const side of [-1, 1]) {
      // -X door spans phi -DB .. DF, the +X door phi PI-DF .. PI+DB
      const p0 = side < 0 ? -DB : Math.PI - DF;
      const hingePhi = side < 0 ? DF : Math.PI - DF;
      const hinge = new THREE.Vector3(-Math.cos(hingePhi) * C.rx, 0, C.z + Math.sin(hingePhi) * C.rz);
      const g = new THREE.Group();
      g.position.copy(hinge);
      seg(p0, DF + DB, ROOF, BELT - ROOF, clear, g, hinge); // door window
      seg(p0, DF + DB, BELT, Math.PI - BELT - 0.35, body, g, hinge); // door panel (the belly below stays)
      const handle = box(0.03, 0.04, 0.16, dark, side * 0.02, -0.15, -0.55, g);
      handle.position.x = side * (Math.abs(hinge.x) + 0.08) - hinge.x;
      this.root.add(g);
      this.doors.push(g);
    }
    seg(0, TAU, Math.PI - 0.35, 0.35, body); // belly
    // interior
    box(1.6, 0.05, 2.2, dark, 0, -0.72, 0.45); // floor
    const seatM = lambert(0x3a3f45);
    for (const sx of [-0.4, 0.4]) {
      box(0.46, 0.12, 0.46, seatM, sx, -0.4, 0.38); // cushion
      box(0.46, 0.62, 0.1, seatM, sx, -0.05, 0.12); // back
      box(0.05, 0.42, 0.05, dark, sx, -0.5, 0.78).rotation.x = -0.25; // cyclic stick
    }
    box(1.5, 0.12, 0.5, seatM, 0, -0.42, -0.45); // rear bench
    box(1.5, 0.6, 0.08, seatM, 0, -0.08, -0.7);
    const panel = box(1.3, 0.28, 0.12, dark, 0, -0.12, 1.32); // instrument panel
    panel.rotation.x = -0.4;
    const scr = new THREE.MeshBasicMaterial({ color: 0x2ee6c8 });
    this.mats.push(scr);
    for (const sx of [-0.4, 0.05]) box(0.32, 0.16, 0.01, scr, sx, -0.08, 1.25).rotation.x = -0.4; // two screens
    box(1.3, 1.15, 1.7, body, 0, 0.1, -1.4); // engine bay
    box(1.32, 0.12, 1.7, accent, 0, -0.1, -1.4); // colour stripe (on the engine bay only, not through the cabin)
    zCyl(0.34, 0.12, 4.6, body, 0, 0.18, -4.1); // tail boom
    box(0.08, 1.35, 0.95, accent, 0, 0.75, -6.05); // vertical fin
    box(2.0, 0.06, 0.5, body, 0, 0.2, -5.6); // horizontal stabiliser
    box(0.5, 0.3, 0.9, dark, 0, 1.05, -0.6); // engine intake / gearbox cover

    // --- visible side weapon pods / forward barrels for vehicle-mounted firing ---
    for (const side of [-1, 1]) {
      box(0.25, 0.28, 1.12, dark, side * 1.08, -0.36, -0.75); // pod mount (behind the door, so you can get in)
      const barrel = add(new THREE.CylinderGeometry(0.085, 0.10, 1.0, 10), dark);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(side * 1.08, -0.34, 0.02); // points out along the nose
      const muzzle = add(new THREE.CylinderGeometry(0.11, 0.11, 0.12, 10), accent);
      muzzle.rotation.x = Math.PI / 2;
      muzzle.position.set(side * 1.08, -0.34, 0.58);
    }
    // Compact belly hardpoints visually mark the bomb-release system used by the Z action.
    for (const side of [-1, 1]) {
      const store = add(new THREE.CylinderGeometry(0.16, 0.18, 0.72, 10), dark);
      store.rotation.x = Math.PI / 2;
      store.position.set(side * 0.48, -0.82, -0.18);
    }

    // --- skids ---
    for (const sx of [1.05, -1.05]) {
      zCyl(0.05, 0.05, 3.5, dark, sx, -1.2, 0.2);
      box(0.08, 0.85, 0.08, dark, sx * 0.9, -0.8, 0.95);
      box(0.08, 0.85, 0.08, dark, sx * 0.9, -0.8, -0.55);
    }

    // --- main rotor ---
    const mast = add(new THREE.CylinderGeometry(0.12, 0.14, 0.8, 10), dark);
    mast.position.set(0, 1.3, 0.2);
    this.mainRotor.position.set(0, 1.75, 0.2);
    add(new THREE.SphereGeometry(0.24, 12, 8), dark, this.mainRotor);
    box(HELI.rotorRadius * 2, 0.05, 0.34, dark, 0, 0, 0, this.mainRotor);
    box(0.34, 0.05, HELI.rotorRadius * 2, dark, 0, 0, 0, this.mainRotor);
    this.root.add(this.mainRotor);

    this.blurMat = new THREE.MeshBasicMaterial({ color: 0x20262b, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false });
    this.mats.push(this.blurMat);
    const blur = add(new THREE.CircleGeometry(HELI.rotorRadius, 48), this.blurMat, this.root);
    blur.rotation.x = -Math.PI / 2;
    blur.position.set(0, 1.78, 0.2);
    blur.castShadow = false;
    blur.receiveShadow = false;

    // --- tail rotor (spins about the x axis) ---
    this.tailRotor.position.set(0.22, 0.75, -6.1);
    box(0.05, 1.5, 0.14, dark, 0, 0, 0, this.tailRotor);
    box(0.05, 0.14, 1.5, dark, 0, 0, 0, this.tailRotor);
    this.root.add(this.tailRotor);

    // --- lights ---
    this.beaconMat = new THREE.MeshBasicMaterial({ color: 0xff2020 });
    this.mats.push(this.beaconMat);
    const beacon = add(new THREE.SphereGeometry(0.12, 8, 6), this.beaconMat);
    beacon.position.set(0, 1.5, -6.1);
    beacon.castShadow = false;
    const navL = new THREE.MeshBasicMaterial({ color: 0xff3030 });
    const navR = new THREE.MeshBasicMaterial({ color: 0x30ff60 });
    this.mats.push(navL, navR);
    add(new THREE.SphereGeometry(0.08, 6, 5), navL).position.set(1.0, 0.2, 0.9); // left (+x) = red
    add(new THREE.SphereGeometry(0.08, 6, 5), navR).position.set(-1.0, 0.2, 0.9); // right = green
  }

  /** Door angle 0 = shut .. 1 = open (~63 deg). side -1 = the pilot's (-X) door, +1 = the other one. */
  setDoor(side: number, open: number): void {
    const d = this.doors[side < 0 ? 0 : 1];
    if (d) d.rotation.y = (side < 0 ? 1 : -1) * open * 1.1;
  }

  /** Show / hide the seated pilot in the cockpit. */
  setPilot(on: boolean): void {
    if (on && !this.pilotModel) {
      const pm = new PersonModel(ENGINEER_LOOK);
      pm.setSeated(true);
      const S = HelicopterModel.SEAT;
      pm.root.position.set(S.x, S.y, S.z);
      pm.root.scale.setScalar(S.scale * ENGINEER_LOOK.scale);
      this.root.add(pm.root);
      this.pilotModel = pm;
    }
    if (this.pilotModel) this.pilotModel.root.visible = on;
  }

  /** rpm: rotor speed 0..1. */
  animate(dt: number, rpm: number): void {
    this.mainAngle += dt * rpm * 26;
    this.tailAngle += dt * rpm * 90;
    this.mainRotor.rotation.y = this.mainAngle;
    this.tailRotor.rotation.x = this.tailAngle;
    this.blurMat.opacity = Math.max(0, Math.min(0.3, (rpm - 0.2) * 0.4));
    this.blink += dt;
    this.beaconMat.color.setHex(Math.sin(this.blink * 7) > 0.6 ? 0xff2020 : 0x300808);
  }

  dispose(): void {
    this.pilotModel?.dispose();
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
  }
}
