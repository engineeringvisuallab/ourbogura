import type { WeaponId } from './Weapons';

/**
 * REAL GUNSHOT SOUND (2026-12-08, Roktim: "real guli er sound hoy na ... sound real"). Still no sound files: every gun's shot is
 * synthesised ONCE into a sample (when the gun is first fired) from the parts a real gunshot is made of, then only played back
 * (one buffer source per shot: cheap on phones):
 *  - the muzzle blast: a 1 ms pressure spike (N-wave) and a sharp high crack (the supersonic bullet),
 *  - the body: a burst of band-limited noise (the gas leaving the barrel) with a fast decay,
 *  - the boom: a low thump sweeping down (big guns lower and longer),
 *  - the outdoor tail: early echoes off buildings and a long low rumble that rolls away,
 *  - the action: the slide / bolt clack after the shot; your own gun also throws a brass case that tinkles on the ground.
 * Every gun has its own voice and 3 slightly different takes (no machine-gun "same sample" feel). Far shots arrive late (speed of
 * sound), lose the crack (low-pass) and get quieter. A limiter keeps many guns at once from clipping.
 */

interface Voice {
  crack: number; // level of the sharp supersonic crack
  body: number; // body noise cut-off (Hz)
  bodyDecay: number; // s
  boomHz: number;
  boomDecay: number; // s
  boom: number; // level
  tail: number; // s (outdoor rumble length)
  tailLevel: number;
  mech: number; // level of the action clack (0 = none)
}

const VOICES: Record<string, Voice> = {
  pistol: { crack: 0.9, body: 3400, bodyDecay: 0.04, boomHz: 150, boomDecay: 0.06, boom: 0.55, tail: 0.55, tailLevel: 0.22, mech: 0.18 },
  combatPistol: { crack: 1.0, body: 3600, bodyDecay: 0.042, boomHz: 145, boomDecay: 0.06, boom: 0.6, tail: 0.6, tailLevel: 0.24, mech: 0.18 },
  heavyPistol: { crack: 1.1, body: 3000, bodyDecay: 0.055, boomHz: 120, boomDecay: 0.085, boom: 0.8, tail: 0.75, tailLevel: 0.28, mech: 0.2 },
  revolver: { crack: 1.15, body: 2800, bodyDecay: 0.065, boomHz: 110, boomDecay: 0.1, boom: 0.9, tail: 0.85, tailLevel: 0.3, mech: 0.1 },
  microSmg: { crack: 0.85, body: 3800, bodyDecay: 0.03, boomHz: 170, boomDecay: 0.045, boom: 0.5, tail: 0.4, tailLevel: 0.16, mech: 0.12 },
  smg: { crack: 0.9, body: 3500, bodyDecay: 0.034, boomHz: 155, boomDecay: 0.05, boom: 0.55, tail: 0.45, tailLevel: 0.18, mech: 0.12 },
  ak47: { crack: 1.25, body: 2500, bodyDecay: 0.05, boomHz: 95, boomDecay: 0.1, boom: 1.0, tail: 0.9, tailLevel: 0.3, mech: 0.1 },
  carbineRifle: { crack: 1.35, body: 3100, bodyDecay: 0.045, boomHz: 105, boomDecay: 0.09, boom: 0.9, tail: 0.85, tailLevel: 0.28, mech: 0.1 },
  shotgun: { crack: 0.8, body: 1900, bodyDecay: 0.09, boomHz: 75, boomDecay: 0.16, boom: 1.25, tail: 1.15, tailLevel: 0.36, mech: 0.0 },
  sniperRifle: { crack: 1.5, body: 2700, bodyDecay: 0.07, boomHz: 68, boomDecay: 0.2, boom: 1.25, tail: 1.6, tailLevel: 0.4, mech: 0.0 },
};
const DEFAULT_VOICE = VOICES.pistol;

/** Small seeded random so the takes are stable. */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) / 4294967296) * 2 - 1;
  };
}

export class GunAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private muted = false;
  private lastShot = 0;
  private takes = new Map<string, AudioBuffer[]>();
  private take = 0;
  private sfx = new Map<string, AudioBuffer>();

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.8, this.ctx.currentTime, 0.03);
  }

  private ensure(): boolean {
    if (typeof AudioContext === 'undefined') return false;
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.8;
      // a limiter: ten guns at once stay loud but never crackle
      const lim = this.ctx.createDynamicsCompressor();
      lim.threshold.value = -8;
      lim.knee.value = 4;
      lim.ratio.value = 12;
      lim.attack.value = 0.002;
      lim.release.value = 0.18;
      this.master.connect(lim).connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return true;
  }

  /** The 3 takes of a gun's shot (synthesised on first use). */
  private shotTakes(weapon: string): AudioBuffer[] {
    let t = this.takes.get(weapon);
    if (!t) {
      const v = VOICES[weapon] ?? DEFAULT_VOICE;
      t = [0, 1, 2].map((i) => this.synthShot(v, weapon.length * 977 + i * 7919 + 13));
      this.takes.set(weapon, t);
    }
    return t;
  }

  private synthShot(v: Voice, seed: number): AudioBuffer {
    const ctx = this.ctx!;
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * (v.tail + 0.25));
    const buf = ctx.createBuffer(1, len, sr);
    const out = buf.getChannelData(0);
    const r = rng(seed);
    const dt = 1 / sr;
    // one-pole low-pass coefficients
    const lp = (hz: number): number => 1 - Math.exp((-2 * Math.PI * hz) / sr);
    const aBody = lp(v.body * (0.92 + 0.08 * r()));
    const aTail1 = lp(900);
    const aTail2 = lp(420);
    const aCrack = lp(9000);
    let body = 0, tail1 = 0, tail2 = 0, crackLp = 0, prevN = 0, phase = 0;
    const body0 = new Float32Array(Math.floor(sr * 0.25)); // the body, kept for the echoes
    const nWave = 0.0011; // s
    for (let i = 0; i < len; i++) {
      const t = i * dt;
      const n = r();
      let s = 0;
      // 1) muzzle blast N-wave (a sharp up, then down)
      if (t < nWave) s += 1.15 * (1 - (2 * t) / nWave) * v.crack;
      // 2) supersonic crack: very bright noise, gone in ~5 ms
      crackLp += (n - crackLp) * aCrack;
      const hi = n - crackLp * 0.85; // mostly the highs
      s += hi * v.crack * 0.75 * Math.exp(-t / 0.0045);
      // 3) body: band-limited noise burst (fast attack, fast decay)
      body += (n - body) * aBody;
      const bodyEnv = (1 - Math.exp(-t / 0.0004)) * Math.exp(-t / v.bodyDecay);
      const bs = body * 2.6 * bodyEnv;
      s += bs;
      if (i < body0.length) body0[i] = bs;
      // 4) boom: a low thump sweeping down to ~40 Hz
      const f = 40 + (v.boomHz - 40) * Math.exp(-t / (v.boomDecay * 0.6));
      phase += 2 * Math.PI * f * dt;
      s += Math.sin(phase) * v.boom * 0.75 * Math.exp(-t / v.boomDecay) * (1 - Math.exp(-t / 0.0015));
      // 5) outdoor tail: low rumble that builds a little and rolls away
      tail1 += (n - tail1) * aTail1;
      tail2 += (tail1 - tail2) * aTail2;
      const tEnv = (1 - Math.exp(-t / 0.03)) * Math.exp(-t / (v.tail * 0.32));
      s += tail2 * 9 * v.tailLevel * tEnv;
      out[i] = s;
      prevN = n;
    }
    void prevN;
    // early echoes off buildings / trees: delayed, darker copies of the body
    const echoes: [number, number][] = [[0.07 + 0.02 * r(), 0.32], [0.16 + 0.03 * r(), 0.2], [0.31 + 0.05 * r(), 0.12], [0.52 + 0.06 * r(), 0.06]];
    for (const [delay, g] of echoes) {
      const off = Math.floor(delay * sr);
      const a = lp(1400 - delay * 1200);
      let e = 0;
      for (let i = 0; i < body0.length && i + off < len; i++) {
        e += (body0[i] - e) * a;
        out[i + off] += e * g;
      }
    }
    // the action clack (slide / bolt cycling) ~40 ms after the shot
    if (v.mech > 0) {
      const at = Math.floor((0.035 + 0.01 * r()) * sr);
      let ph = 0;
      for (let i = 0; i < sr * 0.02 && at + i < len; i++) {
        const t = i * dt;
        ph += 2 * Math.PI * 3100 * dt;
        out[at + i] += (Math.sin(ph) * 0.6 + r() * 0.5) * v.mech * Math.exp(-t / 0.0035);
      }
    }
    // punch: soft saturation, then normalise
    let peak = 0;
    for (let i = 0; i < len; i++) {
      const y = Math.tanh(out[i] * 1.6);
      out[i] = y;
      const a = Math.abs(y);
      if (a > peak) peak = a;
    }
    const k = peak > 0 ? 0.95 / peak : 1;
    // a short fade at the very end
    const fade = Math.floor(sr * 0.05);
    for (let i = 0; i < len; i++) out[i] *= k * (i > len - fade ? (len - i) / fade : 1);
    return buf;
  }

  /** Short one-off sound effects (impacts, brass), synthesised on first use. */
  private effect(name: 'flesh' | 'metal' | 'ground' | 'brass'): AudioBuffer {
    let b = this.sfx.get(name);
    if (b) return b;
    const ctx = this.ctx!;
    const sr = ctx.sampleRate;
    const dur = name === 'brass' ? 0.5 : name === 'metal' ? 0.45 : 0.16;
    b = ctx.createBuffer(1, Math.floor(sr * dur), sr);
    const o = b.getChannelData(0);
    const r = rng(name.length * 131 + 7);
    let lpv = 0, ph = 0, ph2 = 0;
    for (let i = 0; i < o.length; i++) {
      const t = i / sr;
      const n = r();
      if (name === 'flesh') {
        // a dull wet thwack
        lpv += (n - lpv) * 0.08;
        ph += 2 * Math.PI * (130 - t * 300) / sr;
        o[i] = (lpv * 2.2 * Math.exp(-t / 0.025) + Math.sin(ph) * 0.7 * Math.exp(-t / 0.035)) * (1 - Math.exp(-t / 0.0006));
      } else if (name === 'metal') {
        // a hard tick and a ringing ricochet that whines down
        ph += 2 * Math.PI * (2600 - t * 1800) / sr;
        ph2 += 2 * Math.PI * 4170 / sr;
        o[i] = n * 0.9 * Math.exp(-t / 0.003) + (Math.sin(ph) * 0.35 + Math.sin(ph2) * 0.15) * Math.exp(-t / 0.12);
      } else if (name === 'ground') {
        lpv += (n - lpv) * 0.25;
        o[i] = (n * 0.5 * Math.exp(-t / 0.004) + lpv * 1.4 * Math.exp(-t / 0.03));
      } else {
        // brass case: three little bounces on the ground
        let s = 0;
        for (const [at, g, f] of [[0.0, 0.5, 5200], [0.16, 0.3, 6100], [0.27, 0.18, 4800]] as const) {
          if (t >= at) s += Math.sin(2 * Math.PI * f * (t - at)) * g * Math.exp(-(t - at) / 0.025);
        }
        o[i] = s;
      }
    }
    this.sfx.set(name, b);
    return b;
  }

  private play(buf: AudioBuffer, vol: number, delay = 0, cutoff = 0, rate = 1): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = vol;
    if (cutoff > 0) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = cutoff;
      src.connect(f).connect(g);
    } else src.connect(g);
    g.connect(this.master!);
    src.start(ctx.currentTime + delay);
  }

  /** `distance` in metres from the player (0 = the player's own gun). */
  shot(weapon: WeaponId, distance = 0): void {
    if (this.muted || !this.ensure() || !this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    if (distance > 0 && now - this.lastShot < 0.025) return; // many NPC guns at once: do not stack
    if (distance > 0) this.lastShot = now;
    const vol = 1 / (1 + distance / 30);
    if (vol < 0.03) return;
    const takes = this.shotTakes(weapon);
    const buf = takes[this.take++ % takes.length];
    const delay = Math.min(1.2, distance / 343); // sound travels 343 m/s
    const cutoff = distance > 4 ? Math.max(700, 16000 / (1 + distance / 35)) : 0;
    this.play(buf, vol, delay, cutoff, 0.97 + Math.random() * 0.06);
    if (distance === 0 && weapon !== 'revolver') this.play(this.effect('brass'), 0.12, 0.45 + Math.random() * 0.25, 0, 0.9 + Math.random() * 0.2);
  }

  /** The player's bullet hit something: a body (flesh), a car (metal ricochet) or the ground; `distance` m from the player. */
  hit(kind: 'flesh' | 'metal' | 'ground', distance: number): void {
    if (this.muted || !this.ensure() || !this.ctx || !this.master) return;
    const vol = (kind === 'flesh' ? 0.55 : kind === 'metal' ? 0.35 : 0.25) / (1 + distance / 18);
    if (vol < 0.03) return;
    this.play(this.effect(kind), vol, Math.min(0.5, distance / 343), 0, 0.9 + Math.random() * 0.2);
  }

  /** One short metal click: `freq` Hz, `dur` s. */
  private click(delay: number, freq: number, dur: number, vol: number): void {
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'square';
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(freq * 0.5, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.01);
  }

  /** Empty gun: a dry click. */
  dry(): void {
    if (this.muted || !this.ensure()) return;
    this.click(0, 900, 0.04, 0.18);
  }

  /** Magazine out - and in. */
  reload(): void {
    if (this.muted || !this.ensure()) return;
    this.click(0, 420, 0.07, 0.2);
    this.click(0.35, 600, 0.05, 0.15);
  }

  /** Slide / bolt: the gun is ready. */
  reloadDone(): void {
    if (this.muted || !this.ensure()) return;
    this.click(0, 700, 0.05, 0.22);
    this.click(0.09, 1000, 0.04, 0.2);
  }

  /** Ammo picked up. */
  pickup(): void {
    if (this.muted || !this.ensure()) return;
    this.click(0, 1200, 0.05, 0.16);
    this.click(0.07, 1600, 0.07, 0.16);
  }

  /** A bullet hits the player (a dull thud). */
  thud(): void {
    if (this.muted || !this.ensure() || !this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.frequency.setValueAtTime(90, now);
    o.frequency.exponentialRampToValueAtTime(35, now + 0.15);
    g.gain.setValueAtTime(0.5, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    o.connect(g).connect(this.master);
    o.start(now);
    o.stop(now + 0.2);
  }
}
