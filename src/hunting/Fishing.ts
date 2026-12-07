// FISHING (Roktim 2026-12-07: "fish shikar kora jabe"): stand at the edge of a pond / river / the Jamuna and press K.
// A bamboo rod appears in the hands, the line flies out and a red-white float lands on the water 7 - 11 m ahead. The nearest fish school
// swims to the bait; after a while the float bobs, then is pulled under: press K quickly to strike and the fish comes flying out of the
// water to the bank. Too late and the fish gets away. K while waiting reels the line back in. Everything is built in code.
import * as THREE from 'three';
import type { TerrainGenerator } from '../terrain';
import type { TerrainSample } from '../terrain/Lakes';
import { buildReefFishGeometry } from '../water/ReefFish';

export interface FishingDeps {
  /** world.root: children use ABSOLUTE world coordinates. */
  root: THREE.Object3D;
  terrain: TerrainGenerator;
  /** The player's body (its model root is in scene-local coordinates; it follows the player). */
  playerModelRoot: THREE.Object3D;
  /** Local -> world offset (floating origin). */
  origin: () => THREE.Vector3;
  lure: (x: number, z: number) => number;
  catchFish: (x: number, z: number) => { theme: [number, number, number]; size: number; pat: number } | null;
  notify: (text: string) => void;
}

type State = 'off' | 'cast' | 'wait' | 'nibble' | 'bite' | 'reel' | 'land';

const FISH_NAMES = ['রুই', 'কাতলা', 'মৃগেল', 'পাঙ্গাস', 'তেলাপিয়া', 'শিং', 'বোয়াল', 'চিতল', 'ইলিশ', 'পুঁটি', 'কই', 'শোল'];

export class Fishing {
  private state: State = 'off';
  private t = 0;
  private waitFor = 0;
  private rod: THREE.Group;
  private tip: THREE.Object3D;
  private float: THREE.Group;
  private line: THREE.Line;
  private linePos: Float32Array;
  private fish: THREE.Mesh;
  private fishMat: THREE.MeshStandardMaterial;
  private s: TerrainSample;
  private fx = 0; private fz = 0; private water = 0;
  private from = new THREE.Vector3();
  private tipW = new THREE.Vector3();
  private catchInfo: { name: string; kg: number } | null = null;
  caught = 0;

  constructor(private d: FishingDeps) {
    this.s = d.terrain.makeSample();
    // ---- bamboo rod: tapered segments with darker nodes, a cork grip and a little reel ----
    this.rod = new THREE.Group();
    const bamboo = new THREE.MeshStandardMaterial({ color: 0xc9b072, roughness: 0.6 });
    const node = new THREE.MeshStandardMaterial({ color: 0x8a7240, roughness: 0.7 });
    const grip = new THREE.MeshStandardMaterial({ color: 0x5a3c22, roughness: 0.9 });
    const L = 3.2;
    const segs = 5;
    for (let i = 0; i < segs; i++) {
      const r0 = 0.016 - (0.012 * i) / segs, r1 = 0.016 - (0.012 * (i + 1)) / segs;
      const seg = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, L / segs, 8), bamboo);
      seg.position.y = (L / segs) * (i + 0.5);
      this.rod.add(seg);
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(r1 * 1.25, r1 * 1.25, 0.018, 8), node);
      ring.position.y = (L / segs) * (i + 1);
      this.rod.add(ring);
    }
    const g = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.022, 0.34, 10), grip);
    g.position.y = 0.17;
    this.rod.add(g);
    const reel = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.03, 14), new THREE.MeshStandardMaterial({ color: 0x30353a, metalness: 0.6, roughness: 0.4 }));
    reel.rotation.z = Math.PI / 2;
    reel.position.set(0.04, 0.38, 0);
    this.rod.add(reel);
    this.tip = new THREE.Object3D();
    this.tip.position.y = L;
    this.rod.add(this.tip);
    // held in the right hand in front of the body, pointing forward and up
    this.rod.position.set(-0.22, 0.95, 0.28);
    this.rod.rotation.set(0.95, 0, 0);
    this.rod.visible = false;
    d.playerModelRoot.add(this.rod);

    // ---- float: red top, white body, a thin antenna ----
    this.float = new THREE.Group();
    const top = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xd8261c, roughness: 0.4 }));
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xf2f0ea, roughness: 0.4 }));
    body.scale.y = 1.6;
    const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.12, 6), top.material);
    ant.position.y = 0.08;
    this.float.add(top, body, ant);
    this.float.visible = false;
    d.root.add(this.float);

    // ---- line (rod tip -> float), sagging a little ----
    this.linePos = new Float32Array(16 * 3);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(this.linePos, 3));
    this.line = new THREE.Line(lg, new THREE.LineBasicMaterial({ color: 0xe8e8e8, transparent: true, opacity: 0.8 }));
    this.line.frustumCulled = false;
    this.line.visible = false;
    d.root.add(this.line);

    // ---- the caught fish (same lofted body as the river fish) ----
    this.fishMat = new THREE.MeshStandardMaterial({ color: 0xc8ccd0, metalness: 0.45, roughness: 0.35, side: THREE.DoubleSide });
    this.fish = new THREE.Mesh(buildReefFishGeometry(2), this.fishMat);
    this.fish.visible = false;
    d.root.add(this.fish);
  }

  get active(): boolean { return this.state !== 'off'; }

  /** K pressed (on foot, not swimming). */
  press(onFoot: boolean): void {
    if (!onFoot) { if (this.active) this.stop(); return; }
    switch (this.state) {
      case 'off': this.tryCast(); break;
      case 'bite': this.strike(); break;
      case 'nibble': this.d.notify('একটু বেশি তাড়াতাড়ি টান দিলেন — মাছ ভয় পেয়ে গেল'); this.reelIn(); break;
      case 'wait': this.reelIn(); break;
      default: break;
    }
  }

  stop(): void {
    this.state = 'off';
    this.rod.visible = this.float.visible = this.line.visible = this.fish.visible = false;
  }

  private tryCast(): void {
    const root = this.d.playerModelRoot;
    const o = this.d.origin();
    const yaw = root.rotation.y;
    const px = root.position.x + o.x, pz = root.position.z + o.z;
    for (const dist of [9, 7, 11, 5, 13]) {
      const x = px + Math.sin(yaw) * dist, z = pz + Math.cos(yaw) * dist;
      this.d.terrain.sample(x, z, this.s);
      if (!Number.isNaN(this.s.water) && this.s.water - this.s.h > 0.35) {
        this.fx = x; this.fz = z; this.water = this.s.water;
        this.state = 'cast';
        this.t = 0;
        this.rod.visible = this.line.visible = this.float.visible = true;
        this.from.set(px, root.position.y + (o.y || 0) + 2.2, pz);
        return;
      }
    }
    this.d.notify('🎣 পানির ধারে দাঁড়িয়ে পানির দিকে মুখ করুন, তারপর K');
  }

  private reelIn(): void {
    this.state = 'reel';
    this.t = 0;
    this.from.copy(this.float.position);
  }

  private strike(): void {
    const c = this.d.catchFish(this.fx, this.fz);
    if (!c) { this.d.notify('মাছটা ছুটে গেল!'); this.reelIn(); return; }
    const name = FISH_NAMES[Math.floor(Math.random() * FISH_NAMES.length)];
    const len = Math.max(0.18, c.size * 1.25);
    const kg = Math.max(0.15, Math.round(len * len * len * 14 * 10) / 10);
    this.catchInfo = { name, kg };
    this.fishMat.color.setRGB(Math.min(1, c.theme[0] * 0.6), Math.min(1, c.theme[1] * 0.6), Math.min(1, c.theme[2] * 0.6));
    this.fish.scale.setScalar(len);
    this.fish.visible = true;
    this.state = 'land';
    this.t = 0;
    this.from.set(this.fx, this.water, this.fz);
  }

  update(dt: number, time: number): void {
    if (this.state === 'off') return;
    this.t += dt;
    const o = this.d.origin();
    this.tip.getWorldPosition(this.tipW);
    this.tipW.add(o);
    const fl = this.float.position;
    switch (this.state) {
      case 'cast': { // the float flies out in an arc
        const k = Math.min(1, this.t / 0.9);
        fl.set(this.from.x + (this.fx - this.from.x) * k, 0, this.from.z + (this.fz - this.from.z) * k);
        fl.y = this.from.y + (this.water - this.from.y) * k + Math.sin(k * Math.PI) * 2.5;
        if (k >= 1) { this.state = 'wait'; this.t = 0; this.waitFor = 4 + Math.random() * 6; }
        break;
      }
      case 'wait':
      case 'nibble':
      case 'bite': {
        const near = this.d.lure(this.fx, this.fz);
        let dip = Math.sin(time * 1.7) * 0.012;
        if (this.state === 'wait') {
          // no school near: the bite takes longer (and may not come at all)
          if (this.t > this.waitFor * (near < 12 ? 1 : near < 45 ? 2 : 6)) { this.state = 'nibble'; this.t = 0; }
        } else if (this.state === 'nibble') {
          dip += Math.sin(time * 18) * 0.03 * (Math.sin(time * 3) > 0 ? 1 : 0.2);
          if (this.t > 1.6 + Math.random() * 0.03) { this.state = 'bite'; this.t = 0; this.d.notify('🎣 মাছ ঠোকর দিয়েছে — এখনই K!'); }
        } else {
          dip -= Math.min(0.14, this.t * 0.5);
          if (this.t > 1.4) { this.d.notify('দেরি হয়ে গেল, মাছ টোপ খেয়ে পালিয়েছে'); this.reelIn(); }
        }
        fl.set(this.fx, this.water + dip, this.fz);
        break;
      }
      case 'reel': {
        const k = Math.min(1, this.t / 0.8);
        fl.lerpVectors(this.from, this.tipW, k);
        if (k >= 1) this.stop();
        break;
      }
      case 'land': { // the fish leaps out of the water and flies to the bank, wriggling
        const k = Math.min(1, this.t / 1.1);
        const to = this.tipW;
        const x = this.from.x + (to.x - this.from.x) * k, z = this.from.z + (to.z - this.from.z) * k;
        const y = this.from.y + (to.y - 1.0 - this.from.y) * k + Math.sin(k * Math.PI) * 2.2;
        this.fish.position.set(x, y, z);
        this.fish.rotation.set(-Math.PI / 2 + Math.sin(time * 22) * 0.4, Math.atan2(to.x - this.from.x, to.z - this.from.z), Math.sin(time * 15) * 0.5);
        fl.set(x, y + 0.12 * this.fish.scale.x, z);
        if (k >= 1) {
          this.caught++;
          if (this.catchInfo) this.d.notify(`🐟 মাছ ধরলেন: ${this.catchInfo.name}, ${this.catchInfo.kg} কেজি (মোট ${this.caught}টা)`);
          this.stop();
        }
        break;
      }
    }
    // line: from the rod tip to the float, sagging in the middle (tight while a fish pulls)
    const sag = this.state === 'bite' || this.state === 'land' ? 0.05 : 0.6;
    const n = this.linePos.length / 3;
    for (let i = 0; i < n; i++) {
      const k = i / (n - 1);
      this.linePos[i * 3] = this.tipW.x + (fl.x - this.tipW.x) * k;
      this.linePos[i * 3 + 1] = this.tipW.y + (fl.y - this.tipW.y) * k - Math.sin(k * Math.PI) * sag;
      this.linePos[i * 3 + 2] = this.tipW.z + (fl.z - this.tipW.z) * k;
    }
    (this.line.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    // the rod bends towards a pulling fish
    this.rod.rotation.x = 0.95 + (this.state === 'bite' ? 0.25 + Math.sin(time * 20) * 0.05 : this.state === 'land' ? 0.5 : 0);
  }
}
