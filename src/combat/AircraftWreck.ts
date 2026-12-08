import * as THREE from 'three';

/**
 * AIRCRAFT CRASH (Roktim 2026-12-08: "plane ground a ase akte jabe na. bust hoye jabe. player beriye jabe. agun dhore jabe"):
 * a jet / plane / helicopter that hits the ground hard BLOWS UP (big fireball + bang), throws burning pieces around, the pilot is
 * thrown out of the cockpit, and the wreck (blackened, tilted, half dug into the ground) keeps BURNING with flames and a black
 * smoke column for a while. On water: a blast + a steam / smoke plume, no long fire, the wreck sinks.
 *
 * The class only needs a few callbacks (no Engine dependency), so EV City and Our Bogura share it as is.
 */
export interface CrashFx {
  /** Area blast at a WORLD point (fireball, bang, people / cars / trees around are hit). */
  explode(at: THREE.Vector3, radius: number, power: number): void;
  /** One flame at a WORLD point. */
  fire(at: THREE.Vector3): void;
  /** A smoke puff at a WORLD point (strength 0.5 .. 3). */
  smoke(at: THREE.Vector3, strength: number): void;
  /** Optional: a loose piece (already in the scene) that tumbles and bounces on the ground. */
  debris?(obj: THREE.Object3D, velocity: THREE.Vector3, spin: THREE.Vector3): void;
}

export interface WreckStart {
  /** WORLD point of the impact (on the ground). */
  at: THREE.Vector3;
  /** Travel direction in the (x, z) plane, unit vector. */
  dirX: number;
  dirZ: number;
  /** Length of the burning fuselage (m): fighter ~15, airliner ~40, helicopter ~10. */
  length: number;
  /** Impact speed (m/s), makes the blast bigger. */
  speed: number;
  water: boolean;
  /** The aircraft's model: blackened while it burns (its materials are cloned first, so other planes keep their paint). */
  model?: THREE.Object3D | null;
  /** Where loose debris pieces are created (an object whose children use the same space as `at`, e.g. world.root); null = no debris. */
  debrisParent?: THREE.Object3D | null;
  /** How long the wreck burns (s). */
  burn?: number;
}

const V = new THREE.Vector3();
const rnd = Math.random;

export class AircraftWreck {
  /** Seconds the wreck still burns (0 = not burning). */
  burnT = 0;
  private burn0 = 1;
  private at = new THREE.Vector3();
  private dx = 1;
  private dz = 0;
  private len = 10;
  private water = false;
  private flameAcc = 0;
  private smokeAcc = 0;
  private bangs: number[] = [];
  private age = 0;
  private charred: { mesh: THREE.Mesh; mat: THREE.Material | THREE.Material[] }[] = [];

  constructor(private fx: () => CrashFx | null) {}

  get active(): boolean {
    return this.burnT > 0;
  }

  /** The crash: blast, debris, blackened wreck, start burning. */
  start(s: WreckStart): void {
    const fx = this.fx();
    this.at.copy(s.at);
    this.dx = s.dirX; this.dz = s.dirZ;
    this.len = s.length;
    this.water = s.water;
    this.burn0 = this.burnT = s.burn ?? (s.water ? 8 : 35);
    this.age = 0;
    this.flameAcc = 0; this.smokeAcc = 0;
    // two or three smaller blasts after the first one (the fuel tanks)
    this.bangs = s.water ? [0.5] : [0.45 + rnd() * 0.3, 1.3 + rnd() * 0.6, 2.6 + rnd() * 1.4];
    if (!fx) return;
    const big = s.length / 15; // fighter = 1
    const radius = Math.min(40, (12 + s.speed * 0.06) * Math.sqrt(big));
    V.copy(this.at); V.y += 1.5;
    fx.explode(V, radius, 160);
    // a second fireball further on along the skid path
    V.set(this.at.x + this.dx * s.length * 0.3, this.at.y + 2, this.at.z + this.dz * s.length * 0.3);
    fx.explode(V, radius * 0.6, 80);
    if (s.water) for (let i = 0; i < 10; i++) { V.set(this.at.x + (rnd() - 0.5) * 8, this.at.y + 1, this.at.z + (rnd() - 0.5) * 8); fx.smoke(V, 2.5); }
    if (s.model) this.char(s.model);
    if (fx.debris && s.debrisParent && !s.water) this.throwDebris(fx, s.debrisParent, big, s.speed);
  }

  /** Every frame while burning. */
  update(dt: number): void {
    if (this.burnT <= 0) return;
    const fx = this.fx();
    this.burnT -= dt;
    this.age += dt;
    if (!fx) return;
    while (this.bangs.length && this.age >= this.bangs[0]) {
      this.bangs.shift();
      const t = rnd();
      V.set(this.at.x + this.dx * this.len * (t - 0.5), this.at.y + 1.5, this.at.z + this.dz * this.len * (t - 0.5));
      fx.explode(V, 7 + this.len * 0.25, 40);
    }
    // the fire dies down towards the end
    const k = Math.min(1, this.burnT / (this.burn0 * 0.35));
    if (!this.water) {
      this.flameAcc += dt * (20 + this.len * 1.6) * k;
      while (this.flameAcc >= 1) {
        this.flameAcc -= 1;
        const t = (rnd() - 0.5) * 0.9, side = (rnd() - 0.5) * Math.min(6, this.len * 0.3);
        V.set(this.at.x + this.dx * this.len * t - this.dz * side, this.at.y + 0.6 + rnd() * 1.8, this.at.z + this.dz * this.len * t + this.dx * side);
        fx.fire(V);
      }
    }
    this.smokeAcc += dt * (this.water ? 3 : 4 + this.len * 0.15) * Math.max(0.3, k);
    while (this.smokeAcc >= 1) {
      this.smokeAcc -= 1;
      const t = (rnd() - 0.5) * 0.8;
      V.set(this.at.x + this.dx * this.len * t, this.at.y + 2.5 + rnd() * 2, this.at.z + this.dz * this.len * t);
      fx.smoke(V, this.water ? 1.5 : 3);
    }
  }

  /** The wreck moved (a helicopter wreck still rolls / slides): the fire follows it. WORLD point on the ground. */
  moveTo(x: number, y: number, z: number): void {
    this.at.set(x, y, z);
  }

  /** The wreck is taken away (the aircraft is brought back): give the model its paint back. */
  clear(): void {
    this.burnT = 0;
    this.bangs.length = 0;
    for (const c of this.charred) {
      const m = c.mesh.material;
      (Array.isArray(m) ? m : [m]).forEach((x) => x.dispose());
      c.mesh.material = c.mat;
    }
    this.charred.length = 0;
  }

  /** Black, burnt paint (materials cloned; the originals are kept for clear()). */
  private char(model: THREE.Object3D): void {
    if (this.charred.length) return;
    model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || !mesh.material) return;
      const orig = mesh.material;
      const burn = (m: THREE.Material): THREE.Material => {
        const c = m.clone() as THREE.MeshStandardMaterial;
        if (c.color) c.color.multiplyScalar(0.16);
        if (c.emissive) c.emissive.setRGB(0, 0, 0);
        if ('roughness' in c) c.roughness = 1;
        if ('metalness' in c) c.metalness = 0;
        return c;
      };
      mesh.material = Array.isArray(orig) ? orig.map(burn) : burn(orig);
      this.charred.push({ mesh, mat: orig });
    });
  }

  /** Burning pieces (panels, a wheel, bits of wing) fly off in every direction. */
  private throwDebris(fx: CrashFx, parent: THREE.Object3D, big: number, speed: number): void {
    const n = Math.round(7 + 5 * Math.min(2, big));
    const mats = [new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 1 }), new THREE.MeshStandardMaterial({ color: 0x6a6e73, roughness: 0.6, metalness: 0.4 })];
    for (let i = 0; i < n; i++) {
      const s = (0.4 + rnd() * 1.4) * Math.sqrt(big);
      const geo = i % 4 === 0 ? new THREE.CylinderGeometry(s * 0.4, s * 0.4, s * 0.3, 10) : new THREE.BoxGeometry(s * (1 + rnd()), s * 0.12, s * (0.5 + rnd()));
      const mesh = new THREE.Mesh(geo, mats[i % 2]);
      mesh.castShadow = true;
      mesh.position.set(this.at.x + (rnd() - 0.5) * 3, this.at.y + 1.5 + rnd() * 2, this.at.z + (rnd() - 0.5) * 3);
      parent.add(mesh);
      const a = rnd() * Math.PI * 2, sp = 6 + rnd() * 14 + speed * 0.08;
      const fwd = speed * 0.15 * rnd();
      fx.debris!(mesh, new THREE.Vector3(Math.cos(a) * sp + this.dx * fwd, 6 + rnd() * 12, Math.sin(a) * sp + this.dz * fwd), new THREE.Vector3((rnd() - 0.5) * 12, (rnd() - 0.5) * 12, (rnd() - 0.5) * 12));
    }
  }
}

/**
 * Where the thrown-out pilot lands: to the side of the crash, away from the fire, with a push (WORLD velocity) so the body flies
 * a few metres. `side` = +1 right / -1 left of the travel direction.
 */
export function ejectPoint(at: THREE.Vector3, dirX: number, dirZ: number, ground: (x: number, z: number) => number, out: THREE.Vector3, vel: THREE.Vector3, dist = 9, side = rnd() < 0.5 ? -1 : 1): void {
  const rx = -dirZ * side, rz = dirX * side;
  const x = at.x + rx * dist + dirX * 4, z = at.z + rz * dist + dirZ * 4;
  out.set(x, ground(x, z) + 3.2, z);
  vel.set(rx * 11 + dirX * 4, 7, rz * 11 + dirZ * 4);
}
