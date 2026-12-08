import * as THREE from 'three';
import type { TerrainGenerator } from '../terrain';
import type { AirplaneManager } from './AirplaneManager';
import { createAirplaneModel, type AirplaneModel } from './AirplaneModel';
import { AIRLINER, JET, JetFlight, type JetControls } from './JetFlight';
import { AircraftWreck, ejectPoint, type CrashFx } from '../combat/AircraftWreck';

/** What the jet needs from the game (kept small so the class has no dependency on the Engine). */
export interface PlayerJetDeps {
  root: THREE.Object3D; // world.root: children use ABSOLUTE world coordinates
  container: HTMLElement;
  terrain: TerrainGenerator;
  planes: AirplaneManager;
  input: { isDown(code: string): boolean; wasPressed(code: string): boolean };
  player: {
    active: boolean;
    inVehicle: boolean;
    setInVehicle(on: boolean): void;
    carryTo(world: THREE.Vector3): void;
    teleportTo(world: THREE.Vector3): void;
    getWorldPosition(out: THREE.Vector3): THREE.Vector3;
    /** The body's velocity (m/s): the pilot thrown out of a crashing jet gets a push. */
    readonly vel?: THREE.Vector3;
  };
  /** Explosions / fire / smoke for a crash (null = no effects yet). */
  crashFx?: () => CrashFx | null;
  /** The orbit camera: the jet turns its yaw so the camera swings round behind the jet. */
  orbit: { yaw: number; elevation: number };
  /** True when the player may climb in right now (on foot, not in free-fly, not in a vehicle). */
  canBoard: () => boolean;
  prompt: (text: string) => void;
  toast: (text: string, ms?: number) => void;
  /** Called when the player gets in / out (the camera distance changes). */
  onRide: (riding: boolean) => void;
  /** 'fighter' (default: the military jet on the sea airport) or 'airliner' (the passenger jet at the old airport's gate 0). */
  kind?: 'fighter' | 'fighter-old' | 'airliner';
}

/** Flight data for the instruments and the tests. */
export interface JetTelemetry {
  speed: number; // m/s
  altAgl: number; // m above the ground
  altAsl: number; // m above the sea
  vspeed: number; // m/s
  heading: number; // compass degrees, 0 = north
  throttle: number;
  afterburner: boolean;
  gear: boolean;
  onGround: boolean;
  stall: boolean;
  pitch: number;
  roll: number;
}

const deg = (r: number): number => (r * 180) / Math.PI;
const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
const bnn = (n: number): string => String(Math.round(n)).replace(/\d/g, (d) => BN_DIGITS[+d]);

/**
 * THE PLAYER'S FIGHTER JET. A parked jet stands on the military apron of the sea airport: walk up to it and press F. Keys while flying: Space or H / C or Ctrl throttle up / down
 * (afterburner at full throttle), R line up on the runway, on the ground W go / S brake, W / S pitch down / up, A / D bank (the jet turns), Q / E rudder (steers on the ground), G landing gear, B wheel brakes, X stabiliser on / off,
 * F get out (only when the jet stands still on the ground). Take off: full throttle, at about 280 km/h pull back (S), pull the gear up (G). Land: gear down, speed below
 * about 400 km/h, level wings, sink rate below 7 m/s - a hard landing destroys the jet (it is brought back to its hardstand). The flight model is a small arcade one
 * (kinematic): speed from the throttle, the nose decides the path, coordinated turns, stall below 56 m/s.
 */
export class PlayerJet {
  readonly model: AirplaneModel;
  riding = false;
  /** The jet stands here when nobody flies it. */
  private parked = true;
  private readonly fl: JetFlight;
  private get st(): JetFlight['st'] { return this.fl.st; }
  private home = { x: 0, y: 0, z: 0, heading: 0 };
  private tmp = new THREE.Vector3();
  private hud: JetHud;
  private audio = new JetAudio();
  private promptOn = false;
  private boardedT = 0;
  /** The passenger jet (heavier, slower, no afterburner). */
  private readonly big: boolean;
  private readonly airportId: string;
  /** The burning wreck after a crash; the jet is brought back to its stand when it has burnt out. */
  private readonly wreck: AircraftWreck;
  private wreckT = 0;

  constructor(private d: PlayerJetDeps) {
    this.big = d.kind === 'airliner';
    this.wreck = new AircraftWreck(() => d.crashFx?.() ?? null);
    this.fl = new JetFlight((x, z) => this.ground(x, z), (x, z) => this.isWater(x, z), this.big ? AIRLINER : JET);
    this.model = createAirplaneModel(this.big ? 'airliner' : 'fighter');
    d.root.add(this.model.group);
    this.hud = new JetHud(d.container);
    // Our Bogura: both the passenger jet and the fighter stand at the old airport (west of town), so the player finds them in one place
    this.airportId = this.big || d.kind === 'fighter-old' ? 'old' : 'sea';
    const ap = d.planes.airport(this.airportId), s = this.big ? ap.stands.gate0 : ap.stands.mil0 ?? ap.stands.mil4;
    this.home = { x: s.x, y: ap.y, z: s.z, heading: s.heading };
    this.resetToHome();
  }

  private resetToHome(): void {
    const s = this.st;
    this.wreck.clear();
    this.wreckT = 0;
    s.x = this.home.x; s.y = this.home.y; s.z = this.home.z; s.heading = this.home.heading;
    s.pitch = 0; s.roll = 0; s.speed = 0; s.throttle = 0; s.sink = 0; s.vy = 0; s.gear = true; s.ab = false; s.onGround = true; s.stall = false; s.crashT = 0;
    this.parked = true;
    this.model.group.visible = true;
    this.apply();
  }

  private apply(): void {
    const s = this.st;
    this.model.place(s.x, s.y, s.z, s.heading, s.pitch, s.roll);
    this.model.setGear(s.gear);
  }

  private ground(x: number, z: number): number {
    return Math.max(0.2, this.d.terrain.heightAt(x, z)); // the sea counts as a flat surface at 0.2 m (touching it = a crash, see touchdown)
  }
  private isWater(x: number, z: number): boolean {
    return this.d.terrain.heightAt(x, z) < 0.3;
  }

  telemetry(): JetTelemetry {
    const s = this.st, g = this.ground(s.x, s.z);
    return {
      speed: s.speed, altAgl: Math.max(0, s.y - g), altAsl: s.y, vspeed: s.vy, heading: (deg(s.heading) + 90 + 360) % 360, throttle: s.throttle,
      afterburner: s.ab, gear: s.gear, onGround: s.onGround, stall: s.stall, pitch: s.pitch, roll: s.roll,
    };
  }

  /** Once per frame, before the other vehicle keys. Returns true when F belongs to the jet (or the player is flying it). */
  handleKeys(): boolean {
    const inp = this.d.input;
    if (this.riding) {
      if (inp.wasPressed('KeyG') && !this.st.onGround) { this.st.gear = !this.st.gear; this.d.toast(this.st.gear ? 'ল্যান্ডিং গিয়ার নামানো' : 'ল্যান্ডিং গিয়ার তোলা', 1200); }
      if (inp.wasPressed('KeyX')) { this.st.assist = !this.st.assist; this.d.toast(this.st.assist ? 'স্থিতিশীলকারী চালু' : 'স্থিতিশীলকারী বন্ধ', 1200); }
      if (inp.wasPressed('KeyR')) this.lineUp();
      if (inp.wasPressed('KeyF')) this.tryExit();
      return true;
    }
    if (this.d.canBoard() && this.near() && inp.wasPressed('KeyF')) {
      this.board();
      return true;
    }
    return false;
  }

  private near(): boolean {
    if (!this.parked || this.st.crashT > 0) return false;
    this.d.player.getWorldPosition(this.tmp);
    return Math.hypot(this.tmp.x - this.st.x, this.tmp.z - this.st.z) < 11 && Math.abs(this.tmp.y - this.st.y) < 6;
  }

  private board(): void {
    this.riding = true;
    this.parked = false;
    this.boardedT = 0;
    this.d.player.setInVehicle(true);
    this.d.onRide(true);
    this.d.orbit.elevation = 0.2;
    this.hud.show();
    this.audio.start();
    this.d.prompt('');
    this.promptOn = false;
    this.d.toast(this.big ? 'বিমানের ককপিটে: R = রানওয়েতে যান, W/A/D = মাটিতে চালান, Space/H = থ্রটল, ২৯০ কিমি/ঘণ্টায় S টেনে উড়ুন, G = চাকা' : 'ফাইটার জেটে: R = রানওয়েতে যান, W/A/D = মাটিতে চালান, Space/H = থ্রটল (পুরো দিলে আফটারবার্নার), ২৮০ কিমি/ঘণ্টায় S টানুন, G = চাকা', 6000);
  }

  /** R on the ground (stopped): the plane is towed to the start of the nearer runway end, pointing down the runway, ready for take-off. */
  private lineUp(): void {
    const s = this.st;
    if (!s.onGround || s.speed > 4) { this.d.toast('রানওয়েতে যেতে আগে মাটিতে থামুন (S)', 1800); return; }
    const ap = this.d.planes.airport(this.airportId);
    const ends = [ap.takeoffEnd(1), ap.takeoffEnd(-1)];
    const e = ends.sort((a, b) => Math.hypot(a.x - s.x, a.z - s.z) - Math.hypot(b.x - s.x, b.z - s.z))[0];
    s.x = e.x; s.z = e.z; s.y = this.ground(e.x, e.z); s.heading = e.heading; s.speed = 0; s.throttle = 0; s.pitch = 0; s.roll = 0;
    this.d.orbit.yaw = Math.atan2(-Math.cos(s.heading), -Math.sin(s.heading));
    this.d.toast(this.big ? 'রানওয়েতে প্রস্তুত: Space/H চেপে থ্রটল দিন, ২৯০ কিমি/ঘণ্টায় S টানুন' : 'রানওয়েতে প্রস্তুত: Space/H চেপে থ্রটল দিন, ২৮০ কিমি/ঘণ্টায় S টানুন', 4000);
  }

  private tryExit(): void {
    const s = this.st;
    if (!s.onGround || s.speed > 3) { this.d.toast('শুধু মাটিতে থেমে গেলে নামা যায়', 1800); return; }
    // step out on the left side of the jet
    const px = Math.sin(s.heading) * 4.5, pz = -Math.cos(s.heading) * 4.5;
    this.tmp.set(s.x + px, this.ground(s.x + px, s.z + pz) + 1.2, s.z + pz);
    this.riding = false;
    this.parked = true;
    s.throttle = 0; s.ab = false;
    this.d.player.setInVehicle(false);
    this.d.player.teleportTo(this.tmp);
    this.d.onRide(false);
    this.hud.hide();
    this.audio.stop();
  }

  /** Every frame, after the planes moved and BEFORE the camera. */
  update(dt: number): void {
    dt = Math.min(dt, 0.05);
    const s = this.st;
    if (this.wreckT > 0) {
      // the wreck burns where it fell; afterwards the jet is brought back to its stand
      this.wreck.update(dt);
      this.wreckT -= dt;
      if (this.water && this.wreckT > 7) { s.y -= dt * 1.2; this.apply(); } // sinks
      if (this.wreckT <= 0) this.resetToHome();
    }
    if (!this.riding) {
      // the parked jet: a hint when the player stands next to it
      const hint = this.d.canBoard() && this.near();
      if (hint) { this.d.prompt(this.big ? 'F চাপুন: বিমান চালান (পাইলট)' : 'F চাপুন: ফাইটার জেটে উঠুন'); this.promptOn = true; } else if (this.promptOn) { this.d.prompt(''); this.promptOn = false; }
      return;
    }
    this.boardedT += dt;
    this.control(dt);
    this.apply();
    this.d.player.carryTo(this.tmp.set(s.x, s.y + 3, s.z));
    // the camera swings round behind the jet (gently: the mouse can still look around)
    const behind = Math.atan2(-Math.cos(s.heading), -Math.sin(s.heading));
    const diff = Math.atan2(Math.sin(behind - this.d.orbit.yaw), Math.cos(behind - this.d.orbit.yaw));
    this.d.orbit.yaw += diff * (1 - Math.exp(-1.1 * dt));
    const t = this.telemetry();
    this.hud.update(t, dt);
    this.audio.update(t.throttle, t.afterburner, t.speed);
  }

  private control(dt: number): void {
    const inp = this.d.input, k = (c: string): boolean => inp.isDown(c);
    // Roktim 2026-12-07: no Shift. Space or H = throttle up (the fighter's afterburner comes in by itself at full throttle), C / Ctrl = throttle down.
    // On the ground the plane drives like a car: W go, S brake (S pulls the nose up only near take-off speed), A / D steer the nose wheel.
    const s = this.st, J = this.big ? AIRLINER : JET;
    const up = k('Space') || k('KeyH'), down = k('KeyC') || k('ControlLeft') || k('ControlRight');
    const ground = s.onGround, rotate = s.speed > J.vRotate * 0.85;
    const c: JetControls = {
      throttleUp: up || (ground && k('KeyW')), throttleDown: down || (ground && !rotate && k('KeyS')), afterburner: !this.big && up && s.throttle >= 1, brake: k('KeyB') || (ground && !rotate && k('KeyS')),
      pitch: ground ? (rotate && k('KeyS') ? 1 : 0) : (k('KeyS') ? 1 : 0) - (k('KeyW') ? 1 : 0), roll: (k('KeyD') ? 1 : 0) - (k('KeyA') ? 1 : 0), yaw: (k('KeyE') ? 1 : 0) - (k('KeyQ') ? 1 : 0),
    };
    this.hitSpeed = Math.hypot(s.speed, s.vy);
    const ev = this.fl.step(dt, c);
    if (ev?.type === 'landed') this.d.toast('নিরাপদে নামলেন', 1400);
    else if (ev?.type === 'crash') this.crash(ev.reason);
  }

  private water = false;
  private hitSpeed = 0;
  private readonly ejectVel = new THREE.Vector3();

  /**
   * CRASH (Roktim 2026-12-08: "bust hoye jabe, player beriye jabe, agun dhore jabe"): the jet no longer just vanishes and freezes the camera.
   * It blows up where it hit, the wreck lies there blackened and burning, the pilot is thrown out of the cockpit (alive, on foot, next to the fire),
   * and after the fire is out the jet is back on its stand at the airport.
   */
  private crash(reason: 'water' | 'gear' | 'hard'): void {
    const s = this.st;
    this.water = reason === 'water';
    const dirX = Math.cos(s.heading), dirZ = Math.sin(s.heading);
    // the speed at the moment of impact (JetFlight already zeroed it): from the sink rate + forward speed of the last frame
    const impact = Math.max(this.hitSpeed, 40);
    // the wreck: nose dug in, one wing down, a little under the ground, gear torn off
    const g = this.ground(s.x, s.z);
    s.y = g - (this.water ? 0.8 : 0.6);
    s.pitch = -0.12 - Math.random() * 0.12;
    s.roll = (Math.random() < 0.5 ? -1 : 1) * (0.35 + Math.random() * 0.4);
    s.gear = false;
    this.apply();
    this.model.group.visible = true;
    this.wreck.start({
      at: this.tmp.set(s.x, g, s.z).clone(), dirX, dirZ, length: this.big ? 38 : 15, speed: impact, water: this.water,
      model: this.model.group, debrisParent: this.d.root, burn: this.water ? 10 : this.big ? 50 : 35,
    });
    this.wreckT = this.water ? 12 : this.big ? 55 : 40;
    // the pilot is thrown out (alive)
    this.riding = false;
    this.parked = false;
    this.d.player.setInVehicle(false);
    ejectPoint(this.tmp.set(s.x, g, s.z), dirX, dirZ, (x, z) => this.d.terrain.heightAt(x, z), this.tmp, this.ejectVel, this.big ? 24 : 10);
    this.d.player.teleportTo(this.tmp);
    this.d.player.vel?.copy(this.ejectVel);
    this.d.onRide(false);
    this.hud.hide();
    this.audio.stop();
    this.d.prompt('');
    this.d.toast(
      this.water
        ? (this.big ? '💥 বিমান পানিতে আছড়ে পড়ে বিস্ফোরিত! পাইলট ছিটকে বেরিয়ে এসেছেন' : '💥 জেট সাগরে আছড়ে পড়ে বিস্ফোরিত! পাইলট ছিটকে বেরিয়ে এসেছেন')
        : (reason === 'gear' ? '💥 চাকা ছাড়া নামতে গিয়ে বিধ্বস্ত! আগুন লেগে গেছে, পাইলট ছিটকে বেরিয়ে এসেছেন' : '💥 মাটিতে আছড়ে পড়ে বিস্ফোরণ! আগুন লেগে গেছে, পাইলট ছিটকে বেরিয়ে এসেছেন'),
      4200,
    );
  }

  setMuted(m: boolean): void {
    this.audio.setMuted(m);
  }

  dispose(): void {
    this.audio.dispose();
    this.hud.dispose();
    this.d.root.remove(this.model.group);
    this.model.dispose();
  }
}

/* ------------------------------------------------------------------ instruments (all Bangla, only real flight data) */

class JetHud {
  private root = document.createElement('div');
  private horizon = document.createElement('canvas');
  private panel = document.createElement('div');
  private ctx: CanvasRenderingContext2D;
  private t = 0;
  private dpr = Math.min(window.devicePixelRatio || 1, 2);

  constructor(private parent: HTMLElement) {
    Object.assign(this.root.style, { position: 'fixed', left: '50%', bottom: '14px', transform: 'translateX(-50%)', display: 'none', gap: '10px', alignItems: 'stretch', pointerEvents: 'none', zIndex: '11' });
    this.horizon.width = 150 * this.dpr; this.horizon.height = 150 * this.dpr;
    Object.assign(this.horizon.style, { width: '150px', height: '150px', borderRadius: '50%', background: 'rgba(0,0,0,0.55)' });
    Object.assign(this.panel.style, { color: '#e8f0ff', font: '500 13px/1.55 system-ui, sans-serif', background: 'rgba(0,0,0,0.6)', padding: '8px 12px', borderRadius: '8px', minWidth: '270px' });
    this.root.append(this.horizon, this.panel);
    this.ctx = this.horizon.getContext('2d')!;
    parent.appendChild(this.root);
  }
  show(): void { this.root.style.display = 'flex'; }
  hide(): void { this.root.style.display = 'none'; }

  update(t: JetTelemetry, dt: number): void {
    this.t += dt;
    if (this.t < 0.06) return;
    this.t = 0;
    const c = this.ctx, S = 150 * this.dpr, r = S / 2;
    c.save();
    c.clearRect(0, 0, S, S);
    c.translate(r, r);
    c.beginPath(); c.arc(0, 0, r - 2, 0, Math.PI * 2); c.clip();
    c.rotate(-t.roll);
    const py = t.pitch * (r / 0.9);
    c.fillStyle = '#4c86c8'; c.fillRect(-S, -S + py, 2 * S, S);
    c.fillStyle = '#7a5a3a'; c.fillRect(-S, py, 2 * S, S);
    c.strokeStyle = '#fff'; c.lineWidth = 2 * this.dpr; c.beginPath(); c.moveTo(-S, py); c.lineTo(S, py); c.stroke();
    c.restore();
    c.save(); c.translate(r, r); c.strokeStyle = '#ffd24a'; c.lineWidth = 3 * this.dpr;
    c.beginPath(); c.moveTo(-r * 0.5, 0); c.lineTo(-r * 0.15, 0); c.lineTo(-r * 0.15, 6 * this.dpr); c.moveTo(r * 0.5, 0); c.lineTo(r * 0.15, 0); c.lineTo(r * 0.15, 6 * this.dpr); c.stroke();
    c.restore();
    const kmh = t.speed * 3.6;
    const warn = t.stall ? '⚠ স্টল' : !t.gear && t.altAgl < 150 && !t.onGround ? '⚠ গিয়ার নামান (G)' : t.altAgl < 60 && t.vspeed < -25 ? '⚠ PULL UP' : '';
    this.panel.innerHTML =
      `গতি <b>${bnn(kmh)}</b> কিমি/ঘণ্টা &nbsp; উচ্চতা <b>${bnn(t.altAgl)}</b> মি (সমুদ্রতল ${bnn(t.altAsl)})<br>` +
      `ওঠা/নামা <b>${bnn(t.vspeed)}</b> মি/সে &nbsp; দিক <b>${bnn(t.heading)}°</b><br>` +
      `থ্রটল <b>${bnn(t.throttle * 100)}%</b>${t.afterburner ? ' 🔥' : ''} &nbsp; গিয়ার <b>${t.gear ? 'নামানো' : 'তোলা'}</b> &nbsp; ${t.onGround ? 'মাটিতে' : 'আকাশে'}` +
      (warn ? `<br><span style="color:#ff6a5a;font-weight:700">${warn}</span>` : '') +
      `<br><span style="opacity:.75;font-size:12px">${t.onGround ? 'R রানওয়েতে যান · W চলুন · S ব্রেক · A/D ঘোরান · Space/H থ্রটল · উড়তে S টানুন' : 'Space/H থ্রটল · C কমান · W/S নাক · A/D কাত · G চাকা'}</span>`;
  }
  dispose(): void { this.parent.removeChild(this.root); }
}

/* ------------------------------------------------------------------ engine sound (WebAudio: filtered noise + a low rumble) */

class JetAudio {
  private ctx: AudioContext | null = null;
  private gain: GainNode | null = null;
  private filt: BiquadFilterNode | null = null;
  private osc: OscillatorNode | null = null;
  private muted = false;

  start(): void {
    if (this.ctx || typeof AudioContext === 'undefined') return;
    try {
      const ctx = new AudioContext();
      const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      const filt = ctx.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = 400;
      const gain = ctx.createGain(); gain.gain.value = 0;
      const osc = ctx.createOscillator(); osc.type = 'sawtooth'; osc.frequency.value = 60;
      const og = ctx.createGain(); og.gain.value = 0.08;
      src.connect(filt); filt.connect(gain); osc.connect(og); og.connect(gain); gain.connect(ctx.destination);
      src.start(); osc.start();
      this.ctx = ctx; this.gain = gain; this.filt = filt; this.osc = osc;
    } catch { /* no audio */ }
  }
  update(throttle: number, ab: boolean, speed: number): void {
    if (!this.ctx || !this.gain || !this.filt || !this.osc) return;
    const t = this.ctx.currentTime;
    this.gain.gain.setTargetAtTime(this.muted ? 0 : 0.05 + 0.3 * throttle + (ab ? 0.15 : 0) + Math.min(0.1, speed / 3000), t, 0.1);
    this.filt.frequency.setTargetAtTime(350 + 1900 * throttle + (ab ? 900 : 0) + speed * 3, t, 0.15);
    this.osc.frequency.setTargetAtTime(55 + 90 * throttle, t, 0.2);
  }
  setMuted(m: boolean): void { this.muted = m; }
  stop(): void {
    if (this.gain && this.ctx) this.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.1);
    const c = this.ctx;
    this.ctx = null; this.gain = null; this.filt = null; this.osc = null;
    if (c) window.setTimeout(() => void c.close(), 400);
  }
  dispose(): void { this.stop(); }
}
