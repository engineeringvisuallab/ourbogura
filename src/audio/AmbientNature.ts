/**
 * ALWAYS-ON NATURE SOUND (2026-12-08, Roktim: "halka natural sound ... pakhi dakbe"): a soft soundscape under the whole game,
 * every sound synthesised here with WebAudio (no recordings). Self-contained: give it the hour of the day and a few conditions.
 *  - a bed of air and leaves (filtered noise, slow gusts)
 *  - birds singing at a distance, from random sides, the mix following the time of day:
 *      magpie-robin (doyel) whistled phrases, bulbul bubbling notes, koel "ku-oo" rising calls, spotted dove (ghughu) soft coos,
 *      sparrow chirps, a far crow now and then; a dawn chorus around sunrise, quiet at noon, a little again before dusk
 *  - crickets (jhijhi poka) from dusk through the night, frogs (byang) at night near water
 * Rain, being indoors or driving with the windows up makes it quieter.
 *   const nature = new AmbientNature();  nature.update(dt, hours, { indoor, inVehicle, rain, nearWater });
 */
export interface NatureState {
  /** inside a building (mall, library ...): almost silent */
  indoor?: boolean;
  /** driving / flying: half */
  inVehicle?: boolean;
  /** 0..1 rain strength: birds stop, the bed turns into rain hiss elsewhere */
  rain?: number;
  /** water near (frogs at night) */
  nearWater?: boolean;
  /** 0..1 how built-up the place is (town: fewer birds, no frogs) */
  town?: number;
}

type Song = 'doyel' | 'bulbul' | 'koel' | 'dove' | 'sparrow' | 'crow';

const sm = (a: number, b: number, x: number): number => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class AmbientNature {
  /** 0..1 master volume (kept low: it is a background) */
  volume = 0.55;
  private ctx: BaseAudioContext | null;
  private ownCtx = false;
  private out: GainNode | null = null;
  private bedGain: GainNode | null = null;
  private leafGain: GainNode | null = null;
  private cricketGain: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private nextBird = 0;
  private nextGust = 0;
  private nextFrog = 0;
  private clock = 0;
  private started = false;

  /** Pass an OfflineAudioContext to render a demo; otherwise one is made on the first update (after a click / key, browsers allow sound). */
  constructor(ctx?: BaseAudioContext) {
    this.ctx = ctx ?? null;
  }

  private start(): boolean {
    if (this.started) return true;
    if (!this.ctx) {
      try { this.ctx = new AudioContext(); this.ownCtx = true; } catch { return false; }
    }
    const ac = this.ctx;
    this.started = true;
    this.out = ac.createGain();
    this.out.gain.value = 0;
    this.out.connect(ac.destination);
    // pink-ish noise (two seconds, looped)
    const n = ac.sampleRate * 2;
    this.noise = ac.createBuffer(1, n, ac.sampleRate);
    const d = this.noise.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099; b1 = 0.963 * b1 + w * 0.2965; b2 = 0.57 * b2 + w * 1.0527;
      d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.16;
    }
    // air: low rumble of wind
    const air = ac.createBufferSource();
    air.buffer = this.noise; air.loop = true;
    const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420;
    this.bedGain = ac.createGain(); this.bedGain.gain.value = 0.1;
    air.connect(lp).connect(this.bedGain).connect(this.out);
    air.start();
    // leaves: a higher rustle that swells with the gusts
    const leaf = ac.createBufferSource();
    leaf.buffer = this.noise; leaf.loop = true; leaf.playbackRate.value = 1.37;
    const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2600; bp.Q.value = 0.6;
    this.leafGain = ac.createGain(); this.leafGain.gain.value = 0.05;
    leaf.connect(bp).connect(this.leafGain).connect(this.out);
    leaf.start();
    // crickets: a 4.6 kHz tone, chopped into chirps (fast pulse) in trains (slow pulse)
    const cr = ac.createOscillator(); cr.frequency.value = 4600;
    const chop = ac.createGain(); chop.gain.value = 0;
    const fast = ac.createOscillator(); fast.type = 'square'; fast.frequency.value = 28;
    const fastG = ac.createGain(); fastG.gain.value = 0.5;
    fast.connect(fastG).connect(chop.gain);
    const slow = ac.createOscillator(); slow.type = 'square'; slow.frequency.value = 1.9;
    const slowG = ac.createGain(); slowG.gain.value = 0.5;
    const gate = ac.createGain(); gate.gain.value = 0.5;
    slow.connect(slowG).connect(gate.gain);
    this.cricketGain = ac.createGain(); this.cricketGain.gain.value = 0;
    cr.connect(chop).connect(gate).connect(this.cricketGain).connect(this.out);
    // a second, slightly detuned cricket further away
    const cr2 = ac.createOscillator(); cr2.frequency.value = 4150;
    const chop2 = ac.createGain(); chop2.gain.value = 0;
    const fast2 = ac.createOscillator(); fast2.type = 'square'; fast2.frequency.value = 33;
    const f2g = ac.createGain(); f2g.gain.value = 0.35;
    fast2.connect(f2g).connect(chop2.gain);
    cr2.connect(chop2).connect(this.cricketGain);
    for (const o of [cr, fast, slow, cr2, fast2]) o.start();
    return true;
  }

  /** dt s, hours 0..24. */
  update(dt: number, hours: number, st: NatureState = {}): void {
    if (!this.start() || !this.ctx || !this.out) return;
    const ac = this.ctx;
    if (this.ownCtx) {
      const rt = ac as AudioContext;
      if (rt.state === 'suspended') { void rt.resume(); return; }
    }
    this.clock += dt;
    const now = ac.currentTime;
    const rain = Math.min(1, st.rain ?? 0), town = Math.min(1, st.town ?? 0);
    // how much of the outside we hear
    const hear = (st.indoor ? 0.08 : 1) * (st.inVehicle ? 0.45 : 1);
    this.out.gain.setTargetAtTime(this.volume * hear, now, 0.8);
    // time of day
    const h = ((hours % 24) + 24) % 24;
    const dawn = Math.exp(-(((h - 6.0) / 1.2) ** 2));
    const day = sm(5.3, 7, h) * (1 - sm(18.2, 19.5, h));
    const evening = Math.exp(-(((h - 17.6) / 1.0) ** 2));
    const night = 1 - day;
    // birds: dawn chorus, a steady day, a short evening burst, none at night or in rain
    const birdRate = (0.08 + 0.55 * dawn + 0.22 * day + 0.3 * evening) * (1 - 0.95 * rain) * (1 - 0.55 * town) * (night > 0.85 ? 0 : 1);
    // crickets dusk -> night
    this.cricketGain?.gain.setTargetAtTime(0.018 * sm(17.8, 19.3, h < 12 ? h + 24 : h) * (h < 12 ? sm(5.8, 4.8, h) : 1) * (1 - 0.7 * rain) * (1 - 0.6 * town), now, 2);
    this.bedGain?.gain.setTargetAtTime(0.1 * (1 - 0.5 * rain), now, 2);
    // gusts in the leaves
    if (this.clock >= this.nextGust) {
      this.nextGust = this.clock + 4 + Math.random() * 9;
      const g = this.leafGain!.gain, peak = (0.025 + Math.random() * 0.06) * (1 - 0.6 * town);
      g.cancelScheduledValues(now);
      g.setTargetAtTime(peak, now, 1.2);
      g.setTargetAtTime(0.015, now + 2 + Math.random() * 2.5, 1.6);
    }
    if (birdRate > 0.01 && this.clock >= this.nextBird) {
      this.nextBird = this.clock + (1.5 + Math.random() * 5) / birdRate;
      this.bird(this.pickSong(h), now + 0.05);
    }
    // frogs: night, near water
    if (st.nearWater && night > 0.6 && town < 0.6 && this.clock >= this.nextFrog) {
      this.nextFrog = this.clock + 0.8 + Math.random() * 3;
      this.frog(now + 0.05);
    }
  }

  private pickSong(h: number): Song {
    const w: [Song, number][] = [
      ['doyel', h < 9 ? 3 : 1.2], ['bulbul', 2], ['koel', h < 10 || h > 16 ? 1.4 : 0.6], ['dove', h > 9 && h < 16 ? 1.8 : 0.8], ['sparrow', 1.6], ['crow', 0.5],
    ];
    let t = 0;
    for (const [, x] of w) t += x;
    let r = Math.random() * t;
    for (const [s, x] of w) { r -= x; if (r <= 0) return s; }
    return 'bulbul';
  }

  /** One bird call at a random distance and side. */
  private bird(song: Song, t: number): void {
    const ac = this.ctx!;
    const dist = 0.25 + Math.random() * 0.75; // 0 = near, 1 = far
    const bus = ac.createGain();
    bus.gain.value = 0.3 * (1.15 - dist);
    const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 9000 - dist * 5000;
    const pan = ac.createStereoPanner(); pan.pan.value = Math.random() * 1.6 - 0.8;
    bus.connect(lp).connect(pan).connect(this.out!);
    const p = 0.94 + Math.random() * 0.12; // every singer its own pitch
    switch (song) {
      case 'doyel': {
        // magpie-robin: a varied whistled phrase, 4-8 notes with slides
        let tt = t;
        const n = 4 + Math.floor(Math.random() * 5);
        for (let i = 0; i < n; i++) {
          const f = (1800 + Math.random() * 2200) * p, d = 0.07 + Math.random() * 0.16;
          this.tone(bus, tt, d, f, f * (0.75 + Math.random() * 0.6), 'sine', 0.5 + Math.random() * 0.4);
          tt += d + 0.03 + Math.random() * 0.08;
        }
        break;
      }
      case 'bulbul': {
        // bubbling, liquid notes going up and down
        let tt = t;
        const base = 1500 * p;
        for (let i = 0; i < 3 + Math.floor(Math.random() * 3); i++) {
          const f = base * (0.85 + Math.random() * 0.6);
          this.tone(bus, tt, 0.11, f * 0.9, f * 1.2, 'sine', 0.6, 14, f * 0.04);
          tt += 0.13 + Math.random() * 0.05;
        }
        break;
      }
      case 'koel': {
        // "ku-oo": two-note calls, each repeat a little higher
        const n = 3 + Math.floor(Math.random() * 3);
        for (let i = 0; i < n; i++) {
          const k = 1 + i * 0.06, tt = t + i * 0.75;
          this.tone(bus, tt, 0.16, 720 * p * k, 760 * p * k, 'sine', 0.55);
          this.tone(bus, tt + 0.2, 0.3, 980 * p * k, 1060 * p * k, 'sine', 0.7);
        }
        break;
      }
      case 'dove': {
        // spotted dove: soft low coos "ghu-ghu-ghuu"
        const notes = [[0, 0.2, 1], [0.32, 0.2, 1.05], [0.66, 0.45, 0.95]];
        for (const [dt, d, k] of notes) this.tone(bus, t + dt, d, 470 * p * k, 430 * p * k, 'sine', 0.75, 0, 0, 0.06);
        break;
      }
      case 'sparrow': {
        const n = 3 + Math.floor(Math.random() * 6);
        for (let i = 0; i < n; i++) {
          const f = (3600 + Math.random() * 1800) * p;
          this.tone(bus, t + i * (0.1 + Math.random() * 0.08), 0.05, f, f * (Math.random() < 0.5 ? 1.35 : 0.75), 'sine', 0.35);
        }
        break;
      }
      case 'crow': {
        for (let i = 0; i < 1 + Math.floor(Math.random() * 2); i++) this.tone(bus, t + i * 0.45, 0.28, 620 * p, 520 * p, 'sawtooth', 0.12, 70, 25);
        break;
      }
    }
    if (this.ownCtx) setTimeout(() => { try { bus.disconnect(); lp.disconnect(); pan.disconnect(); } catch { /* gone */ } }, 6000);
  }

  private frog(t: number): void {
    const ac = this.ctx!;
    const bus = ac.createGain();
    bus.gain.value = 0.08 + Math.random() * 0.08;
    const pan = ac.createStereoPanner(); pan.pan.value = Math.random() * 1.6 - 0.8;
    bus.connect(pan).connect(this.out!);
    const f = 160 + Math.random() * 140, n = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) this.tone(bus, t + i * 0.16, 0.1, f, f * 0.85, 'sawtooth', 0.5, 40, f * 0.2, 0.01, 900);
    if (this.ownCtx) setTimeout(() => { try { bus.disconnect(); pan.disconnect(); } catch { /* gone */ } }, 3000);
  }

  /** A note: pitch glide f0 -> f1, optional vibrato (rate, depth Hz), attack a, optional low-pass. */
  private tone(dst: AudioNode, t: number, dur: number, f0: number, f1: number, type: OscillatorType, peak: number, vr = 0, vd = 0, a = 0.012, lpf = 0): void {
    const ac = this.ctx!;
    const o = ac.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    if (vr > 0) {
      const l = ac.createOscillator(); l.frequency.value = vr;
      const lg = ac.createGain(); lg.gain.value = vd;
      l.connect(lg).connect(o.frequency);
      l.start(t); l.stop(t + dur + 0.05);
    }
    const g = ac.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.setValueAtTime(peak, t + Math.max(a, dur * 0.6));
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    if (lpf > 0) {
      const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lpf;
      o.connect(f).connect(g);
    } else o.connect(g);
    g.connect(dst);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  /** Dev studio: `seconds` of the soundscape at `hours`, rendered offline (update() stepped every 0.1 s of audio time). */
  static async renderDemo(hours: number, seconds: number, st: NatureState = {}): Promise<AudioBuffer> {
    const off = new OfflineAudioContext(2, 44100 * seconds, 44100);
    const nat = new AmbientNature(off);
    nat.volume = 1;
    for (let s = 0; s < seconds - 1; s += 0.1) {
      // the offline clock stands at 0 until rendering: show update() the time it would be
      const at = s;
      nat.ctx = new Proxy(off, {
        get: (o, k) => {
          if (k === 'currentTime') return at;
          const v = Reflect.get(o, k) as unknown;
          return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(o) : v;
        },
      }) as BaseAudioContext;
      nat.update(0.1, hours, st);
    }
    nat.ctx = off;
    return off.startRendering();
  }

  dispose(): void {
    if (this.ownCtx && this.ctx instanceof AudioContext) void this.ctx.close();
    this.ctx = null;
  }
}
