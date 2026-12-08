import * as THREE from 'three';
import { makeGun } from '../combat/GunModel';
import type { WeaponId } from '../combat/Weapons';
import { buildHuman, kneeFlex, ELBOW_REST, HAND_GRIP_Y, type HumanRig } from './HumanBody';
import { blink, closeEyes, gait, relax, resetPose } from './HumanMotion';
import { AimController } from './HumanAim';
import { Umbrella, holdArm } from '../weather/Umbrella';

/** Everything that makes one person look different from another. */
export interface Appearance {
  skin: number;
  hair: number;
  shirt: number;
  pants: number;
  shoes: number;
  /** Body height scale (1 = 1.8 m). */
  scale: number;
  headwear: 'none' | 'cap' | 'helmet' | 'topi';
  headwearColor: number;
  /** Reflective vest (site workers / engineer). */
  vest: boolean;
  /** Short beard on the chin (optional, default none). */
  beard?: boolean;
  /** Small per-person proportion variation; omitted looks use average proportions. */
  bodyType?: 'slim' | 'average' | 'stocky';
  /** shirt = shirt + trousers (default); panjabi = long loose shirt over a pyjama; lungi = wrapped skirt (trouser colour) with bare calves. */
  outfit?: 'shirt' | 'panjabi' | 'lungi';
}

export type PersonMode = 'idle' | 'walk' | 'run';

/**
 * Work poses (farm fields): an overlay on the idle / walk animation, driven by PersonModel.setWork.
 * plant = bent over planting seedlings, weed = bent over scratching the soil, cut = bent, sickle in the right hand,
 * hoe = digging / chopping, pick = reaching up to fruit, carry = basket on the head, spray = knapsack sprayer, sow = broadcasting seed, tend = spade.
 */
export type WorkPose = 'plant' | 'weed' | 'cut' | 'hoe' | 'pick' | 'carry' | 'spray' | 'sow' | 'tend';

const SKIN = [0xc68e6b, 0xb87a56, 0xa86f4c, 0xd2a07c, 0x8d5a3c, 0x9a6642];
const HAIR = [0x111111, 0x1b1410, 0x2a1d14, 0x3a2a1c];
const SHIRT = [0xf1f1ec, 0x3b6ea8, 0x2f7d5b, 0x8c2f3a, 0x6b6f76, 0xd98b2b, 0x4a4a9a, 0xb5a642, 0x2b2f36, 0xc9c0a8];
const PANTS = [0x23262d, 0x2f4a7a, 0x6a5a45, 0x3a3a3a, 0x1c2a44, 0x8a8068];
const SHOES = [0x1a1a1a, 0x3a2a1a, 0x4a4a4a];
const CAP = [0x1c3b6e, 0x8c2f3a, 0xf1f1ec, 0x2b2f36];

const pick = <T,>(a: T[], r: () => number): T => a[Math.floor(r() * a.length) % a.length];

/** A random everyday person (seeded by the caller's random function). */
export function randomAppearance(r: () => number): Appearance {
  const archetype = r();
  const skin = pick(SKIN, r);
  const hair = pick(HAIR, r);
  const bodyRoll = r();
  const bodyType: NonNullable<Appearance['bodyType']> = bodyRoll < 0.24 ? 'slim' : bodyRoll < 0.76 ? 'average' : 'stocky';
  const height = 0.92 + r() * 0.14;

  // Keep a few recognizable silhouettes from the supplied reference: site engineer,
  // traditional topi wearer, cap-wearing pedestrian, and a plain/casual pedestrian.
  // Leave a fifth of the population freely randomized so the city does not look cloned.
  if (archetype < 0.04) { // (2026-12-07: was 18 %: a street full of helmet + orange vest workers looked like a building site, not Bogura)
    return {
      // t-shirt under the orange vest (reference photo: grey, white, navy, black t-shirts)
      skin, hair: 0x211b16, shirt: pick([0x8a8d90, 0xe9e7e2, 0x24324a, 0x2a2a2c, 0x5d6b78], r), pants: pick([0x17477c, 0x204d83, 0x2f4a7a], r),
      shoes: 0x242424, scale: height, headwear: 'helmet', headwearColor: 0xffd21f,
      vest: true, beard: r() < 0.18, bodyType,
    };
  }
  if (archetype < 0.3) {
    const panjabi = r() < 0.45; // the traditional look: long panjabi over a white pyjama
    return {
      skin, hair, shirt: panjabi ? pick([0xf2efe6, 0xdcd6c4, 0xcfe0d4, 0xb9c9e0], r) : pick([0x2f7d5b, 0x347b5a, 0x4a8065], r),
      pants: panjabi ? 0xe9e5d8 : pick([0x202c3d, 0x303b4a, 0x2f4a7a], r), shoes: pick([0x28231f, 0x3a2a1a], r),
      scale: height, headwear: 'topi', headwearColor: pick([0xf2efe6, 0xe4dfd0], r),
      vest: false, beard: r() < 0.68, bodyType, outfit: panjabi ? 'panjabi' : 'shirt',
    };
  }
  if (archetype < 0.56) {
    return {
      skin, hair, shirt: pick([0x244a74, 0x233f68, 0x2d5f89], r),
      pants: pick([0x252a31, 0x30343b, 0x333c49], r), shoes: pick([0x232323, 0x444444], r),
      scale: height, headwear: 'cap', headwearColor: pick([0xf1f1ec, 0xe5e5df, 0x2b2f36], r),
      vest: false, beard: r() < 0.12, bodyType,
    };
  }
  if (archetype < 0.76) {
    return {
      skin, hair, shirt: pick([0xc9c0a8, 0xe2dbca, 0xd5d0c5], r),
      pants: pick([0x2f4a7a, 0x31537c, 0x293b50], r), shoes: pick([0x292725, 0x3a2a1a], r),
      scale: height, headwear: 'none', headwearColor: 0xf1f1ec,
      vest: false, beard: r() < 0.16, bodyType,
    };
  }

  const roll = r();
  const outfitRoll = r();
  const outfit: NonNullable<Appearance['outfit']> = outfitRoll < 0.18 ? 'lungi' : outfitRoll < 0.3 ? 'panjabi' : 'shirt';
  return {
    skin,
    hair,
    shirt: pick(SHIRT, r),
    pants: outfit === 'lungi' ? pick([0x3d5a99, 0x2f6f5a, 0x7a2f3a, 0x555a8a, 0x8a6a3a], r) : outfit === 'panjabi' ? 0xe9e5d8 : pick(PANTS, r),
    outfit,
    shoes: pick(SHOES, r),
    scale: height,
    headwear: roll < 0.12 ? 'topi' : roll < 0.3 ? 'cap' : 'none',
    headwearColor: roll < 0.12 ? 0xf2efe6 : pick(CAP, r),
    vest: false,
    beard: r() < 0.18,
    bodyType,
  };
}

/** The player's own look (white helmet, orange vest) - used when the player sits in a vehicle. */
export const ENGINEER_LOOK: Appearance = {
  skin: 0xe0b08a,
  hair: 0x2a1d14,
  shirt: 0x2a3550, // navy t-shirt under the orange vest
  pants: 0x2f4a7a,
  shoes: 0x3a2a1a,
  scale: 1,
  headwear: 'helmet',
  headwearColor: 0xf4f2ea, // 2026-11-23: white safety helmet (was yellow 0xffd21f)
  vest: true,
  bodyType: 'average',
};

// ---- shared materials (dozens of people, a handful of GPU objects; the body geometry is shared in HumanBody.ts) ----
const mats = new Map<number, THREE.MeshLambertMaterial>();
const mat = (c: number): THREE.MeshLambertMaterial => {
  let m = mats.get(c);
  if (!m) {
    m = c === CAMO ? camoMaterial() : new THREE.MeshLambertMaterial({ color: c });
    mats.set(c, m);
  }
  return m;
};

/** ARMY (Roktim 2026-12-07): this "colour" asks for the woodland camouflage cloth (Bangladesh Army combat dress) instead of a plain colour. */
export const CAMO = 0x01ca40;

/**
 * Woodland camouflage drawn in the shader from the body's rest-pose position (no texture, no UVs): four colours (leaf green, brown,
 * near-black, khaki) in big irregular blotches, so each soldier wears the same printed cloth that moves with the body.
 */
function camoMaterial(): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ color: 0xffffff });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCamo;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCamo = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vCamo;
float cmH(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float cmN(vec3 p) {
  vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(cmH(i), cmH(i + vec3(1,0,0)), f.x), mix(cmH(i + vec3(0,1,0)), cmH(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(cmH(i + vec3(0,0,1)), cmH(i + vec3(1,0,1)), f.x), mix(cmH(i + vec3(0,1,1)), cmH(i + vec3(1,1,1)), f.x), f.y), f.z);
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  vec3 q = vCamo * vec3(9.0, 6.5, 9.0);
  float a = cmN(q) * 0.65 + cmN(q * 2.3 + 7.0) * 0.35;
  float b = cmN(q * 1.2 + 31.0) * 0.65 + cmN(q * 2.7 + 3.0) * 0.35;
  vec3 col = vec3(0.19, 0.23, 0.12);                                   // leaf green (base)
  col = mix(col, vec3(0.30, 0.24, 0.15), smoothstep(0.52, 0.56, a));   // brown
  col = mix(col, vec3(0.07, 0.07, 0.055), smoothstep(0.6, 0.64, b));   // black
  col = mix(col, vec3(0.42, 0.40, 0.27), smoothstep(0.66, 0.7, a) * (1.0 - smoothstep(0.55, 0.6, b))); // khaki
  diffuseColor.rgb = col;
}`);
  };
  m.customProgramCacheKey = () => 'person-camo';
  return m;
}

/**
 * How a seated person sits (radians; see PersonModel.setSeated). `lean` tips the whole upper body forward about the hips,
 * `thigh` / `arm` are measured from straight down in the WORLD (negative = swung forward), `knee` bends the shin back
 * relative to the thigh, `elbow` bends the forearm forward (default -0.3), `spread` is the half distance between the hips.
 */
export interface SeatPose {
  lean: number;
  thigh: number;
  knee: number;
  arm: number;
  spread: number;
  elbow?: number;
}

/** Car / bus / rickshaw seat: upright, legs straight forward (shins down), hands on the wheel. */
export const SIT_POSE: SeatPose = { lean: 0, thigh: -1.45, knee: 1.5, arm: -1.15, spread: 0.11, elbow: -0.3 };
/** Sport-bike rider: tucked forward onto the clip-on bars, knees gripping the tank, feet on the rear-set pegs. */
export const BIKE_RIDER_POSE: SeatPose = { lean: 0.72, thigh: -0.88, knee: 1.76, arm: -0.59, spread: 0.17, elbow: -0.15 };
/** Pillion: sits more upright behind the rider, hands on his waist. */
export const BIKE_PILLION_POSE: SeatPose = { lean: 0.4, thigh: -0.66, knee: 1.32, arm: -0.9, spread: 0.16, elbow: -0.3 };

/**
 * Procedural realistic-shaped person (no model files): rounded torso, neck, face, hair, tapered arms with elbows
 * and hands, thighs / knees / shins and shoes (see HumanBody.ts). Faces +Z, feet at y = 0 when standing.
 * `setSeated(true)` puts the hips at the model origin with legs forward and hands on the wheel (for drivers).
 */
export class PersonModel {
  readonly root = new THREE.Group();
  private pivot: THREE.Group; // at the hips
  private rig: HumanRig;
  private idleT = Math.random() * 20;
  private legL: THREE.Object3D;
  private legR: THREE.Object3D;
  private shinL: THREE.Object3D;
  private shinR: THREE.Object3D;
  private armL: THREE.Object3D;
  private armR: THREE.Object3D;
  private foreL: THREE.Object3D;
  private foreR: THREE.Object3D;
  private phase = Math.random() * 6;
  private seated = false;
  /** Shoes live in their own joint at the ankle (built on first use) so a bike rider's soles can stay flat on the pegs. */
  private footL: THREE.Object3D | null = null;
  private footR: THREE.Object3D | null = null;
  private legRestX = 0.11;
  private gun: THREE.Group | null = null;
  private aiming = false;
  private aimer = new AimController();
  /** 0 = back, 1 = face down, 2 / 3 = on the one / other side: how this person falls when shot. */
  private deathStyle = 0;
  private flinch = 0;
  private lod: 0 | 1 = 0;
  private fall = 0; // 0 = standing ... 1 = lying on the ground
  /** REAL DEATH (2026-12-08): seconds since the shot, the knee-buckle amount, the fall speed (headshot = drops at once) and the side twist. */
  private deadT = -1;
  private deadFast = false;
  private deadTwist = 0;
  private work: WorkPose | null = null;
  private workT = Math.random() * 6;
  private fallTarget = 0;
  /** RAIN: the umbrella (built on the first rain) and whether this person wants it up. */
  private umbrella: Umbrella | null = null;
  private umbrellaWant = false;
  /**
   * REAL STANCE (2026-12-07): a standing person is never a symmetric statue. Each person gets their own relaxed pose: the weight on one leg (the
   * other knee a little bent and the foot a little forward / out), the hips tilted over the standing leg, the shoulders the other way, the arms
   * a little away from the body with soft elbows, the head a little tilted. The pose slowly changes sides now and then.
   */
  private stance = {
    side: Math.random() < 0.5 ? -1 : 1,
    abd: 0.07 + Math.random() * 0.07,
    elbow: -0.22 - Math.random() * 0.22,
    knee: 0.1 + Math.random() * 0.12,
    tilt: (Math.random() - 0.5) * 0.12,
    swapT: 6 + Math.random() * 14,
    w: 0,
  };

  constructor(readonly look: Appearance) {
    const rig = buildHuman(look, mat);
    this.rig = rig;
    this.pivot = rig.pivot;
    // the skinned body already has ankle bones; the rigid one builds them on first use (splitFeet)
    this.footL = rig.footL ?? null;
    this.footR = rig.footR ?? null;
    this.legL = rig.legL;
    this.legR = rig.legR;
    this.shinL = rig.shinL;
    this.shinR = rig.shinR;
    this.armL = rig.armL;
    this.armR = rig.armR;
    this.foreL = rig.foreL;
    this.foreR = rig.foreR;
    this.pivot.position.y = 0.9;
    this.legRestX = this.legR.position.x;
    this.root.add(this.pivot);
    this.root.scale.setScalar(look.scale);
  }

  /** Put a gun in the right hand (null = no gun). */
  setGun(id: WeaponId | null): void {
    if (this.gun) {
      this.gun.removeFromParent();
      this.gun = null;
    }
    if (id) {
      this.gun = makeGun(id);
      const hand = this.rig.handR; // skinned body: the gun sits in the hand bone (two-hand grip, see HumanAim)
      if (hand) {
        this.gun.position.set(0, -0.05, 0);
        hand.add(this.gun);
      } else {
        this.gun.position.set(0, HAND_GRIP_Y, 0);
        this.foreR.add(this.gun);
      }
    }
    this.aimer.setGun(id, this.rig.handR ? this.gun : null);
  }

  /** One shot was fired: the gun kicks up. */
  kick(strength = 1): void {
    this.aimer.kick(strength);
  }

  /** Got hit but not dead: the body jerks. */
  hit(): void {
    this.flinch = 1;
  }

  /** Far away from the camera: the cheaper mesh (same skeleton, same animation). */
  setLod(level: 0 | 1): void {
    if (level === this.lod) return;
    this.lod = level;
    this.rig.setLod?.(level);
  }

  /** Release the skeleton's GPU texture (the person leaves the world for good). */
  dispose(): void {
    this.rig.dispose?.();
  }

  /** Arm raised, pointing the gun forward. */
  setAiming(on: boolean): void {
    this.aiming = on;
  }

  /** RAIN: put the umbrella up (true) or fold it (false). It opens / closes smoothly; seated and fallen people never hold one. */
  setUmbrella(on: boolean): void {
    this.umbrellaWant = on;
    if (on && !this.umbrella) this.umbrella = new Umbrella(this.pivot, this.armL.position.x < 0 ? -1 : 1, Math.random());
  }

  /** True while the umbrella is (partly) open. */
  get hasUmbrellaUp(): boolean {
    return !!this.umbrella && this.umbrella.open > 0.02;
  }

  /** A work pose (farm work) on top of the walk / idle animation; null = normal again. */
  setWork(w: WorkPose | null): void {
    this.work = w;
  }

  get working(): WorkPose | null {
    return this.work;
  }

  /** Fall down (true) / stand up (false). Animated in update(). */
  setDead(dead: boolean, style = 0): void {
    this.fallTarget = dead ? 1 : 0;
    this.deathStyle = style;
    if (dead) {
      this.aiming = false;
      if (this.fall === 0) { this.deadT = 0; this.deadTwist = (Math.random() - 0.5) * 0.5; }
    } else {
      this.deadT = -1;
      this.deadFast = false;
    }
    closeEyes(this.rig, dead);
  }

  /**
   * REAL DEATH (2026-12-08): killed by a bullet travelling along world (dx, dz): the body falls the way the bullet pushes it (shot from the
   * front = on the back, from behind = face down, from a side = on the other side). A headshot drops the person at once (no stagger).
   */
  setDeadFrom(dx: number, dz: number, head: boolean): void {
    const h = this.root.rotation.y;
    const fwd = dx * Math.sin(h) + dz * Math.cos(h); // along the person's facing (+ = the bullet pushes him forward)
    const side = dx * Math.cos(h) - dz * Math.sin(h); // along his local +x
    let style: number;
    if (Math.abs(fwd) >= Math.abs(side) * 0.8) style = fwd > 0 ? 1 : 0;
    else style = side > 0 ? 3 : 2;
    this.deadFast = head;
    this.setDead(true, style);
  }

  get isSeated(): boolean {
    return this.seated;
  }

  /** Moves each shoe out of its shin into an ankle joint (looks identical until the foot is rotated). */
  private splitFeet(): void {
    if (this.footL) return;
    for (const shin of [this.shinL, this.shinR]) {
      const shoe = shin.children[1] as THREE.Mesh; // shin mesh = children[0], shoe mesh = children[1] (see HumanBody.buildHuman)
      const foot = new THREE.Group();
      foot.position.y = -0.36; // the ankle: end of the shin
      shin.add(foot);
      foot.add(shoe); // add() re-parents
      shoe.position.y = 0.36; // keeps the shoe exactly where it was
      if (shin === this.shinL) this.footL = foot;
      else this.footR = foot;
    }
  }

  setSeated(on: boolean, pose: SeatPose = SIT_POSE): void {
    this.seated = on;
    if (on) {
      resetPose(this.rig);
      this.legL.rotation.z = this.legR.rotation.z = 0; // no standing stance on a seat
      this.armL.rotation.z = this.armR.rotation.z = 0;
      this.stance.w = 0;
    }
    if (on && this.umbrella) {
      this.umbrella.open = 0;
      this.umbrella.root.visible = false;
    }
    this.pivot.position.y = on ? 0 : 0.9;
    const tucked = on && pose.lean !== 0;
    if (tucked) this.splitFeet();
    if (on) {
      this.pivot.rotation.x = pose.lean;
      // legs / arms hang from the (tipped) upper body, so their angles are relative to the lean
      this.legL.rotation.x = this.legR.rotation.x = pose.thigh - pose.lean;
      this.shinL.rotation.x = this.shinR.rotation.x = pose.knee; // knees bent
      this.armL.rotation.x = this.armR.rotation.x = pose.arm - pose.lean;
      this.foreL.rotation.x = this.foreR.rotation.x = pose.elbow ?? -0.3;
    } else {
      if (this.fall === 0) this.pivot.rotation.x = 0;
      this.legL.rotation.x = this.legR.rotation.x = 0;
      this.shinL.rotation.x = this.shinR.rotation.x = 0;
      this.armL.rotation.x = this.armR.rotation.x = 0;
      this.foreL.rotation.x = this.foreR.rotation.x = ELBOW_REST;
    }
    // car seats keep the body-type leg spacing; only the bike poses set their own (wider) hip spread
    const spread = on && pose !== SIT_POSE ? pose.spread : this.legRestX;
    this.legL.position.x = -spread;
    this.legR.position.x = spread;
    if (this.footL && this.footR) {
      // keep the soles flat whatever the leg does: total world angle of the shin = thigh + knee (+ lean is already inside `thigh`)
      this.footL.rotation.x = this.footR.rotation.x = on && tucked ? -(pose.thigh + pose.knee) : 0;
    }
  }

  /**
   * A seated person whose limbs are posed every frame (a cyclist: the legs follow the pedals, the hands stay on the grips). Call setSeated(true, pose with
   * lean != 0) first. Angles as in SeatPose (thigh / arm from straight down, negative = forward; knee + = shin back; elbow negative = forearm forward);
   * index 0 = the side at x < 0, 1 = the side at x > 0. `lean` tips the upper body forward about the hips.
   */
  setSeatedLimbs(lean: number, thigh: readonly [number, number], knee: readonly [number, number], arm: readonly [number, number], elbow: readonly [number, number], spread = 0.11): void {
    if (!this.seated) return;
    this.splitFeet();
    this.pivot.rotation.x = lean;
    const legs = [this.legL, this.legR], shins = [this.shinL, this.shinR], feet = [this.footL, this.footR];
    const arms = [this.armL, this.armR], fores = [this.foreL, this.foreR];
    for (let i = 0; i < 2; i++) {
      legs[i].rotation.x = thigh[i] - lean;
      shins[i].rotation.x = knee[i];
      const foot = feet[i];
      if (foot) foot.rotation.x = -(thigh[i] + knee[i]); // the sole stays flat on the pedal
      arms[i].rotation.x = arm[i] - lean;
      fores[i].rotation.x = elbow[i];
    }
    this.legL.position.x = -spread;
    this.legR.position.x = spread;
  }

  /** Smoothly turn to face `heading` (radians about Y, 0 = +Z). */
  setHeading(heading: number, dt: number): void {
    let d = heading - this.root.rotation.y;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this.root.rotation.y += d * Math.min(1, 10 * dt);
  }

  update(dt: number, speed: number, mode: PersonMode): void {
    if (this.seated) return;
    if (this.deadT >= 0 && this.fallTarget === 1) {
      // REAL DEATH: a short stagger (knees give way, the body sags), then the body tips over faster and faster like a falling
      // weight (gravity), hits the ground with a small bounce and settles. A headshot skips the stagger.
      this.deadT += dt;
      const t = this.deadT;
      const buckleT = this.deadFast ? 0.04 : 0.2;
      const dropT = this.deadFast ? 0.42 : 0.55;
      const buckle = Math.min(1, t / buckleT);
      const u = Math.max(0, t - buckleT * 0.6) / dropT;
      let f = Math.min(1, u * u); // accelerating fall
      if (u >= 1) {
        const a = u - 1; // after the impact: one damped bounce
        f = 1 - 0.07 * Math.sin(a * 9) * Math.exp(-a * 5);
        if (a > 1.6) { f = 1; this.deadT = -1; }
      }
      this.fall = f;
      const st = this.deathStyle;
      const sag = 0.18 * buckle * (1 - f); // the knees bend before the body goes over
      this.pivot.rotation.x = st >= 2 ? 0 : (st === 1 ? 1 : -1) * (Math.PI / 2) * f;
      this.pivot.rotation.z = st >= 2 ? (st === 2 ? 1 : -1) * (Math.PI / 2) * f : 0;
      this.pivot.rotation.y = this.deadTwist * f;
      this.pivot.position.y = 0.9 + (0.14 - 0.9) * f - sag;
      if (this.rig.chest) {
        const lag = Math.max(0, Math.min(1, f * 1.15 - 0.05)); // arms / head trail the body a little, then flop
        const flop = u >= 1 ? 0.12 * Math.sin((u - 1) * 7) * Math.exp(-(u - 1) * 4) : 0;
        this.legL.rotation.x = -0.25 * f - 0.35 * buckle * (1 - f);
        this.legR.rotation.x = 0.1 * f - 0.2 * buckle * (1 - f);
        this.shinL.rotation.x = 0.9 * f + 0.7 * buckle * (1 - f);
        this.shinR.rotation.x = 0.5 * f + 0.45 * buckle * (1 - f);
        this.armL.rotation.set(-0.5 * lag + flop, 0, -1.2 * lag);
        this.armR.rotation.set(-0.2 * lag - flop, 0, 1.0 * lag);
        this.foreL.rotation.x = -0.4 * lag;
        this.foreR.rotation.x = -0.3 * lag;
        this.rig.head!.rotation.set((st === 1 ? -0.4 : 0.35) * lag + flop, 0.3 * lag, 0.2 * lag);
      }
    } else if (this.fall !== this.fallTarget) {
      this.fall += Math.sign(this.fallTarget - this.fall) * Math.min(Math.abs(this.fallTarget - this.fall), dt * 3);
      const f = this.fall;
      const st = this.deathStyle;
      this.pivot.rotation.x = st >= 2 ? 0 : (st === 1 ? 1 : -1) * (Math.PI / 2) * f; // back / face down
      this.pivot.rotation.z = st >= 2 ? (st === 2 ? 1 : -1) * (Math.PI / 2) * f : 0; // on the side
      if (f === 0) this.pivot.rotation.y = 0;
      this.pivot.position.y = 0.9 + (0.14 - 0.9) * f;
      if (this.rig.chest) {
        // the knees buckle, the arms fly out, the head lolls
        const sin = Math.sin(f * Math.PI);
        this.legL.rotation.x = -0.25 * f;
        this.legR.rotation.x = 0.1 * f;
        this.shinL.rotation.x = 0.9 * f + 0.3 * sin;
        this.shinR.rotation.x = 0.5 * f;
        this.armL.rotation.set(-0.5 * f, 0, -1.2 * f);
        this.armR.rotation.set(-0.2 * f, 0, 1.0 * f);
        this.foreL.rotation.x = -0.4 * f;
        this.foreR.rotation.x = -0.3 * f;
        this.rig.head!.rotation.set((st === 1 ? -0.4 : 0.35) * f, 0.3 * f, 0.2 * f);
      }
    }
    if (this.fall > 0) {
      if (this.umbrella) {
        this.umbrella.open = 0;
        this.umbrella.root.visible = false;
      }
      return; // lying: no walking animation
    }
    const k = Math.min(1, 14 * dt);
    this.idleT += dt;
    if (this.lod === 0) blink(this.rig, dt);
    // arms hang a little away from the body (real stance) when standing; close to the body while walking / running
    const st = this.stance;
    st.w += ((mode === 'idle' && !this.work && !this.aiming && !this.gun ? 1 : 0) - st.w) * Math.min(1, 3 * dt);
    if (!this.aimer.active) {
      this.armL.rotation.z += (-st.abd * st.w - 0.03 - this.armL.rotation.z) * k;
      this.armR.rotation.z += (st.abd * st.w + 0.03 - this.armR.rotation.z) * k;
    }
    const ease = (g: THREE.Object3D, target: number) => {
      g.rotation.x += (target - g.rotation.x) * k;
    };
    if (mode === 'walk' || mode === 'run') {
      this.phase += dt * (3 + speed * 0.9);
      const amp = mode === 'run' ? 0.95 : 0.55;
      const s = Math.sin(this.phase);
      ease(this.legL, s * amp);
      ease(this.legR, -s * amp);
      ease(this.shinL, kneeFlex(this.phase, amp, true));
      ease(this.shinR, kneeFlex(this.phase, amp, false));
      ease(this.armL, -s * amp * 0.9);
      ease(this.armR, s * amp * 0.9);
      const elbow = mode === 'run' ? -1.0 : -0.3;
      ease(this.foreL, elbow);
      ease(this.foreR, this.gun ? -0.1 : elbow);
      this.legL.rotation.z -= this.legL.rotation.z * k; // (standing feet apart -> straight again)
      this.legR.rotation.z -= this.legR.rotation.z * k;
      gait(this.rig, this.phase, amp, mode === 'run', k);
    } else {
      relax(this.rig, this.idleT, k, true);
      // weight on one leg: the free leg's knee bends a little and its foot steps a little forward; the hips drop on the free side
      st.swapT -= dt;
      if (st.swapT <= 0) { st.side = -st.side; st.swapT = 8 + Math.random() * 16; }
      const w = st.w;
      const freeL = st.side < 0; // st.side = the side that carries the weight (-1 = left)
      ease(this.legL, (freeL ? -0.06 : 0.015) * w);
      ease(this.legR, (freeL ? 0.015 : -0.06) * w);
      ease(this.shinL, (freeL ? st.knee : 0) * w);
      ease(this.shinR, (freeL ? 0 : st.knee) * w);
      this.legL.rotation.z += ((freeL ? -0.05 : -0.02) * w - this.legL.rotation.z) * k; // feet a little apart
      this.legR.rotation.z += ((freeL ? 0.02 : 0.05) * w - this.legR.rotation.z) * k;
      this.pivot.rotation.z += (st.side * 0.035 * w - this.pivot.rotation.z) * k; // hip tilt over the standing leg
      if (this.rig.chest) this.rig.chest.rotation.z += (-st.side * 0.03 * w - this.rig.chest.rotation.z) * k; // shoulders the other way
      if (this.rig.head) this.rig.head.rotation.z += (st.tilt * w - this.rig.head.rotation.z) * k;
      ease(this.armL, -0.04 * w);
      ease(this.armR, -0.04 * w);
      ease(this.foreL, ELBOW_REST + (st.elbow - ELBOW_REST) * w);
      ease(this.foreR, this.gun ? -0.05 : ELBOW_REST + (st.elbow * 0.85 - ELBOW_REST) * w);
    }
    if (this.work) this.applyWork(dt);
    else if (Math.abs(this.pivot.rotation.x) > 0.002) ease(this.pivot, 0);
    if (this.aiming) {
      ease(this.armR, -1.5);
      ease(this.armL, -1.25);
      ease(this.foreR, 0);
      ease(this.foreL, -0.15);
    } else if (this.gun && mode === 'idle') {
      ease(this.armR, -0.35); // gun held low
    }
    this.aimer.update(this.rig, dt, this.aiming, 0);
    if (this.flinch > 0.01 && this.rig.chest && this.rig.head) {
      this.flinch *= Math.exp(-9 * dt);
      this.rig.chest.rotation.x -= this.flinch * 0.07;
      this.rig.head.rotation.x -= this.flinch * 0.05;
      this.pivot.position.y -= this.flinch * 0.03;
    }
    if (this.umbrella) {
      const o = this.umbrella.update(dt, this.umbrellaWant && !this.aiming && !this.work);
      holdArm(this.armL, this.foreL, o);
    }
  }

  /** Farm work: tilts the body about the hips and moves the arms / legs of the current WorkPose (angles relative to the tipped body). */
  private applyWork(dt: number): void {
    const w = this.work!;
    this.workT += dt;
    const t = this.workT;
    const k = Math.min(1, 9 * dt);
    const to = (g: THREE.Object3D, v: number) => {
      g.rotation.x += (v - g.rotation.x) * k;
    };
    let lean = 0;
    let aL = 0;
    let aR = 0;
    let fL = ELBOW_REST;
    let fR = ELBOW_REST;
    let legs = false; // bent poses: legs stay upright (counter the lean) and stand still
    switch (w) {
      case 'plant':
        lean = 1.12 + Math.sin(t * 1.3) * 0.06; aL = -0.35 - Math.sin(t * 2.4) * 0.4; aR = -0.35 + Math.sin(t * 2.4) * 0.4; fL = fR = -0.25; legs = true; break;
      case 'weed':
        lean = 1.0 + Math.sin(t * 1.1) * 0.05; aL = -0.4 + Math.sin(t * 3) * 0.3; aR = -0.4 - Math.sin(t * 3) * 0.3; fL = fR = -0.2; legs = true; break;
      case 'cut':
        lean = 0.95 + Math.sin(t * 1.6) * 0.07; aL = -0.85; fL = -0.5; aR = -0.45 + Math.sin(t * 3.2) * 0.65; fR = -0.9 + Math.sin(t * 3.2) * 0.35; legs = true; break;
      case 'hoe':
        lean = 0.35 + Math.max(0, Math.sin(t * 2.6)) * 0.35; aL = aR = -1.75 + Math.sin(t * 2.6) * 1.05; fL = fR = -0.35; break;
      case 'pick':
        lean = -0.06; aR = -2.55 + Math.sin(t * 1.7) * 0.3; fR = -0.25; aL = -0.7; fL = -1.3; break;
      case 'carry':
        aL = aR = -2.75; fL = fR = -1.35; break;
      case 'spray':
        lean = 0.1; aR = -1.35 + Math.sin(t * 3.1) * 0.25; fR = -0.3; aL = -0.2; break;
      case 'sow':
        lean = 0.18; aR = -0.5 + Math.sin(t * 2.2) * 0.95; fR = -0.55; aL = -0.35; fL = -0.9; break;
      case 'tend':
        lean = 0.3; aL = aR = -0.85 + Math.sin(t * 1.4) * 0.25; fL = fR = -0.55; break;
    }
    to(this.pivot, lean);
    if (legs) {
      to(this.legL, -lean);
      to(this.legR, -lean);
      to(this.shinL, 0);
      to(this.shinR, 0);
    }
    to(this.armL, aL - lean);
    to(this.armR, aR - lean);
    to(this.foreL, fL);
    to(this.foreR, fR);
  }
}

/** ARMY (Roktim 2026-12-07): Bangladesh Army combat dress: woodland camouflage shirt + trousers, black boots, an olive patrol cap. */
export const ARMY_LOOK: Appearance = {
  skin: 0xa86f4c, hair: 0x111111, shirt: CAMO, pants: CAMO, shoes: 0x0e0e0e,
  scale: 1.02, headwear: 'cap', headwearColor: 0x3b4526, vest: false, bodyType: 'average', outfit: 'shirt',
};
