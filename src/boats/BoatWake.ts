import * as THREE from 'three';

const COUNT = 72;
const LIFE = 2.6;

/**
 * Foam trail behind the propeller: a pool of flat white discs that grow and fade on the water surface.
 * They live in the scene (not on the boat) so they stay behind while it moves on.
 */
export class BoatWake {
  private geo = new THREE.CircleGeometry(1, 14);
  private puffs: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; age: number; size: number; alive: boolean }[] = [];
  private cursor = 0;
  private timer = 0;
  private bowTimer = 0;

  constructor(private scene: THREE.Scene) {
    this.geo.rotateX(-Math.PI / 2);
    for (let i = 0; i < COUNT; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false });
      const mesh = new THREE.Mesh(this.geo, mat);
      mesh.visible = false;
      mesh.renderOrder = 2;
      scene.add(mesh);
      this.puffs.push({ mesh, mat, age: LIFE, size: 1, alive: false });
    }
  }

  /** `at` = a point just behind the propeller (local coordinates), `y` = water surface height. */
  update(dt: number, at: THREE.Vector3, y: number, speed: number, churning: boolean, bow?: THREE.Vector3, side?: THREE.Vector3): void {
    this.timer += dt;
    this.bowTimer += dt;
    const every = Math.max(0.07, 0.14 - speed * 0.004);
    const spawn = (x: number, z: number, size: number): void => {
      const p = this.puffs[this.cursor];
      this.cursor = (this.cursor + 1) % COUNT;
      p.alive = true;
      p.age = 0;
      p.size = size;
      p.mesh.position.set(x, y + 0.04, z);
      p.mesh.visible = true;
    };
    if (churning && speed > 1.2 && this.timer >= every) {
      this.timer = 0;
      spawn(at.x + (Math.random() - 0.5) * 0.6, at.z + (Math.random() - 0.5) * 0.6, 0.55 + Math.min(1.5, speed * 0.05));
    }
    // bow wave: white foam thrown out to both sides of the stem once the boat is planing
    if (bow && side && speed > 7 && this.bowTimer >= 0.11) {
      this.bowTimer = 0;
      const k = Math.min(1, (speed - 7) / 18);
      const o = 0.75 + Math.random() * 0.3;
      spawn(bow.x + side.x * o, bow.z + side.z * o, 0.35 + 0.5 * k);
      spawn(bow.x - side.x * o, bow.z - side.z * o, 0.35 + 0.5 * k);
    }
    for (const p of this.puffs) {
      if (!p.alive) continue;
      p.age += dt;
      if (p.age >= LIFE) {
        p.alive = false;
        p.mesh.visible = false;
        continue;
      }
      const k = p.age / LIFE;
      p.mesh.scale.setScalar(p.size * (1 + k * 2.6));
      p.mat.opacity = 0.5 * (1 - k) * Math.min(1, speed / 6 + 0.3);
    }
  }

  /** Floating origin moved. */
  shift(dx: number, dz: number): void {
    for (const p of this.puffs) {
      p.mesh.position.x -= dx;
      p.mesh.position.z -= dz;
    }
  }

  dispose(): void {
    for (const p of this.puffs) {
      this.scene.remove(p.mesh);
      p.mat.dispose();
    }
    this.geo.dispose();
  }
}
