import * as THREE from 'three';

const BOX = new THREE.BoxGeometry(1, 1, 1);
const SPHERE = new THREE.SphereGeometry(1, 8, 6);
/** A flat star (four crossed quads) for the muzzle flash. */
const STAR = (() => {
  const base = new THREE.PlaneGeometry(1, 0.32);
  const pos: number[] = [];
  const idx: number[] = [];
  let off = 0;
  for (const rot of [0, Math.PI / 2, Math.PI / 4, -Math.PI / 4]) {
    const p = base.clone().rotateZ(rot).rotateY(rot * 0.5);
    const a = p.getAttribute('position');
    for (let i = 0; i < a.count; i++) pos.push(a.getX(i), a.getY(i), a.getZ(i));
    const ix = p.getIndex()!;
    for (let i = 0; i < ix.count; i++) idx.push(ix.getX(i) + off);
    off += a.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setIndex(idx);
  return out;
})();
const DISC = new THREE.CircleGeometry(1, 14).rotateX(-Math.PI / 2); // lies flat, faces +Y
const FLASH_CORE = new THREE.MeshBasicMaterial({ color: 0xfff1c4, fog: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
const FLASH_STAR = new THREE.MeshBasicMaterial({ color: 0xffa640, fog: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
const HOLE_MAT = new THREE.MeshBasicMaterial({ color: 0x141210, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, depthWrite: false });
const POOL_MAT = new THREE.MeshBasicMaterial({ color: 0x3d0306, transparent: true, opacity: 0.88, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, depthWrite: false });
const SPARK = 0xffd27a;

interface Bit {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  /** Air drag per second (blood drops / dust slow down quickly; sparks less). */
  drag: number;
  grav: number;
}

interface Smoke {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  max: number;
  vy: number;
}

/**
 * REAL SHOOTING EFFECTS (2026-12-08, Roktim: "guli korar somoy akta yellow rossi jai ota hobe na"): no visible bullet line any more (a real
 * bullet cannot be seen). A shot shows a short bright muzzle flash with a puff of gun smoke; a hit shows dust / sparks and leaves a bullet
 * hole; a person hit shows a spray of blood and a killed person leaves a blood pool. All positions are floating-origin LOCAL. Pooled: nothing
 * is created while playing.
 */
export class CombatEffects {
  private flashes: { core: THREE.Mesh; star: THREE.Mesh; life: number }[] = [];
  private smokes: Smoke[] = [];
  private bits: Bit[] = [];
  private holes: { mesh: THREE.Mesh; life: number }[] = [];
  private pools: { mesh: THREE.Mesh; life: number; size: number; grow: number }[] = [];
  private nextFlash = 0;
  private nextSmoke = 0;
  private nextBit = 0;
  private nextHole = 0;
  private nextPool = 0;
  private mats = new Map<number, THREE.MeshBasicMaterial>();
  private n = new THREE.Vector3();
  private up = new THREE.Vector3(0, 1, 0);

  constructor(scene: THREE.Scene) {
    for (let i = 0; i < 6; i++) {
      const core = new THREE.Mesh(SPHERE, FLASH_CORE);
      const star = new THREE.Mesh(STAR, FLASH_STAR);
      core.visible = star.visible = false;
      core.frustumCulled = star.frustumCulled = false;
      core.renderOrder = star.renderOrder = 5;
      scene.add(core, star);
      this.flashes.push({ core, star, life: 0 });
    }
    for (let i = 0; i < 10; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xb8b4ab, transparent: true, opacity: 0, depthWrite: false });
      const m = new THREE.Mesh(SPHERE, mat);
      m.visible = false;
      scene.add(m);
      this.smokes.push({ mesh: m, mat, life: 0, max: 1, vy: 0 });
    }
    for (let i = 0; i < 120; i++) {
      const m = new THREE.Mesh(BOX, this.mat(0x8a7a5a));
      m.visible = false;
      m.scale.setScalar(0.07);
      scene.add(m);
      this.bits.push({ mesh: m, vx: 0, vy: 0, vz: 0, life: 0, drag: 0, grav: 9.8 });
    }
    for (let i = 0; i < 60; i++) {
      const m = new THREE.Mesh(DISC, HOLE_MAT);
      m.visible = false;
      scene.add(m);
      this.holes.push({ mesh: m, life: 0 });
    }
    for (let i = 0; i < 14; i++) {
      const m = new THREE.Mesh(DISC, POOL_MAT);
      m.visible = false;
      scene.add(m);
      this.pools.push({ mesh: m, life: 0, size: 0, grow: 0 });
    }
  }

  private mat(c: number): THREE.MeshBasicMaterial {
    let m = this.mats.get(c);
    if (!m) {
      m = new THREE.MeshBasicMaterial({ color: c });
      this.mats.set(c, m);
    }
    return m;
  }

  /** Kept for old callers: a real bullet cannot be seen, so nothing is drawn (no yellow line). */
  tracer(_from: THREE.Vector3, _to: THREE.Vector3): void {
    /* no tracer */
  }

  /** A real muzzle flash (a white-hot core with an orange star, ~2 frames) and a puff of gun smoke that drifts up. `big` > 1 for rifles / shotguns. */
  muzzleFlash(at: THREE.Vector3, big = 1): void {
    const f = this.flashes[this.nextFlash++ % this.flashes.length];
    f.core.position.copy(at);
    f.core.scale.setScalar((0.05 + Math.random() * 0.035) * big);
    f.star.position.copy(at);
    f.star.scale.setScalar((0.24 + Math.random() * 0.16) * big);
    f.star.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
    f.core.visible = f.star.visible = true;
    f.life = 0.035;
    const s = this.smokes[this.nextSmoke++ % this.smokes.length];
    s.mesh.position.copy(at);
    s.mesh.scale.setScalar(0.05 * big);
    s.max = s.life = 0.7 + Math.random() * 0.5;
    s.vy = 0.35 + Math.random() * 0.25;
    s.mat.opacity = 0.3;
    s.mesh.visible = true;
  }

  /** Dust (ground) or sparks (metal: a car) where a bullet hits. */
  impact(at: THREE.Vector3, color = 0x9a8a68, count = 5): void {
    if (color === SPARK) {
      this.burst(at, 0xffe39a, count + 2, 5.5, 0.18, 0.022, 0.5, 9.8);
      this.burst(at, 0x6c6a66, 2, 0.9, 0.4, 0.06, 2.5, 1);
    } else {
      this.burst(at, color, count, 2.2, 0.35, 0.06, 1.5, 9.8);
      this.burst(at, 0xa99a7c, 3, 0.8, 0.7, 0.11, 3, 0.6); // a little dust cloud
    }
  }

  /** A bullet hits a person: a quick spray of blood out of the wound along the bullet's way; the drops fall to the ground. */
  hitPuff(at: THREE.Vector3, dir?: THREE.Vector3): void {
    for (let i = 0; i < 10; i++) {
      const b = this.bits[this.nextBit++ % this.bits.length];
      b.mesh.material = this.mat(i < 4 ? 0x5a0508 : 0x8a0c10);
      b.mesh.position.copy(at);
      b.mesh.scale.setScalar(0.025 + Math.random() * 0.03);
      const sp = 1.2 + Math.random() * 2.4;
      b.vx = (Math.random() - 0.5) * 1.4 + (dir ? dir.x * sp : 0);
      b.vy = Math.random() * 1.6;
      b.vz = (Math.random() - 0.5) * 1.4 + (dir ? dir.z * sp : 0);
      b.life = 0.35 + Math.random() * 0.35;
      b.drag = 2.5;
      b.grav = 9.8;
      b.mesh.visible = true;
    }
  }

  /** A dark bullet hole on whatever was hit (`normal` = the surface normal). Fades after half a minute; the oldest is reused. */
  bulletHole(at: THREE.Vector3, normal: { x: number; y: number; z: number }): void {
    this.n.set(normal.x, normal.y, normal.z);
    if (this.n.lengthSq() < 0.5) return;
    this.n.normalize();
    const h = this.holes[this.nextHole++ % this.holes.length];
    h.mesh.position.copy(at).addScaledVector(this.n, 0.012);
    h.mesh.quaternion.setFromUnitVectors(this.up, this.n);
    h.mesh.scale.setScalar(0.028 + Math.random() * 0.016);
    h.mesh.visible = true;
    h.life = 30;
  }

  /** A blood pool slowly spreads under a killed person (LOCAL feet position). */
  bloodPool(x: number, y: number, z: number): void {
    const p = this.pools[this.nextPool++ % this.pools.length];
    p.mesh.position.set(x, y, z);
    p.mesh.rotation.y = Math.random() * Math.PI;
    p.size = 0.05;
    p.grow = 0.55 + Math.random() * 0.25;
    p.mesh.scale.set(p.size, 1, p.size * 0.8);
    p.mesh.visible = true;
    p.life = 25;
  }

  private burst(at: THREE.Vector3, color: number, n: number, speed: number, life: number, size: number, drag: number, grav: number): void {
    for (let i = 0; i < n; i++) {
      const b = this.bits[this.nextBit++ % this.bits.length];
      b.mesh.material = this.mat(color);
      b.mesh.position.copy(at);
      b.mesh.scale.setScalar(size * (0.6 + Math.random() * 0.8));
      b.vx = (Math.random() - 0.5) * speed;
      b.vy = Math.random() * speed * 0.9;
      b.vz = (Math.random() - 0.5) * speed;
      b.life = life * (0.6 + Math.random() * 0.6);
      b.drag = drag;
      b.grav = grav;
      b.mesh.visible = true;
    }
  }

  update(dt: number): void {
    for (const f of this.flashes) {
      if (!f.core.visible) continue;
      f.life -= dt;
      if (f.life <= 0) f.core.visible = f.star.visible = false;
    }
    for (const s of this.smokes) {
      if (!s.mesh.visible) continue;
      s.life -= dt;
      if (s.life <= 0) {
        s.mesh.visible = false;
        continue;
      }
      const k = 1 - s.life / s.max;
      s.mesh.position.y += s.vy * dt;
      s.mesh.scale.setScalar(0.06 + k * 0.3);
      s.mat.opacity = 0.3 * (1 - k);
    }
    for (const b of this.bits) {
      if (!b.mesh.visible) continue;
      b.life -= dt;
      if (b.life <= 0) {
        b.mesh.visible = false;
        continue;
      }
      const drag = Math.exp(-b.drag * dt);
      b.vx *= drag;
      b.vz *= drag;
      b.vy = b.vy * drag - b.grav * dt;
      b.mesh.position.x += b.vx * dt;
      b.mesh.position.y += b.vy * dt;
      b.mesh.position.z += b.vz * dt;
    }
    for (const h of this.holes) {
      if (!h.mesh.visible) continue;
      h.life -= dt;
      if (h.life <= 0) h.mesh.visible = false;
    }
    for (const p of this.pools) {
      if (!p.mesh.visible) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.mesh.visible = false;
        continue;
      }
      if (p.size < p.grow) {
        p.size = Math.min(p.grow, p.size + dt * 0.09);
        p.mesh.scale.set(p.size, 1, p.size * 0.8);
      }
    }
  }

  /** Floating origin moved: everything alive shifts with it. */
  shift(dx: number, dz: number): void {
    const mv = (m: THREE.Object3D): void => {
      m.position.x -= dx;
      m.position.z -= dz;
    };
    for (const f of this.flashes) { mv(f.core); mv(f.star); }
    for (const s of this.smokes) mv(s.mesh);
    for (const b of this.bits) mv(b.mesh);
    for (const h of this.holes) mv(h.mesh);
    for (const p of this.pools) mv(p.mesh);
  }

  dispose(): void {
    for (const f of this.flashes) { f.core.removeFromParent(); f.star.removeFromParent(); }
    for (const s of this.smokes) { s.mesh.removeFromParent(); s.mat.dispose(); }
    for (const b of this.bits) b.mesh.removeFromParent();
    for (const h of this.holes) h.mesh.removeFromParent();
    for (const p of this.pools) p.mesh.removeFromParent();
    this.mats.forEach((m) => m.dispose());
  }
}
