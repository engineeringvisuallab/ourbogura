import * as THREE from 'three';
import type { RiverShip, RiverShips } from './RiverShips';

/**
 * BOARD AND STEER A RIVER SHIP (Roktim 2026-12-07: "jahaj chalano jabe. jhaja utha jabe"). Walk or swim up to a launch, a cargo vessel or a
 * country boat on the Jamuna and press F: you stand at the helm. W / S = telegraph ahead / astern (each press one step), A / D = helm, Space = stop.
 * The ship will not run aground (she stops before a char or the bank). F near the bank = step ashore.
 */
export interface ShipPilotDeps {
  river: () => RiverShips | null;
  input: { isDown(code: string): boolean; wasPressed(code: string): boolean };
  player: { setInVehicle(on: boolean): void; carryTo(world: THREE.Vector3): void; teleportTo(world: THREE.Vector3): void; getWorldPosition(out: THREE.Vector3): THREE.Vector3 };
  ground: (x: number, z: number) => number;
  canBoard: () => boolean;
  prompt: (text: string) => void;
  toast: (text: string, ms?: number) => void;
  onRide: (riding: boolean) => void;
}

const NAME: Record<string, string> = { launch: 'লঞ্চ', cargo: 'মালবাহী জাহাজ', nouka: 'নৌকা' };
const STEPS = [-0.35, 0, 0.25, 0.5, 0.75, 1];

export class ShipPilot {
  ship: RiverShip | null = null;
  private step = 1;
  private tmp = new THREE.Vector3();
  private promptOn = false;

  constructor(private d: ShipPilotDeps) {}

  get riding(): boolean {
    return this.ship !== null;
  }

  /** Once per frame with the other ride keys. True = the keys belong to the ship. */
  handleKeys(): boolean {
    const inp = this.d.input;
    const s = this.ship;
    if (s) {
      if (inp.wasPressed('KeyW')) this.step = Math.min(STEPS.length - 1, this.step + 1);
      if (inp.wasPressed('KeyS')) this.step = Math.max(0, this.step - 1);
      if (inp.wasPressed('Space')) this.step = 1;
      if (inp.wasPressed('KeyF')) this.tryLeave();
      return true;
    }
    const r = this.d.river();
    if (!r || !this.d.canBoard()) return false;
    this.d.player.getWorldPosition(this.tmp);
    const near = r.nearest(this.tmp.x, this.tmp.z, 9);
    if (near && inp.wasPressed('KeyF')) {
      this.board(near);
      return true;
    }
    return false;
  }

  private board(s: RiverShip): void {
    this.ship = s;
    s.piloted = true;
    s.cmdSpeed = 0;
    s.helm = 0;
    this.step = 1;
    s.speed = 0;
    this.d.player.setInVehicle(true);
    this.d.onRide(true);
    this.d.prompt('');
    this.promptOn = false;
    this.d.toast(`${NAME[s.kind]}-এ উঠলেন: W/S = গতি বাড়ান/কমান (পেছনে যেতেও S), A/D = হাল, Space = থামুন, ঘাটের কাছে F = নামুন`, 5500);
  }

  private tryLeave(): void {
    const s = this.ship!;
    const r = this.d.river();
    if (!r) return;
    // the nearest dry ground within 70 m of the ship's side
    for (let rad = s.half * 0.3 + 6; rad < 70; rad += 4) {
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        const x = s.x + Math.cos(a) * rad, z = s.z + Math.sin(a) * rad;
        if (!r.dryAt(x, z)) continue;
        s.piloted = false;
        s.cmdSpeed = 0;
        s.speed = Math.max(0, s.speed);
        s.want = s.yaw;
        this.ship = null;
        this.d.player.setInVehicle(false);
        this.d.player.teleportTo(this.tmp.set(x, this.d.ground(x, z) + 1.2, z));
        this.d.onRide(false);
        this.d.toast('ঘাটে নামলেন', 1800);
        return;
      }
    }
    this.d.toast('পাড়ের কাছে যান (৭০ মিটারের মধ্যে) তারপর F', 2200);
  }

  update(dt: number): void {
    const s = this.ship;
    if (!s) {
      const r = this.d.river();
      if (!r) return;
      this.d.player.getWorldPosition(this.tmp);
      const near = this.d.canBoard() && r.nearest(this.tmp.x, this.tmp.z, 9);
      if (near) { this.d.prompt(`F চাপুন: ${NAME[near.kind]}-এ উঠুন ও চালান`); this.promptOn = true; } else if (this.promptOn) { this.d.prompt(''); this.promptOn = false; }
      return;
    }
    const k = (c: string): boolean => this.d.input.isDown(c);
    const maxV = s.kind === 'nouka' ? 3.1 : s.kind === 'launch' ? 8.2 : 5.8;
    s.cmdSpeed = STEPS[this.step] * maxV;
    s.helm += (((k('KeyD') ? 1 : 0) - (k('KeyA') ? 1 : 0)) - s.helm) * Math.min(1, dt * 2);
    // the player stands on deck, a little behind the middle (at the wheelhouse)
    const back = -s.half * (s.kind === 'nouka' ? 0.6 : 0.45);
    this.d.player.carryTo(this.tmp.set(s.x + Math.sin(s.yaw) * back, s.level + s.deck + 1.0, s.z + Math.cos(s.yaw) * back));
    void dt;
  }
}
